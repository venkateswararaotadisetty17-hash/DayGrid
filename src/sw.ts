/// <reference lib="webworker" />

declare const __DAYGRID_BUILD_VERSION__: string;

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision?: string | null } | string>;
};

declare class TimestampTrigger {
  constructor(timestamp: number);
}

interface ScheduledTaskRecord {
  id: string;
  taskId?: string;
  dateKey: string;
  startTime: string;
  title: string;
  reason?: string;
  completed?: boolean;
  leadMinutes: number;
  stage?: 'pre_alarm' | 'exact_start';
  soundMode: 'LOUD_ALARM' | 'GENTLE_CHIME';
  triggerAt?: number | null;
  notified?: boolean;
}

const CACHE_NAME = `daygrid-offline-${
  typeof __DAYGRID_BUILD_VERSION__ !== 'undefined' ? __DAYGRID_BUILD_VERSION__ : 'v2'
}`;
const DB_NAME = 'daygrid_notifications_db';
const DB_VERSION = 1;
const STORE_TASKS = 'scheduled_tasks';
const STORE_META = 'settings';

// Include VitePWA precache manifest so production builds cache all app shell assets offline
const PRECACHE_URLS: string[] = Array.from(
  new Set([
    '/',
    '/index.html',
    '/manifest.webmanifest',
    ...(self.__WB_MANIFEST || []).map((entry) =>
      typeof entry === 'string' ? entry : entry.url
    ),
  ])
);

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  const isNavigation =
    event.request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname === '/index.html';

  const isHashedAsset = url.pathname.startsWith('/assets/');

  event.respondWith(
    (async (): Promise<Response> => {
      if (isHashedAsset) {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        try {
          const fresh = await fetch(event.request);
          if (fresh.ok) {
            const cache = await caches.open(CACHE_NAME);
            void cache.put(event.request, fresh.clone());
          }
          return fresh;
        } catch {
          return Response.error();
        }
      }

      // Network-first for HTML navigations and manifest/icon files so updates apply immediately
      try {
        const fresh = await fetch(event.request);
        if (fresh.ok) {
          const cache = await caches.open(CACHE_NAME);
          void cache.put(event.request, fresh.clone());
        }
        return fresh;
      } catch {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        if (isNavigation) {
          const fallback = await caches.match('/index.html');
          if (fallback) return fallback;
        }
        return Response.error();
      }
    })()
  );
});

function openDb(): Promise<IDBDatabase> {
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

async function getAllScheduledTasks(): Promise<ScheduledTaskRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_TASKS, 'readonly');
    const req = tx.objectStore(STORE_TASKS).getAll();
    req.onsuccess = () => resolve((req.result as ScheduledTaskRecord[]) || []);
    req.onerror = () => reject(req.error);
  });
}

async function putScheduledTask(task: ScheduledTaskRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_TASKS, 'readwrite');
    tx.objectStore(STORE_TASKS).put(task);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function checkAndFireDueNotifications(): Promise<void> {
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

async function showTaskNotification(
  task: ScheduledTaskRecord,
  useTrigger = false
): Promise<void> {
  const isPreAlarm = task.leadMinutes > 0;
  const title = isPreAlarm
    ? `Pre-Alarm (${task.leadMinutes}m before ${task.startTime}) · ${task.title || 'Scheduled Task'}`
    : `Starts Now (${task.startTime}) · ${task.title || 'Scheduled Task'}`;
  const body = task.reason
    ? `Why: ${task.reason}`
    : isPreAlarm
      ? `Starts in ${task.leadMinutes} minutes — get ready now.`
      : 'Your scheduled task starts right now.';

  const resolvedTaskId = task.taskId || task.id;
  const options: NotificationOptions & {
    renotify?: boolean;
    vibrate?: number[];
    actions?: Array<{ action: string; title: string }>;
    showTrigger?: unknown;
  } = {
    body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: `daygrid-task-${task.id}`,
    renotify: true,
    requireInteraction: task.soundMode === 'LOUD_ALARM',
    vibrate: task.soundMode === 'LOUD_ALARM' ? [420, 220, 420, 220, 420] : [120],
    data: {
      taskId: resolvedTaskId,
      dateKey: task.dateKey,
      soundMode: task.soundMode,
      startTime: task.startTime,
      title: task.title,
      reason: task.reason,
      leadMinutes: task.leadMinutes,
    },
    actions: [
      { action: 'stop_alarm', title: 'Stop Alarm' },
      { action: 'mark_done', title: 'Mark Done' },
    ],
  };

  if (
    useTrigger &&
    task.triggerAt &&
    'showTrigger' in Notification.prototype &&
    typeof TimestampTrigger !== 'undefined'
  ) {
    options.showTrigger = new TimestampTrigger(task.triggerAt);
  }

  await self.registration.showNotification(title, options);
}

async function scheduleAllTriggers(tasks: ScheduledTaskRecord[]): Promise<void> {
  // Cancel any previously scheduled notifications
  const existing = await self.registration
    .getNotifications({ includeTriggered: true } as GetNotificationOptions)
    .catch(() => [] as Notification[]);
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
  const msg = (event.data || {}) as {
    type?: string;
    tasks?: ScheduledTaskRecord[];
    task?: ScheduledTaskRecord;
  };
  if (msg.type === 'SYNC_TASKS') {
    event.waitUntil(scheduleAllTriggers(msg.tasks || []));
  } else if (msg.type === 'CHECK_DUE_NOW') {
    event.waitUntil(checkAndFireDueNotifications());
  } else if (msg.type === 'SHOW_IMMEDIATE' && msg.task) {
    event.waitUntil(showTaskNotification(msg.task, false));
  }
});

self.addEventListener('periodicsync', ((event: ExtendableEvent & { tag?: string }) => {
  if (event.tag === 'daygrid-check-reminders') {
    event.waitUntil(checkAndFireDueNotifications());
  }
}) as EventListener);

self.addEventListener('notificationclick', (event) => {
  const action = event.action;
  const data = (event.notification.data || {}) as {
    taskId?: string;
    dateKey?: string;
  };
  event.notification.close();

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      if (action === 'stop_alarm') {
        windowClients.forEach((client) => client.postMessage({ type: 'STOP_ALARM' }));
        return;
      }

      if (action === 'mark_done' && data.taskId) {
        windowClients.forEach((client) =>
          client.postMessage({
            type: 'MARK_TASK_DONE',
            taskId: data.taskId,
            dateKey: data.dateKey,
          })
        );
        return;
      }

      // Focus existing app tab or open the schedule app window immediately
      for (const client of windowClients) {
        if ('focus' in client) {
          await client.focus();
          client.postMessage({
            type: 'FOCUS_TASK',
            taskId: data.taskId,
            dateKey: data.dateKey,
          });
          return;
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow('/');
      }
    })()
  );
});
