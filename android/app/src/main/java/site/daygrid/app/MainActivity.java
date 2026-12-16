package site.daygrid.app;

import android.content.Intent;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import org.json.JSONObject;
import site.daygrid.app.alarms.AlarmForegroundService;
import site.daygrid.app.alarms.AlarmReceiver;
import site.daygrid.app.alarms.AlarmStore;
import site.daygrid.app.alarms.DayGridAlarmPlugin;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DayGridAlarmPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        setVolumeControlStream(AudioManager.STREAM_RING);
        AlarmForegroundService.ensureNotificationChannels(this);
        handleAlarmIntent(getIntent());
        handleMilestoneIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleAlarmIntent(intent);
        handleMilestoneIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        JSObject permissions = DayGridAlarmPlugin.getPermissionStatusSnapshot(this);
        if (getBridge() != null) {
            getBridge().triggerWindowJSEvent("alarmPermissionsUpdated", permissions.toString());
        }
        DayGridAlarmPlugin.emitPermissionsUpdated(permissions);
    }

    private void handleMilestoneIntent(Intent intent) {
        if (intent == null || !intent.getBooleanExtra(AlarmReceiver.EXTRA_OPEN_TODAY, false)) {
            return;
        }
        String dateKey = intent.getStringExtra(AlarmReceiver.EXTRA_DATE_KEY);
        if (!DayGridAlarmPlugin.emitOpenToday(dateKey)) {
            AlarmStore.setPendingOpenToday(this, dateKey);
        }
    }

    private void handleAlarmIntent(Intent intent) {
        if (intent == null || !intent.getBooleanExtra(AlarmReceiver.EXTRA_ALARM_RINGING, false)) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            @SuppressWarnings("deprecation")
            int flags =
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED |
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON;
            getWindow().addFlags(flags);
        }

        try {
            JSONObject payload = new JSONObject();
            String taskId = intent.getStringExtra(AlarmReceiver.EXTRA_TASK_ID);
            payload.put("id", (taskId != null && !taskId.isEmpty()) ? taskId : "native-alarm");
            payload.put("taskId", taskId != null ? taskId : "");
            payload.put("dateKey", intent.getStringExtra(AlarmReceiver.EXTRA_DATE_KEY));
            payload.put("startTime", intent.getStringExtra(AlarmReceiver.EXTRA_START_TIME));
            payload.put("title", intent.getStringExtra(AlarmReceiver.EXTRA_TITLE));
            payload.put("reason", intent.getStringExtra(AlarmReceiver.EXTRA_REASON));
            payload.put("stage", intent.getStringExtra(AlarmReceiver.EXTRA_STAGE));
            payload.put("leadMinutes", intent.getIntExtra(AlarmReceiver.EXTRA_LEAD_MINUTES, 0));
            payload.put("ringtoneId", intent.getStringExtra(AlarmReceiver.EXTRA_RINGTONE_ID));
            payload.put("isTest", intent.getBooleanExtra(AlarmReceiver.EXTRA_IS_TEST, false));
            DayGridAlarmPlugin.emitAlarmStarted(payload);
        } catch (Exception ignored) {}
    }
}
