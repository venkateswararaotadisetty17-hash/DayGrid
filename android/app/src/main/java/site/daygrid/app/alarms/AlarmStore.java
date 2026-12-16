package site.daygrid.app.alarms;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import site.daygrid.app.R;

public final class AlarmStore {

    private static final String PREFS_NAME = "daygrid_native_alarms_v2";
    private static final String KEY_ALARMS_JSON = "alarms_json";
    private static final String KEY_RINGTONE_ID = "active_ringtone_id";
    private static final String KEY_VOLUME = "active_volume";
    private static final String KEY_ACTIVE_ALARM_JSON = "active_alarm_json";
    private static final String KEY_PENDING_DONE_JSON = "pending_done_tasks_json";
    private static final String KEY_DAILY_TASKS_JSON = "daily_tasks_snapshot_json";
    private static final String KEY_CONGRATULATED_DATE = "congratulated_date";
    private static final String KEY_PENDING_OPEN_TODAY = "pending_open_today";
    private static final String KEY_OVERLAY_BANNER_ENABLED = "overlay_banner_enabled";
    private static final String CUSTOM_DIR = "daygrid_custom_ringtones";

    private AlarmStore() {}

    public static final class AlarmRecord {
        public final String id;
        public final int requestCode;
        public final String taskId;
        public final String dateKey;
        public final String startTime;
        public final String title;
        public final String reason;
        public final String stage;
        public final int leadMinutes;
        public final long triggerAtMs;
        public final String ringtoneId;
        public final float volume;
        public final boolean isTest;

        public AlarmRecord(
            String id,
            int requestCode,
            String taskId,
            String dateKey,
            String startTime,
            String title,
            String reason,
            String stage,
            int leadMinutes,
            long triggerAtMs,
            String ringtoneId,
            float volume,
            boolean isTest
        ) {
            this.id = id;
            this.requestCode = requestCode;
            this.taskId = taskId;
            this.dateKey = dateKey;
            this.startTime = startTime;
            this.title = title;
            this.reason = reason;
            this.stage = stage;
            this.leadMinutes = leadMinutes;
            this.triggerAtMs = triggerAtMs;
            this.ringtoneId = ringtoneId;
            this.volume = volume;
            this.isTest = isTest;
        }

        public JSONObject toJson() throws JSONException {
            JSONObject obj = new JSONObject();
            obj.put("id", id);
            obj.put("requestCode", requestCode);
            obj.put("taskId", taskId);
            obj.put("dateKey", dateKey);
            obj.put("startTime", startTime);
            obj.put("title", title);
            obj.put("reason", reason);
            obj.put("stage", stage);
            obj.put("leadMinutes", leadMinutes);
            obj.put("triggerAtMs", triggerAtMs);
            obj.put("ringtoneId", ringtoneId);
            obj.put("volume", (double) volume);
            obj.put("isTest", isTest);
            return obj;
        }

        public static AlarmRecord fromJson(JSONObject obj, String fallbackRingtone, float fallbackVol) {
            String id = obj.optString("id", "");
            if (id.isEmpty()) return null;
            int requestCode = obj.optInt("requestCode", deterministicRequestCode(id));
            String taskId = obj.optString("taskId", "");
            String dateKey = obj.optString("dateKey", "");
            String startTime = obj.optString("startTime", "");
            String title = obj.optString("title", "Scheduled Task");
            String reason = obj.optString("reason", "");
            String stage = obj.optString("stage", "exact_start");
            int leadMinutes = obj.optInt("leadMinutes", 0);
            long triggerAtMs = obj.optLong("triggerAtMs", 0L);
            String ringtoneId = obj.optString("ringtoneId", fallbackRingtone);
            if (ringtoneId.isEmpty()) ringtoneId = fallbackRingtone;
            float volume = (float) obj.optDouble("volume", fallbackVol);
            if (Float.isNaN(volume) || volume < 0.2f || volume > 1.0f) {
                volume = fallbackVol;
            }
            boolean isTest = obj.optBoolean("isTest", false);
            return new AlarmRecord(
                id,
                requestCode,
                taskId,
                dateKey,
                startTime,
                title,
                reason,
                stage,
                leadMinutes,
                triggerAtMs,
                ringtoneId,
                volume,
                isTest
            );
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static int deterministicRequestCode(String seed) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                .digest(seed.getBytes(StandardCharsets.UTF_8));
            int raw =
                ((digest[0] & 0xFF) << 24) |
                ((digest[1] & 0xFF) << 16) |
                ((digest[2] & 0xFF) << 8) |
                (digest[3] & 0xFF);
            int positive = raw & 0x7FFFFFFF;
            return positive == 0 ? 1 : positive;
        } catch (Exception e) {
            int positive = seed.hashCode() & 0x7FFFFFFF;
            return positive == 0 ? 1 : positive;
        }
    }

    public static void saveAudioPreferences(Context context, String ringtoneId, float volume) {
        String safeRingtone = (ringtoneId == null || ringtoneId.trim().isEmpty())
            ? "CRYSTAL_BELL"
            : ringtoneId.trim();
        float safeVolume = Math.max(0.2f, Math.min(1.0f, Float.isNaN(volume) ? 1.0f : volume));
        prefs(context)
            .edit()
            .putString(KEY_RINGTONE_ID, safeRingtone)
            .putFloat(KEY_VOLUME, safeVolume)
            .apply();
    }

    public static String getActiveRingtoneId(Context context) {
        return prefs(context).getString(KEY_RINGTONE_ID, "CRYSTAL_BELL");
    }

    public static float getActiveVolume(Context context) {
        return prefs(context).getFloat(KEY_VOLUME, 1.0f);
    }

    public static boolean isOverlayBannerEnabled(Context context) {
        return prefs(context).getBoolean(KEY_OVERLAY_BANNER_ENABLED, true);
    }

    public static void setOverlayBannerEnabled(Context context, boolean enabled) {
        prefs(context).edit().putBoolean(KEY_OVERLAY_BANNER_ENABLED, enabled).apply();
    }

    public static List<AlarmRecord> getScheduledAlarms(Context context) {
        List<AlarmRecord> list = new ArrayList<>();
        String raw = prefs(context).getString(KEY_ALARMS_JSON, "[]");
        String defaultRingtone = getActiveRingtoneId(context);
        float defaultVol = getActiveVolume(context);
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                AlarmRecord rec = AlarmRecord.fromJson(obj, defaultRingtone, defaultVol);
                if (rec != null) list.add(rec);
            }
        } catch (JSONException ignored) {}
        return list;
    }

    public static void saveScheduledAlarms(Context context, List<AlarmRecord> alarms) {
        JSONArray arr = new JSONArray();
        for (AlarmRecord rec : alarms) {
            try {
                arr.put(rec.toJson());
            } catch (JSONException ignored) {}
        }
        prefs(context).edit().putString(KEY_ALARMS_JSON, arr.toString()).apply();
    }

    public static void setActiveAlarm(Context context, JSONObject alarmPayload) {
        if (alarmPayload == null) {
            prefs(context).edit().remove(KEY_ACTIVE_ALARM_JSON).apply();
        } else {
            prefs(context).edit().putString(KEY_ACTIVE_ALARM_JSON, alarmPayload.toString()).apply();
        }
    }

    public static JSONObject getActiveAlarm(Context context) {
        String raw = prefs(context).getString(KEY_ACTIVE_ALARM_JSON, null);
        if (raw == null || raw.isEmpty()) return null;
        try {
            return new JSONObject(raw);
        } catch (JSONException e) {
            return null;
        }
    }

    public static void addPendingDoneTask(Context context, String taskId, String dateKey) {
        if (taskId == null || taskId.isEmpty() || dateKey == null || dateKey.isEmpty()) return;
        try {
            SharedPreferences p = prefs(context);
            JSONArray arr = new JSONArray(p.getString(KEY_PENDING_DONE_JSON, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject existing = arr.optJSONObject(i);
                if (existing != null &&
                    taskId.equals(existing.optString("taskId")) &&
                    dateKey.equals(existing.optString("dateKey"))) {
                    return;
                }
            }
            JSONObject item = new JSONObject();
            item.put("taskId", taskId);
            item.put("dateKey", dateKey);
            arr.put(item);
            p.edit().putString(KEY_PENDING_DONE_JSON, arr.toString()).commit();
        } catch (JSONException ignored) {}
    }

    public static JSONArray consumePendingDoneTasks(Context context) {
        SharedPreferences p = prefs(context);
        String raw = p.getString(KEY_PENDING_DONE_JSON, "[]");
        p.edit().remove(KEY_PENDING_DONE_JSON).commit();
        try {
            return new JSONArray(raw);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    public static String formatTime12h(String startTime) {
        if (startTime == null) return "";
        String trimmed = startTime.trim();
        if (trimmed.isEmpty()) return "";
        String[] parts = trimmed.split(":");
        if (parts.length != 2) return trimmed;
        try {
            int hour24 = Integer.parseInt(parts[0]);
            int minute = Integer.parseInt(parts[1]);
            if (hour24 < 0 || hour24 > 23 || minute < 0 || minute > 59) return trimmed;
            String amPm = hour24 >= 12 ? "PM" : "AM";
            int hour12 = hour24 % 12;
            if (hour12 == 0) hour12 = 12;
            return String.format(Locale.US, "%d:%02d %s", hour12, minute, amPm);
        } catch (NumberFormatException e) {
            return trimmed;
        }
    }

    public static String getTodayDateKey() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    public static String getCongratulatedDate(Context context) {
        return prefs(context).getString(KEY_CONGRATULATED_DATE, "");
    }

    public static void setCongratulatedDate(Context context, String dateKey) {
        if (dateKey == null || dateKey.trim().isEmpty()) return;
        prefs(context).edit().putString(KEY_CONGRATULATED_DATE, dateKey.trim()).apply();
    }

    public static void clearCongratulatedDate(Context context, String dateKey) {
        SharedPreferences p = prefs(context);
        String current = p.getString(KEY_CONGRATULATED_DATE, "");
        if (dateKey == null || dateKey.trim().isEmpty() || dateKey.trim().equals(current)) {
            p.edit().remove(KEY_CONGRATULATED_DATE).apply();
        }
    }

    public static void setPendingOpenToday(Context context, String dateKey) {
        String resolved = (dateKey != null && !dateKey.trim().isEmpty()) ? dateKey.trim() : getTodayDateKey();
        prefs(context).edit().putString(KEY_PENDING_OPEN_TODAY, resolved).apply();
    }

    public static String consumePendingOpenToday(Context context) {
        SharedPreferences p = prefs(context);
        String val = p.getString(KEY_PENDING_OPEN_TODAY, "");
        if (!val.isEmpty()) {
            p.edit().remove(KEY_PENDING_OPEN_TODAY).apply();
        }
        return val;
    }

    public static void saveDailyTasksSnapshot(Context context, JSONObject dailyTasksMap) {
        if (dailyTasksMap == null) return;
        prefs(context).edit().putString(KEY_DAILY_TASKS_JSON, dailyTasksMap.toString()).apply();
    }

    /**
     * Marks a task done inside the native daily snapshot for `dateKey` and checks whether
     * today's tasks just reached 100% completion (and haven't been congratulated yet).
     * Returns total task count (> 0) if the milestone notification should fire, or 0 otherwise.
     */
    public static int markTaskCompletedAndCheckMilestone(
        Context context,
        String dateKey,
        String taskId
    ) {
        if (dateKey == null || dateKey.trim().isEmpty() || taskId == null || taskId.trim().isEmpty()) {
            return 0;
        }
        String cleanDate = dateKey.trim();
        SharedPreferences p = prefs(context);
        String raw = p.getString(KEY_DAILY_TASKS_JSON, "{}");
        try {
            JSONObject map = new JSONObject(raw);
            JSONArray dayTasks = map.optJSONArray(cleanDate);
            if (dayTasks == null || dayTasks.length() == 0) {
                return 0;
            }

            int total = 0;
            int completed = 0;
            for (int i = 0; i < dayTasks.length(); i++) {
                JSONObject item = dayTasks.optJSONObject(i);
                if (item == null) continue;
                total++;
                String id = item.optString("id", "");
                boolean done = item.optBoolean("done", false);
                if (taskId.equals(id)) {
                    done = true;
                    item.put("done", true);
                }
                if (done) {
                    completed++;
                }
            }

            p.edit().putString(KEY_DAILY_TASKS_JSON, map.toString()).apply();

            if (!getTodayDateKey().equals(cleanDate)) {
                return 0;
            }
            if (total > 0 && completed == total) {
                String alreadyCongratulated = getCongratulatedDate(context);
                if (!cleanDate.equals(alreadyCongratulated)) {
                    setCongratulatedDate(context, cleanDate);
                    return total;
                }
            }
        } catch (JSONException ignored) {}
        return 0;
    }

    public static int resolveRawResId(String ringtoneId) {
        if (ringtoneId == null) return R.raw.daygrid_bell_chime;
        switch (ringtoneId) {
            case "CLASSIC_BELL":
                return R.raw.alarm_classic_bell;
            case "URGENT_SIREN":
                return R.raw.alarm_urgent_siren;
            case "RADAR_PING":
                return R.raw.alarm_radar_ping;
            case "MORNING_MELODY":
                return R.raw.alarm_morning_melody;
            case "RETRO_ARCADE":
                return R.raw.alarm_retro_arcade;
            case "GENTLE_CHIME":
                return R.raw.alarm_gentle_chime;
            case "SOFT_ZEN":
                return R.raw.alarm_soft_zen;
            case "CRYSTAL_BELL":
            case "LOUD_ALARM":
            default:
                return R.raw.daygrid_bell_chime;
        }
    }

    private static String sanitizeCustomFilename(String ringtoneId) {
        String safe = ringtoneId.replaceAll("[^a-zA-Z0-9_-]", "_");
        return safe + ".audio";
    }

    public static boolean saveCustomRingtone(Context context, String ringtoneId, String base64Data) {
        if (ringtoneId == null || !ringtoneId.startsWith("custom:") || base64Data == null) {
            return false;
        }
        try {
            String cleaned = base64Data;
            int commaIdx = cleaned.indexOf(',');
            if (commaIdx >= 0 && cleaned.substring(0, commaIdx).contains("base64")) {
                cleaned = cleaned.substring(commaIdx + 1);
            }
            byte[] decoded = Base64.decode(cleaned, Base64.DEFAULT);
            if (decoded.length == 0) return false;

            File dir = new File(context.getApplicationContext().getFilesDir(), CUSTOM_DIR);
            if (!dir.exists() && !dir.mkdirs()) return false;

            File outFile = new File(dir, sanitizeCustomFilename(ringtoneId));
            try (FileOutputStream fos = new FileOutputStream(outFile, false)) {
                fos.write(decoded);
                fos.flush();
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static File getCustomRingtoneFile(Context context, String ringtoneId) {
        if (ringtoneId == null || !ringtoneId.startsWith("custom:")) return null;
        File dir = new File(context.getApplicationContext().getFilesDir(), CUSTOM_DIR);
        File f = new File(dir, sanitizeCustomFilename(ringtoneId));
        return (f.exists() && f.isFile() && f.length() > 0) ? f : null;
    }

    public static void deleteCustomRingtone(Context context, String ringtoneId) {
        if (ringtoneId == null || !ringtoneId.startsWith("custom:")) return;
        File dir = new File(context.getApplicationContext().getFilesDir(), CUSTOM_DIR);
        File f = new File(dir, sanitizeCustomFilename(ringtoneId));
        if (f.exists()) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }
}
