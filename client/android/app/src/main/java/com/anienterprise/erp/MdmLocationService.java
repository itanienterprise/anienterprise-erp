package com.anienterprise.erp;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

/**
 * Native Android Foreground Service for 24/7 background location and telemetry tracking.
 * - Runs continuously even when app is closed, minimized, screen is off, or phone is sleeping.
 * - Uses MdmAlarmReceiver (BroadcastReceiver) + MdmWatchdogWorker (WorkManager) for Android 12-15 / HONOR resilience.
 * - Supports server-initiated remote ping requests even when the app UI/WebView is completely closed.
 */
public class MdmLocationService extends Service {
    private static final String TAG = "MdmLocationService";
    private static final String CHANNEL_ID = "mdm_silent_service";
    private static final int NOTIFICATION_ID = 9001;
    private static final long PING_INTERVAL_MS = 30000L; // Every 30 seconds
    private static final String ACTION_HEARTBEAT = MdmAlarmReceiver.ACTION_HEARTBEAT;

    private PowerManager.WakeLock wakeLock;
    private LocationManager locationManager;
    private LocationListener locationListener;
    private volatile Location lastLocation = null;

    private HandlerThread handlerThread;
    private Handler backgroundHandler;
    private Runnable pingRunnable;
    private boolean isRunning = false;

    public static void startService(Context context) {
        startServiceSafe(context, null);
    }

    /**
     * Safely starts the foreground service. Returns false if Android 12-15 blocks FGS start from background.
     */
    public static boolean startServiceSafe(Context context, @Nullable String action) {
        if (context == null) return false;
        if (!MdmTelemetryHelper.hasLocationPermission(context)) {
            return false;
        }
        try {
            Intent intent = new Intent(context, MdmLocationService.class);
            if (action != null) {
                intent.setAction(action);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
            return true;
        } catch (Exception e) {
            Log.w(TAG, "Unable to start foreground service: " + e.getMessage());
            return false;
        }
    }

    public static void stopService(Context context) {
        if (context == null) return;
        try {
            MdmWatchdogWorker.cancel(context);
            Intent intent = new Intent(context, MdmLocationService.class);
            context.stopService(intent);
        } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        if (!startForegroundNotification()) {
            stopSelf();
            return;
        }
        acquireWakeLock();
        initBackgroundThread();
        setupLocationTracking();
        startTelemetryLoop();
        scheduleNextAlarmPing();
        MdmWatchdogWorker.schedule(this);
    }

    private void initBackgroundThread() {
        if (handlerThread == null) {
            handlerThread = new HandlerThread("MdmTelemetryThread");
            handlerThread.start();
            backgroundHandler = new Handler(handlerThread.getLooper());
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!startForegroundNotification()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        acquireWakeLock();

        if (intent != null && ACTION_HEARTBEAT.equals(intent.getAction())) {
            if (backgroundHandler != null) {
                backgroundHandler.post(this::sendTelemetryPing);
            } else {
                new Thread(this::sendTelemetryPing).start();
            }
            scheduleNextAlarmPing();
            return START_STICKY;
        }

        if (!isRunning) {
            startTelemetryLoop();
        }
        scheduleNextAlarmPing();
        MdmWatchdogWorker.schedule(this);
        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        // User swiped the app away from Recent Apps list: schedule revival via BroadcastReceiver (Android 12-15 safe)
        try {
            Intent restartIntent = new Intent(getApplicationContext(), MdmAlarmReceiver.class);
            restartIntent.setAction(MdmAlarmReceiver.ACTION_REVIVE);
            PendingIntent pendingIntent = PendingIntent.getBroadcast(
                getApplicationContext(),
                101,
                restartIntent,
                PendingIntent.FLAG_ONE_SHOT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
            );
            scheduleAlarmSafe(SystemClock.elapsedRealtime() + 2000L, pendingIntent);
            MdmWatchdogWorker.schedule(getApplicationContext());
        } catch (Exception e) {
            Log.w(TAG, "onTaskRemoved alarm schedule error: " + e.getMessage());
        }
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                try {
                    nm.deleteNotificationChannel("mdm_tracking_channel");
                } catch (Exception ignored) {}

                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Silent MDM Service",
                    NotificationManager.IMPORTANCE_MIN
                );
                channel.setDescription("Silent background MDM telemetry sync");
                channel.setShowBadge(false);
                channel.setSound(null, null);
                channel.enableVibration(false);
                channel.setLockscreenVisibility(Notification.VISIBILITY_SECRET);
                nm.createNotificationChannel(channel);
            }
        }
    }

    private boolean startForegroundNotification() {
        try {
            Intent launchIntent = new Intent(this, MainActivity.class);
            launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pendingIntent = PendingIntent.getActivity(
                this,
                0,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
            );

            Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("ANI Enterprise ERP")
                .setContentText("Background service active")
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentIntent(pendingIntent)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setVisibility(NotificationCompat.VISIBILITY_SECRET)
                .setShowWhen(false)
                .setSilent(true)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_DEFERRED)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .build();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            return true;
        } catch (Exception e) {
            Log.w(TAG, "startForeground failed: " + e.getMessage());
            return false;
        }
    }

    private void acquireWakeLock() {
        if (wakeLock == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "anienterprise:mdm_wakelock");
                wakeLock.setReferenceCounted(false);
            }
        }
        if (wakeLock != null && !wakeLock.isHeld()) {
            wakeLock.acquire(10 * 60 * 1000L);
        }
    }

    private void setupLocationTracking() {
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (locationManager == null) return;
        initBackgroundThread();
        Looper bgLooper = handlerThread != null ? handlerThread.getLooper() : Looper.getMainLooper();

        locationListener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                if (location != null && MdmTelemetryHelper.isBetterLocation(location, lastLocation)) {
                    lastLocation = location;
                }
            }
            @Override
            public void onStatusChanged(String provider, int status, Bundle extras) {}
            @Override
            public void onProviderEnabled(String provider) {}
            @Override
            public void onProviderDisabled(String provider) {}
        };

        try {
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    10000L,
                    0.0f,
                    locationListener,
                    bgLooper
                );
                Location loc = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                if (MdmTelemetryHelper.isBetterLocation(loc, lastLocation)) lastLocation = loc;
            }

            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                locationManager.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    20000L,
                    0.0f,
                    locationListener,
                    bgLooper
                );
                Location loc = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                if (MdmTelemetryHelper.isBetterLocation(loc, lastLocation)) lastLocation = loc;
            }

            if (locationManager.getAllProviders().contains(LocationManager.PASSIVE_PROVIDER)) {
                locationManager.requestLocationUpdates(
                    LocationManager.PASSIVE_PROVIDER,
                    10000L,
                    0.0f,
                    locationListener,
                    bgLooper
                );
            }
        } catch (SecurityException ignored) {
        } catch (Exception ignored) {}
    }

    private void scheduleAlarmSafe(long triggerAtElapsedMs, PendingIntent pi) {
        AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
        if (am == null || pi == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (am.canScheduleExactAlarms()) {
                    am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsedMs, pi);
                } else {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsedMs, pi);
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsedMs, pi);
            } else {
                am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsedMs, pi);
            }
        } catch (SecurityException se) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsedMs, pi);
                } else {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsedMs, pi);
                }
            } catch (Exception ignored) {}
        } catch (Exception ignored) {}
    }

    private void scheduleNextAlarmPing() {
        try {
            Intent pingIntent = new Intent(this, MdmAlarmReceiver.class);
            pingIntent.setAction(ACTION_HEARTBEAT);
            PendingIntent pi = PendingIntent.getBroadcast(
                this,
                102,
                pingIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
            );
            scheduleAlarmSafe(SystemClock.elapsedRealtime() + PING_INTERVAL_MS, pi);
        } catch (Exception ignored) {}
    }

    private void startTelemetryLoop() {
        isRunning = true;
        initBackgroundThread();

        pingRunnable = new Runnable() {
            @Override
            public void run() {
                try {
                    acquireWakeLock();
                    sendTelemetryPing();
                } catch (Exception e) {
                    Log.w(TAG, "Telemetry loop error: " + e.getMessage());
                }
                if (isRunning && backgroundHandler != null) {
                    backgroundHandler.postDelayed(this, PING_INTERVAL_MS);
                }
                scheduleNextAlarmPing();
            }
        };

        backgroundHandler.post(pingRunnable);
    }

    private void sendTelemetryPing() {
        SharedPreferences prefs = getSharedPreferences(MdmTelemetryHelper.PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean("is_tracking_enabled", true)) return;
        Location updated = MdmTelemetryHelper.sendTelemetryPing(this, lastLocation, false);
        if (updated != null && MdmTelemetryHelper.isBetterLocation(updated, lastLocation)) {
            lastLocation = updated;
        }
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        if (backgroundHandler != null && pingRunnable != null) {
            backgroundHandler.removeCallbacks(pingRunnable);
        }
        if (handlerThread != null) {
            handlerThread.quitSafely();
            handlerThread = null;
        }
        if (locationManager != null && locationListener != null) {
            try {
                locationManager.removeUpdates(locationListener);
            } catch (SecurityException ignored) {}
        }
        if (wakeLock != null && wakeLock.isHeld()) {
            try { wakeLock.release(); } catch (Exception ignored) {}
        }
        super.onDestroy();
    }
}
