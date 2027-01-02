package io.github.tgiordi.hat;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.io.FileWriter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Grabación del recorrido de HAT.
 * Es un servicio en primer plano con su propia notificación: mide con el GPS y guarda cada punto en un
 * archivo del celular. No depende de la pantalla de la app, así que sigue aunque Android cierre la app
 * para ahorrar memoria. Si Android corta el servicio, lo vuelve a arrancar (START_STICKY) y sigue
 * agregando puntos al mismo archivo.
 */
public class HatTrackService extends Service implements LocationListener {
    static final String PREFS = "hat_track";
    static final String FILE = "hat_track.csv";
    static final String CHANNEL = "hat-recorrido";
    static final int NOTIF_ID = 28352;

    // Mismos filtros que la app: precisión de hasta 35 m, pasos de 4 m o más y saltos de hasta 108 km/h.
    static final float MAX_ACCURACY_M = 35f;
    static final float MIN_STEP_M = 4f;
    static final float MAX_SPEED_MS = 30f;

    // Estado a la vista del plugin (mismo proceso).
    static volatile boolean running = false;
    static volatile long lastFixAt = 0;
    static volatile float lastAccuracy = 999f;
    static volatile boolean providerOff = false;

    private LocationManager lm;
    private PowerManager.WakeLock wake;
    private double lastLat = Double.NaN, lastLng = Double.NaN;
    private long lastT = 0;
    private int count = 0;
    private double distance = 0;
    private long lastNotif = 0;
    private boolean listening = false;

    static SharedPreferences prefs(Context ctx) { return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    static File file(Context ctx) { return new File(ctx.getFilesDir(), FILE); }

    static void send(Context ctx, String action) {
        Intent i = new Intent(ctx, HatTrackService.class);
        i.setAction(action);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i);
        else ctx.startService(i);
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        loadState();
    }

    // Retoma lo ya grabado (si el servicio se reinició): último punto, cantidad y distancia.
    private void loadState() {
        count = 0; distance = 0; lastLat = Double.NaN; lastT = 0;
        File f = file(this);
        if (!f.exists()) return;
        try (BufferedReader r = new BufferedReader(new FileReader(f))) {
            String line;
            while ((line = r.readLine()) != null) {
                String[] p = line.split(",");
                if (p.length < 3) continue;
                double lat = Double.parseDouble(p[0]);
                double lng = Double.parseDouble(p[1]);
                long t = Long.parseLong(p[2]);
                if (!Double.isNaN(lastLat)) distance += between(lastLat, lastLng, lat, lng);
                lastLat = lat; lastLng = lng; lastT = t;
                count++;
            }
        } catch (Exception ignore) { }
    }

    static float between(double la1, double lo1, double la2, double lo2) {
        float[] out = new float[1];
        Location.distanceBetween(la1, lo1, la2, lo2, out);
        return out[0];
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences sp = prefs(this);
        String action = intent != null ? intent.getAction() : null;
        if ("STOP".equals(action)) {
            sp.edit().putBoolean("active", false).apply();
            stopEverything();
            return START_NOT_STICKY;
        }
        if (action == null && !sp.getBoolean("active", false)) {
            // Reinicio de Android sin recorrido abierto: nada que hacer.
            stopSelf();
            return START_NOT_STICKY;
        }
        if ("PAUSE".equals(action)) sp.edit().putBoolean("paused", true).apply();
        if ("RESUME".equals(action) || "START".equals(action)) sp.edit().putBoolean("paused", false).apply();
        if ("START".equals(action)) sp.edit().putBoolean("active", true).apply();

        if (!goForeground()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        running = true;
        boolean paused = sp.getBoolean("paused", false);
        if (paused) stopListening(); else startListening();
        updateNotification(true);
        return START_STICKY;
    }

    private boolean goForeground() {
        try {
            Notification n = buildNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(NOTIF_ID, n);
            return true;
        } catch (Exception e) {
            // Sin permiso de ubicación o arranque no permitido en segundo plano.
            return false;
        }
    }

    private void startListening() {
        if (listening || lm == null) return;
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return;
        try {
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, this, Looper.getMainLooper());
            listening = true;
            providerOff = !lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
        } catch (Exception ignore) { }
        if (wake == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hat:recorrido");
                wake.setReferenceCounted(false);
            }
        }
        if (wake != null) wake.acquire(14L * 60 * 60 * 1000);
    }

    private void stopListening() {
        if (listening && lm != null) {
            try { lm.removeUpdates(this); } catch (Exception ignore) { }
        }
        listening = false;
        if (wake != null && wake.isHeld()) wake.release();
    }

    private void stopEverything() {
        stopListening();
        running = false;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
            else stopForeground(true);
        } catch (Exception ignore) { }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        stopListening();
        running = false;
        super.onDestroy();
    }

    @Override
    public void onLocationChanged(Location loc) {
        lastFixAt = System.currentTimeMillis();
        lastAccuracy = loc.hasAccuracy() ? loc.getAccuracy() : 999f;
        providerOff = false;
        if (prefs(this).getBoolean("paused", false)) return;
        if (lastAccuracy > MAX_ACCURACY_M) return;
        double lat = loc.getLatitude();
        double lng = loc.getLongitude();
        long t = loc.getTime() > 0 ? loc.getTime() : lastFixAt;
        float step = 0;
        if (!Double.isNaN(lastLat)) {
            step = between(lastLat, lastLng, lat, lng);
            double dt = (t - lastT) / 1000.0;
            if (step < MIN_STEP_M) return;
            if (dt > 0 && step / dt > MAX_SPEED_MS) return;
        }
        try (FileWriter w = new FileWriter(file(this), true)) {
            w.write(String.format(Locale.US, "%.6f,%.6f,%d\n", lat, lng, t));
        } catch (Exception e) {
            return;
        }
        distance += step;
        lastLat = lat; lastLng = lng; lastT = t;
        count++;
        updateNotification(false);
    }

    @Override public void onProviderEnabled(String provider) { providerOff = false; }
    @Override public void onProviderDisabled(String provider) { providerOff = true; updateNotification(true); }
    @Override public void onStatusChanged(String provider, int status, Bundle extras) { }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Recorrido en curso", NotificationManager.IMPORTANCE_LOW);
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    private Notification buildNotification() {
        ensureChannel();
        SharedPreferences sp = prefs(this);
        boolean paused = sp.getBoolean("paused", false);
        String title = sp.getString("title", "Recorrido");
        String km = String.format(Locale.forLanguageTag("es-AR"), "%.1f km", distance / 1000.0);
        String text = paused ? "En pausa, " + km
            : providerOff ? "El GPS del celular está apagado. Prendelo para seguir midiendo."
            : km + " grabados. Podés apagar la pantalla.";
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse("hat://abrir?ruta=%23%2Frecorrido"));
        open.setPackage(getPackageName());
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 28352, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(getResources().getIdentifier("ic_stat_hat", "drawable", getPackageName()))
            .setContentTitle(title + (paused ? " en pausa" : " en curso"))
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(pi)
            .build();
    }

    private void updateNotification(boolean force) {
        long now = System.currentTimeMillis();
        if (!force && now - lastNotif < 10000) return;
        lastNotif = now;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            try { nm.notify(NOTIF_ID, buildNotification()); } catch (Exception ignore) { }
        }
    }

    // Lee los puntos guardados desde la posición "from".
    static List<double[]> read(Context ctx, int from) {
        List<double[]> out = new ArrayList<>();
        File f = file(ctx);
        if (!f.exists()) return out;
        try (BufferedReader r = new BufferedReader(new FileReader(f))) {
            String line;
            int i = 0;
            while ((line = r.readLine()) != null) {
                if (i++ < from) continue;
                String[] p = line.split(",");
                if (p.length < 3) continue;
                try {
                    out.add(new double[] { Double.parseDouble(p[0]), Double.parseDouble(p[1]), Double.parseDouble(p[2]) });
                } catch (NumberFormatException ignore) { }
            }
        } catch (Exception ignore) { }
        return out;
    }
}
