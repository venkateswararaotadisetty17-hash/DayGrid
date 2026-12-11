import {
  CustomRingtoneRecord,
  LeadMinutesOption,
  ScheduleRow,
} from '../types/schedule';
import { createRowId } from './storage';

export const IDB_NAME = 'DaySheetOfflineDB';
export const IDB_VERSION = 2;
export const STORE_SCHEDULES = 'schedules';
export const STORE_SETTINGS = 'settings';
export const STORE_NOTIFIED = 'notified';
export const STORE_RINGTONES = 'ringtones';

export interface MirroredDayRecord {
  dateKey: string;
  rows: ScheduleRow[];
  updatedAt: number;
}

export interface AlarmSettingsRecord {
  key: 'alarmConfig';
  leadMinutes: LeadMinutesOption;
  notificationsEnabled: boolean;
  endTimeAlarmEnabled: boolean;
  updatedAt: number;
}

function openSharedDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SCHEDULES)) {
        db.createObjectStore(STORE_SCHEDULES, { keyPath: 'dateKey' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_NOTIFIED)) {
        db.createObjectStore(STORE_NOTIFIED, { keyPath: 'alertKey' });
      }
      if (!db.objectStoreNames.contains(STORE_RINGTONES)) {
        db.createObjectStore(STORE_RINGTONES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function mirrorDayToIndexedDB(
  dateKey: string,
  rows: ScheduleRow[]
): Promise<void> {
  try {
    const db = await openSharedDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SCHEDULES, 'readwrite');
      tx.objectStore(STORE_SCHEDULES).put({
        dateKey,
        rows,
        updatedAt: Date.now(),
      } satisfies MirroredDayRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal
  }
}

export async function mirrorAllDaysToIndexedDB(
  days: Record<string, ScheduleRow[]>
): Promise<void> {
  try {
    const db = await openSharedDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SCHEDULES, 'readwrite');
      const store = tx.objectStore(STORE_SCHEDULES);
      const now = Date.now();
      for (const [dateKey, rows] of Object.entries(days)) {
        store.put({ dateKey, rows, updatedAt: now } satisfies MirroredDayRecord);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal
  }
}

export async function mirrorAlarmSettingsToIndexedDB(
  leadMinutes: LeadMinutesOption,
  notificationsEnabled: boolean,
  endTimeAlarmEnabled = false
): Promise<void> {
  try {
    const db = await openSharedDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, 'readwrite');
      tx.objectStore(STORE_SETTINGS).put({
        key: 'alarmConfig',
        leadMinutes,
        notificationsEnabled,
        endTimeAlarmEnabled,
        updatedAt: Date.now(),
      } satisfies AlarmSettingsRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal
  }
}

export async function markAlertNotifiedInIDB(alertKey: string): Promise<void> {
  try {
    const db = await openSharedDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NOTIFIED, 'readwrite');
      tx.objectStore(STORE_NOTIFIED).put({ alertKey, firedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal
  }
}

export async function hasAlertBeenNotifiedInIDB(alertKey: string): Promise<boolean> {
  try {
    const db = await openSharedDB();
    const exists = await new Promise<boolean>((resolve) => {
      const tx = db.transaction(STORE_NOTIFIED, 'readonly');
      const req = tx.objectStore(STORE_NOTIFIED).get(alertKey);
      req.onsuccess = () => resolve(Boolean(req.result));
      req.onerror = () => resolve(false);
    });
    db.close();
    return exists;
  } catch {
    return false;
  }
}

/**
 * Custom Ringtone IndexedDB CRUD (persists uploaded .mp3/.wav/.ogg/.m4a offline)
 */
const MAX_RINGTONE_BYTES = 15 * 1024 * 1024; // 15 MB cap

export async function saveCustomRingtone(
  file: File,
  customName?: string
): Promise<CustomRingtoneRecord> {
  if (file.size > MAX_RINGTONE_BYTES) {
    throw new Error('Audio file must be 15 MB or smaller.');
  }

  const cleanName =
    (customName && customName.trim()) ||
    file.name.replace(/\.[^/.]+$/, '').trim() ||
    'Custom Ringtone';

  // Copy into a clean Blob backed by an ArrayBuffer so it persists reliably in all browsers
  const buffer = await file.arrayBuffer();
  const mimeType = file.type || 'audio/mpeg';
  const blob = new Blob([buffer], { type: mimeType });

  const record: CustomRingtoneRecord = {
    id: `custom:${createRowId()}`,
    name: cleanName,
    mimeType,
    size: blob.size,
    blob,
    createdAt: Date.now(),
  };

  const db = await openSharedDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_RINGTONES, 'readwrite');
    tx.objectStore(STORE_RINGTONES).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return record;
}

export async function listCustomRingtones(): Promise<CustomRingtoneRecord[]> {
  try {
    const db = await openSharedDB();
    const items = await new Promise<CustomRingtoneRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_RINGTONES, 'readonly');
      const req = tx.objectStore(STORE_RINGTONES).getAll();
      req.onsuccess = () => resolve((req.result as CustomRingtoneRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return items.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function getCustomRingtone(id: string): Promise<CustomRingtoneRecord | null> {
  try {
    const db = await openSharedDB();
    const item = await new Promise<CustomRingtoneRecord | null>((resolve) => {
      const tx = db.transaction(STORE_RINGTONES, 'readonly');
      const req = tx.objectStore(STORE_RINGTONES).get(id);
      req.onsuccess = () => resolve((req.result as CustomRingtoneRecord) || null);
      req.onerror = () => resolve(null);
    });
    db.close();
    return item;
  } catch {
    return null;
  }
}

export async function renameCustomRingtone(id: string, nextName: string): Promise<void> {
  const trimmed = nextName.trim();
  if (!trimmed) return;
  const db = await openSharedDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_RINGTONES, 'readwrite');
    const store = tx.objectStore(STORE_RINGTONES);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const rec = getReq.result as CustomRingtoneRecord | undefined;
      if (rec) {
        store.put({ ...rec, name: trimmed });
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function deleteCustomRingtone(id: string): Promise<void> {
  const db = await openSharedDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_RINGTONES, 'readwrite');
    tx.objectStore(STORE_RINGTONES).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function syncServiceWorkerSchedules(
  leadMinutes: LeadMinutesOption,
  notificationsEnabled: boolean,
  endTimeAlarmEnabled = false
): Promise<void> {
  await mirrorAlarmSettingsToIndexedDB(
    leadMinutes,
    notificationsEnabled,
    endTimeAlarmEnabled
  );
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

  try {
    const reg = await navigator.serviceWorker.ready;
    const worker = reg.active || navigator.serviceWorker.controller;
    worker?.postMessage({
      type: 'SYNC_SCHEDULES',
      leadMinutes,
      notificationsEnabled,
      endTimeAlarmEnabled,
    });
  } catch {
    // Service worker not active yet
  }
}
