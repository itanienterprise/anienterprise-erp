package com.anienterprise.erp;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;

/**
 * Receives AlarmManager heartbeats and service revival broadcasts.
 * Safe on Android 12-15: avoids PendingIntent.getService() background restrictions.
 * If starting the foreground service is blocked by Android 15 / OEM battery policies,
 * it still sends a direct telemetry ping using goAsync().
 */
public class MdmAlarmReceiver extends BroadcastReceiver {
    private static final String TAG = "MdmAlarmReceiver";
    public static final String ACTION_HEARTBEAT = "com.anienterprise.erp.MDM_HEARTBEAT";
    public static final String ACTION_REVIVE = "com.anienterprise.erp.MDM_REVIVE";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null) return;
        SharedPreferences prefs = context.getSharedPreferences(MdmTelemetryHelper.PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean("is_tracking_enabled", true)) return;

        // Ensure periodic WorkManager watchdog stays armed
        MdmWatchdogWorker.schedule(context);

        // Try to wake/revive the foreground service first
        boolean serviceStarted = MdmLocationService.startServiceSafe(context, ACTION_HEARTBEAT);

        // If Android 15 / HONOR blocked FGS start from background, still send a direct ping here
        if (!serviceStarted) {
            Log.i(TAG, "Foreground service start restricted in background; sending direct fallback ping");
            final PendingResult pendingResult = goAsync();
            final Context appContext = context.getApplicationContext();
            new Thread(() -> {
                try {
                    MdmTelemetryHelper.sendTelemetryPing(appContext, null, false);
                } catch (Exception e) {
                    Log.w(TAG, "Fallback ping failed: " + e.getMessage());
                } finally {
                    pendingResult.finish();
                }
            }).start();
        }
    }
}
