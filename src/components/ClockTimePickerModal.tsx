import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing } from 'lucide-react';
import { isValidTimeString } from '../utils/storage';

type Period = 'AM' | 'PM';
type DialMode = 'hour' | 'minute';

interface ClockTimePickerModalProps {
  isOpen: boolean;
  title: string;
  value: string; // "HH:MM" 24-hour string or ""
  showAlarmOption?: boolean;
  alarmOptionChecked?: boolean;
  onClose: () => void;
  onSet: (nextHHMM: string, alarmOptionChecked?: boolean) => void;
  onClear: () => void;
}

const DIAL_SIZE = 256;
const DIAL_CENTER = DIAL_SIZE / 2; // 128
const NUMBER_RADIUS = 96;

const HOUR_LABELS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const MINUTE_LABELS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55] as const;

function parse24To12(hhmm: string): { hour12: number; minute: number; period: Period } {
  if (!isValidTimeString(hhmm)) {
    return { hour12: 7, minute: 0, period: 'AM' };
  }
  const [h24, min] = hhmm.split(':').map(Number);
  const period: Period = h24 >= 12 ? 'PM' : 'AM';
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12, minute: min, period };
}

function format12To24(hour12: number, minute: number, period: Period): string {
  let h24 = hour12 % 12;
  if (period === 'PM') h24 += 12;
  return `${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function polarToCartesian(angleDeg: number, radius: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: DIAL_CENTER + radius * Math.cos(rad),
    y: DIAL_CENTER + radius * Math.sin(rad),
  };
}

export function ClockTimePickerModal({
  isOpen,
  title,
  value,
  showAlarmOption = false,
  alarmOptionChecked = false,
  onClose,
  onSet,
  onClear,
}: ClockTimePickerModalProps) {
  const initial = parse24To12(value);
  const [hour12, setHour12] = useState<number>(initial.hour12);
  const [minute, setMinute] = useState<number>(initial.minute);
  const [period, setPeriod] = useState<Period>(initial.period);
  const [mode, setMode] = useState<DialMode>('hour');
  const [localAlarmOn, setLocalAlarmOn] = useState<boolean>(alarmOptionChecked);
  const dialRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef<boolean>(false);

  // Sync internal state whenever the modal opens for a new cell
  useEffect(() => {
    if (!isOpen) return;
    const parsed = parse24To12(value);
    setHour12(parsed.hour12);
    setMinute(parsed.minute);
    setPeriod(parsed.period);
    setMode('hour');
    setLocalAlarmOn(alarmOptionChecked);
  }, [alarmOptionChecked, isOpen, value]);

  // Keyboard support: Escape closes, Enter commits
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        onSet(
          format12To24(hour12, minute, period),
          showAlarmOption ? localAlarmOn : undefined
        );
        onClose();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
        e.preventDefault();
        if (mode === 'hour') {
          setHour12((h) => (h % 12) + 1);
        } else {
          setMinute((m) => (m + 1) % 60);
        }
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
        e.preventDefault();
        if (mode === 'hour') {
          setHour12((h) => (h === 1 ? 12 : h - 1));
        } else {
          setMinute((m) => (m === 0 ? 59 : m - 1));
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    hour12,
    isOpen,
    localAlarmOn,
    minute,
    mode,
    onClose,
    onSet,
    period,
    showAlarmOption,
  ]);

  const updateFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const dial = dialRef.current;
      if (!dial) return;
      const rect = dial.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;

      // Angle in degrees where 0° is 12 o'clock and increases clockwise
      let angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      if (angle < 0) angle += 360;

      if (mode === 'hour') {
        const step = Math.round(angle / 30) % 12;
        setHour12(step === 0 ? 12 : step);
      } else {
        const min = Math.round(angle / 6) % 60;
        setMinute(min);
      }
    },
    [mode]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    updateFromPointer(e.clientX, e.clientY);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    // Smoothly advance from Hour -> Minute after selecting an hour
    if (mode === 'hour') {
      setMode('minute');
    }
  };

  if (!isOpen) return null;

  const selectedAngle = mode === 'hour' ? (hour12 % 12) * 30 : minute * 6;
  const tipPos = polarToCartesian(selectedAngle, NUMBER_RADIUS);
  const isExactFiveMinute = mode === 'minute' && minute % 5 === 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="clock-time-picker-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[360px] rounded-[28px] bg-[#F2F5FC] dark:bg-[#141B29] border border-slate-200/80 dark:border-slate-700/90 shadow-2xl px-6 pt-6 pb-5 select-none">
        {/* Title */}
        <h2
          id="clock-time-picker-title"
          className="text-[19px] font-medium text-slate-900 dark:text-slate-100 mb-5"
        >
          {title}
        </h2>

        {/* Digital Readout ([ 04 ] : [ 00 ] + AM / PM Toggle Buttons) */}
        <div className="flex items-center justify-center gap-2 mb-6">
          <button
            type="button"
            onClick={() => setMode('hour')}
            aria-label="Select hour"
            aria-pressed={mode === 'hour'}
            className={`w-[86px] h-[76px] rounded-xl font-mono-tabular text-[44px] font-normal leading-none flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
              mode === 'hour'
                ? 'bg-[#DDE8FC] dark:bg-blue-950/90 text-[#1D4ED8] dark:text-blue-300'
                : 'bg-[#ECE6EE] dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 hover:bg-[#E4DCE7] dark:hover:bg-slate-800'
            }`}
          >
            {String(hour12).padStart(2, '0')}
          </button>

          <span
            className="text-[40px] font-medium leading-none text-slate-800 dark:text-slate-200 -mt-1"
            aria-hidden="true"
          >
            :
          </span>

          <button
            type="button"
            onClick={() => setMode('minute')}
            aria-label="Select minute"
            aria-pressed={mode === 'minute'}
            className={`w-[86px] h-[76px] rounded-xl font-mono-tabular text-[44px] font-normal leading-none flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
              mode === 'minute'
                ? 'bg-[#DDE8FC] dark:bg-blue-950/90 text-[#1D4ED8] dark:text-blue-300'
                : 'bg-[#ECE6EE] dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 hover:bg-[#E4DCE7] dark:hover:bg-slate-800'
            }`}
          >
            {String(minute).padStart(2, '0')}
          </button>

          {/* Dedicated AM / PM Switch Buttons */}
          <div
            role="group"
            aria-label="Select AM or PM"
            className="ml-1 flex flex-col w-[58px] h-[76px] rounded-xl border border-slate-300/90 dark:border-slate-700 overflow-hidden bg-white/70 dark:bg-slate-900/70"
          >
            <button
              type="button"
              aria-pressed={period === 'AM'}
              onClick={() => setPeriod('AM')}
              className={`flex-1 text-sm font-semibold tracking-wide transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-blue-600 ${
                period === 'AM'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              AM
            </button>
            <div className="h-px bg-slate-300/90 dark:bg-slate-700" />
            <button
              type="button"
              aria-pressed={period === 'PM'}
              onClick={() => setPeriod('PM')}
              className={`flex-1 text-sm font-semibold tracking-wide transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-blue-600 ${
                period === 'PM'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              PM
            </button>
          </div>
        </div>

        {/* 12-Hour Analog Clock Face (1–12 for hours, 00–55 for minutes) */}
        <div className="flex justify-center mb-6">
          <div
            ref={dialRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            style={{ width: DIAL_SIZE, height: DIAL_SIZE }}
            className="relative rounded-full bg-[#EBE5EC] dark:bg-slate-800/85 touch-none cursor-pointer"
          >
            {/* Clock Hand & Center Pivot */}
            <svg
              width={DIAL_SIZE}
              height={DIAL_SIZE}
              viewBox={`0 0 ${DIAL_SIZE} ${DIAL_SIZE}`}
              className="absolute inset-0 pointer-events-none"
              aria-hidden="true"
            >
              <line
                x1={DIAL_CENTER}
                y1={DIAL_CENTER}
                x2={tipPos.x}
                y2={tipPos.y}
                stroke="#2563EB"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              <circle cx={DIAL_CENTER} cy={DIAL_CENTER} r="4.5" fill="#2563EB" />
              <circle cx={tipPos.x} cy={tipPos.y} r="22" fill="#2563EB" />
              {mode === 'minute' && !isExactFiveMinute && (
                <circle cx={tipPos.x} cy={tipPos.y} r="3.5" fill="#FFFFFF" />
              )}
            </svg>

            {/* Dial Numbers (1–12 in Hour mode, 00–55 in Minute mode) */}
            {mode === 'hour'
              ? HOUR_LABELS.map((num, idx) => {
                  const pos = polarToCartesian(idx * 30, NUMBER_RADIUS);
                  const isSelected = hour12 === num;
                  return (
                    <span
                      key={num}
                      style={{
                        left: pos.x,
                        top: pos.y,
                      }}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-full font-mono-tabular text-[16px] pointer-events-none transition-colors ${
                        isSelected
                          ? 'text-white font-semibold'
                          : 'text-slate-800 dark:text-slate-200 font-normal'
                      }`}
                    >
                      {num}
                    </span>
                  );
                })
              : MINUTE_LABELS.map((num, idx) => {
                  const pos = polarToCartesian(idx * 30, NUMBER_RADIUS);
                  const isSelected = minute === num;
                  return (
                    <span
                      key={num}
                      style={{
                        left: pos.x,
                        top: pos.y,
                      }}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-full font-mono-tabular text-[15px] pointer-events-none transition-colors ${
                        isSelected
                          ? 'text-white font-semibold'
                          : 'text-slate-800 dark:text-slate-200 font-normal'
                      }`}
                    >
                      {String(num).padStart(2, '0')}
                    </span>
                  );
                })}
          </div>
        </div>

        {/* Optional End Time Alarm Switch */}
        {showAlarmOption && (
          <div className="mb-4 px-3.5 py-2.5 rounded-2xl bg-white/80 dark:bg-slate-800/75 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <BellRing
                className={`w-4 h-4 shrink-0 ${
                  localAlarmOn
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  End Time Alarm
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Optional alert when task ends
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={localAlarmOn}
              aria-label="Toggle optional end time alarm for this task"
              onClick={() => setLocalAlarmOn((prev) => !prev)}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 cursor-pointer ${
                localAlarmOn ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  localAlarmOn ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        )}

        {/* Footer Actions: Clear | Cancel | Set */}
        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={() => {
              onClear();
              onClose();
            }}
            className="h-10 px-3 rounded-xl text-[15px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
          >
            Clear
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-3.5 rounded-xl text-[15px] font-medium text-[#2563EB] dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onSet(
                  format12To24(hour12, minute, period),
                  showAlarmOption ? localAlarmOn : undefined
                );
                onClose();
              }}
              className="h-10 px-4 rounded-xl text-[15px] font-semibold text-[#2563EB] dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors cursor-pointer"
            >
              Set
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
