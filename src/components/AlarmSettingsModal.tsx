import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  Check,
  CheckCircle2,
  Music2,
  Pencil,
  Play,
  Repeat,
  Smartphone,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  BUILTIN_RINGTONES,
  CustomRingtoneRecord,
  LEAD_TIME_OPTIONS,
  LeadMinutesOption,
  NextAlarmPreview,
} from '../types/schedule';
import {
  LOUD_ALARM_TONES,
  LoudAlarmToneId,
  mapLoudToneToRingtoneId,
  mapRingtoneIdToLoudTone,
} from '../lib/alarmAudio';
import { BackgroundPushStatus } from '../lib/pushNotifications';
import { startRingtonePlayback, stopLoudAlarm } from '../utils/alarmAudio';
import { formatCountdown } from '../utils/storage';
import { NotificationTimerButton } from './NotificationTimerButton';

interface AlarmSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  alarmEnabled: boolean;
  leadMinutes: LeadMinutesOption;
  activeRingtoneId: string;
  alarmVolume: number;
  alarmLoop: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  customRingtones: CustomRingtoneRecord[];
  nextAlarm: NextAlarmPreview | null;
  nowMs: number;
  audioUnlocked: boolean;
  endTimeAlarmEnabled: boolean;
  onArmAudio: () => void;
  onToggleAlarmEnabled: () => void;
  onToggleEndTimeAlarm: () => void;
  onChangeLeadMinutes: (mins: LeadMinutesOption) => void;
  onSelectRingtone: (ringtoneId: string) => void;
  onChangeAlarmVolume: (volume: number) => void;
  onToggleAlarmLoop: () => void;
  onRequestOSNotifications: () => void;
  onUploadCustomRingtone: (file: File, customName?: string) => Promise<void>;
  onRenameCustomRingtone: (id: string, nextName: string) => Promise<void>;
  onDeleteCustomRingtone: (id: string) => Promise<void>;
  onTestAlarm: () => void;
  onTestLoudBeep: () => void;
  onTestBrowserAlarmAndNotification: () => void;
  onTestClosedAppAlarm: () => void;
  pushStatus: BackgroundPushStatus;
  fixingPush: boolean;
  onFixBackgroundPush: () => void;
  testPushBusy: boolean;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AlarmSettingsModal({
  isOpen,
  onClose,
  alarmEnabled,
  leadMinutes,
  activeRingtoneId,
  alarmVolume,
  alarmLoop,
  notificationPermission,
  customRingtones,
  nextAlarm,
  nowMs,
  audioUnlocked,
  endTimeAlarmEnabled,
  onArmAudio,
  onToggleAlarmEnabled,
  onToggleEndTimeAlarm,
  onChangeLeadMinutes,
  onSelectRingtone,
  onChangeAlarmVolume,
  onToggleAlarmLoop,
  onRequestOSNotifications,
  onUploadCustomRingtone,
  onRenameCustomRingtone,
  onDeleteCustomRingtone,
  onTestAlarm,
  onTestLoudBeep,
  onTestBrowserAlarmAndNotification,
  onTestClosedAppAlarm,
  pushStatus,
  fixingPush,
  onFixBackgroundPush,
  testPushBusy,
}: AlarmSettingsModalProps) {
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [uploadName, setUploadName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Stop any ringtone preview when modal closes or unmounts
  useEffect(() => {
    if (!isOpen && previewingId) {
      stopLoudAlarm();
      setPreviewingId(null);
    }
  }, [isOpen, previewingId]);

  useEffect(() => {
    return () => {
      if (previewingId) {
        stopLoudAlarm();
      }
    };
  }, [previewingId]);

  // Escape key closes modal
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewingId) {
          stopLoudAlarm();
          setPreviewingId(null);
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, previewingId]);

  if (!isOpen) return null;

  const handleClose = () => {
    if (previewingId) {
      stopLoudAlarm();
      setPreviewingId(null);
    }
    setEditingId(null);
    setUploadError(null);
    onClose();
  };

  const handleTogglePreview = async (ringtoneId: string) => {
    if (previewingId === ringtoneId) {
      stopLoudAlarm();
      setPreviewingId(null);
      return;
    }
    setPreviewingId(ringtoneId);
    const started = await startRingtonePlayback({
      ringtoneId,
      volume: alarmVolume,
      loop: false,
      maxDurationMs: 10_000,
      onEnded: () => {
        setPreviewingId((curr) => (curr === ringtoneId ? null : curr));
      },
    });
    if (!started) {
      setPreviewingId(null);
    }
  };

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setUploadError(null);
    const validExt = /\.(mp3|wav|ogg|m4a)$/i.test(file.name);
    const validMime = file.type.startsWith('audio/');
    if (!validExt && !validMime) {
      setUploadError('Please choose an audio file (.mp3, .wav, .ogg, or .m4a).');
      return;
    }

    setUploading(true);
    try {
      await onUploadCustomRingtone(file, uploadName);
      setUploadName('');
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Could not save custom ringtone.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleCommitRename = async (id: string) => {
    const trimmed = editingValue.trim();
    if (trimmed) {
      await onRenameCustomRingtone(id, trimmed);
    }
    setEditingId(null);
    setEditingValue('');
  };

  const handleDelete = async (id: string) => {
    if (previewingId === id) {
      stopLoudAlarm();
      setPreviewingId(null);
    }
    await onDeleteCustomRingtone(id);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="alarm-settings-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="w-full sm:max-w-xl max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-400 shrink-0">
              <BellRing className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2
                id="alarm-settings-title"
                className="font-display text-base font-semibold text-slate-900 dark:text-slate-50 truncate"
              >
                Alarm &amp; Ringtone Settings
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                100% offline Web Audio tones &amp; custom device ringtones
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <NotificationTimerButton
              enabled={alarmEnabled}
              leadMinutes={leadMinutes}
              showTimerWhenOff
              onClick={() => {
                const turningOn = !alarmEnabled;
                onToggleAlarmEnabled();
                if (turningOn && notificationPermission === 'default') {
                  onRequestOSNotifications();
                }
              }}
              ariaLabel={
                alarmEnabled
                  ? `Notifications on (${leadMinutes}m before start) — tap to turn off`
                  : `Notifications off — tap to turn on (${leadMinutes}m before start)`
              }
              title={
                alarmEnabled
                  ? `Notifications ON (${leadMinutes}m) — click to pause`
                  : 'Notifications OFF — click to turn ON'
              }
            />

            <button
              type="button"
              onClick={handleClose}
              aria-label="Close alarm settings"
              className="inline-flex items-center justify-center w-9 h-9 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* 1. Complete Alarm Timer Block (1m/5m/10m Timer & Live Countdown) */}
          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131F] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Alarm Timer
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {alarmEnabled
                    ? `Rings ${leadMinutes} min before each scheduled task`
                    : 'Notifications paused — tap the bell in the top-right to enable'}
                </p>
              </div>
              <div
                role="group"
                aria-label="Set alarm timer before task start"
                className="inline-flex items-center p-0.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                {LEAD_TIME_OPTIONS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    aria-pressed={leadMinutes === mins}
                    onClick={() => onChangeLeadMinutes(mins)}
                    className={`h-8 min-w-[44px] sm:min-w-[50px] px-2.5 sm:px-3 rounded-lg text-xs font-mono-tabular font-semibold transition-colors cursor-pointer ${
                      leadMinutes === mins
                        ? 'bg-[#2563EB] text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {mins}m
                  </button>
                ))}
              </div>
            </div>

            {/* Optional End Time Alarm Toggle */}
            <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-800">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  End Time Alarm{' '}
                  <span className="font-normal text-slate-500 dark:text-slate-400">
                    (Optional)
                  </span>
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Also ring when a task&apos;s End Time arrives (can also toggle per task)
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={endTimeAlarmEnabled}
                aria-label="Toggle optional end time alarms for all tasks"
                onClick={onToggleEndTimeAlarm}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 cursor-pointer ${
                  endTimeAlarmEnabled
                    ? 'bg-emerald-600'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    endTimeAlarmEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Live Next Alarm Preview & Audio Arm Action */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-200/80 dark:border-slate-800">
              <div className="text-xs text-slate-600 dark:text-slate-300 min-w-0 truncate">
                {!alarmEnabled ? (
                  <span className="text-slate-500 dark:text-slate-400">
                    Alarms paused — enable above to resume
                  </span>
                ) : nextAlarm ? (
                  <span>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      {nextAlarm.isSnoozed
                        ? 'Snoozed:'
                        : nextAlarm.alarmType === 'end'
                          ? 'Next End:'
                          : 'Next:'}
                    </span>{' '}
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {nextAlarm.task || 'Scheduled Task'}
                    </span>{' '}
                    <span className="font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-300">
                      at {nextAlarm.triggerLabel}
                    </span>
                    <span className="text-slate-400 dark:text-slate-600 mx-1.5" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
                      {formatCountdown(Math.max(0, nextAlarm.triggerAtMs - nowMs))}
                    </span>
                  </span>
                ) : (
                  <span className="text-slate-500 dark:text-slate-400">
                    No upcoming timed tasks right now
                  </span>
                )}
              </div>

              {alarmEnabled && !audioUnlocked && (
                <button
                  type="button"
                  onClick={onArmAudio}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Arm Sound</span>
                </button>
              )}
            </div>
          </div>

          {/* 2. Closed-App & Lock-Screen Background Push Diagnostics + 10s Test */}
          {notificationPermission !== 'unsupported' && (
            <div className="rounded-xl border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 p-3.5 space-y-3">
              {/* Live Background Push Status Badge */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Bell className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Closed-App &amp; Lock-Screen Push
                  </p>
                </div>

                {pushStatus.connected ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Background Push: Connected ✓</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={fixingPush}
                    onClick={onFixBackgroundPush}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white transition-colors cursor-pointer"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {fixingPush
                        ? 'Connecting...'
                        : 'Background Push: Not Connected — Tap to Fix'}
                    </span>
                  </button>
                )}
              </div>

              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                {pushStatus.connected
                  ? `${pushStatus.reason}${
                      typeof pushStatus.scheduledTasksCount === 'number' &&
                      pushStatus.scheduledTasksCount > 0
                        ? ` (${pushStatus.scheduledTasksCount} scheduled alarm${
                            pushStatus.scheduledTasksCount === 1 ? '' : 's'
                          } synced on server)`
                        : ''
                    }`
                  : pushStatus.reason}
              </p>

              {notificationPermission !== 'denied' && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-blue-200/60 dark:border-blue-900/50">
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Tap, close the app &amp; lock your phone screen to test real Doze wake-up.
                  </p>
                  <button
                    type="button"
                    disabled={testPushBusy}
                    onClick={onTestClosedAppAlarm}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>
                      {testPushBusy
                        ? 'Sending in 10s...'
                        : 'Test Closed-App Alarm (10s)'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 3. Browser Alarm Tone & One-Click Sound + Notification Test */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Browser Alarm Sound &amp; Tone
                </h3>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  Zero-dependency Web Audio siren · Plays loudly offline &amp; in background tabs
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (previewingId) {
                    stopLoudAlarm();
                    setPreviewingId(null);
                  }
                  onTestLoudBeep();
                }}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>Test Loud Sound</span>
              </button>
            </div>

            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131F] p-3 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <label
                  htmlFor="browser-alarm-tone-select"
                  className="text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
                >
                  Browser Alarm Tone
                </label>
                <select
                  id="browser-alarm-tone-select"
                  value={mapRingtoneIdToLoudTone(activeRingtoneId)}
                  onChange={(e) => {
                    const toneId = e.target.value as LoudAlarmToneId;
                    onSelectRingtone(mapLoudToneToRingtoneId(toneId));
                  }}
                  className="flex-1 h-9 px-3 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 cursor-pointer"
                >
                  {LOUD_ALARM_TONES.map((tone) => (
                    <option key={tone.id} value={tone.id}>
                      {tone.name}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (previewingId) {
                    stopLoudAlarm();
                    setPreviewingId(null);
                  }
                  onTestBrowserAlarmAndNotification();
                }}
                className="w-full h-9 px-3.5 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-700 text-white inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>Test Browser Alarm &amp; Notification</span>
              </button>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800/90 rounded-xl border border-slate-200/90 dark:border-slate-800 overflow-hidden">
              {BUILTIN_RINGTONES.map((tone) => {
                const selected = activeRingtoneId === tone.id;
                const playing = previewingId === tone.id;
                return (
                  <div
                    key={tone.id}
                    className={`flex items-center justify-between gap-2.5 px-3.5 py-2.5 transition-colors ${
                      selected
                        ? 'bg-blue-50/70 dark:bg-blue-950/35'
                        : 'bg-white dark:bg-[#111723] hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectRingtone(tone.id)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <span
                        className={`inline-flex items-center justify-center w-5 h-5 rounded-full border shrink-0 transition-colors ${
                          selected
                            ? 'bg-[#2563EB] border-[#2563EB] text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {selected && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {tone.name}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {tone.description}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleTogglePreview(tone.id)}
                      aria-label={playing ? `Stop ${tone.name}` : `Preview ${tone.name}`}
                      className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium transition-colors shrink-0 cursor-pointer ${
                        playing
                          ? 'bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 hover:bg-red-200/80'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {playing ? (
                        <>
                          <Square className="w-3 h-3 fill-current" />
                          <span>Stop</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3 fill-current" />
                          <span>Play</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. Custom Ringtones (Uploaded & Saved in IndexedDB) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Your Custom Ringtones
              </h3>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                .mp3 · .wav · .ogg · .m4a (saved offline)
              </span>
            </div>

            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0D131F] p-3 space-y-2.5">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={uploadName}
                  onChange={(e) => setUploadName(e.target.value)}
                  placeholder="Optional ringtone name (e.g., Morning Guitar)"
                  aria-label="Optional custom ringtone name"
                  className="flex-1 h-9 px-3 rounded-lg text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-semibold bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploading ? 'Saving...' : 'Upload Audio'}</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".mp3,.wav,.ogg,.m4a,audio/*"
                  onChange={(e) => void handleFileSelected(e)}
                  className="sr-only"
                  aria-label="Upload custom ringtone file"
                />
              </div>
              {uploadError && (
                <p className="text-xs text-red-600 dark:text-red-400 font-medium">
                  {uploadError}
                </p>
              )}
            </div>

            {customRingtones.length > 0 && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/90 rounded-xl border border-slate-200/90 dark:border-slate-800 overflow-hidden">
                {customRingtones.map((rec) => {
                  const selected = activeRingtoneId === rec.id;
                  const playing = previewingId === rec.id;
                  const isEditing = editingId === rec.id;

                  return (
                    <div
                      key={rec.id}
                      className={`flex items-center justify-between gap-2 px-3.5 py-2.5 transition-colors ${
                        selected
                          ? 'bg-blue-50/70 dark:bg-blue-950/35'
                          : 'bg-white dark:bg-[#111723] hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      {isEditing ? (
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                          <input
                            type="text"
                            value={editingValue}
                            autoFocus
                            onChange={(e) => setEditingValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleCommitRename(rec.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            aria-label="Rename custom ringtone"
                            className="flex-1 h-8 px-2.5 rounded-lg text-xs border border-blue-500 bg-white dark:bg-[#0D131F] text-slate-900 dark:text-slate-100 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void handleCommitRename(rec.id)}
                            className="h-8 px-2.5 rounded-lg text-xs font-semibold bg-[#2563EB] text-white hover:bg-blue-700 cursor-pointer"
                          >
                            Save
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onSelectRingtone(rec.id)}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <span
                            className={`inline-flex items-center justify-center w-5 h-5 rounded-full border shrink-0 transition-colors ${
                              selected
                                ? 'bg-[#2563EB] border-[#2563EB] text-white'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {selected && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                              <Music2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                              <span className="truncate">{rec.name}</span>
                            </p>
                            <p className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                              Custom audio · {formatFileSize(rec.size)}
                            </p>
                          </div>
                        </button>
                      )}

                      {!isEditing && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleTogglePreview(rec.id)}
                            aria-label={playing ? `Stop ${rec.name}` : `Preview ${rec.name}`}
                            className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                              playing
                                ? 'bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                            }`}
                          >
                            {playing ? (
                              <>
                                <Square className="w-3 h-3 fill-current" />
                                <span>Stop</span>
                              </>
                            ) : (
                              <>
                                <Play className="w-3 h-3 fill-current" />
                                <span>Play</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(rec.id);
                              setEditingValue(rec.name);
                            }}
                            aria-label={`Rename ${rec.name}`}
                            title="Rename ringtone"
                            className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDelete(rec.id)}
                            aria-label={`Delete ${rec.name}`}
                            title="Delete ringtone"
                            className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 4. Volume, Loop Toggle & Browser Notifications */}
          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 p-3.5 space-y-3.5">
            {/* Volume Slider */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Alarm Volume</span>
                </span>
                <span className="font-mono-tabular font-semibold text-slate-700 dark:text-slate-300">
                  {Math.round(alarmVolume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={20}
                max={100}
                step={5}
                value={Math.round(alarmVolume * 100)}
                onChange={(e) => onChangeAlarmVolume(Number(e.target.value) / 100)}
                aria-label="Alarm volume percentage"
                className="w-full accent-[#2563EB] cursor-pointer"
              />
            </div>

            {/* Loop Toggle */}
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <Repeat className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Loop Alarm Sound
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {alarmLoop
                      ? 'Repeats continuously until dismissed or snoozed'
                      : 'Plays a single cycle when triggered'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={alarmLoop}
                onClick={onToggleAlarmLoop}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 cursor-pointer ${
                  alarmLoop ? 'bg-[#2563EB]' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    alarmLoop ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131F]">
          <button
            type="button"
            onClick={() => {
              if (previewingId) {
                stopLoudAlarm();
                setPreviewingId(null);
              }
              onClose();
              onTestAlarm();
            }}
            className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl text-xs font-semibold bg-[#2563EB] hover:bg-blue-700 text-white transition-colors cursor-pointer"
          >
            <Volume2 className="w-4 h-4" />
            <span>Test Alarm</span>
          </button>

          <button
            type="button"
            onClick={handleClose}
            className="inline-flex items-center justify-center h-10 px-4 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
