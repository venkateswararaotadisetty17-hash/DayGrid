export interface CustomRingtoneRecord {
  id: string; // "custom:<uuid>"
  name: string;
  mimeType: string;
  size: number;
  blob: Blob;
  createdAt: number;
}

const DB_NAME = 'daygrid_ringtones_db';
const DB_VERSION = 1;
const STORE_RINGTONES = 'custom_ringtones';
const MAX_RINGTONE_BYTES = 10 * 1024 * 1024; // 10 MB offline limit

function openRingtonesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Offline audio storage is not available in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_RINGTONES)) {
        db.createObjectStore(STORE_RINGTONES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open ringtone storage.'));
  });
}

function createRingtoneId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `custom:${crypto.randomUUID()}`;
  }
  return `custom:${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function cleanDisplayName(rawName: string, fallbackFileName: string): string {
  const trimmed = rawName.trim();
  if (trimmed) return trimmed.slice(0, 60);
  const withoutExt = fallbackFileName.replace(/\.[^/.]+$/, '').trim();
  return (withoutExt || 'Custom Ringtone').slice(0, 60);
}

export async function listCustomRingtones(): Promise<CustomRingtoneRecord[]> {
  try {
    const db = await openRingtonesDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_RINGTONES, 'readonly');
      const req = tx.objectStore(STORE_RINGTONES).getAll();
      req.onsuccess = () => {
        const items = ((req.result as CustomRingtoneRecord[]) || []).sort(
          (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
        );
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getCustomRingtone(id: string): Promise<CustomRingtoneRecord | null> {
  if (!id || !id.startsWith('custom:')) return null;
  try {
    const db = await openRingtonesDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_RINGTONES, 'readonly');
      const req = tx.objectStore(STORE_RINGTONES).get(id);
      req.onsuccess = () => resolve((req.result as CustomRingtoneRecord) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveCustomRingtone(
  file: File,
  customName?: string
): Promise<CustomRingtoneRecord> {
  const validExt = /\.(mp3|wav|ogg|m4a|aac|webm)$/i.test(file.name);
  const validMime = file.type.startsWith('audio/');
  if (!validExt && !validMime) {
    throw new Error('Please upload an audio file (.mp3, .wav, .ogg, .m4a, or .aac).');
  }
  if (file.size === 0) {
    throw new Error('Selected audio file is empty.');
  }
  if (file.size > MAX_RINGTONE_BYTES) {
    throw new Error('Audio file is too large. Please choose a file under 10 MB.');
  }

  const record: CustomRingtoneRecord = {
    id: createRingtoneId(),
    name: cleanDisplayName(customName || '', file.name),
    mimeType: file.type || 'audio/mpeg',
    size: file.size,
    blob: file,
    createdAt: Date.now(),
  };

  const db = await openRingtonesDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_RINGTONES, 'readwrite');
    tx.objectStore(STORE_RINGTONES).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Could not save ringtone offline.'));
  });

  return record;
}

export async function renameCustomRingtone(id: string, nextName: string): Promise<void> {
  const trimmed = nextName.trim().slice(0, 60);
  if (!trimmed) return;
  const existing = await getCustomRingtone(id);
  if (!existing) return;

  const db = await openRingtonesDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_RINGTONES, 'readwrite');
    tx.objectStore(STORE_RINGTONES).put({ ...existing, name: trimmed });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteCustomRingtone(id: string): Promise<void> {
  const db = await openRingtonesDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_RINGTONES, 'readwrite');
    tx.objectStore(STORE_RINGTONES).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
