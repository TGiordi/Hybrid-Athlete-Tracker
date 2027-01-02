package io.github.tgiordi.hat;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.List;
import org.json.JSONArray;

/**
 * Puente entre la app y HatTrackService: arrancar, pausar, seguir y terminar el recorrido,
 * leer los puntos grabados y pedir que Android no corte HAT para ahorrar batería.
 */
@CapacitorPlugin(
    name = "HatTrack",
    permissions = {
        @Permission(strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, alias = "location")
    }
)
public class HatTrackPlugin extends Plugin {

    private String permText() {
        PermissionState s = getPermissionState("location");
        return s == PermissionState.GRANTED ? "granted" : s == PermissionState.DENIED ? "denied" : "prompt";
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "afterPermission");
            return;
        }
        doStart(call);
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("permission", permText());
            call.resolve(ret);
            return;
        }
        doStart(call);
    }

    private void doStart(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences sp = HatTrackService.prefs(ctx);
        String id = call.getString("id", "");
        // Un recorrido nuevo empieza con el archivo vacío; el mismo recorrido sigue agregando puntos.
        if (!id.equals(sp.getString("id", ""))) {
            HatTrackService.file(ctx).delete();
        }
        sp.edit()
            .putString("id", id)
            .putString("title", call.getString("title", "Recorrido"))
            .putBoolean("active", true)
            .putBoolean("paused", Boolean.TRUE.equals(call.getBoolean("paused", false)))
            .apply();
        try {
            HatTrackService.send(ctx, "START");
        } catch (Exception e) {
            call.reject("No se pudo arrancar la grabación: " + e.getMessage());
            return;
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("permission", "granted");
        call.resolve(ret);
    }

    @PluginMethod
    public void pause(PluginCall call) { action(call, "PAUSE"); }

    @PluginMethod
    public void resume(PluginCall call) { action(call, "RESUME"); }

    @PluginMethod
    public void stop(PluginCall call) { action(call, "STOP"); }

    private void action(PluginCall call, String what) {
        Context ctx = getContext();
        SharedPreferences sp = HatTrackService.prefs(ctx);
        if ("STOP".equals(what)) {
            sp.edit().putBoolean("active", false).apply();
            if (HatTrackService.running) {
                try { HatTrackService.send(ctx, "STOP"); } catch (Exception ignore) { }
            }
        } else if (sp.getBoolean("active", false)) {
            sp.edit().putBoolean("paused", "PAUSE".equals(what)).apply();
            try { HatTrackService.send(ctx, what); } catch (Exception ignore) { }
        }
        call.resolve();
    }

    // Borra lo grabado (al guardar o descartar el recorrido).
    @PluginMethod
    public void clear(PluginCall call) {
        Context ctx = getContext();
        HatTrackService.prefs(ctx).edit().clear().apply();
        HatTrackService.file(ctx).delete();
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences sp = HatTrackService.prefs(ctx);
        JSObject ret = new JSObject();
        ret.put("id", sp.getString("id", ""));
        ret.put("active", sp.getBoolean("active", false));
        ret.put("paused", sp.getBoolean("paused", false));
        ret.put("running", HatTrackService.running);
        ret.put("lastFix", HatTrackService.lastFixAt);
        ret.put("accuracy", HatTrackService.lastAccuracy);
        ret.put("permission", permText());
        boolean gpsOn = true;
        LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        if (lm != null) {
            try { gpsOn = lm.isProviderEnabled(LocationManager.GPS_PROVIDER); } catch (Exception ignore) { }
        }
        ret.put("gpsOn", gpsOn);
        ret.put("battery", ignoringBattery(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void points(PluginCall call) {
        int from = call.getInt("from", 0);
        List<double[]> list = HatTrackService.read(getContext(), Math.max(0, from));
        JSArray arr = new JSArray();
        for (double[] p : list) {
            JSONArray one = new JSONArray();
            try {
                one.put(p[0]);
                one.put(p[1]);
                one.put((long) p[2]);
            } catch (Exception ignore) { }
            arr.put(one);
        }
        JSObject ret = new JSObject();
        ret.put("points", arr);
        ret.put("from", from);
        call.resolve(ret);
    }

    static boolean ignoringBattery(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        return pm == null || pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
    }

    // Muestra el cartel de Android para que HAT pueda funcionar sin restricciones de batería.
    @PluginMethod
    public void requestBattery(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        if (ignoringBattery(ctx)) {
            ret.put("battery", true);
            call.resolve(ret);
            return;
        }
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + ctx.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
        } catch (Exception e) {
            try {
                Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(i);
            } catch (Exception ignore) { }
        }
        ret.put("battery", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Context ctx = getContext();
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
        } catch (Exception ignore) { }
        call.resolve();
    }

    @PluginMethod
    public void openGps(PluginCall call) {
        Context ctx = getContext();
        try {
            Intent i = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
        } catch (Exception ignore) { }
        call.resolve();
    }
}
