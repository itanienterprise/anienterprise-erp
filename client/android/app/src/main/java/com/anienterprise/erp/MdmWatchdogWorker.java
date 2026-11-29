package com.anienterprise.erp;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import java.util.concurrent.TimeUnit;

/**
 * WorkManager periodic watchdog (runs every 15 minutes).
 * Guarantees that even if HONOR MagicOS or Android 15 kills MdmLocationService,
 * the device still revives the service (when permitted) and sends fresh battery,
 * network, and GPS telemetry to the ERP server.
 */
public class MdmWatchdogWorker extends Worker {
    private static final String TAG = "MdmWatchdogWorker";
    private static final String UNIQUE_WORK_NAME = "ani_erp_mdm_watchdog";

    public MdmWatchdogWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    public static void schedule(Context context) {
        if (context == null) return;
        try {
            Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();

            PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
                MdmWatchdogWorker.class,
                15,
                TimeUnit.MINUTES
            )
                .setConstraints(constraints)
                .build();

            WorkManager.getInstance(context.getApplicationContext())
                .enqueueUniquePeriodicWork(
                    UNIQUE_WORK_NAME,
                    ExistingPeriodicWorkPolicy.KEEP,
                    request
                );
        } catch (Exception e) {
            Log.w(TAG, "Failed to schedule watchdog: " + e.getMessage());
        }
    }

    public static void cancel(Context context) {
        if (context == null) return;
        try {
            WorkManager.getInstance(context.getApplicationContext())
                .cancelUniqueWork(UNIQUE_WORK_NAME);
        } catch (Exception ignored) {}
    }

    @NonNull
    @Override
    public Result doWork() {
        Context appContext = getApplicationContext();
        SharedPreferences prefs = appContext.getSharedPreferences(MdmTelemetryHelper.PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean("is_tracking_enabled", true)) {
            return Result.success();
        }

        // Try reviving the foreground service if it was killed
        MdmLocationService.startServiceSafe(appContext, MdmAlarmReceiver.ACTION_HEARTBEAT);

        // If no successful ping in the last 90 seconds, send one directly from the Worker
        long lastPing = prefs.getLong(MdmTelemetryHelper.KEY_LAST_SUCCESS_PING_MS, 0L);
        if (System.currentTimeMillis() - lastPing > 90 * 1000L) {
            MdmTelemetryHelper.sendTelemetryPing(appContext, null, false);
        }

        return Result.success();
    }
}
