package com.daygrid.alarms

import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.util.concurrent.TimeUnit

/**
 * High-priority Firebase Cloud Messaging service.
 * - Syncs refreshed FCM tokens to the backend reliably via WorkManager (NetworkType.CONNECTED).
 * - Receives queued high-priority push messages when a powered-off or offline phone reconnects,
 *   deduplicating against locally fired alarms via TaskScheduleStore.
 */
class DayGridMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val store = TaskScheduleStore(applicationContext)
        store.saveFcmToken(token)
        enqueueTokenSync(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val data = message.data
        val alertKey = data["alertKey"].orEmpty()
        val dateKey = data["dateKey"].orEmpty()
        val taskId = data["taskId"].orEmpty()
        val alarmType = data["alarmType"] ?: ExactAlarmScheduler.ALARM_TYPE_START

        val store = TaskScheduleStore(applicationContext)
        if (alertKey.isNotBlank()) {
            if (store.hasNotified(alertKey)) {
                return // Already delivered locally by ExactAlarmScheduler
            }
            store.markNotified(alertKey)
        }

        // Skip if task was already checked off locally
        if (dateKey.isNotBlank() && taskId.isNotBlank()) {
            val localTask = store.getAllTasks().find { it.dateKey == dateKey && it.id == taskId }
            if (localTask != null && localTask.done) {
                return
            }
        }

        val title = data["title"]
            ?: message.notification?.title
            ?: "DayGrid Task Reminder"
        val body = data["body"]
            ?: message.notification?.body
            ?: "Open DayGrid to view your scheduled task."

        val notificationId = if (dateKey.isNotBlank() && taskId.isNotBlank()) {
            ExactAlarmScheduler.deterministicRequestCode(dateKey, taskId, alarmType)
        } else {
            (System.currentTimeMillis() and 0x7FFFFFFF).toInt()
        }

        TaskAlarmReceiver.postHighPriorityNotification(
            context = applicationContext,
            notificationId = notificationId,
            title = title,
            body = body,
            dateKey = dateKey,
            taskId = taskId
        )
    }

    private fun enqueueTokenSync(token: String) {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        val inputData = Data.Builder()
            .putString(FcmTokenSyncWorker.KEY_FCM_TOKEN, token)
            .build()

        val workRequest = OneTimeWorkRequestBuilder<FcmTokenSyncWorker>()
            .setConstraints(constraints)
            .setInputData(inputData)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()

        WorkManager.getInstance(applicationContext).enqueueUniqueWork(
            FcmTokenSyncWorker.UNIQUE_WORK_NAME,
            ExistingWorkPolicy.REPLACE,
            workRequest
        )
    }
}
