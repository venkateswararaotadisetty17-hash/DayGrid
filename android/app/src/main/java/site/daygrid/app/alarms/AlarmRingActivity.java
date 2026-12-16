package site.daygrid.app.alarms;

import android.animation.ObjectAnimator;
import android.animation.PropertyValuesHolder;
import android.animation.ValueAnimator;
import android.annotation.SuppressLint;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONObject;
import site.daygrid.app.R;

/**
 * Incoming-call-style full-screen alarm screen displayed when the device is locked or asleep.
 * Supports horizontal swipe left ("Stop Alarm"), swipe right ("Mark Done"), and tap fallback buttons.
 */
public class AlarmRingActivity extends AppCompatActivity {

    private static volatile AlarmRingActivity activeInstance;

    private String taskId = "";
    private String dateKey = "";
    private String alarmStartTime = "";
    private String alarmTitle = "";
    private String alarmReason = "";
    private String alarmStage = "exact_start";
    private int alarmLeadMinutes = 0;
    private String alarmRingtoneId = "CRYSTAL_BELL";
    private boolean isTest = false;
    private int notificationId = AlarmForegroundService.FOREGROUND_NOTIFICATION_ID;

    private ObjectAnimator pulseAnimator;
    private boolean actionCommitted = false;

    public static void finishIfActive() {
        AlarmRingActivity instance = activeInstance;
        if (instance != null) {
            instance.runOnUiThread(() -> {
                if (!instance.isFinishing() && !instance.isDestroyed()) {
                    instance.finishAndRemoveTask();
                }
            });
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        activeInstance = this;
        setVolumeControlStream(AudioManager.STREAM_RING);
        configureLockScreenFlags();
        setContentView(R.layout.activity_alarm_ring);

        // Prevent accidental back-button dismissal on lock screen
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                // Intentionally no-op: user must Stop Alarm or Mark Done
            }
        });

        bindAlarmIntent(getIntent());
        setupSwipeAndTapControls();
        startPulseAnimation();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        actionCommitted = false;
        bindAlarmIntent(intent);
    }

    @Override
    protected void onDestroy() {
        if (pulseAnimator != null) {
            pulseAnimator.cancel();
            pulseAnimator = null;
        }
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.onDestroy();
    }

    private void configureLockScreenFlags() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            @SuppressWarnings("deprecation")
            int legacyFlags =
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED |
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON;
            getWindow().addFlags(legacyFlags);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void bindAlarmIntent(Intent intent) {
        JSONObject storedActive = AlarmStore.getActiveAlarm(this);

        taskId = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_TASK_ID) : null;
        dateKey = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_DATE_KEY) : null;
        String startTime = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_START_TIME) : null;
        String title = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_TITLE) : null;
        String reason = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_REASON) : null;
        String stage = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_STAGE) : null;
        int leadMinutes = intent != null ? intent.getIntExtra(AlarmReceiver.EXTRA_LEAD_MINUTES, 0) : 0;
        isTest = intent != null && intent.getBooleanExtra(AlarmReceiver.EXTRA_IS_TEST, false);
        notificationId = intent != null
            ? intent.getIntExtra(AlarmReceiver.EXTRA_NOTIFICATION_ID, AlarmForegroundService.FOREGROUND_NOTIFICATION_ID)
            : AlarmForegroundService.FOREGROUND_NOTIFICATION_ID;

        if (storedActive != null) {
            if (taskId == null || taskId.isEmpty()) taskId = storedActive.optString("taskId", "");
            if (dateKey == null || dateKey.isEmpty()) dateKey = storedActive.optString("dateKey", "");
            if (startTime == null || startTime.isEmpty()) startTime = storedActive.optString("startTime", "");
            if (title == null || title.isEmpty()) title = storedActive.optString("title", "");
            if (reason == null || reason.isEmpty()) reason = storedActive.optString("reason", "");
            if (stage == null || stage.isEmpty()) stage = storedActive.optString("stage", "exact_start");
            if (leadMinutes == 0) leadMinutes = storedActive.optInt("leadMinutes", 0);
            if (!isTest) isTest = storedActive.optBoolean("isTest", false);
        }

        if (taskId == null) taskId = "";
        if (dateKey == null) dateKey = "";
        if (title == null || title.trim().isEmpty()) title = "Scheduled Task";
        if (reason == null) reason = "";
        if (stage == null || stage.isEmpty()) stage = "exact_start";

        alarmStartTime = startTime != null ? startTime : "";
        alarmTitle = title;
        alarmReason = reason;
        alarmStage = stage;
        alarmLeadMinutes = leadMinutes;
        String intentRingtone = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_RINGTONE_ID) : null;
        if (intentRingtone != null && !intentRingtone.isEmpty()) {
            alarmRingtoneId = intentRingtone;
        } else if (storedActive != null) {
            alarmRingtoneId = storedActive.optString("ringtoneId", "CRYSTAL_BELL");
        }

        String formattedTime = AlarmStore.formatTime12h(startTime);
        if (formattedTime.isEmpty()) {
            formattedTime = new SimpleDateFormat("h:mm a", Locale.US).format(new Date());
        }

        boolean isPreAlarm = "pre_alarm".equals(stage) && leadMinutes > 0;
        String stageText = isPreAlarm
            ? leadMinutes + "m BEFORE TASK START"
            : isTest
                ? "TEST ALARM · RINGING"
                : "STARTING NOW";

        TextView stageView = findViewById(R.id.ring_stage_badge);
        TextView titleView = findViewById(R.id.ring_task_title);
        TextView timeView = findViewById(R.id.ring_scheduled_time);
        TextView reasonView = findViewById(R.id.ring_task_reason);

        stageView.setText(stageText);
        titleView.setText(title);
        timeView.setText(formattedTime);
        if (!reason.trim().isEmpty()) {
            reasonView.setVisibility(View.VISIBLE);
            reasonView.setText(reason.trim());
        } else {
            reasonView.setVisibility(View.GONE);
        }
    }

    private void startPulseAnimation() {
        View pulseView = findViewById(R.id.ring_pulse_outer);
        if (pulseView == null) return;
        pulseAnimator = ObjectAnimator.ofPropertyValuesHolder(
            pulseView,
            PropertyValuesHolder.ofFloat(View.SCALE_X, 0.92f, 1.18f),
            PropertyValuesHolder.ofFloat(View.SCALE_Y, 0.92f, 1.18f),
            PropertyValuesHolder.ofFloat(View.ALPHA, 0.85f, 0.25f)
        );
        pulseAnimator.setDuration(950L);
        pulseAnimator.setRepeatCount(ValueAnimator.INFINITE);
        pulseAnimator.setRepeatMode(ValueAnimator.REVERSE);
        pulseAnimator.start();
    }

    @SuppressLint("ClickableViewAccessibility")
    private void setupSwipeAndTapControls() {
        FrameLayout track = findViewById(R.id.swipe_alarm_track);
        View thumb = findViewById(R.id.swipe_alarm_thumb);
        TextView leftLabel = findViewById(R.id.swipe_label_left);
        TextView rightLabel = findViewById(R.id.swipe_label_right);
        View stopButton = findViewById(R.id.ring_btn_stop_alarm);
        View snoozeButton = findViewById(R.id.ring_btn_snooze_alarm);
        View doneButton = findViewById(R.id.ring_btn_mark_done);

        stopButton.setOnClickListener(v -> triggerAction(AlarmActionReceiver.ACTION_STOP_ALARM));
        snoozeButton.setOnClickListener(v -> triggerAction(AlarmActionReceiver.ACTION_SNOOZE_ALARM));
        doneButton.setOnClickListener(v -> triggerAction(AlarmActionReceiver.ACTION_MARK_DONE));

        thumb.setOnTouchListener(new View.OnTouchListener() {
            private float startRawX = 0f;
            private float maxOffset = 0f;
            private boolean crossedThreshold = false;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                if (actionCommitted) return true;
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        startRawX = event.getRawX();
                        maxOffset = Math.max(
                            40f,
                            (track.getWidth() - track.getPaddingStart() - track.getPaddingEnd() - thumb.getWidth()) / 2f
                        );
                        crossedThreshold = false;
                        v.animate().cancel();
                        return true;

                    case MotionEvent.ACTION_MOVE: {
                        float dx = event.getRawX() - startRawX;
                        float clamped = Math.max(-maxOffset, Math.min(maxOffset, dx));
                        v.setTranslationX(clamped);

                        float ratio = clamped / maxOffset;
                        leftLabel.setAlpha(ratio < 0 ? 1.0f : Math.max(0.35f, 1.0f - ratio));
                        rightLabel.setAlpha(ratio > 0 ? 1.0f : Math.max(0.35f, 1.0f + ratio));

                        boolean nowCrossed = Math.abs(ratio) >= 0.55f;
                        if (nowCrossed && !crossedThreshold) {
                            crossedThreshold = true;
                            v.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
                        } else if (!nowCrossed) {
                            crossedThreshold = false;
                        }
                        return true;
                    }

                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL: {
                        float dx = v.getTranslationX();
                        float threshold = maxOffset * 0.55f;
                        if (dx <= -threshold) {
                            v.animate()
                                .translationX(-maxOffset)
                                .setDuration(120L)
                                .withEndAction(() -> triggerAction(AlarmActionReceiver.ACTION_STOP_ALARM))
                                .start();
                        } else if (dx >= threshold) {
                            v.animate()
                                .translationX(maxOffset)
                                .setDuration(120L)
                                .withEndAction(() -> triggerAction(AlarmActionReceiver.ACTION_MARK_DONE))
                                .start();
                        } else {
                            v.animate().translationX(0f).setDuration(180L).start();
                            leftLabel.setAlpha(1.0f);
                            rightLabel.setAlpha(1.0f);
                        }
                        return true;
                    }
                    default:
                        return false;
                }
            }
        });
    }

    private void triggerAction(String action) {
        if (actionCommitted) return;
        actionCommitted = true;

        Intent actionIntent = new Intent(this, AlarmActionReceiver.class);
        actionIntent.setAction(action);
        actionIntent.putExtra(AlarmReceiver.EXTRA_NOTIFICATION_ID, notificationId);
        actionIntent.putExtra(AlarmReceiver.EXTRA_TASK_ID, taskId);
        actionIntent.putExtra(AlarmReceiver.EXTRA_DATE_KEY, dateKey);
        actionIntent.putExtra(AlarmReceiver.EXTRA_START_TIME, alarmStartTime);
        actionIntent.putExtra(AlarmReceiver.EXTRA_TITLE, alarmTitle);
        actionIntent.putExtra(AlarmReceiver.EXTRA_REASON, alarmReason);
        actionIntent.putExtra(AlarmReceiver.EXTRA_STAGE, alarmStage);
        actionIntent.putExtra(AlarmReceiver.EXTRA_LEAD_MINUTES, alarmLeadMinutes);
        actionIntent.putExtra(AlarmReceiver.EXTRA_RINGTONE_ID, alarmRingtoneId);
        actionIntent.putExtra(AlarmReceiver.EXTRA_SNOOZE_MINUTES, AlarmActionReceiver.DEFAULT_SNOOZE_MINUTES);
        actionIntent.putExtra(AlarmReceiver.EXTRA_IS_TEST, isTest);
        sendBroadcast(actionIntent);

        finishAndRemoveTask();
    }

    public static boolean isDeviceLockedOrOff(Context context) {
        android.os.PowerManager pm = (android.os.PowerManager) context.getSystemService(Context.POWER_SERVICE);
        KeyguardManager km = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
        boolean interactive = pm == null || pm.isInteractive();
        boolean locked = km != null && km.isKeyguardLocked();
        return !interactive || locked;
    }
}
