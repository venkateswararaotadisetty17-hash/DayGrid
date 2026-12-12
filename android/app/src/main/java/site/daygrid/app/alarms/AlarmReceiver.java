package site.daygrid.app.alarms;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.List;

public class AlarmReceiver extends BroadcastReceiver {

    public static final String ACTION_FIRE_ALARM = "site.daygrid.app.ACTION_FIRE_ALARM";
    public static final String ACTION_STOP_ALARM = "site.daygrid.app.ACTION_STOP_ALARM";
    public static final String ACTION_MARK_DONE = "site.daygrid.app.ACTION_MARK_DONE";

    public static final String EXTRA_ALARM_ID = "extra_alarm_id";
    public static final String EXTRA_REQUEST_CODE = "extra_request_code";
    public static final String EXTRA_TASK_ID = "extra_task_id";
    public static final String EXTRA_DATE_KEY = "extra_date_key";
    public static final String EXTRA_START_TIME = "extra_start_time";
    public static final String EXTRA_TITLE = "extra_title";
    public static final String EXTRA_REASON = "extra_reason";
    public static final String EXTRA_STAGE = "extra_stage";
    public static final String EXTRA_LEAD_MINUTES = "extra_lead_minutes";
    public static final String EXTRA_RINGTONE_ID = "extra_ringtone_id";
    public static final String EXTRA_VOLUME = "extra_volume";
    public static final String EXTRA_IS_TEST = "extra_is_test";
    public static final String EXTRA_ALARM_RINGING = "extra_alarm_ringing";
    public static final String EXTRA_OPEN_TODAY = "extra_open_today";

    private static final long RECEIVER_WAKELOCK_MS = 10_000L;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        Context appContext = context.getApplicationContext();
        String action = intent.getAction();

        if (ACTION_STOP_ALARM.equals(action)) {
            AlarmForegroundService.stopAlarm(appContext);
            DayGridAlarmPlugin.emitAlarmStopped();
            return;
        }

        if (ACTION_MARK_DONE.equals(action)) {
            String taskId = intent.getStringExtra(EXTRA_TASK_ID);
            String dateKey = intent.getStringExtra(EXTRA_DATE_KEY);
            AlarmForegroundService.stopAlarm(appContext);

            if (taskId != null && !taskId.isEmpty() && dateKey != null && !dateKey.isEmpty()) {
                removeTaskAlarms(appContext, taskId, dateKey);
                AlarmStore.addPendingDoneTask(appContext, taskId, dateKey);

                int completedTotal = AlarmStore.markTaskCompletedAndCheckMilestone(appContext, dateKey, taskId);
                if (completedTotal > 0) {
                    AlarmForegroundService.showMilestoneNotification(appContext, dateKey, completedTotal);
                }

                DayGridAlarmPlugin.emitMarkTaskDone(taskId, dateKey);
            } else {
                DayGridAlarmPlugin.emitAlarmStopped();
            }
            return;
        }

        if (ACTION_FIRE_ALARM.equals(action)) {
            PowerManager pm = (PowerManager) appContext.getSystemService(Context.POWER_SERVICE);
            PowerManager.WakeLock wakeLock = null;
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "DayGrid::AlarmReceiverWakeLock");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(RECEIVER_WAKELOCK_MS);
            }

            try {
                Intent serviceIntent = new Intent(appContext, AlarmForegroundService.class);
                serviceIntent.setAction(AlarmForegroundService.ACTION_START_ALARM);
                if (intent.getExtras() != null) {
                    serviceIntent.putExtras(intent.getExtras());
                }
                ContextCompat.startForegroundService(appContext, serviceIntent);
            } finally {
                if (wakeLock != null && wakeLock.isHeld()) {
                    wakeLock.release();
                }
            }
        }
    }

    private void removeTaskAlarms(Context context, String taskId, String dateKey) {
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
