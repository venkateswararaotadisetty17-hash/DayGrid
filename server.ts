import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import * as webpush from 'web-push';
import type { PushSubscription as WebPushSubscription } from 'web-push';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const SCHEDULER_INTERVAL_MS = 10_000;
const MISSED_GRACE_WINDOW_MS = 15 * 60_000; // 15 minutes grace if server slept
const FIRED_RETENTION_MS = 24 * 60 * 60_000; // Keep fired records for 24h to prevent re-sends

interface StoredSubscription {
  deviceId: string;
  subscription: WebPushSubscription;
  createdAt: number;
  updatedAt: number;
}

interface StoredAlarm {
  alarmId: string;
  alertKey: string;
  deviceId: string;
  endpoint: string;
  triggerAtMs: number;
  dateKey: string;
  rowId: string;
  stage: 'pre_alarm' | 'exact_start';
  leadMinutes: number;
  startTime: string;
  reason: string;
  title: string;
  body: string;
  url: string;
  fired: boolean;
  firedAt: number | null;
  updatedAt: number;
}

interface PersistedPushStore {
  subscriptions: StoredSubscription[];
  alarms: StoredAlarm[];
}

const STORE_PATH = process.env.PUSH_STORE_PATH
  ? path.resolve(process.env.PUSH_STORE_PATH)
  : path.resolve(process.cwd(), '.data', 'push-store.json');

const subscriptions = new Map<string, StoredSubscription>(); // keyed by endpoint
const alarms = new Map<string, StoredAlarm>(); // keyed by alertKey

function normalizeVapidSubject(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 'mailto:notifications@daygrid.app';
  if (trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (trimmed.toLowerCase().startsWith('mailto:')) {
    const addr = trimmed.slice('mailto:'.length).replace(/[\s<>]/g, '');
    return addr ? `mailto:${addr}` : 'mailto:notifications@daygrid.app';
  }
  const cleanEmail = trimmed.replace(/[\s<>]/g, '');
  return `mailto:${cleanEmail}`;
}

function setupVapid(): {
  publicKey: string;
  privateKey: string;
  subject: string;
  fromEnv: boolean;
} {
  const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = normalizeVapidSubject(process.env.VAPID_SUBJECT);

  if (envPublic && envPrivate) {
    webpush.setVapidDetails(subject, envPublic, envPrivate);
    console.log(`[VAPID] Configured web-push from environment variables (subject=${subject})`);
    return {
      publicKey: envPublic,
      privateKey: envPrivate,
      subject,
      fromEnv: true,
    };
  }

  const generated = webpush.generateVAPIDKeys();
  webpush.setVapidDetails(subject, generated.publicKey, generated.privateKey);
  console.warn(
    '[VAPID] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not set — using ephemeral dev keys. Set both in Render env vars for persistent push!'
  );
  return {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject,
    fromEnv: false,
  };
}

const vapidConfig = setupVapid();

function deriveDeviceId(endpoint: string, requestedId?: string): string {
  if (requestedId && requestedId.trim()) return requestedId.trim().slice(0, 128);
  return crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 24);
}

function loadStoreFromDisk(): void {
  try {
    if (!fs.existsSync(STORE_PATH)) return;
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw) as Partial<PersistedPushStore>;

    if (Array.isArray(parsed.subscriptions)) {
      for (const item of parsed.subscriptions) {
        if (item?.subscription?.endpoint && item.subscription.keys?.p256dh && item.subscription.keys?.auth) {
          subscriptions.set(item.subscription.endpoint, item);
        }
      }
    }
    if (Array.isArray(parsed.alarms)) {
      for (const alarm of parsed.alarms) {
        if (alarm?.alertKey && typeof alarm.triggerAtMs === 'number') {
          alarms.set(alarm.alertKey, alarm);
        }
      }
    }
    console.log(
      `[PUSH STORE] Loaded ${subscriptions.size} subscription(s) and ${alarms.size} alarm(s) from ${STORE_PATH}`
    );
  } catch (err) {
    console.warn('[PUSH STORE] Could not read persisted store, starting fresh:', err);
  }
}

let persistTimer: NodeJS.Timeout | null = null;
function schedulePersist(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      const dir = path.dirname(STORE_PATH);
      fs.mkdirSync(dir, { recursive: true });
      const payload: PersistedPushStore = {
        subscriptions: Array.from(subscriptions.values()),
        alarms: Array.from(alarms.values()),
      };
      fs.writeFileSync(STORE_PATH, JSON.stringify(payload, null, 2), 'utf-8');
    } catch (err) {
      console.warn('[PUSH STORE] Unable to persist store to disk (continuing in-memory):', err);
    }
  }, 250);
}

function isValidPushSubscription(candidate: unknown): candidate is WebPushSubscription {
  if (!candidate || typeof candidate !== 'object') return false;
  const sub = candidate as Record<string, unknown>;
  if (typeof sub.endpoint !== 'string' || !/^https?:\/\//i.test(sub.endpoint)) {
    return false;
  }
  const keys = sub.keys as Record<string, unknown> | undefined;
  return Boolean(
    keys &&
      typeof keys.p256dh === 'string' &&
      keys.p256dh.length > 0 &&
      typeof keys.auth === 'string' &&
      keys.auth.length > 0
  );
}

function upsertSubscription(
  sub: WebPushSubscription,
  requestedDeviceId?: string
): StoredSubscription {
  const existing = subscriptions.get(sub.endpoint);
  const now = Date.now();
  const record: StoredSubscription = {
    deviceId: existing?.deviceId || deriveDeviceId(sub.endpoint, requestedDeviceId),
    subscription: {
      endpoint: sub.endpoint,
      expirationTime: sub.expirationTime ?? null,
      keys: {
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
      },
    },
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  subscriptions.set(sub.endpoint, record);
  schedulePersist();
  return record;
}

async function sendHighPriorityPush(
  targetSub: StoredSubscription,
  payload: {
    title: string;
    body: string;
    url?: string;
    alarmId?: string;
    dateKey?: string;
    rowId?: string;
    startTime?: string;
    reason?: string;
    leadMinutes?: number;
    alarmType?: string;
  }
): Promise<boolean> {
  const notificationBody = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url || '/?ring=1',
    alarmId: payload.alarmId || 'daygrid-alarm',
    dateKey: payload.dateKey || '',
    rowId: payload.rowId || '',
    startTime: payload.startTime || '',
    reason: payload.reason || '',
    leadMinutes: typeof payload.leadMinutes === 'number' ? payload.leadMinutes : 0,
    alarmType: payload.alarmType || 'start',
  });

  try {
    const result = await webpush.sendNotification(targetSub.subscription, notificationBody, {
      TTL: 60,
      urgency: 'high',
    });
    console.log(
      `[PUSH SENT] status=${result.statusCode} device=${targetSub.deviceId} alarmId=${payload.alarmId || 'test'} title="${payload.title}"`
    );
    return true;
  } catch (err: unknown) {
    const pushErr = err as { statusCode?: number; body?: string; message?: string };
    const statusCode = pushErr?.statusCode;
    console.error(
      `[PUSH ERROR] status=${statusCode ?? 'unknown'} device=${targetSub.deviceId} alarmId=${payload.alarmId || 'test'} msg="${pushErr?.message || err}"`
    );

    if (statusCode === 410 || statusCode === 404) {
      subscriptions.delete(targetSub.subscription.endpoint);
      schedulePersist();
      console.log(
        `[PUSH CLEANUP] Removed expired (${statusCode}) subscription device=${targetSub.deviceId} remaining=${subscriptions.size}`
      );
    }
    return false;
  }
}

let isProcessingAlarms = false;

async function processDueAlarms(): Promise<{ checked: number; sent: number }> {
  if (isProcessingAlarms) {
    return { checked: 0, sent: 0 };
  }
  isProcessingAlarms = true;

  let checked = 0;
  let sent = 0;

  try {
    const now = Date.now();
    let dirty = false;

    for (const [key, alarm] of alarms.entries()) {
      checked++;

      if (alarm.fired) {
        if (alarm.firedAt && now - alarm.firedAt > FIRED_RETENTION_MS) {
          alarms.delete(key);
          dirty = true;
        }
        continue;
      }

      if (now < alarm.triggerAtMs) {
        continue;
      }

      // Expired beyond grace window without ever firing
      if (now - alarm.triggerAtMs > MISSED_GRACE_WINDOW_MS) {
        alarm.fired = true;
        alarm.firedAt = now;
        dirty = true;
        console.log(`[ALARMS EXPIRED] Skipped stale alarm key=${key}`);
        continue;
      }

      // Mark fired before sending to guarantee single-fire even across async waits
      alarm.fired = true;
      alarm.firedAt = now;
      dirty = true;

      const activeSubs = Array.from(subscriptions.values());
      if (activeSubs.length === 0) {
        console.warn(`[PUSH ERROR] Alarm due (${key}) but 0 active push subscriptions.`);
        continue;
      }

      const results = await Promise.all(
        activeSubs.map((sub) =>
          sendHighPriorityPush(sub, {
            title: alarm.title,
            body: alarm.body,
            url: alarm.url || '/?ring=1',
            alarmId: alarm.alarmId || alarm.alertKey,
            dateKey: alarm.dateKey,
            rowId: alarm.rowId,
            startTime: alarm.startTime,
            reason: alarm.reason,
            leadMinutes: alarm.leadMinutes,
            alarmType: alarm.stage,
          })
        )
      );

      sent += results.filter(Boolean).length;
    }

    if (dirty) {
      schedulePersist();
    }
  } finally {
    isProcessingAlarms = false;
  }

  return { checked, sent };
}

async function startServer(): Promise<void> {
  loadStoreFromDisk();

  const app = express();
  const httpServer = http.createServer(app);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  // Allow cross-origin frontend requests (e.g., GitHub Pages -> Render backend via VITE_API_URL)
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Device-Id'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      status: 'ok',
      mode: 'web-push',
      vapidConfigured: vapidConfig.fromEnv,
      subscriptionsCount: subscriptions.size,
      alarmsCount: alarms.size,
      timestamp: Date.now(),
    });
  });

  // Expose VAPID public key
  const handleGetVapidKey = (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ publicKey: vapidConfig.publicKey });
  };
  app.get('/api/vapid-public-key', handleGetVapidKey);
  app.get('/api/push/vapid-public-key', handleGetVapidKey);

  // Save/update a Web Push subscription (accepts exact PushSubscription JSON OR { subscription })
  const handleSubscribe = (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      subscription?: unknown;
      deviceId?: string;
      endpoint?: string;
      keys?: { p256dh?: string; auth?: string };
    };
    const candidate = body.subscription ?? req.body;

    if (!isValidPushSubscription(candidate)) {
      res.status(400).json({ error: 'Invalid PushSubscription object (missing endpoint or keys).' });
      return;
    }

    const headerDeviceId =
      typeof req.headers['x-device-id'] === 'string' ? req.headers['x-device-id'] : undefined;
    const saved = upsertSubscription(candidate, body.deviceId || headerDeviceId);

    console.log(
      `[PUSH SUBSCRIBE] device=${saved.deviceId} totalSubscriptions=${subscriptions.size}`
    );

    res.json({
      ok: true,
      deviceId: saved.deviceId,
      subscriptionId: saved.deviceId,
      vapidPublicKey: vapidConfig.publicKey,
    });
  };
  app.post('/api/subscribe', handleSubscribe);
  app.post('/api/push/subscribe', handleSubscribe);

  // Remove a Web Push subscription
  const handleUnsubscribe = (req: Request, res: Response) => {
    const body = (req.body || {}) as { endpoint?: string; deviceId?: string };
    let removed = 0;

    if (body.endpoint && subscriptions.delete(body.endpoint)) {
      removed++;
    }
    if (body.deviceId) {
      for (const [ep, rec] of subscriptions.entries()) {
        if (rec.deviceId === body.deviceId) {
          subscriptions.delete(ep);
          removed++;
        }
      }
    }

    if (removed > 0) {
      schedulePersist();
      console.log(`[PUSH UNSUBSCRIBE] removed=${removed} remaining=${subscriptions.size}`);
    }
    res.json({ ok: true, removed });
  };
  app.post('/api/unsubscribe', handleUnsubscribe);
  app.delete('/api/unsubscribe', handleUnsubscribe);
  app.delete('/api/push/unsubscribe', handleUnsubscribe);

  // Send an immediate test Web Push notification
  const handleTestPush = async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      subscription?: unknown;
      endpoint?: string;
      deviceId?: string;
      title?: string;
      body?: string;
      url?: string;
      alarmId?: string;
    };

    if (body.subscription && isValidPushSubscription(body.subscription)) {
      upsertSubscription(body.subscription, body.deviceId);
    }

    let targets = Array.from(subscriptions.values());
    if (body.endpoint && subscriptions.has(body.endpoint)) {
      targets = [subscriptions.get(body.endpoint)!];
    } else if (body.deviceId) {
      const matched = targets.filter((t) => t.deviceId === body.deviceId);
      if (matched.length > 0) targets = matched;
    }

    if (targets.length === 0) {
      res.status(400).json({
        error: 'No active push subscriptions found. Enable notifications on your device first.',
      });
      return;
    }

    const pushPayload = {
      title: body.title || 'DayGrid Lock-Screen Alarm Test',
      body: body.body || 'Tap this notification to open DayGrid and ring the alarm siren!',
      url: body.url || '/?ring=1',
      alarmId: body.alarmId || 'test-push',
    };

    const results = await Promise.all(
      targets.map((sub) => sendHighPriorityPush(sub, pushPayload))
    );
    const sent = results.filter(Boolean).length;

    if (sent === 0) {
      res.status(502).json({
        error: 'Failed to deliver push notification. Check Render logs for [PUSH ERROR].',
      });
      return;
    }

    res.json({ ok: true, sent, totalTargets: targets.length });
  };
  app.post('/api/test-push', handleTestPush);
  app.post('/api/push/test', handleTestPush);

  // List scheduled alarms
  app.get('/api/alarms', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      alarms: Array.from(alarms.values()),
    });
  });

  // Sync upcoming alarms from client or schedule a single alarm
  const handleSyncAlarms = (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      deviceId?: string;
      endpoint?: string;
      alarms?: Array<Partial<StoredAlarm>>;
      triggerAtMs?: number;
      title?: string;
      body?: string;
      alarmId?: string;
      alertKey?: string;
      dateKey?: string;
      rowId?: string;
      stage?: 'pre_alarm' | 'exact_start';
      leadMinutes?: number;
      startTime?: string;
      reason?: string;
      url?: string;
    };

    const now = Date.now();
    const deviceId = (body.deviceId || 'default').slice(0, 128);
    const endpoint = body.endpoint || '';

    const normalizeIncoming = (raw: Partial<StoredAlarm>): StoredAlarm | null => {
      if (typeof raw.triggerAtMs !== 'number' || Number.isNaN(raw.triggerAtMs)) {
        return null;
      }
      const key =
        (raw.alertKey || raw.alarmId || `${deviceId}:${raw.rowId || ''}:${raw.triggerAtMs}`).trim();
      const existing = alarms.get(key);

      // Preserve fired state only if triggerAtMs has not changed
      const alreadyFired = Boolean(
        existing && existing.fired && existing.triggerAtMs === raw.triggerAtMs
      );

      return {
        alarmId: raw.alarmId || key,
        alertKey: key,
        deviceId: raw.deviceId || deviceId,
        endpoint: raw.endpoint || endpoint,
        triggerAtMs: raw.triggerAtMs,
        dateKey: raw.dateKey || '',
        rowId: raw.rowId || '',
        stage: raw.stage === 'pre_alarm' ? 'pre_alarm' : 'exact_start',
        leadMinutes: typeof raw.leadMinutes === 'number' ? raw.leadMinutes : 0,
        startTime: raw.startTime || '',
        reason: raw.reason || '',
        title: raw.title || 'DayGrid Scheduled Alarm',
        body: raw.body || 'Time for your scheduled task!',
        url: raw.url || '/?ring=1',
        fired: alreadyFired,
        firedAt: alreadyFired ? existing!.firedAt : null,
        updatedAt: now,
      };
    };

    if (Array.isArray(body.alarms)) {
      // Remove pending alarms for this deviceId that are no longer in the synced list
      const incomingKeys = new Set<string>();
      let synced = 0;

      for (const rawAlarm of body.alarms) {
        const normalized = normalizeIncoming(rawAlarm);
        if (!normalized) continue;
        incomingKeys.add(normalized.alertKey);
        alarms.set(normalized.alertKey, normalized);
        synced++;
      }

      for (const [key, existing] of alarms.entries()) {
        if (existing.deviceId === deviceId && !existing.fired && !incomingKeys.has(key)) {
          alarms.delete(key);
        }
      }

      schedulePersist();
      console.log(
        `[ALARMS SYNC] device=${deviceId} synced=${synced} totalStored=${alarms.size}`
      );
      res.json({ ok: true, synced, total: alarms.size });
      return;
    }

    // Single alarm creation fallback
    const single = normalizeIncoming(body);
    if (!single) {
      res.status(400).json({ error: 'Provide either { alarms: [...] } or a single alarm with triggerAtMs.' });
      return;
    }
    alarms.set(single.alertKey, single);
    schedulePersist();
    console.log(`[ALARMS SYNC] Upserted single alarm key=${single.alertKey}`);
    res.json({ ok: true, synced: 1, alarm: single });
  };
  app.post('/api/alarms', handleSyncAlarms);
  app.post('/api/push/sync', handleSyncAlarms);

  app.delete('/api/alarms/:id', (req: Request, res: Response) => {
    const id = req.params.id;
    let deleted = false;
    if (alarms.delete(id)) {
      deleted = true;
    } else {
      for (const [key, alarm] of alarms.entries()) {
        if (alarm.alarmId === id) {
          alarms.delete(key);
          deleted = true;
        }
      }
    }
    if (deleted) schedulePersist();
    res.json({ ok: true, deleted });
  });

  // Cron trigger endpoint (can also be hit by external cron / uptime monitors)
  const handleCron = async (_req: Request, res: Response) => {
    const result = await processDueAlarms();
    res.json({ ok: true, ...result, timestamp: Date.now() });
  };
  app.get('/api/alarms/cron', handleCron);
  app.post('/api/alarms/cron', handleCron);

  // Ensure manifest Content-Type and no-cache headers for sw.js & HTML shell
  app.use((req: Request, res: Response, next) => {
    if (req.path.endsWith('.webmanifest') || req.path.endsWith('/manifest.json')) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
    } else if (req.path === '/sw.js' || req.path === '/index.html' || req.path === '/') {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  });

  if (IS_PROD) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/');
          if (normalized.endsWith('.webmanifest') || normalized.endsWith('/manifest.json')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          } else if (normalized.endsWith('/sw.js') || normalized.endsWith('/index.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          } else if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Background alarm scheduler: check due alarms every 10 seconds
  setTimeout(() => void processDueAlarms(), 3_000);
  setInterval(() => void processDueAlarms(), SCHEDULER_INTERVAL_MS);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[DayGrid] Server running on http://0.0.0.0:${PORT} (Web Push scheduler every ${SCHEDULER_INTERVAL_MS / 1000}s)`
    );
  });
}

void startServer();
