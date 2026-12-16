package site.daygrid.app.alarms;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/**
 * Handles direct notification shade and overlay banner actions ("Stop Alarm", "Snooze", and "Mark Done")
 * without forcing MainActivity to open unless the user taps the notification body.
 */
public class AlarmActionReceiver extends BroadcastReceiver {

    public static final String ACTION_STOP_ALARM = "site.daygrid.app.ACTION_STOP_ALARM";
    public static final String ACTION_SNOOZE_ALARM = "site.daygrid.app.ACTION_SNOOZE_ALARM";
    public static final String ACTION_MARK_DONE = "site.daygrid.app.ACTION_MARK_DONE";
    public static final int DEFAULT_SNOOZE_MINUTES = 5;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        handleAction(context.getApplicationContext(), intent);
    }

    public static void handleAction(Context appContext, Intent intent) {
        if (appContext == null || intent == null) return;
        String action = intent.getAction();
        int notificationId = intent.getIntExtra(
            AlarmReceiver.EXTRA_NOTIFICATION_ID,
            AlarmForegroundService.FOREGROUND_NOTIFICATION_ID
        );

        if (ACTION_STOP_ALARM.equals(action)) {
            AlarmForegroundService.stopAlarm(appContext, notificationId);
            DayGridAlarmPlugin.emitAlarmStopped();
            return;
        }

        if (ACTION_SNOOZE_ALARM.equals(action)) {
            JSONObject activeStored = AlarmStore.getActiveAlarm(appContext);

            String taskId = intent.getStringExtra(AlarmReceiver.EXTRA_TASK_ID);
            String dateKey = intent.getStringExtra(AlarmReceiver.EXTRA_DATE_KEY);
            String startTime = intent.getStringExtra(AlarmReceiver.EXTRA_START_TIME);
            String title = intent.getStringExtra(AlarmReceiver.EXTRA_TITLE);
            String reason = intent.getStringExtra(AlarmReceiver.EXTRA_REASON);
            String stage = intent.getStringExtra(AlarmReceiver.EXTRA_STAGE);
            int leadMinutes = intent.getIntExtra(AlarmReceiver.EXTRA_LEAD_MINUTES, 0);
            String ringtoneId = intent.getStringExtra(AlarmReceiver.EXTRA_RINGTONE_ID);
            float volume = intent.getFloatExtra(AlarmReceiver.EXTRA_VOLUME, AlarmStore.getActiveVolume(appContext));
            boolean isTest = intent.getBooleanExtra(AlarmReceiver.EXTRA_IS_TEST, false);
            int snoozeMinutes = intent.getIntExtra(AlarmReceiver.EXTRA_SNOOZE_MINUTES, DEFAULT_SNOOZE_MINUTES);

            if (activeStored != null) {
                if (taskId == null || taskId.isEmpty()) taskId = activeStored.optString("taskId", "");
                if (dateKey == null || dateKey.isEmpty()) dateKey = activeStored.optString("dateKey", "");
                if (startTime == null || startTime.isEmpty()) startTime = activeStored.optString("startTime", "");
                if (title == null || title.isEmpty()) title = activeStored.optString("title", "");
                if (reason == null || reason.isEmpty()) reason = activeStored.optString("reason", "");
                if (stage == null || stage.isEmpty()) stage = activeStored.optString("stage", "exact_start");
                if (leadMinutes == 0) leadMinutes = activeStored.optInt("leadMinutes", 0);
                if (ringtoneId == null || ringtoneId.isEmpty()) ringtoneId = activeStored.optString("ringtoneId", "");
                if (!isTest) isTest = activeStored.optBoolean("isTest", false);
            }

            AlarmForegroundService.stopAlarm(appContext, notificationId);
            NativeAlarmScheduler.scheduleSnoozeAlarm(
                appContext,
                taskId,
                dateKey,
                startTime,
                title,
                reason,
                stage,
                leadMinutes,
                ringtoneId,
                volume,
                isTest,
                snoozeMinutes
            );
            DayGridAlarmPlugin.emitAlarmStopped();
            return;
        }

        if (ACTION_MARK_DONE.equals(action)) {
            String taskId = intent.getStringExtra(AlarmReceiver.EXTRA_TASK_ID);
            String dateKey = intent.getStringExtra(AlarmReceiver.EXTRA_DATE_KEY);
            boolean isTest = intent.getBooleanExtra(AlarmReceiver.EXTRA_IS_TEST, false);

            AlarmForegroundService.stopAlarm(appContext, notificationId);

            if (!isTest && taskId != null && !taskId.isEmpty() && !"test-alarm".equals(taskId)) {
                String resolvedDateKey = (dateKey != null && !dateKey.trim().isEmpty())
                    ? dateKey.trim()
                    : AlarmStore.getTodayDateKey();

                cancelTaskAlarms(appContext, taskId, resolvedDateKey);
                AlarmStore.addPendingDoneTask(appContext, taskId, resolvedDateKey);

                int completedTotal = AlarmStore.markTaskCompletedAndCheckMilestone(
                    appContext,
                    resolvedDateKey,
                    taskId
                );
                if (completedTotal > 0) {
                    AlarmForegroundService.showMilestoneNotification(
                        appContext,
                        resolvedDateKey,
                        completedTotal
                    );
                }

                DayGridAlarmPlugin.emitMarkTaskDone(taskId, resolvedDateKey);
            } else {
                DayGridAlarmPlugin.emitAlarmStopped();
            }
        }
    }

    private static void cancelTaskAlarms(Context context, String taskId, String dateKey) {
        List<AlarmStore.AlarmRecord> all = AlarmStore.getScheduledAlarms(context);
        List<AlarmStore.AlarmRecord> remaining = new ArrayList<>();
        for (AlarmStore.AlarmRecord rec : all) {
            if (taskId.equals(rec.taskId) && dateKey.equals(rec.dateKey)) {
                NativeAlarmScheduler.cancelAlarmByRequestCode(context, rec.requestCode);
            } else {
                remaining.add(rec);
            }
        }
        AlarmStore.saveScheduledAlarms(context, remaining);
    }
}
