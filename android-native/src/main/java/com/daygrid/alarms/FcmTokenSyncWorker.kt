package com.daygrid.alarms

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

/**
 * WorkManager worker constrained to NetworkType.CONNECTED that uploads
 * the device's FCM registration token to your DayGrid backend with automatic retry.
 */
class FcmTokenSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val store = TaskScheduleStore(applicationContext)
        val token = inputData.getString(KEY_FCM_TOKEN) ?: store.getFcmToken()
            ?: return Result.failure()
        val endpoint = store.getBackendSyncUrl()
            ?: return Result.success() // No backend endpoint configured yet (offline-only mode)

        val parsed = runCatching { URL(endpoint) }.getOrNull() ?: return Result.failure()
        if (parsed.protocol != "https") {
            return Result.failure()
        }

        var connection: HttpURLConnection? = null
        return try {
            connection = (parsed.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10_000
                readTimeout = 10_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }

            val payload = JSONObject()
                .put("fcmToken", token)
                .put("platform", "android")
                .toString()

            OutputStreamWriter(connection.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(payload)
                writer.flush()
            }

            val code = connection.responseCode
            when {
                code in 200..299 -> Result.success()
                code in 500..599 || code == 429 -> Result.retry()
                else -> Result.failure()
            }
        } catch (_: Exception) {
            Result.retry()
        } finally {
            connection?.disconnect()
        }
    }

    companion object {
        const val KEY_FCM_TOKEN = "fcm_token"
        const val UNIQUE_WORK_NAME = "daygrid_fcm_token_sync"
    }
}
