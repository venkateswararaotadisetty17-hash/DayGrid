import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlarmRingingModal } from './components/AlarmRingingModal';
import { AlarmSettingsModal } from './components/AlarmSettingsModal';
import { AnalyticsHeader } from './components/AnalyticsHeader';
import { BlockedPermissionGuideModal } from './components/BlockedPermissionGuideModal';
import { CompletionCelebration } from './components/CompletionCelebration';
import { DateToolbar } from './components/DateToolbar';
import { MobileBottomNav } from './components/MobileBottomNav';
import { MonthlyOverviewModal } from './components/MonthlyOverviewModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PermissionsSetupModal } from './components/PermissionsSetupModal';
import { ScheduleGrid } from './components/ScheduleGrid';
import { SettingsModal } from './components/SettingsModal';
import { ToastNotice } from './components/ToastNotice';
import {
  ActiveAlarmAlert,
  BUILTIN_RINGTONES,
  CategoryOption,
  CustomRingtoneRecord,
  EditableColumnKey,
  LeadMinutesOption,
  NextAlarmPreview,
  ScheduleRow,
  SnoozedAlarm,
  StatusFilter,
  ToastNoticeState,
} from './types/schedule';
import {
  isAudioUnlocked,
  startRingtonePlayback,
  stopLoudAlarm,
  unlockAlarmAudio,
} from './utils/alarmAudio';
import { playCelebrationChime } from './utils/celebrationSound';
import {
  deleteCustomRingtone,
  listCustomRingtones,
  mirrorAllDaysToIndexedDB,
  mirrorDayToIndexedDB,
  renameCustomRingtone,
  saveCustomRingtone,
  syncServiceWorkerSchedules,
} from './utils/idbSync';
import {
  AlarmEngine,
  BrowserAlarmEngine,
  mapRingtoneIdToLoudTone,
  setSelectedLoudTone,
  unlockAudio,
  unlockAudioWithChime,
} from './lib/alarmAudio';
import {
  fireBrowserAlarmNotification,
  markBrowserAlarmFired,
  useBrowserTimerAlarm,
} from './hooks/useBrowserTimerAlarm';
import {
  BackgroundPushStatus,
  buildUpcomingPushAlarms,
  checkBackgroundPushStatus,
  ensurePushSubscription,
  hasUserOptedOutOfPush,
  isRunningInPreviewIframe,
  isWebPushSupported,
  loadWebPushSession,
  resetAndResubscribePush,
  resetCachesAndReloadApp,
  sendCelebrationPush,
  sendClosedAppTestAlarm,
  subscribeToBackgroundPush,
  syncTasksToPushServer,
  unsubscribeFromBackgroundPush,
} from './lib/pushNotifications';
import { onServiceWorkerUpdated } from './lib/swUpdate';
import {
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
  getAllStoredDays,
  getTaskTriggerTimestamp,
  getTodayKey,
  importBackupFromJSON,
  isRowEndTimeAlarmActive,
  loadActiveRingtoneId,
  loadAlarmLoop,
  loadAlarmVolume,
  loadDaySchedule,
  loadEndTimeAlarmEnabled,
  loadLeadMinutes,
  loadNotificationsEnabled,
  loadSavedTheme,
  saveActiveRingtoneId,
  saveAlarmLoop,
  saveAlarmVolume,
  saveDaySchedule,
  saveDefaultTemplate,
  saveEndTimeAlarmEnabled,
  saveLeadMinutes,
  saveNotificationsEnabled,
  saveTheme,
  shiftDateKey,
  suggestNextTimeRange,
} from './utils/storage';

// Initialize default template & migrate any legacy schedules on first load
ensureInitialized();

function getInitialNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

function formatEpochHHMM(ms: number): string {
  const dt = new Date(ms);
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return formatTime12h(`${hh}:${mm}`);
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadSavedTheme());
  const [dateKey, setDateKey] = useState<string>(() => getTodayKey());
  const [rows, setRows] = useState<ScheduleRow[]>(() => loadDaySchedule(getTodayKey()));
  const [storageVersion, setStorageVersion] = useState(0);

  // Smart Advance Alarm & Ringtone state (default ON, 5 minutes before Start Time)
  const [leadMinutes, setLeadMinutes] = useState<LeadMinutesOption>(() => loadLeadMinutes());
  const [alarmEnabled, setAlarmEnabled] = useState<boolean>(() => loadNotificationsEnabled());
  const [activeRingtoneId, setActiveRingtoneId] = useState<string>(() => loadActiveRingtoneId());
  const [alarmVolume, setAlarmVolume] = useState<number>(() => loadAlarmVolume());
  const [alarmLoop, setAlarmLoop] = useState<boolean>(() => loadAlarmLoop());
  const [endTimeAlarmEnabled, setEndTimeAlarmEnabled] = useState<boolean>(() =>
    loadEndTimeAlarmEnabled()
  );
  const [customRingtones, setCustomRingtones] = useState<CustomRingtoneRecord[]>([]);
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getInitialNotificationPermission());
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(() => isAudioUnlocked());
  const [activeAlarm, setActiveAlarm] = useState<ActiveAlarmAlert | null>(null);
  const [snoozedAlarms, setSnoozedAlarms] = useState<SnoozedAlarm[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [backgroundPushEnabled, setBackgroundPushEnabled] = useState<boolean>(() =>
    Boolean(loadWebPushSession())
  );
  const [pushSessionVersion, setPushSessionVersion] = useState(0);
  const [testPushBusy, setTestPushBusy] = useState(false);
  const [fixingPush, setFixingPush] = useState(false);
  const [pushStatus, setPushStatus] = useState<BackgroundPushStatus>({
    connected: false,
    checking: true,
    reason: 'Checking closed-app push connection...',
  });
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const [celebrationBurstNonce, setCelebrationBurstNonce] = useState(0);
  const [dismissedCelebrationDates, setDismissedCelebrationDates] = useState<Record<string, boolean>>({});
  const prevCompletionRef = useRef<{ dateKey: string; isComplete: boolean } | null>(null);

  // Modals
  const isPreviewIframe = useMemo(() => isRunningInPreviewIframe(), []);
  const [isPermissionsSetupOpen, setIsPermissionsSetupOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('ring') === '1' || params.get('alarm') === '1') {
        return false;
      }
      if (sessionStorage.getItem('daygrid:permissions_prompt_dismissed') === '1') {
        return false;
      }
    } catch {
      // Ignore storage restrictions
    }
    const perm = getInitialNotificationPermission();
    const audioReady = isAudioUnlocked() || BrowserAlarmEngine.isAudioUnlocked();
    return perm !== 'granted' || !audioReady;
  });
  const [isBlockedGuideOpen, setIsBlockedGuideOpen] = useState(false);
  const [unlockingAudioBusy, setUnlockingAudioBusy] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAlarmSettingsOpen, setIsAlarmSettingsOpen] = useState(false);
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
  const activeAlarmRef = useRef<ActiveAlarmAlert | null>(null);
  activeAlarmRef.current = activeAlarm;
  const snoozedRef = useRef<SnoozedAlarm[]>([]);
  snoozedRef.current = snoozedAlarms;
  const snoozeAlarmRef = useRef<(alert: ActiveAlarmAlert) => void>(() => undefined);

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

  // Resolve display name of the currently active ringtone
  const activeRingtoneName = useMemo(() => {
    if (activeRingtoneId.startsWith('custom:')) {
      const found = customRingtones.find((r) => r.id === activeRingtoneId);
      if (found) return found.name;
    }
    const builtin = BUILTIN_RINGTONES.find((b) => b.id === activeRingtoneId);
    return builtin ? builtin.name : BUILTIN_RINGTONES[0].name;
  }, [activeRingtoneId, customRingtones]);

  // Load saved custom ringtones from IndexedDB on mount
  useEffect(() => {
    let active = true;
    void listCustomRingtones().then((items) => {
      if (!active) return;
      setCustomRingtones(items);
      // If active ringtone was a custom ID that no longer exists, fall back cleanly
      setActiveRingtoneId((curr) => {
        if (curr.startsWith('custom:') && !items.some((r) => r.id === curr)) {
          return 'builtin:digital';
        }
        return curr;
      });
    });
    return () => {
      active = false;
    };
  }, []);

  // Automatically unlock Web Audio API on first user tap/click/key anywhere on page
  useEffect(() => {
    const detachEngineUnlock = AlarmEngine.attachGlobalUnlock();
    const handleGesture = () => {
      void Promise.all([unlockAudio(), unlockAlarmAudio()]).then(([a, b]) => {
        if (a || b) setAudioUnlocked(true);
      });
    };
    window.addEventListener('pointerdown', handleGesture, { passive: true });
    window.addEventListener('touchstart', handleGesture, { passive: true });
    window.addEventListener('keydown', handleGesture, { passive: true });
    return () => {
      detachEngineUnlock();
      window.removeEventListener('pointerdown', handleGesture);
      window.removeEventListener('touchstart', handleGesture);
      window.removeEventListener('keydown', handleGesture);
    };
  }, []);

  // Initial IndexedDB mirror + SW sync on mount
  useEffect(() => {
    const allDays = getAllStoredDays();
    void mirrorAllDaysToIndexedDB(allDays).then(() =>
      syncServiceWorkerSchedules(leadMinutes, alarmEnabled, endTimeAlarmEnabled)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist & sync alarm settings whenever they change
  useEffect(() => {
    saveLeadMinutes(leadMinutes);
    saveNotificationsEnabled(alarmEnabled);
    saveActiveRingtoneId(activeRingtoneId);
    saveAlarmVolume(alarmVolume);
    saveAlarmLoop(alarmLoop);
    saveEndTimeAlarmEnabled(endTimeAlarmEnabled);
    void syncServiceWorkerSchedules(leadMinutes, alarmEnabled, endTimeAlarmEnabled);
  }, [
    leadMinutes,
    alarmEnabled,
    activeRingtoneId,
    alarmVolume,
    alarmLoop,
    endTimeAlarmEnabled,
  ]);

  // Handle ?ring=1 / ?alarm=1 auto-ring on launch AND window focus/visibilitychange, plus deep-link ?date=...&taskId=...
  const checkAlarmUrlTrigger = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    const ringFlag = params.get('ring');
    const alarmFlag = params.get('alarm');
    const paramTitle = params.get('title')?.trim().slice(0, 140) || '';
    const paramTime = params.get('time')?.trim().slice(0, 32) || '';
    const paramDate = params.get('date');
    const paramTaskId = params.get('taskId');

    if (paramDate && paramTaskId && /^\d{4}-\d{2}-\d{2}$/.test(paramDate)) {
      focusAndHighlightTask(paramDate, paramTaskId);
    }

    if (ringFlag === '1' || alarmFlag === '1') {
      const resolvedTitle = paramTitle || 'DayGrid Routine Alarm';
      const resolvedDate =
        paramDate && /^\d{4}-\d{2}-\d{2}$/.test(paramDate) ? paramDate : getTodayKey();
      const resolvedRowId = paramTaskId || 'push-alarm';
      const matchedRow =
        paramTaskId && resolvedDate
          ? loadDaySchedule(resolvedDate).find((r) => r.id === paramTaskId)
          : undefined;
      const resolvedTime =
        paramTime || (matchedRow?.startTime ? formatTime12h(matchedRow.startTime) : '');

      setIsAlarmSettingsOpen(false);
      setIsSettingsOpen(false);
      setIsPermissionsSetupOpen(false);
      setIsBlockedGuideOpen(false);
      setActiveAlarm({
        alertKey: `push-launch:${Date.now()}`,
        dateKey: resolvedDate,
        rowId: resolvedRowId,
        task: matchedRow?.task || resolvedTitle,
        startTime: matchedRow?.startTime || '',
        timeLabel: resolvedTime,
        reason: matchedRow?.reason || '',
        leadMinutes,
        ringtoneName: activeRingtoneName,
      });

      void BrowserAlarmEngine.startAlarm(
        matchedRow?.task || resolvedTitle,
        resolvedTime,
        {
          ringtoneId: activeRingtoneId,
          volume: alarmVolume,
          loop: alarmLoop,
          maxDurationMs: 120_000,
        }
      );

      window.history.replaceState({}, '', '/');
    } else if (paramDate && paramTaskId && /^\d{4}-\d{2}-\d{2}$/.test(paramDate)) {
      window.history.replaceState({}, '', '/');
    }
  }, [
    activeRingtoneId,
    activeRingtoneName,
    alarmLoop,
    alarmVolume,
    focusAndHighlightTask,
    leadMinutes,
  ]);

  useEffect(() => {
    checkAlarmUrlTrigger();

    const handleFocus = () => checkAlarmUrlTrigger();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkAlarmUrlTrigger();
      }
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [checkAlarmUrlTrigger]);

  const refreshPushDiagnostics = useCallback(async () => {
    const status = await checkBackgroundPushStatus();
    setPushStatus(status);
    setBackgroundPushEnabled(status.connected);
    if (typeof Notification !== 'undefined') {
      setNotificationPermission(Notification.permission);
    }
    setAudioUnlocked(isAudioUnlocked() || BrowserAlarmEngine.isAudioUnlocked());
  }, []);

  // Refresh live Background Push & Audio permission states on mount and whenever Settings or Alarm Settings opens
  useEffect(() => {
    void refreshPushDiagnostics();
  }, [refreshPushDiagnostics, isAlarmSettingsOpen, isSettingsOpen, pushSessionVersion]);

  // Automatically subscribe & register timezone whenever browser notifications are granted (unless user toggled OFF)
  useEffect(() => {
    if (!isWebPushSupported()) return;
    if (notificationPermission !== 'granted') return;
    if (hasUserOptedOutOfPush()) return;

    let cancelled = false;
    void ensurePushSubscription(false)
      .then(() => {
        if (!cancelled) {
          setBackgroundPushEnabled(true);
          setPushSessionVersion((v) => v + 1);
          void refreshPushDiagnostics();
        }
      })
      .catch(() => {
        if (!cancelled) {
          void refreshPushDiagnostics();
        }
      });

    return () => {
      cancelled = true;
    };
  }, [notificationPermission, alarmEnabled, refreshPushDiagnostics]);

  // Show sleek update toast when a freshly deployed Service Worker takes control
  useEffect(() => {
    return onServiceWorkerUpdated(() => {
      showToast('DayGrid updated with new features!', { tone: 'success' });
    });
  }, [showToast]);

  // Fast 200ms debounce & sync of tasks, leadTimeMinutes, snoozes, and exact triggerAtUtcMs to /api/push/sync-tasks,
  // plus immediate keepalive flush if the user locks/closes the app before the debounce finishes.
  useEffect(() => {
    if (!backgroundPushEnabled) return;

    const flushSync = (keepalive = false) => {
      const todayKey = getTodayKey();
      const todayRows = dateKey === todayKey ? rows : loadDaySchedule(todayKey);
      const alarms = buildUpcomingPushAlarms(
        (dKey) => (dKey === dateKey ? rows : loadDaySchedule(dKey)),
        leadMinutes,
        alarmEnabled,
        endTimeAlarmEnabled,
        snoozedAlarms
      );
      void syncTasksToPushServer(
        {
          tasks: todayRows,
          leadTimeMinutes: leadMinutes,
          reminderMode: `${leadMinutes}m`,
          date: todayKey,
          alarmEnabled,
          endTimeAlarmEnabled,
          alarms,
        },
        { keepalive }
      ).then((result) => {
        if (result && !keepalive) {
          setPushStatus((prev) =>
            prev.connected
              ? { ...prev, scheduledTasksCount: result.synced }
              : prev
          );
        }
      });
    };

    const timer = window.setTimeout(() => flushSync(false), 200);

    const handlePageHide = () => {
      window.clearTimeout(timer);
      flushSync(true);
    };
    const handleVisibilityHidden = () => {
      if (document.visibilityState === 'hidden') {
        window.clearTimeout(timer);
        flushSync(true);
      }
    };

    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityHidden);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityHidden);
    };
  }, [
    backgroundPushEnabled,
    pushSessionVersion,
    alarmEnabled,
    leadMinutes,
    endTimeAlarmEnabled,
    snoozedAlarms,
    dateKey,
    rows,
    storageVersion,
  ]);

  // Listen for Service Worker messages ("BROWSER_ALARM_ACTION", "PLAY_LOUD_ALARM", "TRIGGER_LOUD_ALARM", "TASK_MARKED_DONE", "FOCUS_TASK")
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    const handleSWMessage = (event: MessageEvent) => {
      const data = event.data as
        | {
            type?: string;
            action?: string;
            title?: string;
            time?: string;
            timeLabel?: string;
            dateKey?: string;
            rowId?: string;
            alertKey?: string;
          }
        | undefined;

      if (data?.type === 'BROWSER_ALARM_ACTION') {
        const action = data.action === 'snooze' ? 'snooze' : 'stop';
        if (action === 'snooze') {
          const current = activeAlarmRef.current;
          const snoozeTarget: ActiveAlarmAlert = current ?? {
            alertKey: data.alertKey || `sw-snooze:${Date.now()}`,
            dateKey:
              data.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(data.dateKey)
                ? data.dateKey
                : getTodayKey(),
            rowId: data.rowId || 'snoozed',
            task:
              typeof data.title === 'string' && data.title.trim()
                ? data.title.trim().slice(0, 140)
                : 'Scheduled Task',
            startTime: '',
            timeLabel:
              typeof data.time === 'string'
                ? data.time
                : typeof data.timeLabel === 'string'
                  ? data.timeLabel
                  : '',
            reason: '',
            leadMinutes,
            ringtoneName: activeRingtoneName,
          };
          snoozeAlarmRef.current(snoozeTarget);
        } else {
          BrowserAlarmEngine.stopAlarm();
          stopLoudAlarm();
          setActiveAlarm(null);
        }
        return;
      }

      if (data?.type === 'PLAY_LOUD_ALARM' || data?.type === 'TRIGGER_LOUD_ALARM') {
        const resolvedTitle =
          typeof data.title === 'string' && data.title.trim()
            ? data.title.trim().slice(0, 140)
            : 'DayGrid Routine Alarm';
        const rawTime = data.time || data.timeLabel || '';
        const resolvedTime =
          typeof rawTime === 'string' ? rawTime.trim().slice(0, 32) : '';
        const resolvedDate =
          data.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(data.dateKey)
            ? data.dateKey
            : getTodayKey();
        const resolvedRowId = data.rowId || 'push-alarm';
        const matchedRow =
          data.rowId && resolvedDate
            ? loadDaySchedule(resolvedDate).find((r) => r.id === data.rowId)
            : undefined;

        if (data.alertKey) {
          markBrowserAlarmFired(data.alertKey);
        }
        if (data.dateKey && data.rowId) {
          focusAndHighlightTask(data.dateKey, data.rowId);
        }

        setIsAlarmSettingsOpen(false);
        setIsSettingsOpen(false);
        setIsPermissionsSetupOpen(false);
        setActiveAlarm({
          alertKey: data.alertKey || `sw-push:${Date.now()}`,
          dateKey: resolvedDate,
          rowId: resolvedRowId,
          task: matchedRow?.task || resolvedTitle,
          startTime: matchedRow?.startTime || '',
          timeLabel:
            resolvedTime || (matchedRow?.startTime ? formatTime12h(matchedRow.startTime) : ''),
          reason: matchedRow?.reason || '',
          leadMinutes,
          ringtoneName: activeRingtoneName,
        });

        void BrowserAlarmEngine.startAlarm(
          matchedRow?.task || resolvedTitle,
          resolvedTime || (matchedRow?.startTime ? formatTime12h(matchedRow.startTime) : ''),
          {
            ringtoneId: activeRingtoneId,
            volume: alarmVolume,
            loop: alarmLoop,
            maxDurationMs: 120_000,
          }
        );
      } else if (data?.type === 'TASK_MARKED_DONE' && data.dateKey && data.rowId) {
        const stored = loadDaySchedule(data.dateKey);
        const updated = stored.map((r) =>
          r.id === data.rowId ? { ...r, done: true } : r
        );
        saveDaySchedule(data.dateKey, updated);
        setStorageVersion((v) => v + 1);
        setDateKey((curr) => {
          if (curr === data.dateKey) {
            setRows(updated);
          }
          return curr;
        });
        BrowserAlarmEngine.stopAlarm();
        stopLoudAlarm();
        setActiveAlarm((curr) => (curr?.rowId === data.rowId ? null : curr));
        setSnoozedAlarms((prev) => prev.filter((s) => s.rowId !== data.rowId));
      } else if (data?.type === 'FOCUS_TASK' && data.dateKey && data.rowId) {
        focusAndHighlightTask(data.dateKey, data.rowId);
      }
    };

    navigator.serviceWorker.addEventListener('message', handleSWMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSWMessage);
    };
  }, [
    activeRingtoneId,
    activeRingtoneName,
    alarmLoop,
    alarmVolume,
    focusAndHighlightTask,
    leadMinutes,
  ]);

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

  // Persist rows to localStorage + mirror to IndexedDB + notify Service Worker
  const persistDay = useCallback(
    (targetDateKey: string, nextRows: ScheduleRow[]) => {
      saveDaySchedule(targetDateKey, nextRows);
      setStorageVersion((v) => v + 1);
      void mirrorDayToIndexedDB(targetDateKey, nextRows).then(() =>
        syncServiceWorkerSchedules(leadMinutes, alarmEnabled, endTimeAlarmEnabled)
      );
    },
    [leadMinutes, alarmEnabled, endTimeAlarmEnabled]
  );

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
      setSnoozedAlarms((prev) => prev.filter((s) => s.rowId !== rowId));
      setActiveAlarm((curr) => {
        if (curr && curr.rowId === rowId) {
          stopLoudAlarm();
          return null;
        }
        return curr;
      });
    },
    [commitRows, dateKey]
  );

  const handleUpdateCell = useCallback(
    <K extends keyof ScheduleRow>(rowId: string, field: K, value: ScheduleRow[K]) => {
      commitRows(dateKey, (prev) =>
        prev.map((row) => (row.id === rowId ? { ...row, [field]: value } : row))
      );
    },
    [commitRows, dateKey]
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
      setSnoozedAlarms((prev) => prev.filter((s) => s.rowId !== rowId));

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
          void mirrorAllDaysToIndexedDB(getAllStoredDays()).then(() =>
            syncServiceWorkerSchedules(loadLeadMinutes(), alarmEnabled)
          );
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
    [dateKey, alarmEnabled, showToast]
  );

  // Custom Ringtone IndexedDB handlers
  const handleUploadCustomRingtone = useCallback(
    async (file: File, customName?: string) => {
      const saved = await saveCustomRingtone(file, customName);
      setCustomRingtones((prev) => [saved, ...prev]);
      setActiveRingtoneId(saved.id);
      showToast(`Saved "${saved.name}" offline and set as active ringtone.`, {
        tone: 'success',
      });
    },
    [showToast]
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
      setCustomRingtones((prev) => prev.filter((item) => item.id !== id));
      setActiveRingtoneId((curr) => (curr === id ? 'builtin:digital' : curr));
      showToast(
        target ? `Deleted "${target.name}".` : 'Custom ringtone deleted.',
        { tone: 'neutral' }
      );
    },
    [customRingtones, showToast]
  );

  // Fire native OS / Service Worker notification helper (with timeout fallback so it never hangs)
  const dispatchNativeNotification = useCallback(
    async (
      title: string,
      body: string,
      tag: string,
      data?: Record<string, unknown>,
      optionsOverride?: { vibrate?: number[]; requestIfDefault?: boolean }
    ) => {
      if (typeof Notification === 'undefined') {
        return false;
      }

      let permission = Notification.permission;
      if (permission === 'default' && optionsOverride?.requestIfDefault) {
        try {
          permission = await Notification.requestPermission();
          setNotificationPermission(permission);
        } catch {
          return false;
        }
      }
      if (permission !== 'granted') {
        return false;
      }

      const options: NotificationOptions & {
        vibrate?: number[];
        renotify?: boolean;
      } = {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag,
        requireInteraction: true,
        renotify: true,
        vibrate: optionsOverride?.vibrate ?? [600, 150, 600, 150, 800],
        data,
      };

      try {
        if ('serviceWorker' in navigator) {
          const existingReg = await navigator.serviceWorker.getRegistration();
          const reg =
            existingReg?.active
              ? existingReg
              : await Promise.race([
                  navigator.serviceWorker.ready,
                  new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1200)),
                ]);
          if (reg && typeof reg.showNotification === 'function') {
            await reg.showNotification(title, options);
            return true;
          }
        }
      } catch {
        // Fall through to window Notification
      }

      try {
        const n = new Notification(title, options);
        n.onclick = () => {
          window.focus();
          n.close();
        };
        return true;
      } catch {
        return false;
      }
    },
    []
  );

  const handleArmAudio = useCallback(() => {
    void unlockAlarmAudio().then((ok) => {
      setAudioUnlocked(ok);
      if (ok) {
        showToast(
          `Alarm sound armed (${leadMinutes}m timer · ${activeRingtoneName}).`,
          { tone: 'success' }
        );
      }
    });
  }, [activeRingtoneName, leadMinutes, showToast]);

  const handleToggleAlarmEnabled = useCallback(() => {
    void unlockAlarmAudio().then((ok) => {
      if (ok) setAudioUnlocked(true);
    });

    setAlarmEnabled((prev) => {
      const next = !prev;
      if (!next) {
        stopLoudAlarm();
        setActiveAlarm(null);
        showToast('Schedule alarms paused.', { tone: 'neutral' });
      } else {
        showToast(`Alarms active — rings ${leadMinutes} min before each task.`, {
          tone: 'success',
        });
      }
      return next;
    });
  }, [leadMinutes, showToast]);

  const handleToggleEndTimeAlarm = useCallback(() => {
    setEndTimeAlarmEnabled((prev) => {
      const next = !prev;
      // Clear per-row overrides on the active sheet so the global switch reflects immediately
      commitRows(dateKey, (currRows) =>
        currRows.map((row) => {
          if (typeof row.endTimeAlarm !== 'boolean') return row;
          const { endTimeAlarm: _removed, ...rest } = row;
          return rest;
        })
      );
      showToast(
        next
          ? 'End Time alarms enabled for tasks with an End Time.'
          : 'End Time alarms turned off.',
        { tone: next ? 'success' : 'neutral' }
      );
      return next;
    });
  }, [commitRows, dateKey, showToast]);

  const handleChangeLeadMinutes = useCallback(
    (mins: LeadMinutesOption) => {
      setLeadMinutes(mins);
      if (!alarmEnabled) {
        setAlarmEnabled(true);
      }
      void unlockAlarmAudio().then((ok) => {
        if (ok) setAudioUnlocked(true);
      });
      showToast(`Alarm timer set to ${mins} min before Start Time.`, {
        tone: 'neutral',
      });
    },
    [alarmEnabled, showToast]
  );

  const handleRequestOSNotifications = useCallback(async () => {
    void unlockAlarmAudio().then((ok) => {
      if (ok) setAudioUnlocked(true);
    });

    if (typeof Notification === 'undefined') {
      showToast('Browser notifications are unavailable here; in-app alarms remain active.');
      return;
    }
    if (Notification.permission === 'denied') {
      setNotificationPermission('denied');
      showToast(
        'Browser notifications are blocked in site settings. In-app alarms still work.',
        { tone: 'error' }
      );
      return;
    }

    try {
      const result = await Notification.requestPermission();
      setNotificationPermission(result);
      if (result === 'granted') {
        setAlarmEnabled(true);
        showToast('Browser notifications enabled alongside on-screen alarms.', {
          tone: 'success',
        });
        void syncServiceWorkerSchedules(leadMinutes, true);
        if (isWebPushSupported()) {
          void ensurePushSubscription(false)
            .then(() => {
              setBackgroundPushEnabled(true);
              const alarms = buildUpcomingPushAlarms(
                (dKey) => (dKey === dateKey ? rows : loadDaySchedule(dKey)),
                leadMinutes,
                true,
                endTimeAlarmEnabled
              );
              return syncTasksToPushServer({
                tasks: rows,
                reminderMode: `${leadMinutes}m`,
                date: dateKey,
                alarmEnabled: true,
                endTimeAlarmEnabled,
                alarms,
              });
            })
            .catch(() => undefined);
        }
      } else {
        showToast('Browser notifications declined — in-app alarms remain active.', {
          tone: 'neutral',
        });
      }
    } catch {
      // Ignore permission prompt error
    }
  }, [dateKey, endTimeAlarmEnabled, leadMinutes, rows, showToast]);

  const handleTestAlarm = useCallback(() => {
    void Promise.all([unlockAudio(), unlockAlarmAudio()]).then(([a, b]) => {
      if (a || b) setAudioUnlocked(true);
    });
    const exampleTrigger = formatAlarmLeadPreview('07:00', leadMinutes);
    const testAlert: ActiveAlarmAlert = {
      alertKey: `test:${Date.now()}`,
      dateKey,
      rowId: 'test',
      task: 'DayGrid Alarm Preview',
      startTime: '07:00',
      reason: `Example: a 7:00 AM task triggers this alarm at ${exampleTrigger} (${leadMinutes}m early).`,
      leadMinutes,
      ringtoneName: activeRingtoneName,
      isTest: true,
    };
    setActiveAlarm(testAlert);
    void BrowserAlarmEngine.startAlarm('DayGrid Alarm Preview', exampleTrigger, {
      ringtoneId: activeRingtoneId,
      volume: alarmVolume,
      loop: alarmLoop,
      maxDurationMs: 15_000,
      onEnded: () => {
        if (!alarmLoop) return;
        setActiveAlarm((curr) => (curr?.alertKey === testAlert.alertKey ? null : curr));
      },
    });

    if (notificationPermission === 'granted') {
      void dispatchNativeNotification(
        `DayGrid Alarm Test (${leadMinutes} min timer)`,
        `Active ringtone: ${activeRingtoneName}`,
        'daysheet-test-alarm'
      );
    }
  }, [
    activeRingtoneId,
    activeRingtoneName,
    alarmLoop,
    alarmVolume,
    dateKey,
    dispatchNativeNotification,
    leadMinutes,
    notificationPermission,
  ]);

  const handleFixBackgroundPush = useCallback(async () => {
    if (fixingPush) return;
    setFixingPush(true);
    try {
      await subscribeToBackgroundPush();
      setNotificationPermission(Notification.permission);
      setBackgroundPushEnabled(true);
      setAlarmEnabled(true);

      const todayKey = getTodayKey();
      const todayRows = dateKey === todayKey ? rows : loadDaySchedule(todayKey);
      const alarms = buildUpcomingPushAlarms(
        (dKey) => (dKey === dateKey ? rows : loadDaySchedule(dKey)),
        leadMinutes,
        true,
        endTimeAlarmEnabled,
        snoozedRef.current
      );
      await syncTasksToPushServer({
        tasks: todayRows,
        leadTimeMinutes: leadMinutes,
        reminderMode: `${leadMinutes}m`,
        date: todayKey,
        alarmEnabled: true,
        endTimeAlarmEnabled,
        alarms,
      });

      await refreshPushDiagnostics();
      showToast('Background Push connected & tasks synced for closed-app alarms!', {
        tone: 'success',
      });
    } catch (err) {
      await refreshPushDiagnostics();
      showToast(
        err instanceof Error
          ? err.message
          : 'Could not enable closed-app push notifications.',
        { tone: 'error' }
      );
    } finally {
      setFixingPush(false);
    }
  }, [
    dateKey,
    endTimeAlarmEnabled,
    fixingPush,
    leadMinutes,
    refreshPushDiagnostics,
    rows,
    showToast,
  ]);

  const handleDismissPermissionsSetup = useCallback(() => {
    setIsPermissionsSetupOpen(false);
    try {
      sessionStorage.setItem('daygrid:permissions_prompt_dismissed', '1');
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  const handleUnlockAudioFromSetup = useCallback(async () => {
    if (unlockingAudioBusy) return;
    setUnlockingAudioBusy(true);
    try {
      const [engineOk, legacyOk] = await Promise.all([
        unlockAudioWithChime(),
        unlockAlarmAudio(),
      ]);
      if (engineOk || legacyOk) {
        setAudioUnlocked(true);
        showToast('Alarm sound unlocked & ready ✓', { tone: 'success' });
      } else {
        showToast('Tap once more to unlock browser audio playback.', {
          tone: 'neutral',
        });
      }
    } finally {
      setUnlockingAudioBusy(false);
    }
  }, [showToast, unlockingAudioBusy]);

  const handleResetPushNotifications = useCallback(async () => {
    if (fixingPush) return;

    // Always unlock Web Audio right inside the user tap gesture
    void Promise.all([unlockAudio(), unlockAlarmAudio()]).then(([a, b]) => {
      if (a || b) setAudioUnlocked(true);
    });

    if (isPreviewIframe) {
      await refreshPushDiagnostics();
      showToast(
        'Preview Mode: Open live site (www.daygrid.site) to grant push & alarm permissions.',
        { tone: 'neutral' }
      );
      return;
    }

    if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
      setNotificationPermission('denied');
      setIsBlockedGuideOpen(true);
      return;
    }

    setFixingPush(true);
    try {
      await resetAndResubscribePush();
      const livePerm =
        typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
      setNotificationPermission(livePerm);
      setBackgroundPushEnabled(true);
      setAlarmEnabled(true);
      setPushSessionVersion((v) => v + 1);

      const todayKey = getTodayKey();
      const todayRows = dateKey === todayKey ? rows : loadDaySchedule(todayKey);
      const alarms = buildUpcomingPushAlarms(
        (dKey) => (dKey === dateKey ? rows : loadDaySchedule(dKey)),
        leadMinutes,
        true,
        endTimeAlarmEnabled,
        snoozedRef.current
      );
      await syncTasksToPushServer({
        tasks: todayRows,
        leadTimeMinutes: leadMinutes,
        reminderMode: `${leadMinutes}m`,
        date: todayKey,
        alarmEnabled: true,
        endTimeAlarmEnabled,
        alarms,
      });

      await refreshPushDiagnostics();
      showToast('Connected ✓ Push notifications & alarm audio are ready!', {
        tone: 'success',
      });
    } catch (err) {
      const livePerm =
        typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
      setNotificationPermission(livePerm);
      await refreshPushDiagnostics();
      if (livePerm === 'denied') {
        setIsBlockedGuideOpen(true);
      } else {
        showToast(
          err instanceof Error
            ? err.message
            : 'Could not enable or reset push notifications.',
          { tone: 'error' }
        );
      }
    } finally {
      setFixingPush(false);
    }
  }, [
    dateKey,
    endTimeAlarmEnabled,
    fixingPush,
    isPreviewIframe,
    leadMinutes,
    refreshPushDiagnostics,
    rows,
    showToast,
  ]);

  const handleRecheckBlockedPermission = useCallback(async () => {
    const livePerm =
      typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
    setNotificationPermission(livePerm);
    if (livePerm === 'denied') {
      showToast(
        'Still blocked in browser. Tap the Lock/Site Settings icon in the address bar, set Notifications to Allow, then tap again.',
        { tone: 'neutral' }
      );
      return;
    }
    setIsBlockedGuideOpen(false);
    await handleResetPushNotifications();
  }, [handleResetPushNotifications, showToast]);

  const handleToggleNotificationsPush = useCallback(
    async (nextOn: boolean) => {
      if (nextOn) {
        await handleResetPushNotifications();
        return;
      }

      if (fixingPush) return;
      setFixingPush(true);
      try {
        await unsubscribeFromBackgroundPush();
        setBackgroundPushEnabled(false);
        await refreshPushDiagnostics();
        showToast('Lock-screen push notifications turned off.', { tone: 'neutral' });
      } finally {
        setFixingPush(false);
      }
    },
    [fixingPush, handleResetPushNotifications, refreshPushDiagnostics, showToast]
  );

  const handleToggleAlarmAudio = useCallback(
    async (nextOn: boolean) => {
      if (nextOn) {
        const [engineOk, legacyOk] = await Promise.all([
          unlockAudioWithChime(),
          unlockAlarmAudio(),
        ]);
        const unlocked = engineOk || legacyOk;
        setAudioUnlocked(unlocked);
        setAlarmEnabled(true);
        saveNotificationsEnabled(true);
        showToast(
          unlocked
            ? 'Audio permission active ✓ Alarm sound unlocked!'
            : 'Alarm enabled — tap anywhere to finish unlocking browser audio.',
          { tone: unlocked ? 'success' : 'neutral' }
        );
      } else {
        BrowserAlarmEngine.stopAlarm();
        stopLoudAlarm();
        setActiveAlarm(null);
        setAlarmEnabled(false);
        saveNotificationsEnabled(false);
        showToast('Alarm sound alerts paused.', { tone: 'neutral' });
      }
    },
    [showToast]
  );

  const handleTestClosedAppAlarm = useCallback(async () => {
    if (testPushBusy) return;
    if (!isWebPushSupported()) {
      showToast('Lock-screen Web Push is not supported in this browser.', { tone: 'error' });
      return;
    }
    if (Notification.permission === 'denied') {
      setNotificationPermission('denied');
      showToast(
        'Browser notifications are blocked in site settings. Enable them to receive closed-app alerts.',
        { tone: 'error' }
      );
      return;
    }

    setTestPushBusy(true);
    try {
      await sendClosedAppTestAlarm(10);
      setNotificationPermission(Notification.permission);
      setBackgroundPushEnabled(true);

      const todayKey = getTodayKey();
      const todayRows = dateKey === todayKey ? rows : loadDaySchedule(todayKey);
      const alarms = buildUpcomingPushAlarms(
        (dKey) => (dKey === dateKey ? rows : loadDaySchedule(dKey)),
        leadMinutes,
        alarmEnabled,
        endTimeAlarmEnabled,
        snoozedRef.current
      );
      void syncTasksToPushServer({
        tasks: todayRows,
        leadTimeMinutes: leadMinutes,
        reminderMode: `${leadMinutes}m`,
        date: todayKey,
        alarmEnabled,
        endTimeAlarmEnabled,
        alarms,
      });
      void refreshPushDiagnostics();

      showToast(
        'Now close the app & lock your phone screen! Alarm will arrive in 10 seconds.',
        { tone: 'success' }
      );
    } catch (err) {
      if (typeof Notification !== 'undefined') {
        setNotificationPermission(Notification.permission);
      }
      void refreshPushDiagnostics();
      showToast(
        err instanceof Error
          ? err.message
          : 'Could not schedule closed-app alarm test.',
        { tone: 'error' }
      );
    } finally {
      setTestPushBusy(false);
    }
  }, [
    alarmEnabled,
    dateKey,
    endTimeAlarmEnabled,
    leadMinutes,
    refreshPushDiagnostics,
    rows,
    showToast,
    testPushBusy,
  ]);

  const handleTestLoudBeep = useCallback(() => {
    void unlockAudio().then((ok) => {
      if (ok) setAudioUnlocked(true);
    });
    void BrowserAlarmEngine.previewAlarm(activeRingtoneId, alarmVolume);
  }, [activeRingtoneId, alarmVolume]);

  const handleStopAlarm = useCallback(() => {
    BrowserAlarmEngine.stopAlarm();
    stopLoudAlarm();
    setActiveAlarm(null);
  }, []);

  const handleTestBrowserAlarmAndNotification = useCallback(async () => {
    void unlockAudio().then((ok) => {
      if (ok) setAudioUnlocked(true);
    });
    void BrowserAlarmEngine.previewAlarm(activeRingtoneId, alarmVolume);

    const notified = await fireBrowserAlarmNotification({
      title: '🔔 DayGrid Browser Alarm Test',
      body: `Active siren: ${activeRingtoneName} · Tap Stop Alarm or Snooze 5m to test controls.`,
      taskTitle: 'DayGrid Browser Alarm Test',
      timeLabel: formatEpochHHMM(Date.now()),
      rowId: 'browser-test',
      dateKey,
      alertKey: `browser-test:${Date.now()}`,
      requestIfDefault: true,
      onPermissionChange: setNotificationPermission,
      onBodyClickFallback: handleStopAlarm,
    });

    if (notified) {
      showToast('Playing 2s loud alarm + browser system notification!', {
        tone: 'success',
      });
    } else if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
      setNotificationPermission('denied');
      showToast(
        'Playing 2s loud alarm! Enable browser notifications in site settings to also see OS popups.',
        { tone: 'neutral' }
      );
    } else {
      showToast('Playing 2s loud browser alarm preview.', { tone: 'neutral' });
    }
  }, [activeRingtoneId, activeRingtoneName, alarmVolume, dateKey, handleStopAlarm, showToast]);

  const handleSnoozeAlarm = useCallback(
    (alert: ActiveAlarmAlert) => {
      AlarmEngine.stopAlarm();
      stopLoudAlarm();
      setActiveAlarm(null);
      const fireAtMs = Date.now() + 5 * 60_000;
      const snoozeEntry: SnoozedAlarm = {
        alertKey: `snooze:${alert.rowId}:${fireAtMs}`,
        fireAtMs,
        dateKey: alert.dateKey || getTodayKey(),
        rowId: alert.rowId || 'snoozed',
        task: alert.task || 'Scheduled Task',
        startTime: alert.startTime,
        reason: alert.reason,
        leadMinutes: alert.leadMinutes,
        alarmType: alert.alarmType,
      };
      const nextSnoozes = [
        ...snoozedRef.current.filter((s) => s.rowId !== snoozeEntry.rowId),
        snoozeEntry,
      ];
      setSnoozedAlarms(nextSnoozes);

      if (backgroundPushEnabled) {
        const todayKey = getTodayKey();
        const todayRows = dateKey === todayKey ? rows : loadDaySchedule(todayKey);
        const alarms = buildUpcomingPushAlarms(
          (dKey) => (dKey === dateKey ? rows : loadDaySchedule(dKey)),
          leadMinutes,
          alarmEnabled,
          endTimeAlarmEnabled,
          nextSnoozes
        );
        void syncTasksToPushServer({
          tasks: todayRows,
          reminderMode: `${leadMinutes}m`,
          date: todayKey,
          alarmEnabled,
          endTimeAlarmEnabled,
          alarms,
        });
      }

      showToast(
        `Snoozed "${alert.task || 'Task'}" for 5 min — will ring again at ${formatEpochHHMM(fireAtMs)}.`,
        { tone: 'neutral' }
      );
    },
    [
      alarmEnabled,
      backgroundPushEnabled,
      dateKey,
      endTimeAlarmEnabled,
      leadMinutes,
      rows,
      showToast,
    ]
  );

  snoozeAlarmRef.current = handleSnoozeAlarm;

  const handleMarkDoneFromAlarm = useCallback(
    (targetDateKey: string, rowId: string) => {
      BrowserAlarmEngine.stopAlarm();
      stopLoudAlarm();
      setActiveAlarm(null);
      setSnoozedAlarms((prev) => prev.filter((s) => s.rowId !== rowId));

      const stored = targetDateKey === dateKey ? rows : loadDaySchedule(targetDateKey);
      const updated = stored.map((r) => (r.id === rowId ? { ...r, done: true } : r));
      persistDay(targetDateKey, updated);
      if (targetDateKey === dateKey) {
        setRows(updated);
      }
      showToast('Task marked complete.', { tone: 'success' });
    },
    [dateKey, persistDay, rows, showToast]
  );

  const handleTriggerScheduledAlarm = useCallback((payload: ActiveAlarmAlert) => {
    setIsAlarmSettingsOpen(false);
    setActiveAlarm(payload);
  }, []);

  const handleClearAlarmIfMatches = useCallback((alertKey: string) => {
    setActiveAlarm((curr) => (curr?.alertKey === alertKey ? null : curr));
  }, []);

  const handleConsumeDueSnoozes = useCallback((now: number) => {
    setSnoozedAlarms((prev) => prev.filter((s) => now < s.fireAtMs));
  }, []);

  // High-precision 1-second wall-clock scheduler + simultaneous Web Audio siren & browser OS notification
  useBrowserTimerAlarm({
    alarmEnabled,
    dateKey,
    rows,
    leadMinutes,
    endTimeAlarmEnabled,
    activeRingtoneId,
    activeRingtoneName,
    alarmVolume,
    alarmLoop,
    snoozedAlarms,
    activeAlarm,
    onTickNow: setNowMs,
    onTriggerAlarm: handleTriggerScheduledAlarm,
    onClearAlarmIfMatches: handleClearAlarmIfMatches,
    onConsumeDueSnoozes: handleConsumeDueSnoozes,
    onNotificationBodyStop: handleStopAlarm,
  });

  // Global keyboard shortcuts (Alt+N add row, Alt+Left / Alt+Right navigate dates)
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (
        isAlarmSettingsOpen ||
        isSettingsOpen ||
        isMonthlyOverviewOpen ||
        isPermissionsSetupOpen ||
        isBlockedGuideOpen
      ) {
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
    isSettingsOpen,
    isMonthlyOverviewOpen,
    isPermissionsSetupOpen,
    isBlockedGuideOpen,
  ]);

  // Compute earliest upcoming alarm across Today, Tomorrow, and Snoozed queue
  const nextAlarm = useMemo<NextAlarmPreview | null>(() => {
    if (!alarmEnabled) return null;
    const candidates: NextAlarmPreview[] = [];

    for (const snooze of snoozedAlarms) {
      if (snooze.fireAtMs > nowMs - 1000) {
        candidates.push({
          dateKey: snooze.dateKey,
          rowId: snooze.rowId,
          task: snooze.task,
          startTime: snooze.startTime,
          triggerAtMs: snooze.fireAtMs,
          triggerLabel: formatEpochHHMM(snooze.fireAtMs),
          isSnoozed: true,
        });
      }
    }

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
        if (row.done) continue;
        if (row.startTime) {
          const triggerAtMs = getTaskTriggerTimestamp(dKey, row.startTime, leadMinutes);
          if (triggerAtMs !== null && triggerAtMs > nowMs) {
            candidates.push({
              dateKey: dKey,
              rowId: row.id,
              task: row.task || 'Scheduled Task',
              startTime: row.startTime,
              triggerAtMs,
              triggerLabel: formatAlarmLeadPreview(row.startTime, leadMinutes),
              alarmType: 'start',
            });
          }
        }
        if (isRowEndTimeAlarmActive(row, endTimeAlarmEnabled)) {
          const endTriggerAtMs = getTaskTriggerTimestamp(dKey, row.endTime, 0);
          if (endTriggerAtMs !== null && endTriggerAtMs > nowMs) {
            candidates.push({
              dateKey: dKey,
              rowId: row.id,
              task: row.task || 'Scheduled Task',
              startTime: row.endTime,
              triggerAtMs: endTriggerAtMs,
              triggerLabel: formatTime12h(row.endTime),
              alarmType: 'end',
            });
          }
        }
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.triggerAtMs - b.triggerAtMs);
    return candidates[0];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    alarmEnabled,
    dateKey,
    endTimeAlarmEnabled,
    leadMinutes,
    nowMs,
    rows,
    snoozedAlarms,
    storageVersion,
  ]);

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

  const sendCompletionNotification = useCallback(
    (
      targetDateKey: string,
      taskCount: number,
      streakDays: number,
      requestPermissionIfDefault = false
    ) => {
      const dateLabel = formatShortHumanDate(targetDateKey);
      const taskWord = taskCount === 1 ? 'task' : 'tasks';
      const streakSuffix = streakDays > 0 ? ` · ${streakDays}-day streak active` : '';
      const body = `You reached 100% daily completion! All ${taskCount} ${taskWord} finished for ${dateLabel}${streakSuffix}.`;

      void dispatchNativeNotification(
        'Congratulations! 🎉',
        body,
        `daysheet-celebration:${targetDateKey}`,
        {
          url: '/',
          dateKey: targetDateKey,
        },
        {
          vibrate: [200, 100, 200, 100, 400],
          requestIfDefault: requestPermissionIfDefault,
        }
      );

      if (backgroundPushEnabled) {
        void sendCelebrationPush(targetDateKey, taskCount, streakDays);
      }
    },
    [backgroundPushEnabled, dispatchNativeNotification]
  );

  // Automatically celebrate on home page & notification system whenever daily percentage hits 100%
  useEffect(() => {
    const prev = prevCompletionRef.current;

    if (!isDayComplete) {
      setDismissedCelebrationDates((curr) => {
        if (!curr[dateKey]) return curr;
        const next = { ...curr };
        delete next[dateKey];
        return next;
      });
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

      // Send OS celebration notification + celebratory toast when transitioning into 100%
      if (prev && prev.dateKey === dateKey && !prev.isComplete) {
        sendCompletionNotification(dateKey, rows.length, currentStreak, true);
        showToast('Congratulations! 🎉 You reached 100% daily completion!', {
          tone: 'success',
        });
      }
    }

    prevCompletionRef.current = { dateKey, isComplete: isDayComplete };
  }, [
    activeAlarm,
    currentStreak,
    dateKey,
    isDayComplete,
    rows.length,
    sendCompletionNotification,
    showToast,
  ]);

  const handleReplayCelebration = useCallback(() => {
    setCelebrationBurstNonce((n) => n + 1);
    if (!activeAlarm) {
      playCelebrationChime();
    }
    sendCompletionNotification(dateKey, rows.length, currentStreak, true);
  }, [activeAlarm, currentStreak, dateKey, rows.length, sendCompletionNotification]);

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
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 transition-colors duration-150">
      <AnalyticsHeader
        theme={theme}
        notificationsEnabled={alarmEnabled}
        leadMinutes={leadMinutes}
        totalRows={rows.length}
        showFilterBar={showFilterBar}
        pushConnected={pushStatus.connected}
        onToggleFilterBar={() => setShowFilterBar((prev) => !prev)}
        onOpenAlarmSettings={() => setIsAlarmSettingsOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenMonthlyOverview={() => setIsMonthlyOverviewOpen(true)}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onQuickAddRow={() => handleAddRow('task')}
        onCopyYesterday={handleCopyYesterday}
        onSaveTemplate={handleSaveTemplate}
        onExportCSV={handleExportCSV}
        onExportJSON={handleExportJSON}
        onImportJSONFile={handleImportJSONFile}
      />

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
        endTimeAlarmEnabled={endTimeAlarmEnabled}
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

      {/* High-Visibility Ringing Alarm Modal */}
      <AlarmRingingModal
        alert={activeAlarm}
        onStopAlarm={handleStopAlarm}
        onSnoozeAlarm={handleSnoozeAlarm}
        onMarkTaskDone={handleMarkDoneFromAlarm}
      />

      {/* Alarm Timer & Ringtone Settings Modal (opened from Notification Symbol) */}
      <AlarmSettingsModal
        isOpen={isAlarmSettingsOpen}
        onClose={() => setIsAlarmSettingsOpen(false)}
        alarmEnabled={alarmEnabled}
        leadMinutes={leadMinutes}
        activeRingtoneId={activeRingtoneId}
        alarmVolume={alarmVolume}
        alarmLoop={alarmLoop}
        notificationPermission={notificationPermission}
        customRingtones={customRingtones}
        nextAlarm={nextAlarm}
        nowMs={nowMs}
        audioUnlocked={audioUnlocked}
        endTimeAlarmEnabled={endTimeAlarmEnabled}
        onArmAudio={handleArmAudio}
        onToggleAlarmEnabled={handleToggleAlarmEnabled}
        onToggleEndTimeAlarm={handleToggleEndTimeAlarm}
        onChangeLeadMinutes={handleChangeLeadMinutes}
        onSelectRingtone={(id) => {
          setActiveRingtoneId(id);
          if (id.startsWith('builtin:')) {
            setSelectedLoudTone(mapRingtoneIdToLoudTone(id));
          }
          void Promise.all([unlockAudio(), unlockAlarmAudio()]).then(([a, b]) => {
            if (a || b) setAudioUnlocked(true);
          });
        }}
        onChangeAlarmVolume={setAlarmVolume}
        onToggleAlarmLoop={() => setAlarmLoop((prev) => !prev)}
        onRequestOSNotifications={() => void handleRequestOSNotifications()}
        onUploadCustomRingtone={handleUploadCustomRingtone}
        onRenameCustomRingtone={handleRenameCustomRingtone}
        onDeleteCustomRingtone={handleDeleteCustomRingtone}
        onTestAlarm={handleTestAlarm}
        onTestLoudBeep={handleTestLoudBeep}
        onTestBrowserAlarmAndNotification={() => void handleTestBrowserAlarmAndNotification()}
        onTestClosedAppAlarm={() => void handleTestClosedAppAlarm()}
        pushStatus={pushStatus}
        fixingPush={fixingPush}
        onFixBackgroundPush={() => void handleFixBackgroundPush()}
        testPushBusy={testPushBusy}
      />

      {/* App Settings, Push Diagnostics & PWA Reset Modal (opened from Settings Gear Button) */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        isPreviewIframe={isPreviewIframe}
        notificationPermission={notificationPermission}
        alarmEnabled={alarmEnabled}
        audioUnlocked={audioUnlocked}
        pushStatus={pushStatus}
        fixingPush={fixingPush}
        testPushBusy={testPushBusy}
        onToggleNotificationsPush={(nextOn) => void handleToggleNotificationsPush(nextOn)}
        onToggleAlarmAudio={(nextOn) => void handleToggleAlarmAudio(nextOn)}
        onResetPushNotifications={() => void handleResetPushNotifications()}
        onTestClosedAppAlarm={() => void handleTestClosedAppAlarm()}
        onResetAndReloadApp={resetCachesAndReloadApp}
        onOpenAlarmSettings={() => setIsAlarmSettingsOpen(true)}
        onOpenPermissionsSetup={() => setIsPermissionsSetupOpen(true)}
        onOpenBlockedGuide={() => setIsBlockedGuideOpen(true)}
      />

      {/* Automatic 2-Step Permissions & Alarm Audio Setup Prompt */}
      <PermissionsSetupModal
        isOpen={isPermissionsSetupOpen && !activeAlarm && !isSettingsOpen && !isAlarmSettingsOpen}
        onDismiss={handleDismissPermissionsSetup}
        isPreviewIframe={isPreviewIframe}
        notificationPermission={notificationPermission}
        pushStatus={pushStatus}
        audioUnlocked={audioUnlocked}
        busyNotifications={fixingPush}
        busyAudio={unlockingAudioBusy}
        onAllowNotifications={() => void handleResetPushNotifications()}
        onUnlockAlarmAudio={() => void handleUnlockAudioFromSetup()}
        onOpenBlockedGuide={() => setIsBlockedGuideOpen(true)}
      />

      {/* Step-by-Step Chrome & Android Blocked Permission / Battery Guide */}
      <BlockedPermissionGuideModal
        isOpen={isBlockedGuideOpen}
        onClose={() => setIsBlockedGuideOpen(false)}
        onRecheckPermission={() => void handleRecheckBlockedPermission()}
        checking={fixingPush}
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
        onOpenAlarmSettings={() => setIsAlarmSettingsOpen(true)}
        onOpenCalendar={() => setIsMonthlyOverviewOpen(true)}
      />

      <OfflineIndicator />
      <ToastNotice toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
