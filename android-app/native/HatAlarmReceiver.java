package io.github.tgiordi.hat;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.util.concurrent.atomic.AtomicBoolean;

/** Suena la alarma: baja el resto del audio, reproduce el sonido de HAT dos veces, vibra y avisa. */
public class HatAlarmReceiver extends BroadcastReceiver {

    static final String CHANNEL = "hat-alarma";

    @Override
    public void onReceive(Context context, Intent intent) {
        final Context ctx = context.getApplicationContext();
        int id = intent.getIntExtra("id", 1);
        String title = intent.getStringExtra("title");
        String body = intent.getStringExtra("body");
        final PendingResult pending = goAsync();
        showNotification(ctx, id, title == null ? "HAT" : title, body == null ? "" : body);
        vibrate(ctx);
        playSound(ctx, pending);
    }

    static void ensureChannel(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Fin del descanso", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Avisa cuando termina un descanso, una serie por tiempo o una cuenta regresiva");
        ch.setSound(null, null); // el sonido lo reproduce HAT, bajando la música
        ch.enableVibration(false); // la vibración también la hace HAT
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }

    static void showNotification(Context ctx, int id, String title, String body) {
        if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        ensureChannel(ctx);
        int icon = ctx.getResources().getIdentifier("ic_stat_hat", "drawable", ctx.getPackageName());
        if (icon == 0) icon = android.R.drawable.ic_lock_idle_alarm;
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(icon)
                .setContentTitle(title)
                .setContentText(body)
                .setColor(0xFF1F3A5F)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setAutoCancel(true)
                .setTimeoutAfter(5 * 60 * 1000)
                .setContentIntent(HatAlarmPlugin.openApp(ctx, id));
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(id, b.build());
    }

    static void vibrate(Context ctx) {
        Vibrator v;
        if (Build.VERSION.SDK_INT >= 31) {
            VibratorManager vm = (VibratorManager) ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            v = vm == null ? null : vm.getDefaultVibrator();
        } else {
            v = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
        }
        if (v == null || !v.hasVibrator()) return;
        long[] pattern = { 0, 350, 150, 350, 150, 600 };
        AudioAttributes attrs = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build();
        v.vibrate(VibrationEffect.createWaveform(pattern, -1), attrs);
    }

    static void playSound(Context ctx, final PendingResult pending) {
        final AtomicBoolean finished = new AtomicBoolean(false);
        final AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        // En silencio o en "solo vibrar" no suena: alcanza con la vibración.
        if (am == null || am.getRingerMode() != AudioManager.RINGER_MODE_NORMAL) {
            pending.finish();
            return;
        }
        final AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
        // Pide el audio "por un momento, que los demás bajen el volumen": la música se baja y vuelve sola.
        final AudioFocusRequest focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                .setAudioAttributes(attrs)
                .setOnAudioFocusChangeListener(change -> { })
                .build();
        am.requestAudioFocus(focus);
        final Runnable done = () -> {
            if (finished.compareAndSet(false, true)) {
                am.abandonAudioFocusRequest(focus);
                pending.finish();
            }
        };
        int res = ctx.getResources().getIdentifier("hat_fin", "raw", ctx.getPackageName());
        if (res == 0) {
            done.run();
            return;
        }
        try {
            final MediaPlayer mp = new MediaPlayer();
            mp.setAudioAttributes(attrs);
            mp.setDataSource(ctx, Uri.parse("android.resource://" + ctx.getPackageName() + "/" + res));
            final int[] plays = { 0 };
            mp.setOnCompletionListener(p -> {
                plays[0]++;
                if (plays[0] < 2) {
                    p.seekTo(0);
                    p.start();
                } else {
                    p.release();
                    done.run();
                }
            });
            mp.setOnErrorListener((p, what, extra) -> {
                p.release();
                done.run();
                return true;
            });
            mp.prepare();
            mp.start();
        } catch (Exception e) {
            done.run();
            return;
        }
        // Por las dudas: el aviso nunca retiene el sistema más de 8 segundos.
        new Handler(Looper.getMainLooper()).postDelayed(done, 8000);
    }
}
