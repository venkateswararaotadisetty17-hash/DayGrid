package site.daygrid.app.alarms;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.content.res.AssetFileDescriptor;
import android.database.ContentObserver;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.View;
import android.view.WindowManager;
import android.widget.RemoteViews;
import android.widget.TextView;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONObject;
import site.daygrid.app.MainActivity;
import site.daygrid.app.R;

public class AlarmForegroundService extends Service {

    public static final String ACTION_START_ALARM = "site.daygrid.app.service.START_ALARM";
    public static final String ACTION_STOP_ALARM = "site.daygrid.app.service.STOP_ALARM";

    public static final String FG_CHANNEL_ID = "daygrid_alarm_synced_v3";
    public static final String ALARM_CHANNEL_ID = "daygrid_alarm_channel_v2";
    public static final String MILESTONE_CHANNEL_ID = "daygrid_milestone_channel_v1";
    public static final int FOREGROUND_NOTIFICATION_ID = 44019;
    private static final int MILESTONE_NOTIFICATION_ID = 44099;
    private static final String ACTION_VOLUME_CHANGED = "android.media.VOLUME_CHANGED_ACTION";

    // Guaranteed minimum 60 seconds (1 full minute) continuous ringing before auto-stop
    public static final long MIN_RING_DURATION_MS = 60_000L;
    private static final long DEFAULT_RING_DURATION_MS = 90_000L;
    private static final long SCREEN_WAKE_DURATION_MS = 15_000L;

    private static volatile AlarmForegroundService activeServiceInstance;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private MediaPlayer mediaPlayer;
    private PowerManager.WakeLock wakeLock;
    private PowerManager.WakeLock screenWakeLock;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private Vibrator vibrator;
    private WindowManager overlayWindowManager;
    private View overlayBannerView;

    private String activeRingtoneId = "LOUD_ALARM";
    private float activeAppVolume = 1.0f;
    private boolean isActivelyRinging = false;
    private boolean isVibrating = false;
    private boolean systemReceiversRegistered = false;

    private final BroadcastReceiver ringerAndVolumeReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (!isActivelyRinging || intent == null) return;
            String action = intent.getAction();
            if (AudioManager.RINGER_MODE_CHANGED_ACTION.equals(action)
                || ACTION_VOLUME_CHANGED.equals(action)) {
                mainHandler.post(() -> applySystemSoundPolicy());
            }
        }
    };

    private final ContentObserver volumeSettingsObserver = new ContentObserver(mainHandler) {
        @Override
        public void onChange(boolean selfChange) {
            if (isActivelyRinging) {
                applySystemSoundPolicy();
            }
        }
    };

    private final Runnable autoStopRunnable = this::stopRingingAndSelf;

    public static void ensureNotificationChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;

        // 1. System-synced alarm channel using USAGE_NOTIFICATION_RINGTONE (respects Silent / Vibrate / DND)
        NotificationChannel fgChannel = new NotificationChannel(
            FG_CHANNEL_ID,
            "DayGrid Task Alarms (Synced)",
            NotificationManager.IMPORTANCE_HIGH
        );
        fgChannel.setDescription("High-priority heads-up and lock-screen task alarms synced to device ringer mode & volume");
        fgChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        fgChannel.setBypassDnd(false);
        fgChannel.enableVibration(true);
        fgChannel.setVibrationPattern(new long[] { 0, 600, 300, 600, 300 });
        fgChannel.enableLights(true);
        fgChannel.setLightColor(Color.parseColor("#2563EB"));
        Uri defaultFgAlarmUri = Uri.parse(
            ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + context.getPackageName() + "/" + R.raw.alarm_loud_alarm
        );
        AudioAttributes fgRingtoneAttrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        fgChannel.setSound(defaultFgAlarmUri, fgRingtoneAttrs);
        manager.createNotificationChannel(fgChannel);

        // 2. Versioned backup alarm channel configured with USAGE_ALARM + loud WAV
        NotificationChannel alarmChannel = new NotificationChannel(
            ALARM_CHANNEL_ID,
            "DayGrid Task Alarms v2",
            NotificationManager.IMPORTANCE_HIGH
        );
        alarmChannel.setDescription("High-priority exact task alarms on Android Alarm audio stream");
        alarmChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        alarmChannel.setBypassDnd(true);
        alarmChannel.enableVibration(true);
        alarmChannel.setVibrationPattern(new long[] { 0, 600, 300, 600, 300 });
        alarmChannel.enableLights(true);
        alarmChannel.setLightColor(Color.parseColor("#2563EB"));
        Uri defaultAlarmUri = Uri.parse(
            ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + context.getPackageName() + "/" + R.raw.alarm_loud_alarm
        );
        AudioAttributes alarmAttrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        alarmChannel.setSound(defaultAlarmUri, alarmAttrs);
        manager.createNotificationChannel(alarmChannel);

        // 3. Dedicated high-priority milestone channel for 100% daily completion heads-up banners
        NotificationChannel milestoneChannel = new NotificationChannel(
            MILESTONE_CHANNEL_ID,
            "DayGrid Daily Completion Milestones",
            NotificationManager.IMPORTANCE_HIGH
        );
        milestoneChannel.setDescription("High-priority celebration notifications when all daily tasks hit 100%");
        milestoneChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        milestoneChannel.enableVibration(true);
        milestoneChannel.setVibrationPattern(new long[] { 0, 200, 100, 200, 100, 350 });
        milestoneChannel.enableLights(true);
        milestoneChannel.setLightColor(Color.parseColor("#10B981"));
        Uri chimeUri = Uri.parse(
            ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + context.getPackageName() + "/" + R.raw.alarm_gentle_chime
        );
        AudioAttributes notifAttrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        milestoneChannel.setSound(chimeUri, notifAttrs);
        manager.createNotificationChannel(milestoneChannel);
    }

    public static boolean showMilestoneNotification(
        Context context,
        String dateKey,
        int totalTasks
    ) {
        if (totalTasks <= 0) return false;
        Context appContext = context.getApplicationContext();
        ensureNotificationChannels(appContext);

        NotificationManagerCompat compatManager = NotificationManagerCompat.from(appContext);
        if (!compatManager.areNotificationsEnabled()) {
            return false;
        }

        String title = "Congratulations! \uD83C\uDF89 \u2014 100% Complete";
        String body = "All " + totalTasks + " tasks finished for today! Keep your streak going.";

        Intent launchIntent = new Intent(appContext, MainActivity.class);
        launchIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        launchIntent.putExtra(AlarmReceiver.EXTRA_OPEN_TODAY, true);
        launchIntent.putExtra(AlarmReceiver.EXTRA_DATE_KEY, dateKey != null ? dateKey : AlarmStore.getTodayDateKey());

        PendingIntent contentPendingIntent = PendingIntent.getActivity(
            appContext,
            MILESTONE_NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(appContext, MILESTONE_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setColor(Color.parseColor("#10B981"))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setOnlyAlertOnce(false)
            .setVibrate(new long[] { 0, 200, 100, 200, 100, 350 })
            .setContentIntent(contentPendingIntent);

        try {
            compatManager.notify(MILESTONE_NOTIFICATION_ID, builder.build());
            return true;
        } catch (SecurityException ignored) {
            return false;
        }
    }

    public static void stopAlarm(Context context) {
        stopAlarm(context, FOREGROUND_NOTIFICATION_ID);
    }

    public static void stopAlarm(Context context, int notificationId) {
        Context appContext = context.getApplicationContext();
        AlarmStore.setActiveAlarm(appContext, null);
        AlarmRingActivity.finishIfActive();
        AlarmForegroundService active = activeServiceInstance;
        if (active != null) {
            active.removeOverlayBannerAsync();
        }
        Intent stopIntent = new Intent(appContext, AlarmForegroundService.class);
        appContext.stopService(stopIntent);
        NotificationManager nm = (NotificationManager) appContext.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancel(FOREGROUND_NOTIFICATION_ID);
            if (notificationId != FOREGROUND_NOTIFICATION_ID) {
                nm.cancel(notificationId);
            }
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeServiceInstance = this;
        ensureNotificationChannels(this);
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        overlayWindowManager = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP_ALARM.equals(intent.getAction())) {
            stopRingingAndSelf();
            return START_NOT_STICKY;
        }

        String alarmId = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_ALARM_ID) : "daygrid-alarm";
        String taskId = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_TASK_ID) : "";
        String dateKey = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_DATE_KEY) : "";
        String startTime = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_START_TIME) : "";
        String title = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_TITLE) : null;
        String reason = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_REASON) : "";
        String stage = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_STAGE) : "exact_start";
        int leadMinutes = intent != null ? intent.getIntExtra(AlarmReceiver.EXTRA_LEAD_MINUTES, 0) : 0;
        boolean isTest = intent != null && intent.getBooleanExtra(AlarmReceiver.EXTRA_IS_TEST, false);

        String ringtoneId = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_RINGTONE_ID) : null;
        if (ringtoneId == null || ringtoneId.trim().isEmpty()) {
            ringtoneId = AlarmStore.getActiveRingtoneId(this);
        }

        float volume = intent != null
            ? intent.getFloatExtra(AlarmReceiver.EXTRA_VOLUME, AlarmStore.getActiveVolume(this))
            : AlarmStore.getActiveVolume(this);
        volume = Math.max(0.2f, Math.min(1.0f, Float.isNaN(volume) ? 1.0f : volume));

        if (title == null || title.trim().isEmpty()) {
            title = "Scheduled Task";
        }
        if (reason == null) reason = "";
        if (taskId == null) taskId = "";
        if (dateKey == null) dateKey = "";
        if (startTime == null) startTime = "";
        if (stage == null || stage.isEmpty()) stage = "exact_start";

        boolean screenLockedOrOff = AlarmRingActivity.isDeviceLockedOrOff(this);

        activeRingtoneId = ringtoneId;
        activeAppVolume = volume;
        isActivelyRinging = true;

        Notification notification = buildAlarmNotification(
            alarmId,
            taskId,
            dateKey,
            startTime,
            title,
            reason,
            stage,
            leadMinutes,
            ringtoneId,
            isTest
        );
        notification.flags |= Notification.FLAG_NO_CLEAR;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                FOREGROUND_NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            );
        } else {
            startForeground(FOREGROUND_NOTIFICATION_ID, notification);
        }

        long durationMs = Math.max(MIN_RING_DURATION_MS, DEFAULT_RING_DURATION_MS);
        acquireWakeLock(durationMs + 10_000L);
        persistAndNotifyActiveAlarm(taskId, dateKey, startTime, title, reason, stage, leadMinutes, ringtoneId, isTest);

        if (screenLockedOrOff) {
            acquireScreenWakeLock(SCREEN_WAKE_DURATION_MS);
            launchLockScreenAlarmActivity(alarmId, taskId, dateKey, startTime, title, reason, stage, leadMinutes, ringtoneId, isTest);
        } else if (!DayGridAlarmPlugin.isAppInForeground()
            && Settings.canDrawOverlays(this)
            && AlarmStore.isOverlayBannerEnabled(this)) {
            showOverlayBannerAsync(alarmId, taskId, dateKey, startTime, title, reason, stage, leadMinutes, ringtoneId, isTest);
        }

        registerSystemSoundReceivers();
        applySystemSoundPolicy();

        mainHandler.removeCallbacks(autoStopRunnable);
        mainHandler.postDelayed(autoStopRunnable, durationMs);

        return START_NOT_STICKY;
    }

    private Intent buildAlarmActivityIntent(
        Class<?> targetActivity,
        String alarmId,
        String taskId,
        String dateKey,
        String startTime,
        String title,
        String reason,
        String stage,
        int leadMinutes,
        String ringtoneId,
        boolean isTest
    ) {
        Intent intent = new Intent(this, targetActivity);
        intent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        intent.putExtra(AlarmReceiver.EXTRA_ALARM_RINGING, true);
        intent.putExtra(AlarmReceiver.EXTRA_NOTIFICATION_ID, FOREGROUND_NOTIFICATION_ID);
        intent.putExtra(AlarmReceiver.EXTRA_ALARM_ID, alarmId);
        intent.putExtra(AlarmReceiver.EXTRA_TASK_ID, taskId);
        intent.putExtra(AlarmReceiver.EXTRA_DATE_KEY, dateKey);
        intent.putExtra(AlarmReceiver.EXTRA_START_TIME, startTime);
        intent.putExtra(AlarmReceiver.EXTRA_TITLE, title);
        intent.putExtra(AlarmReceiver.EXTRA_REASON, reason);
        intent.putExtra(AlarmReceiver.EXTRA_STAGE, stage);
        intent.putExtra(AlarmReceiver.EXTRA_LEAD_MINUTES, leadMinutes);
        intent.putExtra(AlarmReceiver.EXTRA_RINGTONE_ID, ringtoneId);
        intent.putExtra(AlarmReceiver.EXTRA_IS_TEST, isTest);
        return intent;
    }

    private void launchLockScreenAlarmActivity(
        String alarmId,
        String taskId,
        String dateKey,
        String startTime,
        String title,
        String reason,
        String stage,
        int leadMinutes,
        String ringtoneId,
        boolean isTest
    ) {
        try {
            Intent ringIntent = buildAlarmActivityIntent(
                AlarmRingActivity.class,
                alarmId,
                taskId,
                dateKey,
                startTime,
                title,
                reason,
                stage,
                leadMinutes,
                ringtoneId,
                isTest
            );
            ringIntent.addFlags(Intent.FLAG_ACTIVITY_NO_USER_ACTION);
            startActivity(ringIntent);
        } catch (Exception ignored) {
            // Android 10+ may defer direct startActivity to NotificationCompat fullScreenIntent
        }
    }

    private Notification buildAlarmNotification(
        String alarmId,
        String taskId,
        String dateKey,
        String startTime,
        String title,
        String reason,
        String stage,
        int leadMinutes,
        String ringtoneId,
        boolean isTest
    ) {
        String scheduledTimeText = AlarmStore.formatTime12h(startTime);
        if (scheduledTimeText.isEmpty()) {
            scheduledTimeText = new SimpleDateFormat("h:mm a", Locale.US).format(new Date());
        }

        boolean isPreAlarm = "pre_alarm".equals(stage) && leadMinutes > 0;
        String statusLine = isPreAlarm
            ? leadMinutes + "m before task start"
            : isTest
                ? "Test alarm · Ringing now"
                : "Starting now";

        String heading = isPreAlarm
            ? "Pre-Alarm (" + leadMinutes + "m) · " + title
            : "Alarm · " + title;
        String cleanReason = reason != null ? reason.trim() : "";
        String bodyText = !cleanReason.isEmpty()
            ? cleanReason
            : isPreAlarm
                ? "Starts at " + scheduledTimeText + " (" + statusLine + ")"
                : "Scheduled for " + scheduledTimeText + " — tap Stop Alarm or Mark Done.";

        Intent launchIntent = buildAlarmActivityIntent(
            MainActivity.class,
            alarmId,
            taskId,
            dateKey,
            startTime,
            title,
            reason,
            stage,
            leadMinutes,
            ringtoneId,
            isTest
        );

        PendingIntent contentPendingIntent = PendingIntent.getActivity(
            this,
            FOREGROUND_NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent fullScreenIntent = buildAlarmActivityIntent(
            AlarmRingActivity.class,
            alarmId,
            taskId,
            dateKey,
            startTime,
            title,
            reason,
            stage,
            leadMinutes,
            ringtoneId,
            isTest
        );
        fullScreenIntent.addFlags(Intent.FLAG_ACTIVITY_NO_USER_ACTION);

        PendingIntent fullScreenPendingIntent = PendingIntent.getActivity(
            this,
            FOREGROUND_NOTIFICATION_ID + 3,
            fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, AlarmActionReceiver.class);
        stopIntent.setAction(AlarmActionReceiver.ACTION_STOP_ALARM);
        stopIntent.putExtra(AlarmReceiver.EXTRA_NOTIFICATION_ID, FOREGROUND_NOTIFICATION_ID);
        stopIntent.putExtra(AlarmReceiver.EXTRA_TASK_ID, taskId);
        stopIntent.putExtra(AlarmReceiver.EXTRA_DATE_KEY, dateKey);
        PendingIntent stopPendingIntent = PendingIntent.getBroadcast(
            this,
            FOREGROUND_NOTIFICATION_ID + 1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent doneIntent = new Intent(this, AlarmActionReceiver.class);
        doneIntent.setAction(AlarmActionReceiver.ACTION_MARK_DONE);
        doneIntent.putExtra(AlarmReceiver.EXTRA_NOTIFICATION_ID, FOREGROUND_NOTIFICATION_ID);
        doneIntent.putExtra(AlarmReceiver.EXTRA_TASK_ID, taskId);
        doneIntent.putExtra(AlarmReceiver.EXTRA_DATE_KEY, dateKey);
        doneIntent.putExtra(AlarmReceiver.EXTRA_IS_TEST, isTest);
        PendingIntent donePendingIntent = PendingIntent.getBroadcast(
            this,
            FOREGROUND_NOTIFICATION_ID + 2,
            doneIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String pkgName = getPackageName();
        RemoteViews collapsedView = new RemoteViews(pkgName, R.layout.notification_alarm_collapsed);
        collapsedView.setImageViewResource(R.id.alarm_collapsed_icon, R.mipmap.ic_launcher_round);
        collapsedView.setTextViewText(R.id.alarm_collapsed_title, title);
        collapsedView.setTextViewText(
            R.id.alarm_collapsed_subtitle,
            scheduledTimeText + " · " + statusLine
        );

        RemoteViews expandedView = new RemoteViews(pkgName, R.layout.notification_alarm_expanded);
        expandedView.setImageViewResource(R.id.alarm_app_icon, R.mipmap.ic_launcher_round);
        expandedView.setTextViewText(R.id.alarm_scheduled_time, scheduledTimeText);
        expandedView.setTextViewText(R.id.alarm_status_text, " · " + statusLine);
        expandedView.setTextViewText(R.id.alarm_task_title, title);
        if (!cleanReason.isEmpty()) {
            expandedView.setViewVisibility(R.id.alarm_task_reason, View.VISIBLE);
            expandedView.setTextViewText(R.id.alarm_task_reason, cleanReason);
        } else {
            expandedView.setViewVisibility(R.id.alarm_task_reason, View.GONE);
        }
        expandedView.setOnClickPendingIntent(R.id.btn_stop_alarm, stopPendingIntent);
        expandedView.setOnClickPendingIntent(R.id.btn_mark_done, donePendingIntent);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, FG_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setColor(Color.parseColor("#2563EB"))
            .setContentTitle(heading)
            .setContentText(bodyText)
            .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
            .setCustomContentView(collapsedView)
            .setCustomBigContentView(expandedView)
            .setCustomHeadsUpContentView(expandedView)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(false)
            .setShowWhen(true)
            .setWhen(System.currentTimeMillis())
            .setSortKey("0")
            .setAllowSystemGeneratedContextualActions(false)
            .setContentIntent(contentPendingIntent)
            .setFullScreenIntent(fullScreenPendingIntent, true);

        if (audioManager != null && audioManager.getRingerMode() == AudioManager.RINGER_MODE_SILENT) {
            builder.setSilent(true);
        }

        return builder.build();
    }

    private void registerSystemSoundReceivers() {
        if (systemReceiversRegistered) return;
        try {
            IntentFilter filter = new IntentFilter();
            filter.addAction(AudioManager.RINGER_MODE_CHANGED_ACTION);
            filter.addAction(ACTION_VOLUME_CHANGED);
            ContextCompat.registerReceiver(
                this,
                ringerAndVolumeReceiver,
                filter,
                ContextCompat.RECEIVER_NOT_EXPORTED
            );
            getContentResolver().registerContentObserver(
                Settings.System.CONTENT_URI,
                true,
                volumeSettingsObserver
            );
            systemReceiversRegistered = true;
        } catch (Exception ignored) {}
    }

    private void unregisterSystemSoundReceivers() {
        if (!systemReceiversRegistered) return;
        systemReceiversRegistered = false;
        try {
            unregisterReceiver(ringerAndVolumeReceiver);
        } catch (Exception ignored) {}
        try {
            getContentResolver().unregisterContentObserver(volumeSettingsObserver);
        } catch (Exception ignored) {}
    }

    private void applySystemSoundPolicy() {
        if (!isActivelyRinging) return;

        int ringerMode = audioManager != null
            ? audioManager.getRingerMode()
            : AudioManager.RINGER_MODE_NORMAL;
        int streamVol = audioManager != null
            ? audioManager.getStreamVolume(AudioManager.STREAM_RING)
            : 1;

        if (ringerMode == AudioManager.RINGER_MODE_SILENT) {
            releaseMediaPlayer();
            abandonAlarmAudioFocus();
            stopAlarmVibration();
            return;
        }

        if (ringerMode == AudioManager.RINGER_MODE_VIBRATE) {
            releaseMediaPlayer();
            abandonAlarmAudioFocus();
            if (!isVibrating) {
                startAlarmVibration();
            }
            return;
        }

        // RINGER_MODE_NORMAL: vibration + audio strictly bound to STREAM_RING system volume
        if (!isVibrating) {
            startAlarmVibration();
        }
        if (streamVol <= 0) {
            if (mediaPlayer != null) {
                try {
                    mediaPlayer.setVolume(0f, 0f);
                } catch (Exception ignored) {
                    releaseMediaPlayer();
                }
            } else {
                abandonAlarmAudioFocus();
            }
        } else {
            if (mediaPlayer == null) {
                startAlarmAudioLoop(activeRingtoneId, activeAppVolume);
            } else {
                try {
                    mediaPlayer.setVolume(activeAppVolume, activeAppVolume);
                } catch (Exception ignored) {
                    startAlarmAudioLoop(activeRingtoneId, activeAppVolume);
                }
            }
        }
    }

    private void startAlarmAudioLoop(String ringtoneId, float volume) {
        releaseMediaPlayer();

        AudioAttributes ringtoneAttributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .setLegacyStreamType(AudioManager.STREAM_RING)
            .build();

        requestAlarmAudioFocus(ringtoneAttributes);

        boolean started = false;
        if (ringtoneId != null && ringtoneId.startsWith("custom:")) {
            File customFile = AlarmStore.getCustomRingtoneFile(this, ringtoneId);
            if (customFile != null) {
                started = playFileLoop(customFile.getAbsolutePath(), ringtoneAttributes, volume);
            }
        }

        if (!started) {
            int rawResId = AlarmStore.resolveRawResId(ringtoneId);
            started = playRawResLoop(rawResId, ringtoneAttributes, volume);
        }

        if (!started) {
            playRawResLoop(R.raw.alarm_loud_alarm, ringtoneAttributes, volume);
        }
    }

    private boolean playFileLoop(String path, AudioAttributes attrs, float volume) {
        try {
            MediaPlayer mp = new MediaPlayer();
            mp.setAudioAttributes(attrs);
            mp.setDataSource(path);
            mp.setLooping(true);
            mp.setVolume(volume, volume);
            mp.setWakeMode(getApplicationContext(), PowerManager.PARTIAL_WAKE_LOCK);
            mp.prepare();
            mp.start();
            mediaPlayer = mp;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean playRawResLoop(int rawResId, AudioAttributes attrs, float volume) {
        try (AssetFileDescriptor afd = getResources().openRawResourceFd(rawResId)) {
            if (afd == null) return false;
            MediaPlayer mp = new MediaPlayer();
            mp.setAudioAttributes(attrs);
            mp.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            mp.setLooping(true);
            mp.setVolume(volume, volume);
            mp.setWakeMode(getApplicationContext(), PowerManager.PARTIAL_WAKE_LOCK);
            mp.prepare();
            mp.start();
            mediaPlayer = mp;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void requestAlarmAudioFocus(AudioAttributes alarmAttributes) {
        if (audioManager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                .setAudioAttributes(alarmAttributes)
                .setAcceptsDelayedFocusGain(false)
                .setWillPauseWhenDucked(false)
                .build();
            audioManager.requestAudioFocus(audioFocusRequest);
        } else {
            @SuppressWarnings("deprecation")
            int ignored = audioManager.requestAudioFocus(
                null,
                AudioManager.STREAM_RING,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE
            );
        }
    }

    private void abandonAlarmAudioFocus() {
        if (audioManager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
            audioManager.abandonAudioFocusRequest(audioFocusRequest);
            audioFocusRequest = null;
        } else {
            @SuppressWarnings("deprecation")
            int ignored = audioManager.abandonAudioFocus(null);
        }
    }

    private void startAlarmVibration() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                vibrator = vm != null ? vm.getDefaultVibrator() : null;
            } else {
                @SuppressWarnings("deprecation")
                Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                vibrator = v;
            }
            if (vibrator == null || !vibrator.hasVibrator()) return;

            long[] pattern = new long[] { 0, 600, 350, 600, 350 };
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                VibrationEffect effect = VibrationEffect.createWaveform(pattern, 0);
                VibrationAttributes attrs = new VibrationAttributes.Builder()
                    .setUsage(VibrationAttributes.USAGE_RINGTONE)
                    .build();
                vibrator.vibrate(effect, attrs);
                isVibrating = true;
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                VibrationEffect effect = VibrationEffect.createWaveform(pattern, 0);
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
                @SuppressWarnings("deprecation")
                boolean ignored = false;
                vibrator.vibrate(effect, attrs);
                isVibrating = true;
            } else {
                @SuppressWarnings("deprecation")
                long[] p = pattern;
                vibrator.vibrate(p, 0);
                isVibrating = true;
            }
        } catch (Exception ignored) {}
    }

    private void stopAlarmVibration() {
        isVibrating = false;
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {}
            vibrator = null;
        }
    }

    private void acquireWakeLock(long timeoutMs) {
        releaseWakeLock();
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "DayGrid::AlarmServiceWakeLock");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(timeoutMs);
        }
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (Exception ignored) {}
        }
        wakeLock = null;
    }

    @SuppressWarnings("deprecation")
    private void acquireScreenWakeLock(long timeoutMs) {
        releaseScreenWakeLock();
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            screenWakeLock = pm.newWakeLock(
                PowerManager.FULL_WAKE_LOCK
                    | PowerManager.ACQUIRE_CAUSES_WAKEUP
                    | PowerManager.ON_AFTER_RELEASE,
                "DayGrid::AlarmScreenWakeLock"
            );
            screenWakeLock.setReferenceCounted(false);
            screenWakeLock.acquire(timeoutMs);
        }
    }

    private void releaseScreenWakeLock() {
        if (screenWakeLock != null && screenWakeLock.isHeld()) {
            try {
                screenWakeLock.release();
            } catch (Exception ignored) {}
        }
        screenWakeLock = null;
    }

    private void showOverlayBannerAsync(
        String alarmId,
        String taskId,
        String dateKey,
        String startTime,
        String title,
        String reason,
        String stage,
        int leadMinutes,
        String ringtoneId,
        boolean isTest
    ) {
        mainHandler.post(() -> showOverlayBanner(
            alarmId, taskId, dateKey, startTime, title, reason, stage, leadMinutes, ringtoneId, isTest
        ));
    }

    private void showOverlayBanner(
        String alarmId,
        String taskId,
        String dateKey,
        String startTime,
        String title,
        String reason,
        String stage,
        int leadMinutes,
        String ringtoneId,
        boolean isTest
    ) {
        removeOverlayBanner();
        if (overlayWindowManager == null || !Settings.canDrawOverlays(this)) return;

        try {
            View banner = LayoutInflater.from(this).inflate(R.layout.overlay_alarm_banner, null);

            String scheduledTimeText = AlarmStore.formatTime12h(startTime);
            if (scheduledTimeText.isEmpty()) {
                scheduledTimeText = new SimpleDateFormat("h:mm a", Locale.US).format(new Date());
            }
            boolean isPreAlarm = "pre_alarm".equals(stage) && leadMinutes > 0;
            String statusLine = isPreAlarm
                ? leadMinutes + "m before task start"
                : isTest
                    ? "Test alarm · Ringing now"
                    : "Starting now";

            TextView timeView = banner.findViewById(R.id.overlay_scheduled_time);
            TextView statusView = banner.findViewById(R.id.overlay_status_text);
            TextView titleView = banner.findViewById(R.id.overlay_task_title);
            TextView reasonView = banner.findViewById(R.id.overlay_task_reason);
            View bodyView = banner.findViewById(R.id.overlay_alarm_body);
            View stopBtn = banner.findViewById(R.id.overlay_btn_stop_alarm);
            View doneBtn = banner.findViewById(R.id.overlay_btn_mark_done);

            timeView.setText(scheduledTimeText);
            statusView.setText(" · " + statusLine);
            titleView.setText(title);
            String cleanReason = reason != null ? reason.trim() : "";
            if (!cleanReason.isEmpty()) {
                reasonView.setVisibility(View.VISIBLE);
                reasonView.setText(cleanReason);
            } else {
                reasonView.setVisibility(View.GONE);
            }

            bodyView.setOnClickListener(v -> {
                removeOverlayBanner();
                Intent openAppIntent = buildAlarmActivityIntent(
                    MainActivity.class,
                    alarmId,
                    taskId,
                    dateKey,
                    startTime,
                    title,
                    reason,
                    stage,
                    leadMinutes,
                    ringtoneId,
                    isTest
                );
                try {
                    startActivity(openAppIntent);
                } catch (Exception ignored) {}
            });

            stopBtn.setOnClickListener(v -> {
                Intent stopIntent = new Intent(this, AlarmActionReceiver.class);
                stopIntent.setAction(AlarmActionReceiver.ACTION_STOP_ALARM);
                stopIntent.putExtra(AlarmReceiver.EXTRA_NOTIFICATION_ID, FOREGROUND_NOTIFICATION_ID);
                stopIntent.putExtra(AlarmReceiver.EXTRA_TASK_ID, taskId);
                stopIntent.putExtra(AlarmReceiver.EXTRA_DATE_KEY, dateKey);
                sendBroadcast(stopIntent);
            });

            doneBtn.setOnClickListener(v -> {
                Intent doneIntent = new Intent(this, AlarmActionReceiver.class);
                doneIntent.setAction(AlarmActionReceiver.ACTION_MARK_DONE);
                doneIntent.putExtra(AlarmReceiver.EXTRA_NOTIFICATION_ID, FOREGROUND_NOTIFICATION_ID);
                doneIntent.putExtra(AlarmReceiver.EXTRA_TASK_ID, taskId);
                doneIntent.putExtra(AlarmReceiver.EXTRA_DATE_KEY, dateKey);
                doneIntent.putExtra(AlarmReceiver.EXTRA_IS_TEST, isTest);
                sendBroadcast(doneIntent);
            });

            int overlayType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
            int layoutFlags =
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                    | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                    | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                    | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED;

            WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                overlayType,
                layoutFlags,
                PixelFormat.TRANSLUCENT
            );
            params.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
            params.y = 12;

            overlayWindowManager.addView(banner, params);
            overlayBannerView = banner;
        } catch (Exception ignored) {
            overlayBannerView = null;
        }
    }

    private void removeOverlayBannerAsync() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            removeOverlayBanner();
        } else {
            mainHandler.post(this::removeOverlayBanner);
        }
    }

    private void removeOverlayBanner() {
        if (overlayBannerView != null && overlayWindowManager != null) {
            try {
                overlayWindowManager.removeViewImmediate(overlayBannerView);
            } catch (Exception ignored) {
                try {
                    overlayWindowManager.removeView(overlayBannerView);
                } catch (Exception ignored2) {}
            }
            overlayBannerView = null;
        }
    }

    private void releaseMediaPlayer() {
        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.stop();
                }
            } catch (Exception ignored) {}
            try {
                mediaPlayer.release();
            } catch (Exception ignored) {}
            mediaPlayer = null;
        }
    }

    private void persistAndNotifyActiveAlarm(
        String taskId,
        String dateKey,
        String startTime,
        String title,
        String reason,
        String stage,
        int leadMinutes,
        String ringtoneId,
        boolean isTest
    ) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("id", (taskId != null && !taskId.isEmpty()) ? taskId : "native-alarm");
            payload.put("taskId", taskId);
            payload.put("dateKey", dateKey);
            payload.put("startTime", startTime);
            payload.put("title", title);
            payload.put("reason", reason);
            payload.put("stage", stage);
            payload.put("leadMinutes", leadMinutes);
            payload.put("ringtoneId", ringtoneId);
            payload.put("isTest", isTest);
            AlarmStore.setActiveAlarm(this, payload);
            DayGridAlarmPlugin.emitAlarmStarted(payload);
        } catch (Exception ignored) {}
    }

    private void stopRingingAndSelf() {
        isActivelyRinging = false;
        mainHandler.removeCallbacks(autoStopRunnable);
        unregisterSystemSoundReceivers();
        AlarmStore.setActiveAlarm(this, null);
        AlarmRingActivity.finishIfActive();
        removeOverlayBannerAsync();
        releaseMediaPlayer();
        stopAlarmVibration();
        abandonAlarmAudioFocus();
        releaseWakeLock();
        releaseScreenWakeLock();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            @SuppressWarnings("deprecation")
            boolean ignored = true;
            stopForeground(true);
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        isActivelyRinging = false;
        if (activeServiceInstance == this) {
            activeServiceInstance = null;
        }
        mainHandler.removeCallbacks(autoStopRunnable);
        unregisterSystemSoundReceivers();
        AlarmStore.setActiveAlarm(this, null);
        AlarmRingActivity.finishIfActive();
        removeOverlayBanner();
        releaseMediaPlayer();
        stopAlarmVibration();
        abandonAlarmAudioFocus();
        releaseWakeLock();
        releaseScreenWakeLock();
        super.onDestroy();
    }
}
