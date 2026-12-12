import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpDown,
  BookmarkCheck,
  CalendarDays,
  Copy,
  Download,
  FileSpreadsheet,
  ListChecks,
  Moon,
  Plus,
  Search,
  Settings,
  Smartphone,
  Sun,
  Upload,
} from 'lucide-react';
import { LeadMinutesOption } from '../types/schedule';
import { isNativeCapacitorApp } from '../utils/capacitorNativeAlarm';
import { NotificationTimerButton } from './NotificationTimerButton';
import { PWAInstallButton } from './PWAInstallButton';

const ANDROID_APK_URL =
  'https://github.com/venkateswararaotadisetty17-hash/DayGrid/releases/download/v1.0.0/app-debug.apk';

interface AnalyticsHeaderProps {
  theme: 'light' | 'dark';
  notificationsEnabled: boolean;
  leadMinutes: LeadMinutesOption;
  totalRows: number;
  showFilterBar: boolean;
  onToggleFilterBar: () => void;
  onOpenAlarmSettings: (tab?: 'ringtones' | 'schedule') => void;
  onOpenMonthlyOverview: () => void;
  onToggleTheme: () => void;
  onQuickAddRow: () => void;
  onCopyYesterday: () => void;
  onSaveTemplate: () => void;
  onExportCSV: () => void;
  onExportJSON: () => void;
  onImportJSONFile: (file: File) => void;
}

type OpenMenu = 'routine' | 'backup' | null;

export function AnalyticsHeader({
  theme,
  notificationsEnabled,
  leadMinutes,
  totalRows,
  showFilterBar,
  onToggleFilterBar,
  onOpenAlarmSettings,
  onOpenMonthlyOverview,
  onToggleTheme,
  onQuickAddRow,
  onCopyYesterday,
  onSaveTemplate,
  onExportCSV,
  onExportJSON,
  onImportJSONFile,
}: AnalyticsHeaderProps) {
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isNativeApp = isNativeCapacitorApp();

  // Close popovers on outside click or Escape
  useEffect(() => {
    if (!openMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onImportJSONFile(file);
    }
    event.target.value = '';
    setOpenMenu(null);
  };

  return (
    <header className="sticky top-0 z-30 pt-safe border-b border-slate-200/80 dark:border-slate-800 bg-[#F8FAFC]/95 dark:bg-[#0B0F17]/95 backdrop-blur-sm">
      <div
        ref={menuContainerRef}
        className="max-w-[1160px] mx-auto px-2 sm:px-6 h-[52px] sm:h-14 flex items-center justify-between gap-1 sm:gap-2"
      >
        {/* Left: DayGrid Brand Logo Mark + Wordmark + Soft Blue + Add Row */}
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <span
              className="inline-flex items-center justify-center w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#2563EB] shadow-xs shrink-0"
              aria-hidden="true"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 sm:w-5 sm:h-5" fill="none">
                <rect x="4" y="4" width="6.5" height="6.5" rx="1.6" fill="#FFFFFF" />
                <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" fill="#FFFFFF" />
                <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" fill="#FFFFFF" />
                <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6" fill="#FFFFFF" />
              </svg>
            </span>
            <span className="font-display text-[15px] sm:text-[21px] font-semibold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap">
              DayGrid
            </span>
          </div>

          <button
            type="button"
            onClick={onQuickAddRow}
            title="Add new row (Alt+N)"
            className="hidden sm:inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl text-[13px] font-semibold text-[#1D4ED8] dark:text-blue-300 bg-[#DBEAFE]/80 dark:bg-blue-950/70 hover:bg-[#DBEAFE] dark:hover:bg-blue-900/70 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Add Row</span>
          </button>
        </div>

        {/* Right: 1m Notification Badge, Always-Visible Install App Pill, Routines Menu, Backup Menu, Dark/Light */}
        <div className="flex items-center gap-1 sm:gap-1.5 relative shrink-0">
          {/* Alarm & Pre-Alarm Timer Settings Button */}
          <NotificationTimerButton
            enabled={notificationsEnabled}
            leadMinutes={leadMinutes}
            onClick={() => onOpenAlarmSettings('schedule')}
            ariaLabel="Open pre-alarm timer and alert settings"
            title={
              notificationsEnabled
                ? leadMinutes > 0
                  ? `Pre-alarm active (${leadMinutes}m before start) — click to adjust timer`
                  : 'Alarm active (exact start time) — click to adjust timer'
                : 'Alarms paused — click for timer & ringtone settings'
            }
          />

          {/* Always-Visible Install App Pill Button (auto-hides only in standalone installed mode) */}
          <PWAInstallButton />

          {/* Download Native Android APK Button (hidden inside native Capacitor app) */}
          {!isNativeApp && (
            <a
              href={ANDROID_APK_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Download Android App"
              title="Download Android App (APK)"
              className="inline-flex items-center justify-center gap-1.5 h-7 sm:h-8 px-2 sm:px-3 rounded-full text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white shadow-xs shadow-emerald-600/20 transition whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
            >
              <Smartphone className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">Download Android App</span>
              <span className="hidden sm:inline lg:hidden">Android App</span>
              <span className="sm:hidden">APK</span>
            </a>
          )}

          {/* Routines, Templates, Overview & Filter Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'routine' ? null : 'routine'))}
              aria-expanded={openMenu === 'routine'}
              aria-label="Routines, templates, monthly overview, and filters"
              title="Templates, Copy Yesterday & Filters"
              className={`inline-flex items-center justify-center w-7 h-7 sm:w-9 sm:h-9 rounded-xl transition-colors cursor-pointer ${
                openMenu === 'routine' || showFilterBar
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800'
              }`}
            >
              <ListChecks className="w-[16px] h-[16px] sm:w-[18px] sm:h-[18px]" />
            </button>

            {openMenu === 'routine' && (
              <div className="absolute right-0 mt-2 w-56 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] shadow-xl p-1.5 z-50">
                <button
                  type="button"
                  onClick={() => {
                    onOpenMonthlyOverview();
                    setOpenMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <CalendarDays className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Monthly Calendar Overview</span>
                </button>

                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                <button
                  type="button"
                  onClick={() => {
                    onCopyYesterday();
                    setOpenMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Copy Yesterday</span>
                </button>

                <button
                  type="button"
                  disabled={totalRows === 0}
                  onClick={() => {
                    onSaveTemplate();
                    setOpenMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <BookmarkCheck className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Save as Default Template</span>
                </button>

                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                <button
                  type="button"
                  onClick={() => {
                    onToggleFilterBar();
                    setOpenMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>{showFilterBar ? 'Hide Search & Filters' : 'Search & Filter Rows'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Import / Export Backup Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'backup' ? null : 'backup'))}
              aria-expanded={openMenu === 'backup'}
              aria-label="Export and import backup"
              title="Export CSV (Excel) & JSON Backup"
              className={`inline-flex items-center justify-center w-7 h-7 sm:w-9 sm:h-9 rounded-xl transition-colors cursor-pointer ${
                openMenu === 'backup'
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800'
              }`}
            >
              <ArrowUpDown className="w-[15px] h-[15px] sm:w-[17px] sm:h-[17px]" />
            </button>

            {openMenu === 'backup' && (
              <div className="absolute right-0 mt-2 w-52 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] shadow-xl p-1.5 z-50">
                <button
                  type="button"
                  disabled={totalRows === 0}
                  onClick={() => {
                    onExportCSV();
                    setOpenMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Export CSV (Excel)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onExportJSON();
                    setOpenMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Export JSON Backup</span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Import JSON Backup</span>
                </button>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="sr-only"
            aria-label="Import JSON backup file"
          />

          {/* Settings Gear Button (Ringtones & Alarm Settings) */}
          <button
            type="button"
            onClick={() => onOpenAlarmSettings('ringtones')}
            aria-label="Open ringtones and alarm settings"
            title="Ringtones & Alarm Settings"
            className="inline-flex items-center justify-center w-7 h-7 sm:w-9 sm:h-9 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <Settings className="w-[16px] h-[16px] sm:w-[18px] sm:h-[18px]" />
          </button>

          {/* Dark / Light Mode Toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex items-center justify-center w-7 h-7 sm:w-9 sm:h-9 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            {theme === 'dark' ? (
              <Sun className="w-[16px] h-[16px] sm:w-[18px] sm:h-[18px]" />
            ) : (
              <Moon className="w-[16px] h-[16px] sm:w-[18px] sm:h-[18px]" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
