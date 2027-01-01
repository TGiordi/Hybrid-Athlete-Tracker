package io.github.tgiordi.hat;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Avisos de HAT (hora de una comida, algo para dejar listo, un recordatorio como la creatina).
 * La app manda la lista de avisos de los próximos días; acá se programan, se muestran a horario
 * y el botón "Hecho" de la notificación lo anota sin abrir la app (la app lo guarda la próxima vez que se abre).
 * Después de reiniciar el celular se vuelven a programar solos.
 */
public class HatReminderReceiver extends BroadcastReceiver {

    static final String CHANNEL = "hat-avisos";
    static final String FIRE = "io.github.tgiordi.hat.AVISO_";
    static final String DONE = "io.github.tgiordi.hat.AVISO_HECHO_";
    static final String PREFS = "hat_avisos";

    @Override
    public void onReceive(Context context, Intent intent) {
        Context ctx = context.getApplicationContext();
        String action = intent.getAction();
        if (action == null) return;
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            scheduleAll(ctx, loadItems(ctx));
            return;
        }
        if (action.startsWith(DONE)) {
            markDone(ctx, intent.getStringExtra("ref"));
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(intent.getIntExtra("id", 0));
            return;
        }
        if (action.startsWith(FIRE)) show(ctx, intent);
    }

    // ---------- Notificación ----------
    static void ensureChannel(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Avisos del día", NotificationManager.IMPORTANCE_DEFAULT);
        ch.setDescription("Comidas, cosas para dejar listas y tus recordatorios");
        nm.createNotificationChannel(ch);
    }

    static void show(Context ctx, Intent intent) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        ensureChannel(ctx);
        int id = intent.getIntExtra("id", 0);
        String title = intent.getStringExtra("title");
        String body = intent.getStringExtra("body");
        String ref = intent.getStringExtra("ref");
        String done = intent.getStringExtra("hecho");
        String route = intent.getStringExtra("ruta");
        int icon = ctx.getResources().getIdentifier("ic_stat_hat", "drawable", ctx.getPackageName());
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(icon != 0 ? icon : android.R.drawable.ic_popup_reminder)
            .setContentTitle(title == null ? "HAT" : title)
            .setContentText(body == null ? "" : body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body == null ? "" : body))
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(openApp(ctx, id, route));
        if (ref != null && !ref.isEmpty()) {
            Intent d = new Intent(ctx, HatReminderReceiver.class);
            d.setAction(DONE + id);
            d.putExtra("id", id);
            d.putExtra("ref", ref);
            PendingIntent pd = PendingIntent.getBroadcast(ctx, id, d, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            b.addAction(0, done == null || done.isEmpty() ? "Hecho" : done, pd);
        }
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(id, b.build());
    }

    // Tocar el aviso abre HAT en la pantalla que corresponde (hat://abrir?ruta=...).
    static PendingIntent openApp(Context ctx, int id, String route) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("hat://abrir?ruta=" + Uri.encode(route == null ? "#/hoy" : route)));
        i.setClass(ctx, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, 200000 + (id % 100000), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ---------- Programación ----------
    static PendingIntent firePending(Context ctx, JSONObject it, int flags) {
        int id = it.optInt("id");
        Intent i = new Intent(ctx, HatReminderReceiver.class);
        i.setAction(FIRE + id);
        i.putExtra("id", id);
        i.putExtra("title", it.optString("title", "HAT"));
        i.putExtra("body", it.optString("body", ""));
        i.putExtra("ref", it.optString("ref", ""));
        i.putExtra("hecho", it.optString("hecho", "Hecho"));
        i.putExtra("ruta", it.optString("ruta", "#/hoy"));
        return PendingIntent.getBroadcast(ctx, id, i, flags | PendingIntent.FLAG_IMMUTABLE);
    }

    static boolean scheduleAll(Context ctx, JSONArray items) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return false;
        boolean exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
        long now = System.currentTimeMillis();
        for (int k = 0; k < items.length(); k++) {
            JSONObject it = items.optJSONObject(k);
            if (it == null) continue;
            long at = it.optLong("at");
            if (at <= now) continue;
            PendingIntent p = firePending(ctx, it, PendingIntent.FLAG_UPDATE_CURRENT);
            try {
                if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p);
                else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p);
            } catch (SecurityException e) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p);
                exact = false;
            }
        }
        return exact;
    }

    static void cancelAll(Context ctx, JSONArray items) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        for (int k = 0; k < items.length(); k++) {
            JSONObject it = items.optJSONObject(k);
            if (it == null) continue;
            PendingIntent p = firePending(ctx, it, PendingIntent.FLAG_NO_CREATE);
            if (p != null) { am.cancel(p); p.cancel(); }
        }
    }

    // ---------- Lo guardado ----------
    static SharedPreferences prefs(Context ctx) { return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    static JSONArray loadItems(Context ctx) {
        try { return new JSONArray(prefs(ctx).getString("items", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    static void saveItems(Context ctx, JSONArray items) { prefs(ctx).edit().putString("items", items.toString()).apply(); }

    static synchronized void markDone(Context ctx, String ref) {
        if (ref == null || ref.isEmpty()) return;
        try {
            JSONArray done = new JSONArray(prefs(ctx).getString("done", "[]"));
            JSONObject o = new JSONObject();
            o.put("ref", ref);
            o.put("at", System.currentTimeMillis());
            done.put(o);
            prefs(ctx).edit().putString("done", done.toString()).commit();
        } catch (Exception ignored) { }
    }

    static synchronized JSONArray takeDone(Context ctx) {
        JSONArray done;
        try { done = new JSONArray(prefs(ctx).getString("done", "[]")); } catch (Exception e) { done = new JSONArray(); }
        prefs(ctx).edit().putString("done", "[]").commit();
        return done;
    }
}
