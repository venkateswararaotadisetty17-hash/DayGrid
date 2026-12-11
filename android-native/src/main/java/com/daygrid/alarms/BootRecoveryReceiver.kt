package com.daygrid.alarms

import android.Manifest
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors

/**
 * Post-boot & app-update recovery receiver.
 * Listens for BOOT_COMPLETED, QUICKBOOT_POWERON, and MY_PACKAGE_REPLACED:
 * 1. Reads all uncompleted tasks from local storage and reschedules future AlarmManager alarms.
 * 2. Detects tasks whose alarm time passed while the phone was powered off (within the
 *    configurable grace window, default 2 hours) and posts a "Missed While Phone Was Off"
 *    summary notification immediately so the user sees it after unlocking.
 */
class BootRecoveryReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action !in SUPPORTED_ACTIONS) return

        val pendingResult = goAsync()
        val appContext = context.applicationContext

        executor.execute {
            try {
                recoverAlarmsAndSurfaceMissed(appContext)
            } finally {
                pendingResult.finish()
            }
        }
    }

    private fun recoverAlarmsAndSurfaceMissed(context: Context) {
        val store = TaskScheduleStore(context)
        val config = store.getPreferences()
        if (!config.enabled) return

        val scheduler = ExactAlarmScheduler(context)
        val nowMs = System.currentTimeMillis()
        val graceWindowMs = config.missedGraceWindowMs
        val missedLines = mutableListOf<String>()
        var firstMissed: Pair<String, String>? = null

        val uncompleted = store.getUncompletedTasks()
        for (task in uncompleted) {
            // 1. Check Start Time alarm
            if (task.startTime.isNotBlank()) {
                val triggerMs = TaskScheduleStore.computeTriggerAtMillis(
                    task.dateKey,
                    task.startTime,
                    config.leadMinutes
                )
                if (triggerMs != null) {
                    if (triggerMs > nowMs) {
                        scheduler.scheduleTask(task, config)
                    } else if (nowMs - triggerMs <= graceWindowMs) {
                        val alertKey = "${task.dateKey}:${task.id}:${task.startTime}:${config.leadMinutes}"
                        if (!store.hasNotified(alertKey)) {
                            store.markNotified(alertKey)
                            missedLines.add(
                                "${task.task.ifBlank { "Scheduled Task" }} — Starts ${TaskScheduleStore.format12Hour(task.startTime)}"
                            )
                            if (firstMissed == null) {
                                firstMissed = task.dateKey to task.id
                            }
                        }
                    }
                }
            }

            // 2. Check optional End Time alarm
            if (store.isRowEndAlarmActive(task, config.endTimeAlarmEnabled)) {
                val endTriggerMs = TaskScheduleStore.computeTriggerAtMillis(
                    task.dateKey,
                    task.endTime,
                    0
                )
                if (endTriggerMs != null) {
                    if (endTriggerMs > nowMs) {
                        scheduler.scheduleTask(task, config)
                    } else if (nowMs - endTriggerMs <= graceWindowMs) {
                        val alertKey = "${task.dateKey}:${task.id}:end:${task.endTime}"
                        if (!store.hasNotified(alertKey)) {
                            store.markNotified(alertKey)
                            missedLines.add(
                                "${task.task.ifBlank { "Scheduled Task" }} — End ${TaskScheduleStore.format12Hour(task.endTime)}"
                            )
                            if (firstMissed == null) {
                                firstMissed = task.dateKey to task.id
                            }
                        }
                    }
                }
            }
        }

        if (missedLines.isNotEmpty()) {
            postMissedSummaryNotification(context, missedLines, firstMissed)
        }
    }

    private fun postMissedSummaryNotification(
        context: Context,
        missedLines: List<String>,
        firstMissed: Pair<String, String>?
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return
        }

        TaskAlarmReceiver.ensureNotificationChannel(context)

        val inboxStyle = NotificationCompat.InboxStyle()
            .setBigContentTitle("Missed While Phone Was Off (${missedLines.size})")
        for (line in missedLines.take(6)) {
            inboxStyle.addLine(line)
        }
        if (missedLines.size > 6) {
            inboxStyle.setSummaryText("+${missedLines.size - 6} more missed tasks")
        }

        val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (firstMissed != null) {
                putExtra(TaskAlarmReceiver.EXTRA_DATE_KEY, firstMissed.first)
                putExtra(TaskAlarmReceiver.EXTRA_TASK_ID, firstMissed.second)
            }
        }
        val contentPendingIntent = launchIntent?.let {
            PendingIntent.getActivity(
                context,
                MISSED_SUMMARY_NOTIFICATION_ID,
                it,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        val builder = NotificationCompat.Builder(context, TaskAlarmReceiver.CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Missed While Phone Was Off")
            .setContentText(
                if (missedLines.size == 1) missedLines.first()
                else "${missedLines.size} scheduled reminders passed while powered off"
            )
            .setStyle(inboxStyle)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)

        if (contentPendingIntent != null) {
            builder.setContentIntent(contentPendingIntent)
        }

        NotificationManagerCompat.from(context).notify(
            MISSED_SUMMARY_NOTIFICATION_ID,
            builder.build()
        )
    }

    companion object {
        private const val MISSED_SUMMARY_NOTIFICATION_ID = 904_211
        private val executor = Executors.newSingleThreadExecutor()
        private val SUPPORTED_ACTIONS = setOf(
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_LOCKED_BOOT_COMPLETED,
            "android.intent.action.QUICKBOOT_POWERON",
            "com.htc.intent.action.QUICKBOOT_POWERON",
            Intent.ACTION_MY_PACKAGE_REPLACED
        )
    }
}
