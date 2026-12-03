package com.anienterprise.erp;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.os.CancellationSignal;
import android.util.Log;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Shared MDM telemetry helper used by MdmLocationService, MdmAlarmReceiver, and MdmWatchdogWorker.
 * Ensures pings succeed reliably even when the app UI is closed or Android 15 / HONOR restricts FGS restarts.
 */
public final class MdmTelemetryHelper {
    private static final String TAG = "MdmTelemetryHelper";
    public static final String PREFS_NAME = "mdm_prefs";
    public static final String KEY_LAST_SUCCESS_PING_MS = "last_successful_ping_ms";
    public static final String KEY_LAST_REGISTERED_MS = "last_registered_ms";

    private static final Executor LOCATION_EXECUTOR = Executors.newSingleThreadExecutor();

    private MdmTelemetryHelper() {}

    public static boolean hasLocationPermission(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    public static String resolveServerUrl(Context context, SharedPreferences prefs) {
        String defaultUrl = "https://erp.anienterprises.com.bd";
        try {
            int resId = context.getResources().getIdentifier("server_url", "string", context.getPackageName());
            if (resId != 0) {
                defaultUrl = context.getString(resId);
            }
        } catch (Exception ignored) {}

        String serverUrl = prefs.getString("server_url", defaultUrl);
        if (serverUrl == null || serverUrl.trim().isEmpty()
            || serverUrl.contains("localhost") || serverUrl.contains("192.168.0.27")
            || (defaultUrl.startsWith("https://") && serverUrl.contains("189.31.39.166"))) {
            serverUrl = defaultUrl;
        }
        return serverUrl.replaceAll("/+$", "");
    }

    public static String resolveDeviceId(Context context, SharedPreferences prefs) {
        String deviceId = prefs.getString("device_id", "");
        if (deviceId == null || deviceId.trim().isEmpty()) {
            String androidId = "";
            try {
                androidId = android.provider.Settings.Secure.getString(
                    context.getContentResolver(),
                    android.provider.Settings.Secure.ANDROID_ID
                );
            } catch (Exception ignored) {}
            if (androidId != null && !androidId.trim().isEmpty()) {
                deviceId = "DEV-" + androidId.toUpperCase();
            } else {
                deviceId = "DEV-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase()
                    + "-" + Long.toString(System.currentTimeMillis(), 36).toUpperCase();
            }
            prefs.edit().putString("device_id", deviceId).apply();
        }
        return deviceId;
    }

    public static boolean isWithinShift(SharedPreferences prefs) {
        String mode = prefs.getString("tracking_mode", "shift");
        if ("always".equalsIgnoreCase(mode)) {
            return true;
        }

        long evaluatedAt = prefs.getLong("shift_evaluated_at", 0);
        long nowMs = System.currentTimeMillis();
        if (prefs.contains("server_is_within_shift") && (nowMs - evaluatedAt < 15 * 60 * 1000L)) {
            return prefs.getBoolean("server_is_within_shift", true);
        }

        if (prefs.getBoolean("is_holiday", false)) {
            return false;
        }

        String workDays = prefs.getString("work_days", "");
        if (workDays != null && !workDays.trim().isEmpty()) {
            String[] days = new String[]{"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"};
            java.util.Calendar cal = java.util.Calendar.getInstance();
            String today = days[cal.get(java.util.Calendar.DAY_OF_WEEK) - 1];
            if (!workDays.contains(today)) {
                return false;
            }
        }

        String startTime = prefs.getString("shift_start", "09:00");
        String endTime = prefs.getString("shift_end", "18:00");
        int graceMinutes = prefs.getInt("grace_minutes", 15);

        try {
            String[] sParts = startTime.split(":");
            String[] eParts = endTime.split(":");
            int startMin = Integer.parseInt(sParts[0].trim()) * 60 + (sParts.length > 1 ? Integer.parseInt(sParts[1].trim()) : 0);
            int endMin = Integer.parseInt(eParts[0].trim()) * 60 + (eParts.length > 1 ? Integer.parseInt(eParts[1].trim()) : 0);

            java.util.Calendar cal = java.util.Calendar.getInstance();
            int currentMin = cal.get(java.util.Calendar.HOUR_OF_DAY) * 60 + cal.get(java.util.Calendar.MINUTE);

            int s = (startMin - graceMinutes + 1440) % 1440;
            int e = (endMin + graceMinutes) % 1440;

            if (startMin <= endMin) {
                if (s <= e) {
                    return currentMin >= s && currentMin <= e;
                } else {
                    return currentMin >= s || currentMin <= e;
                }
            } else {
                return currentMin >= s || currentMin <= e;
            }
        } catch (Exception ignored) {
            return true;
        }
    }

    public static boolean isBetterLocation(Location newLoc, Location currentBest) {
        if (newLoc == null) return false;
        if (currentBest == null) return true;

        long timeDelta = newLoc.getTime() - currentBest.getTime();
        boolean isNewer = timeDelta > 0;
        boolean isSignificantlyOlder = timeDelta < -120000L;
        if (isSignificantlyOlder) return false;

        float newAcc = newLoc.hasAccuracy() ? newLoc.getAccuracy() : 9999.0f;
        float bestAcc = currentBest.hasAccuracy() ? currentBest.getAccuracy() : 9999.0f;

        if (bestAcc <= 35.0f && newAcc > 70.0f && timeDelta < 10 * 60 * 1000L) {
            return false;
        }
        if (newAcc < bestAcc) {
            return true;
        }
        if (isNewer && newAcc <= 40.0f) {
            return true;
        }
        if (timeDelta > 5 * 60 * 1000L && newAcc <= 150.0f) {
            return true;
        }
        return false;
    }

    /**
     * Requests a fresh location fix synchronously (bounded by timeoutMs) on Android 11+,
     * falling back to best lastKnownLocation (GPS then Network).
     */
    public static Location acquireBestLocation(Context context, Location existingBest, boolean forceFresh, long timeoutMs) {
        Location best = existingBest;
        if (!hasLocationPermission(context)) {
            return best;
        }
        LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return best;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && forceFresh) {
            String provider = null;
            try {
                if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                    provider = LocationManager.GPS_PROVIDER;
                } else if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                    provider = LocationManager.NETWORK_PROVIDER;
                }
            } catch (Exception ignored) {}

            if (provider != null) {
                CountDownLatch latch = new CountDownLatch(1);
                AtomicReference<Location> freshRef = new AtomicReference<>(null);
                CancellationSignal cancelSignal = new CancellationSignal();
                try {
                    lm.getCurrentLocation(provider, cancelSignal, LOCATION_EXECUTOR, location -> {
                        freshRef.set(location);
                        latch.countDown();
                    });
                    if (!latch.await(timeoutMs, TimeUnit.MILLISECONDS)) {
                        cancelSignal.cancel();
                    }
                    Location fresh = freshRef.get();
                    if (fresh != null && isBetterLocation(fresh, best)) {
                        best = fresh;
                    }
                } catch (SecurityException ignored) {
                } catch (Exception ignored) {}
            }
        }

        try {
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                Location lastGps = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                if (isBetterLocation(lastGps, best)) {
                    best = lastGps;
                }
            }
            if (best == null || (best.hasAccuracy() && best.getAccuracy() > 100.0f)) {
                if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                    Location lastNet = lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                    if (isBetterLocation(lastNet, best)) {
                        best = lastNet;
                    }
                }
            }
        } catch (SecurityException ignored) {
        } catch (Exception ignored) {}

        return best;
    }

    /**
     * Sends a telemetry ping directly to the ERP server.
     * If the server responds with pingRequested=true, immediately acquires a fresh GPS fix and sends a follow-up ping.
     */
    public static Location sendTelemetryPing(Context context, Location cachedLocation, boolean forceFreshLocation) {
        if (context == null) return cachedLocation;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean("is_tracking_enabled", true)) return cachedLocation;

        String serverUrl = resolveServerUrl(context, prefs);
        String deviceId = resolveDeviceId(context, prefs);
        String employeeId = prefs.getString("employee_id", "");
        String employeeName = prefs.getString("employee_name", "");
        String employeeEmpId = prefs.getString("employee_emp_id", "");

        // Battery
        int batteryLevel = -1;
        boolean isCharging = false;
        try {
            Intent batteryIntent = context.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (batteryIntent != null) {
                int rawLevel = batteryIntent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int scale = batteryIntent.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
                int status = batteryIntent.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                isCharging = (status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL);
                if (scale > 0 && rawLevel >= 0) {
                    batteryLevel = Math.round((rawLevel / (float) scale) * 100);
                }
            }
        } catch (Exception ignored) {}

        // Network
        String networkType = "cellular";
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(cm.getActiveNetwork());
                if (caps != null) {
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                        networkType = "wifi";
                    } else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) {
                        networkType = "cellular";
                    }
                }
            }
        } catch (Exception ignored) {}

        // GPS hardware state
        boolean isGpsHardwareEnabled = false;
        try {
            LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
            if (lm != null) {
                isGpsHardwareEnabled = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
            }
        } catch (Exception ignored) {}

        boolean withinShift = isWithinShift(prefs);
        Location loc = cachedLocation;
        if (withinShift || forceFreshLocation) {
            boolean needFresh = forceFreshLocation || loc == null
                || (System.currentTimeMillis() - loc.getTime() > 90 * 1000L);
            loc = acquireBestLocation(context, loc, needFresh, forceFreshLocation ? 8000L : 4000L);
        }

        long now = System.currentTimeMillis();
        long lastReg = prefs.getLong(KEY_LAST_REGISTERED_MS, 0L);

        // 1. Re-register once every 30 minutes
        if (now - lastReg > 30 * 60 * 1000L) {
            try {
                JSONObject reg = new JSONObject();
                reg.put("deviceId", deviceId);
                reg.put("deviceModel", Build.MANUFACTURER + " " + Build.MODEL);
                reg.put("manufacturer", Build.MANUFACTURER);
                reg.put("osVersion", "android " + Build.VERSION.RELEASE);
                reg.put("platform", "android");
                reg.put("appVersion", "1.0.0");
                if (batteryLevel >= 0) reg.put("batteryLevel", batteryLevel);
                reg.put("isCharging", isCharging);
                reg.put("networkType", networkType);
                if (!employeeId.isEmpty()) reg.put("employeeId", employeeId);
                if (!employeeName.isEmpty()) reg.put("employeeName", employeeName);
                if (!employeeEmpId.isEmpty()) reg.put("employeeEmpId", employeeEmpId);

                String regRes = httpPost(serverUrl + "/api/mdm/register", reg.toString());
                if (regRes != null && !regRes.trim().isEmpty()) {
                    parseShiftFromResponse(prefs, regRes);
                    prefs.edit().putLong(KEY_LAST_REGISTERED_MS, now).apply();
                }
            } catch (Exception e) {
                Log.w(TAG, "Register failed: " + e.getMessage());
            }
        }

        // 2. Send telemetry ping
        boolean pingRequestedByServer = false;
        try {
            JSONObject ping = new JSONObject();
            ping.put("deviceId", deviceId);
            if (batteryLevel >= 0) ping.put("batteryLevel", batteryLevel);
            ping.put("isCharging", isCharging);
            ping.put("networkType", networkType);
            ping.put("isGpsEnabled", isGpsHardwareEnabled);
            ping.put("trackingPermission", hasLocationPermission(context) ? "granted" : "denied");
            if (forceFreshLocation) {
                ping.put("isForcedRefresh", true);
            }

            if ((withinShift || forceFreshLocation) && loc != null) {
                JSONObject locObj = new JSONObject();
                locObj.put("lat", loc.getLatitude());
                locObj.put("lng", loc.getLongitude());
                locObj.put("accuracy", loc.getAccuracy());
                locObj.put("speed", Math.round(loc.getSpeed() * 3.6f));
                locObj.put("heading", loc.getBearing());
                locObj.put("altitude", loc.getAltitude());
                ping.put("location", locObj);
            }

            String pingRes = httpPost(serverUrl + "/api/mdm/ping", ping.toString());
            if (pingRes != null && !pingRes.trim().isEmpty()) {
                prefs.edit().putLong(KEY_LAST_SUCCESS_PING_MS, System.currentTimeMillis()).apply();
                parseShiftFromResponse(prefs, pingRes);
                try {
                    JSONObject resObj = new JSONObject(pingRes);
                    pingRequestedByServer = resObj.optBoolean("pingRequested", false);
                } catch (Exception ignored) {}
            }
        } catch (Exception e) {
            Log.w(TAG, "Ping failed: " + e.getMessage());
        }

        // 3. If admin requested an on-demand ping and we didn't just do a forced refresh, acquire fresh GPS & re-send
        if (pingRequestedByServer && !forceFreshLocation) {
            loc = sendTelemetryPing(context, loc, true);
        }

        return loc;
    }

    private static void parseShiftFromResponse(SharedPreferences prefs, String responseJson) {
        try {
            JSONObject resObj = new JSONObject(responseJson);
            if (resObj.has("shift") && !resObj.isNull("shift")) {
                JSONObject sObj = resObj.getJSONObject("shift");
                SharedPreferences.Editor ed = prefs.edit();
                if (sObj.has("trackingMode")) ed.putString("tracking_mode", sObj.getString("trackingMode"));
                if (sObj.has("startTime") && !sObj.isNull("startTime")) ed.putString("shift_start", sObj.getString("startTime"));
                if (sObj.has("endTime") && !sObj.isNull("endTime")) ed.putString("shift_end", sObj.getString("endTime"));
                if (sObj.has("graceMinutes")) ed.putInt("grace_minutes", sObj.getInt("graceMinutes"));
                if (sObj.has("isHoliday")) ed.putBoolean("is_holiday", sObj.getBoolean("isHoliday"));
                if (sObj.has("isWithinShift")) ed.putBoolean("server_is_within_shift", sObj.getBoolean("isWithinShift"));
                ed.putLong("shift_evaluated_at", System.currentTimeMillis());
                ed.apply();
            }
        } catch (Exception ignored) {}
    }

    public static String httpPost(String targetUrl, String json) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(targetUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("User-Agent", "ANI-ERP-MDM-Android/1.0");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            conn.setDoOutput(true);

            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes, 0, bytes.length);
                os.flush();
            }

            int code = conn.getResponseCode();
            InputStream is = (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream();
            if (is != null) {
                BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) {
                    sb.append(line);
                }
                reader.close();
                return (code >= 200 && code < 400) ? sb.toString() : null;
            }
        } catch (Exception e) {
            Log.w(TAG, "HTTP POST error (" + targetUrl + "): " + e.getMessage());
        } finally {
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
        }
        return null;
    }
}
