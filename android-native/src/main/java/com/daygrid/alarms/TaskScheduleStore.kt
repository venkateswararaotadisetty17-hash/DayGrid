package com.daygrid.alarms

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale

data class ScheduledTaskItem(
    val id: String,
    val dateKey: String,        // "YYYY-MM-DD"
    val task: String,
    val startTime: String,      // "HH:mm" (24h)
    val endTime: String = "",   // Optional "HH:mm" (24h)
    val endTimeAlarm: Boolean? = null,
    val category: String = "Routine",
    val reason: String = "",
    val done: Boolean = false
)

data class AlarmPreferences(
    val enabled: Boolean = true,
    val leadMinutes: Int = 1, // Supports 1, 5, or 10 minutes before startTime
    val endTimeAlarmEnabled: Boolean = false,
    val missedGraceWindowMs: Long = 2L * 60L * 60L * 1000L // Default 2 hours
)

/**
 * Offline-first local persistence for DayGrid tasks, alarm lead-time settings,
 * and deduplicated fired-alert keys. Accessible by BroadcastReceivers on boot
 * without launching the UI process.
 */
class TaskScheduleStore(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(
        PREFS_NAME,
        Context.MODE_PRIVATE
    )

    fun saveTasks(tasks: List<ScheduledTaskItem>) {
        val arr = JSONArray()
        for (item in tasks) {
            val obj = JSONObject()
                .put("id", item.id)
                .put("dateKey", item.dateKey)
                .put("task", item.task)
                .put("startTime", item.startTime)
                .put("endTime", item.endTime)
                .put("category", item.category)
                .put("reason", item.reason)
                .put("done", item.done)
            if (item.endTimeAlarm != null) {
                obj.put("endTimeAlarm", item.endTimeAlarm)
            }
            arr.put(obj)
        }
        prefs.edit().putString(KEY_TASKS_JSON, arr.toString()).apply()
    }

    fun getAllTasks(): List<ScheduledTaskItem> {
        val raw = prefs.getString(KEY_TASKS_JSON, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            val result = ArrayList<ScheduledTaskItem>(arr.length())
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val id = obj.optString("id", "").trim()
                val dateKey = obj.optString("dateKey", "").trim()
                if (id.isEmpty() || !DATE_REGEX.matches(dateKey)) continue

                val endAlarm: Boolean? =
                    if (obj.has("endTimeAlarm") && !obj.isNull("endTimeAlarm")) {
                        obj.optBoolean("endTimeAlarm")
                    } else {
                        null
                    }

                result.add(
                    ScheduledTaskItem(
                        id = id,
                        dateKey = dateKey,
                        task = obj.optString("task", "Scheduled Task"),
                        startTime = obj.optString("startTime", ""),
                        endTime = obj.optString("endTime", ""),
                        endTimeAlarm = endAlarm,
                        category = obj.optString("category", "Routine"),
                        reason = obj.optString("reason", ""),
                        done = obj.optBoolean("done", false)
                    )
                )
            }
            result
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun getUncompletedTasks(): List<ScheduledTaskItem> = getAllTasks().filter { !it.done }

    fun markTaskDone(dateKey: String, taskId: String) {
        val updated = getAllTasks().map { item ->
            if (item.dateKey == dateKey && item.id == taskId) item.copy(done = true) else item
        }
        saveTasks(updated)
    }

    fun savePreferences(config: AlarmPreferences) {
        prefs.edit()
            .putBoolean(KEY_ENABLED, config.enabled)
            .putInt(KEY_LEAD_MINUTES, config.leadMinutes.coerceIn(1, 60))
            .putBoolean(KEY_END_ALARM_ENABLED, config.endTimeAlarmEnabled)
            .putLong(KEY_MISSED_GRACE_MS, config.missedGraceWindowMs)
            .apply()
    }

    fun getPreferences(): AlarmPreferences {
        return AlarmPreferences(
            enabled = prefs.getBoolean(KEY_ENABLED, true),
            leadMinutes = prefs.getInt(KEY_LEAD_MINUTES, 1),
            endTimeAlarmEnabled = prefs.getBoolean(KEY_END_ALARM_ENABLED, false),
            missedGraceWindowMs = prefs.getLong(KEY_MISSED_GRACE_MS, 2L * 60L * 60L * 1000L)
        )
    }

    fun hasNotified(alertKey: String): Boolean {
        val set = prefs.getStringSet(KEY_NOTIFIED_SET, emptySet()) ?: emptySet()
        return set.contains(alertKey)
    }

    fun markNotified(alertKey: String) {
        val current = (prefs.getStringSet(KEY_NOTIFIED_SET, emptySet()) ?: emptySet()).toMutableSet()
        current.add(alertKey)
        // Bound stored keys to prevent unbounded growth
        val trimmed = if (current.size > 400) current.toList().takeLast(300).toSet() else current
        prefs.edit().putStringSet(KEY_NOTIFIED_SET, trimmed).apply()
    }

    fun saveFcmToken(token: String) {
        prefs.edit().putString(KEY_FCM_TOKEN, token).apply()
    }

    fun getFcmToken(): String? = prefs.getString(KEY_FCM_TOKEN, null)

    fun saveBackendSyncUrl(url: String) {
        prefs.edit().putString(KEY_BACKEND_SYNC_URL, url).apply()
    }

    fun getBackendSyncUrl(): String? = prefs.getString(KEY_BACKEND_SYNC_URL, null)

    fun isRowEndAlarmActive(item: ScheduledTaskItem, globalEndAlarmEnabled: Boolean): Boolean {
        if (item.endTime.isBlank()) return false
        return item.endTimeAlarm ?: globalEndAlarmEnabled
    }

    companion object {
        private const val PREFS_NAME = "daygrid_alarm_store"
        private const val KEY_TASKS_JSON = "tasks_json"
        private const val KEY_ENABLED = "alarms_enabled"
        private const val KEY_LEAD_MINUTES = "lead_minutes"
        private const val KEY_END_ALARM_ENABLED = "end_time_alarm_enabled"
        private const val KEY_MISSED_GRACE_MS = "missed_grace_ms"
        private const val KEY_NOTIFIED_SET = "notified_alert_keys"
        private const val KEY_FCM_TOKEN = "fcm_token"
        private const val KEY_BACKEND_SYNC_URL = "backend_sync_url"

        private val DATE_REGEX = Regex("^\\d{4}-\\d{2}-\\d{2}$")
        private val TIME_REGEX = Regex("^([01]\\d|2[0-3]):[0-5]\\d$")

        fun computeTriggerAtMillis(dateKey: String, hhmm: String, leadMinutes: Int): Long? {
            if (!DATE_REGEX.matches(dateKey) || !TIME_REGEX.matches(hhmm)) return null
            val dateParts = dateKey.split("-")
            val timeParts = hhmm.split(":")
            val cal = Calendar.getInstance().apply {
                set(Calendar.YEAR, dateParts[0].toInt())
                set(Calendar.MONTH, dateParts[1].toInt() - 1)
                set(Calendar.DAY_OF_MONTH, dateParts[2].toInt())
                set(Calendar.HOUR_OF_DAY, timeParts[0].toInt())
                set(Calendar.MINUTE, timeParts[1].toInt())
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
            }
            return cal.timeInMillis - (leadMinutes * 60_000L)
        }

        fun format12Hour(hhmm: String): String {
            if (!TIME_REGEX.matches(hhmm)) return hhmm
            val parts = hhmm.split(":")
            val h24 = parts[0].toInt()
            val m = parts[1]
            val suffix = if (h24 >= 12) "PM" else "AM"
            val h12 = if (h24 % 12 == 0) 12 else h24 % 12
            return String.format(Locale.US, "%d:%s %s", h12, m, suffix)
        }
    }
}
