package com.daygrid.alarms

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

data class AlarmReliabilityStatus(
    val notificationsEnabled: Boolean,
    val exactAlarmsAllowed: Boolean,
    val ignoringBatteryOptimizations: Boolean
) {
    val isFullyConfigured: Boolean
        get() = notificationsEnabled && exactAlarmsAllowed && ignoringBatteryOptimizations
}

/**
 * Verifies Android 13+ notification permissions, Android 12+ exact alarm capability,
 * and OEM battery-optimization exemption so background reminders survive Doze and OEM killers.
 */
object PermissionHelper {

    const val REQUEST_CODE_POST_NOTIFICATIONS = 4101
    private const val PREFS_NAME = "daygrid_permission_prompts"
    private const val KEY_BATTERY_PROMPTED_ONCE = "battery_opt_prompted_once"

    fun getStatus(context: Context): AlarmReliabilityStatus {
        val appContext = context.applicationContext
        val notificationsEnabled = areNotificationsAllowed(appContext)
        val alarmManager = appContext.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val exactAlarmsAllowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            alarmManager.canScheduleExactAlarms()
        } else {
            true
        }
        val powerManager = appContext.getSystemService(Context.POWER_SERVICE) as PowerManager
        val ignoringBattery = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            powerManager.isIgnoringBatteryOptimizations(appContext.packageName)
        } else {
            true
        }
        return AlarmReliabilityStatus(
            notificationsEnabled = notificationsEnabled,
            exactAlarmsAllowed = exactAlarmsAllowed,
            ignoringBatteryOptimizations = ignoringBattery
        )
    }

    fun areNotificationsAllowed(context: Context): Boolean {
        val enabledInSettings = NotificationManagerCompat.from(context).areNotificationsEnabled()
        if (!enabledInSettings) return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    fun requestNotificationPermissionIfNeeded(activity: Activity): Boolean {
        if (areNotificationsAllowed(activity)) return true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ActivityCompat.requestPermissions(
                activity,
                arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                REQUEST_CODE_POST_NOTIFICATIONS
            )
            return false
        }
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
        }
        activity.startActivity(intent)
        return false
    }

    fun openExactAlarmSettingsIfNeeded(activity: Activity): Boolean {
        val alarmManager = activity.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarmManager.canScheduleExactAlarms()) {
            val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
                data = Uri.parse("package:${activity.packageName}")
            }
            activity.startActivity(intent)
            return false
        }
        return true
    }

    /**
     * Prompts the user ONCE to exempt DayGrid from aggressive OEM battery optimization
     * (Xiaomi/MIUI, Samsung Sleeping Apps, Oppo/Vivo/OnePlus background killers).
     */
    @SuppressLint("BatteryLife")
    fun promptIgnoreBatteryOptimizationOnce(activity: Activity): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        val powerManager = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
        if (powerManager.isIgnoringBatteryOptimizations(activity.packageName)) return true

        val prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (prefs.getBoolean(KEY_BATTERY_PROMPTED_ONCE, false)) {
            return false
        }

        prefs.edit().putBoolean(KEY_BATTERY_PROMPTED_ONCE, true).apply()
        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
            data = Uri.parse("package:${activity.packageName}")
        }
        activity.startActivity(intent)
        return false
    }

    /**
     * Runs the full onboarding reliability check sequence.
     */
    fun ensureAllReliabilityPermissions(activity: Activity): AlarmReliabilityStatus {
        if (!requestNotificationPermissionIfNeeded(activity)) {
            return getStatus(activity)
        }
        if (!openExactAlarmSettingsIfNeeded(activity)) {
            return getStatus(activity)
        }
        promptIgnoreBatteryOptimizationOnce(activity)
        return getStatus(activity)
    }
}
