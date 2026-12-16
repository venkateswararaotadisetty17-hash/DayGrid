import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import { AlarmPermissionOnboardingModal } from './components/AlarmPermissionOnboardingModal';
import { AlarmRingingModal } from './components/AlarmRingingModal';
import { AlarmSettingsModal, AlarmSettingsTab } from './components/AlarmSettingsModal';
import { AnalyticsHeader } from './components/AnalyticsHeader';
import { CompletionCelebration } from './components/CompletionCelebration';
import { DateToolbar } from './components/DateToolbar';
import { MobileBottomNav } from './components/MobileBottomNav';
import { MonthlyOverviewModal } from './components/MonthlyOverviewModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PreAlarmTimerBar } from './components/PreAlarmTimerBar';
import { ScheduleGrid } from './components/ScheduleGrid';
import { ToastNotice } from './components/ToastNotice';
import {
  NotificationManager,
  NotificationTaskInput,
  computeTriggerTimestamp,
} from './lib/notifications.js';
import {
  CustomRingtoneRecord,
  deleteCustomRingtone,
  listCustomRingtones,
  renameCustomRingtone,
  saveCustomRingtone,
} from './lib/ringtones-db';
import {
  PushSyncStatus,
  buildUpcomingBackendAlarms,
  detectInAppBrowser,
  sendTestPushNotification,
  syncAlarmsToBackend,
  syncPushSubscription,
  unsubscribeFromBackgroundPush,
} from './utils/webPushClient';
import {
  cancelAllNativeTaskAlarms,
  clearNativeCongratulatedDate,
  deleteCustomRingtoneFromNative,
  getNativeAlarmPermissionStatus,
  isNativeCapacitorApp,
  registerNativeAlarmListeners,
  requestNativeAlarmPermissions,
  requestNativeExactAlarmPermission,
  requestNativeNotificationPermission,
  requestNativeOverlayPermission,
  scheduleNativeTestAlarm,
  setNativeOverlayBannerEnabled,
  stopNativeActiveAlarm,
  subscribeNativeAlarmPermissions,
  syncCustomRingtoneToNative,
  syncNativeTaskAlarms,
  triggerNativeMilestoneNotification,
} from './utils/capacitorNativeAlarm';
import {
  ActiveAlarmAlert,
  CategoryOption,
  DEFAULT_RINGTONES,
  EditableColumnKey,
  LeadMinutesOption,
  NextAlarmPreview,
  ScheduleRow,
  StatusFilter,
  ToastNoticeState,
} from './types/schedule';
import { playCelebrationChime } from './utils/celebrationSound';
import { AppUpdateInfo, checkForAppUpdate } from './utils/appUpdater';
import {
  clearCongratulatedDate,
  cloneRowsUnchecked,
  computeCurrentStreak,
  computeMonthlyStats,
  createRowId,
  ensureInitialized,
  exportBackupToJSON,
  exportScheduleToCSV,
  formatAlarmLeadPreview,
  formatShortHumanDate,
  formatTime12h,
  getTodayKey,
  importBackupFromJSON,
  loadAlarmVolume,
  loadCongratulatedDate,
  loadDaySchedule,
  loadLeadMinutes,
  loadNotificationsEnabled,
  loadRingAtExactStart,
  loadRingtoneId,
  loadSavedTheme,
  saveAlarmVolume,
  saveCongratulatedDate,
  saveDaySchedule,
  saveDefaultTemplate,
  saveLeadMinutes,
  saveNotificationsEnabled,
  saveRingAtExactStart,
  saveRingtoneId,
  saveTheme,
  shiftDateKey,
  suggestNextTimeRange,
} from './utils/storage';

// Initialize default template & migrate any legacy schedules on first load
ensureInitialized();

function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadSavedTheme());
  const [dateKey, setDateKey] = useState<string>(() => getTodayKey());
  const [rows, setRows] = useState<ScheduleRow[]>(() => loadDaySchedule(getTodayKey()));
  const [storageVersion, setStorageVersion] = useState(0);

  // Offline Notification & Alarm Manager state
  const [alarmEnabled, setAlarmEnabled] = useState<boolean>(() => loadNotificationsEnabled());
  const [leadMinutes, setLeadMinutes] = useState<LeadMinutesOption>(() => loadLeadMinutes());
  const [ringAtExactStart, setRingAtExactStart] = useState<boolean>(() => loadRingAtExactStart());
  const [activeRingtoneId, setActiveRingtoneId] = useState<string>(() => loadRingtoneId());
  const [alarmVolume, setAlarmVolume] = useState<number>(() => loadAlarmVolume());
  const [customRingtones, setCustomRingtones] = useState<CustomRingtoneRecord[]>([]);
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getNotificationPermission());
  const [activeAlarm, setActiveAlarm] = useState<ActiveAlarmAlert | null>(null);
  const [audioBlocked, setAudioBlocked] = useState<boolean>(false);
  const [pushStatus, setPushStatus] = useState<PushSyncStatus | 'idle' | 'syncing'>('idle');
  const [pushStatusError, setPushStatusError] = useState<string | null>(null);
  const [isSendingTestPush, setIsSendingTestPush] = useState(false);
  const isNativeApp = useMemo(() => isNativeCapacitorApp(), []);
  const [nativeNotificationsGranted, setNativeNotificationsGranted] = useState(false);
  const [overlayGranted, setOverlayGranted] = useState(false);
  const [exactAlarmGranted, setExactAlarmGranted] = useState(false);
  const [overlayBannerEnabled, setOverlayBannerEnabled] = useState(true);
  const [isAlarmOnboardingOpen, setIsAlarmOnboardingOpen] = useState(false);
  const onboardingDismissedRef = useRef(false);
  const hasPromptedNativeNotificationRef = useRef(false);
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateInfo | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const inAppBrowser = useMemo(() => detectInAppBrowser(), []);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const [celebrationBurstNonce, setCelebrationBurstNonce] = useState(0);
  const [dismissedCelebrationDates, setDismissedCelebrationDates] = useState<Record<string, boolean>>({});
  const prevCompletionRef = useRef<{ dateKey: string; isComplete: boolean } | null>(null);

  // Modals
  const [isAlarmSettingsOpen, setIsAlarmSettingsOpen] = useState(false);
  const [alarmSettingsTab, setAlarmSettingsTab] = useState<AlarmSettingsTab>('ringtones');
  const [isMonthlyOverviewOpen, setIsMonthlyOverviewOpen] = useState(false);

  // Client-side filters
  const [showFilterBar, setShowFilterBar] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryOption | 'All'>('All');

  // Focus request after row insertion
  const [focusRowRequest, setFocusRowRequest] = useState<{
    rowId: string;
    col: EditableColumnKey;
    nonce: number;
  } | null>(null);

  // Toast with optional Undo
  const [toast, setToast] = useState<ToastNoticeState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback(
    (
      message: string,
      options?: {
        tone?: 'neutral' | 'success' | 'error';
        undoLabel?: string;
        onUndo?: () => void;
      }
    ) => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({
        id: Date.now(),
        message,
        tone: options?.tone ?? 'neutral',
        undoLabel: options?.undoLabel,
        onUndo: options?.onUndo,
      });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 4500);
    },
    []
  );

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(null);
  }, []);

  const focusAndHighlightTask = useCallback((targetDateKey: string, targetRowId: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDateKey) || !targetRowId) return;
    setDateKey(targetDateKey);
    setRows(loadDaySchedule(targetDateKey));
    setSearchQuery('');
    setStatusFilter('all');
    setCategoryFilter('All');
    setHighlightedRowId(targetRowId);
    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedRowId((curr) => (curr === targetRowId ? null : curr));
    }, 5500);
  }, []);

  // Build upcoming task payload (today + tomorrow) for NotificationManager
  const buildManagerTasks = useCallback(
    (activeDate: string, activeRows: ScheduleRow[]): NotificationTaskInput[] => {
      const todayKey = getTodayKey();
      const tomorrowKey = shiftDateKey(todayKey, 1);
      const dateList = Array.from(new Set([todayKey, tomorrowKey, activeDate]));
      const collected: NotificationTaskInput[] = [];

      for (const dKey of dateList) {
        const list = dKey === activeDate ? activeRows : loadDaySchedule(dKey);
        for (const row of list) {
          if (!row.startTime) continue;
          collected.push({
            id: row.id,
            dateKey: dKey,
            startTime: row.startTime,
            title: row.task.trim() || 'Scheduled Task',
            reason: row.reason.trim(),
            completed: row.done,
          });
        }
      }
      return collected;
    },
    []
  );

  // Refs for stable NotificationManager callbacks
  const dateKeyRef = useRef(dateKey);
  dateKeyRef.current = dateKey;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const managerRef = useRef<NotificationManager | null>(null);

  const markTaskDoneById = useCallback(
    (targetDateKey: string | undefined, taskId: string) => {
      const resolvedDate =
        targetDateKey && /^\d{4}-\d{2}-\d{2}$/.test(targetDateKey)
          ? targetDateKey
          : dateKeyRef.current;
      const stored = loadDaySchedule(resolvedDate);
      const baseRows =
        stored.some((r) => r.id === taskId) || resolvedDate !== dateKeyRef.current
          ? stored
          : rowsRef.current;
      const updated = baseRows.map((r) => (r.id === taskId ? { ...r, done: true } : r));
      saveDaySchedule(resolvedDate, updated);
      setStorageVersion((v) => v + 1);
      if (resolvedDate === dateKeyRef.current) {
        rowsRef.current = updated;
        setRows(updated);
      }
      showToast('Task marked complete.', { tone: 'success' });
    },
    [showToast]
  );

  // Initialize NotificationManager once on mount
  useEffect(() => {
    const manager = new NotificationManager({
      onAlertTriggered: (alert) => {
        setIsAlarmSettingsOpen(false);
        setActiveAlarm(alert);
      },
      onAlarmStopped: () => {
        setActiveAlarm(null);
        setAudioBlocked(false);
      },
      onAudioBlockedChange: (blocked) => {
        setAudioBlocked(blocked);
      },
      onMarkDoneFromNotification: (taskId, targetDateKey) => {
        if (!taskId || taskId === 'test-alarm') return;
        markTaskDoneById(targetDateKey, taskId);
      },
      onFocusTask: (taskId, targetDateKey) => {
        if (taskId && targetDateKey) {
          focusAndHighlightTask(targetDateKey, taskId);
        }
      },
    });

    manager.enabled = alarmEnabled;
    manager.nativeManaged = isNativeApp;
    manager.leadMinutes = leadMinutes;
    manager.ringAtExactStart = ringAtExactStart;
    manager.ringtoneId = activeRingtoneId;
    manager.audio.setVolume(alarmVolume);
    manager.soundMode =
      activeRingtoneId === 'GENTLE_CHIME' || activeRingtoneId === 'SOFT_ZEN'
        ? 'GENTLE_CHIME'
        : 'LOUD_ALARM';
    managerRef.current = manager;

    const handleRingQueryParam = () => {
      try {
        const url = new URL(window.location.href);
        if (url.searchParams.get('ring') === '1') {
          const alarmId = url.searchParams.get('alarmId') || 'push-alarm';
          url.searchParams.delete('ring');
          url.searchParams.delete('alarmId');
          window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
          manager.triggerIncomingPushRing({
            id: alarmId,
            title: 'DayGrid Scheduled Alarm',
            reason: 'Triggered from lock-screen notification — tap Stop / Dismiss when ready.',
          });
        }
      } catch {
        // Ignore URL parsing errors
      }
    };

    let isMounted = true;
    let cleanupNativeListeners: (() => void) | null = null;
    const nativeListenersReady = isNativeApp
      ? registerNativeAlarmListeners({
          onAlarmStarted: (payload) => {
            // Silence WebView Web Audio so native AlarmForegroundService USAGE_ALARM MediaPlayer plays cleanly with zero echo
            manager.audio.stop();
            setAudioBlocked(false);
            setIsAlarmSettingsOpen(false);
            setIsAlarmOnboardingOpen(false);
            if (payload.taskId && payload.taskId !== 'test-alarm' && payload.dateKey) {
              focusAndHighlightTask(payload.dateKey, payload.taskId);
            }
            setActiveAlarm({
              id: payload.taskId || payload.id || 'native-alarm',
              dateKey: payload.dateKey || dateKeyRef.current,
              startTime: payload.startTime || '',
              title: payload.title || 'DayGrid Scheduled Alarm',
              reason: payload.reason || 'Ringing on Android Alarm audio stream — tap Stop / Dismiss when ready.',
              leadMinutes: payload.leadMinutes || 0,
              stage: payload.stage || (payload.leadMinutes > 0 ? 'pre_alarm' : 'exact_start'),
              soundMode:
                payload.ringtoneId === 'GENTLE_CHIME' || payload.ringtoneId === 'SOFT_ZEN'
                  ? 'GENTLE_CHIME'
                  : 'LOUD_ALARM',
              ringtoneId: payload.ringtoneId || manager.ringtoneId,
              isTest: Boolean(payload.isTest),
              fromPush: true,
            });
          },
          onAlarmStopped: () => {
            manager.audio.stop();
            setAudioBlocked(false);
            setActiveAlarm(null);
          },
          onMarkTaskDone: ({ taskId, dateKey: targetDateKey }) => {
            manager.audio.stop();
            setAudioBlocked(false);
            setActiveAlarm(null);
            if (taskId && taskId !== 'test-alarm') {
              markTaskDoneById(targetDateKey, taskId);
            }
          },
          onOpenToday: (targetDateKey) => {
            const resolvedToday = targetDateKey && /^\d{4}-\d{2}-\d{2}$/.test(targetDateKey)
              ? targetDateKey
              : getTodayKey();
            setIsAlarmSettingsOpen(false);
            setIsMonthlyOverviewOpen(false);
            setDateKey(resolvedToday);
            setRows(loadDaySchedule(resolvedToday));
            setSearchQuery('');
            setStatusFilter('all');
            setCategoryFilter('All');
          },
        }).then((dispose) => {
          if (!isMounted) {
            dispose();
          } else {
            cleanupNativeListeners = dispose;
          }
        })
      : Promise.resolve();

    void manager.init().then(async () => {
      await nativeListenersReady;
      await manager.syncTasks(buildManagerTasks(dateKeyRef.current, rowsRef.current));
      handleRingQueryParam();

      if (isNativeApp) {
        const perms = await getNativeAlarmPermissionStatus();
        setNativeNotificationsGranted(perms.notificationsGranted);
        setOverlayGranted(perms.overlayGranted);
        setExactAlarmGranted(perms.exactAlarmGranted);
        setOverlayBannerEnabled(perms.overlayBannerEnabled);
        setNotificationPermission(perms.notificationsGranted ? 'granted' : 'default');

        if (
          (!perms.notificationsGranted || !perms.overlayGranted || !perms.exactAlarmGranted) &&
          !onboardingDismissedRef.current
        ) {
          setIsAlarmOnboardingOpen(true);
        }

        if (alarmEnabled && perms.notificationsGranted) {
          void syncNativeTaskAlarms({
            loadDay: loadDaySchedule,
            activeDateKey: dateKeyRef.current,
            activeRows: rowsRef.current,
            alarmEnabled: manager.enabled,
            leadMinutes: manager.leadMinutes as LeadMinutesOption,
            ringAtExactStart: manager.ringAtExactStart,
            ringtoneId: manager.ringtoneId,
            volume: alarmVolume,
          });
        }
        return;
      }

      // Auto-sync PushSubscription on load when permission is already granted (web browser only)
      if (
        alarmEnabled &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted' &&
        !inAppBrowser.isInAppBrowser
      ) {
        setPushStatus('syncing');
        const result = await syncPushSubscription({ requestPermission: false });
        setPushStatus(result.status);
        setPushStatusError(result.error || null);
        if (result.status === 'subscribed') {
          const upcoming = buildUpcomingBackendAlarms(
            loadDaySchedule,
            dateKeyRef.current,
            rowsRef.current,
            manager.leadMinutes as LeadMinutesOption,
            manager.enabled,
            manager.ringAtExactStart
          );
          void syncAlarmsToBackend(upcoming);
        }
      } else if (inAppBrowser.isInAppBrowser) {
        setPushStatus('in-app-browser');
        setPushStatusError(inAppBrowser.guidance);
      } else if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
        setPushStatus('denied');
        setPushStatusError(
          'Notifications are blocked in browser settings. Allow notifications in the address bar site settings.'
        );
      }
    });

    // Unlock Web Audio + HTML5 <audio> on the very first tap/click/keydown anywhere
    const handleUnlockGesture = () => {
      if (!manager.audio.isUnlocked || manager.audio.isAudioBlocked) {
        void manager.audio.unlock();
      }
    };
    window.addEventListener('pointerdown', handleUnlockGesture, { passive: true });
    window.addEventListener('touchstart', handleUnlockGesture, { passive: true });
    window.addEventListener('keydown', handleUnlockGesture, { passive: true });
    window.addEventListener('focus', handleRingQueryParam);
    window.addEventListener('popstate', handleRingQueryParam);

    // Live 1-second countdown ticker for Pre-Alarm Timer bar & Ringing modal
    const clockTimer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);

    return () => {
      isMounted = false;
      window.removeEventListener('pointerdown', handleUnlockGesture);
      window.removeEventListener('touchstart', handleUnlockGesture);
      window.removeEventListener('keydown', handleUnlockGesture);
      window.removeEventListener('focus', handleRingQueryParam);
      window.removeEventListener('popstate', handleRingQueryParam);
      window.clearInterval(clockTimer);
      if (cleanupNativeListeners) {
        cleanupNativeListeners();
      }
      manager.destroy();
      managerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load saved custom uploaded ringtones from IndexedDB on mount
  useEffect(() => {
    let active = true;
    void listCustomRingtones().then((items) => {
      if (!active) return;
      setCustomRingtones(items);
      if (isNativeApp) {
        for (const item of items) {
          void syncCustomRingtoneToNative(item);
        }
      }
      setActiveRingtoneId((curr) => {
        if (curr.startsWith('custom:') && !items.some((r) => r.id === curr)) {
          return 'CRYSTAL_BELL';
        }
        return curr;
      });
    });
    return () => {
      active = false;
    };
  }, [isNativeApp]);

  // Resolve display name of the active ringtone
  const activeRingtoneName = useMemo(() => {
    if (activeRingtoneId.startsWith('custom:')) {
      const found = customRingtones.find((r) => r.id === activeRingtoneId);
      if (found) return found.name;
    }
    const builtin = DEFAULT_RINGTONES.find((r) => r.id === activeRingtoneId);
    return builtin ? builtin.name : DEFAULT_RINGTONES[0].name;
  }, [activeRingtoneId, customRingtones]);

  // Persist alarm preferences & sync tasks to NotificationManager (IndexedDB + sw.js)
  useEffect(() => {
    saveNotificationsEnabled(alarmEnabled);
    saveLeadMinutes(leadMinutes);
    saveRingAtExactStart(ringAtExactStart);
    saveRingtoneId(activeRingtoneId);
    saveAlarmVolume(alarmVolume);

    const manager = managerRef.current;
    if (!manager) return;

    const derivedSoundMode =
      activeRingtoneId === 'GENTLE_CHIME' || activeRingtoneId === 'SOFT_ZEN'
        ? 'GENTLE_CHIME'
        : 'LOUD_ALARM';
    manager.enabled = alarmEnabled;
    manager.ringAtExactStart = ringAtExactStart;
    manager.ringtoneId = activeRingtoneId;
    manager.soundMode = derivedSoundMode;
    manager.audio.setVolume(alarmVolume);
    if (manager.leadMinutes !== leadMinutes) {
      void manager.setConfig({
        enabled: alarmEnabled,
        leadMinutes,
        ringAtExactStart,
        ringtoneId: activeRingtoneId,
        volume: alarmVolume,
      });
    }
    const tasks = buildManagerTasks(dateKey, rows);
    void manager.syncTasks(tasks);

    // Native Capacitor Android: schedule/reconcile exact AlarmManager notifications
    if (isNativeApp) {
      const nativeTimer = window.setTimeout(() => {
        void syncNativeTaskAlarms({
          loadDay: loadDaySchedule,
          activeDateKey: dateKey,
          activeRows: rows,
          alarmEnabled,
          leadMinutes,
          ringAtExactStart,
          ringtoneId: activeRingtoneId,
          volume: alarmVolume,
        });
      }, 350);
      return () => window.clearTimeout(nativeTimer);
    }

    // Debounced sync of upcoming alarms to backend Web Push scheduler (web browser only)
    if (
      alarmEnabled &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted' &&
      !inAppBrowser.isInAppBrowser
    ) {
      const syncTimer = window.setTimeout(() => {
        const upcoming = buildUpcomingBackendAlarms(
          loadDaySchedule,
          dateKey,
          rows,
          leadMinutes,
          alarmEnabled,
          ringAtExactStart
        );
        void syncAlarmsToBackend(upcoming);
      }, 600);
      return () => window.clearTimeout(syncTimer);
    }
    return undefined;
  }, [
    alarmEnabled,
    leadMinutes,
    ringAtExactStart,
    activeRingtoneId,
    alarmVolume,
    dateKey,
    rows,
    storageVersion,
    buildManagerTasks,
    inAppBrowser.isInAppBrowser,
    isNativeApp,
  ]);

  // Silently check GitHub Releases for a newer Android APK when running inside Capacitor
  useEffect(() => {
    if (!isNativeApp) return;
    let active = true;
    void checkForAppUpdate().then((info) => {
      if (active && info) {
        setAvailableUpdate(info);
      }
    });
    return () => {
      active = false;
    };
  }, [isNativeApp]);

  // Subscribe to shared live native alarm permissions (updated on resume, visibilitychange, and plugin calls)
  useEffect(() => {
    if (!isNativeApp) return undefined;
    return subscribeNativeAlarmPermissions((perms) => {
      setNativeNotificationsGranted(perms.notificationsGranted);
      setOverlayGranted(perms.overlayGranted);
      setExactAlarmGranted(perms.exactAlarmGranted);
      setOverlayBannerEnabled(perms.overlayBannerEnabled);
      setNotificationPermission(
        perms.notificationsGranted
          ? 'granted'
          : hasPromptedNativeNotificationRef.current
            ? 'denied'
            : 'default'
      );
    });
  }, [isNativeApp]);

  // Refresh permission state whenever settings open or app regains focus
  useEffect(() => {
    const refreshPermissions = () => {
      if (isNativeApp) {
        void getNativeAlarmPermissionStatus();
      } else {
        setNotificationPermission(getNotificationPermission());
      }
    };

    if (isAlarmSettingsOpen || isAlarmOnboardingOpen) {
      refreshPermissions();
      setNowMs(Date.now());
      window.addEventListener('focus', refreshPermissions);
      return () => window.removeEventListener('focus', refreshPermissions);
    }
    return undefined;
  }, [isAlarmOnboardingOpen, isAlarmSettingsOpen, isNativeApp]);

  // Sync dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveTheme(theme);
  }, [theme]);

  const persistDay = useCallback((targetDateKey: string, nextRows: ScheduleRow[]) => {
    saveDaySchedule(targetDateKey, nextRows);
    setStorageVersion((v) => v + 1);
  }, []);

  const commitRows = useCallback(
    (targetDateKey: string, updater: (prev: ScheduleRow[]) => ScheduleRow[]) => {
      setRows((prev) => {
        const next = updater(prev);
        persistDay(targetDateKey, next);
        return next;
      });
    },
    [persistDay]
  );

  const handleChangeDate = useCallback((nextDateKey: string) => {
    setDateKey(nextDateKey);
    setRows(loadDaySchedule(nextDateKey));
    setSearchQuery('');
    setStatusFilter('all');
    setCategoryFilter('All');
    setFocusRowRequest(null);
  }, []);

  const handleToggleDone = useCallback(
    (rowId: string) => {
      commitRows(dateKey, (prev) =>
        prev.map((row) => (row.id === rowId ? { ...row, done: !row.done } : row))
      );
      setActiveAlarm((curr) => {
        if (curr && curr.id === rowId) {
          managerRef.current?.stopAlarm();
          void stopNativeActiveAlarm();
          return null;
        }
        return curr;
      });
    },
    [commitRows, dateKey]
  );

  const handleUpdateCell = useCallback(
    <K extends keyof ScheduleRow>(rowId: string, field: K, value: ScheduleRow[K]) => {
      commitRows(dateKey, (prev) => {
        const next = prev.map((row) => (row.id === rowId ? { ...row, [field]: value } : row));
        if (isNativeApp && alarmEnabled && field === 'startTime' && value) {
          void syncNativeTaskAlarms({
            loadDay: loadDaySchedule,
            activeDateKey: dateKey,
            activeRows: next,
            alarmEnabled,
            leadMinutes,
            ringAtExactStart,
            ringtoneId: activeRingtoneId,
            volume: alarmVolume,
            requestPermissionsIfNeeded: true,
          }).then((res) => {
            if (res.native) {
              setNotificationPermission(res.permissionGranted ? 'granted' : 'denied');
            }
          });
        }
        return next;
      });
    },
    [
      activeRingtoneId,
      alarmEnabled,
      alarmVolume,
      commitRows,
      dateKey,
      isNativeApp,
      leadMinutes,
      ringAtExactStart,
    ]
  );

  const handleAddRow = useCallback(
    (focusCol: EditableColumnKey = 'task') => {
      const newId = createRowId();
      commitRows(dateKey, (prev) => {
        const range = suggestNextTimeRange(prev);
        const newRow: ScheduleRow = {
          id: newId,
          done: false,
          startTime: range.startTime,
          endTime: range.endTime,
          task: '',
          category: 'Routine',
          reason: '',
        };
        return [...prev, newRow];
      });
      setSearchQuery('');
      setStatusFilter('all');
      setCategoryFilter('All');
      setFocusRowRequest({ rowId: newId, col: focusCol, nonce: Date.now() });
    },
    [commitRows, dateKey]
  );

  const handleDeleteRow = useCallback(
    (rowId: string) => {
      const removedIndex = rows.findIndex((r) => r.id === rowId);
      if (removedIndex === -1) return;
      const removedRow = rows[removedIndex];
      const activeDate = dateKey;

      commitRows(activeDate, (prev) => prev.filter((r) => r.id !== rowId));

      showToast(
        removedRow.task.trim() ? `Deleted "${removedRow.task.trim()}"` : 'Row deleted',
        {
          undoLabel: 'Undo',
          onUndo: () => {
            const currentStored = loadDaySchedule(activeDate);
            const restored = [...currentStored];
            const insertAt = Math.min(removedIndex, restored.length);
            restored.splice(insertAt, 0, removedRow);
            persistDay(activeDate, restored);
            setDateKey((curr) => {
              if (curr === activeDate) {
                setRows(restored);
              }
              return curr;
            });
          },
        }
      );
    },
    [commitRows, dateKey, persistDay, rows, showToast]
  );

  const handleMoveRow = useCallback(
    (fromIndex: number, toIndex: number) => {
      commitRows(dateKey, (prev) => {
        if (
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= prev.length ||
          toIndex >= prev.length ||
          fromIndex === toIndex
        ) {
          return prev;
        }
        const next = [...prev];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        return next;
      });
    },
    [commitRows, dateKey]
  );

  const handleCopyYesterday = useCallback(() => {
    const prevDateKey = shiftDateKey(dateKey, -1);
    const yesterdayRows = loadDaySchedule(prevDateKey);

    if (yesterdayRows.length === 0) {
      showToast(`No schedule found for ${prevDateKey}.`, { tone: 'error' });
      return;
    }

    const previousSnapshot = rows;
    const activeDate = dateKey;
    const cloned = cloneRowsUnchecked(yesterdayRows, { clearReason: true });
    persistDay(activeDate, cloned);
    setRows(cloned);

    showToast(`Copied ${cloned.length} rows from ${prevDateKey}.`, {
      tone: 'success',
      undoLabel: 'Undo',
      onUndo: () => {
        persistDay(activeDate, previousSnapshot);
        setDateKey((curr) => {
          if (curr === activeDate) setRows(previousSnapshot);
          return curr;
        });
      },
    });
  }, [dateKey, persistDay, rows, showToast]);

  const handleSaveTemplate = useCallback(() => {
    if (rows.length === 0) return;
    saveDefaultTemplate(rows);
    showToast(`Saved ${rows.length} rows as your default template.`, { tone: 'success' });
  }, [rows, showToast]);

  const handleExportCSV = useCallback(() => {
    if (rows.length === 0) return;
    exportScheduleToCSV(dateKey, rows);
    showToast(`Exported daygrid-${dateKey}.csv`, { tone: 'success' });
  }, [dateKey, rows, showToast]);

  const handleExportJSON = useCallback(() => {
    exportBackupToJSON(leadMinutes);
    showToast('Downloaded full JSON backup.', { tone: 'success' });
  }, [leadMinutes, showToast]);

  const handleImportJSONFile = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const text = typeof reader.result === 'string' ? reader.result : '';
          const summary = importBackupFromJSON(text, dateKey);
          const refreshed = loadDaySchedule(dateKey);
          setRows(refreshed);
          setLeadMinutes(loadLeadMinutes());
          setStorageVersion((v) => v + 1);
          showToast(
            `Imported ${summary.importedRows} rows across ${summary.importedDays} ${
              summary.importedDays === 1 ? 'day' : 'days'
            }.`,
            { tone: 'success' }
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to import backup file.';
          showToast(msg, { tone: 'error' });
        }
      };
      reader.onerror = () => {
        showToast('Could not read the selected file.', { tone: 'error' });
      };
      reader.readAsText(file);
    },
    [dateKey, showToast]
  );

  const openAlarmSettings = useCallback((tab: AlarmSettingsTab = 'ringtones') => {
    setAlarmSettingsTab(tab);
    setIsAlarmSettingsOpen(true);
  }, []);

  const handleEnablePushSync = useCallback(async () => {
    await managerRef.current?.audio.unlock();

    if (isNativeApp) {
      hasPromptedNativeNotificationRef.current = true;
      const perms = await requestNativeAlarmPermissions({ promptExactAlarmSettings: true });
      setNativeNotificationsGranted(perms.notificationsGranted);
      setOverlayGranted(perms.overlayGranted);
      setExactAlarmGranted(perms.exactAlarmGranted);
      setOverlayBannerEnabled(perms.overlayBannerEnabled);
      setNotificationPermission(perms.notificationsGranted ? 'granted' : 'denied');
      if (perms.notificationsGranted) {
        const res = await syncNativeTaskAlarms({
          loadDay: loadDaySchedule,
          activeDateKey: dateKeyRef.current,
          activeRows: rowsRef.current,
          alarmEnabled: true,
          leadMinutes,
          ringAtExactStart,
          ringtoneId: activeRingtoneId,
          volume: alarmVolume,
          requestPermissionsIfNeeded: true,
        });
        showToast(
          `Native Android AlarmManager active (${res.scheduled} upcoming ${
            res.scheduled === 1 ? 'alarm' : 'alarms'
          } scheduled).`,
          { tone: 'success' }
        );
      } else {
        showToast(
          'Notification permission is required in Android App Settings for offline alarms.',
          { tone: 'error' }
        );
      }
      return;
    }

    if (inAppBrowser.isInAppBrowser) {
      setPushStatus('in-app-browser');
      setPushStatusError(inAppBrowser.guidance);
      showToast(
        inAppBrowser.guidance || 'Open in Chrome (⋮ → Open in Chrome) for lock-screen alarms.',
        { tone: 'error' }
      );
      return;
    }

    setPushStatus('syncing');
    setPushStatusError(null);
    const res = await syncPushSubscription({ requestPermission: true });
    setNotificationPermission(getNotificationPermission());
    setPushStatus(res.status);
    setPushStatusError(res.error || null);

    if (res.status === 'subscribed') {
      const upcoming = buildUpcomingBackendAlarms(
        loadDaySchedule,
        dateKeyRef.current,
        rowsRef.current,
        leadMinutes,
        true,
        ringAtExactStart
      );
      await syncAlarmsToBackend(upcoming);
      showToast('Lock-screen Web Push enabled & synced!', { tone: 'success' });
    } else if (res.error) {
      showToast(res.error, { tone: 'error' });
    }
  }, [
    activeRingtoneId,
    alarmVolume,
    inAppBrowser.guidance,
    inAppBrowser.isInAppBrowser,
    isNativeApp,
    leadMinutes,
    ringAtExactStart,
    showToast,
  ]);

  const handleRequestOnboardingNotifications = useCallback(async () => {
    await managerRef.current?.audio.unlock();
    hasPromptedNativeNotificationRef.current = true;
    const perms = await requestNativeNotificationPermission();
    setNativeNotificationsGranted(perms.notificationsGranted);
    setOverlayGranted(perms.overlayGranted);
    setExactAlarmGranted(perms.exactAlarmGranted);
    setOverlayBannerEnabled(perms.overlayBannerEnabled);
    setNotificationPermission(perms.notificationsGranted ? 'granted' : 'denied');
    if (perms.notificationsGranted && alarmEnabled) {
      void syncNativeTaskAlarms({
        loadDay: loadDaySchedule,
        activeDateKey: dateKeyRef.current,
        activeRows: rowsRef.current,
        alarmEnabled: true,
        leadMinutes,
        ringAtExactStart,
        ringtoneId: activeRingtoneId,
        volume: alarmVolume,
      });
    }
  }, [activeRingtoneId, alarmEnabled, alarmVolume, leadMinutes, ringAtExactStart]);

  const handleDismissOnboarding = useCallback(() => {
    onboardingDismissedRef.current = true;
    setIsAlarmOnboardingOpen(false);
  }, []);

  const handleCompleteOnboarding = useCallback(() => {
    onboardingDismissedRef.current = true;
    setIsAlarmOnboardingOpen(false);
    if (alarmEnabled) {
      void syncNativeTaskAlarms({
        loadDay: loadDaySchedule,
        activeDateKey: dateKeyRef.current,
        activeRows: rowsRef.current,
        alarmEnabled: true,
        leadMinutes,
        ringAtExactStart,
        ringtoneId: activeRingtoneId,
        volume: alarmVolume,
      });
    }
  }, [activeRingtoneId, alarmEnabled, alarmVolume, leadMinutes, ringAtExactStart]);

  const handleRequestOverlayPermission = useCallback(async () => {
    const res = await requestNativeOverlayPermission();
    setOverlayGranted(res.overlayGranted);
    setExactAlarmGranted(res.exactAlarmGranted);
    setOverlayBannerEnabled(res.overlayBannerEnabled);
  }, []);

  const handleRequestExactAlarmPermission = useCallback(async () => {
    const res = await requestNativeExactAlarmPermission();
    setNativeNotificationsGranted(res.notificationsGranted);
    setOverlayGranted(res.overlayGranted);
    setExactAlarmGranted(res.exactAlarmGranted);
    setOverlayBannerEnabled(res.overlayBannerEnabled);
  }, []);

  const handleToggleOverlayBanner = useCallback(
    async (nextEnabled: boolean) => {
      const res = await setNativeOverlayBannerEnabled(nextEnabled);
      setOverlayGranted(res.overlayGranted);
      setOverlayBannerEnabled(res.overlayBannerEnabled);
      showToast(
        res.overlayBannerEnabled
          ? 'Floating alarm banner over other apps enabled.'
          : 'Floating alarm banner over other apps disabled.',
        { tone: 'neutral' }
      );
    },
    [showToast]
  );

  const handleTestNativeAlarm = useCallback(async () => {
    await managerRef.current?.audio.unlock();
    const ok = await scheduleNativeTestAlarm(3, activeRingtoneId, alarmVolume);
    if (ok) {
      showToast(
        'Native 60s AlarmManager test set for 3s — try locking or closing the app!',
        { tone: 'success' }
      );
    } else {
      showToast(
        'Allow Android notification & exact alarm permissions to test native alarms.',
        { tone: 'error' }
      );
    }
  }, [activeRingtoneId, alarmVolume, showToast]);

  const handleTestBackgroundPush = useCallback(async () => {
    await managerRef.current?.audio.unlock();
    if (inAppBrowser.isInAppBrowser) {
      showToast(
        inAppBrowser.guidance || 'Tap ⋮ → Open in Chrome to test lock-screen push.',
        { tone: 'error' }
      );
      return;
    }
    setIsSendingTestPush(true);
    try {
      await sendTestPushNotification();
      setNotificationPermission(getNotificationPermission());
      setPushStatus('subscribed');
      setPushStatusError(null);
      showToast('Test push sent! Check your lock-screen / notification shade.', {
        tone: 'success',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Test push failed.';
      setNotificationPermission(getNotificationPermission());
      if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
        setPushStatus('denied');
      } else {
        setPushStatus('error');
      }
      setPushStatusError(msg);
      showToast(msg, { tone: 'error' });
    } finally {
      setIsSendingTestPush(false);
    }
  }, [inAppBrowser.guidance, inAppBrowser.isInAppBrowser, showToast]);

  // NotificationManager & Web Push / Native Alarm handlers
  const handleToggleAlarmEnabled = useCallback(async () => {
    const manager = managerRef.current;
    if (!manager) return;

    if (isNativeApp) {
      if (!alarmEnabled) {
        await manager.audio.unlock();
        hasPromptedNativeNotificationRef.current = true;
        const perms = await requestNativeAlarmPermissions({ promptExactAlarmSettings: true });
        setNativeNotificationsGranted(perms.notificationsGranted);
        setOverlayGranted(perms.overlayGranted);
        setExactAlarmGranted(perms.exactAlarmGranted);
        setOverlayBannerEnabled(perms.overlayBannerEnabled);
        setNotificationPermission(perms.notificationsGranted ? 'granted' : 'denied');
        await manager.setConfig({ enabled: true });
        setAlarmEnabled(true);

        const res = await syncNativeTaskAlarms({
          loadDay: loadDaySchedule,
          activeDateKey: dateKeyRef.current,
          activeRows: rowsRef.current,
          alarmEnabled: true,
          leadMinutes,
          ringAtExactStart,
          ringtoneId: activeRingtoneId,
          volume: alarmVolume,
          requestPermissionsIfNeeded: true,
        });

        if (perms.displayGranted) {
          showToast(
            leadMinutes > 0
              ? `Native Android alarms active (${leadMinutes}m before each task · ${res.scheduled} scheduled).`
              : `Native Android alarms active (at exact start · ${res.scheduled} scheduled).`,
            { tone: 'success' }
          );
        } else {
          showToast(
            'Notification permission denied — enable notifications in Android Settings for background alarms.',
            { tone: 'error' }
          );
        }
      } else {
        await manager.setConfig({ enabled: false });
        setAlarmEnabled(false);
        await cancelAllNativeTaskAlarms();
        showToast('Schedule alarms paused.', { tone: 'neutral' });
      }
      return;
    }

    if (!alarmEnabled) {
      await manager.audio.unlock();
      const perm = await manager.requestPermissionAndEnable();
      setNotificationPermission(perm === 'in-app-only' ? 'unsupported' : perm);
      setAlarmEnabled(true);

      if (inAppBrowser.isInAppBrowser) {
        setPushStatus('in-app-browser');
        setPushStatusError(inAppBrowser.guidance);
        showToast(
          inAppBrowser.guidance || 'In-app browser detected — tap ⋮ → Open in Chrome for push.',
          { tone: 'error' }
        );
      } else if (perm === 'denied') {
        setPushStatus('denied');
        setPushStatusError(
          'Notifications are blocked in your browser settings. Allow notifications in site permissions.'
        );
        showToast(
          'Browser notifications blocked — in-app alarm sound is active, allow notifications in browser settings for lock-screen push.',
          { tone: 'error' }
        );
      } else if (perm === 'granted') {
        setPushStatus('syncing');
        const syncRes = await syncPushSubscription({ requestPermission: false });
        setPushStatus(syncRes.status);
        setPushStatusError(syncRes.error || null);
        if (syncRes.status === 'subscribed') {
          const upcoming = buildUpcomingBackendAlarms(
            loadDaySchedule,
            dateKeyRef.current,
            rowsRef.current,
            leadMinutes,
            true,
            ringAtExactStart
          );
          void syncAlarmsToBackend(upcoming);
          showToast(
            leadMinutes > 0
              ? `Alarms & lock-screen push active (${leadMinutes}m before each task).`
              : 'Alarms & lock-screen push active (at exact task start).',
            { tone: 'success' }
          );
        } else {
          showToast(
            syncRes.error || 'In-app alarms active (push server sync pending).',
            { tone: 'neutral' }
          );
        }
      } else {
        showToast(
          leadMinutes > 0
            ? `Alarms active — pre-alarm ${leadMinutes}m before each task.`
            : 'Alarms active — rings at exact task start time.',
          { tone: 'success' }
        );
      }
    } else {
      await manager.setConfig({ enabled: false });
      setAlarmEnabled(false);
      void unsubscribeFromBackgroundPush();
      setPushStatus('idle');
      showToast('Schedule alarms paused.', { tone: 'neutral' });
    }
  }, [
    activeRingtoneId,
    alarmEnabled,
    alarmVolume,
    inAppBrowser.guidance,
    inAppBrowser.isInAppBrowser,
    isNativeApp,
    leadMinutes,
    ringAtExactStart,
    showToast,
  ]);

  const handleChangeLeadMinutes = useCallback(
    (mins: LeadMinutesOption) => {
      managerRef.current?.audio.unlock();
      setLeadMinutes(mins);
      if (!alarmEnabled) {
        setAlarmEnabled(true);
      }
      void managerRef.current?.setConfig({ enabled: true, leadMinutes: mins });
      showToast(
        mins === 0
          ? 'Alarm set to ring at exact task start time.'
          : `Pre-alarm timer set to ${mins}m before actual task time.`,
        { tone: 'neutral' }
      );
    },
    [alarmEnabled, showToast]
  );

  const handleToggleRingAtExactStart = useCallback(() => {
    managerRef.current?.audio.unlock();
    setRingAtExactStart((prev) => {
      const next = !prev;
      void managerRef.current?.setConfig({ ringAtExactStart: next });
      showToast(
        next
          ? 'Will ring both before AND at exact start time.'
          : 'Will ring once at the pre-alarm time only.',
        { tone: 'neutral' }
      );
      return next;
    });
  }, [showToast]);

  const handleChangeAlarmVolume = useCallback((volume: number) => {
    const clamped = Math.max(0.2, Math.min(1, volume));
    setAlarmVolume(clamped);
    managerRef.current?.audio.setVolume(clamped);
  }, []);

  const handleSelectRingtone = useCallback(
    (ringtoneId: string) => {
      managerRef.current?.audio.unlock();
      setActiveRingtoneId(ringtoneId);
      void managerRef.current?.setConfig({ ringtoneId });
      const label =
        customRingtones.find((r) => r.id === ringtoneId)?.name ||
        DEFAULT_RINGTONES.find((r) => r.id === ringtoneId)?.name ||
        'Selected ringtone';
      showToast(`Ringtone set to "${label}".`, { tone: 'neutral' });
    },
    [customRingtones, showToast]
  );

  const handlePreviewRingtone = useCallback(
    async (ringtoneId: string, onEnded: () => void) => {
      await managerRef.current?.previewRingtone(ringtoneId, onEnded);
    },
    []
  );

  const handleStopPreview = useCallback(() => {
    managerRef.current?.stopPreview();
  }, []);

  const handleUploadCustomRingtone = useCallback(
    async (file: File, customName?: string) => {
      const saved = await saveCustomRingtone(file, customName);
      if (isNativeApp) {
        await syncCustomRingtoneToNative(saved);
      }
      setCustomRingtones((prev) => [saved, ...prev]);
      setActiveRingtoneId(saved.id);
      void managerRef.current?.setConfig({ ringtoneId: saved.id });
      showToast(`Uploaded "${saved.name}" and set as active ringtone.`, {
        tone: 'success',
      });
    },
    [isNativeApp, showToast]
  );

  const handleRenameCustomRingtone = useCallback(
    async (id: string, nextName: string) => {
      await renameCustomRingtone(id, nextName);
      setCustomRingtones((prev) =>
        prev.map((item) => (item.id === id ? { ...item, name: nextName } : item))
      );
      showToast(`Renamed ringtone to "${nextName}".`, { tone: 'neutral' });
    },
    [showToast]
  );

  const handleDeleteCustomRingtone = useCallback(
    async (id: string) => {
      const target = customRingtones.find((item) => item.id === id);
      await deleteCustomRingtone(id);
      if (isNativeApp) {
        await deleteCustomRingtoneFromNative(id);
      }
      setCustomRingtones((prev) => prev.filter((item) => item.id !== id));
      setActiveRingtoneId((curr) => {
        if (curr === id) {
          void managerRef.current?.setConfig({ ringtoneId: 'LOUD_ALARM' });
          return 'LOUD_ALARM';
        }
        return curr;
      });
      showToast(
        target ? `Deleted "${target.name}".` : 'Custom ringtone deleted.',
        { tone: 'neutral' }
      );
    },
    [customRingtones, isNativeApp, showToast]
  );

  const handleTestAlarm = useCallback(() => {
    managerRef.current?.triggerTestAlarm();
  }, []);

  const handleStopAlarm = useCallback(() => {
    managerRef.current?.stopAlarm();
    void stopNativeActiveAlarm();
    setActiveAlarm(null);
  }, []);

  const handleMarkDoneFromAlarm = useCallback(
    (targetDateKey: string, taskId: string) => {
      managerRef.current?.stopAlarm();
      void stopNativeActiveAlarm();
      setActiveAlarm(null);
      markTaskDoneById(targetDateKey, taskId);
    },
    [markTaskDoneById]
  );

  // Global keyboard shortcuts (Alt+N add row, Alt+Left / Alt+Right navigate dates)
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (isAlarmSettingsOpen || isMonthlyOverviewOpen) {
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === 'n') {
          e.preventDefault();
          handleAddRow('task');
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handleChangeDate(shiftDateKey(dateKey, -1));
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleChangeDate(shiftDateKey(dateKey, 1));
        }
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [
    dateKey,
    handleAddRow,
    handleChangeDate,
    isAlarmSettingsOpen,
    isMonthlyOverviewOpen,
  ]);

  // Compute earliest upcoming alert (considering both pre-alarm and exact start time)
  const nextAlarm = useMemo<NextAlarmPreview | null>(() => {
    if (!alarmEnabled) return null;
    const candidates: NextAlarmPreview[] = [];

    const todayKey = getTodayKey();
    const tomorrowKey = shiftDateKey(todayKey, 1);
    const pairs: Array<{ dKey: string; list: ScheduleRow[] }> = [
      { dKey: todayKey, list: dateKey === todayKey ? rows : loadDaySchedule(todayKey) },
      {
        dKey: tomorrowKey,
        list: dateKey === tomorrowKey ? rows : loadDaySchedule(tomorrowKey),
      },
    ];

    for (const { dKey, list } of pairs) {
      for (const row of list) {
        if (row.done || !row.startTime) continue;
        const exactStartMs = computeTriggerTimestamp(dKey, row.startTime, 0);
        if (exactStartMs === null) continue;

        if (leadMinutes > 0) {
          const preTriggerMs = computeTriggerTimestamp(dKey, row.startTime, leadMinutes);
          if (preTriggerMs !== null && preTriggerMs > nowMs) {
            candidates.push({
              dateKey: dKey,
              rowId: row.id,
              task: row.task || 'Scheduled Task',
              startTime: row.startTime,
              triggerAtMs: preTriggerMs,
              exactStartMs,
              triggerLabel: formatAlarmLeadPreview(row.startTime, leadMinutes),
              stage: 'pre_alarm',
              leadMinutesForStage: leadMinutes,
            });
          }
        }

        if ((leadMinutes === 0 || ringAtExactStart) && exactStartMs > nowMs) {
          candidates.push({
            dateKey: dKey,
            rowId: row.id,
            task: row.task || 'Scheduled Task',
            startTime: row.startTime,
            triggerAtMs: exactStartMs,
            exactStartMs,
            triggerLabel: formatTime12h(row.startTime),
            stage: 'exact_start',
            leadMinutesForStage: 0,
          });
        }
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.triggerAtMs - b.triggerAtMs);
    return candidates[0];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alarmEnabled, dateKey, leadMinutes, ringAtExactStart, nowMs, rows, storageVersion]);

  // Daily, Monthly & Streak analytics
  const completedCount = useMemo(
    () => rows.reduce((acc, row) => acc + (row.done ? 1 : 0), 0),
    [rows]
  );

  const currentStreak = useMemo(
    () => computeCurrentStreak(dateKey, rows),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dateKey, rows, storageVersion]
  );

  const isDayComplete = rows.length > 0 && completedCount === rows.length;

  // Automatically celebrate on home page & trigger native/system milestone notification at 100%
  useEffect(() => {
    const prev = prevCompletionRef.current;
    const todayKey = getTodayKey();
    const isViewingToday = dateKey === todayKey;

    if (!isDayComplete) {
      setDismissedCelebrationDates((curr) => {
        if (!curr[dateKey]) return curr;
        const next = { ...curr };
        delete next[dateKey];
        return next;
      });

      // Reset persisted congratulated_date if today drops below 100% (e.g. new unchecked task added)
      if (isViewingToday && loadCongratulatedDate() === todayKey) {
        clearCongratulatedDate(todayKey);
        if (isNativeApp) {
          void clearNativeCongratulatedDate(todayKey);
        }
      }
    } else if (prev === null || (prev.dateKey === dateKey && !prev.isComplete)) {
      setDismissedCelebrationDates((curr) => {
        if (!curr[dateKey]) return curr;
        const next = { ...curr };
        delete next[dateKey];
        return next;
      });
      setCelebrationBurstNonce((n) => n + 1);
      if (!activeAlarm) {
        playCelebrationChime();
      }
      if (prev && prev.dateKey === dateKey && !prev.isComplete) {
        showToast('Congratulations! 🎉 You reached 100% daily completion!', {
          tone: 'success',
        });
      }

      // Path A: Fire native/system milestone notification once per YYYY-MM-DD when today hits 100%
      if (isViewingToday && rows.length > 0 && loadCongratulatedDate() !== todayKey) {
        saveCongratulatedDate(todayKey);
        if (isNativeApp) {
          void triggerNativeMilestoneNotification(todayKey, rows.length);
        } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          const title = 'Congratulations! 🎉 — 100% Complete';
          const body = `All ${rows.length} tasks finished for today! Keep your streak going.`;
          if ('serviceWorker' in navigator) {
            const notifOptions: NotificationOptions & {
              renotify?: boolean;
              vibrate?: number[];
            } = {
              body,
              icon: '/icon-192.png',
              badge: '/icon-192.png',
              tag: `daygrid-milestone-${todayKey}`,
              renotify: true,
              vibrate: [200, 100, 200, 100, 350],
              data: { url: '/' },
            };
            void navigator.serviceWorker.ready
              .then((reg) => reg.showNotification(title, notifOptions))
              .catch(() => {
                new Notification(title, { body, icon: '/icon-192.png' });
              });
          } else {
            new Notification(title, { body, icon: '/icon-192.png' });
          }
        }
      }
    }

    prevCompletionRef.current = { dateKey, isComplete: isDayComplete };
  }, [activeAlarm, dateKey, isDayComplete, isNativeApp, rows.length, showToast]);

  const handleReplayCelebration = useCallback(() => {
    setCelebrationBurstNonce((n) => n + 1);
    if (!activeAlarm) {
      playCelebrationChime();
    }
  }, [activeAlarm]);

  const handleDismissCelebration = useCallback(() => {
    setDismissedCelebrationDates((prev) => ({ ...prev, [dateKey]: true }));
  }, [dateKey]);

  const monthlyStats = useMemo(
    () => computeMonthlyStats(dateKey, dateKey, rows),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dateKey, rows, storageVersion]
  );

  // Filtered rows for display
  const isFiltered =
    searchQuery.trim() !== '' || statusFilter !== 'all' || categoryFilter !== 'All';

  const visibleRows = useMemo(() => {
    if (!isFiltered) return rows;
    const query = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter === 'pending' && row.done) return false;
      if (statusFilter === 'completed' && !row.done) return false;
      if (categoryFilter !== 'All' && row.category !== categoryFilter) return false;
      if (query) {
        const haystack =
          `${row.startTime} ${row.endTime} ${row.task} ${row.reason} ${row.category}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }, [rows, isFiltered, searchQuery, statusFilter, categoryFilter]);

  const handleClearFilters = useCallback(() => {
    setSearchQuery('');
    setStatusFilter('all');
    setCategoryFilter('All');
  }, []);

  return (
    <div className="min-h-dvh bg-[#F8FAFC] dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 transition-colors duration-150">
      <AnalyticsHeader
        theme={theme}
        notificationsEnabled={alarmEnabled}
        leadMinutes={leadMinutes}
        totalRows={rows.length}
        showFilterBar={showFilterBar}
        onToggleFilterBar={() => setShowFilterBar((prev) => !prev)}
        onOpenAlarmSettings={openAlarmSettings}
        onOpenMonthlyOverview={() => setIsMonthlyOverviewOpen(true)}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onQuickAddRow={() => handleAddRow('task')}
        onCopyYesterday={handleCopyYesterday}
        onSaveTemplate={handleSaveTemplate}
        onExportCSV={handleExportCSV}
        onExportJSON={handleExportJSON}
        onImportJSONFile={handleImportJSONFile}
      />

      {isNativeApp && availableUpdate && !updateBannerDismissed && (
        <div
          role="region"
          aria-label="App update available"
          className="border-b border-emerald-200 dark:border-emerald-800/80 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-950 dark:text-emerald-100"
        >
          <div className="max-w-[1160px] mx-auto px-3 sm:px-6 py-2 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Download className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-xs sm:text-sm font-medium truncate">
                New update available (v{availableUpdate.latestVersion})
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <a
                href={availableUpdate.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center h-7 px-3 rounded-full text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white shadow-xs transition whitespace-nowrap cursor-pointer"
              >
                Update
              </a>
              <button
                type="button"
                onClick={() => setUpdateBannerDismissed(true)}
                aria-label="Dismiss update banner"
                title="Dismiss"
                className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-emerald-800/80 dark:text-emerald-200/80 hover:bg-emerald-200/60 dark:hover:bg-emerald-900/60 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      <DateToolbar
        dateKey={dateKey}
        completedCount={completedCount}
        totalRows={rows.length}
        currentStreak={currentStreak}
        monthlyStats={monthlyStats}
        showFilterBar={showFilterBar || isFiltered}
        onChangeDate={handleChangeDate}
        onOpenMonthlyOverview={() => setIsMonthlyOverviewOpen(true)}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        categoryFilter={categoryFilter}
        onCategoryFilterChange={setCategoryFilter}
      />

      {/* Live Pre-Alarm Countdown Timer & 1-Tap Lead Time Strip (Exact, 1m, 2m, 5m, 10m, 15m, 30m) */}
      <PreAlarmTimerBar
        alarmEnabled={alarmEnabled}
        leadMinutes={leadMinutes}
        ringAtExactStart={ringAtExactStart}
        nextAlarm={nextAlarm}
        nowMs={nowMs}
        activeRingtoneName={activeRingtoneName}
        onChangeLeadMinutes={handleChangeLeadMinutes}
        onToggleAlarmEnabled={() => void handleToggleAlarmEnabled()}
        onOpenRingtoneSettings={() => openAlarmSettings('ringtones')}
      />

      {/* 100% Daily Completion Celebration Banner & Confetti Canvas */}
      <CompletionCelebration
        visible={isDayComplete && !dismissedCelebrationDates[dateKey]}
        totalTasks={rows.length}
        currentStreak={currentStreak}
        dateLabel={formatShortHumanDate(dateKey)}
        burstNonce={celebrationBurstNonce}
        onReplay={handleReplayCelebration}
        onDismiss={handleDismissCelebration}
      />

      <ScheduleGrid
        rows={visibleRows}
        totalRowsCount={rows.length}
        isFiltered={isFiltered}
        leadMinutes={leadMinutes}
        alarmEnabled={alarmEnabled}
        highlightedRowId={highlightedRowId}
        focusRowRequest={focusRowRequest}
        onToggleDone={handleToggleDone}
        onUpdateCell={handleUpdateCell}
        onAddRow={handleAddRow}
        onDeleteRow={handleDeleteRow}
        onMoveRow={handleMoveRow}
        onCopyYesterday={handleCopyYesterday}
        onClearFilters={handleClearFilters}
      />

      {/* First-Launch Native Android Alarm Permission Onboarding Modal */}
      {isNativeApp && (
        <AlarmPermissionOnboardingModal
          isOpen={isAlarmOnboardingOpen}
          notificationsGranted={nativeNotificationsGranted}
          overlayGranted={overlayGranted}
          exactAlarmGranted={exactAlarmGranted}
          onRequestNotifications={handleRequestOnboardingNotifications}
          onRequestOverlay={handleRequestOverlayPermission}
          onRequestExactAlarm={handleRequestExactAlarmPermission}
          onDismiss={handleDismissOnboarding}
          onComplete={handleCompleteOnboarding}
        />
      )}

      {/* High-Visibility Ringing Alarm Modal */}
      <AlarmRingingModal
        alert={activeAlarm}
        ringtoneName={activeRingtoneName}
        nowMs={nowMs}
        audioBlocked={audioBlocked}
        onUnlockSound={() => void managerRef.current?.audio.unlock()}
        onStopAlarm={handleStopAlarm}
        onMarkTaskDone={handleMarkDoneFromAlarm}
      />

      {/* Notification & Ringtone Settings Modal */}
      <AlarmSettingsModal
        isOpen={isAlarmSettingsOpen}
        initialTab={alarmSettingsTab}
        onClose={() => setIsAlarmSettingsOpen(false)}
        alarmEnabled={alarmEnabled}
        leadMinutes={leadMinutes}
        ringAtExactStart={ringAtExactStart}
        activeRingtoneId={activeRingtoneId}
        activeRingtoneName={activeRingtoneName}
        alarmVolume={alarmVolume}
        customRingtones={customRingtones}
        notificationPermission={notificationPermission}
        inAppBrowser={inAppBrowser}
        pushStatus={pushStatus}
        pushStatusError={pushStatusError}
        isSendingTestPush={isSendingTestPush}
        isNativeApp={isNativeApp}
        overlayGranted={overlayGranted}
        exactAlarmGranted={exactAlarmGranted}
        overlayBannerEnabled={overlayBannerEnabled}
        nextAlarm={nextAlarm}
        nowMs={nowMs}
        isRinging={Boolean(activeAlarm)}
        onToggleAlarmEnabled={() => void handleToggleAlarmEnabled()}
        onEnablePushSync={() => void handleEnablePushSync()}
        onTestBackgroundPush={() => void handleTestBackgroundPush()}
        onTestNativeAlarm={() => void handleTestNativeAlarm()}
        onToggleOverlayBanner={(nextEnabled) => void handleToggleOverlayBanner(nextEnabled)}
        onRequestNotificationPermission={() => void handleRequestOnboardingNotifications()}
        onRequestOverlayPermission={() => void handleRequestOverlayPermission()}
        onRequestExactAlarmPermission={() => void handleRequestExactAlarmPermission()}
        onChangeLeadMinutes={handleChangeLeadMinutes}
        onToggleRingAtExactStart={handleToggleRingAtExactStart}
        onChangeAlarmVolume={handleChangeAlarmVolume}
        onSelectRingtone={handleSelectRingtone}
        onPreviewRingtone={handlePreviewRingtone}
        onStopPreview={handleStopPreview}
        onUploadCustomRingtone={handleUploadCustomRingtone}
        onRenameCustomRingtone={handleRenameCustomRingtone}
        onDeleteCustomRingtone={handleDeleteCustomRingtone}
        onTestAlarm={handleTestAlarm}
        onStopAlarm={handleStopAlarm}
      />

      {/* Interactive Monthly Calendar Overview Modal */}
      <MonthlyOverviewModal
        isOpen={isMonthlyOverviewOpen}
        onClose={() => setIsMonthlyOverviewOpen(false)}
        activeDateKey={dateKey}
        activeRows={rows}
        currentStreak={currentStreak}
        storageVersion={storageVersion}
        onSelectDate={handleChangeDate}
      />

      <MobileBottomNav
        isToday={dateKey === getTodayKey()}
        alarmEnabled={alarmEnabled}
        leadMinutes={leadMinutes}
        onGoToday={() => handleChangeDate(getTodayKey())}
        onAddTask={() => handleAddRow('task')}
        onOpenAlarmSettings={() => openAlarmSettings('schedule')}
        onOpenCalendar={() => setIsMonthlyOverviewOpen(true)}
      />

      <OfflineIndicator />
      <ToastNotice toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
