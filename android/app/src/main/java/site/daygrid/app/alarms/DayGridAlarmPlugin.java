package site.daygrid.app.alarms;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "DayGridAlarm",
    permissions = {
        @Permission(
            strings = { Manifest.permission.POST_NOTIFICATIONS },
            alias = DayGridAlarmPlugin.NOTIFICATIONS_ALIAS
        )
    }
)
public class DayGridAlarmPlugin extends Plugin {

    public static final String NOTIFICATIONS_ALIAS = "notifications";
    private static volatile DayGridAlarmPlugin activeInstance;
    private static volatile boolean appInForeground = false;

    public static boolean isAppInForeground() {
        return appInForeground;
    }

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        AlarmForegroundService.ensureNotificationChannels(getContext());
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        appInForeground = true;
        notifyListeners("nativeAppResumed", new JSObject(), false);
    }

    @Override
    protected void handleOnPause() {
        appInForeground = false;
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        appInForeground = false;
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void emitAlarmStarted(JSONObject payload) {
        DayGridAlarmPlugin instance = activeInstance;
        if (instance == null || payload == null) return;
        try {
            JSObject event = JSObject.fromJSONObject(payload);
            instance.notifyListeners("nativeAlarmStarted", event, true);
        } catch (JSONException ignored) {}
    }

    public static void emitAlarmStopped() {
        DayGridAlarmPlugin instance = activeInstance;
        if (instance == null) return;
        instance.notifyListeners("nativeAlarmStopped", new JSObject(), true);
    }

    public static void emitMarkTaskDone(String taskId, String dateKey) {
        DayGridAlarmPlugin instance = activeInstance;
        if (instance == null) return;
        JSObject event = new JSObject();
        event.put("taskId", taskId);
        event.put("dateKey", dateKey);
        instance.notifyListeners("nativeMarkTaskDone", event, true);
    }

    public static boolean emitOpenToday(String dateKey) {
        DayGridAlarmPlugin instance = activeInstance;
        if (instance == null) return false;
        JSObject event = new JSObject();
        event.put("dateKey", dateKey != null ? dateKey : AlarmStore.getTodayDateKey());
        instance.notifyListeners("nativeOpenToday", event, true);
        return true;
    }

    public static void emitPermissionsUpdated(JSObject permissions) {
        DayGridAlarmPlugin instance = activeInstance;
        if (instance == null || permissions == null) return;
        instance.notifyListeners("alarmPermissionsUpdated", permissions, false);
    }

    public static JSObject getPermissionStatusSnapshot(Context context) {
        Context appContext = context.getApplicationContext();
        boolean notificationsEnabled = NotificationManagerCompat.from(appContext).areNotificationsEnabled();
        boolean notificationsGranted = notificationsEnabled;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean postGranted = ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED;
            notificationsGranted = postGranted && notificationsEnabled;
        }
        boolean exactGranted =
            Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            NativeAlarmScheduler.canScheduleExact(appContext);
        boolean fullScreenGranted = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            NotificationManager nm = (NotificationManager) appContext.getSystemService(Context.NOTIFICATION_SERVICE);
            fullScreenGranted = nm == null || nm.canUseFullScreenIntent();
        }
        boolean overlayGranted =
            Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(appContext);
        boolean overlayBannerEnabled = AlarmStore.isOverlayBannerEnabled(appContext);
        JSObject ret = new JSObject();
        ret.put("notificationsGranted", notificationsGranted);
        ret.put("displayGranted", notificationsGranted);
        ret.put("exactAlarmGranted", exactGranted);
        ret.put("fullScreenGranted", fullScreenGranted);
        ret.put("overlayGranted", overlayGranted);
        ret.put("overlayBannerEnabled", overlayBannerEnabled);
        return ret;
    }

    @PluginMethod
    public void getPermissionStatus(PluginCall call) {
        call.resolve(buildPermissionStatusObject());
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            PermissionState state = getPermissionState(NOTIFICATIONS_ALIAS);
            if (state == PermissionState.GRANTED) {
                if (!NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
                    launchNotificationSettingsForResult(call);
                    return;
                }
                JSObject status = buildPermissionStatusObject();
                emitPermissionsUpdated(status);
                call.resolve(status);
                return;
            }
            if (state == PermissionState.DENIED) {
                launchNotificationSettingsForResult(call);
                return;
            }
            requestPermissionForAlias(NOTIFICATIONS_ALIAS, call, "onSingleNotificationPermissionResult");
            return;
        }

        if (!NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
            launchNotificationSettingsForResult(call);
            return;
        }
        JSObject status = buildPermissionStatusObject();
        emitPermissionsUpdated(status);
        call.resolve(status);
    }

    @PermissionCallback
    private void onSingleNotificationPermissionResult(PluginCall call) {
        if (call == null) return;
        JSObject status = buildPermissionStatusObject();
        emitPermissionsUpdated(status);
        call.resolve(status);
    }

    private void launchNotificationSettingsForResult(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        if (intent.resolveActivity(getContext().getPackageManager()) == null) {
            intent = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName())
            );
        }
        startActivityForResult(call, intent, "onAppNotificationSettingsResult");
    }

    @ActivityCallback
    private void onAppNotificationSettingsResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject status = buildPermissionStatusObject();
        emitPermissionsUpdated(status);
        call.resolve(status);
    }

    @PluginMethod
    public void requestAlarmPermissions(PluginCall call) {
        boolean promptExact = call.getBoolean("promptExactAlarmSettings", false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            getPermissionState(NOTIFICATIONS_ALIAS) != PermissionState.GRANTED) {
            requestPermissionForAlias(NOTIFICATIONS_ALIAS, call, "onNotificationPermissionResult");
            return;
        }
        if (promptExact && !NativeAlarmScheduler.canScheduleExact(getContext()) &&
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Intent intent = new Intent(
                Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
        JSObject status = buildPermissionStatusObject();
        emitPermissionsUpdated(status);
        call.resolve(status);
    }

    @PermissionCallback
    private void onNotificationPermissionResult(PluginCall call) {
        boolean promptExact = call.getBoolean("promptExactAlarmSettings", false);
        if (promptExact && !NativeAlarmScheduler.canScheduleExact(getContext()) &&
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Intent intent = new Intent(
                Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
        JSObject status = buildPermissionStatusObject();
        emitPermissionsUpdated(status);
        call.resolve(status);
    }

    private JSObject buildPermissionStatusObject() {
        return getPermissionStatusSnapshot(getContext());
    }

    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(getContext())) {
            JSObject status = buildPermissionStatusObject();
            emitPermissionsUpdated(status);
            call.resolve(status);
            return;
        }

        Intent intent = new Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:" + getContext().getPackageName())
        );
        if (intent.resolveActivity(getContext().getPackageManager()) == null) {
            intent = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName())
            );
        }
        startActivityForResult(call, intent, "onOverlayPermissionResult");
    }

    @ActivityCallback
    private void onOverlayPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject status = buildPermissionStatusObject();
        emitPermissionsUpdated(status);
        call.resolve(status);
    }

    @PluginMethod
    public void requestExactAlarmPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || NativeAlarmScheduler.canScheduleExact(getContext())) {
            JSObject status = buildPermissionStatusObject();
            emitPermissionsUpdated(status);
            call.resolve(status);
            return;
        }

        Intent intent = new Intent(
            Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
            Uri.parse("package:" + getContext().getPackageName())
        );
        if (intent.resolveActivity(getContext().getPackageManager()) == null) {
            intent = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName())
            );
        }
        startActivityForResult(call, intent, "onExactAlarmPermissionResult");
    }

    @ActivityCallback
    private void onExactAlarmPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject status = buildPermissionStatusObject();
        emitPermissionsUpdated(status);
        call.resolve(status);
    }

    @PluginMethod
    public void setOverlayBannerEnabled(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        AlarmStore.setOverlayBannerEnabled(getContext(), enabled);
        JSObject status = buildPermissionStatusObject();
        emitPermissionsUpdated(status);
        call.resolve(status);
    }

    @PluginMethod
    public void syncAlarms(PluginCall call) {
        boolean enabled = call.getBoolean("alarmEnabled", true);
        String ringtoneId = call.getString("ringtoneId", "CRYSTAL_BELL");
        float volume = call.getFloat("volume", 1.0f);

        AlarmStore.saveAudioPreferences(getContext(), ringtoneId, volume);

        JSObject dailyTasks = call.getObject("dailyTasks");
        if (dailyTasks != null) {
            AlarmStore.saveDailyTasksSnapshot(getContext(), dailyTasks);
        }

        String resetCongratulatedDate = call.getString("resetCongratulatedDate", "");
        if (resetCongratulatedDate != null && !resetCongratulatedDate.trim().isEmpty()) {
            AlarmStore.clearCongratulatedDate(getContext(), resetCongratulatedDate);
        }

        if (!enabled) {
            NativeAlarmScheduler.cancelAllAlarms(getContext());
            JSObject ret = new JSObject();
            ret.put("scheduled", 0);
            call.resolve(ret);
            return;
        }

        JSArray alarmsArray = call.getArray("alarms");
        List<AlarmStore.AlarmRecord> records = new ArrayList<>();
        if (alarmsArray != null) {
            for (int i = 0; i < alarmsArray.length(); i++) {
                try {
                    JSONObject obj = alarmsArray.getJSONObject(i);
                    AlarmStore.AlarmRecord rec = AlarmStore.AlarmRecord.fromJson(obj, ringtoneId, volume);
                    if (rec != null) records.add(rec);
                } catch (JSONException ignored) {}
            }
        }

        int scheduled = NativeAlarmScheduler.replaceAllAlarms(
            getContext(),
            records,
            ringtoneId,
            volume
        );
        JSObject ret = new JSObject();
        ret.put("scheduled", scheduled);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelAllAlarms(PluginCall call) {
        NativeAlarmScheduler.cancelAllAlarms(getContext());
        call.resolve();
    }

    @PluginMethod
    public void scheduleTestAlarm(PluginCall call) {
        int delaySeconds = call.getInt("delaySeconds", 3);
        String ringtoneId = call.getString("ringtoneId", AlarmStore.getActiveRingtoneId(getContext()));
        float volume = call.getFloat("volume", AlarmStore.getActiveVolume(getContext()));

        long triggerAtMs = NativeAlarmScheduler.scheduleTestAlarm(
            getContext(),
            delaySeconds,
            ringtoneId,
            volume
        );
        JSObject ret = new JSObject();
        ret.put("scheduled", true);
        ret.put("triggerAtMs", triggerAtMs);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopActiveAlarm(PluginCall call) {
        AlarmForegroundService.stopAlarm(getContext());
        call.resolve();
    }

    @PluginMethod
    public void getActiveAlarmAndPendingDone(PluginCall call) {
        JSObject ret = new JSObject();
        JSONObject active = AlarmStore.getActiveAlarm(getContext());
        if (active != null) {
            try {
                ret.put("activeAlarm", JSObject.fromJSONObject(active));
            } catch (JSONException ignored) {}
        }
        JSONArray pendingDone = AlarmStore.consumePendingDoneTasks(getContext());
        try {
            ret.put("pendingDoneTasks", new JSArray(pendingDone.toString()));
        } catch (JSONException e) {
            ret.put("pendingDoneTasks", new JSArray());
        }
        ret.put("congratulatedDate", AlarmStore.getCongratulatedDate(getContext()));
        ret.put("openTodayDateKey", AlarmStore.consumePendingOpenToday(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void showMilestoneNotification(PluginCall call) {
        String dateKey = call.getString("dateKey", AlarmStore.getTodayDateKey());
        if (dateKey == null || dateKey.trim().isEmpty()) {
            dateKey = AlarmStore.getTodayDateKey();
        }
        int totalTasks = call.getInt("totalTasks", 0);

        String already = AlarmStore.getCongratulatedDate(getContext());
        if (dateKey.equals(already)) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            ret.put("alreadyCongratulated", true);
            call.resolve(ret);
            return;
        }

        AlarmStore.setCongratulatedDate(getContext(), dateKey);
        boolean shown = AlarmForegroundService.showMilestoneNotification(getContext(), dateKey, totalTasks);
        JSObject ret = new JSObject();
        ret.put("shown", shown);
        ret.put("alreadyCongratulated", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearCongratulatedDate(PluginCall call) {
        String dateKey = call.getString("dateKey", "");
        AlarmStore.clearCongratulatedDate(getContext(), dateKey);
        call.resolve();
    }

    @PluginMethod
    public void saveCustomRingtone(PluginCall call) {
        String id = call.getString("id", "");
        String base64Data = call.getString("base64Data", "");
        boolean saved = AlarmStore.saveCustomRingtone(getContext(), id, base64Data);
        JSObject ret = new JSObject();
        ret.put("saved", saved);
        call.resolve(ret);
    }

    @PluginMethod
    public void deleteCustomRingtone(PluginCall call) {
        String id = call.getString("id", "");
        AlarmStore.deleteCustomRingtone(getContext(), id);
        call.resolve();
    }
}
