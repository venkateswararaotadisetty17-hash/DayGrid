const CACHE_NAME = 'daygrid-offline-v2';
const DB_NAME = 'daygrid_notifications_db';
const DB_VERSION = 1;
const STORE_TASKS = 'scheduled_tasks';
const STORE_META = 'settings';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(['/', '/index.html', '/manifest.webmanifest']).catch(() => {})
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        if (event.request.mode === 'navigate') {
          const fallback = await caches.match('/index.html');
          if (fallback) return fallback;
        }
        return Response.error();
      })
  );
});

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_TASKS)) {
        db.createObjectStore(STORE_TASKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllScheduledTasks() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_TASKS, 'readonly');
    const req = tx.objectStore(STORE_TASKS).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function putScheduledTask(task) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_TASKS, 'readwrite');
    tx.objectStore(STORE_TASKS).put(task);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function checkAndFireDueNotifications() {
  const tasks = await getAllScheduledTasks();
  const now = Date.now();

  for (const task of tasks) {
    if (task.completed || task.notified || !task.triggerAt) continue;

    // Trigger if we are within 60 seconds after the scheduled trigger time
    if (now >= task.triggerAt && now - task.triggerAt <= 60_000) {
      task.notified = true;
      await putScheduledTask(task);
      await showTaskNotification(task, false);
    }
  }
}

async function showTaskNotification(task, useTrigger = false) {
  const isPreAlarm = task.leadMinutes > 0;
  const title = isPreAlarm
    ? `Pre-Alarm (${task.leadMinutes}m before ${task.startTime}) · ${task.title || 'Scheduled Task'}`
    : `Starts Now (${task.startTime}) · ${task.title || 'Scheduled Task'}`;
  const body = task.reason
    ? `Why: ${task.reason}`
    : isPreAlarm
      ? `Starts in ${task.leadMinutes} minutes — get ready now.`
      : 'Your scheduled task starts right now.';

  const options = {
    body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: `daygrid-task-${task.id}`,
    renotify: true,
    requireInteraction: task.soundMode === 'LOUD_ALARM',
    vibrate: task.soundMode === 'LOUD_ALARM' ? [420, 220, 420, 220, 420] : [120],
    data: {
      taskId: task.taskId || task.id,
      dateKey: task.dateKey,
      soundMode: task.soundMode,
      startTime: task.startTime,
      title: task.title,
      reason: task.reason,
      leadMinutes: task.leadMinutes
    },
    actions: [
      { action: 'stop_alarm', title: 'Stop Alarm' },
      { action: 'mark_done', title: 'Mark Done' }
    ]
  };

  if (useTrigger && 'showTrigger' in Notification.prototype && typeof TimestampTrigger !== 'undefined') {
    options.showTrigger = new TimestampTrigger(task.triggerAt);
  }

  await self.registration.showNotification(title, options);
}

async function scheduleAllTriggers(tasks) {
  // Cancel any previously scheduled notifications
  const existing = await self.registration.getNotifications({ includeTriggered: true }).catch(() => []);
  existing.forEach((n) => {
    if (n.tag && n.tag.startsWith('daygrid-task-')) n.close();
  });

  const now = Date.now();
  const supportsTimestampTrigger =
    'showTrigger' in Notification.prototype && typeof TimestampTrigger !== 'undefined';

  if (!supportsTimestampTrigger) return;

  for (const task of tasks) {
    if (!task.completed && !task.notified && task.triggerAt && task.triggerAt > now) {
      await showTaskNotification(task, true).catch(() => {});
    }
  }
}

self.addEventListener('message', (event) => {
  const msg = event.data || {};
  if (msg.type === 'SYNC_TASKS') {
    event.waitUntil(scheduleAllTriggers(msg.tasks || []));
  } else if (msg.type === 'CHECK_DUE_NOW') {
    event.waitUntil(checkAndFireDueNotifications());
  } else if (msg.type === 'SHOW_IMMEDIATE') {
    event.waitUntil(showTaskNotification(msg.task, false));
  }
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'daygrid-check-reminders') {
    event.waitUntil(checkAndFireDueNotifications());
  }
});

self.addEventListener('notificationclick', (event) => {
  const action = event.action;
  const data = event.notification.data || {};
  event.notification.close();

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true
      });

      if (action === 'stop_alarm') {
        windowClients.forEach((client) => client.postMessage({ type: 'STOP_ALARM' }));
        return;
      }

      if (action === 'mark_done' && data.taskId) {
        windowClients.forEach((client) =>
          client.postMessage({ type: 'MARK_TASK_DONE', taskId: data.taskId, dateKey: data.dateKey })
        );
        return;
      }

      // Focus existing app tab or open the schedule app window immediately
      for (const client of windowClients) {
        if ('focus' in client) {
          await client.focus();
          client.postMessage({ type: 'FOCUS_TASK', taskId: data.taskId, dateKey: data.dateKey });
          return;
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow('/');
      }
    })()
  );
});
