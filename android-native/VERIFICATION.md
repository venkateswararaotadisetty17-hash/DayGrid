# DayGrid OS-Level Notification Engine — Verification Runbook

This runbook proves that DayGrid notifications fire across all 4 device states:
1. Foreground (app/browser open)
2. Closed / swiped from recent apps
3. Locked screen / Android Doze deep sleep
4. Powered off -> powered back on (post-boot restoration + missed-while-off summary + queued push delivery)

---

## 1. Native Android Verification (`adb` Commands)

Replace `com.daygrid.alarms` below with your applicationId if you embed these Kotlin classes into a custom package.

### A. Verify Exact Alarms Are Registered in OS `AlarmManager`
Schedule a task 2–3 minutes ahead (e.g. `07:02` with `1m` timer -> triggers at `07:01`), then run:

```bash
adb shell dumpsys alarm | grep -A 5 -i "com.daygrid.alarms"
```

Confirm you see an `RTC_WAKEUP` entry with `TaskAlarmReceiver` and `ACTION_TASK_ALARM` at the exact trigger timestamp.

### B. Swiped-From-Recents / Completely Closed Test
1. Swipe DayGrid out of Recent Apps (or kill the UI process without force-stopping alarms):
   ```bash
   adb shell am kill com.daygrid.alarms
   ```
2. Wait for the trigger timestamp (`startTime - leadMinutes`).
3. Confirm `TaskAlarmReceiver` wakes, acquires `DayGrid::TaskAlarmWakeLock`, and posts the `IMPORTANCE_HIGH` alarm notification on the lock screen.

### C. Android Doze Mode / Locked Screen Test
Force the device into deep Doze idle state before the alarm time:

```bash
adb shell dumpsys battery unplug
adb shell dumpsys deviceidle force-idle
adb shell dumpsys deviceidle get deep
```

Wait for the alarm time and confirm `setExactAndAllowWhileIdle` wakes the CPU and posts the notification on the lock screen (`VISIBILITY_PUBLIC`). Restore normal battery state afterward:

```bash
adb shell dumpsys deviceidle unforce
adb shell dumpsys battery reset
```

### D. Device Switch-Off -> Switch-On Recovery (`BOOT_COMPLETED` & Missed Summary)
1. Schedule two uncompleted tasks:
   - **Task A**: 1 minute from now (will pass while device is rebooting / powered off).
   - **Task B**: 10 minutes from now (future task to be restored on boot).
2. Power off or reboot the device:
   ```bash
   adb reboot
   ```
   *(Or simulate the boot broadcast directly without waiting for a full reboot:)*
   ```bash
   adb shell am broadcast -a android.intent.action.BOOT_COMPLETED -p com.daygrid.alarms
   ```
3. After unlocking:
   - Confirm **"Missed While Phone Was Off"** summary notification appears immediately for **Task A** (within the 2-hour grace window).
   - Re-run `adb shell dumpsys alarm | grep -A 5 -i "com.daygrid.alarms"` and confirm **Task B** was automatically re-registered with `AlarmManager`.

### E. High-Priority FCM Queued Delivery (Powered-Off / Offline Device)
1. Export `FIREBASE_SERVICE_ACCOUNT_JSON` on your backend server.
2. Turn on Airplane Mode or power off the test phone.
3. Call `sendHighPriorityTaskFcm(...)` (`android.priority = "high"`, `ttl = 86400s`).
4. Power the phone back on / disable Airplane Mode and confirm `DayGridMessagingService.onMessageReceived` delivers the queued alert immediately on reconnect.

---

## 2. Live Web / PWA Verification (Chrome & DevTools)

### A. Live Background Web Push Test (In-App)
1. Open DayGrid in Chrome -> click the green Bell + Timer button (`1m` / `5m` / `10m`) -> **Alarm & Ringtone Settings**.
2. Turn ON **Background Push Alerts** (grant notification permission when prompted).
3. Click **Test Push** and verify the system notification arrives via `src/sw.ts`.
4. Close the DayGrid tab completely and wait for a scheduled task alarm (e.g., set a task 2 minutes ahead with `1m` timer): the Express push worker (`server.ts`) sends a `VAPID` Web Push (`TTL: 86400`, `urgency: high`) that wakes the Service Worker and displays the notification even with all tabs closed.
5. Tap the notification -> confirm DayGrid opens directly to `/?date=YYYY-MM-DD&taskId=...` and highlights the triggered task row.

### B. Chrome DevTools Service Worker Push Simulation
1. Open **Chrome DevTools** (`F12`) -> **Application** -> **Service Workers**.
2. Locate the active DayGrid Service Worker (`/sw.js` or `/dev-sw.js?dev-sw`).
3. In the **Push** input box, paste:
   ```json
   {"type":"TEST_PUSH","title":"Upcoming in 1 min: Morning Workout","body":"Starts at 7:00 AM (Health)","dateKey":"2026-12-10","rowId":"demo-1"}
   ```
4. Click **Push** -> confirm the OS notification fires immediately with **Open Task** and **Mark Done** actions.
