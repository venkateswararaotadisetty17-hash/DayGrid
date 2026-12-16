import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { CustomRingtoneRecord } from '../lib/ringtones-db';
import { LeadMinutesOption, ScheduleRow } from '../types/schedule';
import {
  clearCongratulatedDate,
  getTaskTriggerTimestamp,
  getTodayKey,
  loadCongratulatedDate,
  saveCongratulatedDate,
  shiftDateKey,
} from './storage';

export const DAYGRID_ALARM_CHANNEL_ID = 'daygrid_alarm_bell_v3';
export const DAYGRID_ALARM_ACTION_TYPE_ID = 'DAYGRID_ALARM_ACTIONS';
export const DAYGRID_MILESTONE_CHANNEL_ID = 'daygrid_milestone_channel_v1';
const DAY_KEY_PREFIX = 'daysheet:day:';
const MAX_CONCURRENT_NATIVE_ALARMS = 64;

interface NativeAlarmPayloadItem {
  id: string;
  requestCode: number;
  taskId: string;
  dateKey: string;
  startTime: string;
  title: string;
  reason: string;
  stage: 'pre_alarm' | 'exact_start';
  leadMinutes: number;
  triggerAtMs: number;
  ringtoneId: string;
  volume: number;
  isTest: boolean;
}

export interface NativeActiveAlarmEvent {
  id: string;
  taskId: string;
  dateKey: string;
  startTime: string;
  title: string;
  reason: string;
  stage: 'pre_alarm' | 'exact_start';
  leadMinutes: number;
  ringtoneId: string;
  isTest: boolean;
}

export interface NativeAlarmPermissionStatus {
  notificationsGranted: boolean;
  displayGranted: boolean;
  exactAlarmGranted: boolean;
  fullScreenGranted: boolean;
  overlayGranted: boolean;
  overlayBannerEnabled: boolean;
}

interface DayGridAlarmPluginInterface {
  getPermissionStatus(): Promise<NativeAlarmPermissionStatus>;
  requestNotificationPermission(): Promise<NativeAlarmPermissionStatus>;
  requestAlarmPermissions(options?: {
    promptExactAlarmSettings?: boolean;
  }): Promise<NativeAlarmPermissionStatus>;
  requestOverlayPermission(): Promise<NativeAlarmPermissionStatus>;
  requestExactAlarmPermission(): Promise<NativeAlarmPermissionStatus>;
  setOverlayBannerEnabled(options: { enabled: boolean }): Promise<NativeAlarmPermissionStatus>;
  syncAlarms(options: {
    alarmEnabled: boolean;
    ringtoneId: string;
    volume: number;
    alarms: NativeAlarmPayloadItem[];
    dailyTasks?: Record<string, Array<{ id: string; done: boolean }>>;
    resetCongratulatedDate?: string;
  }): Promise<{ scheduled: number }>;
  cancelAllAlarms(): Promise<void>;
  scheduleTestAlarm(options: {
    delaySeconds: number;
    ringtoneId: string;
    volume: number;
  }): Promise<{ scheduled: boolean; triggerAtMs: number }>;
  stopActiveAlarm(): Promise<void>;
  getActiveAlarmAndPendingDone(): Promise<{
    activeAlarm?: NativeActiveAlarmEvent;
    pendingDoneTasks?: Array<{ taskId: string; dateKey: string }>;
    congratulatedDate?: string;
    openTodayDateKey?: string;
  }>;
  showMilestoneNotification(options: {
    dateKey: string;
    totalTasks: number;
  }): Promise<{ shown: boolean; alreadyCongratulated: boolean }>;
  clearCongratulatedDate(options: { dateKey: string }): Promise<void>;
  saveCustomRingtone(options: {
    id: string;
    base64Data: string;
  }): Promise<{ saved: boolean }>;
  deleteCustomRingtone(options: { id: string }): Promise<void>;
  addListener(
    eventName: 'nativeAlarmStarted',
    listenerFunc: (payload: NativeActiveAlarmEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'nativeAlarmStopped',
    listenerFunc: () => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'nativeMarkTaskDone',
    listenerFunc: (payload: { taskId: string; dateKey: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'nativeOpenToday',
    listenerFunc: (payload: { dateKey: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'nativeAppResumed',
    listenerFunc: () => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'alarmPermissionsUpdated',
    listenerFunc: (payload: Partial<NativeAlarmPermissionStatus>) => void
  ): Promise<PluginListenerHandle>;
}

const DayGridAlarm = registerPlugin<DayGridAlarmPluginInterface>('DayGridAlarm');

let legacyCancelled = false;
let channelInitPromise: Promise<void> | null = null;
let syncQueue: Promise<unknown> = Promise.resolve();

export async function ensureLocalNotificationAlarmChannel(): Promise<void> {
  if (!isNativeAndroidApp()) return;
  if (channelInitPromise) {
    return channelInitPromise;
  }
  channelInitPromise = (async () => {
    try {
      await LocalNotifications.createChannel({
        id: DAYGRID_ALARM_CHANNEL_ID,
        name: 'DayGrid Urgent Alarms',
        description: 'High-priority heads-up and lock-screen task alarms',
        importance: 5,
        visibility: 1,
        sound: 'daygrid_bell_chime.wav',
        vibration: true,
        lights: true,
        lightColor: '#2563EB',
      });
      await LocalNotifications.registerActionTypes({
        types: [
          {
            id: DAYGRID_ALARM_ACTION_TYPE_ID,
            actions: [
              { id: 'stop', title: 'Stop', destructive: true },
              { id: 'snooze', title: 'Snooze' },
            ],
          },
        ],
      });
    } catch {
      // Ignore if plugin unavailable; native AlarmForegroundService also creates this channel
    }
  })();
  return channelInitPromise;
}

export function buildUrgentLocalAlarmNotification(params: {
  id: number;
  title: string;
  startTime?: string;
  body?: string;
  at?: Date;
}) {
  const timeSuffix = params.startTime ? ` (${params.startTime})` : '';
  return {
    id: params.id,
    channelId: DAYGRID_ALARM_CHANNEL_ID,
    title: `Alarm · ${params.title}${timeSuffix}`,
    body: params.body || `Scheduled for ${params.startTime || 'now'} — tap Stop or Snooze.`,
    ongoing: true,
    autoCancel: false,
    sound: 'daygrid_bell_chime.wav',
    actionTypeId: DAYGRID_ALARM_ACTION_TYPE_ID,
    ...(params.at ? { schedule: { at: params.at, allowWhileIdle: true } } : {}),
  };
}

export interface NativeAlarmSyncResult {
  native: boolean;
  permissionGranted: boolean;
  exactAlarmGranted: boolean;
  scheduled: number;
  cancelled: number;
}

export interface NativeAlarmSyncParams {
  loadDay: (dateKey: string) => ScheduleRow[];
  activeDateKey: string;
  activeRows: ScheduleRow[];
  alarmEnabled: boolean;
  leadMinutes: LeadMinutesOption;
  ringAtExactStart: boolean;
  ringtoneId?: string;
  volume?: number;
  requestPermissionsIfNeeded?: boolean;
}

export interface NativeAlarmListenerCallbacks {
  onAlarmStarted?: (payload: NativeActiveAlarmEvent) => void;
  onAlarmStopped?: () => void;
  onMarkTaskDone?: (payload: { taskId: string; dateKey: string }) => void;
  onOpenToday?: (dateKey: string) => void;
}

export function isNativeCapacitorApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isNativeAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function toNativeAlarmId(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const positive = hash & 0x7fffffff;
  return positive === 0 ? 1 : positive;
}

function collectUpcomingDateKeys(activeDateKey: string): string[] {
  const todayKey = getTodayKey();
  const tomorrowKey = shiftDateKey(todayKey, 1);
  const dateSet = new Set<string>([todayKey, tomorrowKey]);

  if (/^\d{4}-\d{2}-\d{2}$/.test(activeDateKey) && activeDateKey >= todayKey) {
    dateSet.add(activeDateKey);
  }

  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(DAY_KEY_PREFIX)) continue;
      const dKey = key.slice(DAY_KEY_PREFIX.length);
      if (/^\d{4}-\d{2}-\d{2}$/.test(dKey) && dKey >= todayKey) {
        dateSet.add(dKey);
      }
    }
  } catch {
    // Fallback to today + tomorrow + activeDateKey
  }

  return Array.from(dateSet).sort();
}

async function clearLegacyLocalNotificationsOnce(): Promise<void> {
  if (legacyCancelled || !isNativeAndroidApp()) return;
  legacyCancelled = true;
  try {
    await LocalNotifications.cancelAll();
  } catch {
    // Ignore if none pending
  }
}

const EMPTY_PERMISSION_STATUS: NativeAlarmPermissionStatus = {
  notificationsGranted: false,
  displayGranted: false,
  exactAlarmGranted: false,
  fullScreenGranted: false,
  overlayGranted: false,
  overlayBannerEnabled: true,
};

let sharedPermissionStatus: NativeAlarmPermissionStatus = { ...EMPTY_PERMISSION_STATUS };
let hasLoadedPermissionStatus = false;
const permissionSubscribers = new Set<(status: NativeAlarmPermissionStatus) => void>();
let teardownSharedPermissionWatchers: (() => void) | null = null;

function normalizePermissionStatus(
  raw?: Partial<NativeAlarmPermissionStatus> | null
): NativeAlarmPermissionStatus {
  const notificationsGranted = Boolean(raw?.notificationsGranted ?? raw?.displayGranted);
  return {
    notificationsGranted,
    displayGranted: Boolean(raw?.displayGranted ?? notificationsGranted),
    exactAlarmGranted: Boolean(raw?.exactAlarmGranted),
    fullScreenGranted: Boolean(raw?.fullScreenGranted),
    overlayGranted: Boolean(raw?.overlayGranted),
    overlayBannerEnabled:
      typeof raw?.overlayBannerEnabled === 'boolean' ? raw.overlayBannerEnabled : true,
  };
}

function publishPermissionStatus(
  raw?: Partial<NativeAlarmPermissionStatus> | null
): NativeAlarmPermissionStatus {
  const normalized = normalizePermissionStatus(raw);
  sharedPermissionStatus = normalized;
  hasLoadedPermissionStatus = true;
  for (const listener of permissionSubscribers) {
    listener(normalized);
  }
  return normalized;
}

export function getCachedNativeAlarmPermissionStatus(): NativeAlarmPermissionStatus {
  return sharedPermissionStatus;
}

function ensureSharedPermissionWatchers(): void {
  if (teardownSharedPermissionWatchers || !isNativeAndroidApp()) return;

  const handles: PluginListenerHandle[] = [];
  let disposed = false;

  const refreshLive = () => {
    void getNativeAlarmPermissionStatus();
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      refreshLive();
    }
  };

  const handleWindowPermissionsUpdated = (event: Event) => {
    const custom = event as CustomEvent<Partial<NativeAlarmPermissionStatus>> &
      Partial<NativeAlarmPermissionStatus>;
    const payload =
      custom.detail && typeof custom.detail === 'object' ? custom.detail : custom;
    if (
      typeof payload.notificationsGranted === 'boolean' ||
      typeof payload.displayGranted === 'boolean' ||
      typeof payload.overlayGranted === 'boolean'
    ) {
      publishPermissionStatus(payload);
    } else {
      refreshLive();
    }
  };

  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('focus', refreshLive);
  window.addEventListener('alarmPermissionsUpdated', handleWindowPermissionsUpdated);

  void DayGridAlarm.addListener('alarmPermissionsUpdated', (payload) => {
    publishPermissionStatus(payload);
  })
    .then((handle) => {
      if (disposed) {
        void handle.remove().catch(() => undefined);
      } else {
        handles.push(handle);
      }
    })
    .catch(() => undefined);

  void DayGridAlarm.addListener('nativeAppResumed', () => {
    refreshLive();
  })
    .then((handle) => {
      if (disposed) {
        void handle.remove().catch(() => undefined);
      } else {
        handles.push(handle);
      }
    })
    .catch(() => undefined);

  teardownSharedPermissionWatchers = () => {
    disposed = true;
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('focus', refreshLive);
    window.removeEventListener('alarmPermissionsUpdated', handleWindowPermissionsUpdated);
    for (const handle of handles) {
      void handle.remove().catch(() => undefined);
    }
    teardownSharedPermissionWatchers = null;
  };
}

export function subscribeNativeAlarmPermissions(
  listener: (status: NativeAlarmPermissionStatus) => void
): () => void {
  if (!isNativeAndroidApp()) {
    return () => {};
  }
  permissionSubscribers.add(listener);
  ensureSharedPermissionWatchers();
  if (hasLoadedPermissionStatus) {
    listener(sharedPermissionStatus);
  }
  return () => {
    permissionSubscribers.delete(listener);
    if (permissionSubscribers.size === 0 && teardownSharedPermissionWatchers) {
      teardownSharedPermissionWatchers();
    }
  };
}

export async function getNativeAlarmPermissionStatus(): Promise<NativeAlarmPermissionStatus> {
  if (!isNativeAndroidApp()) {
    return { ...EMPTY_PERMISSION_STATUS, overlayBannerEnabled: false };
  }
  try {
    const res = await DayGridAlarm.getPermissionStatus();
    return publishPermissionStatus(res);
  } catch {
    return { ...sharedPermissionStatus };
  }
}

export async function requestNativeNotificationPermission(): Promise<NativeAlarmPermissionStatus> {
  if (!isNativeAndroidApp()) {
    return { ...EMPTY_PERMISSION_STATUS, overlayBannerEnabled: false };
  }
  try {
    const res = await DayGridAlarm.requestNotificationPermission();
    return publishPermissionStatus(res);
  } catch {
    return { ...sharedPermissionStatus };
  }
}

export async function requestNativeAlarmPermissions(options?: {
  promptExactAlarmSettings?: boolean;
}): Promise<NativeAlarmPermissionStatus> {
  if (!isNativeAndroidApp()) {
    return { ...EMPTY_PERMISSION_STATUS, overlayBannerEnabled: false };
  }
  try {
    const res = await DayGridAlarm.requestAlarmPermissions({
      promptExactAlarmSettings: Boolean(options?.promptExactAlarmSettings),
    });
    return publishPermissionStatus(res);
  } catch {
    return { ...sharedPermissionStatus };
  }
}

export async function requestNativeOverlayPermission(): Promise<NativeAlarmPermissionStatus> {
  if (!isNativeAndroidApp()) {
    return { ...EMPTY_PERMISSION_STATUS, overlayBannerEnabled: false };
  }
  try {
    const res = await DayGridAlarm.requestOverlayPermission();
    return publishPermissionStatus(res);
  } catch {
    return { ...sharedPermissionStatus };
  }
}

export async function requestNativeExactAlarmPermission(): Promise<NativeAlarmPermissionStatus> {
  if (!isNativeAndroidApp()) {
    return { ...EMPTY_PERMISSION_STATUS, overlayBannerEnabled: false };
  }
  try {
    const res = await DayGridAlarm.requestExactAlarmPermission();
    return publishPermissionStatus(res);
  } catch {
    return { ...sharedPermissionStatus };
  }
}

export async function checkRequiredNativeAlarmPermissions(): Promise<{
  notificationsGranted: boolean;
  overlayGranted: boolean;
  exactAlarmGranted: boolean;
  fullScreenGranted: boolean;
  allRequiredGranted: boolean;
}> {
  const status = await getNativeAlarmPermissionStatus();
  return {
    notificationsGranted: status.notificationsGranted,
    overlayGranted: status.overlayGranted,
    exactAlarmGranted: status.exactAlarmGranted,
    fullScreenGranted: status.fullScreenGranted,
    allRequiredGranted:
      status.notificationsGranted && status.overlayGranted && status.exactAlarmGranted,
  };
}

export async function setNativeOverlayBannerEnabled(
  enabled: boolean
): Promise<NativeAlarmPermissionStatus> {
  if (!isNativeAndroidApp()) {
    return { ...EMPTY_PERMISSION_STATUS, overlayBannerEnabled: false };
  }
  try {
    const res = await DayGridAlarm.setOverlayBannerEnabled({ enabled });
    return publishPermissionStatus(res);
  } catch {
    return { ...sharedPermissionStatus };
  }
}

export async function cancelAllNativeTaskAlarms(): Promise<number> {
  if (!isNativeAndroidApp()) return 0;
  try {
    await DayGridAlarm.cancelAllAlarms();
    await ensureLocalNotificationAlarmChannel();
    await clearLegacyLocalNotificationsOnce();
    return 1;
  } catch {
    return 0;
  }
}

export async function stopNativeActiveAlarm(): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    await DayGridAlarm.stopActiveAlarm();
  } catch {
    // Non-fatal
  }
}

export function syncNativeTaskAlarms(
  params: NativeAlarmSyncParams
): Promise<NativeAlarmSyncResult> {
  const run = async (): Promise<NativeAlarmSyncResult> => {
    if (!isNativeAndroidApp()) {
      return {
        native: false,
        permissionGranted: false,
        exactAlarmGranted: false,
        scheduled: 0,
        cancelled: 0,
      };
    }

    await ensureLocalNotificationAlarmChannel();
    await clearLegacyLocalNotificationsOnce();

    const perms = params.requestPermissionsIfNeeded
      ? await requestNativeAlarmPermissions({ promptExactAlarmSettings: true })
      : await getNativeAlarmPermissionStatus();

    const ringtoneId = params.ringtoneId || 'CRYSTAL_BELL';
    const volume =
      typeof params.volume === 'number'
        ? Math.max(0.2, Math.min(1.0, params.volume))
        : 1.0;

    if (!params.alarmEnabled) {
      await DayGridAlarm.cancelAllAlarms().catch(() => undefined);
      return {
        native: true,
        permissionGranted: perms.displayGranted,
        exactAlarmGranted: perms.exactAlarmGranted,
        scheduled: 0,
        cancelled: 1,
      };
    }

    const nowMs = Date.now();
    const candidates: NativeAlarmPayloadItem[] = [];
    const dateKeys = collectUpcomingDateKeys(params.activeDateKey);
    const todayKey = getTodayKey();
    const dailyTasks: Record<string, Array<{ id: string; done: boolean }>> = {};

    for (const dKey of dateKeys) {
      const dayRows = dKey === params.activeDateKey ? params.activeRows : params.loadDay(dKey);
      dailyTasks[dKey] = dayRows.map((row) => ({
        id: row.id,
        done: Boolean(row.done),
      }));
      for (const row of dayRows) {
        if (row.done || !row.startTime) continue;
        const taskTitle = row.task.trim() || 'Scheduled Task';
        const reasonText = row.reason.trim();

        if (params.leadMinutes > 0) {
          const preMs = getTaskTriggerTimestamp(dKey, row.startTime, params.leadMinutes);
          if (preMs !== null && preMs > nowMs) {
            const seed = `${row.id}::${dKey}::pre_alarm`;
            candidates.push({
              id: seed,
              requestCode: toNativeAlarmId(seed),
              taskId: row.id,
              dateKey: dKey,
              startTime: row.startTime,
              title: taskTitle,
              reason: reasonText,
              stage: 'pre_alarm',
              leadMinutes: params.leadMinutes,
              triggerAtMs: preMs,
              ringtoneId,
              volume,
              isTest: false,
            });
          }
        }

        if (params.leadMinutes === 0 || params.ringAtExactStart) {
          const exactMs = getTaskTriggerTimestamp(dKey, row.startTime, 0);
          if (exactMs !== null && exactMs > nowMs) {
            const seed = `${row.id}::${dKey}::exact_start`;
            candidates.push({
              id: seed,
              requestCode: toNativeAlarmId(seed),
              taskId: row.id,
              dateKey: dKey,
              startTime: row.startTime,
              title: taskTitle,
              reason: reasonText,
              stage: 'exact_start',
              leadMinutes: 0,
              triggerAtMs: exactMs,
              ringtoneId,
              volume,
              isTest: false,
            });
          }
        }
      }
    }

    candidates.sort((a, b) => a.triggerAtMs - b.triggerAtMs);
    const limited = candidates.slice(0, MAX_CONCURRENT_NATIVE_ALARMS);

    const todaySnapshot = dailyTasks[todayKey] || [];
    const todayIncomplete =
      todaySnapshot.length === 0 || todaySnapshot.some((item) => !item.done);
    if (todayIncomplete && loadCongratulatedDate() === todayKey) {
      clearCongratulatedDate(todayKey);
    }

    try {
      const res = await DayGridAlarm.syncAlarms({
        alarmEnabled: params.alarmEnabled,
        ringtoneId,
        volume,
        alarms: limited,
        dailyTasks,
        resetCongratulatedDate: todayIncomplete ? todayKey : undefined,
      });
      return {
        native: true,
        permissionGranted: perms.displayGranted,
        exactAlarmGranted: perms.exactAlarmGranted,
        scheduled: res.scheduled ?? limited.length,
        cancelled: 0,
      };
    } catch {
      return {
        native: true,
        permissionGranted: perms.displayGranted,
        exactAlarmGranted: perms.exactAlarmGranted,
        scheduled: 0,
        cancelled: 0,
      };
    }
  };

  const next = syncQueue.then(run, run);
  syncQueue = next.catch(() => undefined);
  return next;
}

export async function scheduleNativeTestAlarm(
  delaySeconds = 3,
  ringtoneId = 'CRYSTAL_BELL',
  volume = 1.0
): Promise<boolean> {
  if (!isNativeAndroidApp()) return false;

  await ensureLocalNotificationAlarmChannel();
  const perms = await requestNativeAlarmPermissions({ promptExactAlarmSettings: true });
  if (!perms.displayGranted) return false;

  try {
    const res = await DayGridAlarm.scheduleTestAlarm({
      delaySeconds: Math.max(1, delaySeconds),
      ringtoneId,
      volume: Math.max(0.2, Math.min(1.0, volume)),
    });
    return Boolean(res.scheduled);
  } catch {
    return false;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode ringtone audio.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read audio blob.'));
    reader.readAsDataURL(blob);
  });
}

export async function syncCustomRingtoneToNative(
  record: CustomRingtoneRecord
): Promise<boolean> {
  if (!isNativeAndroidApp() || !record?.id || !record?.blob) return false;
  try {
    const base64Data = await blobToBase64(record.blob);
    const res = await DayGridAlarm.saveCustomRingtone({
      id: record.id,
      base64Data,
    });
    return Boolean(res.saved);
  } catch {
    return false;
  }
}

export async function deleteCustomRingtoneFromNative(id: string): Promise<void> {
  if (!isNativeAndroidApp() || !id) return;
  try {
    await DayGridAlarm.deleteCustomRingtone({ id });
  } catch {
    // Non-fatal
  }
}

export async function triggerNativeMilestoneNotification(
  dateKey: string,
  totalTasks: number
): Promise<boolean> {
  if (!isNativeAndroidApp() || totalTasks <= 0) return false;
  try {
    const res = await DayGridAlarm.showMilestoneNotification({
      dateKey,
      totalTasks,
    });
    return Boolean(res.shown);
  } catch {
    return false;
  }
}

export async function clearNativeCongratulatedDate(dateKey: string): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    await DayGridAlarm.clearCongratulatedDate({ dateKey });
  } catch {
    // Non-fatal
  }
}

export async function reconcileNativeAlarmState(
  callbacks: NativeAlarmListenerCallbacks
): Promise<Array<{ taskId: string; dateKey: string }>> {
  if (!isNativeAndroidApp()) return [];
  const handledDone: Array<{ taskId: string; dateKey: string }> = [];
  try {
    const res = await DayGridAlarm.getActiveAlarmAndPendingDone();
    if (res.congratulatedDate) {
      saveCongratulatedDate(res.congratulatedDate);
    }
    if (Array.isArray(res.pendingDoneTasks)) {
      for (const item of res.pendingDoneTasks) {
        if (item?.taskId && item?.dateKey) {
          handledDone.push({ taskId: item.taskId, dateKey: item.dateKey });
          callbacks.onMarkTaskDone?.({ taskId: item.taskId, dateKey: item.dateKey });
        }
      }
    }
    if (res.openTodayDateKey) {
      callbacks.onOpenToday?.(res.openTodayDateKey);
    }
    if (res.activeAlarm) {
      callbacks.onAlarmStarted?.(res.activeAlarm);
    }
  } catch {
    // Non-fatal
  }
  return handledDone;
}

export async function registerNativeAlarmListeners(
  callbacks: NativeAlarmListenerCallbacks
): Promise<() => void> {
  if (!isNativeAndroidApp()) {
    return () => {};
  }

  await ensureLocalNotificationAlarmChannel();

  const handles: PluginListenerHandle[] = [];
  try {
    const localActionHandle = await LocalNotifications.addListener(
      'localNotificationActionPerformed',
      (action) => {
        if (action.actionId === 'stop' || action.actionId === 'snooze') {
          void stopNativeActiveAlarm();
          callbacks.onAlarmStopped?.();
        }
      }
    );
    handles.push(localActionHandle);

    const startHandle = await DayGridAlarm.addListener(
      'nativeAlarmStarted',
      (payload) => {
        callbacks.onAlarmStarted?.(payload);
      }
    );
    handles.push(startHandle);

    const stopHandle = await DayGridAlarm.addListener('nativeAlarmStopped', () => {
      callbacks.onAlarmStopped?.();
    });
    handles.push(stopHandle);

    const doneHandle = await DayGridAlarm.addListener(
      'nativeMarkTaskDone',
      (payload) => {
        if (payload?.taskId && payload?.dateKey) {
          void reconcileNativeAlarmState(callbacks).then((handled) => {
            const alreadyHandled = handled.some(
              (item) => item.taskId === payload.taskId && item.dateKey === payload.dateKey
            );
            if (!alreadyHandled) {
              callbacks.onMarkTaskDone?.(payload);
            }
          });
        }
      }
    );
    handles.push(doneHandle);

    const openTodayHandle = await DayGridAlarm.addListener(
      'nativeOpenToday',
      (payload) => {
        callbacks.onOpenToday?.(payload?.dateKey || getTodayKey());
      }
    );
    handles.push(openTodayHandle);

    const resumedHandle = await DayGridAlarm.addListener(
      'nativeAppResumed',
      () => {
        void reconcileNativeAlarmState(callbacks);
      }
    );
    handles.push(resumedHandle);
  } catch {
    // Ignore listener setup errors outside native runtime
  }

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      void reconcileNativeAlarmState(callbacks);
    }
  };
  const handleFocus = () => {
    void reconcileNativeAlarmState(callbacks);
  };
  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('focus', handleFocus);
  await reconcileNativeAlarmState(callbacks);

  return () => {
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('focus', handleFocus);
    for (const handle of handles) {
      void handle.remove().catch(() => undefined);
    }
  };
}
