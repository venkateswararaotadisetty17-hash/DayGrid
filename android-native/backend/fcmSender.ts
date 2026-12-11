import admin from 'firebase-admin';

export interface FcmTaskReminderPayload {
  fcmToken: string;
  alertKey: string;
  dateKey: string;
  taskId: string;
  alarmType: 'start' | 'end';
  title: string;
  body: string;
  ttlSeconds?: number; // Defaults to 86400s (24 hours) for powered-off/offline delivery
}

let initialized = false;

function ensureFirebaseAdminInitialized(): void {
  if (initialized || admin.apps.length > 0) {
    initialized = true;
    return;
  }

  const serviceAccountRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (serviceAccountRaw && !serviceAccountRaw.startsWith('MY_')) {
    const parsed = JSON.parse(serviceAccountRaw) as admin.ServiceAccount;
    admin.initializeApp({
      credential: admin.credential.cert(parsed),
    });
  } else {
    // Falls back to GOOGLE_APPLICATION_CREDENTIALS / Cloud Run Application Default Credentials
    admin.initializeApp({
      credential: admin.credential.applicationDefault(),
    });
  }

  initialized = true;
}

/**
 * Sends a High-Priority FCM HTTP v1 data message configured for Doze bypass
 * and 24-hour server-side queuing while the target phone is powered off or offline.
 */
export async function sendHighPriorityTaskFcm(
  payload: FcmTaskReminderPayload
): Promise<string> {
  ensureFirebaseAdminInitialized();

  const ttlSeconds = Math.max(60, Math.min(payload.ttlSeconds ?? 86400, 2419200));

  const message: admin.messaging.Message = {
    token: payload.fcmToken,
    data: {
      alertKey: payload.alertKey,
      dateKey: payload.dateKey,
      taskId: payload.taskId,
      alarmType: payload.alarmType,
      title: payload.title,
      body: payload.body,
    },
    android: {
      priority: 'high',
      ttl: ttlSeconds * 1000, // FCM Admin SDK expects milliseconds (86400s = 86_400_000 ms)
      directBootOk: false,
      notification: {
        channelId: 'daygrid_task_alarms_high',
        title: payload.title,
        body: payload.body,
        sound: 'default',
        visibility: 'public',
        priority: 'max',
      },
    },
  };

  return admin.messaging().send(message);
}
