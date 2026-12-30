import React, { useState, useMemo, useEffect } from 'react';
import { TaskItem, CustomTag, TaskStatus, Board, CustomPriorityDefinition, BackgroundTone } from '../types';
import { calculateTimeLevel } from '../utils/timeColor';
import { formatRecurrenceLabel } from '../utils/recurrence';
import { sortTasksByPriorityAndUrgency } from '../utils/prioritySort';
import { OptionPickerModal, PickerOption } from './OptionPickerModal';
import { PriorityIcon } from './PriorityIcon';
import { formatShortDateWithDayInitial } from '../utils/dateFormat';
import { toLocalDateKey } from '../utils/dateTime';
import {
  CheckCircle2,
  Clock,
  Calendar,
  Repeat,
  Paperclip,
  MessageSquare,
  Filter,
  Check,
  ChevronDown,
  ChevronRight,
  X,
  Layers,
  Flame,
  AlertTriangle,
  Zap,
  XCircle,
  Minus,
  User,
  Users,
  Share2,
  Copy,
  ExternalLink,
} from 'lucide-react';

interface TaskListViewProps {
  tasks: TaskItem[];
  allTags: CustomTag[];
  allBoards?: Board[];
  allPriorities?: CustomPriorityDefinition[];
  isMasterView?: boolean;
  onSelectTask: (task: TaskItem) => void;
  onStatusChange: (taskId: string, newStatus: TaskStatus) => void;
  bgTone?: BackgroundTone;
  selectionMode?: boolean;
  selectedTaskIds?: Set<string>;
  onToggleSelectTask?: (taskId: string) => void;
  onToggleSelectMany?: (taskIds: string[], select: boolean) => void;
}

type DeliveryFilterType = 'all' | 'overdue' | 'this_week' | 'next_week' | 'this_month';

export const TaskListView: React.FC<TaskListViewProps> = ({
  tasks,
  allTags,
  allBoards,
  allPriorities,
  isMasterView,
  onSelectTask,
  onStatusChange,
  bgTone = 'cream',
  selectionMode = false,
  selectedTaskIds,
  onToggleSelectTask,
  onToggleSelectMany,
}) => {
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilterType>('all');
  const [completionFilter, setCompletionFilter] = useState<'all' | 'pending' | 'done'>('all');
  const [semaforoFilter, setSemaforoFilter] = useState<string>('all');
  const [groupSeries, setGroupSeries] = useState<boolean>(true);
  const [expandedSeriesIds, setExpandedSeriesIds] = useState<Record<string, boolean>>({});
  const [isWhatsAppModalOpen, setIsWhatsAppModalOpen] = useState(false);
  const [whatsappDraftText, setWhatsappDraftText] = useState('');
  const [whatsappCopied, setWhatsappCopied] = useState(false);

  const [visibleRowLimit, setVisibleRowLimit] = useState<number>(100);
  const localTodayKey = toLocalDateKey(new Date());

  // Filter ranges computation (auto-refreshes when local calendar day rolls over)
  const { startOfThisWeek, endOfThisWeek, startOfNextWeek, endOfNextWeek, startOfThisMonth, endOfThisMonth } = useMemo(() => {
    const now = new Date();
    const dayOfWeek = (now.getDay() + 6) % 7; // Mon = 0, Sun = 6
    const startWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek, 0, 0, 0, 0);
    const endWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek + 6, 23, 59, 59, 999);

    const startNext = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek + 7, 0, 0, 0, 0);
    const endNext = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek + 13, 23, 59, 59, 999);

    const startMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const endMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

    return {
      startOfThisWeek: startWeek.getTime(),
      endOfThisWeek: endWeek.getTime(),
      startOfNextWeek: startNext.getTime(),
      endOfNextWeek: endNext.getTime(),
      startOfThisMonth: startMonth.getTime(),
      endOfThisMonth: endMonth.getTime(),
    };
  }, [localTodayKey]);

  interface TableEntry {
    key: string;
    displayTask: TaskItem;
    actionTask: TaskItem;
    isGroupedSeries: boolean;
    seriesId?: string;
    cycles: TaskItem[];
    doneCount: number;
  }

  // Agrupar tareas de una misma serie en 1 fila (inicio del 1er ciclo y fin del último ciclo)
  const tableEntries = useMemo<TableEntry[]>(() => {
    if (!groupSeries) {
      return tasks.map((t) => ({
        key: t.id,
        displayTask: t,
        actionTask: t,
        isGroupedSeries: false,
        cycles: [t],
        doneCount: t.status === 'done' ? 1 : 0,
      }));
    }

    const seriesBuckets = new Map<string, TaskItem[]>();
    const singles: TaskItem[] = [];

    tasks.forEach((t) => {
      if (t.recurrenceSeriesId) {
        const list = seriesBuckets.get(t.recurrenceSeriesId) || [];
        list.push(t);
        seriesBuckets.set(t.recurrenceSeriesId, list);
      } else {
        singles.push(t);
      }
    });

    const entries: TableEntry[] = singles.map((t) => ({
      key: t.id,
      displayTask: t,
      actionTask: t,
      isGroupedSeries: false,
      cycles: [t],
      doneCount: t.status === 'done' ? 1 : 0,
    }));

    seriesBuckets.forEach((bucket, seriesId) => {
      const sortedCycles = [...bucket].sort((a, b) => {
        const startDiff = new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
        if (startDiff !== 0) return startDiff;
        return (a.recurrenceIndex || 0) - (b.recurrenceIndex || 0);
      });

      if (sortedCycles.length <= 1) {
        const only = sortedCycles[0];
        if (only) {
          entries.push({
            key: only.id,
            displayTask: only,
            actionTask: only,
            isGroupedSeries: false,
            cycles: [only],
            doneCount: only.status === 'done' ? 1 : 0,
          });
        }
        return;
      }

      const firstCycle = sortedCycles[0];
      const latestEndCycle = sortedCycles.reduce((latest, cur) => {
        return new Date(cur.endDate).getTime() > new Date(latest.endDate).getTime() ? cur : latest;
      }, sortedCycles[0]);

      const pendingCycles = sortedCycles.filter((c) => c.status !== 'done');
      const doneCount = sortedCycles.length - pendingCycles.length;
      const allDone = pendingCycles.length === 0;
      const representative = pendingCycles[0] || sortedCycles[sortedCycles.length - 1];

      const derivedStatus: TaskStatus = allDone ? 'done' : 'todo';

      const displayTask: TaskItem = {
        ...representative,
        startDate: firstCycle.startDate,
        endDate: latestEndCycle.endDate,
        status: derivedStatus,
        completedAt: allDone ? representative.completedAt : null,
      };

      entries.push({
        key: `series-${seriesId}`,
        displayTask,
        actionTask: representative,
        isGroupedSeries: true,
        seriesId,
        cycles: sortedCycles,
        doneCount,
      });
    });

    return entries;
  }, [tasks, groupSeries]);

  const entryByDisplayId = useMemo(() => {
    const map = new Map<string, TableEntry>();
    tableEntries.forEach((e) => {
      map.set(e.displayTask.id, e);
    });
    return map;
  }, [tableEntries]);

  const baseTasks = useMemo(() => tableEntries.map((e) => e.displayTask), [tableEntries]);

  const filteredTasks = useMemo(() => {
    const nowMs = Date.now();

    return baseTasks.filter((task) => {
      const isDone = task.status === 'done';
      const endMs = new Date(task.endDate).getTime();
      const timeCalc = calculateTimeLevel(task.startDate, task.endDate, nowMs, isDone, task.completionOutcome);

      // 1. Delivery range filter
      if (deliveryFilter === 'overdue') {
        if (isDone || endMs >= nowMs) return false;
      } else if (deliveryFilter === 'this_week') {
        if (endMs < startOfThisWeek || endMs > endOfThisWeek) return false;
      } else if (deliveryFilter === 'next_week') {
        if (endMs < startOfNextWeek || endMs > endOfNextWeek) return false;
      } else if (deliveryFilter === 'this_month') {
        if (endMs < startOfThisMonth || endMs > endOfThisMonth) return false;
      }

      // 2. Resolution filter (all, pending, done)
      if (completionFilter === 'pending' && isDone) {
        return false;
      }
      if (completionFilter === 'done' && !isDone) {
        return false;
      }

      // 3. Semáforo filter
      if (semaforoFilter !== 'all') {
        if (semaforoFilter === 'black' && !timeCalc.isOverdue) return false;
        if (semaforoFilter !== 'black' && timeCalc.level !== semaforoFilter) return false;
      }

      return true;
    });
  }, [
    baseTasks,
    deliveryFilter,
    completionFilter,
    semaforoFilter,
    startOfThisWeek,
    endOfThisWeek,
    startOfNextWeek,
    endOfNextWeek,
    startOfThisMonth,
    endOfThisMonth,
  ]);

  const sortedTasks = useMemo(() => {
    return sortTasksByPriorityAndUrgency(filteredTasks, allPriorities);
  }, [filteredTasks, allPriorities]);

  useEffect(() => {
    setVisibleRowLimit(100);
  }, [deliveryFilter, completionFilter, semaforoFilter, groupSeries]);

  const renderedTasks = useMemo(
    () => (sortedTasks.length > visibleRowLimit ? sortedTasks.slice(0, visibleRowLimit) : sortedTasks),
    [sortedTasks, visibleRowLimit]
  );

  const boardById = useMemo(() => {
    const map = new Map<string, Board>();
    allBoards?.forEach((b) => map.set(b.id, b));
    return map;
  }, [allBoards]);

  const tagByName = useMemo(() => {
    const map = new Map<string, CustomTag>();
    allTags.forEach((t) => map.set(t.name, t));
    return map;
  }, [allTags]);

  const visibleSelectableIds = useMemo(() => {
    const ids: string[] = [];
    sortedTasks.forEach((t) => {
      const entry = entryByDisplayId.get(t.id);
      const cycles = entry?.cycles || [t];
      cycles.forEach((c) => ids.push(c.id));
    });
    return Array.from(new Set(ids));
  }, [sortedTasks, entryByDisplayId]);

  const allVisibleSelected =
    visibleSelectableIds.length > 0 &&
    visibleSelectableIds.every((id) => selectedTaskIds?.has(id));
  const someVisibleSelected =
    !allVisibleSelected && visibleSelectableIds.some((id) => selectedTaskIds?.has(id));

  // Single-pass count tallies for filter badges
  const {
    overdueCount,
    thisWeekCount,
    nextWeekCount,
    thisMonthCount,
    pendingCount,
    completedCount,
  } = useMemo(() => {
    const now = Date.now();
    let overdue = 0;
    let thisWeek = 0;
    let nextWeek = 0;
    let thisMonth = 0;
    let pending = 0;
    let completed = 0;

    for (const t of baseTasks) {
      if (t.status === 'done') {
        completed++;
      } else {
        pending++;
      }
      const end = new Date(t.endDate).getTime();
      if (t.status !== 'done' && end < now) overdue++;
      if (end >= startOfThisWeek && end <= endOfThisWeek) thisWeek++;
      if (end >= startOfNextWeek && end <= endOfNextWeek) nextWeek++;
      if (end >= startOfThisMonth && end <= endOfThisMonth) thisMonth++;
    }

    return {
      overdueCount: overdue,
      thisWeekCount: thisWeek,
      nextWeekCount: nextWeek,
      thisMonthCount: thisMonth,
      pendingCount: pending,
      completedCount: completed,
    };
  }, [baseTasks, startOfThisWeek, endOfThisWeek, startOfNextWeek, endOfNextWeek, startOfThisMonth, endOfThisMonth]);

  const [activePickerModal, setActivePickerModal] = useState<'delivery' | 'completion' | 'semaforo' | null>(null);

  const hasActiveFilters = deliveryFilter !== 'all' || completionFilter !== 'all' || semaforoFilter !== 'all';

  const deliveryOptions: PickerOption[] = [
    { id: 'all', label: `Todas las Entregas (${baseTasks.length})`, description: 'Mostrar todas las tareas sin restricciones' },
    { id: 'overdue', label: `🚨 Vencidas (${overdueCount})`, description: 'Tareas cuya fecha fin ya transcurrió' },
    { id: 'this_week', label: `📌 Esta Semana (${thisWeekCount})`, description: 'Entregas programadas para esta semana' },
    { id: 'next_week', label: `🗓️ Próxima Semana (${nextWeekCount})`, description: 'Entregas programadas para la siguiente semana' },
    { id: 'this_month', label: `📆 Este Mes (${thisMonthCount})`, description: 'Entregas programadas para este mes' },
  ];

  const completionOptions: PickerOption[] = [
    { id: 'all', label: `Todas las Tareas (${baseTasks.length})`, description: 'Mostrar tareas activas y completadas' },
    { id: 'pending', label: `Tareas Activas (${pendingCount})`, description: 'Tareas pendientes por ejecutar' },
    { id: 'done', label: `Completadas (${completedCount})`, description: 'Tareas finalizadas' },
  ];

  const semaforoOptions: PickerOption[] = [
    { id: 'all', label: 'Todos los Semáforos', description: 'Verde, Azul, Amarillo, Naranja, Rojo y Negro' },
    { id: 'green', label: '🟢 Verde (>50%)', description: 'Tiempo holgado restante' },
    { id: 'blue', label: '🔵 Azul (25-50%)', description: 'Avance normal' },
    { id: 'yellow', label: '🟡 Amarillo (10-25%)', description: 'Atención recomendada' },
    { id: 'orange', label: '🟠 Naranja (<10%)', description: 'Próxima a vencer' },
    { id: 'red', label: '🔴 Rojo (Crítico)', description: 'Urgencia máxima' },
    { id: 'black', label: '⚫ Negro (Vencidas)', description: 'Fecha de entrega superada' },
  ];

  const buildWhatsAppShareText = () => {
    const lines: string[] = [];

    lines.push(`📊 *Cantidad de tareas:* ${sortedTasks.length}`);

    const tasksByOwner = new Map<string, TaskItem[]>();
    for (const task of sortedTasks) {
      const owner = task.assignee?.trim() || 'Sin asignar';
      const bucket = tasksByOwner.get(owner) || [];
      bucket.push(task);
      tasksByOwner.set(owner, bucket);
    }

    const sortedOwners = Array.from(tasksByOwner.entries()).sort((a, b) => {
      if (a[0] === 'Sin asignar') return 1;
      if (b[0] === 'Sin asignar') return -1;
      return b[1].length - a[1].length || a[0].localeCompare(b[0], 'es', { sensitivity: 'base' });
    });

    if (sortedOwners.length > 1) {
      lines.push('');
      lines.push('*👥 Resumen por dueño:*');
      sortedOwners.forEach(([owner, ownerTasks]) => {
        lines.push(`• ${owner}: *${ownerTasks.length}*`);
      });
    }

    sortedOwners.forEach(([owner, ownerTasks]) => {
      lines.push('');
      lines.push(`*👤 ${owner} (${ownerTasks.length})*`);

      ownerTasks.forEach((task, ownerIdx) => {
        const isDone = task.status === 'done';
        const isMissed = isDone && task.completionOutcome === 'missed';
        const timeCalc = calculateTimeLevel(task.startDate, task.endDate, Date.now(), isDone, task.completionOutcome);
        const priorityObj = allPriorities?.find(
          (p) => p.id === task.priority || p.name.toLowerCase() === task.priority.toLowerCase()
        );
        const priorityLabel = priorityObj?.name || task.priority;

        const statusEmoji = isMissed
          ? '❌'
          : isDone
          ? '✅'
          : timeCalc.isOverdue
          ? '🚨'
          : timeCalc.level === 'red'
          ? '🔴'
          : timeCalc.level === 'orange'
          ? '🟠'
          : timeCalc.level === 'yellow'
          ? '🟡'
          : timeCalc.level === 'blue'
          ? '🔵'
          : '🟢';

        const startStr = formatShortDateWithDayInitial(task.startDate, { includeTime: true });
        const endStr = formatShortDateWithDayInitial(task.endDate, { includeTime: true });

        lines.push('');
        lines.push(`*${ownerIdx + 1}. ${task.title}*`);
        lines.push(`   ${statusEmoji} ${timeCalc.remainingText} · Prioridad: ${priorityLabel} (${task.type})`);
        lines.push(`   📅 Inicio: ${startStr} · Fin: ${endStr}`);
        if (task.dependsOnPerson?.trim()) {
          lines.push(`   🔗 Depende de: ${task.dependsOnPerson.trim()}`);
        }
      });
    });

    return lines.join('\n');
  };

  const handleOpenWhatsAppShare = () => {
    setWhatsappDraftText(buildWhatsAppShareText());
    setWhatsappCopied(false);
    setIsWhatsAppModalOpen(true);
  };

  const handleCopyWhatsAppText = async () => {
    try {
      await navigator.clipboard.writeText(whatsappDraftText);
      setWhatsappCopied(true);
      setTimeout(() => setWhatsappCopied(false), 2500);
    } catch {
      // Fallback: ignore if clipboard API unavailable
    }
  };

  return (
    <div className="space-y-3">
      {/* Top Filter Bar with Touch/Mobile Modal Triggers */}
      <div className="bg-white p-1.5 sm:p-2 rounded-2xl border border-slate-200 shadow-2xs flex items-center gap-1 sm:gap-2 w-full">
        {/* 1. Entrega Modal Trigger */}
        <button
          type="button"
          onClick={() => setActivePickerModal('delivery')}
          className="flex-1 min-w-0 flex items-center justify-between gap-1 px-2 sm:px-3 py-1.5 bg-slate-50 hover:bg-slate-100/90 border border-slate-200 rounded-xl transition-all cursor-pointer text-left"
        >
          <div className="flex items-center gap-1.5 truncate">
            <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span className="text-[11px] sm:text-xs font-bold text-slate-800 truncate">
              {deliveryFilter === 'all'
                ? `Entrega (${baseTasks.length})`
                : deliveryFilter === 'overdue'
                ? `🚨 Vencidas (${overdueCount})`
                : deliveryFilter === 'this_week'
                ? `📌 Esta Sem. (${thisWeekCount})`
                : deliveryFilter === 'next_week'
                ? `🗓️ Próx. Sem. (${nextWeekCount})`
                : `📆 Este Mes (${thisMonthCount})`}
            </span>
          </div>
          <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
        </button>

        {/* 2. Filtro de Tareas Activas / Completadas */}
        <button
          type="button"
          onClick={() => setActivePickerModal('completion')}
          className="flex-1 min-w-0 flex items-center justify-between gap-1 px-2 sm:px-3 py-1.5 bg-slate-50 hover:bg-slate-100/90 border border-slate-200 rounded-xl transition-all cursor-pointer text-left"
        >
          <div className="flex items-center gap-1.5 truncate">
            <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span className="text-[11px] sm:text-xs font-bold text-slate-800 truncate">
              {completionFilter === 'all'
                ? `Todas (${baseTasks.length})`
                : completionFilter === 'pending'
                ? `Activas (${pendingCount})`
                : `Completadas (${completedCount})`}
            </span>
          </div>
          <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
        </button>

        {/* 3. Semáforo Modal Trigger */}
        <button
          type="button"
          onClick={() => setActivePickerModal('semaforo')}
          className="flex-1 min-w-0 flex items-center justify-between gap-1 px-2 sm:px-3 py-1.5 bg-slate-50 hover:bg-slate-100/90 border border-slate-200 rounded-xl transition-all cursor-pointer text-left"
        >
          <div className="flex items-center gap-1.5 truncate">
            <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span className="text-[11px] sm:text-xs font-bold text-slate-800 truncate">
              {semaforoFilter === 'all'
                ? 'Semáforo: Todos'
                : semaforoFilter === 'green'
                ? '🟢 Verde'
                : semaforoFilter === 'blue'
                ? '🔵 Azul'
                : semaforoFilter === 'yellow'
                ? '🟡 Amarillo'
                : semaforoFilter === 'orange'
                ? '🟠 Naranja'
                : semaforoFilter === 'red'
                ? '🔴 Rojo'
                : '⚫ Negro'}
            </span>
          </div>
          <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
        </button>

        {/* Toggle Agrupar Series */}
        <button
          type="button"
          onClick={() => setGroupSeries((prev) => !prev)}
          className={`shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
            groupSeries
              ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
          }`}
          title={groupSeries ? 'Mostrando 1 fila por serie (inicio 1er ciclo y fin último ciclo)' : 'Mostrando todos los ciclos individuales'}
        >
          <Layers className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">{groupSeries ? 'Series agrupadas' : 'Todos los ciclos'}</span>
        </button>

        {/* Visible count summary + Share filtered list for WhatsApp */}
        <div className="shrink-0 flex items-center gap-1.5">
          <span
            className="hidden md:inline-flex items-center px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold tabular-nums"
            title="Cantidad de tareas mostradas en la tabla actual"
          >
            {sortedTasks.length} {sortedTasks.length === 1 ? 'tarea' : 'tareas'}
          </span>
          <button
            type="button"
            disabled={sortedTasks.length === 0}
            onClick={handleOpenWhatsAppShare}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-45 disabled:cursor-not-allowed text-emerald-800 text-[11px] sm:text-xs font-bold transition-all cursor-pointer"
            title="Compartir lista filtrada organizada para WhatsApp"
          >
            <Share2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
            <span className="hidden sm:inline">WhatsApp</span>
          </button>
        </div>

        {/* Clear Filters Button (compact inline) */}
        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => {
              setDeliveryFilter('all');
              setCompletionFilter('all');
              setSemaforoFilter('all');
            }}
            className="shrink-0 p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer transition-colors"
            title="Restablecer filtros"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Main Table Container */}
      <div className={`rounded-2xl border overflow-hidden shadow-xs ${
        bgTone === 'cream'
          ? 'bg-[#faf8f2] border-[#ded8c8]'
          : bgTone === 'gray'
          ? 'bg-[#f4f6f9] border-[#d2d8e0]'
          : 'bg-white border-slate-200'
      }`}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className={`border-b uppercase font-bold text-[11px] tracking-wider ${
              bgTone === 'cream'
                ? 'bg-[#ede8db] border-[#ded8c8] text-amber-950/70'
                : bgTone === 'gray'
                ? 'bg-[#e7ecf2] border-[#d2d8e0] text-slate-600'
                : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}>
              <tr>
                <th className="py-3 px-4 w-10">
                  {selectionMode && visibleSelectableIds.length > 0 && onToggleSelectMany && (
                    <button
                      type="button"
                      onClick={() => onToggleSelectMany(visibleSelectableIds, !allVisibleSelected)}
                      className={`w-4 h-4 rounded border flex items-center justify-center transition-colors cursor-pointer ${
                        allVisibleSelected || someVisibleSelected
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-white border-slate-300 text-transparent hover:border-blue-400'
                      }`}
                      title={allVisibleSelected ? 'Deseleccionar todas' : 'Seleccionar todas las visibles'}
                    >
                      {allVisibleSelected ? (
                        <Check className="w-3 h-3 stroke-[3]" />
                      ) : someVisibleSelected ? (
                        <Minus className="w-3 h-3 stroke-[3]" />
                      ) : null}
                    </button>
                  )}
                </th>
                <th className="py-3 px-2.5 w-10 text-center tabular-nums" title="Numeración dinámica de las tareas filtradas">
                  #
                </th>
                <th className="py-3 px-4 whitespace-nowrap">Semáforo de Tiempo</th>
                <th className="py-3 px-4 min-w-[300px] sm:min-w-[360px]">Nombre Completo de la Tarea</th>
                {isMasterView && <th className="py-3 px-4 whitespace-nowrap">Tablero</th>}
                <th className="py-3 px-4 whitespace-nowrap">Fecha Inicio</th>
                <th className="py-3 px-4 whitespace-nowrap">Fecha Fin (Límite)</th>
                <th className="py-3 px-4 whitespace-nowrap">Prioridad</th>
                <th className="py-3 px-4 whitespace-nowrap">Tipo</th>
                <th className="py-3 px-4 whitespace-nowrap">Periodicidad</th>
                <th className="py-3 px-4">Etiquetas</th>
              </tr>
            </thead>
            <tbody className={`divide-y ${
              bgTone === 'cream'
                ? 'divide-[#ede8db]'
                : bgTone === 'gray'
                ? 'divide-[#e2e7ed]'
                : 'divide-slate-100'
            }`}>
              {sortedTasks.length === 0 ? (
                <tr>
                  <td colSpan={isMasterView ? 11 : 10} className="py-12 text-center text-slate-400">
                    <Layers className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="font-semibold text-slate-600">No se encontraron tareas con los filtros seleccionados.</p>
                    <p className="text-[11px] text-slate-400 mt-1">Prueba cambiando el rango de entrega o el estado.</p>
                  </td>
                </tr>
              ) : (
                renderedTasks.map((task, idx) => {
                  const entry = entryByDisplayId.get(task.id);
                  const actionTask = entry?.actionTask || task;
                  const isGroupedSeries = Boolean(entry?.isGroupedSeries);
                  const cycles = entry?.cycles || [task];
                  const doneCount = entry?.doneCount || (task.status === 'done' ? 1 : 0);
                  const isSeriesExpanded = Boolean(isGroupedSeries && entry?.seriesId && expandedSeriesIds[entry.seriesId]);

                  const isDone = task.status === 'done';
                  const isMissed = isDone && task.completionOutcome === 'missed';
                  const timeCalc = calculateTimeLevel(task.startDate, task.endDate, Date.now(), isDone, task.completionOutcome);
                  const taskBoard = boardById.get(task.boardId);
                  const entryIds = cycles.map((c) => c.id);
                  const allEntrySelected = entryIds.length > 0 && entryIds.every((id) => selectedTaskIds?.has(id));
                  const someEntrySelected = !allEntrySelected && entryIds.some((id) => selectedTaskIds?.has(id));

                  return (
                    <React.Fragment key={entry?.key || `${task.id}-${idx}`}>
                      <tr
                        onClick={() => {
                          if (selectionMode && onToggleSelectMany) {
                            onToggleSelectMany(entryIds, !allEntrySelected);
                            return;
                          }
                          onSelectTask(actionTask);
                        }}
                        className={`cursor-pointer transition-colors ${
                          selectionMode && (allEntrySelected || someEntrySelected)
                            ? 'bg-blue-50/75 hover:bg-blue-100/70'
                            : isMissed
                            ? 'bg-rose-50/40 hover:bg-rose-50/70'
                            : bgTone === 'cream'
                            ? 'hover:bg-[#f3efe4]'
                            : bgTone === 'gray'
                            ? 'hover:bg-[#ebeef3]'
                            : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                          {selectionMode && onToggleSelectMany ? (
                            <button
                              type="button"
                              onClick={() => onToggleSelectMany(entryIds, !allEntrySelected)}
                              className={`w-4 h-4 rounded border flex items-center justify-center transition-colors cursor-pointer ${
                                allEntrySelected || someEntrySelected
                                  ? 'bg-blue-600 border-blue-600 text-white'
                                  : 'bg-white border-slate-300 text-transparent hover:border-blue-400'
                              }`}
                              title={
                                isGroupedSeries
                                  ? allEntrySelected
                                    ? 'Deseleccionar toda la serie'
                                    : `Seleccionar ${cycles.length} ciclos de la serie`
                                  : allEntrySelected
                                  ? 'Deseleccionar'
                                  : 'Seleccionar'
                              }
                            >
                              {allEntrySelected ? (
                                <Check className="w-3 h-3 stroke-[3]" />
                              ) : someEntrySelected ? (
                                <Minus className="w-3 h-3 stroke-[3]" />
                              ) : null}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onStatusChange(actionTask.id, actionTask.status === 'done' ? 'todo' : 'done')}
                              className={`p-1 rounded-md cursor-pointer ${
                                isMissed
                                  ? 'text-rose-600 hover:text-rose-700'
                                  : isDone
                                  ? 'text-emerald-600'
                                  : 'text-slate-300 hover:text-emerald-500'
                              }`}
                              title={
                                isGroupedSeries
                                  ? isDone
                                    ? 'Serie completada. Clic para reabrir último ciclo.'
                                    : `Completar ciclo ${actionTask.recurrenceIndex || 1} de ${cycles.length}`
                                  : isDone
                                  ? isMissed
                                    ? 'No Cumplida (Vencida). Clic para reabrir.'
                                    : 'Completada. Clic para reabrir.'
                                  : 'Marcar como completada'
                              }
                            >
                              {isMissed ? <XCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                            </button>
                          )}
                        </td>

                        {/* Dynamic Row Number */}
                        <td className="py-3 px-2.5 text-center font-bold text-slate-400 tabular-nums select-none">
                          {idx + 1}
                        </td>

                        {/* 1. Semáforo de Tiempo FIRST */}
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold border text-[11px] tabular-nums ${timeCalc.badgeBg}`}
                              title={`Semáforo: ${timeCalc.remainingText} | Fecha límite: ${new Date(task.endDate).toLocaleString('es-ES')}`}
                            >
                              <span
                                className={`w-2 h-2 rounded-full ${
                                  timeCalc.isOverdue && !isDone
                                    ? 'bg-amber-400 animate-ping'
                                    : timeCalc.level === 'red'
                                    ? 'bg-rose-500'
                                    : 'bg-current'
                                }`}
                              />
                              <span>{timeCalc.remainingText}</span>
                              {task.endDate && (
                                <span className="opacity-75 font-semibold border-l border-current/30 pl-1.5">
                                  Fin: {formatShortDateWithDayInitial(task.endDate)}
                                </span>
                              )}
                            </span>
                            {task.assignee?.trim() && (
                              <span
                                className="inline-flex items-center gap-1 pl-1 text-[11px] font-semibold text-slate-600 max-w-[180px]"
                                title={`Asignado a: ${task.assignee}`}
                              >
                                <User className="w-3 h-3 text-slate-400 shrink-0" />
                                <span className="truncate">{task.assignee}</span>
                              </span>
                            )}
                            {task.dependsOnPerson?.trim() && (
                              <span
                                className="inline-flex items-center gap-1 pl-1 text-[11px] font-semibold text-amber-700 max-w-[180px]"
                                title={`Depende de: ${task.dependsOnPerson}`}
                              >
                                <Users className="w-3 h-3 text-amber-500 shrink-0" />
                                <span className="truncate">Dep: {task.dependsOnPerson}</span>
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 2. Full Task Name */}
                        <td className="py-3 px-4 min-w-[300px] sm:min-w-[360px]">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-slate-900 text-xs sm:text-sm break-words whitespace-normal leading-relaxed">
                              {task.title}
                            </span>
                            {task.startDate && (
                              <span
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded font-semibold text-[10px] leading-tight border shrink-0 bg-slate-100 text-slate-700 border-slate-200 tabular-nums"
                                title={
                                  isGroupedSeries
                                    ? `Inicio ciclo 1: ${new Date(task.startDate).toLocaleString('es-ES')}`
                                    : `Fecha de inicio: ${new Date(task.startDate).toLocaleString('es-ES')}`
                                }
                              >
                                <span className="text-slate-400 font-normal">Ini:</span>
                                <span>{formatShortDateWithDayInitial(task.startDate)}</span>
                              </span>
                            )}
                            {isGroupedSeries && task.endDate && (
                              <span
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded font-semibold text-[10px] leading-tight border shrink-0 bg-indigo-50 text-indigo-700 border-indigo-200 tabular-nums"
                                title={`Fin último ciclo: ${new Date(task.endDate).toLocaleString('es-ES')}`}
                              >
                                <span className="text-indigo-400 font-normal">Fin:</span>
                                <span>{formatShortDateWithDayInitial(task.endDate)}</span>
                              </span>
                            )}
                          </div>
                          {task.description && (
                            <p className="text-[11px] text-slate-500 mt-0.5 break-words whitespace-normal leading-relaxed line-clamp-2">
                              {task.description}
                            </p>
                          )}
                          <div className="flex items-center gap-2 text-[10px] text-slate-400 mt-1">
                            {task.attachments.length > 0 && (
                              <span className="flex items-center gap-0.5">
                                <Paperclip className="w-3 h-3" /> {task.attachments.length}
                              </span>
                            )}
                            {task.comments.length > 0 && (
                              <span className="flex items-center gap-0.5">
                                <MessageSquare className="w-3 h-3" /> {task.comments.length}
                              </span>
                            )}
                          </div>
                        </td>

                        {isMasterView && (
                          <td className="py-3 px-4 whitespace-nowrap">
                            {taskBoard ? (
                              <span
                                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold text-white shadow-2xs"
                                style={{ backgroundColor: taskBoard.color }}
                              >
                                <span className="w-1.5 h-1.5 rounded-full bg-white" />
                                {taskBoard.name}
                              </span>
                            ) : (
                              <span className="text-slate-400 text-[10px]">General</span>
                            )}
                          </td>
                        )}

                        {/* Fecha Inicio */}
                        <td className="py-3 px-4 whitespace-nowrap text-slate-700 font-medium tabular-nums">
                          {formatShortDateWithDayInitial(task.startDate, { includeTime: true })}
                        </td>

                        {/* Fecha Fin (Límite) */}
                        <td className="py-3 px-4 whitespace-nowrap text-slate-700 font-semibold tabular-nums">
                          {formatShortDateWithDayInitial(task.endDate, { includeTime: true })}
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className="inline-flex items-center justify-center p-1 rounded-md bg-slate-100/80 border border-slate-200/80"
                            title={`Prioridad: ${task.priority}`}
                            aria-label={`Prioridad: ${task.priority}`}
                          >
                            <PriorityIcon priorityId={task.priority} priorities={allPriorities} className="w-3.5 h-3.5 shrink-0" />
                          </span>
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap capitalize text-slate-600">{task.type}</td>

                        <td className="py-3 px-4 whitespace-nowrap text-slate-500">
                          {task.recurrence?.enabled || task.recurrenceSeriesId ? (
                            <div className="flex flex-col gap-0.5">
                              <span className="flex items-center gap-1 text-indigo-600 font-medium">
                                <Repeat className="w-3 h-3 shrink-0" />
                                {formatRecurrenceLabel(task.recurrence)}
                              </span>
                              {isGroupedSeries ? (
                                <div className="flex items-center gap-2 mt-0.5">
                                  <span className="text-[10px] text-indigo-600 font-bold tabular-nums">
                                    {doneCount}/{cycles.length} completados
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (!entry?.seriesId) return;
                                      setExpandedSeriesIds((prev) => ({
                                        ...prev,
                                        [entry.seriesId!]: !prev[entry.seriesId!],
                                      }));
                                    }}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-bold cursor-pointer transition-colors"
                                  >
                                    {isSeriesExpanded ? (
                                      <>
                                        <ChevronDown className="w-3 h-3" />
                                        Ocultar
                                      </>
                                    ) : (
                                      <>
                                        <ChevronRight className="w-3 h-3" />
                                        Ver {cycles.length} ciclos
                                      </>
                                    )}
                                  </button>
                                </div>
                              ) : (
                                task.recurrenceIndex && (
                                  <span className="text-[10px] text-indigo-500 font-bold tabular-nums">
                                    Ciclo {task.recurrenceIndex} {task.recurrenceTotal ? `de ${task.recurrenceTotal}` : ''}
                                  </span>
                                )
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-300">-</span>
                          )}
                        </td>

                        <td className="py-3 px-4">
                          <div className="flex flex-wrap gap-1">
                            {task.tags.map((tagName) => {
                              const tagObj = tagByName.get(tagName);
                              const color = tagObj?.color || '#64748b';
                              return (
                                <span
                                  key={tagName}
                                  className="px-2 py-0.2 rounded-md font-semibold text-[10px]"
                                  style={{
                                    backgroundColor: `${color}15`,
                                    color: color,
                                    border: `1px solid ${color}30`,
                                  }}
                                >
                                  #{tagName}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                      </tr>

                      {/* Filas expandidas de cada ciclo de la serie */}
                      {isSeriesExpanded &&
                        cycles.map((cycle, cycleIdx) => {
                          const cycleDone = cycle.status === 'done';
                          const cycleMissed = cycleDone && cycle.completionOutcome === 'missed';
                          const cycleTime = calculateTimeLevel(
                            cycle.startDate,
                            cycle.endDate,
                            Date.now(),
                            cycleDone,
                            cycle.completionOutcome
                          );
                          const cycleSelected = Boolean(selectedTaskIds?.has(cycle.id));
                          return (
                            <tr
                              key={cycle.id}
                              onClick={() => {
                                if (selectionMode && onToggleSelectTask) {
                                  onToggleSelectTask(cycle.id);
                                  return;
                                }
                                onSelectTask(cycle);
                              }}
                              className={`cursor-pointer transition-colors text-[11px] ${
                                selectionMode && cycleSelected
                                  ? 'bg-blue-50/90 hover:bg-blue-100/80'
                                  : 'bg-indigo-50/35 hover:bg-indigo-50/70'
                              }`}
                            >
                              <td className="py-2 px-4 pl-6" onClick={(e) => e.stopPropagation()}>
                                {selectionMode && onToggleSelectTask ? (
                                  <button
                                    type="button"
                                    onClick={() => onToggleSelectTask(cycle.id)}
                                    className={`w-3.5 h-3.5 rounded border flex items-center justify-center transition-colors cursor-pointer ${
                                      cycleSelected
                                        ? 'bg-blue-600 border-blue-600 text-white'
                                        : 'bg-white border-slate-300 text-transparent hover:border-blue-400'
                                    }`}
                                  >
                                    {cycleSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => onStatusChange(cycle.id, cycleDone ? 'todo' : 'done')}
                                    className={`p-0.5 rounded cursor-pointer ${
                                      cycleMissed
                                        ? 'text-rose-600'
                                        : cycleDone
                                        ? 'text-emerald-600'
                                        : 'text-slate-300 hover:text-emerald-500'
                                    }`}
                                  >
                                    {cycleMissed ? <XCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                                  </button>
                                )}
                              </td>
                              <td className="py-2 px-2.5 text-center text-[10px] font-semibold text-indigo-400 tabular-nums">
                                {idx + 1}.{cycleIdx + 1}
                              </td>
                              <td className="py-2 px-4 whitespace-nowrap">
                                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border text-[10px] tabular-nums ${cycleTime.badgeBg}`}>
                                  {cycleTime.remainingText}
                                </span>
                              </td>
                              <td className="py-2 px-4 pl-6">
                                <span className="font-semibold text-slate-700">
                                  Ciclo {cycle.recurrenceIndex || 1}/{cycle.recurrenceTotal || cycles.length}
                                </span>
                                <span className="ml-2 text-slate-400 tabular-nums">
                                  {formatShortDateWithDayInitial(cycle.startDate)} →{' '}
                                  {formatShortDateWithDayInitial(cycle.endDate)}
                                </span>
                              </td>
                              {isMasterView && <td className="py-2 px-4 text-slate-400">—</td>}
                              {/* Fecha Inicio */}
                              <td className="py-2 px-4 whitespace-nowrap text-slate-500 tabular-nums">
                                {formatShortDateWithDayInitial(cycle.startDate, { includeTime: true })}
                              </td>
                              {/* Fecha Fin (Límite) */}
                              <td className="py-2 px-4 whitespace-nowrap text-slate-500 tabular-nums font-medium">
                                {formatShortDateWithDayInitial(cycle.endDate, { includeTime: true })}
                              </td>
                              <td className="py-2 px-4">
                                <span
                                  className="inline-flex items-center justify-center p-1 rounded-md bg-white/80 border border-slate-200/70"
                                  title={`Prioridad: ${cycle.priority}`}
                                  aria-label={`Prioridad: ${cycle.priority}`}
                                >
                                  <PriorityIcon priorityId={cycle.priority} priorities={allPriorities} className="w-3 h-3 shrink-0" />
                                </span>
                              </td>
                              <td className="py-2 px-4 text-slate-400 capitalize">{cycle.type}</td>
                              <td className="py-2 px-4 text-indigo-500 font-semibold tabular-nums">
                                Ciclo {cycle.recurrenceIndex || 1} de {cycle.recurrenceTotal || cycles.length}
                              </td>
                              <td className="py-2 px-4" />
                            </tr>
                          );
                        })}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {sortedTasks.length > renderedTasks.length && (
          <div className="p-3 bg-slate-50/90 border-t border-slate-200 flex items-center justify-between gap-3 text-xs">
            <span className="text-slate-500 font-medium tabular-nums">
              Mostrando {renderedTasks.length} de {sortedTasks.length} tareas
            </span>
            <button
              type="button"
              onClick={() => setVisibleRowLimit((prev) => prev + 100)}
              className="px-3.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl font-bold text-slate-700 cursor-pointer transition-colors"
            >
              Mostrar {Math.min(100, sortedTasks.length - renderedTasks.length)} más
            </button>
          </div>
        )}
      </div>

      {/* Option Picker Modals for Filter Selections */}
      <OptionPickerModal
        isOpen={activePickerModal === 'delivery'}
        title="Filtrar por Entrega"
        subtitle="Muestra tareas según la cercanía o estado de entrega"
        icon={Calendar}
        options={deliveryOptions}
        selectedValue={deliveryFilter}
        onSelect={(id: any) => setDeliveryFilter(id as DeliveryFilterType)}
        onClose={() => setActivePickerModal(null)}
      />

      <OptionPickerModal
        isOpen={activePickerModal === 'completion'}
        title="Filtrar por Tareas"
        subtitle="Muestra tareas según estén activas o completadas"
        icon={CheckCircle2}
        options={completionOptions}
        selectedValue={completionFilter}
        onSelect={(id: any) => setCompletionFilter(id as any)}
        onClose={() => setActivePickerModal(null)}
      />

      <OptionPickerModal
        isOpen={activePickerModal === 'semaforo'}
        title="Filtrar por Semáforo de Tiempo"
        subtitle="Muestra tareas según el porcentaje de tiempo transcurrido o urgencia"
        icon={Clock}
        options={semaforoOptions}
        selectedValue={semaforoFilter}
        onSelect={(id: any) => setSemaforoFilter(String(id))}
        onClose={() => setActivePickerModal(null)}
      />

      {/* WhatsApp Share Preview Modal */}
      {isWhatsAppModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setIsWhatsAppModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[88vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600 shrink-0">
                  <Share2 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 truncate">
                    Compartir Lista en WhatsApp
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {sortedTasks.length} {sortedTasks.length === 1 ? 'tarea filtrada' : 'tareas filtradas'} · Puedes editar el texto antes de enviar
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsWhatsAppModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                title="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 flex-1 overflow-y-auto">
              <textarea
                value={whatsappDraftText}
                onChange={(e) => {
                  setWhatsappDraftText(e.target.value);
                  if (whatsappCopied) setWhatsappCopied(false);
                }}
                rows={13}
                className="w-full p-3 text-xs leading-relaxed font-mono bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500 text-slate-800 resize-y"
              />
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsWhatsAppModalOpen(false)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl transition-colors cursor-pointer"
              >
                Cerrar
              </button>
              <button
                type="button"
                onClick={handleCopyWhatsAppText}
                className={`px-3.5 py-2 text-xs font-bold rounded-xl border flex items-center gap-1.5 transition-colors cursor-pointer ${
                  whatsappCopied
                    ? 'bg-emerald-100 border-emerald-300 text-emerald-800'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {whatsappCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>¡Copiado!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copiar texto</span>
                  </>
                )}
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(whatsappDraftText)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-xs flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Abrir en WhatsApp</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
