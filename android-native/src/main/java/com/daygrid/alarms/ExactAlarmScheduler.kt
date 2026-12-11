package com.daygrid.alarms

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import java.security.MessageDigest

/**
 * Exact OS-level task alarm scheduler backed by AlarmManager.setExactAndAllowWhileIdle.
 * - Fires offline even when the app is swiped away or in Android Doze mode.
 * - Schedules Start Time alerts `leadMinutes` before startTime (e.g., 06:59 for 07:00 when leadMinutes = 1)
 *   and optional End Time alerts at exact endTime.
 * - Deterministic request codes ensure task edits overwrite existing alarms and deletions cancel them cleanly.
 */
class ExactAlarmScheduler(private val context: Context) {

    private val appContext = context.applicationContext
    private val alarmManager = appContext.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    private val store = TaskScheduleStore(appContext)

    fun canScheduleExact(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            alarmManager.canScheduleExactAlarms()
        } else {
            true
        }
    }

    /**
     * Schedules or updates all alarms for a single task (Start Time + optional End Time).
     * Cancels alarms immediately if the task is marked done or notifications are disabled.
     */
    fun scheduleTask(task: ScheduledTaskItem, config: AlarmPreferences = store.getPreferences()) {
        if (!config.enabled || task.done) {
            cancelTask(task.dateKey, task.id)
            return
        }

        val nowMs = System.currentTimeMillis()

        // 1. Start Time Alarm (leadMinutes before startTime, e.g. 1 min before 07:00 -> 06:59)
        val startTriggerMs = if (task.startTime.isNotBlank()) {
            TaskScheduleStore.computeTriggerAtMillis(task.dateKey, task.startTime, config.leadMinutes)
        } else {
            null
        }

        if (startTriggerMs != null && startTriggerMs > nowMs) {
            val alertKey = "${task.dateKey}:${task.id}:${task.startTime}:${config.leadMinutes}"
            val pendingIntent = buildAlarmPendingIntent(
                dateKey = task.dateKey,
                taskId = task.id,
                alarmType = ALARM_TYPE_START,
                alertKey = alertKey,
                taskTitle = task.task,
                timeLabel = TaskScheduleStore.format12Hour(task.startTime),
                leadMinutes = config.leadMinutes,
                category = task.category,
                reason = task.reason
            )
            setExactAlarm(startTriggerMs, pendingIntent)
        } else {
            cancelAlarmByKey(task.dateKey, task.id, ALARM_TYPE_START)
        }

        // 2. Optional End Time Alarm (exact endTime)
        val wantsEndAlarm = store.isRowEndAlarmActive(task, config.endTimeAlarmEnabled)
        val endTriggerMs = if (wantsEndAlarm) {
            TaskScheduleStore.computeTriggerAtMillis(task.dateKey, task.endTime, 0)
        } else {
            null
        }

        if (endTriggerMs != null && endTriggerMs > nowMs) {
            val alertKey = "${task.dateKey}:${task.id}:end:${task.endTime}"
            val pendingIntent = buildAlarmPendingIntent(
                dateKey = task.dateKey,
                taskId = task.id,
                alarmType = ALARM_TYPE_END,
                alertKey = alertKey,
                taskTitle = task.task,
                timeLabel = TaskScheduleStore.format12Hour(task.endTime),
                leadMinutes = 0,
                category = task.category,
                reason = task.reason
            )
            setExactAlarm(endTriggerMs, pendingIntent)
        } else {
            cancelAlarmByKey(task.dateKey, task.id, ALARM_TYPE_END)
        }
    }

    /**
     * Cancels both Start Time and optional End Time alarms for a deleted or completed task.
     */
    fun cancelTask(dateKey: String, taskId: String) {
        cancelAlarmByKey(dateKey, taskId, ALARM_TYPE_START)
        cancelAlarmByKey(dateKey, taskId, ALARM_TYPE_END)
    }

    /**
     * Reschedules all uncompleted future tasks from local storage (used after edits or reboot).
     */
    fun rescheduleAllUncompleted(): Int {
        val config = store.getPreferences()
        val tasks = store.getAllTasks()
        var scheduledCount = 0
        val nowMs = System.currentTimeMillis()

        for (task in tasks) {
            if (!config.enabled || task.done) {
                cancelTask(task.dateKey, task.id)
                continue
            }
            scheduleTask(task, config)
            val startTrigger = TaskScheduleStore.computeTriggerAtMillis(
                task.dateKey,
                task.startTime,
                config.leadMinutes
            )
            if (startTrigger != null && startTrigger > nowMs) {
                scheduledCount++
            }
            if (store.isRowEndAlarmActive(task, config.endTimeAlarmEnabled)) {
                val endTrigger = TaskScheduleStore.computeTriggerAtMillis(
                    task.dateKey,
                    task.endTime,
                    0
                )
                if (endTrigger != null && endTrigger > nowMs) {
                    scheduledCount++
                }
            }
        }
        return scheduledCount
    }

    private fun setExactAlarm(triggerAtMillis: Long, pendingIntent: PendingIntent) {
        if (canScheduleExact()) {
            alarmManager.setExactAndAllowWhileIdle(
                AlarmManager.RTC_WAKEUP,
                triggerAtMillis,
                pendingIntent
            )
        } else {
            // Safe fallback if user revoked SCHEDULE_EXACT_ALARM in Android 12+ settings
            alarmManager.setAndAllowWhileIdle(
                AlarmManager.RTC_WAKEUP,
                triggerAtMillis,
                pendingIntent
            )
        }
    }

    private fun cancelAlarmByKey(dateKey: String, taskId: String, alarmType: String) {
        val intent = Intent(appContext, TaskAlarmReceiver::class.java).apply {
            action = TaskAlarmReceiver.ACTION_TASK_ALARM
        }
        val requestCode = deterministicRequestCode(dateKey, taskId, alarmType)
        val existing = PendingIntent.getBroadcast(
            appContext,
            requestCode,
            intent,
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        )
        if (existing != null) {
            alarmManager.cancel(existing)
            existing.cancel()
        }
    }

    private fun buildAlarmPendingIntent(
        dateKey: String,
        taskId: String,
        alarmType: String,
        alertKey: String,
        taskTitle: String,
        timeLabel: String,
        leadMinutes: Int,
        category: String,
        reason: String
    ): PendingIntent {
        val intent = Intent(appContext, TaskAlarmReceiver::class.java).apply {
            action = TaskAlarmReceiver.ACTION_TASK_ALARM
            putExtra(TaskAlarmReceiver.EXTRA_ALERT_KEY, alertKey)
            putExtra(TaskAlarmReceiver.EXTRA_DATE_KEY, dateKey)
            putExtra(TaskAlarmReceiver.EXTRA_TASK_ID, taskId)
            putExtra(TaskAlarmReceiver.EXTRA_ALARM_TYPE, alarmType)
            putExtra(TaskAlarmReceiver.EXTRA_TASK_TITLE, taskTitle)
            putExtra(TaskAlarmReceiver.EXTRA_TIME_LABEL, timeLabel)
            putExtra(TaskAlarmReceiver.EXTRA_LEAD_MINUTES, leadMinutes)
            putExtra(TaskAlarmReceiver.EXTRA_CATEGORY, category)
            putExtra(TaskAlarmReceiver.EXTRA_REASON, reason)
        }

        val requestCode = deterministicRequestCode(dateKey, taskId, alarmType)
        return PendingIntent.getBroadcast(
            appContext,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    companion object {
        const val ALARM_TYPE_START = "start"
        const val ALARM_TYPE_END = "end"

        /**
         * Generates a stable, collision-resistant positive 31-bit integer request code
         * from (dateKey, taskId, alarmType) so updates cleanly replace existing alarms.
         */
        fun deterministicRequestCode(dateKey: String, taskId: String, alarmType: String): Int {
            val digest = MessageDigest.getInstance("SHA-256")
                .digest("$dateKey|$taskId|$alarmType".toByteArray(Charsets.UTF_8))
            val raw = ((digest[0].toInt() and 0xFF) shl 24) or
                ((digest[1].toInt() and 0xFF) shl 16) or
                ((digest[2].toInt() and 0xFF) shl 8) or
                (digest[3].toInt() and 0xFF)
            return raw and 0x7FFFFFFF
        }
    }
}
