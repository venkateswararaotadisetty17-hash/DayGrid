import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import * as webpush from 'web-push';
import type { PushSubscription } from 'web-push';
import type { ViteDevServer } from 'vite';

interface ScheduledPushAlarm {
  alertKey: string;
  triggerAtMs: number;
  dateKey: string;
  rowId: string;
  alarmType: 'start' | 'end';
  task: string;
  timeLabel: string;
  title: string;
  body: string;
}

interface DevicePushRecord {
  deviceId: string;
  tokenHash: Buffer;
  subscription: PushSubscription;
  alarms: ScheduledPushAlarm[];
  sentAlertKeys: Map<string, number>;
  updatedAt: number;
}

const DEFAULT_PORT = (() => {
  const parsed = Number(process.env.PORT);
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : 3000;
})();
const IS_PROD = process.env.NODE_ENV === 'production';
const MAX_DEVICES = 2000;
const MAX_ALARMS_PER_DEVICE = 100;
const DISPATCH_GRACE_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_LOOKAHEAD_MS = 72 * 60 * 60 * 1000; // 72 hours
const SENT_KEY_RETENTION_MS = 48 * 60 * 60 * 1000; // 48 hours

const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
]);

const ALLOWED_PUSH_SUFFIXES = [
  '.push.apple.com',
  '.push.services.mozilla.com',
  '.webpush.services.mozilla.com',
  '.notify.windows.com',
];

function isValidPushEndpoint(rawEndpoint: unknown): rawEndpoint is string {
  if (typeof rawEndpoint !== 'string' || rawEndpoint.length < 16 || rawEndpoint.length > 2048) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawEndpoint);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) {
    return false;
  }
  if (ALLOWED_PUSH_EXACT_HOSTS.has(host)) return true;
  return ALLOWED_PUSH_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

function isValidSubscriptionPayload(input: unknown): input is PushSubscription {
  if (!input || typeof input !== 'object') return false;
  const sub = input as Record<string, unknown>;
  if (!isValidPushEndpoint(sub.endpoint)) return false;

  const keys = sub.keys as Record<string, unknown> | undefined;
  if (!keys || typeof keys !== 'object') return false;
  if (typeof keys.p256dh !== 'string' || keys.p256dh.length < 20 || keys.p256dh.length > 512) {
    return false;
  }
  if (typeof keys.auth !== 'string' || keys.auth.length < 10 || keys.auth.length > 256) {
    return false;
  }
  return true;
}

function hashToken(token: string): Buffer {
  return crypto.createHash('sha256').update(token, 'utf8').digest();
}

function verifyBearerToken(req: Request, expectedHash: Buffer): boolean {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const candidate = header.slice(7).trim();
  if (candidate.length < 32 || candidate.length > 256) return false;
  const candidateHash = hashToken(candidate);
  if (candidateHash.length !== expectedHash.length) return false;
  return crypto.timingSafeEqual(candidateHash, expectedHash);
}

function clampString(value: unknown, maxLen: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, maxLen);
}

function configureVapid(): { publicKey: string; ephemeral: boolean } {
  const envPublic = process.env.VAPID_PUBLIC_KEY?.trim() || '';
  const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim() || '';
  const envSubject = process.env.VAPID_SUBJECT?.trim() || 'mailto:notifications@daygrid.app';

  const hasValidEnvKeys =
    envPublic.length > 30 &&
    envPrivate.length > 20 &&
    !envPublic.startsWith('MY_') &&
    !envPrivate.startsWith('MY_');

  if (hasValidEnvKeys) {
    webpush.setVapidDetails(envSubject, envPublic, envPrivate);
    return { publicKey: envPublic, ephemeral: false };
  }

  const generated = webpush.generateVAPIDKeys();
  webpush.setVapidDetails(envSubject, generated.publicKey, generated.privateKey);
  return { publicKey: generated.publicKey, ephemeral: true };
}

const vapid = configureVapid();
const devices = new Map<string, DevicePushRecord>();

function pruneDevicePoolIfNeeded(): void {
  if (devices.size < MAX_DEVICES) return;
  let oldestKey: string | null = null;
  let oldestTs = Infinity;
  for (const [key, rec] of devices.entries()) {
    if (rec.updatedAt < oldestTs) {
      oldestTs = rec.updatedAt;
      oldestKey = key;
    }
  }
  if (oldestKey) {
    devices.delete(oldestKey);
  }
}

async function sendWebPush(
  deviceId: string,
  record: DevicePushRecord,
  payload: Record<string, unknown>
): Promise<boolean> {
  try {
    await webpush.sendNotification(record.subscription, JSON.stringify(payload), {
      TTL: 86400, // 24 hours: queued by push service if device is offline or powered off
      urgency: 'high',
    });
    return true;
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode?: unknown }).statusCode)
        : 0;
    if (statusCode === 404 || statusCode === 410) {
      devices.delete(deviceId);
    }
    return false;
  }
}

async function runPushDispatchCycle(): Promise<void> {
  const now = Date.now();
  const tasks: Array<Promise<void>> = [];

  for (const [deviceId, record] of devices.entries()) {
    // Prune old sent keys to keep memory bounded
    for (const [alertKey, sentAt] of record.sentAlertKeys.entries()) {
      if (now - sentAt > SENT_KEY_RETENTION_MS) {
        record.sentAlertKeys.delete(alertKey);
      }
    }

    for (const alarm of record.alarms) {
      if (record.sentAlertKeys.has(alarm.alertKey)) continue;
      if (now < alarm.triggerAtMs) continue;
      if (now > alarm.triggerAtMs + DISPATCH_GRACE_WINDOW_MS) continue;

      record.sentAlertKeys.set(alarm.alertKey, now);
      const pushPayload = {
        type: 'TASK_ALARM',
        alertKey: alarm.alertKey,
        dateKey: alarm.dateKey,
        rowId: alarm.rowId,
        alarmType: alarm.alarmType,
        task: alarm.task,
        timeLabel: alarm.timeLabel,
        title: alarm.title,
        body: alarm.body,
        url: `/?date=${encodeURIComponent(alarm.dateKey)}&taskId=${encodeURIComponent(alarm.rowId)}`,
        sentAt: now,
      };

      tasks.push(
        sendWebPush(deviceId, record, pushPayload).then(() => undefined)
      );
    }
  }

  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }
}

function getLanIpv4Addresses(): string[] {
  const interfaces = os.networkInterfaces();
  const addresses: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (
        entry.family === 'IPv4' &&
        !entry.internal &&
        entry.address &&
        !entry.address.startsWith('169.254.') &&
        !addresses.includes(entry.address)
      ) {
        addresses.push(entry.address);
      }
    }
  }
  return addresses;
}

function listenWithFallback(
  httpServer: http.Server,
  startPort: number,
  host: string,
  maxAttempts = 25
): Promise<number> {
  return new Promise((resolve, reject) => {
    let currentPort = startPort;
    let attempts = 0;

    const onListening = (): void => {
      httpServer.off('error', onError);
      httpServer.on('error', (err) => {
        console.error('[DayGrid] HTTP server error:', err);
      });
      const address = httpServer.address();
      const actualPort =
        typeof address === 'object' && address !== null ? address.port : currentPort;
      resolve(actualPort);
    };

    const onError = (err: NodeJS.ErrnoException): void => {
      if (err.code === 'EADDRINUSE' && attempts < maxAttempts && currentPort < 65535) {
        const busyPort = currentPort;
        currentPort += 1;
        attempts += 1;
        console.warn(
          `[DayGrid] Port ${busyPort} is already in use; retrying on port ${currentPort}...`
        );
        httpServer.listen(currentPort, host);
        return;
      }
      httpServer.off('listening', onListening);
      reject(err);
    };

    httpServer.once('listening', onListening);
    httpServer.on('error', onError);
    httpServer.listen(currentPort, host);
  });
}

async function startServer(): Promise<void> {
  const app = express();
  const httpServer = http.createServer(app);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, pushReady: true });
  });

  app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
    res.json({
      publicKey: vapid.publicKey,
      ephemeral: vapid.ephemeral,
    });
  });

  app.post('/api/push/subscribe', (req: Request, res: Response) => {
    const body = req.body as { subscription?: unknown } | undefined;
    if (!body || !isValidSubscriptionPayload(body.subscription)) {
      res.status(400).json({ error: 'Invalid or unsupported push subscription endpoint.' });
      return;
    }

    const validatedSubscription: PushSubscription = body.subscription;

    // Re-use existing record if same endpoint is already registered and caller proves ownership
    const existingEntry = Array.from(devices.values()).find(
      (rec) => rec.subscription.endpoint === validatedSubscription.endpoint
    );
    if (existingEntry && verifyBearerToken(req, existingEntry.tokenHash)) {
      existingEntry.subscription = validatedSubscription;
      existingEntry.updatedAt = Date.now();
      res.json({
        deviceId: existingEntry.deviceId,
        vapidPublicKey: vapid.publicKey,
        reused: true,
      });
      return;
    }

    pruneDevicePoolIfNeeded();
    const deviceId = crypto.randomBytes(16).toString('hex');
    const authToken = crypto.randomBytes(32).toString('hex');

    devices.set(deviceId, {
      deviceId,
      tokenHash: hashToken(authToken),
      subscription: validatedSubscription,
      alarms: [],
      sentAlertKeys: new Map(),
      updatedAt: Date.now(),
    });

    res.status(201).json({
      deviceId,
      authToken,
      vapidPublicKey: vapid.publicKey,
    });
  });

  app.post('/api/push/sync', (req: Request, res: Response) => {
    const body = req.body as { deviceId?: unknown; alarms?: unknown } | undefined;
    const deviceId = clampString(body?.deviceId, 64);
    const record = devices.get(deviceId);

    if (!record || !verifyBearerToken(req, record.tokenHash)) {
      res.status(401).json({ error: 'Push subscription not authorized or expired.' });
      return;
    }

    if (!Array.isArray(body?.alarms)) {
      res.status(400).json({ error: 'Expected alarms array.' });
      return;
    }

    const now = Date.now();
    const sanitized: ScheduledPushAlarm[] = [];

    for (const raw of body.alarms.slice(0, MAX_ALARMS_PER_DEVICE)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const alertKey = clampString(item.alertKey, 160);
      const dateKey = clampString(item.dateKey, 16);
      const rowId = clampString(item.rowId, 80);
      const triggerAtMs = Number(item.triggerAtMs);
      const alarmType = item.alarmType === 'end' ? 'end' : 'start';

      if (
        !alertKey ||
        !rowId ||
        !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) ||
        !Number.isFinite(triggerAtMs) ||
        triggerAtMs < now - DISPATCH_GRACE_WINDOW_MS ||
        triggerAtMs > now + MAX_LOOKAHEAD_MS
      ) {
        continue;
      }

      sanitized.push({
        alertKey,
        triggerAtMs,
        dateKey,
        rowId,
        alarmType,
        task: clampString(item.task, 140, 'Scheduled Task'),
        timeLabel: clampString(item.timeLabel, 32),
        title: clampString(item.title, 160, 'DayGrid Task Reminder'),
        body: clampString(item.body, 400),
      });
    }

    record.alarms = sanitized;
    record.updatedAt = now;

    res.json({ synced: sanitized.length });
  });

  app.post('/api/push/test', async (req: Request, res: Response) => {
    const body = req.body as
      | { deviceId?: unknown; leadMinutes?: unknown; dateKey?: unknown; rowId?: unknown }
      | undefined;
    const deviceId = clampString(body?.deviceId, 64);
    const record = devices.get(deviceId);

    if (!record || !verifyBearerToken(req, record.tokenHash)) {
      res.status(401).json({ error: 'Push subscription not authorized or expired.' });
      return;
    }

    const lead = Number(body?.leadMinutes);
    const leadLabel = Number.isFinite(lead) && lead > 0 ? `${lead}m` : '1m';
    const dateKey = clampString(body?.dateKey, 16);
    const rowId = clampString(body?.rowId, 80);
    const targetUrl =
      /^\d{4}-\d{2}-\d{2}$/.test(dateKey) && rowId
        ? `/?date=${encodeURIComponent(dateKey)}&taskId=${encodeURIComponent(rowId)}`
        : '/';

    const delivered = await sendWebPush(deviceId, record, {
      type: 'TEST_PUSH',
      alertKey: `test-push:${Date.now()}`,
      dateKey: /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : undefined,
      rowId: rowId || undefined,
      title: `DayGrid Background Push Active (${leadLabel})`,
      body: 'Delivered through the Service Worker push channel. Tap to open DayGrid.',
      url: targetUrl,
      sentAt: Date.now(),
    });

    if (!delivered) {
      res.status(502).json({
        error: 'Push service rejected delivery. Re-enable Background Push to refresh keys.',
      });
      return;
    }

    res.json({ delivered: true });
  });

  app.post('/api/push/celebrate', async (req: Request, res: Response) => {
    const body = req.body as
      | { deviceId?: unknown; dateKey?: unknown; totalTasks?: unknown; streakDays?: unknown }
      | undefined;
    const deviceId = clampString(body?.deviceId, 64);
    const record = devices.get(deviceId);

    if (!record || !verifyBearerToken(req, record.tokenHash)) {
      res.status(401).json({ error: 'Push subscription not authorized or expired.' });
      return;
    }

    const dateKey = clampString(body?.dateKey, 16);
    const totalTasks = Math.max(1, Math.min(500, Number(body?.totalTasks) || 1));
    const streakDays = Math.max(0, Math.min(9999, Number(body?.streakDays) || 0));
    const taskWord = totalTasks === 1 ? 'task' : 'tasks';
    const streakSuffix = streakDays > 0 ? ` · ${streakDays}-day streak active` : '';

    const delivered = await sendWebPush(deviceId, record, {
      type: 'COMPLETION_CELEBRATION',
      alertKey: `celebration:${/^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : Date.now()}`,
      dateKey: /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : undefined,
      title: 'Congratulations! 🎉',
      body: `You reached 100% daily completion! All ${totalTasks} ${taskWord} finished${streakSuffix}.`,
      url: '/',
      sentAt: Date.now(),
    });

    if (!delivered) {
      res.status(502).json({ error: 'Could not deliver celebration push notification.' });
      return;
    }

    res.json({ delivered: true });
  });

  app.delete('/api/push/unsubscribe', (req: Request, res: Response) => {
    const body = req.body as { deviceId?: unknown } | undefined;
    const deviceId = clampString(body?.deviceId, 64);
    const record = devices.get(deviceId);

    if (!record || !verifyBearerToken(req, record.tokenHash)) {
      res.status(401).json({ error: 'Push subscription not authorized or expired.' });
      return;
    }

    devices.delete(deviceId);
    res.json({ unsubscribed: true });
  });

  // Start background 10-second Web Push dispatch loop
  const timer = setInterval(() => {
    void runPushDispatchCycle();
  }, 10_000);
  timer.unref();

  let viteServer: ViteDevServer | null = null;

  if (IS_PROD) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    viteServer = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: !hmrDisabled,
        ws: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(viteServer.middlewares);
  }

  let isShuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[DayGrid] Received ${signal}, shutting down cleanly...`);

    clearInterval(timer);

    const forceExitTimer = setTimeout(() => {
      process.exit(0);
    }, 3000);
    forceExitTimer.unref();

    const closeHttpServer = (): Promise<void> =>
      new Promise((resolve) => {
        if (!httpServer.listening) {
          resolve();
          return;
        }
        httpServer.close(() => resolve());
        if (typeof httpServer.closeIdleConnections === 'function') {
          httpServer.closeIdleConnections();
        }
      });

    void (async () => {
      try {
        if (viteServer) {
          await viteServer.close();
        }
      } catch (err) {
        console.error('[DayGrid] Error closing Vite dev server:', err);
      }
      try {
        await closeHttpServer();
      } catch (err) {
        console.error('[DayGrid] Error closing HTTP server:', err);
      }
      clearTimeout(forceExitTimer);
      process.exit(0);
    })();
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  const actualPort = await listenWithFallback(httpServer, DEFAULT_PORT, '0.0.0.0');
  const vapidLabel = vapid.ephemeral ? 'ephemeral VAPID' : 'env VAPID';
  console.log(
    `[DayGrid] Server running on http://localhost:${actualPort} (Web Push ${vapidLabel})`
  );
  for (const lanIp of getLanIpv4Addresses()) {
    console.log(`[DayGrid] LAN access: http://${lanIp}:${actualPort}`);
  }
}

void startServer().catch((err) => {
  console.error('[DayGrid] Failed to start server:', err);
  process.exit(1);
});
