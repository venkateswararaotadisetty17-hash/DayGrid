package site.daygrid.app.alarms;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.util.ArrayList;
import java.util.List;

/**
 * Handles direct notification shade button actions ("Stop Alarm" and "Mark Done")
 * without forcing MainActivity to open unless the user taps the notification body.
 */
public class AlarmActionReceiver extends BroadcastReceiver {

    public static final String ACTION_STOP_ALARM = "site.daygrid.app.ACTION_STOP_ALARM";
    public static final String ACTION_MARK_DONE = "site.daygrid.app.ACTION_MARK_DONE";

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
