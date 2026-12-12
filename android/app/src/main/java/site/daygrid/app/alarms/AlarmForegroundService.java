package site.daygrid.app.alarms;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.content.res.AssetFileDescriptor;
import android.graphics.Color;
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
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.io.File;
import org.json.JSONObject;
import site.daygrid.app.MainActivity;
import site.daygrid.app.R;

public class AlarmForegroundService extends Service {

    public static final String ACTION_START_ALARM = "site.daygrid.app.service.START_ALARM";
    public static final String ACTION_STOP_ALARM = "site.daygrid.app.service.STOP_ALARM";

    public static final String FG_CHANNEL_ID = "daygrid_alarm_fg_v2";
    public static final String ALARM_CHANNEL_ID = "daygrid_alarm_channel_v2";
    public static final String MILESTONE_CHANNEL_ID = "daygrid_milestone_channel_v1";
    private static final int FOREGROUND_NOTIFICATION_ID = 44019;
    private static final int MILESTONE_NOTIFICATION_ID = 44099;

    // Guaranteed minimum 60 seconds (1 full minute) continuous ringing before auto-stop
    public static final long MIN_RING_DURATION_MS = 60_000L;
    private static final long DEFAULT_RING_DURATION_MS = 90_000L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private MediaPlayer mediaPlayer;
    private PowerManager.WakeLock wakeLock;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private Vibrator vibrator;

    private final Runnable autoStopRunnable = this::stopRingingAndSelf;

    public static void ensureNotificationChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;

        // 1. Foreground service channel (silent channel sound because MediaPlayer plays looping USAGE_ALARM audio)
        NotificationChannel fgChannel = new NotificationChannel(
            FG_CHANNEL_ID,
            "DayGrid Active Alarms",
            NotificationManager.IMPORTANCE_HIGH
        );
        fgChannel.setDescription("Continuous loud alarms for scheduled DayGrid tasks");
        fgChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        fgChannel.setBypassDnd(true);
        fgChannel.enableVibration(true);
        fgChannel.enableLights(true);
        fgChannel.setLightColor(Color.parseColor("#2563EB"));
        fgChannel.setSound(null, null);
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
        Context appContext = context.getApplicationContext();
        AlarmStore.setActiveAlarm(appContext, null);
        Intent stopIntent = new Intent(appContext, AlarmForegroundService.class);
        appContext.stopService(stopIntent);
        NotificationManager nm = (NotificationManager) appContext.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancel(FOREGROUND_NOTIFICATION_ID);
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannels(this);
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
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
        notification.flags |= Notification.FLAG_INSISTENT | Notification.FLAG_NO_CLEAR;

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

        startAlarmAudioLoop(ringtoneId, volume);
        startAlarmVibration();

        mainHandler.removeCallbacks(autoStopRunnable);
        mainHandler.postDelayed(autoStopRunnable, durationMs);

        return START_NOT_STICKY;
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
        String heading = ("pre_alarm".equals(stage) && leadMinutes > 0)
            ? "Pre-Alarm (" + leadMinutes + "m) · " + title
            : "Alarm · " + title;
        String bodyText = !reason.trim().isEmpty()
            ? reason.trim()
            : ("pre_alarm".equals(stage) && leadMinutes > 0)
                ? "Starts in " + leadMinutes + " minutes — tap Stop Alarm to dismiss."
                : "Scheduled time reached — tap Stop Alarm to dismiss.";

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        launchIntent.putExtra(AlarmReceiver.EXTRA_ALARM_RINGING, true);
        launchIntent.putExtra(AlarmReceiver.EXTRA_ALARM_ID, alarmId);
        launchIntent.putExtra(AlarmReceiver.EXTRA_TASK_ID, taskId);
        launchIntent.putExtra(AlarmReceiver.EXTRA_DATE_KEY, dateKey);
        launchIntent.putExtra(AlarmReceiver.EXTRA_START_TIME, startTime);
        launchIntent.putExtra(AlarmReceiver.EXTRA_TITLE, title);
        launchIntent.putExtra(AlarmReceiver.EXTRA_REASON, reason);
        launchIntent.putExtra(AlarmReceiver.EXTRA_STAGE, stage);
        launchIntent.putExtra(AlarmReceiver.EXTRA_LEAD_MINUTES, leadMinutes);
        launchIntent.putExtra(AlarmReceiver.EXTRA_RINGTONE_ID, ringtoneId);
        launchIntent.putExtra(AlarmReceiver.EXTRA_IS_TEST, isTest);

        PendingIntent contentPendingIntent = PendingIntent.getActivity(
            this,
            FOREGROUND_NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, AlarmReceiver.class);
        stopIntent.setAction(AlarmReceiver.ACTION_STOP_ALARM);
        PendingIntent stopPendingIntent = PendingIntent.getBroadcast(
            this,
            FOREGROUND_NOTIFICATION_ID + 1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, FG_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setColor(Color.parseColor("#2563EB"))
            .setContentTitle(heading)
            .setContentText(bodyText)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(bodyText))
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(false)
            .setContentIntent(contentPendingIntent)
            .setFullScreenIntent(contentPendingIntent, true)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop Alarm", stopPendingIntent);

        if (!isTest && !taskId.isEmpty() && !"test-alarm".equals(taskId) && !dateKey.isEmpty()) {
            Intent doneIntent = new Intent(this, AlarmReceiver.class);
            doneIntent.setAction(AlarmReceiver.ACTION_MARK_DONE);
            doneIntent.putExtra(AlarmReceiver.EXTRA_TASK_ID, taskId);
            doneIntent.putExtra(AlarmReceiver.EXTRA_DATE_KEY, dateKey);
            PendingIntent donePendingIntent = PendingIntent.getBroadcast(
                this,
                FOREGROUND_NOTIFICATION_ID + 2,
                doneIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            builder.addAction(android.R.drawable.ic_menu_agenda, "Mark Done", donePendingIntent);
        }

        return builder.build();
    }

    private void startAlarmAudioLoop(String ringtoneId, float volume) {
        releaseMediaPlayer();

        AudioAttributes alarmAttributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();

        requestAlarmAudioFocus(alarmAttributes);

        boolean started = false;
        if (ringtoneId != null && ringtoneId.startsWith("custom:")) {
            File customFile = AlarmStore.getCustomRingtoneFile(this, ringtoneId);
            if (customFile != null) {
                started = playFileLoop(customFile.getAbsolutePath(), alarmAttributes, volume);
            }
        }

        if (!started) {
            int rawResId = AlarmStore.resolveRawResId(ringtoneId);
            started = playRawResLoop(rawResId, alarmAttributes, volume);
        }

        if (!started) {
            playRawResLoop(R.raw.alarm_loud_alarm, alarmAttributes, volume);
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
                AudioManager.STREAM_ALARM,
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
                    .setUsage(VibrationAttributes.USAGE_ALARM)
                    .build();
                vibrator.vibrate(effect, attrs);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                VibrationEffect effect = VibrationEffect.createWaveform(pattern, 0);
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
                @SuppressWarnings("deprecation")
                boolean ignored = false;
                vibrator.vibrate(effect, attrs);
            } else {
                @SuppressWarnings("deprecation")
                long[] p = pattern;
                vibrator.vibrate(p, 0);
            }
        } catch (Exception ignored) {}
    }

    private void stopAlarmVibration() {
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
        mainHandler.removeCallbacks(autoStopRunnable);
        AlarmStore.setActiveAlarm(this, null);
        releaseMediaPlayer();
        stopAlarmVibration();
        abandonAlarmAudioFocus();
        releaseWakeLock();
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
        mainHandler.removeCallbacks(autoStopRunnable);
        AlarmStore.setActiveAlarm(this, null);
        releaseMediaPlayer();
        stopAlarmVibration();
        abandonAlarmAudioFocus();
        releaseWakeLock();
        super.onDestroy();
    }
}
