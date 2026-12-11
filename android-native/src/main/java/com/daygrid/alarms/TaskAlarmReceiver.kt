package com.daygrid.alarms

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * BroadcastReceiver triggered by AlarmManager even when DayGrid is completely closed,
 * swiped from recent apps, or the phone is screen-locked in Doze mode.
 *
 * Acquires a brief PARTIAL_WAKE_LOCK (capped at 10s) to guarantee notification posting
 * before the CPU re-enters deep sleep.
 */
class TaskAlarmReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val appContext = context.applicationContext
        when (intent.action) {
            ACTION_MARK_TASK_DONE -> {
                handleMarkTaskDone(appContext, intent)
                return
            }
            ACTION_TASK_ALARM -> {
                handleTaskAlarm(appContext, intent)
            }
        }
    }

    private fun handleMarkTaskDone(context: Context, intent: Intent) {
        val dateKey = intent.getStringExtra(EXTRA_DATE_KEY) ?: return
        val taskId = intent.getStringExtra(EXTRA_TASK_ID) ?: return
        val notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, 0)

        val store = TaskScheduleStore(context)
        val beforeForDate = store.getAllTasks().filter { it.dateKey == dateKey }
        val wasAlreadyComplete = beforeForDate.isNotEmpty() && beforeForDate.all { it.done }

        store.markTaskDone(dateKey, taskId)
        ExactAlarmScheduler(context).cancelTask(dateKey, taskId)
        if (notificationId != 0) {
            NotificationManagerCompat.from(context).cancel(notificationId)
        }

        val afterForDate = store.getAllTasks().filter { it.dateKey == dateKey }
        val isNowComplete = afterForDate.isNotEmpty() && afterForDate.all { it.done }
        if (!wasAlreadyComplete && isNowComplete) {
            postDailyCompletionCelebration(context, dateKey, afterForDate.size)
        }
    }

    private fun handleTaskAlarm(context: Context, intent: Intent) {
        val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = powerManager.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "DayGrid::TaskAlarmWakeLock"
        ).apply {
            setReferenceCounted(false)
        }

        // Acquire a strict bounded 10-second wake lock so the CPU stays awake while posting
        wakeLock.acquire(MAX_WAKE_LOCK_MS)
        try {
            val alertKey = intent.getStringExtra(EXTRA_ALERT_KEY) ?: return
            val dateKey = intent.getStringExtra(EXTRA_DATE_KEY) ?: ""
            val taskId = intent.getStringExtra(EXTRA_TASK_ID) ?: ""
            val alarmType = intent.getStringExtra(EXTRA_ALARM_TYPE) ?: ExactAlarmScheduler.ALARM_TYPE_START
            val taskTitle = intent.getStringExtra(EXTRA_TASK_TITLE)?.ifBlank { "Scheduled Task" } ?: "Scheduled Task"
            val timeLabel = intent.getStringExtra(EXTRA_TIME_LABEL) ?: ""
            val leadMinutes = intent.getIntExtra(EXTRA_LEAD_MINUTES, 1)
            val category = intent.getStringExtra(EXTRA_CATEGORY) ?: "Routine"
            val reason = intent.getStringExtra(EXTRA_REASON) ?: ""

            val store = TaskScheduleStore(context)
            // Guard against firing if task was already marked done or already notified via FCM
            val matchingTask = store.getAllTasks().find { it.dateKey == dateKey && it.id == taskId }
            if (matchingTask != null && matchingTask.done) {
                return
            }
            if (store.hasNotified(alertKey)) {
                return
            }
            store.markNotified(alertKey)

            val isEndAlarm = alarmType == ExactAlarmScheduler.ALARM_TYPE_END
            val title = if (isEndAlarm) {
                "End Time Reached: $taskTitle"
            } else {
                "Upcoming in $leadMinutes min: $taskTitle"
            }
            val bodyBuilder = StringBuilder()
            if (timeLabel.isNotBlank()) {
                bodyBuilder.append(if (isEndAlarm) "End Time: $timeLabel ($category)" else "Starts at $timeLabel ($category)")
            }
            if (reason.isNotBlank()) {
                if (bodyBuilder.isNotEmpty()) bodyBuilder.append("\n")
                bodyBuilder.append("Note: ").append(reason.trim())
            }

            postHighPriorityNotification(
                context = context,
                notificationId = ExactAlarmScheduler.deterministicRequestCode(dateKey, taskId, alarmType),
                title = title,
                body = bodyBuilder.toString().ifBlank { "Open DayGrid to view your scheduled task." },
                dateKey = dateKey,
                taskId = taskId
            )
        } finally {
            if (wakeLock.isHeld) {
                wakeLock.release()
            }
        }
    }

    companion object {
        const val ACTION_TASK_ALARM = "com.daygrid.alarms.ACTION_TASK_ALARM"
        const val ACTION_MARK_TASK_DONE = "com.daygrid.alarms.ACTION_MARK_TASK_DONE"

        const val EXTRA_ALERT_KEY = "extra_alert_key"
        const val EXTRA_DATE_KEY = "extra_date_key"
        const val EXTRA_TASK_ID = "extra_task_id"
        const val EXTRA_ALARM_TYPE = "extra_alarm_type"
        const val EXTRA_TASK_TITLE = "extra_task_title"
        const val EXTRA_TIME_LABEL = "extra_time_label"
        const val EXTRA_LEAD_MINUTES = "extra_lead_minutes"
        const val EXTRA_CATEGORY = "extra_category"
        const val EXTRA_REASON = "extra_reason"
        const val EXTRA_NOTIFICATION_ID = "extra_notification_id"

        const val CHANNEL_ID = "daygrid_task_alarms_high"
        private const val CHANNEL_NAME = "DayGrid Task Alarms"
        private const val MAX_WAKE_LOCK_MS = 10_000L

        fun ensureNotificationChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (manager.getNotificationChannel(CHANNEL_ID) != null) return

            val alarmSoundUri: Uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

            val audioAttributes = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()

            val channel = NotificationChannel(
                CHANNEL_ID,
                CHANNEL_NAME,
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Time-critical daily schedule start and end time reminders."
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 500, 150, 500, 150, 700)
                lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
                setSound(alarmSoundUri, audioAttributes)
            }
            manager.createNotificationChannel(channel)
        }

        fun postHighPriorityNotification(
            context: Context,
            notificationId: Int,
            title: String,
            body: String,
            dateKey: String,
            taskId: String
        ) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED
            ) {
                return
            }

            ensureNotificationChannel(context)

            val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(EXTRA_DATE_KEY, dateKey)
                putExtra(EXTRA_TASK_ID, taskId)
            }
            val contentPendingIntent = launchIntent?.let {
                PendingIntent.getActivity(
                    context,
                    notificationId,
                    it,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            }

            val markDoneIntent = Intent(context, TaskAlarmReceiver::class.java).apply {
                action = ACTION_MARK_TASK_DONE
                putExtra(EXTRA_DATE_KEY, dateKey)
                putExtra(EXTRA_TASK_ID, taskId)
                putExtra(EXTRA_NOTIFICATION_ID, notificationId)
            }
            val markDonePendingIntent = PendingIntent.getBroadcast(
                context,
                notificationId xor 0x5A5A5A,
                markDoneIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val builder = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setDefaults(NotificationCompat.DEFAULT_SOUND or NotificationCompat.DEFAULT_VIBRATE)
                .setAutoCancel(true)

            if (contentPendingIntent != null) {
                builder.setContentIntent(contentPendingIntent)
            }
            if (dateKey.isNotBlank() && taskId.isNotBlank()) {
                builder.addAction(0, "Mark Done", markDonePendingIntent)
            }

            NotificationManagerCompat.from(context).notify(notificationId, builder.build())
        }

        /**
         * Posts a celebratory system tray notification saying "Congratulations! 🎉"
         * whenever a user's daily completion reaches 100%.
         */
        fun postDailyCompletionCelebration(
            context: Context,
            dateKey: String,
            totalTasks: Int
        ) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED
            ) {
                return
            }

            ensureNotificationChannel(context)

            val taskWord = if (totalTasks == 1) "task" else "tasks"
            val body = "You reached 100% daily completion! All $totalTasks $taskWord finished for $dateKey."
            val notificationId = ExactAlarmScheduler.deterministicRequestCode(
                dateKey,
                "daily-celebration",
                "complete"
            )

            val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(EXTRA_DATE_KEY, dateKey)
            }
            val contentPendingIntent = launchIntent?.let {
                PendingIntent.getActivity(
                    context,
                    notificationId,
                    it,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            }

            val builder = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("Congratulations! \uD83C\uDF89")
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setVibrate(longArrayOf(0, 200, 100, 200, 100, 400))
                .setAutoCancel(true)

            if (contentPendingIntent != null) {
                builder.setContentIntent(contentPendingIntent)
            }

            NotificationManagerCompat.from(context).notify(notificationId, builder.build())
        }
    }
}
