import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import { AlarmBanner } from './components/AlarmBanner';
import { AlarmSettingsModal } from './components/AlarmSettingsModal';
import { AnalyticsHeader } from './components/AnalyticsHeader';
import { CompletionCelebration } from './components/CompletionCelebration';
import { DateToolbar } from './components/DateToolbar';
import { MobileBottomNav } from './components/MobileBottomNav';
import { MonthlyOverviewModal } from './components/MonthlyOverviewModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ScheduleGrid } from './components/ScheduleGrid';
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
  hasAlertBeenNotifiedInIDB,
  listCustomRingtones,
  markAlertNotifiedInIDB,
  mirrorAllDaysToIndexedDB,
  mirrorDayToIndexedDB,
  renameCustomRingtone,
  saveCustomRingtone,
  syncServiceWorkerSchedules,
} from './utils/idbSync';
import {
  buildUpcomingPushAlarms,
  isWebPushSupported,
  loadWebPushSession,
  sendBackgroundPushTest,
  sendCelebrationPush,
  subscribeToBackgroundPush,
  syncAlarmsToPushServer,
  unsubscribeFromBackgroundPush,
} from './utils/webPushClient';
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

const SESSION_NOTIFIED_KEY = 'daysheet:notified_alerts';

function loadSessionNotifiedSet(): Set<string> {
  try {
    const raw = sessionStorage.getItem(SESSION_NOTIFIED_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((v) => typeof v === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

function saveSessionNotifiedSet(set: Set<string>): void {
  try {
    sessionStorage.setItem(
      SESSION_NOTIFIED_KEY,
      JSON.stringify(Array.from(set).slice(-200))
    );
  } catch {
    // Ignore storage restriction
  }
}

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
  const [backgroundPushSupported] = useState<boolean>(() => isWebPushSupported());
  const [backgroundPushEnabled, setBackgroundPushEnabled] = useState<boolean>(() =>
    Boolean(loadWebPushSession())
  );
  const [backgroundPushBusy, setBackgroundPushBusy] = useState(false);
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const [missedWhileOff, setMissedWhileOff] = useState<
    Array<{ dateKey: string; rowId: string; task: string; timeLabel: string; alarmType: 'start' | 'end' }>
  >([]);
  const [celebrationBurstNonce, setCelebrationBurstNonce] = useState(0);
  const [dismissedCelebrationDates, setDismissedCelebrationDates] = useState<Record<string, boolean>>({});
  const prevCompletionRef = useRef<{ dateKey: string; isComplete: boolean } | null>(null);

  // Modals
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
  const notifiedRef = useRef<Set<string>>(loadSessionNotifiedSet());
  const snoozedRef = useRef<SnoozedAlarm[]>([]);
  snoozedRef.current = snoozedAlarms;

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

  // Automatically unlock Web Audio API on first user tap/click/key
  useEffect(() => {
    const handleGesture = () => {
      void unlockAlarmAudio().then((ok) => {
        if (ok) setAudioUnlocked(true);
      });
    };
    window.addEventListener('pointerdown', handleGesture, { passive: true });
    window.addEventListener('keydown', handleGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleGesture);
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

  // Handle deep-link URL params (?date=YYYY-MM-DD&taskId=...) when opened from an OS/Push notification
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paramDate = params.get('date');
    const paramTaskId = params.get('taskId');
    if (paramDate && paramTaskId && /^\d{4}-\d{2}-\d{2}$/.test(paramDate)) {
      focusAndHighlightTask(paramDate, paramTaskId);
      window.history.replaceState({}, '', '/');
    }
  }, [focusAndHighlightTask]);

  // Boot / reopen catch-up: detect tasks missed within the last 2 hours while app/device was off
  useEffect(() => {
    if (!alarmEnabled) return;
    let cancelled = false;

    const runMissedCatchUp = async () => {
      const now = Date.now();
      const graceWindowMs = 2 * 60 * 60 * 1000;
      const todayKey = getTodayKey();
      const todayRows = loadDaySchedule(todayKey);
      const discovered: Array<{
        dateKey: string;
        rowId: string;
        task: string;
        timeLabel: string;
        alarmType: 'start' | 'end';
      }> = [];

      for (const row of todayRows) {
        if (row.done) continue;

        if (row.startTime) {
          const triggerMs = getTaskTriggerTimestamp(todayKey, row.startTime, leadMinutes);
          const windowEndMs = triggerMs !== null ? triggerMs + 60_000 : null;
          if (
            triggerMs !== null &&
            windowEndMs !== null &&
            now >= windowEndMs &&
            now - triggerMs <= graceWindowMs
          ) {
            const alertKey = `${todayKey}:${row.id}:${row.startTime}:${leadMinutes}`;
            if (!notifiedRef.current.has(alertKey)) {
              const alreadyInIDB = await hasAlertBeenNotifiedInIDB(alertKey);
              if (!alreadyInIDB) {
                notifiedRef.current.add(alertKey);
                saveSessionNotifiedSet(notifiedRef.current);
                void markAlertNotifiedInIDB(alertKey);
                discovered.push({
                  dateKey: todayKey,
                  rowId: row.id,
                  task: row.task || 'Scheduled Task',
                  timeLabel: formatTime12h(row.startTime),
                  alarmType: 'start',
                });
              }
            }
          }
        }

        if (isRowEndTimeAlarmActive(row, endTimeAlarmEnabled)) {
          const endTriggerMs = getTaskTriggerTimestamp(todayKey, row.endTime, 0);
          if (
            endTriggerMs !== null &&
            now >= endTriggerMs + 60_000 &&
            now - endTriggerMs <= graceWindowMs
          ) {
            const alertKey = `${todayKey}:${row.id}:end:${row.endTime}`;
            if (!notifiedRef.current.has(alertKey)) {
              const alreadyInIDB = await hasAlertBeenNotifiedInIDB(alertKey);
              if (!alreadyInIDB) {
                notifiedRef.current.add(alertKey);
                saveSessionNotifiedSet(notifiedRef.current);
                void markAlertNotifiedInIDB(alertKey);
                discovered.push({
                  dateKey: todayKey,
                  rowId: row.id,
                  task: row.task || 'Scheduled Task',
                  timeLabel: formatTime12h(row.endTime),
                  alarmType: 'end',
                });
              }
            }
          }
        }
      }

      if (!cancelled && discovered.length > 0) {
        setMissedWhileOff(discovered);
      }
    };

    void runMissedCatchUp();
    return () => {
      cancelled = true;
    };
    // Run once on startup recovery
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync upcoming alarms to the Web Push server whenever schedules or alarm settings change
  useEffect(() => {
    if (!backgroundPushEnabled) return;
    const alarms = buildUpcomingPushAlarms(
      (dKey) => (dKey === dateKey ? rows : loadDaySchedule(dKey)),
      leadMinutes,
      alarmEnabled,
      endTimeAlarmEnabled
    );
    void syncAlarmsToPushServer(alarms);
  }, [
    backgroundPushEnabled,
    alarmEnabled,
    leadMinutes,
    endTimeAlarmEnabled,
    dateKey,
    rows,
    storageVersion,
  ]);

  // Listen for Service Worker notification action messages ("Mark Done" & "FOCUS_TASK")
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    const handleSWMessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; dateKey?: string; rowId?: string }
        | undefined;
      if (data?.type === 'TASK_MARKED_DONE' && data.dateKey && data.rowId) {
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
  }, [focusAndHighlightTask]);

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
      } else {
        showToast('Browser notifications declined — in-app alarms remain active.', {
          tone: 'neutral',
        });
      }
    } catch {
      // Ignore permission prompt error
    }
  }, [leadMinutes, showToast]);

  const handleToggleBackgroundPush = useCallback(async () => {
    if (backgroundPushBusy) return;
    setBackgroundPushBusy(true);
    try {
      if (backgroundPushEnabled) {
        await unsubscribeFromBackgroundPush();
        setBackgroundPushEnabled(false);
        showToast('Background Web Push disabled for this device.', { tone: 'neutral' });
      } else {
        await subscribeToBackgroundPush();
        setNotificationPermission(getInitialNotificationPermission());
        setBackgroundPushEnabled(true);
        setAlarmEnabled(true);
        const alarms = buildUpcomingPushAlarms(
          (dKey) => (dKey === dateKey ? rows : loadDaySchedule(dKey)),
          leadMinutes,
          true,
          endTimeAlarmEnabled
        );
        const res = await syncAlarmsToPushServer(alarms);
        showToast(
          `Background Push enabled (${res?.synced ?? alarms.length} upcoming alerts synced).`,
          { tone: 'success' }
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not update Background Push setting.';
      showToast(msg, { tone: 'error' });
    } finally {
      setBackgroundPushBusy(false);
    }
  }, [
    backgroundPushBusy,
    backgroundPushEnabled,
    dateKey,
    endTimeAlarmEnabled,
    leadMinutes,
    rows,
    showToast,
  ]);

  const handleTestBackgroundPush = useCallback(async () => {
    if (backgroundPushBusy) return;
    setBackgroundPushBusy(true);
    try {
      const firstPending = rows.find((r) => !r.done);
      await sendBackgroundPushTest(leadMinutes, dateKey, firstPending?.id);
      showToast('Background push sent — check your system notification shade.', {
        tone: 'success',
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not deliver background push test.';
      showToast(msg, { tone: 'error' });
    } finally {
      setBackgroundPushBusy(false);
    }
  }, [backgroundPushBusy, dateKey, leadMinutes, rows, showToast]);

  const handleTestAlarm = useCallback(() => {
    void unlockAlarmAudio().then((ok) => {
      if (ok) setAudioUnlocked(true);
    });
    const exampleTrigger =
      leadMinutes === 5 ? '6:55 AM' : leadMinutes === 1 ? '6:59 AM' : '6:50 AM';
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
    void startRingtonePlayback({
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

  const handleStopAlarm = useCallback(() => {
    stopLoudAlarm();
    setActiveAlarm(null);
  }, []);

  const handleSnoozeAlarm = useCallback(
    (alert: ActiveAlarmAlert) => {
      stopLoudAlarm();
      setActiveAlarm(null);
      const fireAtMs = Date.now() + 2 * 60_000;
      const snoozeEntry: SnoozedAlarm = {
        alertKey: `snooze:${alert.rowId}:${fireAtMs}`,
        fireAtMs,
        dateKey: alert.dateKey,
        rowId: alert.rowId,
        task: alert.task,
        startTime: alert.startTime,
        reason: alert.reason,
        leadMinutes: alert.leadMinutes,
        alarmType: alert.alarmType,
      };
      setSnoozedAlarms((prev) => [
        ...prev.filter((s) => s.rowId !== alert.rowId),
        snoozeEntry,
      ]);
      showToast(
        `Snoozed "${alert.task || 'Task'}" — will ring again at ${formatEpochHHMM(fireAtMs)}.`,
        { tone: 'neutral' }
      );
    },
    [showToast]
  );

  const handleMarkDoneFromAlarm = useCallback(
    (targetDateKey: string, rowId: string) => {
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

  // 1-second precision alarm scheduler (checks Today + Tomorrow midnight wrap + 2-min Snoozes)
  useEffect(() => {
    const triggerAlertNow = (payload: ActiveAlarmAlert, categoryLabel?: string) => {
      setIsAlarmSettingsOpen(false);
      setActiveAlarm(payload);
      void startRingtonePlayback({
        ringtoneId: activeRingtoneId,
        volume: alarmVolume,
        loop: alarmLoop,
        maxDurationMs: 60_000,
        onEnded: () => {
          if (!alarmLoop) return;
          setActiveAlarm((curr) => (curr?.alertKey === payload.alertKey ? null : curr));
        },
      });

      const isEnd = payload.alarmType === 'end';
      const title = payload.isSnoozed
        ? `Snoozed ${isEnd ? 'End Time' : 'Alarm'}: ${payload.task || 'Scheduled Task'}`
        : isEnd
          ? `End Time Reached: ${payload.task || 'Scheduled Task'}`
          : `Starts in ${payload.leadMinutes} min: ${payload.task || 'Scheduled Task'}`;
      const body = [
        payload.startTime
          ? `${isEnd ? 'End Time' : 'Start Time'}: ${formatTime12h(payload.startTime)}${
              categoryLabel ? ` (${categoryLabel})` : ''
            }`
          : '',
        payload.reason.trim() ? `Note: ${payload.reason.trim()}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      void dispatchNativeNotification(title, body, `daysheet-alarm:${payload.alertKey}`, {
        url: '/',
        dateKey: payload.dateKey,
        rowId: payload.rowId,
      });
    };

    const tickAndCheck = async () => {
      const now = Date.now();
      setNowMs(now);
      if (!alarmEnabled) return;

      // 1) Check due 2-minute snoozed alarms
      const dueSnoozes = snoozedRef.current.filter((s) => now >= s.fireAtMs);
      if (dueSnoozes.length > 0) {
        setSnoozedAlarms((prev) => prev.filter((s) => now < s.fireAtMs));
        for (const snooze of dueSnoozes) {
          triggerAlertNow({
            alertKey: snooze.alertKey,
            dateKey: snooze.dateKey,
            rowId: snooze.rowId,
            task: snooze.task,
            startTime: snooze.startTime,
            reason: snooze.reason,
            leadMinutes: snooze.leadMinutes,
            ringtoneName: activeRingtoneName,
            alarmType: snooze.alarmType,
            isSnoozed: true,
          });
        }
      }

      // 2) Check scheduled unchecked tasks across Today & Tomorrow (handles 00:00 -> 23:55 rollover)
      const todayKey = getTodayKey();
      const tomorrowKey = shiftDateKey(todayKey, 1);
      const checkPairs: Array<{ dKey: string; list: ScheduleRow[] }> = [
        { dKey: todayKey, list: dateKey === todayKey ? rows : loadDaySchedule(todayKey) },
        {
          dKey: tomorrowKey,
          list: dateKey === tomorrowKey ? rows : loadDaySchedule(tomorrowKey),
        },
      ];

      for (const { dKey, list } of checkPairs) {
        for (const row of list) {
          if (row.done) continue;

          // 2a) Start Time Alarm (leadMinutes before startTime)
          if (row.startTime) {
            const triggerMs = getTaskTriggerTimestamp(dKey, row.startTime, leadMinutes);
            if (triggerMs !== null && now >= triggerMs && now < triggerMs + 60_000) {
              const alertKey = `${dKey}:${row.id}:${row.startTime}:${leadMinutes}`;
              if (!notifiedRef.current.has(alertKey)) {
                const alreadyInIDB = await hasAlertBeenNotifiedInIDB(alertKey);
                if (alreadyInIDB) {
                  notifiedRef.current.add(alertKey);
                } else {
                  notifiedRef.current.add(alertKey);
                  saveSessionNotifiedSet(notifiedRef.current);
                  void markAlertNotifiedInIDB(alertKey);

                  triggerAlertNow(
                    {
                      alertKey,
                      dateKey: dKey,
                      rowId: row.id,
                      task: row.task || 'Scheduled Task',
                      startTime: row.startTime,
                      reason: row.reason,
                      leadMinutes,
                      ringtoneName: activeRingtoneName,
                      alarmType: 'start',
                    },
                    row.category
                  );
                }
              }
            }
          }

          // 2b) Optional End Time Alarm (at exact endTime)
          if (isRowEndTimeAlarmActive(row, endTimeAlarmEnabled)) {
            const endTriggerMs = getTaskTriggerTimestamp(dKey, row.endTime, 0);
            if (
              endTriggerMs !== null &&
              now >= endTriggerMs &&
              now < endTriggerMs + 60_000
            ) {
              const alertKey = `${dKey}:${row.id}:end:${row.endTime}`;
              if (!notifiedRef.current.has(alertKey)) {
                const alreadyInIDB = await hasAlertBeenNotifiedInIDB(alertKey);
                if (alreadyInIDB) {
                  notifiedRef.current.add(alertKey);
                } else {
                  notifiedRef.current.add(alertKey);
                  saveSessionNotifiedSet(notifiedRef.current);
                  void markAlertNotifiedInIDB(alertKey);

                  triggerAlertNow(
                    {
                      alertKey,
                      dateKey: dKey,
                      rowId: row.id,
                      task: row.task || 'Scheduled Task',
                      startTime: row.endTime,
                      reason: row.reason,
                      leadMinutes: 0,
                      ringtoneName: activeRingtoneName,
                      alarmType: 'end',
                    },
                    row.category
                  );
                }
              }
            }
          }
        }
      }
    };

    void tickAndCheck();
    const intervalId = window.setInterval(() => {
      void tickAndCheck();
    }, 1000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void tickAndCheck();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    activeRingtoneId,
    activeRingtoneName,
    alarmEnabled,
    alarmLoop,
    alarmVolume,
    dateKey,
    dispatchNativeNotification,
    endTimeAlarmEnabled,
    leadMinutes,
    rows,
  ]);

  // Global keyboard shortcuts (Alt+N add row, Alt+Left / Alt+Right navigate dates)
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (isAlarmSettingsOpen || isMonthlyOverviewOpen) return;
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
        onToggleFilterBar={() => setShowFilterBar((prev) => !prev)}
        onOpenAlarmSettings={() => setIsAlarmSettingsOpen(true)}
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

      {/* Missed While Device Was Off / Closed Catch-Up Summary */}
      {missedWhileOff.length > 0 && (
        <div className="max-w-[1160px] mx-auto px-3 sm:px-6 mb-3">
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/35 text-amber-950 dark:text-amber-100"
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <BellRing className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-xs font-semibold">
                  Missed While Device Was Off / Closed ({missedWhileOff.length})
                </p>
                <p className="text-xs text-amber-800 dark:text-amber-200/90 truncate">
                  {missedWhileOff
                    .slice(0, 3)
                    .map(
                      (m) =>
                        `${m.task} (${m.alarmType === 'end' ? 'End ' : ''}${m.timeLabel})`
                    )
                    .join(' · ')}
                  {missedWhileOff.length > 3 ? ` +${missedWhileOff.length - 3} more` : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const first = missedWhileOff[0];
                  if (first) {
                    focusAndHighlightTask(first.dateKey, first.rowId);
                  }
                  setMissedWhileOff([]);
                }}
                className="h-8 px-3 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white transition-colors cursor-pointer"
              >
                Review
              </button>
              <button
                type="button"
                onClick={() => setMissedWhileOff([])}
                aria-label="Dismiss missed tasks summary"
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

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

      {/* Interactive Centered Ringing Alarm Modal */}
      <AlarmBanner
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
          void unlockAlarmAudio().then((ok) => {
            if (ok) setAudioUnlocked(true);
          });
        }}
        onChangeAlarmVolume={setAlarmVolume}
        onToggleAlarmLoop={() => setAlarmLoop((prev) => !prev)}
        onRequestOSNotifications={() => void handleRequestOSNotifications()}
        onUploadCustomRingtone={handleUploadCustomRingtone}
        onRenameCustomRingtone={handleRenameCustomRingtone}
        onDeleteCustomRingtone={handleDeleteCustomRingtone}
        onTestAlarm={handleTestAlarm}
        backgroundPushSupported={backgroundPushSupported}
        backgroundPushEnabled={backgroundPushEnabled}
        backgroundPushBusy={backgroundPushBusy}
        onToggleBackgroundPush={() => void handleToggleBackgroundPush()}
        onTestBackgroundPush={() => void handleTestBackgroundPush()}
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
