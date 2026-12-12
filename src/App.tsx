import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { openNativeMobileAlarm } from './utils/nativeMobileAlarm';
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
  getTodayKey,
  importBackupFromJSON,
  loadAlarmVolume,
  loadDaySchedule,
  loadLeadMinutes,
  loadNotificationsEnabled,
  loadRingAtExactStart,
  loadRingtoneId,
  loadSavedTheme,
  saveAlarmVolume,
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
      const stored =
        resolvedDate === dateKeyRef.current
          ? rowsRef.current
          : loadDaySchedule(resolvedDate);
      const updated = stored.map((r) => (r.id === taskId ? { ...r, done: true } : r));
      saveDaySchedule(resolvedDate, updated);
      setStorageVersion((v) => v + 1);
      if (resolvedDate === dateKeyRef.current) {
        setRows(updated);
      }
      showToast('Task marked complete.', { tone: 'success' });
    },
    [showToast]
  );

  // Initialize 100% offline NotificationManager once on mount
  useEffect(() => {
    const manager = new NotificationManager({
      onAlertTriggered: (alert) => {
        setIsAlarmSettingsOpen(false);
        setActiveAlarm(alert);
      },
      onAlarmStopped: () => {
        setActiveAlarm(null);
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
    manager.leadMinutes = leadMinutes;
    manager.ringAtExactStart = ringAtExactStart;
    manager.ringtoneId = activeRingtoneId;
    manager.audio.setVolume(alarmVolume);
    manager.soundMode =
      activeRingtoneId === 'GENTLE_CHIME' || activeRingtoneId === 'SOFT_ZEN'
        ? 'GENTLE_CHIME'
        : 'LOUD_ALARM';
    managerRef.current = manager;

    void manager.init().then(() => {
      void manager.syncTasks(buildManagerTasks(dateKeyRef.current, rowsRef.current));
    });

    // Unlock Web Audio API on first user interaction so alarms never stay muted
    const handleUnlockGesture = () => {
      manager.audio.unlock();
    };
    window.addEventListener('pointerdown', handleUnlockGesture, { passive: true });
    window.addEventListener('keydown', handleUnlockGesture, { passive: true });

    // Live 1-second countdown ticker for Pre-Alarm Timer bar & Ringing modal
    const clockTimer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);

    return () => {
      window.removeEventListener('pointerdown', handleUnlockGesture);
      window.removeEventListener('keydown', handleUnlockGesture);
      window.clearInterval(clockTimer);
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
      setActiveRingtoneId((curr) => {
        if (curr.startsWith('custom:') && !items.some((r) => r.id === curr)) {
          return 'LOUD_ALARM';
        }
        return curr;
      });
    });
    return () => {
      active = false;
    };
  }, []);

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
  ]);

  // Refresh browser Notification permission state whenever settings open
  useEffect(() => {
    if (isAlarmSettingsOpen) {
      setNotificationPermission(getNotificationPermission());
      setNowMs(Date.now());
    }
  }, [isAlarmSettingsOpen]);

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

  const handleSyncNativeAlarm = useCallback(
    (row: ScheduleRow) => {
      const result = openNativeMobileAlarm({ ...row, dateKey });
      if (result === 'android') {
        showToast('Opening Phone Clock — tap ✓ to save', { tone: 'success' });
      } else if (result === 'ics') {
        showToast('Calendar alarm downloaded', { tone: 'success' });
      } else {
        showToast('Set a start time first to sync to Phone Clock.', { tone: 'error' });
      }
    },
    [dateKey, showToast]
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

  // Offline NotificationManager handlers
  const handleToggleAlarmEnabled = useCallback(async () => {
    const manager = managerRef.current;
    if (!manager) return;

    if (!alarmEnabled) {
      const perm = await manager.requestPermissionAndEnable();
      setNotificationPermission(perm === 'in-app-only' ? 'unsupported' : perm);
      setAlarmEnabled(true);
      showToast(
        leadMinutes > 0
          ? `Alarms active — pre-alarm ${leadMinutes}m before each task.`
          : 'Alarms active — rings at exact task start time.',
        { tone: 'success' }
      );
    } else {
      await manager.setConfig({ enabled: false });
      setAlarmEnabled(false);
      showToast('Schedule alarms paused.', { tone: 'neutral' });
    }
  }, [alarmEnabled, leadMinutes, showToast]);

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
      setCustomRingtones((prev) => [saved, ...prev]);
      setActiveRingtoneId(saved.id);
      void managerRef.current?.setConfig({ ringtoneId: saved.id });
      showToast(`Uploaded "${saved.name}" and set as active ringtone.`, {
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
    [customRingtones, showToast]
  );

  const handleTestAlarm = useCallback(() => {
    managerRef.current?.triggerTestAlarm();
  }, []);

  const handleStopAlarm = useCallback(() => {
    managerRef.current?.stopAlarm();
    setActiveAlarm(null);
  }, []);

  const handleMarkDoneFromAlarm = useCallback(
    (targetDateKey: string, taskId: string) => {
      managerRef.current?.stopAlarm();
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

  // Automatically celebrate on home page whenever daily percentage hits 100%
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
      if (prev && prev.dateKey === dateKey && !prev.isComplete) {
        showToast('Congratulations! 🎉 You reached 100% daily completion!', {
          tone: 'success',
        });
      }
    }

    prevCompletionRef.current = { dateKey, isComplete: isDayComplete };
  }, [activeAlarm, dateKey, isDayComplete, showToast]);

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
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 transition-colors duration-150">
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
        onSyncNativeAlarm={handleSyncNativeAlarm}
        onCopyYesterday={handleCopyYesterday}
        onClearFilters={handleClearFilters}
      />

      {/* High-Visibility Ringing Alarm Modal */}
      <AlarmRingingModal
        alert={activeAlarm}
        ringtoneName={activeRingtoneName}
        nowMs={nowMs}
        onStopAlarm={handleStopAlarm}
        onMarkTaskDone={handleMarkDoneFromAlarm}
      />

      {/* 100% Offline Notification & Ringtone Settings Modal */}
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
        nextAlarm={nextAlarm}
        nowMs={nowMs}
        isRinging={Boolean(activeAlarm)}
        onToggleAlarmEnabled={() => void handleToggleAlarmEnabled()}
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
