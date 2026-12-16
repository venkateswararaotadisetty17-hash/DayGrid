import { alarmAudio } from '../utils/alarmAudio';
import { registerRootServiceWorker } from '../utils/webPushClient';

const DB_NAME = 'daygrid_notifications_db';
const DB_VERSION = 1;
const STORE_TASKS = 'scheduled_tasks';
const FIRED_SESSION_KEY = 'daygrid_fired_alert_keys';

function resolveSoundModeFromRingtone(ringtoneId) {
  if (ringtoneId === 'GENTLE_CHIME' || ringtoneId === 'SOFT_ZEN') {
    return 'GENTLE_CHIME';
  }
  return 'LOUD_ALARM';
}

/**
 * Computes exact trigger epoch timestamp for (YYYY-MM-DD + HH:MM) minus leadMinutes.
 * Handles midnight, month, and year rollovers (e.g., 2026-12-08 00:00 - 5m => 2026-12-07 23:55).
 */
export function computeTriggerTimestamp(dateKey, startTime, leadMinutes = 5) {
  if (!dateKey || !startTime) return null;
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(startTime.trim());
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]) - 1;
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  const startDate = new Date(year, month, day, hour, minute, 0, 0);
  return startDate.getTime() - leadMinutes * 60_000;
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_TASKS)) {
        db.createObjectStore(STORE_TASKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class NotificationManager {
  constructor({
    onAlertTriggered,
    onAlarmStopped,
    onMarkDoneFromNotification,
    onFocusTask,
    onAudioBlockedChange,
  } = {}) {
    this.audio = alarmAudio;
    this.swRegistration = null;
    this.intervalId = null;
    this._swMessageHandler = null;
    this._unsubscribeBlocked = null;
    this.enabled = false;
    this.nativeManaged = false;
    this.leadMinutes = 5;
    this.ringAtExactStart = true;
    this.ringtoneId = 'CRYSTAL_BELL';
    this.soundMode = 'LOUD_ALARM';
    this.tasks = [];

    this.onAlertTriggered = onAlertTriggered || (() => {});
    this.onAlarmStopped = onAlarmStopped || (() => {});
    this.onMarkDoneFromNotification = onMarkDoneFromNotification || (() => {});
    this.onFocusTask = onFocusTask || (() => {});
    this.onAudioBlockedChange = onAudioBlockedChange || (() => {});

    this.firedKeys = this._loadFiredKeys();
  }

  _loadFiredKeys() {
    try {
      const raw = sessionStorage.getItem(FIRED_SESSION_KEY);
      return new Set(raw ? JSON.parse(raw) : []);
    } catch {
      return new Set();
    }
  }

  _saveFiredKeys() {
    try {
      sessionStorage.setItem(FIRED_SESSION_KEY, JSON.stringify([...this.firedKeys]));
    } catch {}
  }

  async init() {
    this._unsubscribeBlocked = this.audio.subscribeBlockedState((blocked) => {
      this.onAudioBlockedChange(blocked);
    });

    if ('serviceWorker' in navigator) {
      try {
        this.swRegistration = await registerRootServiceWorker();

        this._swMessageHandler = (event) => {
          const msg = event.data || {};
          if (msg.type === 'STOP_ALARM') {
            this.stopAlarm();
          } else if (msg.type === 'MARK_TASK_DONE') {
            this.stopAlarm();
            this.onMarkDoneFromNotification(msg.taskId, msg.dateKey);
          } else if (msg.type === 'FOCUS_TASK') {
            this.onFocusTask(msg.taskId, msg.dateKey);
          } else if (msg.type === 'TRIGGER_ALARM_RING') {
            const incoming = msg.alarm || {};
            this.triggerIncomingPushRing(incoming);
          }
        };
        navigator.serviceWorker.addEventListener('message', this._swMessageHandler);

        if (this.swRegistration && 'periodicSync' in this.swRegistration) {
          try {
            await this.swRegistration.periodicSync.register('daygrid-check-reminders', {
              minInterval: 60 * 1000,
            });
          } catch {}
        }
      } catch {}
    }

    this._startForegroundTicker();
  }

  destroy() {
    this.audio.stop();
    if (this._unsubscribeBlocked) {
      this._unsubscribeBlocked();
      this._unsubscribeBlocked = null;
    }
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if ('serviceWorker' in navigator && this._swMessageHandler) {
      navigator.serviceWorker.removeEventListener('message', this._swMessageHandler);
      this._swMessageHandler = null;
    }
  }

  async requestPermissionAndEnable() {
    await this.audio.unlock();
    if (!('Notification' in window)) {
      this.enabled = true;
      await this.syncTasks(this.tasks);
      return 'in-app-only';
    }
    const permission = await Notification.requestPermission();
    this.enabled = true;
    await this.syncTasks(this.tasks);
    return permission;
  }

  setConfig({ enabled, leadMinutes, ringAtExactStart, soundMode, ringtoneId, volume }) {
    if (typeof enabled === 'boolean') this.enabled = enabled;
    if (typeof leadMinutes === 'number') {
      this.leadMinutes = leadMinutes;
      this.firedKeys.clear();
      this._saveFiredKeys();
    }
    if (typeof ringAtExactStart === 'boolean') {
      this.ringAtExactStart = ringAtExactStart;
    }
    if (ringtoneId) {
      this.ringtoneId = ringtoneId;
      this.soundMode = resolveSoundModeFromRingtone(ringtoneId);
    } else if (soundMode) {
      this.soundMode = soundMode;
      this.ringtoneId = soundMode;
    }
    if (typeof volume === 'number') {
      this.audio.setVolume(volume);
    }
    if (!this.enabled) this.stopAlarm();
    return this.syncTasks(this.tasks);
  }

  previewRingtone(ringtoneId, onAutoStop = () => {}) {
    void this.audio.unlock();
    return this.audio.playRingtone(ringtoneId, {
      onAutoStop,
      maxDurationMs: 8_000,
      isPreview: true,
    });
  }

  stopPreview() {
    this.audio.stop();
  }

  _expandTaskTriggers(task) {
    const triggers = [];
    if (this.leadMinutes > 0) {
      const preTriggerAt = computeTriggerTimestamp(task.dateKey, task.startTime, this.leadMinutes);
      if (preTriggerAt !== null) {
        triggers.push({
          recordId: `${task.id}::pre`,
          taskId: String(task.id),
          stage: 'pre_alarm',
          leadMinutes: this.leadMinutes,
          triggerAt: preTriggerAt,
          dedupeKey: `${task.id}_${task.dateKey}_${task.startTime}_pre_${this.leadMinutes}`,
        });
      }
    }

    if (this.leadMinutes === 0 || this.ringAtExactStart) {
      const exactTriggerAt = computeTriggerTimestamp(task.dateKey, task.startTime, 0);
      if (exactTriggerAt !== null) {
        triggers.push({
          recordId: `${task.id}::exact`,
          taskId: String(task.id),
          stage: 'exact_start',
          leadMinutes: 0,
          triggerAt: exactTriggerAt,
          dedupeKey: `${task.id}_${task.dateKey}_${task.startTime}_exact`,
        });
      }
    }

    return triggers;
  }

  async syncTasks(rawTasks) {
    this.tasks = rawTasks || [];
    const prepared = [];

    for (const t of this.tasks) {
      if (t.completed || !t.startTime) continue;
      const expanded = this._expandTaskTriggers(t);
      for (const entry of expanded) {
        prepared.push({
          id: entry.recordId,
          taskId: entry.taskId,
          dateKey: t.dateKey,
          startTime: t.startTime,
          title: t.title || 'Scheduled Task',
          reason: t.reason || '',
          completed: Boolean(t.completed),
          leadMinutes: entry.leadMinutes,
          stage: entry.stage,
          soundMode: this.soundMode,
          ringtoneId: this.ringtoneId,
          triggerAt: entry.triggerAt,
          notified: this.firedKeys.has(entry.dedupeKey),
        });
      }
    }

    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_TASKS, 'readwrite');
        const store = tx.objectStore(STORE_TASKS);
        store.clear();
        if (this.enabled) {
          prepared.forEach((item) => store.put(item));
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {}

    const worker = this.swRegistration?.active || navigator.serviceWorker?.controller;
    if (worker) {
      worker.postMessage({
        type: 'SYNC_TASKS',
        tasks: this.enabled ? prepared : [],
      });
    }
  }

  _startForegroundTicker() {
    if (this.intervalId) clearInterval(this.intervalId);
    this.intervalId = setInterval(() => this._checkDueNow(), 1_000);
  }

  _checkDueNow() {
    if (!this.enabled || this.nativeManaged) return;
    const now = Date.now();

    for (const task of this.tasks) {
      if (task.completed || !task.startTime) continue;

      const expanded = this._expandTaskTriggers(task);
      for (const entry of expanded) {
        if (this.firedKeys.has(entry.dedupeKey)) continue;

        if (now >= entry.triggerAt && now - entry.triggerAt < 60_000) {
          this.firedKeys.add(entry.dedupeKey);
          this._saveFiredKeys();
          this._fireAlert({
            ...task,
            leadMinutes: entry.leadMinutes,
            stage: entry.stage,
            soundMode: this.soundMode,
            ringtoneId: this.ringtoneId,
          });
        }
      }
    }
  }

  triggerTestAlarm() {
    void this.audio.unlock();
    const isPreAlarmPreview = this.leadMinutes > 0;
    const previewDate = new Date(Date.now() + this.leadMinutes * 60_000);
    const hh = String(previewDate.getHours()).padStart(2, '0');
    const mm = String(previewDate.getMinutes()).padStart(2, '0');
    this._fireAlert({
      id: 'test-alarm',
      dateKey: previewDate.toISOString().slice(0, 10),
      startTime: `${hh}:${mm}`,
      title: 'Coding Sprint (Alarm Preview)',
      reason: isPreAlarmPreview
        ? `Pre-alarm preview (${this.leadMinutes}m before actual start)`
        : 'Actual start-time alarm preview',
      leadMinutes: this.leadMinutes,
      stage: isPreAlarmPreview ? 'pre_alarm' : 'exact_start',
      soundMode: this.soundMode,
      ringtoneId: this.ringtoneId,
      isTest: true,
    });
  }

  /**
   * Triggered when the app launches or focuses via ?ring=1 or SW TRIGGER_ALARM_RING.
   * Starts the loud siren (or marks blocked so UI shows "TAP ANYWHERE TO SOUND ALARM")
   * and displays the full-screen ringing modal without re-firing another OS notification.
   */
  triggerIncomingPushRing(incoming = {}) {
    const alert = {
      id: incoming.id || 'push-alarm',
      dateKey: incoming.dateKey || '',
      startTime: incoming.startTime || '',
      title: incoming.title || 'DayGrid Scheduled Alarm',
      reason: incoming.reason || 'Tap Stop / Dismiss once you are ready.',
      leadMinutes: typeof incoming.leadMinutes === 'number' ? incoming.leadMinutes : 0,
      stage: incoming.stage || (incoming.leadMinutes > 0 ? 'pre_alarm' : 'exact_start'),
      soundMode: 'LOUD_ALARM',
      ringtoneId: this.ringtoneId || 'CRYSTAL_BELL',
      fromPush: true,
    };

    const targetRingtone =
      this.soundMode === 'GENTLE_CHIME' ? 'CRYSTAL_BELL' : this.ringtoneId || 'CRYSTAL_BELL';
    void this.audio.playRingtone(targetRingtone, {
      onAutoStop: () => this.onAlarmStopped(),
      onBlockedChange: (blocked) => this.onAudioBlockedChange(blocked),
      maxDurationMs: 180_000,
      isPreview: false,
    });

    this.onAlertTriggered(alert);
  }

  _fireAlert(alert) {
    const targetRingtone = alert.ringtoneId || this.ringtoneId || alert.soundMode || 'CRYSTAL_BELL';
    void this.audio.playRingtone(targetRingtone, {
      onAutoStop: () => this.onAlarmStopped(),
      onBlockedChange: (blocked) => this.onAudioBlockedChange(blocked),
      maxDurationMs: 180_000,
      isPreview: false,
    });

    if ('Notification' in window && Notification.permission === 'granted') {
      const worker = this.swRegistration?.active || navigator.serviceWorker?.controller;
      if (worker) {
        worker.postMessage({ type: 'SHOW_IMMEDIATE', task: alert });
      } else {
        const heading =
          alert.leadMinutes > 0
            ? `Pre-Alarm (${alert.leadMinutes}m before ${alert.startTime}) · ${alert.title}`
            : `Starts Now (${alert.startTime}) · ${alert.title}`;
        const bodyText = alert.reason
          ? `Why: ${alert.reason}`
          : alert.leadMinutes > 0
            ? `Starts in ${alert.leadMinutes} minutes — get ready now.`
            : 'Your scheduled task starts right now.';
        new Notification(heading, {
          body: bodyText,
          icon: '/icon-192.png',
          requireInteraction: alert.soundMode === 'LOUD_ALARM',
        });
      }
    }

    this.onAlertTriggered(alert);
  }

  stopAlarm() {
    this.audio.stop();
    this.onAlarmStopped();
  }
}
