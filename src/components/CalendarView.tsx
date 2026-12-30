import React, { useState, useMemo, useEffect, useRef } from 'react';
import { TaskItem, Board, NationalHolidaysConfig } from '../types';
import { calculateTimeLevel } from '../utils/timeColor';
import { isTaskOccurringOnDate } from '../utils/recurrence';
import { getTaskCalendarDayRange, toLocalDateKey } from '../utils/dateTime';
import { getHolidayForDate } from '../utils/holidays';
import {
  buildDayBuckets,
  getDaysInWeek,
  groupTasksByDateKey,
  MINUTES_PER_DAY,
  PositionedCalendarEvent,
  shiftLocalDays,
} from '../utils/calendarLayout';
import { PriorityIcon } from './PriorityIcon';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
  Calendar as CalendarIcon,
  CalendarOff,
  X,
  ChevronRight as ArrowRight,
} from 'lucide-react';

export type CalendarSubView = 'month' | 'week' | 'day';

const CALENDAR_SUBVIEW_STORAGE_KEY = 'chronotask_calendar_subview_v1';
const HOUR_HEIGHT_PX = 52;
const HOURS = Array.from({ length: 24 }, (_, i) => i);

const MONTH_NAMES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const WEEK_DAY_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function loadSavedSubView(): CalendarSubView {
  try {
    const raw = localStorage.getItem(CALENDAR_SUBVIEW_STORAGE_KEY);
    if (raw === 'month' || raw === 'week' || raw === 'day') return raw;
  } catch {
    // ignore storage errors
  }
  return 'month';
}

function formatHourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

function formatMinuteOfDay(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(MINUTES_PER_DAY, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60) % 24;
  const m = clamped % 60;
  if (clamped === MINUTES_PER_DAY) return '24:00';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

interface CalendarViewProps {
  tasks: TaskItem[];
  allBoards?: Board[];
  isMasterView?: boolean;
  nationalHolidays?: NationalHolidaysConfig;
  onSelectTask: (task: TaskItem) => void;
  onAddTaskOnDate?: (date: Date) => void;
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  tasks,
  allBoards,
  isMasterView,
  nationalHolidays,
  onSelectTask,
  onAddTaskOnDate,
}) => {
  const [subView, setSubView] = useState<CalendarSubView>(() => loadSavedSubView());
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [selectedDayDate, setSelectedDayDate] = useState<Date | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const timeGridScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(CALENDAR_SUBVIEW_STORAGE_KEY, subView);
    } catch {
      // ignore storage errors
    }
  }, [subView]);

  // Single 60-second clock tick for the entire calendar view (avoids calling Date.now() per cell)
  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const firstDayOfMonth = new Date(year, month, 1).getDay();
  // Monday = 0 .. Sunday = 6
  const startingDay = (firstDayOfMonth + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const monthDays = useMemo(() => {
    const result: Date[] = [];
    for (let i = 1; i <= daysInMonth; i++) {
      result.push(new Date(year, month, i));
    }
    return result;
  }, [year, month, daysInMonth]);

  const weekDays = useMemo(() => getDaysInWeek(currentDate), [currentDate]);

  const visibleDates = useMemo(() => {
    if (subView === 'day') {
      return [new Date(currentDate.getFullYear(), currentDate.getMonth(), currentDate.getDate())];
    }
    if (subView === 'week') {
      return weekDays;
    }
    return monthDays;
  }, [subView, currentDate, weekDays, monthDays]);

  const boardById = useMemo(() => {
    const map = new Map<string, Board>();
    allBoards?.forEach((b) => map.set(b.id, b));
    return map;
  }, [allBoards]);

  const tasksByDateKey = useMemo(
    () => groupTasksByDateKey(tasks, visibleDates),
    [tasks, visibleDates]
  );

  const bucketsByDateKey = useMemo(() => {
    if (subView === 'month') return null;
    const map = new Map<string, ReturnType<typeof buildDayBuckets>>();
    for (const d of visibleDates) {
      const key = toLocalDateKey(d);
      map.set(key, buildDayBuckets(tasksByDateKey.get(key) || [], d));
    }
    return map;
  }, [subView, visibleDates, tasksByDateKey]);

  // Auto-scroll time grid to the earliest visible task (or 07:00) when switching into week/day view
  useEffect(() => {
    if (subView === 'month' || !timeGridScrollRef.current) return;
    let earliestMinute = 7 * 60;
    if (bucketsByDateKey) {
      for (const bucket of bucketsByDateKey.values()) {
        for (const ev of bucket.timedEvents) {
          if (ev.startMinute < earliestMinute) {
            earliestMinute = ev.startMinute;
          }
        }
      }
    }
    const targetMinute = Math.max(0, earliestMinute - 45);
    timeGridScrollRef.current.scrollTop = (targetMinute / 60) * HOUR_HEIGHT_PX;
  }, [subView, currentDate, bucketsByDateKey]);

  const nowDate = useMemo(() => new Date(nowMs), [nowMs]);
  const todayKey = toLocalDateKey(nowDate);
  const currentMinuteOfDay = nowDate.getHours() * 60 + nowDate.getMinutes();

  const handleNavigate = (direction: -1 | 1) => {
    if (subView === 'month') {
      setCurrentDate(new Date(year, month + direction, 1));
    } else if (subView === 'week') {
      setCurrentDate(shiftLocalDays(currentDate, direction * 7));
    } else {
      setCurrentDate(shiftLocalDays(currentDate, direction));
    }
  };

  const headerTitle = useMemo(() => {
    if (subView === 'month') {
      return `${MONTH_NAMES[month]} ${year}`;
    }
    if (subView === 'day') {
      return currentDate.toLocaleDateString('es-ES', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    }
    const first = weekDays[0];
    const last = weekDays[6];
    if (first.getMonth() === last.getMonth()) {
      return `${first.getDate()}–${last.getDate()} ${MONTH_NAMES[first.getMonth()]} ${first.getFullYear()}`;
    }
    if (first.getFullYear() === last.getFullYear()) {
      return `${first.getDate()} ${MONTH_NAMES[first.getMonth()].slice(0, 3)} – ${last.getDate()} ${MONTH_NAMES[last.getMonth()].slice(0, 3)} ${first.getFullYear()}`;
    }
    return `${first.getDate()} ${MONTH_NAMES[first.getMonth()].slice(0, 3)} ${first.getFullYear()} – ${last.getDate()} ${MONTH_NAMES[last.getMonth()].slice(0, 3)} ${last.getFullYear()}`;
  }, [subView, month, year, currentDate, weekDays]);

  const selectedDateTasks = useMemo(() => {
    if (!selectedDayDate) return [];
    const dk = toLocalDateKey(selectedDayDate);
    const cached = tasksByDateKey.get(dk);
    if (cached) return cached;
    return tasks.filter((t) => {
      const r = getTaskCalendarDayRange(t);
      if (r && t.isAllDay && dk >= r.startKey && dk <= r.endKey) return true;
      return isTaskOccurringOnDate(t, selectedDayDate);
    });
  }, [selectedDayDate, tasksByDateKey, tasks]);

  const renderTimedEventBlock = (ev: PositionedCalendarEvent, isDayMode: boolean) => {
    const { task, startMinute, endMinute, visualEndMinute, col, totalCols } = ev;
    const isDone = task.status === 'done';
    const timeCalc = calculateTimeLevel(task.startDate, task.endDate, nowMs, isDone, task.completionOutcome);
    const taskBoard = boardById.get(task.boardId);

    const topPx = (startMinute / 60) * HOUR_HEIGHT_PX;
    const heightPx = Math.max(22, ((visualEndMinute - startMinute) / 60) * HOUR_HEIGHT_PX - 2);
    const widthPct = 100 / totalCols;
    const leftPct = col * widthPct;
    const timeLabel = `${ev.isContinuedFromPrev ? '00:00' : formatMinuteOfDay(startMinute)}–${ev.isContinuesNext ? '24:00' : formatMinuteOfDay(endMinute)}`;
    const showDetails = isDayMode || heightPx >= 46;

    return (
      <button
        key={`${task.id}-${startMinute}-${col}`}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onSelectTask(task);
        }}
        style={{
          top: `${topPx}px`,
          height: `${heightPx}px`,
          left: `calc(${leftPct}% + 2px)`,
          width: `calc(${widthPct}% - 4px)`,
        }}
        className={`absolute rounded-lg border px-2 py-1 text-left overflow-hidden cursor-pointer transition-colors hover:z-20 focus-visible:outline-2 focus-visible:outline-blue-500 ${timeCalc.badgeBg} ${
          isDone ? 'opacity-65' : ''
        }`}
        title={`${task.title} · ${timeLabel}`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`text-[11px] font-bold truncate leading-tight ${isDone ? 'line-through' : ''}`}
          >
            {task.title}
          </span>
        </div>
        {showDetails && (
          <div className="flex items-center gap-1.5 text-[10px] opacity-80 tabular-nums truncate mt-0.5 leading-tight">
            <span>{timeLabel}</span>
            {isMasterView && taskBoard && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{taskBoard.name}</span>
              </>
            )}
            {isDayMode && task.assignee && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{task.assignee}</span>
              </>
            )}
          </div>
        )}
      </button>
    );
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
      {/* Header Navigation + View Switcher */}
      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <h2 className="text-sm sm:text-base font-bold text-slate-900 capitalize tabular-nums truncate">
            {headerTitle}
          </h2>
          <button
            type="button"
            onClick={() => setCurrentDate(new Date())}
            className="text-xs px-2.5 py-1 bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            Hoy
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Sub-view segmented control */}
          <div
            className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-lg"
            role="tablist"
            aria-label="Modo de calendario"
          >
            {(
              [
                { id: 'month', label: 'Mes' },
                { id: 'week', label: 'Semana' },
                { id: 'day', label: 'Día' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={subView === opt.id}
                onClick={() => setSubView(opt.id)}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  subView === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => handleNavigate(-1)}
              className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-600 cursor-pointer transition-colors"
              title={
                subView === 'month'
                  ? 'Mes anterior'
                  : subView === 'week'
                  ? 'Semana anterior'
                  : 'Día anterior'
              }
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleNavigate(1)}
              className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-600 cursor-pointer transition-colors"
              title={
                subView === 'month'
                  ? 'Mes siguiente'
                  : subView === 'week'
                  ? 'Semana siguiente'
                  : 'Día siguiente'
              }
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* MONTH VIEW */}
      {subView === 'month' && (
        <>
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-100/60 text-center py-2 text-xs font-semibold text-slate-600">
            {WEEK_DAY_SHORT.map((dayName) => (
              <div key={dayName}>{dayName}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 auto-rows-fr divide-x divide-y divide-slate-100">
            {Array.from({ length: startingDay }).map((_, index) => (
              <div key={`blank-${index}`} className="min-h-[90px] sm:min-h-[110px] bg-slate-50/40 p-2" />
            ))}

            {monthDays.map((date) => {
              const dateKey = toLocalDateKey(date);
              const dayNumber = date.getDate();
              const dayTasks = tasksByDateKey.get(dateKey) || [];
              const currentDayActive = dateKey === todayKey;
              const holiday = getHolidayForDate(date, nationalHolidays);

              return (
                <div
                  key={dateKey}
                  onClick={() => setSelectedDayDate(date)}
                  className={`min-h-[90px] sm:min-h-[110px] p-1.5 sm:p-2 transition-colors relative flex flex-col group cursor-pointer ${
                    currentDayActive
                      ? 'bg-blue-50/40 hover:bg-blue-50/60'
                      : holiday
                      ? 'bg-rose-50/45 hover:bg-rose-50/70'
                      : 'hover:bg-slate-50/80'
                  }`}
                  title={holiday ? `Feriado: ${holiday.name}` : undefined}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span
                      className={`text-xs font-bold tabular-nums w-6 h-6 rounded-full flex items-center justify-center transition-colors ${
                        currentDayActive
                          ? 'bg-blue-600 text-white'
                          : holiday
                          ? 'bg-rose-100 text-rose-700'
                          : 'text-slate-700 group-hover:bg-slate-200'
                      }`}
                    >
                      {dayNumber}
                    </span>

                    {dayTasks.length > 0 && (
                      <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                        {dayTasks.length}
                      </span>
                    )}
                  </div>

                  {holiday && (
                    <div className="mb-1 px-1.5 py-0.5 rounded bg-rose-100/80 border border-rose-200/80 text-[10px] font-semibold text-rose-700 truncate flex items-center gap-1">
                      <CalendarOff className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate">{holiday.name}</span>
                    </div>
                  )}

                  <div className="space-y-1 flex-1 overflow-hidden">
                    {dayTasks.slice(0, 3).map((t) => {
                      const isDone = t.status === 'done';
                      const timeCalc = calculateTimeLevel(t.startDate, t.endDate, nowMs, isDone, t.completionOutcome);

                      return (
                        <div
                          key={t.id}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold truncate border flex items-center gap-1 ${timeCalc.badgeBg} ${
                            isDone ? 'opacity-65 line-through' : ''
                          }`}
                        >
                          <span className="truncate">{t.title}</span>
                        </div>
                      );
                    })}

                    {dayTasks.length > 3 && (
                      <p className="text-[10px] font-semibold text-slate-500 pl-1 tabular-nums">
                        +{dayTasks.length - 3} más
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* WEEK & DAY TIME-GRID VIEWS */}
      {(subView === 'week' || subView === 'day') && (
        <div className="overflow-x-auto">
          <div className={subView === 'week' ? 'min-w-[720px]' : 'w-full'}>
            {/* Day Columns Header */}
            <div
              className={`grid border-b border-slate-200 bg-slate-50/80 ${
                subView === 'week' ? 'grid-cols-[56px_repeat(7,minmax(0,1fr))]' : 'grid-cols-[56px_minmax(0,1fr)]'
              }`}
            >
              <div className="p-2 text-[10px] font-semibold text-slate-400 text-right flex items-end justify-end">
                Hora
              </div>
              {visibleDates.map((d) => {
                const dk = toLocalDateKey(d);
                const isDayToday = dk === todayKey;
                const holiday = getHolidayForDate(d, nationalHolidays);
                const dayLabel = WEEK_DAY_SHORT[(d.getDay() + 6) % 7];
                const dayCount = (tasksByDateKey.get(dk) || []).length;

                return (
                  <div
                    key={dk}
                    className={`px-2 py-2 border-l border-slate-200 flex flex-col gap-0.5 ${
                      isDayToday ? 'bg-blue-50/50' : holiday ? 'bg-rose-50/45' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentDate(d);
                          if (subView === 'week') setSubView('day');
                        }}
                        className="flex items-center gap-1.5 cursor-pointer group min-w-0"
                        title={subView === 'week' ? 'Ver detalle del día' : undefined}
                      >
                        <span className="text-[11px] font-semibold text-slate-500">{dayLabel}</span>
                        <span
                          className={`text-xs font-bold tabular-nums w-6 h-6 rounded-full flex items-center justify-center transition-colors ${
                            isDayToday
                              ? 'bg-blue-600 text-white'
                              : holiday
                              ? 'bg-rose-100 text-rose-700'
                              : 'text-slate-800 group-hover:bg-slate-200'
                          }`}
                        >
                          {d.getDate()}
                        </span>
                      </button>
                      {dayCount > 0 && (
                        <span className="text-[10px] font-semibold text-slate-500 tabular-nums">
                          {dayCount}
                        </span>
                      )}
                    </div>
                    {holiday && (
                      <div className="text-[10px] font-semibold text-rose-700 truncate flex items-center gap-1">
                        <CalendarOff className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate">{holiday.name}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* All-Day Strip */}
            {bucketsByDateKey &&
              Array.from(bucketsByDateKey.values()).some((b) => b.allDayTasks.length > 0) && (
                <div
                  className={`grid border-b border-slate-200 bg-slate-50/40 ${
                    subView === 'week' ? 'grid-cols-[56px_repeat(7,minmax(0,1fr))]' : 'grid-cols-[56px_minmax(0,1fr)]'
                  }`}
                >
                  <div className="px-1.5 py-2 text-[10px] font-semibold text-slate-500 text-right leading-tight">
                    Todo el día
                  </div>
                  {visibleDates.map((d) => {
                    const dk = toLocalDateKey(d);
                    const allDayList = bucketsByDateKey.get(dk)?.allDayTasks || [];
                    const holiday = getHolidayForDate(d, nationalHolidays);
                    return (
                      <div
                        key={`ad-${dk}`}
                        className={`p-1 border-l border-slate-200 space-y-1 min-h-[32px] ${
                          holiday ? 'bg-rose-50/35' : ''
                        }`}
                      >
                        {allDayList.map((task) => {
                          const isDone = task.status === 'done';
                          const timeCalc = calculateTimeLevel(
                            task.startDate,
                            task.endDate,
                            nowMs,
                            isDone,
                            task.completionOutcome
                          );
                          return (
                            <button
                              key={`ad-${task.id}`}
                              type="button"
                              onClick={() => onSelectTask(task)}
                              className={`w-full text-left px-1.5 py-0.5 rounded border text-[10px] font-semibold truncate cursor-pointer transition-colors ${timeCalc.badgeBg} ${
                                isDone ? 'opacity-65 line-through' : ''
                              }`}
                              title={task.title}
                            >
                              {task.title}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              )}

            {/* Hourly Scrollable Grid */}
            <div
              ref={timeGridScrollRef}
              className="max-h-[620px] overflow-y-auto relative bg-white"
            >
              <div
                className={`grid ${
                  subView === 'week' ? 'grid-cols-[56px_repeat(7,minmax(0,1fr))]' : 'grid-cols-[56px_minmax(0,1fr)]'
                }`}
                style={{ height: `${HOURS.length * HOUR_HEIGHT_PX}px` }}
              >
                {/* Hours Gutter */}
                <div className="relative select-none bg-slate-50/40">
                  {HOURS.map((hour) => (
                    <div
                      key={hour}
                      className="pr-2 text-right text-[10px] font-semibold text-slate-400 tabular-nums border-t border-transparent"
                      style={{ height: `${HOUR_HEIGHT_PX}px` }}
                    >
                      <span className={hour === 0 ? 'opacity-0' : '-mt-2 inline-block'}>
                        {formatHourLabel(hour)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Day Columns */}
                {visibleDates.map((d) => {
                  const dk = toLocalDateKey(d);
                  const isDayToday = dk === todayKey;
                  const holiday = getHolidayForDate(d, nationalHolidays);
                  const timedEvents = bucketsByDateKey?.get(dk)?.timedEvents || [];

                  return (
                    <div
                      key={`col-${dk}`}
                      className={`relative border-l border-slate-200 ${
                        isDayToday ? 'bg-blue-50/15' : holiday ? 'bg-rose-50/25' : ''
                      }`}
                    >
                      {/* Clickable Hour Slots */}
                      {HOURS.map((hour) => (
                        <div
                          key={hour}
                          onClick={() => {
                            if (!onAddTaskOnDate) return;
                            const slotDate = new Date(
                              d.getFullYear(),
                              d.getMonth(),
                              d.getDate(),
                              hour,
                              0,
                              0,
                              0
                            );
                            onAddTaskOnDate(slotDate);
                          }}
                          style={{ height: `${HOUR_HEIGHT_PX}px` }}
                          className="border-t border-slate-100 hover:bg-blue-50/35 transition-colors cursor-pointer"
                          title={
                            onAddTaskOnDate
                              ? `Añadir tarea el ${d.getDate()} a las ${formatHourLabel(hour)}`
                              : undefined
                          }
                        />
                      ))}

                      {/* Current Time Line */}
                      {isDayToday && (
                        <div
                          style={{ top: `${(currentMinuteOfDay / 60) * HOUR_HEIGHT_PX}px` }}
                          className="absolute left-0 right-0 z-10 pointer-events-none flex items-center"
                          aria-hidden="true"
                        >
                          <span className="w-2 h-2 rounded-full bg-rose-600 -ml-1 shrink-0" />
                          <span className="h-[1.5px] bg-rose-600 flex-1" />
                        </div>
                      )}

                      {/* Positioned Overlapping Event Blocks */}
                      {timedEvents.map((ev) => renderTimedEventBlock(ev, subView === 'day'))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal / Sheet for Selected Day Tasks (Month view) */}
      {selectedDayDate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150 flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between p-4 border-b border-slate-100 bg-slate-50">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <CalendarIcon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 capitalize truncate">
                    {selectedDayDate.toLocaleDateString('es-ES', {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
                  </h3>
                  <div className="flex items-center gap-2 text-[11px] text-slate-500 font-medium tabular-nums">
                    <span>
                      {selectedDateTasks.length === 1
                        ? '1 tarea en este día'
                        : `${selectedDateTasks.length} tareas en este día`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentDate(selectedDayDate);
                        setSubView('day');
                        setSelectedDayDate(null);
                      }}
                      className="text-blue-600 hover:underline font-semibold cursor-pointer"
                    >
                      Ver por horas
                    </button>
                  </div>
                  {(() => {
                    const selHoliday = getHolidayForDate(selectedDayDate, nationalHolidays);
                    if (!selHoliday) return null;
                    return (
                      <p className="text-[11px] font-semibold text-rose-600 mt-0.5 flex items-center gap-1">
                        <CalendarOff className="w-3 h-3 shrink-0" />
                        <span>Feriado nacional: {selHoliday.name}</span>
                      </p>
                    );
                  })()}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDayDate(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/50 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-2.5 overflow-y-auto flex-1">
              {selectedDateTasks.length === 0 ? (
                <div className="py-10 text-center border-2 border-dashed border-slate-200 rounded-xl">
                  <Clock className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                  <p className="text-xs text-slate-500 font-semibold">
                    No hay tareas programadas para este día
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Puedes crear una nueva tarea para esta fecha.
                  </p>
                </div>
              ) : (
                selectedDateTasks.map((task) => {
                  const isDone = task.status === 'done';
                  const timeCalc = calculateTimeLevel(task.startDate, task.endDate, nowMs, isDone, task.completionOutcome);
                  const taskBoard = boardById.get(task.boardId);

                  return (
                    <div
                      key={task.id}
                      onClick={() => {
                        onSelectTask(task);
                        setSelectedDayDate(null);
                      }}
                      className="p-3 rounded-xl border border-slate-200 bg-white hover:border-blue-400 transition-colors cursor-pointer flex items-center justify-between gap-3 group"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[10px] text-slate-500 font-medium mb-1 flex-wrap tabular-nums">
                          {isMasterView && taskBoard && (
                            <>
                              <span
                                className="font-bold"
                                style={{ color: taskBoard.color }}
                              >
                                {taskBoard.name}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span className={`font-semibold ${timeCalc.level === 'red' || timeCalc.level === 'black' ? 'text-rose-600' : 'text-slate-600'}`}>
                            {timeCalc.remainingText}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className="inline-flex items-center gap-1"
                            title={`Prioridad: ${task.priority}`}
                          >
                            <PriorityIcon priorityId={task.priority} className="w-3 h-3 shrink-0" />
                          </span>
                        </div>

                        <h4
                          className={`text-xs font-bold text-slate-800 group-hover:text-blue-600 transition-colors break-words ${
                            isDone ? 'line-through text-slate-400 font-normal' : ''
                          }`}
                        >
                          {task.title}
                        </h4>

                        <div className="flex items-center gap-2 text-[10px] text-slate-500 mt-1 tabular-nums">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3 text-slate-400" />
                            {task.isAllDay ? (
                              'Todo el día'
                            ) : (
                              <>
                                {new Date(task.startDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} –{' '}
                                {new Date(task.endDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </>
                            )}
                          </span>
                          {task.type && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="capitalize">{task.type}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="p-1.5 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-all">
                        <ArrowRight className="w-4 h-4" />
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
              {onAddTaskOnDate && (
                <button
                  type="button"
                  onClick={() => {
                    const targetDate = selectedDayDate;
                    setSelectedDayDate(null);
                    onAddTaskOnDate(targetDate);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Añadir tarea en este día</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setSelectedDayDate(null)}
                className="ml-auto px-3.5 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold cursor-pointer transition-colors"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
