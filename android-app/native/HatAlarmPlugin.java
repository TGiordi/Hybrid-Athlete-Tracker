package io.github.tgiordi.hat;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONArray;

/**
 * Alarma de fin de descanso de HAT.
 * Usa setAlarmClock (como las apps de despertador): Android la entrega a horario aunque el celular
 * esté bloqueado o en ahorro de energía. Al sonar, HatAlarmReceiver baja el resto del audio,
 * reproduce el sonido de HAT, vibra y muestra la notificación.
 */
@CapacitorPlugin(
    name = "HatAlarm",
    permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications") }
)
public class HatAlarmPlugin extends Plugin {

    static PendingIntent firePending(Context ctx, int id, String title, String body, boolean duck, int flags) {
        Intent i = new Intent(ctx, HatAlarmReceiver.class);
        i.setAction("io.github.tgiordi.hat.ALARM_" + id);
        i.putExtra("id", id);
        i.putExtra("title", title);
        i.putExtra("body", body);
        i.putExtra("duck", duck);
        return PendingIntent.getBroadcast(ctx, id, i, flags | PendingIntent.FLAG_IMMUTABLE);
    }

    static PendingIntent openApp(Context ctx, int id) {
        Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (launch == null) launch = new Intent(ctx, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, 1000 + id, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @PluginMethod
    public void schedule(PluginCall call) {
        Integer id = call.getInt("id");
        Long at = call.getLong("at");
        if (id == null || at == null) {
            call.reject("Faltan datos de la alarma");
            return;
        }
        String title = call.getString("title", "HAT");
        String body = call.getString("body", "");
        boolean duck = Boolean.TRUE.equals(call.getBoolean("duck", true));
        Context ctx = getContext();
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        PendingIntent fire = firePending(ctx, id, title, body, duck, PendingIntent.FLAG_UPDATE_CURRENT);
        String mode = "alarm_clock";
        try {
            am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, openApp(ctx, id)), fire);
        } catch (SecurityException e) {
            // Sin permiso de alarma exacta (no debería pasar con USE_EXACT_ALARM): queda la menos precisa.
            mode = "inexact";
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, fire);
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("mode", mode);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        Integer id = call.getInt("id");
        if (id == null) {
            call.reject("Falta el número de alarma");
            return;
        }
        Context ctx = getContext();
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        PendingIntent fire = firePending(ctx, id, "", "", true, PendingIntent.FLAG_NO_CREATE);
        if (fire != null) {
            am.cancel(fire);
            fire.cancel();
        }
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(id);
        call.resolve();
    }

    // ---------- Avisos del día (comidas, preparación, recordatorios) ----------
    @PluginMethod
    public void setReminders(PluginCall call) {
        JSArray items = call.getArray("items");
        Context ctx = getContext();
        JSONArray next;
        try { next = new JSONArray(items == null ? "[]" : items.toString()); } catch (Exception e) { next = new JSONArray(); }
        HatReminderReceiver.cancelAll(ctx, HatReminderReceiver.loadItems(ctx));
        HatReminderReceiver.saveItems(ctx, next);
        boolean exact = HatReminderReceiver.scheduleAll(ctx, next);
        JSObject ret = new JSObject();
        ret.put("count", next.length());
        ret.put("exact", exact);
        call.resolve(ret);
    }

    @PluginMethod
    public void takeDone(PluginCall call) {
        JSONArray done = HatReminderReceiver.takeDone(getContext());
        JSObject ret = new JSObject();
        try { ret.put("items", new JSArray(done.toString())); } catch (Exception e) { ret.put("items", new JSArray()); }
        call.resolve(ret);
    }

    @PluginMethod
    public void ensurePermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            resolveGranted(call, true);
            return;
        }
        requestPermissionForAlias("notifications", call, "permCallback");
    }

    @PermissionCallback
    private void permCallback(PluginCall call) {
        resolveGranted(call, getPermissionState("notifications") == PermissionState.GRANTED);
    }

    private void resolveGranted(PluginCall call, boolean granted) {
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }
}
