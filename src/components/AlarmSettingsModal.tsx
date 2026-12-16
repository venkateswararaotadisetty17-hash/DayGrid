import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  Check,
  Clock,
  Music,
  Music2,
  Pencil,
  Play,
  Send,
  Sliders,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume1,
  Volume2,
  X,
} from 'lucide-react';
import { CustomRingtoneRecord } from '../lib/ringtones-db';
import {
  DEFAULT_RINGTONES,
  LEAD_TIME_OPTIONS,
  LeadMinutesOption,
  NextAlarmPreview,
} from '../types/schedule';
import { ANDROID_APK_URL } from '../utils/appUpdater';
import { isNativeCapacitorApp } from '../utils/capacitorNativeAlarm';
import { formatPreciseCountdown, formatTime12h } from '../utils/storage';
import { InAppBrowserInfo, PushSyncStatus } from '../utils/webPushClient';

export type AlarmSettingsTab = 'ringtones' | 'schedule';

interface AlarmSettingsModalProps {
  isOpen: boolean;
  initialTab?: AlarmSettingsTab;
  onClose: () => void;
  alarmEnabled: boolean;
  leadMinutes: LeadMinutesOption;
  ringAtExactStart: boolean;
  activeRingtoneId: string;
  activeRingtoneName: string;
  alarmVolume: number;
  customRingtones: CustomRingtoneRecord[];
  notificationPermission: NotificationPermission | 'unsupported';
  inAppBrowser: InAppBrowserInfo;
  pushStatus: PushSyncStatus | 'idle' | 'syncing';
  pushStatusError: string | null;
  isSendingTestPush: boolean;
  isNativeApp?: boolean;
  overlayGranted?: boolean;
  exactAlarmGranted?: boolean;
  overlayBannerEnabled?: boolean;
  nextAlarm: NextAlarmPreview | null;
  nowMs: number;
  isRinging: boolean;
  onToggleAlarmEnabled: () => void;
  onEnablePushSync: () => void;
  onTestBackgroundPush: () => void;
  onTestNativeAlarm?: () => void;
  onToggleOverlayBanner?: (nextEnabled: boolean) => void;
  onRequestNotificationPermission?: () => void;
  onRequestOverlayPermission?: () => void;
  onRequestExactAlarmPermission?: () => void;
  onChangeLeadMinutes: (mins: LeadMinutesOption) => void;
  onToggleRingAtExactStart: () => void;
  onChangeAlarmVolume: (volume: number) => void;
  onSelectRingtone: (ringtoneId: string) => void;
  onPreviewRingtone: (ringtoneId: string, onEnded: () => void) => Promise<void>;
  onStopPreview: () => void;
  onUploadCustomRingtone: (file: File, customName?: string) => Promise<void>;
  onRenameCustomRingtone: (id: string, nextName: string) => Promise<void>;
  onDeleteCustomRingtone: (id: string) => Promise<void>;
  onTestAlarm: () => void;
  onStopAlarm: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AlarmSettingsModal({
  isOpen,
  initialTab = 'ringtones',
  onClose,
  alarmEnabled,
  leadMinutes,
  ringAtExactStart,
  activeRingtoneId,
  activeRingtoneName,
  alarmVolume,
  customRingtones,
  notificationPermission,
  inAppBrowser,
  pushStatus,
  pushStatusError,
  isSendingTestPush,
  isNativeApp = false,
  overlayGranted = false,
  exactAlarmGranted = false,
  overlayBannerEnabled = true,
  nextAlarm,
  nowMs,
  isRinging,
  onToggleAlarmEnabled,
  onEnablePushSync,
  onTestBackgroundPush,
  onTestNativeAlarm,
  onToggleOverlayBanner,
  onRequestNotificationPermission,
  onRequestOverlayPermission,
  onRequestExactAlarmPermission,
  onChangeLeadMinutes,
  onToggleRingAtExactStart,
  onChangeAlarmVolume,
  onSelectRingtone,
  onPreviewRingtone,
  onStopPreview,
  onUploadCustomRingtone,
  onRenameCustomRingtone,
  onDeleteCustomRingtone,
  onTestAlarm,
  onStopAlarm,
}: AlarmSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<AlarmSettingsTab>(initialTab);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [uploadName, setUploadName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  // Stop any ringtone preview when modal closes
  useEffect(() => {
    if (!isOpen && previewingId) {
      onStopPreview();
      setPreviewingId(null);
    }
  }, [isOpen, previewingId, onStopPreview]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewingId) {
          onStopPreview();
          setPreviewingId(null);
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, previewingId, onStopPreview]);

  if (!isOpen) return null;

  const handleClose = () => {
    if (previewingId) {
      onStopPreview();
      setPreviewingId(null);
    }
    setEditingId(null);
    setUploadError(null);
    setIsDraggingFile(false);
    onClose();
  };

  const handleTogglePreview = async (ringtoneId: string) => {
    if (previewingId === ringtoneId) {
      onStopPreview();
      setPreviewingId(null);
      return;
    }
    setPreviewingId(ringtoneId);
    await onPreviewRingtone(ringtoneId, () => {
      setPreviewingId((curr) => (curr === ringtoneId ? null : curr));
    });
  };

  const processUploadFile = async (file: File) => {
    setUploadError(null);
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

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await processUploadFile(file);
  };

  const handleDropFile = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDraggingFile(false);
    if (uploading) return;
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    await processUploadFile(file);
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
      onStopPreview();
      setPreviewingId(null);
    }
    await onDeleteCustomRingtone(id);
  };

  const volumePercent = Math.round(alarmVolume * 100);

  const permissionStatusText = isNativeApp
    ? notificationPermission === 'granted'
      ? 'Android System AlarmManager: Active ✓'
      : notificationPermission === 'denied'
        ? 'Notification permission denied — enable in Android App Settings'
        : 'Tap Enable Alarms to grant Android exact alarm access'
    : inAppBrowser.isInAppBrowser
      ? `In-app browser (${inAppBrowser.browserName}) — Tap ⋮ → Open in Chrome`
      : notificationPermission === 'granted'
        ? pushStatus === 'subscribed'
          ? 'Lock-screen Web Push: Connected ✓'
          : pushStatus === 'syncing'
            ? 'Syncing lock-screen Web Push…'
            : pushStatus === 'error'
              ? pushStatusError || 'Push sync failed — tap Sync Push below'
              : 'Browser notifications: Granted ✓'
        : notificationPermission === 'denied'
          ? 'Notifications blocked — allow in browser site settings'
          : notificationPermission === 'unsupported'
            ? 'In-app alarm sound active (Web Push unsupported)'
            : 'Tap Enable Push to receive lock-screen alarms';

  const permissionStatusColor = isNativeApp
    ? notificationPermission === 'granted'
      ? 'text-emerald-600 dark:text-emerald-400'
      : notificationPermission === 'denied'
        ? 'text-red-600 dark:text-red-400'
        : 'text-slate-500 dark:text-slate-400'
    : inAppBrowser.isInAppBrowser
      ? 'text-amber-600 dark:text-amber-400'
      : notificationPermission === 'granted' && pushStatus !== 'error'
        ? 'text-emerald-600 dark:text-emerald-400'
        : notificationPermission === 'denied' || pushStatus === 'error'
          ? 'text-red-600 dark:text-red-400'
          : 'text-slate-500 dark:text-slate-400';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="alarm-settings-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/65 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="w-full sm:max-w-xl max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] shadow-2xl overflow-hidden">
        {/* Mobile grab bar */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-400 shrink-0">
              <BellRing className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2
                id="alarm-settings-title"
                className="font-display text-base font-semibold text-slate-900 dark:text-slate-50 truncate"
              >
                Ringtones &amp; Alarms
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Active tone: <span className="font-medium text-slate-700 dark:text-slate-200">{activeRingtoneName}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close alarm settings"
            className="inline-flex items-center justify-center w-9 h-9 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Persistent Master Switch + Tab Switcher */}
        <div className="px-5 pt-3 pb-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131F] space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`inline-flex items-center justify-center w-8 h-8 rounded-lg shrink-0 transition-colors ${
                  alarmEnabled
                    ? 'bg-emerald-100 dark:bg-emerald-950/75 text-emerald-700 dark:text-emerald-400'
                    : 'bg-slate-200/80 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                }`}
              >
                <Bell className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {alarmEnabled
                    ? leadMinutes > 0
                      ? `Alarms On · ${leadMinutes}m before start${ringAtExactStart ? ' + exact time' : ''}`
                      : 'Alarms On · Exact task start time'
                    : 'Task Alarms Paused'}
                </p>
                <p className={`text-[11px] font-medium truncate ${permissionStatusColor}`}>
                  {permissionStatusText}
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={alarmEnabled}
              aria-label="Toggle offline task notifications and alarms"
              onClick={onToggleAlarmEnabled}
              className="inline-flex items-center justify-center min-h-[38px] min-w-[52px] shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 rounded-full"
            >
              <span
                className={`relative inline-flex items-center w-12 h-6.5 rounded-full p-0.5 transition-colors duration-200 ${
                  alarmEnabled
                    ? 'bg-emerald-500'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`w-5.5 h-5.5 rounded-full bg-white shadow-sm transform transition-transform duration-200 ${
                    alarmEnabled ? 'translate-x-5.5' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>
          </div>

          {!isNativeApp && inAppBrowser.isInAppBrowser && (
            <div className="rounded-xl border border-amber-300/80 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 flex items-start gap-2 text-[11px] text-amber-950 dark:text-amber-200 leading-snug">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong>{inAppBrowser.browserName}</strong> blocks background notifications. Tap{' '}
                <strong>⋮ → Open in Chrome</strong> for reliable lock-screen alarms.
              </span>
            </div>
          )}

          {isNativeApp &&
            (notificationPermission !== 'granted' || !overlayGranted || !exactAlarmGranted) && (
              <div className="rounded-xl border border-amber-300/80 dark:border-amber-700/70 bg-amber-50/80 dark:bg-amber-950/35 px-3 py-2.5 space-y-2">
                <div className="flex items-center gap-2 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>
                    Android permissions needed for reliable lock-screen &amp; over-app alarm banners:
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {notificationPermission !== 'granted' && (
                    <button
                      type="button"
                      onClick={() =>
                        (onRequestNotificationPermission ?? onEnablePushSync)()
                      }
                      className="h-7 px-2.5 rounded-lg text-[11px] font-semibold bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
                    >
                      Allow Notifications
                    </button>
                  )}
                  {!overlayGranted && (
                    <button
                      type="button"
                      onClick={() => onRequestOverlayPermission?.()}
                      className="h-7 px-2.5 rounded-lg text-[11px] font-semibold bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
                    >
                      Enable Display Over Apps
                    </button>
                  )}
                  {!exactAlarmGranted && (
                    <button
                      type="button"
                      onClick={() => onRequestExactAlarmPermission?.()}
                      className="h-7 px-2.5 rounded-lg text-[11px] font-semibold bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
                    >
                      Allow Exact Alarms
                    </button>
                  )}
                </div>
              </div>
            )}

          {!isNativeApp && !inAppBrowser.isInAppBrowser && notificationPermission === 'denied' && (
            <div className="rounded-xl border border-red-300/80 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 px-3 py-2 flex items-start gap-2 text-[11px] text-red-900 dark:text-red-200 leading-snug">
              <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <span>
                Notifications are blocked by your browser. Click the lock/tune icon in your
                address bar → <strong>Permissions → Notifications → Allow</strong>, then reload.
              </span>
            </div>
          )}

          {!isNativeApp &&
            !inAppBrowser.isInAppBrowser &&
            notificationPermission !== 'denied' &&
            notificationPermission !== 'unsupported' &&
            (notificationPermission === 'default' || pushStatus !== 'subscribed') && (
              <div className="rounded-xl border border-blue-200/80 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/35 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-blue-900 dark:text-blue-200 leading-snug">
                  {pushStatus === 'error' && pushStatusError
                    ? pushStatusError
                    : 'Enable background Web Push for closed-app lock-screen alarms.'}
                </span>
                <button
                  type="button"
                  onClick={onEnablePushSync}
                  disabled={pushStatus === 'syncing'}
                  className="h-8 px-3 rounded-lg text-[11px] font-semibold bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white shrink-0 cursor-pointer"
                >
                  {pushStatus === 'syncing' ? 'Syncing…' : 'Enable Push'}
                </button>
              </div>
            )}

          <div
            role="tablist"
            aria-label="Alarm settings sections"
            className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ringtones'}
              onClick={() => setActiveTab('ringtones')}
              className={`inline-flex items-center justify-center gap-1.5 h-9 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'ringtones'
                  ? 'bg-white dark:bg-[#162033] text-slate-900 dark:text-slate-50 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Music2 className="w-3.5 h-3.5" />
              <span>Ringtones &amp; Upload</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'schedule'}
              onClick={() => setActiveTab('schedule')}
              className={`inline-flex items-center justify-center gap-1.5 h-9 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'schedule'
                  ? 'bg-white dark:bg-[#162033] text-slate-900 dark:text-slate-50 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Timer &amp; Alerts</span>
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {activeTab === 'ringtones' ? (
            <>
              {/* 1. Upload Your Own Ringtone (Drag & Drop or Click) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between px-0.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Upload Your Own Ringtone
                  </h3>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                    MP3 · WAV · OGG · M4A · AAC
                  </span>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(false);
                  }}
                  onDrop={(e) => void handleDropFile(e)}
                  className={`rounded-2xl border-2 border-dashed p-3.5 space-y-2.5 transition-colors ${
                    isDraggingFile
                      ? 'border-[#2563EB] bg-blue-50/80 dark:bg-blue-950/40'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-50/75 dark:bg-[#0D131F]'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={uploadName}
                      onChange={(e) => setUploadName(e.target.value)}
                      placeholder="Optional ringtone name (e.g., My Alarm Song)"
                      aria-label="Optional custom ringtone name"
                      className="flex-1 h-10 px-3 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                    />
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl text-xs font-semibold bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploading ? 'Saving...' : 'Choose Audio File'}</span>
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".mp3,.wav,.ogg,.m4a,.aac,.webm,audio/*"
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

                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isDraggingFile
                      ? 'Drop your audio file here to add and select it.'
                      : 'Drop an audio file here or click Choose Audio File. Saved locally on your device for offline alarms (max 10 MB).'}
                  </p>
                </div>

                {/* User's Uploaded Custom Ringtones */}
                {customRingtones.length > 0 && (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/90 rounded-2xl border border-slate-200/90 dark:border-slate-800 overflow-hidden">
                    {customRingtones.map((rec) => {
                      const selected = activeRingtoneId === rec.id;
                      const playing = previewingId === rec.id;
                      const isEditing = editingId === rec.id;

                      return (
                        <div
                          key={rec.id}
                          className={`flex items-center justify-between gap-2 px-3.5 py-2.5 transition-colors ${
                            selected
                              ? 'bg-blue-50/75 dark:bg-blue-950/35'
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
                                  <Music2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
                                  <span className="truncate">{rec.name}</span>
                                </p>
                                <p className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                                  Uploaded audio · {formatFileSize(rec.size)}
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

              {/* 2. Alarm Volume Control */}
              <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/75 dark:bg-[#0D131F] px-4 py-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {volumePercent < 55 ? (
                      <Volume1 className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                    ) : (
                      <Volume2 className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                    )}
                    <label
                      htmlFor="alarm-volume-slider"
                      className="text-xs font-semibold text-slate-800 dark:text-slate-100"
                    >
                      Alarm Volume
                    </label>
                  </div>
                  <span className="font-mono-tabular text-xs font-semibold text-[#2563EB] dark:text-blue-400">
                    {volumePercent}%
                  </span>
                </div>
                <input
                  id="alarm-volume-slider"
                  type="range"
                  min={20}
                  max={100}
                  step={5}
                  value={volumePercent}
                  onChange={(e) => onChangeAlarmVolume(Number(e.target.value) / 100)}
                  className="w-full h-2 rounded-lg accent-[#2563EB] cursor-pointer"
                />
              </div>

              {/* 3. Built-in Default Ringtones */}
              <div className="space-y-2">
                <div className="flex items-center justify-between px-0.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Default Ringtones
                  </h3>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                    {DEFAULT_RINGTONES.length} built-in offline tones
                  </span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800/90 rounded-2xl border border-slate-200/90 dark:border-slate-800 overflow-hidden">
                  {DEFAULT_RINGTONES.map((tone) => {
                    const selected = activeRingtoneId === tone.id;
                    const playing = previewingId === tone.id;

                    const styleIcon =
                      tone.style === 'loud' ? (
                        <Volume2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
                      ) : tone.style === 'melodic' ? (
                        <Sparkles className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
                      ) : (
                        <Music className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      );

                    const styleLabel =
                      tone.style === 'loud'
                        ? 'Loud'
                        : tone.style === 'melodic'
                          ? 'Melodic'
                          : 'Gentle';

                    return (
                      <div
                        key={tone.id}
                        className={`flex items-center justify-between gap-2.5 px-3.5 py-2.5 transition-colors ${
                          selected
                            ? 'bg-blue-50/75 dark:bg-blue-950/35'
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
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                              {styleIcon}
                              <span className="truncate">{tone.name}</span>
                              <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 shrink-0">
                                · {styleLabel}
                              </span>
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
            </>
          ) : (
            /* Timer & Alerts Tab */
            <div className="space-y-4">
              {/* Pre-Alarm Timer & Next Alert Preview */}
              <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/75 dark:bg-[#0D131F] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Pre-Alarm Timer
                    </span>
                  </div>
                  <span className="font-mono-tabular text-xs font-semibold text-[#2563EB] dark:text-blue-400">
                    {leadMinutes === 0 ? 'At exact start' : `${leadMinutes}m before actual time`}
                  </span>
                </div>

                <div
                  role="group"
                  aria-label="Select pre-alarm time before actual task start"
                  className="grid grid-cols-4 sm:grid-cols-7 gap-1.5"
                >
                  {LEAD_TIME_OPTIONS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      aria-pressed={leadMinutes === mins}
                      onClick={() => onChangeLeadMinutes(mins)}
                      className={`h-10 rounded-xl text-xs font-mono-tabular font-semibold transition-colors cursor-pointer ${
                        leadMinutes === mins
                          ? 'bg-[#2563EB] text-white shadow-xs'
                          : 'bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {mins === 0 ? 'Exact' : `${mins}m`}
                    </button>
                  ))}
                </div>

                {/* Also ring at exact start time toggle (when pre-alarm > 0) */}
                {leadMinutes > 0 && (
                  <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Also ring at actual start time
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {ringAtExactStart
                          ? `Rings ${leadMinutes}m before AND again when task starts`
                          : `Rings once (${leadMinutes}m before task starts)`}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={ringAtExactStart}
                      aria-label="Also ring at actual task start time"
                      onClick={onToggleRingAtExactStart}
                      className="inline-flex items-center justify-center min-h-[36px] min-w-[48px] shrink-0 cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                    >
                      <span
                        className={`relative inline-flex items-center w-11 h-6 rounded-full p-0.5 transition-colors duration-200 ${
                          ringAtExactStart
                            ? 'bg-[#2563EB]'
                            : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          className={`w-5 h-5 rounded-full bg-white shadow-sm transform transition-transform duration-200 ${
                            ringAtExactStart ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                )}

                <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                  {!alarmEnabled ? (
                    <span className="text-slate-500 dark:text-slate-400">
                      Reminders paused — enable above to schedule upcoming alerts
                    </span>
                  ) : nextAlarm ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          {nextAlarm.stage === 'pre_alarm' ? 'Next pre-alarm:' : 'Next alarm:'}
                        </span>{' '}
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          {nextAlarm.task || 'Scheduled Task'}
                        </span>{' '}
                        <span className="font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-300">
                          at {nextAlarm.triggerLabel}
                        </span>
                        {nextAlarm.stage === 'pre_alarm' && (
                          <span className="text-slate-500 dark:text-slate-400">
                            {' '}
                            (starts {formatTime12h(nextAlarm.startTime)})
                          </span>
                        )}
                      </span>
                      <span className="font-mono-tabular font-bold text-[#2563EB] dark:text-blue-400 shrink-0">
                        {formatPreciseCountdown(Math.max(0, nextAlarm.triggerAtMs - nowMs))}
                      </span>
                    </div>
                  ) : (
                    <span className="text-slate-500 dark:text-slate-400">
                      No upcoming unchecked timed tasks scheduled
                    </span>
                  )}
                </div>
              </div>

              {/* Active Ringtone Summary Card */}
              <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/75 dark:bg-[#0D131F] p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Selected Ringtone
                  </p>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                    {activeRingtoneName}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Volume {volumePercent}% · Works 100% offline
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('ringtones')}
                  className="h-9 px-3.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#141C2B] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
                >
                  Change Tone
                </button>
              </div>

              {isNativeApp && (
                <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/75 dark:bg-[#0D131F] p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Show alarm banner over other apps
                        </p>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                            overlayGranted
                              ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-300/70 dark:border-emerald-700/60'
                              : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300/70 dark:border-amber-700/60'
                          }`}
                        >
                          {overlayGranted ? 'Active ✓' : 'Required'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {overlayGranted
                          ? 'Displays a large floating Stop Alarm / Mark Done banner at the top of the screen while using other apps.'
                          : 'Grant Android "Display over other apps" so the alarm banner stays expanded over Instagram, YouTube, or any app.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={overlayGranted && overlayBannerEnabled}
                      aria-label="Show alarm banner over other apps"
                      onClick={() => {
                        if (!overlayGranted) {
                          onRequestOverlayPermission?.();
                        } else {
                          onToggleOverlayBanner?.(!overlayBannerEnabled);
                        }
                      }}
                      className="inline-flex items-center justify-center min-h-[36px] min-w-[48px] shrink-0 cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                    >
                      <span
                        className={`relative inline-flex items-center w-11 h-6 rounded-full p-0.5 transition-colors duration-200 ${
                          overlayGranted && overlayBannerEnabled
                            ? 'bg-[#2563EB]'
                            : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          className={`w-5 h-5 rounded-full bg-white shadow-sm transform transition-transform duration-200 ${
                            overlayGranted && overlayBannerEnabled
                              ? 'translate-x-5'
                              : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  {!overlayGranted && (
                    <button
                      type="button"
                      onClick={() => onRequestOverlayPermission?.()}
                      className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl text-xs font-semibold bg-[#2563EB] hover:bg-blue-700 text-white transition-colors cursor-pointer"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      <span>Enable &ldquo;Display over other apps&rdquo;</span>
                    </button>
                  )}

                  {/* Full Android Permission Checklist */}
                  <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Android Permission Status
                    </p>
                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-700 dark:text-slate-200">
                          Notifications (POST_NOTIFICATIONS)
                        </span>
                        {notificationPermission === 'granted' ? (
                          <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                            Granted ✓
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              (onRequestNotificationPermission ?? onEnablePushSync)()
                            }
                            className="h-7 px-2.5 rounded-lg text-[11px] font-semibold bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
                          >
                            Open Settings
                          </button>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-700 dark:text-slate-200">
                          Display over other apps (SYSTEM_ALERT_WINDOW)
                        </span>
                        {overlayGranted ? (
                          <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                            Granted ✓
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onRequestOverlayPermission?.()}
                            className="h-7 px-2.5 rounded-lg text-[11px] font-semibold bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
                          >
                            Open Settings
                          </button>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-700 dark:text-slate-200">
                          Exact Alarms (SCHEDULE_EXACT_ALARM)
                        </span>
                        {exactAlarmGranted ? (
                          <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                            Granted ✓
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onRequestExactAlarmPermission?.()}
                            className="h-7 px-2.5 rounded-lg text-[11px] font-semibold bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
                          >
                            Open Settings
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {!(isNativeApp || isNativeCapacitorApp()) && (
                <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                        Native Android APK
                      </p>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        Get reliable lock-screen alarms on Android
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                        Uses native AlarmManager &amp; foreground audio even when the app is closed.
                      </p>
                    </div>
                    <a
                      href={ANDROID_APK_URL}
                      download="DayGrid.apk"
                      className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors shrink-0 cursor-pointer"
                    >
                      <Smartphone className="w-4 h-4 shrink-0" />
                      <span>Download Android App</span>
                    </a>
                  </div>
                  <p className="text-[11px] text-emerald-800/85 dark:text-emerald-300/85">
                    Signed Android release build — tap &apos;Download anyway&apos; if your browser shows a standard APK prompt.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131F]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (previewingId) {
                  onStopPreview();
                  setPreviewingId(null);
                }
                onClose();
                onTestAlarm();
              }}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-xl text-xs font-semibold bg-[#2563EB] hover:bg-blue-700 text-white transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Test Alarm Sound</span>
            </button>

            {isNativeApp ? (
              <button
                type="button"
                onClick={onTestNativeAlarm}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Test Native Alarm (3s)</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isSendingTestPush || inAppBrowser.isInAppBrowser}
                onClick={onTestBackgroundPush}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isSendingTestPush ? 'Sending…' : 'Test Lock-Screen Push'}</span>
              </button>
            )}

            {isRinging && (
              <button
                type="button"
                onClick={onStopAlarm}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-xl text-xs font-semibold bg-red-600 hover:bg-red-700 text-white transition-colors cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="inline-flex items-center justify-center h-10 px-4 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#141C2B] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
