package site.daygrid.app.alarms;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import site.daygrid.app.MainActivity;

public final class NativeAlarmScheduler {

    public static final int TEST_ALARM_REQUEST_CODE = 999_001_777;
    public static final int SNOOZE_ALARM_REQUEST_CODE = 999_002_555;

    private NativeAlarmScheduler() {}

    public static boolean canScheduleExact(Context context) {
        AlarmManager alarmManager = (AlarmManager) context
            .getApplicationContext()
            .getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return alarmManager.canScheduleExactAlarms();
        }
        return true;
    }

    public static void scheduleAlarm(Context context, AlarmStore.AlarmRecord alarm) {
        Context appContext = context.getApplicationContext();
        AlarmManager alarmManager = (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return;

        PendingIntent firePendingIntent = buildFirePendingIntent(appContext, alarm);

        if (canScheduleExact(appContext)) {
            Intent showIntent = new Intent(appContext, MainActivity.class);
            showIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent showPendingIntent = PendingIntent.getActivity(
                appContext,
                alarm.requestCode ^ 0x223344,
                showIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            AlarmManager.AlarmClockInfo info = new AlarmManager.AlarmClockInfo(
                alarm.triggerAtMs,
                showPendingIntent
            );
            alarmManager.setAlarmClock(info, firePendingIntent);
        } else {
            alarmManager.setAndAllowWhileIdle(
                AlarmManager.RTC_WAKEUP,
                alarm.triggerAtMs,
                firePendingIntent
            );
        }
    }

    public static void cancelAllAlarms(Context context) {
        Context appContext = context.getApplicationContext();
        AlarmManager alarmManager = (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
        List<AlarmStore.AlarmRecord> existing = AlarmStore.getScheduledAlarms(appContext);

        if (alarmManager != null) {
            for (AlarmStore.AlarmRecord rec : existing) {
                cancelPendingIntent(appContext, alarmManager, rec.requestCode);
            }
            cancelPendingIntent(appContext, alarmManager, TEST_ALARM_REQUEST_CODE);
            cancelPendingIntent(appContext, alarmManager, SNOOZE_ALARM_REQUEST_CODE);
        }

        AlarmStore.saveScheduledAlarms(appContext, new ArrayList<>());
    }

    public static int replaceAllAlarms(
        Context context,
        List<AlarmStore.AlarmRecord> alarms,
        String ringtoneId,
        float volume
    ) {
        Context appContext = context.getApplicationContext();
        AlarmStore.saveAudioPreferences(appContext, ringtoneId, volume);
        cancelAllAlarms(appContext);

        long now = System.currentTimeMillis();
        List<AlarmStore.AlarmRecord> scheduled = new ArrayList<>();
        for (AlarmStore.AlarmRecord alarm : alarms) {
            if (alarm.triggerAtMs <= now) continue;
            scheduleAlarm(appContext, alarm);
            scheduled.add(alarm);
        }

        AlarmStore.saveScheduledAlarms(appContext, scheduled);
        return scheduled.size();
    }

    public static int rescheduleAllFromStore(Context context) {
        Context appContext = context.getApplicationContext();
        List<AlarmStore.AlarmRecord> stored = AlarmStore.getScheduledAlarms(appContext);
        long now = System.currentTimeMillis();
        List<AlarmStore.AlarmRecord> active = new ArrayList<>();

        for (AlarmStore.AlarmRecord alarm : stored) {
            if (alarm.triggerAtMs > now - 30_000L) {
                long adjustedTrigger = Math.max(alarm.triggerAtMs, now + 1_500L);
                AlarmStore.AlarmRecord next = new AlarmStore.AlarmRecord(
                    alarm.id,
                    alarm.requestCode,
                    alarm.taskId,
                    alarm.dateKey,
                    alarm.startTime,
                    alarm.title,
                    alarm.reason,
                    alarm.stage,
                    alarm.leadMinutes,
                    adjustedTrigger,
                    alarm.ringtoneId,
                    alarm.volume,
                    alarm.isTest
                );
                scheduleAlarm(appContext, next);
                active.add(next);
            }
        }

        AlarmStore.saveScheduledAlarms(appContext, active);
        return active.size();
    }

    public static long scheduleTestAlarm(
        Context context,
        int delaySeconds,
        String ringtoneId,
        float volume
    ) {
        Context appContext = context.getApplicationContext();
        AlarmStore.saveAudioPreferences(appContext, ringtoneId, volume);
        long triggerAtMs = System.currentTimeMillis() + Math.max(1, delaySeconds) * 1000L;
        String formattedStartTime = new SimpleDateFormat("HH:mm", Locale.US).format(new Date(triggerAtMs));
        AlarmStore.AlarmRecord testAlarm = new AlarmStore.AlarmRecord(
            "daygrid::native-test-alarm",
            TEST_ALARM_REQUEST_CODE,
            "test-alarm",
            AlarmStore.getTodayDateKey(),
            formattedStartTime,
            "DayGrid Native Alarm Test",
            "60s continuous AlarmManager + USAGE_ALARM test",
            "exact_start",
            0,
            triggerAtMs,
            ringtoneId,
            volume,
            true
        );
        scheduleAlarm(appContext, testAlarm);
        return triggerAtMs;
    }

    public static long scheduleSnoozeAlarm(
        Context context,
        String taskId,
        String dateKey,
        String startTime,
        String title,
        String reason,
        String stage,
        int leadMinutes,
        String ringtoneId,
        float volume,
        boolean isTest,
        int snoozeMinutes
    ) {
        Context appContext = context.getApplicationContext();
        int safeMinutes = Math.max(1, snoozeMinutes);
        long triggerAtMs = System.currentTimeMillis() + safeMinutes * 60_000L;

        String safeTaskId = taskId != null ? taskId : "";
        String safeDateKey = (dateKey != null && !dateKey.trim().isEmpty())
            ? dateKey.trim()
            : AlarmStore.getTodayDateKey();
        String safeStartTime = startTime != null ? startTime : "";
        String safeTitle = (title != null && !title.trim().isEmpty()) ? title.trim() : "Scheduled Task";
        String safeReason = reason != null ? reason : "";
        String safeStage = (stage != null && !stage.isEmpty()) ? stage : "exact_start";
        String safeRingtone = (ringtoneId != null && !ringtoneId.trim().isEmpty())
            ? ringtoneId.trim()
            : AlarmStore.getActiveRingtoneId(appContext);
        float safeVolume = (Float.isNaN(volume) || volume < 0.2f || volume > 1.0f)
            ? AlarmStore.getActiveVolume(appContext)
            : volume;

        String snoozeId = (!safeTaskId.isEmpty() ? safeTaskId : "daygrid") + "::" + safeDateKey + "::snooze";
        int requestCode = isTest ? SNOOZE_ALARM_REQUEST_CODE : AlarmStore.deterministicRequestCode(snoozeId);

        AlarmStore.AlarmRecord snoozedAlarm = new AlarmStore.AlarmRecord(
            snoozeId,
            requestCode,
            safeTaskId,
            safeDateKey,
            safeStartTime,
            safeTitle,
            safeReason,
            safeStage,
            leadMinutes,
            triggerAtMs,
            safeRingtone,
            safeVolume,
            isTest
        );
        scheduleAlarm(appContext, snoozedAlarm);

        if (!isTest) {
            List<AlarmStore.AlarmRecord> existing = AlarmStore.getScheduledAlarms(appContext);
            List<AlarmStore.AlarmRecord> updated = new ArrayList<>();
            for (AlarmStore.AlarmRecord rec : existing) {
                if (!snoozeId.equals(rec.id)) {
                    updated.add(rec);
                }
            }
            updated.add(snoozedAlarm);
            AlarmStore.saveScheduledAlarms(appContext, updated);
        }

        return triggerAtMs;
    }

    public static void cancelAlarmByRequestCode(Context context, int requestCode) {
        Context appContext = context.getApplicationContext();
        AlarmManager alarmManager = (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager != null) {
            cancelPendingIntent(appContext, alarmManager, requestCode);
        }
    }

    private static void cancelPendingIntent(
        Context appContext,
        AlarmManager alarmManager,
        int requestCode
    ) {
        Intent intent = new Intent(appContext, AlarmReceiver.class);
        intent.setAction(AlarmReceiver.ACTION_FIRE_ALARM);
        PendingIntent pi = PendingIntent.getBroadcast(
            appContext,
            requestCode,
            intent,
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
        );
        if (pi != null) {
            alarmManager.cancel(pi);
            pi.cancel();
        }
    }

    private static PendingIntent buildFirePendingIntent(
        Context appContext,
        AlarmStore.AlarmRecord alarm
    ) {
        Intent intent = new Intent(appContext, AlarmReceiver.class);
        intent.setAction(AlarmReceiver.ACTION_FIRE_ALARM);
        intent.putExtra(AlarmReceiver.EXTRA_ALARM_ID, alarm.id);
        intent.putExtra(AlarmReceiver.EXTRA_REQUEST_CODE, alarm.requestCode);
        intent.putExtra(AlarmReceiver.EXTRA_TASK_ID, alarm.taskId);
        intent.putExtra(AlarmReceiver.EXTRA_DATE_KEY, alarm.dateKey);
        intent.putExtra(AlarmReceiver.EXTRA_START_TIME, alarm.startTime);
        intent.putExtra(AlarmReceiver.EXTRA_TITLE, alarm.title);
        intent.putExtra(AlarmReceiver.EXTRA_REASON, alarm.reason);
        intent.putExtra(AlarmReceiver.EXTRA_STAGE, alarm.stage);
        intent.putExtra(AlarmReceiver.EXTRA_LEAD_MINUTES, alarm.leadMinutes);
        intent.putExtra(AlarmReceiver.EXTRA_RINGTONE_ID, alarm.ringtoneId);
        intent.putExtra(AlarmReceiver.EXTRA_VOLUME, alarm.volume);
        intent.putExtra(AlarmReceiver.EXTRA_IS_TEST, alarm.isTest);
        return PendingIntent.getBroadcast(
            appContext,
            alarm.requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }
}
