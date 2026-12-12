import React, { useEffect, useRef, useState } from 'react';
import {
  AlarmClock,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Clock,
  Copy,
  GripVertical,
  LayoutGrid,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  CATEGORIES,
  CATEGORY_ACCENTS,
  CategoryOption,
  EditableColumnKey,
  LeadMinutesOption,
  ScheduleRow,
} from '../types/schedule';
import {
  formatAlarmLeadPreview,
  formatTime12h,
} from '../utils/storage';
import { ClockTimePickerModal } from './ClockTimePickerModal';

interface ScheduleGridProps {
  rows: ScheduleRow[];
  totalRowsCount: number;
  isFiltered: boolean;
  leadMinutes: LeadMinutesOption;
  alarmEnabled: boolean;
  highlightedRowId?: string | null;
  focusRowRequest: { rowId: string; col: EditableColumnKey; nonce: number } | null;
  onToggleDone: (rowId: string) => void;
  onUpdateCell: <K extends keyof ScheduleRow>(
    rowId: string,
    field: K,
    value: ScheduleRow[K]
  ) => void;
  onAddRow: (focusCol?: EditableColumnKey) => void;
  onDeleteRow: (rowId: string) => void;
  onMoveRow: (fromIndex: number, toIndex: number) => void;
  onSyncNativeAlarm: (row: ScheduleRow) => void;
  onCopyYesterday: () => void;
  onClearFilters: () => void;
}

const EDITABLE_COLS: EditableColumnKey[] = [
  'task',
  'startTime',
  'endTime',
  'category',
  'reason',
];

export function ScheduleGrid({
  rows,
  totalRowsCount,
  isFiltered,
  leadMinutes,
  alarmEnabled,
  highlightedRowId,
  focusRowRequest,
  onToggleDone,
  onUpdateCell,
  onAddRow,
  onDeleteRow,
  onMoveRow,
  onSyncNativeAlarm,
  onCopyYesterday,
  onClearFilters,
}: ScheduleGridProps) {
  const cellRefs = useRef<
    Map<string, HTMLInputElement | HTMLSelectElement | HTMLButtonElement>
  >(new Map());
  const rowRefs = useRef<Map<string, HTMLElement>>(new Map());
  const snapshotRef = useRef<string>('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    index: number;
    position: 'above' | 'below';
  } | null>(null);
  const [justCheckedId, setJustCheckedId] = useState<string | null>(null);
  const [timePickerTarget, setTimePickerTarget] = useState<{
    rowId: string;
    field: 'startTime' | 'endTime';
  } | null>(null);

  useEffect(() => {
    if (!highlightedRowId) return;
    const el = rowRefs.current.get(highlightedRowId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightedRowId]);

  useEffect(() => {
    if (!focusRowRequest) return;
    const key = `${focusRowRequest.rowId}:${focusRowRequest.col}`;
    const el = cellRefs.current.get(key);
    if (el) {
      el.focus();
      if (el instanceof HTMLInputElement && el.type === 'text') {
        el.select();
      }
    }
  }, [focusRowRequest]);

  const registerCell =
    (rowId: string, col: EditableColumnKey) =>
    (el: HTMLInputElement | HTMLSelectElement | HTMLButtonElement | null) => {
      const key = `${rowId}:${col}`;
      if (el) {
        cellRefs.current.set(key, el);
      } else {
        cellRefs.current.delete(key);
      }
    };

  const focusCellAt = (rowIndex: number, colIndex: number) => {
    const targetRow = rows[rowIndex];
    const targetCol = EDITABLE_COLS[colIndex];
    if (!targetRow || !targetCol) return;
    const el = cellRefs.current.get(`${targetRow.id}:${targetCol}`);
    if (el) {
      el.focus();
      if (el instanceof HTMLInputElement && el.type === 'text') {
        el.select();
      }
    }
  };

  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>,
    rowIndex: number,
    col: EditableColumnKey,
    row: ScheduleRow
  ) => {
    const colIndex = EDITABLE_COLS.indexOf(col);

    if (e.key === 'Escape') {
      if (e.currentTarget instanceof HTMLInputElement) {
        onUpdateCell(row.id, col, snapshotRef.current as ScheduleRow[typeof col]);
      }
      e.currentTarget.blur();
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (rowIndex < rows.length - 1) {
        focusCellAt(rowIndex + 1, colIndex);
      } else if (!isFiltered && (row.task.trim() !== '' || row.startTime !== '')) {
        onAddRow(col === 'category' ? 'task' : col);
      } else {
        e.currentTarget.blur();
      }
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      if (!e.shiftKey) {
        if (colIndex < EDITABLE_COLS.length - 1) {
          focusCellAt(rowIndex, colIndex + 1);
        } else if (rowIndex < rows.length - 1) {
          focusCellAt(rowIndex + 1, 0);
        } else if (!isFiltered) {
          onAddRow('task');
        }
      } else {
        if (colIndex > 0) {
          focusCellAt(rowIndex, colIndex - 1);
        } else if (rowIndex > 0) {
          focusCellAt(rowIndex - 1, EDITABLE_COLS.length - 1);
        }
      }
      return;
    }

    if (e.currentTarget instanceof HTMLInputElement && e.currentTarget.type === 'text') {
      if (e.key === 'ArrowDown' && rowIndex < rows.length - 1) {
        e.preventDefault();
        focusCellAt(rowIndex + 1, colIndex);
      } else if (e.key === 'ArrowUp' && rowIndex > 0) {
        e.preventDefault();
        focusCellAt(rowIndex - 1, colIndex);
      }
    }
  };

  const handleCheckToggle = (row: ScheduleRow) => {
    if (!row.done) {
      setJustCheckedId(row.id);
      window.setTimeout(() => {
        setJustCheckedId((curr) => (curr === row.id ? null : curr));
      }, 260);
    }
    onToggleDone(row.id);
  };

  const handleDragStart = (e: React.DragEvent<HTMLTableRowElement>, index: number) => {
    if (isFiltered) {
      e.preventDefault();
      return;
    }
    setDragIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
  };

  const handleDragOver = (e: React.DragEvent<HTMLTableRowElement>, index: number) => {
    if (dragIndex === null || isFiltered) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rect = e.currentTarget.getBoundingClientRect();
    const position = e.clientY - rect.top < rect.height / 2 ? 'above' : 'below';
    setDropTarget({ index, position });
  };

  const handleDrop = (e: React.DragEvent<HTMLTableRowElement>, index: number) => {
    e.preventDefault();
    if (dragIndex === null || isFiltered) {
      setDragIndex(null);
      setDropTarget(null);
      return;
    }

    let targetIndex = dropTarget?.position === 'below' ? index + 1 : index;
    if (dragIndex < targetIndex) {
      targetIndex -= 1;
    }
    if (dragIndex !== targetIndex && targetIndex >= 0 && targetIndex < rows.length) {
      onMoveRow(dragIndex, targetIndex);
    }
    setDragIndex(null);
    setDropTarget(null);
  };

  const handleDragEnd = () => {
    setDragIndex(null);
    setDropTarget(null);
  };

  return (
    <main className="max-w-[1160px] mx-auto px-3 sm:px-6 pb-28 md:pb-14">
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#111723] overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
        {/* Mobile Native Touch-First Task Card List (zero horizontal scrolling on phones) */}
        {rows.length > 0 && (
          <div className="md:hidden divide-y divide-slate-200/80 dark:divide-slate-800/85">
            {rows.map((row, rowIndex) => {
              const categoryAccent =
                CATEGORY_ACCENTS[row.category] ?? CATEGORY_ACCENTS.Personal;
              const alarmPreview = row.startTime
                ? formatAlarmLeadPreview(row.startTime, leadMinutes)
                : '';
              const isHighlighted = highlightedRowId === row.id;

              return (
                <article
                  key={row.id}
                  ref={(el) => {
                    if (el && window.innerWidth < 768) {
                      rowRefs.current.set(row.id, el);
                    }
                  }}
                  className={`px-3.5 py-3 space-y-2.5 transition-colors duration-150 ${
                    isHighlighted
                      ? 'bg-blue-50/90 dark:bg-blue-950/55 ring-2 ring-inset ring-blue-500/80'
                      : row.done
                        ? 'bg-slate-50/65 dark:bg-slate-900/40'
                        : 'bg-white dark:bg-[#111723]'
                  }`}
                >
                  {/* Top Row: Large 44px Checkbox Hitbox + Task Title Input + Reorder/Delete */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={row.done}
                      aria-label={`Mark "${row.task || 'untitled task'}" as ${
                        row.done ? 'incomplete' : 'complete'
                      }`}
                      onClick={() => handleCheckToggle(row)}
                      className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] -ml-2 rounded-xl cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 shrink-0"
                    >
                      <span
                        className={`inline-flex items-center justify-center w-7 h-7 rounded-[9px] transition-colors duration-150 ${
                          row.done
                            ? 'bg-[#059669] border-2 border-[#059669] dark:bg-emerald-500 dark:border-emerald-500 text-white'
                            : 'border-2 border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                        } ${justCheckedId === row.id ? 'animate-checkbox-pop' : ''}`}
                      >
                        {row.done && (
                          <svg
                            viewBox="0 0 16 16"
                            fill="none"
                            className="w-4 h-4"
                            aria-hidden="true"
                          >
                            <path
                              d="M3.25 8.5L6.5 11.75L12.75 4.5"
                              stroke="currentColor"
                              strokeWidth="2.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="animate-checkmark-path"
                            />
                          </svg>
                        )}
                      </span>
                    </button>

                    <input
                      ref={(el) => {
                        if (typeof window !== 'undefined' && window.innerWidth < 768) {
                          registerCell(row.id, 'task')(el);
                        }
                      }}
                      type="text"
                      value={row.task}
                      onFocus={(e) => {
                        snapshotRef.current = e.currentTarget.value;
                      }}
                      onChange={(e) => onUpdateCell(row.id, 'task', e.target.value)}
                      placeholder="Enter task..."
                      aria-label={`Task for row ${rowIndex + 1}`}
                      className={`flex-1 min-w-0 min-h-[44px] px-1.5 bg-transparent text-[16px] font-medium focus:outline-none focus:bg-blue-50/40 dark:focus:bg-blue-950/30 rounded-lg placeholder:text-slate-400 dark:placeholder:text-slate-600 ${
                        row.done
                          ? 'line-through text-slate-400 dark:text-slate-500'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    />

                    <div className="flex items-center shrink-0 -mr-1">
                      <button
                        type="button"
                        disabled={isFiltered || rowIndex === 0}
                        onClick={() => onMoveRow(rowIndex, rowIndex - 1)}
                        aria-label={`Move row ${rowIndex + 1} up`}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 dark:text-slate-500 active:bg-slate-100 dark:active:bg-slate-800 disabled:opacity-25 disabled:pointer-events-none cursor-pointer"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={isFiltered || rowIndex === rows.length - 1}
                        onClick={() => onMoveRow(rowIndex, rowIndex + 1)}
                        aria-label={`Move row ${rowIndex + 1} down`}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 dark:text-slate-500 active:bg-slate-100 dark:active:bg-slate-800 disabled:opacity-25 disabled:pointer-events-none cursor-pointer"
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteRow(row.id)}
                        aria-label={`Delete row ${rowIndex + 1}`}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 dark:text-slate-500 hover:text-red-600 active:bg-red-50 dark:active:bg-red-950/40 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Middle Row: Start Time + End Time Touch Buttons + Sync to Phone Clock */}
                  <div className="flex items-stretch gap-2 pl-9">
                    <div className="grid grid-cols-2 gap-2 flex-1 min-w-0">
                      <button
                        type="button"
                        onClick={() =>
                          setTimePickerTarget({ rowId: row.id, field: 'startTime' })
                        }
                        aria-label={`Start time for row ${rowIndex + 1}: ${
                          row.startTime ? formatTime12h(row.startTime) : 'not set'
                        }`}
                        className="min-h-[44px] px-2.5 py-1.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/75 dark:bg-[#0D131F] active:bg-blue-50/70 dark:active:bg-blue-950/40 flex flex-col justify-center text-left transition-colors cursor-pointer"
                      >
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                          Start
                        </span>
                        <span className="flex items-center gap-1.5 mt-0.5">
                          <Clock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
                          <span
                            className={`font-mono-tabular text-[13px] font-semibold whitespace-nowrap ${
                              !row.startTime
                                ? 'text-slate-400 dark:text-slate-500'
                                : row.done
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            {row.startTime ? formatTime12h(row.startTime) : 'Set time'}
                          </span>
                        </span>
                        {alarmEnabled && !row.done && alarmPreview && (
                          <span className="font-mono-tabular text-[10px] text-emerald-700 dark:text-emerald-400 truncate mt-0.5">
                            alarm {alarmPreview}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setTimePickerTarget({ rowId: row.id, field: 'endTime' })
                        }
                        aria-label={`End time for row ${rowIndex + 1}: ${
                          row.endTime ? formatTime12h(row.endTime) : 'not set'
                        }`}
                        className="min-h-[44px] px-2.5 py-1.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/75 dark:bg-[#0D131F] active:bg-blue-50/70 dark:active:bg-blue-950/40 flex flex-col justify-center text-left transition-colors cursor-pointer"
                      >
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                          End
                        </span>
                        <span className="flex items-center gap-1.5 mt-0.5">
                          <Clock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
                          <span
                            className={`font-mono-tabular text-[13px] font-semibold whitespace-nowrap ${
                              !row.endTime
                                ? 'text-slate-400 dark:text-slate-500'
                                : row.done
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            {row.endTime ? formatTime12h(row.endTime) : 'Set time'}
                          </span>
                        </span>
                      </button>
                    </div>

                    {row.startTime && (
                      <button
                        type="button"
                        onClick={() => onSyncNativeAlarm(row)}
                        title="Sync to Phone Clock"
                        aria-label={`Sync "${row.task || 'scheduled task'}" at ${formatTime12h(
                          row.startTime
                        )} to Phone Clock`}
                        className="inline-flex flex-col items-center justify-center min-w-[44px] min-h-[44px] px-2 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/75 dark:bg-[#0D131F] text-slate-500 dark:text-slate-400 hover:text-[#2563EB] dark:hover:text-blue-400 active:bg-blue-50 dark:active:bg-blue-950/50 transition-colors shrink-0 cursor-pointer"
                      >
                        <AlarmClock className="w-4 h-4" />
                        <span className="text-[9px] font-semibold tracking-tight mt-0.5">
                          Clock
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Bottom Row: Category Chip + Reason / Note Inline Input */}
                  <div className="flex items-center gap-2 pl-9">
                    <div className="relative shrink-0 w-[112px]">
                      <select
                        value={row.category}
                        onChange={(e) =>
                          onUpdateCell(
                            row.id,
                            'category',
                            e.target.value as CategoryOption
                          )
                        }
                        aria-label={`Category for row ${rowIndex + 1}`}
                        className={`w-full h-9 pl-2.5 pr-6 rounded-xl border appearance-none text-xs font-medium focus:outline-none cursor-pointer ${
                          row.done
                            ? 'bg-slate-100/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500'
                            : `${categoryAccent.bg} ${categoryAccent.border} ${categoryAccent.text}`
                        }`}
                      >
                        {CATEGORIES.map((cat) => (
                          <option
                            key={cat}
                            value={cat}
                            className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          >
                            {cat}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-3.5 h-3.5 text-current opacity-60 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>

                    <input
                      type="text"
                      value={row.reason}
                      onChange={(e) => onUpdateCell(row.id, 'reason', e.target.value)}
                      placeholder="Reason or note..."
                      aria-label={`Reason or why for row ${rowIndex + 1}`}
                      className={`flex-1 min-w-0 h-9 px-2.5 rounded-xl border border-slate-200/75 dark:border-slate-800 bg-transparent text-[14px] focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 placeholder:text-slate-400 dark:placeholder:text-slate-600 ${
                        row.done
                          ? 'text-slate-400 dark:text-slate-500'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Desktop / Tablet Excel-Style Spreadsheet Table */}
        <div className="hidden md:block overflow-x-auto sheet-scroll">
          <table className="w-full min-w-[856px] border-collapse text-left table-fixed">
            <colgroup>
              <col className="w-[62px]" />
              <col className="w-[210px] sm:w-[25%]" />
              <col className="w-[134px]" />
              <col className="w-[134px]" />
              <col className="w-[122px]" />
              <col className="w-[23%]" />
              <col className="w-[112px]" />
            </colgroup>

            <thead>
              <tr className="border-b border-slate-200/90 dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#141B29] text-[11px] font-semibold tracking-wider uppercase text-slate-500 dark:text-slate-400 select-none">
                <th
                  scope="col"
                  className="h-10 px-2 text-center border-r border-slate-200/75 dark:border-slate-800/80"
                >
                  DONE
                </th>
                <th
                  scope="col"
                  className="h-10 px-3.5 border-r border-slate-200/75 dark:border-slate-800/80"
                >
                  TASK / ACTIVITY
                </th>
                <th
                  scope="col"
                  className="h-10 px-3 border-r border-slate-200/75 dark:border-slate-800/80"
                >
                  START TIME
                </th>
                <th
                  scope="col"
                  className="h-10 px-3 border-r border-slate-200/75 dark:border-slate-800/80"
                >
                  END TIME
                </th>
                <th
                  scope="col"
                  className="h-10 px-3 border-r border-slate-200/75 dark:border-slate-800/80"
                >
                  CATEGORY
                </th>
                <th
                  scope="col"
                  className="h-10 px-3 border-r border-slate-200/75 dark:border-slate-800/80"
                >
                  REASON / WHY
                </th>
                <th scope="col" className="h-10 px-2.5 text-right">
                  ACTIONS
                </th>
              </tr>
            </thead>

            {rows.length > 0 && (
              <tbody className="divide-y divide-slate-200/75 dark:divide-slate-800/80 text-[15px]">
                {rows.map((row, rowIndex) => {
                  const isDragging = dragIndex === rowIndex;
                  const showDropAbove =
                    dropTarget?.index === rowIndex &&
                    dropTarget.position === 'above' &&
                    dragIndex !== rowIndex;
                  const showDropBelow =
                    dropTarget?.index === rowIndex &&
                    dropTarget.position === 'below' &&
                    dragIndex !== rowIndex;
                  const categoryAccent =
                    CATEGORY_ACCENTS[row.category] ?? CATEGORY_ACCENTS.Personal;
                  const alarmPreview = row.startTime
                    ? formatAlarmLeadPreview(row.startTime, leadMinutes)
                    : '';

                  const isHighlighted = highlightedRowId === row.id;

                  return (
                    <tr
                      key={row.id}
                      ref={(el) => {
                        if (el && window.innerWidth >= 768) {
                          rowRefs.current.set(row.id, el);
                        } else if (!el) {
                          rowRefs.current.delete(row.id);
                        }
                      }}
                      draggable={!isFiltered}
                      onDragStart={(e) => handleDragStart(e, rowIndex)}
                      onDragOver={(e) => handleDragOver(e, rowIndex)}
                      onDrop={(e) => handleDrop(e, rowIndex)}
                      onDragEnd={handleDragEnd}
                      className={`group transition-colors duration-150 ${
                        isHighlighted
                          ? 'bg-blue-50/90 dark:bg-blue-950/55 ring-2 ring-inset ring-blue-500/80'
                          : row.done
                            ? 'bg-slate-50/55 dark:bg-slate-900/35'
                            : 'bg-white dark:bg-[#111723] hover:bg-slate-50/60 dark:hover:bg-slate-800/35'
                      } ${isDragging ? 'opacity-40' : ''} ${
                        showDropAbove ? 'shadow-[inset_0_2px_0_0_#2563EB]' : ''
                      } ${showDropBelow ? 'shadow-[inset_0_-2px_0_0_#2563EB]' : ''}`}
                    >
                      {/* 1. DONE Checkbox */}
                      <td className="h-[54px] px-2 border-r border-slate-200/65 dark:border-slate-800/70 text-center">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={row.done}
                          aria-label={`Mark "${row.task || 'untitled task'}" as ${
                            row.done ? 'incomplete' : 'complete'
                          }`}
                          onClick={() => handleCheckToggle(row)}
                          className={`inline-flex items-center justify-center w-6 h-6 rounded-[7px] transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                            row.done
                              ? 'bg-[#059669] border-2 border-[#059669] dark:bg-emerald-500 dark:border-emerald-500 text-white'
                              : 'border-2 border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:border-[#2563EB] dark:hover:border-blue-400'
                          } ${justCheckedId === row.id ? 'animate-checkbox-pop' : ''}`}
                        >
                          {row.done && (
                            <svg
                              viewBox="0 0 16 16"
                              fill="none"
                              className="w-3.5 h-3.5"
                              aria-hidden="true"
                            >
                              <path
                                d="M3.25 8.5L6.5 11.75L12.75 4.5"
                                stroke="currentColor"
                                strokeWidth="2.4"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className="animate-checkmark-path"
                              />
                            </svg>
                          )}
                        </button>
                      </td>

                      {/* 2. TASK / ACTIVITY */}
                      <td className="h-[54px] p-0 border-r border-slate-200/65 dark:border-slate-800/70 focus-within:ring-2 focus-within:ring-inset focus-within:ring-blue-600/80 dark:focus-within:ring-blue-500/80 focus-within:bg-blue-50/35 dark:focus-within:bg-blue-950/25">
                        <input
                          ref={(el) => {
                            if (typeof window === 'undefined' || window.innerWidth >= 768) {
                              registerCell(row.id, 'task')(el);
                            }
                          }}
                          type="text"
                          value={row.task}
                          onFocus={(e) => {
                            snapshotRef.current = e.currentTarget.value;
                          }}
                          onChange={(e) => onUpdateCell(row.id, 'task', e.target.value)}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'task', row)}
                          placeholder="Enter task..."
                          aria-label={`Task for row ${rowIndex + 1}`}
                          className={`w-full h-[54px] px-3.5 bg-transparent text-[15px] font-normal focus:outline-none placeholder:text-slate-300 dark:placeholder:text-slate-600 transition-opacity duration-200 ${
                            row.done
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        />
                      </td>

                      {/* 3. START TIME (12-hour AM/PM button + Sync to Phone Clock icon) */}
                      <td
                        title={
                          alarmPreview
                            ? leadMinutes > 0
                              ? `Pre-alarm at ${alarmPreview} (${leadMinutes} min before start)`
                              : `Alarm triggers at ${alarmPreview}`
                            : 'Click to set start time'
                        }
                        className="h-[54px] p-0 border-r border-slate-200/65 dark:border-slate-800/70 focus-within:ring-2 focus-within:ring-inset focus-within:ring-blue-600/80 dark:focus-within:ring-blue-500/80 focus-within:bg-blue-50/35 dark:focus-within:bg-blue-950/25"
                      >
                        <div className="w-full h-[54px] flex items-center">
                          <button
                            ref={registerCell(row.id, 'startTime')}
                            type="button"
                            onClick={() =>
                              setTimePickerTarget({ rowId: row.id, field: 'startTime' })
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setTimePickerTarget({ rowId: row.id, field: 'startTime' });
                                return;
                              }
                              handleCellKeyDown(e, rowIndex, 'startTime', row);
                            }}
                            aria-label={`Start time for row ${rowIndex + 1}: ${
                              row.startTime ? formatTime12h(row.startTime) : 'not set'
                            }`}
                            className="flex-1 min-w-0 h-[54px] pl-3 pr-1 flex flex-col justify-center text-left bg-transparent hover:bg-slate-50/80 dark:hover:bg-slate-800/40 focus:outline-none cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5">
                              <Clock
                                className={`w-3.5 h-3.5 shrink-0 transition-opacity ${
                                  row.done
                                    ? 'text-blue-400/50 dark:text-blue-400/35'
                                    : 'text-[#2563EB]/80 dark:text-blue-400/85'
                                }`}
                              />
                              <span
                                className={`font-mono-tabular text-[13px] leading-tight whitespace-nowrap ${
                                  !row.startTime
                                    ? 'text-slate-400 dark:text-slate-500'
                                    : row.done
                                      ? 'line-through text-slate-400 dark:text-slate-500'
                                      : 'text-slate-800 dark:text-slate-200 font-medium'
                                }`}
                              >
                                {row.startTime ? formatTime12h(row.startTime) : '--:-- --'}
                              </span>
                            </span>
                            {alarmEnabled && !row.done && alarmPreview && (
                              <span className="pl-5 font-mono-tabular text-[10px] leading-tight text-emerald-700/85 dark:text-emerald-400/80 truncate">
                                alarm {alarmPreview}
                              </span>
                            )}
                          </button>

                          {row.startTime && (
                            <button
                              type="button"
                              onClick={() => onSyncNativeAlarm(row)}
                              title="Sync to Phone Clock"
                              aria-label={`Sync "${row.task || 'scheduled task'}" at ${formatTime12h(
                                row.startTime
                              )} to Phone Clock`}
                              className="inline-flex items-center justify-center w-7 h-7 mr-1.5 rounded-lg text-slate-400 dark:text-slate-500 hover:text-[#2563EB] dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
                            >
                              <AlarmClock className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>

                      {/* 4. END TIME (12-hour AM/PM button opening ClockTimePickerModal) */}
                      <td
                        title="Click to set end time"
                        className="h-[54px] p-0 border-r border-slate-200/65 dark:border-slate-800/70 focus-within:ring-2 focus-within:ring-inset focus-within:ring-blue-600/80 dark:focus-within:ring-blue-500/80 focus-within:bg-blue-50/35 dark:focus-within:bg-blue-950/25"
                      >
                        <button
                          ref={registerCell(row.id, 'endTime')}
                          type="button"
                          onClick={() =>
                            setTimePickerTarget({ rowId: row.id, field: 'endTime' })
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setTimePickerTarget({ rowId: row.id, field: 'endTime' });
                              return;
                            }
                            handleCellKeyDown(e, rowIndex, 'endTime', row);
                          }}
                          aria-label={`End time for row ${rowIndex + 1}: ${
                            row.endTime ? formatTime12h(row.endTime) : 'not set'
                          }`}
                          className="w-full h-[54px] px-3 flex flex-col justify-center text-left bg-transparent hover:bg-slate-50/80 dark:hover:bg-slate-800/40 focus:outline-none cursor-pointer"
                        >
                          <span className="flex items-center gap-1.5">
                            <Clock
                              className={`w-3.5 h-3.5 shrink-0 transition-opacity ${
                                row.done
                                  ? 'text-blue-400/50 dark:text-blue-400/35'
                                  : 'text-[#2563EB]/80 dark:text-blue-400/85'
                              }`}
                            />
                            <span
                              className={`font-mono-tabular text-[13px] leading-tight whitespace-nowrap ${
                                !row.endTime
                                  ? 'text-slate-400 dark:text-slate-500'
                                  : row.done
                                    ? 'line-through text-slate-400 dark:text-slate-500'
                                    : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {row.endTime ? formatTime12h(row.endTime) : '--:-- --'}
                            </span>
                          </span>
                        </button>
                      </td>

                      {/* 5. CATEGORY */}
                      <td className="h-[54px] px-2.5 border-r border-slate-200/65 dark:border-slate-800/70 focus-within:ring-2 focus-within:ring-inset focus-within:ring-blue-600/80 dark:focus-within:ring-blue-500/80 focus-within:bg-blue-50/35 dark:focus-within:bg-blue-950/25">
                        <div className="relative flex items-center">
                          <select
                            ref={registerCell(row.id, 'category')}
                            value={row.category}
                            onChange={(e) =>
                              onUpdateCell(row.id, 'category', e.target.value as CategoryOption)
                            }
                            onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'category', row)}
                            aria-label={`Category for row ${rowIndex + 1}`}
                            className={`w-full h-8 pl-2.5 pr-6 rounded-lg border appearance-none text-xs font-medium focus:outline-none cursor-pointer transition-opacity duration-200 ${
                              row.done
                                ? 'bg-slate-100/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500'
                                : `${categoryAccent.bg} ${categoryAccent.border} ${categoryAccent.text}`
                            }`}
                          >
                            {CATEGORIES.map((cat) => (
                              <option
                                key={cat}
                                value={cat}
                                className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                              >
                                {cat}
                              </option>
                            ))}
                          </select>
                          <ChevronDown className="w-3 h-3 text-current opacity-55 absolute right-2 pointer-events-none" />
                        </div>
                      </td>

                      {/* 6. REASON / WHY */}
                      <td className="h-[54px] p-0 border-r border-slate-200/65 dark:border-slate-800/70 focus-within:ring-2 focus-within:ring-inset focus-within:ring-blue-600/80 dark:focus-within:ring-blue-500/80 focus-within:bg-blue-50/35 dark:focus-within:bg-blue-950/25">
                        <input
                          ref={registerCell(row.id, 'reason')}
                          type="text"
                          value={row.reason}
                          onFocus={(e) => {
                            snapshotRef.current = e.currentTarget.value;
                          }}
                          onChange={(e) => onUpdateCell(row.id, 'reason', e.target.value)}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'reason', row)}
                          placeholder="Purpose or why missed..."
                          aria-label={`Reason or why for row ${rowIndex + 1}`}
                          className={`w-full h-[54px] px-3 bg-transparent text-[13.5px] focus:outline-none placeholder:text-slate-300 dark:placeholder:text-slate-600 transition-opacity duration-200 ${
                            row.done
                              ? 'text-slate-400 dark:text-slate-500 opacity-70'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        />
                      </td>

                      {/* 7. ACTIONS (Drag, Move Up, Move Down, Delete) */}
                      <td className="h-[54px] px-2 text-right">
                        <div className="inline-flex items-center justify-end gap-0.5">
                          {!isFiltered && (
                            <span
                              title="Drag row to reorder"
                              className="inline-flex items-center justify-center w-6 h-7 text-slate-300 dark:text-slate-600 group-hover:text-slate-400 cursor-grab active:cursor-grabbing"
                            >
                              <GripVertical className="w-3.5 h-3.5" />
                            </span>
                          )}
                          <button
                            type="button"
                            disabled={isFiltered || rowIndex === 0}
                            onClick={() => onMoveRow(rowIndex, rowIndex - 1)}
                            aria-label={`Move row ${rowIndex + 1} up`}
                            title={isFiltered ? 'Clear filters to reorder' : 'Move row up'}
                            className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isFiltered || rowIndex === rows.length - 1}
                            onClick={() => onMoveRow(rowIndex, rowIndex + 1)}
                            aria-label={`Move row ${rowIndex + 1} down`}
                            title={isFiltered ? 'Clear filters to reorder' : 'Move row down'}
                            className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteRow(row.id)}
                            aria-label={`Delete row ${rowIndex + 1}`}
                            title="Delete row"
                            className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            )}
          </table>
        </div>

        {/* Empty State ("Fresh slate for this day") or Filtered-Empty State */}
        {rows.length === 0 ? (
          <div className="px-6 py-20 sm:py-24 text-center">
            {totalRowsCount === 0 ? (
              <div className="max-w-xs mx-auto flex flex-col items-center">
                <div className="w-13 h-13 rounded-2xl bg-slate-100 dark:bg-slate-800/90 flex items-center justify-center text-slate-500 dark:text-slate-400 mb-4">
                  <LayoutGrid className="w-6 h-6" />
                </div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50">
                  Fresh slate for this day
                </h2>
                <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                  Start a clean spreadsheet or load your routine in one tap.
                </p>

                <div className="mt-6 w-full max-w-[230px] flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => onAddRow('task')}
                    className="w-full h-11 px-5 rounded-xl text-sm font-semibold text-white bg-[#2563EB] hover:bg-blue-700 transition-colors inline-flex items-center justify-center gap-2 shadow-xs cursor-pointer"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                    <span>Add First Row</span>
                  </button>

                  <button
                    type="button"
                    onClick={onCopyYesterday}
                    className="w-full h-11 px-5 rounded-xl text-sm font-medium text-[#2563EB] dark:text-blue-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Copy className="w-4 h-4" />
                    <span>Copy Yesterday</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="max-w-xs mx-auto space-y-2.5">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  No matching rows
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Adjust your search or filters to view all {totalRowsCount} scheduled items.
                </p>
                <button
                  type="button"
                  onClick={onClearFilters}
                  className="inline-flex items-center h-9 px-4 rounded-xl text-xs font-semibold text-[#2563EB] dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-950 transition-colors cursor-pointer"
                >
                  Clear Filters
                </button>
              </div>
            )}
          </div>
        ) : (
          /* Bottom "+ Add Row" bar inside the grid card (matching Screenshot 1) */
          <div className="border-t border-slate-200/80 dark:border-slate-800">
            <button
              type="button"
              onClick={() => onAddRow('task')}
              className="w-full h-12 px-4 flex items-center justify-between text-sm font-medium text-[#2563EB] dark:text-blue-400 hover:bg-slate-50/90 dark:hover:bg-slate-800/50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600"
            >
              <span className="inline-flex items-center gap-2">
                <Plus className="w-4 h-4 stroke-[2.3]" />
                <span>Add Row</span>
              </span>
              <span className="hidden sm:inline font-mono-tabular text-[11px] text-slate-400 dark:text-slate-500">
                {leadMinutes > 0
                  ? `Pre-alarm ${leadMinutes}m before start · Alt+N`
                  : 'Alarm at exact start · Alt+N'}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Interactive 12-Hour Analog Clock Time Picker Modal */}
      {(() => {
        const activeRow = timePickerTarget
          ? rows.find((r) => r.id === timePickerTarget.rowId)
          : null;
        const isEndField = timePickerTarget?.field === 'endTime';

        return (
          <ClockTimePickerModal
            isOpen={Boolean(timePickerTarget && activeRow)}
            title={isEndField ? 'Select End Time' : 'Select Start Time'}
            value={
              activeRow && timePickerTarget
                ? activeRow[timePickerTarget.field]
                : ''
            }
            showAlarmOption={false}
            onClose={() => setTimePickerTarget(null)}
            onSet={(nextHHMM) => {
              if (timePickerTarget) {
                onUpdateCell(timePickerTarget.rowId, timePickerTarget.field, nextHHMM);
              }
            }}
            onClear={() => {
              if (timePickerTarget) {
                onUpdateCell(timePickerTarget.rowId, timePickerTarget.field, '');
              }
            }}
          />
        );
      })()}
    </main>
  );
}
