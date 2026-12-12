import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import * as webpush from 'web-push';
import type { PushSubscription } from 'web-push';

interface ScheduledPushAlarm {
  alertKey: string;
  triggerAtMs: number;
  triggerAtUtcMs?: number;
  dateKey: string;
  rowId: string;
  alarmType: 'start' | 'end';
  task: string;
  timeLabel: string;
  title: string;
  body: string;
}

interface SyncedTaskSnapshot {
  id: string;
  done: boolean;
  startTime: string;
  endTime: string;
  endTimeAlarm?: boolean;
  task: string;
  category: string;
  reason: string;
  triggerAtUtcMs?: number;
}

interface DevicePushRecord {
  deviceId: string;
  tokenHash: Buffer;
  subscription: PushSubscription;
  timezone: string;
  timezoneOffsetMinutes: number;
  reminderMode: string;
  alarmEnabled: boolean;
  endTimeAlarmEnabled: boolean;
  dateKey: string;
  tasks: SyncedTaskSnapshot[];
  alarms: ScheduledPushAlarm[];
  sentReminders: Map<string, number>;
  updatedAt: number;
}

interface PersistedDevicePushRecord {
  deviceId: string;
  tokenHashHex: string;
  subscription: PushSubscription;
  timezone: string;
  timezoneOffsetMinutes: number;
  reminderMode: string;
  alarmEnabled?: boolean;
  endTimeAlarmEnabled?: boolean;
  dateKey: string;
  tasks: SyncedTaskSnapshot[];
  alarms: ScheduledPushAlarm[];
  sentReminders?: Array<[string, number]>;
  sentAlertKeys?: Array<[string, number]>;
  updatedAt: number;
}

interface PersistedPushStore {
  version: number;
  updatedAt: number;
  devices: PersistedDevicePushRecord[];
}

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const PUSH_STORE_PATH = path.resolve(DATA_DIR, 'push-store.json');
const VAPID_STORE_PATH = path.resolve(DATA_DIR, 'vapid-keys.json');
const MAX_DEVICES = 2000;
const MAX_ALARMS_PER_DEVICE = 100;
const DISPATCH_INTERVAL_MS = 10_000; // 10-second continuous server-side push tick loop
const DISPATCH_SAFETY_WINDOW_MS = 120_000; // 2-minute safety window for closed-app alarm firing
const DISPATCH_GRACE_WINDOW_MS = DISPATCH_SAFETY_WINDOW_MS;
const MAX_LOOKAHEAD_MS = 72 * 60 * 60 * 1000; // 72 hours
const SENT_KEY_RETENTION_MS = 48 * 60 * 60 * 1000; // 48 hours
const MAX_TEST_DELAY_MS = 30_000;

// Critical Android Doze / mobile lock-screen wake-up delivery options for Web Push (FCM / APNs).
// Note: web-push maps top-level TTL, urgency, and topic directly to HTTP headers
// (`TTL: 86400`, `Urgency: high`, `Topic: daygrid-alarm`) and rejects duplicating them in `headers`.
const HIGH_PRIORITY_PUSH_OPTIONS: webpush.RequestOptions = {
  TTL: 86400,
  urgency: 'high',
  topic: 'daygrid-alarm',
};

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

function hashReminderId(alertKey: string): string {
  return crypto.createHash('sha256').update(alertKey, 'utf8').digest('hex').slice(0, 32);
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

function sanitizeTimezone(raw: unknown): string {
  const tz = clampString(raw, 64, 'UTC');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

function sanitizeTimezoneOffset(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < -840 || n > 840) return 0;
  return Math.round(n);
}

function parseLeadMinutes(reminderMode: unknown): number {
  if (typeof reminderMode === 'number' && Number.isFinite(reminderMode)) {
    return Math.max(1, Math.min(120, Math.round(reminderMode)));
  }
  if (typeof reminderMode === 'string') {
    const match = reminderMode.trim().match(/^(\d{1,3})\s*m?$/i);
    if (match) {
      return Math.max(1, Math.min(120, Number(match[1])));
    }
  }
  return 1;
}

function format12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h24 = parseInt(hStr, 10);
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mStr} ${suffix}`;
}

function getLocalDateKeyForTimezone(
  epochMs: number,
  timeZone?: string,
  timezoneOffsetMinutes?: number
): string {
  if (timeZone && timeZone !== 'UTC') {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date(epochMs));
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const d = parts.find((p) => p.type === 'day')?.value;
      if (y && m && d) {
        return `${y}-${m}-${d}`;
      }
    } catch {
      // Fall through to offset minutes
    }
  }
  const offsetMs =
    typeof timezoneOffsetMinutes === 'number' && Number.isFinite(timezoneOffsetMinutes)
      ? timezoneOffsetMinutes * 60_000
      : 0;
  const shifted = new Date(epochMs - offsetMs);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function computeZonedEpochMs(
  dateKey: string,
  hhmm: string,
  timeZone?: string,
  timezoneOffsetMinutes?: number
): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) {
    return null;
  }
  const [y, m, d] = dateKey.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  const utcGuess = Date.UTC(y, m - 1, d, hh, mm, 0, 0);

  if (timeZone && timeZone !== 'UTC') {
    try {
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
      const partsToUtc = (ms: number): number => {
        const parts = fmt.formatToParts(new Date(ms));
        const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || 0);
        const hour = get('hour') === 24 ? 0 : get('hour');
        return Date.UTC(
          get('year'),
          get('month') - 1,
          get('day'),
          hour,
          get('minute'),
          get('second'),
          0
        );
      };
      const offset1 = partsToUtc(utcGuess) - utcGuess;
      const candidate = utcGuess - offset1;
      const offset2 = partsToUtc(candidate) - candidate;
      return utcGuess - offset2;
    } catch {
      // Fall through to offset minutes
    }
  }

  if (typeof timezoneOffsetMinutes === 'number' && Number.isFinite(timezoneOffsetMinutes)) {
    return utcGuess + timezoneOffsetMinutes * 60_000;
  }
  return utcGuess;
}

function buildAlarmsFromTasks(
  tasks: SyncedTaskSnapshot[],
  dateKey: string,
  reminderMode: string,
  timezone: string,
  timezoneOffsetMinutes: number,
  endTimeAlarmEnabled: boolean
): ScheduledPushAlarm[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return [];
  const leadMinutes = parseLeadMinutes(reminderMode);
  const now = Date.now();
  const derived: ScheduledPushAlarm[] = [];

  for (const row of tasks) {
    if (row.done) continue;

    if (row.startTime) {
      const startEpoch = computeZonedEpochMs(
        dateKey,
        row.startTime,
        timezone,
        timezoneOffsetMinutes
      );
      if (startEpoch !== null) {
        const triggerAtMs = startEpoch - leadMinutes * 60_000;
        if (
          triggerAtMs >= now - DISPATCH_GRACE_WINDOW_MS &&
          triggerAtMs <= now + MAX_LOOKAHEAD_MS
        ) {
          const timeLabel = format12h(row.startTime);
          const bodyParts = [`Starts at ${timeLabel}${row.category ? ` (${row.category})` : ''}`];
          if (row.reason) bodyParts.push(`Note: ${row.reason}`);
          derived.push({
            alertKey: `${dateKey}:${row.id}:${row.startTime}:${leadMinutes}`,
            triggerAtMs,
            dateKey,
            rowId: row.id,
            alarmType: 'start',
            task: row.task || 'Scheduled Task',
            timeLabel,
            title:
              leadMinutes > 0
                ? `Upcoming in ${leadMinutes} min: ${row.task || 'Scheduled Task'}`
                : `Task Starting Now: ${row.task || 'Scheduled Task'}`,
            body: bodyParts.join('\n'),
          });
        }
      }
    }

    const wantsEnd =
      Boolean(row.endTime) &&
      (typeof row.endTimeAlarm === 'boolean' ? row.endTimeAlarm : endTimeAlarmEnabled);
    if (wantsEnd && row.endTime) {
      const endEpoch = computeZonedEpochMs(dateKey, row.endTime, timezone, timezoneOffsetMinutes);
      if (
        endEpoch !== null &&
        endEpoch >= now - DISPATCH_GRACE_WINDOW_MS &&
        endEpoch <= now + MAX_LOOKAHEAD_MS
      ) {
        const timeLabel = format12h(row.endTime);
        const bodyParts = [`End Time: ${timeLabel}${row.category ? ` (${row.category})` : ''}`];
        if (row.reason) bodyParts.push(`Note: ${row.reason}`);
        derived.push({
          alertKey: `${dateKey}:${row.id}:end:${row.endTime}`,
          triggerAtMs: endEpoch,
          dateKey,
          rowId: row.id,
          alarmType: 'end',
          task: row.task || 'Scheduled Task',
          timeLabel,
          title: `End Time Reached: ${row.task || 'Scheduled Task'}`,
          body: bodyParts.join('\n'),
        });
      }
    }
  }

  return derived.slice(0, MAX_ALARMS_PER_DEVICE);
}

function configureVapid(): {
  publicKey: string;
  ephemeral: boolean;
  configured: boolean;
  source: 'env' | 'disk' | 'ephemeral';
} {
  const envPublic = process.env.VAPID_PUBLIC_KEY?.trim() || '';
  const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim() || '';
  const envSubject = process.env.VAPID_SUBJECT?.trim() || 'mailto:notifications@daygrid.app';

  const hasValidEnvKeys =
    envPublic.length > 30 &&
    envPrivate.length > 20 &&
    !envPublic.startsWith('MY_') &&
    !envPrivate.startsWith('MY_');

  if (hasValidEnvKeys) {
    try {
      webpush.setVapidDetails(envSubject, envPublic, envPrivate);
      console.log(`[DayGrid Push] VAPID configured from environment variables (${envSubject}).`);
      return { publicKey: envPublic, ephemeral: false, configured: true, source: 'env' };
    } catch (err) {
      console.warn(
        '[DayGrid Push] Invalid VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY in environment; checking persisted disk keys.',
        err instanceof Error ? err.message : ''
      );
    }
  }

  // Load persisted VAPID keys from ./data/vapid-keys.json so subscriptions survive restarts
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (VAPID_STORE_PATH.startsWith(DATA_DIR + path.sep) && fs.existsSync(VAPID_STORE_PATH)) {
      const saved = JSON.parse(fs.readFileSync(VAPID_STORE_PATH, 'utf8')) as {
        publicKey?: string;
        privateKey?: string;
      };
      if (
        typeof saved.publicKey === 'string' &&
        saved.publicKey.length > 30 &&
        typeof saved.privateKey === 'string' &&
        saved.privateKey.length > 20
      ) {
        webpush.setVapidDetails(envSubject, saved.publicKey, saved.privateKey);
        console.log('[DayGrid Push] VAPID configured from persisted ./data/vapid-keys.json.');
        return { publicKey: saved.publicKey, ephemeral: false, configured: true, source: 'disk' };
      }
    }
  } catch {
    // Generate fresh keys below
  }

  const generated = webpush.generateVAPIDKeys();
  webpush.setVapidDetails(envSubject, generated.publicKey, generated.privateKey);
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (VAPID_STORE_PATH.startsWith(DATA_DIR + path.sep)) {
      fs.writeFileSync(
        VAPID_STORE_PATH,
        JSON.stringify({ publicKey: generated.publicKey, privateKey: generated.privateKey }, null, 2),
        { encoding: 'utf8', mode: 0o600 }
      );
      console.log('[DayGrid Push] Generated and persisted new VAPID keys to ./data/vapid-keys.json.');
      return { publicKey: generated.publicKey, ephemeral: false, configured: true, source: 'disk' };
    }
  } catch {
    // Non-fatal if disk is read-only
  }
  console.warn('[DayGrid Push] Using ephemeral in-memory VAPID keys (set VAPID_PUBLIC_KEY & VAPID_PRIVATE_KEY env vars for multi-restart persistence).');
  return { publicKey: generated.publicKey, ephemeral: true, configured: true, source: 'ephemeral' };
}

const vapid = configureVapid();
const devices = new Map<string, DevicePushRecord>();
const inFlightReminders = new Set<string>();

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function savePushStoreToDisk(): void {
  try {
    ensureDataDir();
    if (!PUSH_STORE_PATH.startsWith(DATA_DIR + path.sep)) return;
    const serialized: PersistedPushStore = {
      version: 1,
      updatedAt: Date.now(),
      devices: Array.from(devices.values()).map((rec) => ({
        deviceId: rec.deviceId,
        tokenHashHex: rec.tokenHash.toString('hex'),
        subscription: rec.subscription,
        timezone: rec.timezone,
        timezoneOffsetMinutes: rec.timezoneOffsetMinutes,
        reminderMode: rec.reminderMode,
        alarmEnabled: rec.alarmEnabled,
        endTimeAlarmEnabled: rec.endTimeAlarmEnabled,
        dateKey: rec.dateKey,
        tasks: rec.tasks,
        alarms: rec.alarms,
        sentReminders: Array.from(rec.sentReminders.entries()).slice(-400),
        updatedAt: rec.updatedAt,
      })),
    };
    const tempPath = `${PUSH_STORE_PATH}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(serialized, null, 2), 'utf8');
    fs.renameSync(tempPath, PUSH_STORE_PATH);
  } catch (err) {
    console.error('[DayGrid Push] Failed to persist push-store.json:', err);
  }
}

function loadPushStoreFromDisk(): void {
  try {
    ensureDataDir();
    if (!fs.existsSync(PUSH_STORE_PATH)) {
      savePushStoreToDisk();
      return;
    }
    const raw = fs.readFileSync(PUSH_STORE_PATH, 'utf8');
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw) as Partial<PersistedPushStore>;
    if (!Array.isArray(parsed.devices)) return;

    const now = Date.now();
    for (const item of parsed.devices.slice(0, MAX_DEVICES)) {
      if (
        !item ||
        typeof item.deviceId !== 'string' ||
        typeof item.tokenHashHex !== 'string' ||
        item.tokenHashHex.length !== 64 ||
        !isValidSubscriptionPayload(item.subscription)
      ) {
        continue;
      }
      const sentMap = new Map<string, number>();
      const rawSent = Array.isArray(item.sentReminders)
        ? item.sentReminders
        : Array.isArray(item.sentAlertKeys)
          ? item.sentAlertKeys.map(([k, ts]) => [hashReminderId(String(k)), ts] as [string, number])
          : [];
      for (const pair of rawSent) {
        if (
          Array.isArray(pair) &&
          typeof pair[0] === 'string' &&
          typeof pair[1] === 'number' &&
          now - pair[1] <= SENT_KEY_RETENTION_MS
        ) {
          sentMap.set(pair[0], pair[1]);
        }
      }
      devices.set(item.deviceId, {
        deviceId: item.deviceId,
        tokenHash: Buffer.from(item.tokenHashHex, 'hex'),
        subscription: item.subscription,
        timezone: sanitizeTimezone(item.timezone),
        timezoneOffsetMinutes: sanitizeTimezoneOffset(item.timezoneOffsetMinutes),
        reminderMode: clampString(item.reminderMode, 16, '1m'),
        alarmEnabled: item.alarmEnabled !== false,
        endTimeAlarmEnabled: Boolean(item.endTimeAlarmEnabled),
        dateKey: clampString(item.dateKey, 16),
        tasks: Array.isArray(item.tasks) ? item.tasks.slice(0, MAX_ALARMS_PER_DEVICE) : [],
        alarms: Array.isArray(item.alarms) ? item.alarms.slice(0, MAX_ALARMS_PER_DEVICE) : [],
        sentReminders: sentMap,
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : now,
      });
    }
  } catch (err) {
    console.warn('[DayGrid Push] Could not load push-store.json, starting fresh:', err);
  }
}

loadPushStoreFromDisk();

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

function findAuthorizedDevice(
  req: Request,
  deviceIdInput?: unknown,
  endpointInput?: unknown
): DevicePushRecord | null {
  const deviceId = clampString(deviceIdInput, 64);
  if (deviceId) {
    const byId = devices.get(deviceId);
    if (byId && verifyBearerToken(req, byId.tokenHash)) {
      return byId;
    }
  }

  const endpoint = clampString(endpointInput, 2048);
  if (endpoint) {
    for (const rec of devices.values()) {
      if (rec.subscription.endpoint === endpoint && verifyBearerToken(req, rec.tokenHash)) {
        return rec;
      }
    }
  }

  return null;
}

async function sendWebPush(
  deviceId: string,
  record: DevicePushRecord,
  payload: Record<string, unknown>
): Promise<{ ok: boolean; expired?: boolean; statusCode?: number; errorMessage?: string }> {
  const titleLabel =
    typeof payload.title === 'string' ? payload.title : 'DayGrid Notification';
  let endpointHost = 'push-service';
  try {
    endpointHost = new URL(record.subscription.endpoint).hostname;
  } catch {
    // Ignore URL parse error
  }

  try {
    const response = await webpush.sendNotification(
      record.subscription,
      JSON.stringify(payload),
      HIGH_PRIORITY_PUSH_OPTIONS
    );
    const statusCode = response?.statusCode || 201;
    console.log(
      `[DayGrid Push] OK (${statusCode}) sent "${titleLabel}" -> device ${deviceId.slice(0, 8)} (${endpointHost})`
    );
    return { ok: true, statusCode };
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode?: unknown }).statusCode)
        : 0;
    const responseBody =
      typeof err === 'object' && err !== null && 'body' in err
        ? String((err as { body?: unknown }).body || '').slice(0, 200)
        : '';
    const errorMessage = err instanceof Error ? err.message : String(err);
    if (statusCode === 404 || statusCode === 410) {
      devices.delete(deviceId);
      savePushStoreToDisk();
      console.warn(
        `[DayGrid Push] Purged expired subscription (HTTP ${statusCode}) for device ${deviceId.slice(0, 8)} (${endpointHost})`
      );
      return { ok: false, expired: true, statusCode, errorMessage };
    }
    console.error(
      `[DayGrid Push] Delivery FAILED (HTTP ${statusCode || 'network'}) for "${titleLabel}" -> device ${deviceId.slice(0, 8)} (${endpointHost}): ${errorMessage}${responseBody ? ` | body: ${responseBody}` : ''}`
    );
    return { ok: false, statusCode, errorMessage };
  }
}

function sanitizeIncomingAlarms(rawAlarms: unknown[]): ScheduledPushAlarm[] {
  const now = Date.now();
  const sanitized: ScheduledPushAlarm[] = [];
  for (const raw of rawAlarms.slice(0, MAX_ALARMS_PER_DEVICE)) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const alertKey = clampString(item.alertKey, 160);
    const dateKey = clampString(item.dateKey, 16);
    const rowId = clampString(item.rowId, 80);
    const rawTrigger = item.triggerAtUtcMs ?? item.triggerAtMs;
    const triggerAtMs = Number(rawTrigger);
    const alarmType = item.alarmType === 'end' ? 'end' : 'start';

    if (
      !alertKey ||
      !rowId ||
      !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) ||
      !Number.isFinite(triggerAtMs) ||
      triggerAtMs < now - DISPATCH_SAFETY_WINDOW_MS ||
      triggerAtMs > now + MAX_LOOKAHEAD_MS
    ) {
      continue;
    }

    sanitized.push({
      alertKey,
      triggerAtMs,
      triggerAtUtcMs: triggerAtMs,
      dateKey,
      rowId,
      alarmType,
      task: clampString(item.task, 140, 'Scheduled Task'),
      timeLabel: clampString(item.timeLabel, 32),
      title: clampString(item.title, 160, 'DayGrid Task Reminder'),
      body: clampString(item.body, 400),
    });
  }
  return sanitized;
}

function sanitizeIncomingTasks(rawTasks: unknown[]): SyncedTaskSnapshot[] {
  const sanitized: SyncedTaskSnapshot[] = [];
  for (const raw of rawTasks.slice(0, MAX_ALARMS_PER_DEVICE)) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = clampString(item.id, 80);
    if (!id) continue;
    const startTime = clampString(item.startTime, 10);
    const endTime = clampString(item.endTime, 10);
    const triggerAtUtcMs = Number(item.triggerAtUtcMs);
    sanitized.push({
      id,
      done: Boolean(item.done),
      startTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) ? startTime : '',
      endTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(endTime) ? endTime : '',
      endTimeAlarm:
        typeof item.endTimeAlarm === 'boolean' ? item.endTimeAlarm : undefined,
      task: clampString(item.task, 140, 'Scheduled Task'),
      category: clampString(item.category, 40),
      reason: clampString(item.reason, 200),
      triggerAtUtcMs: Number.isFinite(triggerAtUtcMs) ? triggerAtUtcMs : undefined,
    });
  }
  return sanitized;
}

async function runPushDispatchCycle(): Promise<void> {
  const now = Date.now();
  const tasks: Array<Promise<void>> = [];
  let storeChanged = false;

  for (const [deviceId, record] of devices.entries()) {
    // Prune old hashed reminder IDs to keep push-store.json bounded
    for (const [reminderHash, sentAt] of record.sentReminders.entries()) {
      if (now - sentAt > SENT_KEY_RETENTION_MS) {
        record.sentReminders.delete(reminderHash);
        storeChanged = true;
      }
    }

    // Roll over daily routine alarms into the user's current local date if the app stays closed past midnight
    if (record.alarmEnabled && record.tasks.length > 0) {
      const userTodayKey = getLocalDateKeyForTimezone(
        now,
        record.timezone,
        record.timezoneOffsetMinutes
      );
      const hasAlarmsForUserToday = record.alarms.some((a) => a.dateKey === userTodayKey);
      if (!hasAlarmsForUserToday && record.dateKey !== userTodayKey) {
        const freshRoutineTasks = record.tasks.map((t) => ({ ...t, done: false }));
        const rolledAlarms = buildAlarmsFromTasks(
          freshRoutineTasks,
          userTodayKey,
          record.reminderMode,
          record.timezone,
          record.timezoneOffsetMinutes,
          record.endTimeAlarmEnabled
        );
        if (rolledAlarms.length > 0) {
          record.dateKey = userTodayKey;
          record.alarms = [
            ...record.alarms.filter((a) => a.triggerAtMs >= now - DISPATCH_GRACE_WINDOW_MS),
            ...rolledAlarms,
          ].slice(0, MAX_ALARMS_PER_DEVICE);
          storeChanged = true;
        }
      }
    }

    for (const alarm of record.alarms) {
      const targetTriggerMs = alarm.triggerAtUtcMs ?? alarm.triggerAtMs;
      const reminderHash = hashReminderId(alarm.alertKey);
      const inFlightKey = `${deviceId}:${reminderHash}`;
      if (record.sentReminders.has(reminderHash) || inFlightReminders.has(inFlightKey)) continue;
      if (now < targetTriggerMs) continue;
      if (now - targetTriggerMs >= DISPATCH_SAFETY_WINDOW_MS) continue;

      inFlightReminders.add(inFlightKey);

      const alarmTitle = alarm.task || 'Scheduled Task';
      const alarmTimeLabel = alarm.timeLabel || 'Now';
      const pushPayload = {
        type: 'TASK_ALARM',
        alertKey: alarm.alertKey,
        tag: 'daygrid-alarm',
        dateKey: alarm.dateKey,
        rowId: alarm.rowId,
        alarmType: alarm.alarmType,
        task: alarmTitle,
        timeLabel: alarmTimeLabel,
        title: `⏰ DayGrid Alarm: ${alarmTitle}`,
        body: `Scheduled for ${alarmTimeLabel} — Tap to Stop Alarm`,
        url: `/?ring=1&alarm=1&title=${encodeURIComponent(alarmTitle)}&time=${encodeURIComponent(alarmTimeLabel)}&date=${encodeURIComponent(alarm.dateKey)}&taskId=${encodeURIComponent(alarm.rowId)}`,
        sentAt: now,
      };

      console.log(
        `[DayGrid Push] Firing scheduled alarm "${alarmTitle}" (${alarmTimeLabel}) -> device ${deviceId.slice(0, 8)}`
      );

      tasks.push(
        sendWebPush(deviceId, record, pushPayload)
          .then((result) => {
            if (result.ok) {
              record.sentReminders.set(reminderHash, Date.now());
              storeChanged = true;
            }
          })
          .finally(() => {
            inFlightReminders.delete(inFlightKey);
          })
      );
    }
  }

  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }

  if (storeChanged) {
    savePushStoreToDisk();
  }
}

async function startServer(): Promise<void> {
  const app = express();
  const httpServer = http.createServer(app);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '128kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const now = Date.now();
    let scheduledTasksCount = 0;
    for (const rec of devices.values()) {
      scheduledTasksCount += rec.alarms.filter((a) => {
        const triggerMs = a.triggerAtUtcMs ?? a.triggerAtMs;
        return triggerMs >= now - DISPATCH_SAFETY_WINDOW_MS;
      }).length;
    }

    res.json({
      ok: true,
      status: 'ok',
      vapidConfigured: vapid.configured && Boolean(vapid.publicKey),
      vapidSource: vapid.source,
      subscriptionsCount: devices.size,
      scheduledTasksCount,
      activeSubscriptions: devices.size,
      pushReady: vapid.configured && Boolean(vapid.publicKey),
      serverTimeUtc: new Date(now).toISOString(),
      timestamp: now,
    });
  });

  const handleGetVapidPublicKey = (_req: Request, res: Response) => {
    res.json({
      ok: true,
      publicKey: vapid.publicKey || '',
      vapidConfigured: vapid.configured && Boolean(vapid.publicKey),
      source: vapid.source,
      ephemeral: vapid.ephemeral,
    });
  };

  app.get('/api/vapid-public-key', handleGetVapidPublicKey);
  app.get('/api/push/vapid-public-key', handleGetVapidPublicKey);

  const handleSubscribe = (req: Request, res: Response) => {
    const body = req.body as
      | {
          subscription?: unknown;
          endpoint?: unknown;
          keys?: unknown;
          timezone?: unknown;
          timezoneOffsetMinutes?: unknown;
        }
      | undefined;

    // Support both { subscription: PushSubscription, ... } and direct PushSubscription JSON body
    const candidateSubscription =
      body && body.subscription !== undefined ? body.subscription : body;

    if (!body || !isValidSubscriptionPayload(candidateSubscription)) {
      res.status(400).json({ error: 'Invalid or unsupported push subscription endpoint.' });
      return;
    }

    const validatedSubscription: PushSubscription = candidateSubscription;
    const timezone = sanitizeTimezone(body.timezone);
    const timezoneOffsetMinutes = sanitizeTimezoneOffset(body.timezoneOffsetMinutes);

    // Re-use existing record if same endpoint is already registered and caller proves ownership
    const existingEntry = Array.from(devices.values()).find(
      (rec) => rec.subscription.endpoint === validatedSubscription.endpoint
    );
    if (existingEntry && verifyBearerToken(req, existingEntry.tokenHash)) {
      existingEntry.subscription = validatedSubscription;
      existingEntry.timezone = timezone;
      existingEntry.timezoneOffsetMinutes = timezoneOffsetMinutes;
      existingEntry.updatedAt = Date.now();
      savePushStoreToDisk();
      console.log(
        `[DayGrid Push] Refreshed subscription for device ${existingEntry.deviceId.slice(0, 8)} (tz: ${timezone}, total: ${devices.size})`
      );
      res.status(200).json({
        ok: true,
        deviceId: existingEntry.deviceId,
        vapidPublicKey: vapid.publicKey,
        timezone: existingEntry.timezone,
        reused: true,
      });
      return;
    }

    // Remove any stale record for the same endpoint before issuing a fresh device token
    if (existingEntry) {
      devices.delete(existingEntry.deviceId);
    }

    pruneDevicePoolIfNeeded();
    const deviceId = crypto.randomBytes(16).toString('hex');
    const authToken = crypto.randomBytes(32).toString('hex');

    devices.set(deviceId, {
      deviceId,
      tokenHash: hashToken(authToken),
      subscription: validatedSubscription,
      timezone,
      timezoneOffsetMinutes,
      reminderMode: '1m',
      alarmEnabled: true,
      endTimeAlarmEnabled: false,
      dateKey: '',
      tasks: [],
      alarms: [],
      sentReminders: new Map(),
      updatedAt: Date.now(),
    });
    savePushStoreToDisk();
    console.log(
      `[DayGrid Push] Subscribed new device ${deviceId.slice(0, 8)} (tz: ${timezone}, total: ${devices.size})`
    );

    res.status(200).json({
      ok: true,
      deviceId,
      authToken,
      vapidPublicKey: vapid.publicKey,
      timezone,
    });
  };

  app.post('/api/push/subscribe', handleSubscribe);
  app.post('/api/subscribe', handleSubscribe);

  // Primary task & reminder sync endpoint (accepts tasks + leadTimeMinutes/reminderMode + date + precomputed alarms with triggerAtUtcMs)
  app.post('/api/push/sync-tasks', (req: Request, res: Response) => {
    const body = req.body as
      | {
          deviceId?: unknown;
          endpoint?: unknown;
          tasks?: unknown;
          alarms?: unknown;
          leadTimeMinutes?: unknown;
          reminderMode?: unknown;
          date?: unknown;
          timezone?: unknown;
          timezoneOffsetMinutes?: unknown;
          alarmEnabled?: unknown;
          endTimeAlarmEnabled?: unknown;
        }
      | undefined;

    const record = findAuthorizedDevice(req, body?.deviceId, body?.endpoint);
    if (!record) {
      res.status(401).json({ error: 'Push subscription not authorized or expired.' });
      return;
    }

    if (body?.timezone !== undefined) {
      record.timezone = sanitizeTimezone(body.timezone);
    }
    if (body?.timezoneOffsetMinutes !== undefined) {
      record.timezoneOffsetMinutes = sanitizeTimezoneOffset(body.timezoneOffsetMinutes);
    }

    const rawReminderMode =
      body?.leadTimeMinutes !== undefined ? body.leadTimeMinutes : body?.reminderMode;
    const reminderMode = clampString(
      typeof rawReminderMode === 'number'
        ? `${rawReminderMode}m`
        : rawReminderMode,
      16,
      record.reminderMode || '5m'
    );
    const dateKey = clampString(body?.date, 16, record.dateKey);
    const alarmEnabled = body?.alarmEnabled !== false;
    const endTimeAlarmEnabled = Boolean(body?.endTimeAlarmEnabled);

    const sanitizedTasks = Array.isArray(body?.tasks)
      ? sanitizeIncomingTasks(body.tasks)
      : record.tasks;

    let mergedAlarms: ScheduledPushAlarm[] = [];
    if (alarmEnabled) {
      if (Array.isArray(body?.alarms) && body.alarms.length > 0) {
        mergedAlarms = sanitizeIncomingAlarms(body.alarms);
      } else {
        mergedAlarms = buildAlarmsFromTasks(
          sanitizedTasks,
          dateKey,
          reminderMode,
          record.timezone,
          record.timezoneOffsetMinutes,
          endTimeAlarmEnabled
        );
      }
    }

    record.reminderMode = reminderMode;
    record.alarmEnabled = alarmEnabled;
    record.endTimeAlarmEnabled = endTimeAlarmEnabled;
    record.dateKey = dateKey;
    record.tasks = sanitizedTasks;
    record.alarms = mergedAlarms;
    record.updatedAt = Date.now();
    savePushStoreToDisk();
    console.log(
      `[DayGrid Push] Synced ${mergedAlarms.length} upcoming alarm(s) for device ${record.deviceId.slice(0, 8)} (tz: ${record.timezone}, mode: ${reminderMode})`
    );

    res.json({
      synced: mergedAlarms.length,
      tasksStored: sanitizedTasks.length,
      timezone: record.timezone,
    });
  });

  // Backward-compatible alias for direct alarms sync
  app.post('/api/push/sync', (req: Request, res: Response) => {
    const body = req.body as
      | { deviceId?: unknown; endpoint?: unknown; alarms?: unknown }
      | undefined;
    const record = findAuthorizedDevice(req, body?.deviceId, body?.endpoint);

    if (!record) {
      res.status(401).json({ error: 'Push subscription not authorized or expired.' });
      return;
    }

    if (!Array.isArray(body?.alarms)) {
      res.status(400).json({ error: 'Expected alarms array.' });
      return;
    }

    const sanitized = sanitizeIncomingAlarms(body.alarms);
    record.alarms = sanitized;
    record.updatedAt = Date.now();
    savePushStoreToDisk();

    res.json({ synced: sanitized.length });
  });

  app.post('/api/push/test', async (req: Request, res: Response) => {
    const body = req.body as
      | {
          deviceId?: unknown;
          endpoint?: unknown;
          leadMinutes?: unknown;
          dateKey?: unknown;
          rowId?: unknown;
          delayMs?: unknown;
        }
      | undefined;

    const record = findAuthorizedDevice(req, body?.deviceId, body?.endpoint);
    if (!record) {
      res.status(401).json({ error: 'Push subscription not authorized or expired.' });
      return;
    }

    const lead = Number(body?.leadMinutes);
    const leadLabel = Number.isFinite(lead) && lead > 0 ? `${lead}m` : '1m';
    const dateKey = clampString(body?.dateKey, 16);
    const rowId = clampString(body?.rowId, 80);
    const testTitle = `DayGrid Alarm Test (${leadLabel})`;
    const targetUrl =
      /^\d{4}-\d{2}-\d{2}$/.test(dateKey) && rowId
        ? `/?alarm=1&title=${encodeURIComponent(testTitle)}&date=${encodeURIComponent(dateKey)}&taskId=${encodeURIComponent(rowId)}`
        : `/?alarm=1&title=${encodeURIComponent(testTitle)}`;

    const rawDelay = body?.delayMs === undefined ? 5000 : Number(body.delayMs);
    const delayMs =
      Number.isFinite(rawDelay) && rawDelay > 0
        ? Math.min(MAX_TEST_DELAY_MS, Math.round(rawDelay))
        : 0;

    const buildPayload = () => ({
      type: 'TEST_PUSH',
      alertKey: `test-push:${Date.now()}`,
      tag: `daygrid-alarm-test-${Date.now()}`,
      dateKey: /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : undefined,
      rowId: rowId || undefined,
      title: `DayGrid Alarm Test (${leadLabel})`,
      body: 'Lock-screen OS push is working! Reminders will wake your device even when DayGrid is closed.',
      url: targetUrl,
      sentAt: Date.now(),
    });

    if (delayMs > 0) {
      const targetDeviceId = record.deviceId;
      const timer = setTimeout(() => {
        const currentRecord = devices.get(targetDeviceId);
        if (!currentRecord) return;
        void sendWebPush(targetDeviceId, currentRecord, buildPayload());
      }, delayMs);
      timer.unref();

      res.json({
        scheduled: true,
        delayMs,
      });
      return;
    }

    const result = await sendWebPush(record.deviceId, record, buildPayload());
    if (!result.ok) {
      res.status(result.expired ? 410 : 502).json({
        error: result.expired
          ? 'Push subscription expired. Re-enabling Background Push automatically...'
          : 'Push service rejected delivery. Re-enable Background Push to refresh keys.',
      });
      return;
    }

    res.json({ delivered: true });
  });

  // Closed-app & Lock-Screen test alarm endpoint (mounted on BOTH /api/test-push and /api/push/test-closed)
  const handleClosedAppTestPush = async (req: Request, res: Response) => {
    const body = req.body as
      | {
          deviceId?: unknown;
          endpoint?: unknown;
          delaySeconds?: unknown;
          title?: unknown;
          body?: unknown;
        }
      | undefined;

    const record = findAuthorizedDevice(req, body?.deviceId, body?.endpoint);
    if (!record) {
      res.status(401).json({ error: 'Push subscription not authorized or expired.' });
      return;
    }

    const rawSeconds = body?.delaySeconds === undefined ? 10 : Number(body.delaySeconds);
    const delaySeconds = Number.isFinite(rawSeconds)
      ? Math.max(0, Math.min(30, Math.round(rawSeconds)))
      : 10;
    const delayMs = delaySeconds * 1000;
    const customTitle = clampString(body?.title, 140);
    const customBody = clampString(body?.body, 300);

    const dispatchToStoredSubscriptions = async () => {
      const targets = Array.from(devices.entries());
      if (targets.length === 0) {
        console.warn('[DayGrid Push] Test push skipped — 0 stored push subscriptions.');
        return { attempted: 0, delivered: 0 };
      }

      console.log(
        `[DayGrid Push] Dispatching test push to ${targets.length} stored subscription(s)...`
      );
      let delivered = 0;

      await Promise.allSettled(
        targets.map(async ([targetId, targetRec]) => {
          const fireTimeLabel = new Date().toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
            timeZone: targetRec.timezone || 'UTC',
          });
          const testTitle = customTitle || 'Closed-App Alarm Test';
          const result = await sendWebPush(targetId, targetRec, {
            type: 'TEST_PUSH',
            alertKey: `test-closed:${Date.now()}`,
            tag: 'daygrid-alarm',
            task: testTitle,
            timeLabel: fireTimeLabel,
            title: customTitle || `⏰ DayGrid Alarm: ${testTitle}`,
            body:
              customBody ||
              `Scheduled for ${fireTimeLabel} — Tap to Open & Ring Alarm`,
            url: `/?ring=1&alarm=1&title=${encodeURIComponent(testTitle)}&time=${encodeURIComponent(fireTimeLabel)}`,
            sentAt: Date.now(),
          });
          if (result.ok) delivered += 1;
        })
      );

      console.log(
        `[DayGrid Push] Test push complete: ${delivered}/${targets.length} delivered.`
      );
      return { attempted: targets.length, delivered };
    };

    if (delayMs === 0) {
      const summary = await dispatchToStoredSubscriptions();
      res.status(200).json({
        ok: summary.delivered > 0,
        scheduled: false,
        delaySeconds: 0,
        delayMs: 0,
        ...summary,
      });
      return;
    }

    console.log(
      `[DayGrid Push] Scheduled closed-app test push in ${delaySeconds}s for ${devices.size} stored subscription(s) (triggered by device ${record.deviceId.slice(0, 8)})`
    );

    const timer = setTimeout(() => {
      void dispatchToStoredSubscriptions();
    }, delayMs);
    timer.unref();

    res.status(200).json({
      ok: true,
      scheduled: true,
      delaySeconds,
      delayMs,
      subscriptionsCount: devices.size,
    });
  };

  app.post('/api/test-push', handleClosedAppTestPush);
  app.post('/api/push/test-closed', handleClosedAppTestPush);

  app.post('/api/push/celebrate', async (req: Request, res: Response) => {
    const body = req.body as
      | {
          deviceId?: unknown;
          endpoint?: unknown;
          dateKey?: unknown;
          totalTasks?: unknown;
          streakDays?: unknown;
        }
      | undefined;

    const record = findAuthorizedDevice(req, body?.deviceId, body?.endpoint);
    if (!record) {
      res.status(401).json({ error: 'Push subscription not authorized or expired.' });
      return;
    }

    const dateKey = clampString(body?.dateKey, 16);
    const totalTasks = Math.max(1, Math.min(500, Number(body?.totalTasks) || 1));
    const streakDays = Math.max(0, Math.min(9999, Number(body?.streakDays) || 0));
    const taskWord = totalTasks === 1 ? 'task' : 'tasks';
    const streakSuffix = streakDays > 0 ? ` · ${streakDays}-day streak active` : '';

    const result = await sendWebPush(record.deviceId, record, {
      type: 'COMPLETION_CELEBRATION',
      alertKey: `celebration:${/^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : Date.now()}`,
      tag: `daysheet-celebration:${/^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : 'today'}`,
      dateKey: /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : undefined,
      title: 'Congratulations! 🎉',
      body: `You reached 100% daily completion! All ${totalTasks} ${taskWord} finished${streakSuffix}.`,
      url: '/',
      sentAt: Date.now(),
    });

    if (!result.ok) {
      res.status(result.expired ? 410 : 502).json({
        error: 'Could not deliver celebration push notification.',
      });
      return;
    }

    res.json({ delivered: true });
  });

  app.delete('/api/push/unsubscribe', (req: Request, res: Response) => {
    const body = req.body as { deviceId?: unknown; endpoint?: unknown } | undefined;
    const record = findAuthorizedDevice(req, body?.deviceId, body?.endpoint);

    if (!record) {
      res.status(401).json({ error: 'Push subscription not authorized or expired.' });
      return;
    }

    devices.delete(record.deviceId);
    savePushStoreToDisk();
    res.json({ unsubscribed: true });
  });

  // Start background 15-second Web Push dispatch loop
  const timer = setInterval(() => {
    void runPushDispatchCycle();
  }, DISPATCH_INTERVAL_MS);
  timer.unref();

  // Ensure manifest Content-Type and no-cache headers for sw.js & HTML shell
  app.use((req: Request, res: Response, next) => {
    if (req.path.endsWith('.webmanifest')) {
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
          if (normalized.endsWith('.webmanifest')) {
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

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[DayGrid] Server running on http://0.0.0.0:${PORT} (Web Push ${
        vapid.ephemeral ? 'ephemeral VAPID' : 'env VAPID'
      }, ${devices.size} persisted subscription(s))`
    );
  });
}

void startServer();
