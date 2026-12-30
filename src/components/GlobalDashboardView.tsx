import React, { useMemo, useState } from 'react';
import { Board, TaskItem, CustomTag } from '../types';
import { calculateTimeLevel } from '../utils/timeColor';
import { toLocalDateKey, safeParseDate } from '../utils/dateTime';
import {
  detectCollisions,
  isEventType,
  TaskCollision,
} from '../utils/collisionUtils';
import { OptionPickerModal } from './OptionPickerModal';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Layers,
  Calendar,
  ArrowRight,
  ShieldAlert,
  Sparkles,
  Zap,
  Filter,
  Check,
  ChevronRight,
  ChevronDown,
  ExternalLink,
  Undo2,
  CalendarClock,
  Sparkle,
} from 'lucide-react';

interface GlobalDashboardViewProps {
  allTasks: TaskItem[];
  allBoards: Board[];
  allTags: CustomTag[];
  acceptedCollisions?: string[];
  onSelectTask: (task: TaskItem) => void;
  onResolveCollision?: (taskIdToMove: string, newStartIso: string, newEndIso: string) => void;
  onToggleAcceptCollision?: (pairKey: string) => void;
}

export const GlobalDashboardView: React.FC<GlobalDashboardViewProps> = ({
  allTasks,
  allBoards,
  allTags,
  acceptedCollisions = [],
  onSelectTask,
  onResolveCollision,
  onToggleAcceptCollision,
}) => {
  const [filterMode, setFilterMode] = useState<'pending' | 'accepted' | 'all' | 'inter_only'>('pending');
  const [deliveryTab, setDeliveryTab] = useState<'this_week' | 'next_week' | 'this_month' | 'overdue'>('this_week');
  const [boardFilter, setBoardFilter] = useState<string>('all');
  const [isBoardPickerOpen, setIsBoardPickerOpen] = useState(false);
  const [resolvedMessage, setResolvedMessage] = useState<string | null>(null);

  const boardById = useMemo(() => {
    const map = new Map<string, Board>();
    allBoards.forEach((b) => map.set(b.id, b));
    return map;
  }, [allBoards]);

  const getBoard = (boardId: string): Board => {
    return (
      boardById.get(boardId) || {
        id: boardId || 'default',
        name: 'General',
        color: '#64748b',
        createdAt: '',
      }
    );
  };

  const activeTasks = useMemo(
    () => allTasks.filter((t) => t.status !== 'done'),
    [allTasks]
  );

  // Compute collisions: > 3 tasks (4+) coinciding within a 2-hour window
  const allCollisions = useMemo(
    () => detectCollisions(allTasks, allBoards, acceptedCollisions),
    [allTasks, allBoards, acceptedCollisions]
  );
  const pendingCollisions = useMemo(
    () => allCollisions.filter((c) => !c.isAccepted),
    [allCollisions]
  );
  const acceptedList = useMemo(
    () => allCollisions.filter((c) => c.isAccepted),
    [allCollisions]
  );

  // Filtered collisions
  const filteredCollisions = useMemo(
    () =>
      allCollisions.filter((col) => {
        if (filterMode === 'pending' && col.isAccepted) return false;
        if (filterMode === 'accepted' && !col.isAccepted) return false;
        if (filterMode === 'inter_only' && !col.isInterBoard) return false;
        if (boardFilter !== 'all') {
          const matchAny = col.tasks.some((t) => t.boardId === boardFilter);
          if (!matchAny) return false;
        }
        return true;
      }),
    [allCollisions, filterMode, boardFilter]
  );

  // Cross-board KPIs and Weekly / Monthly Ranges (keyed on local day for midnight & DST safety)
  const localTodayKey = toLocalDateKey(new Date());
  const nowMinuteBucket = Math.floor(Date.now() / 60000);
  const nowMs = nowMinuteBucket * 60000;

  const dateRanges = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();

    const dayOfWeek = (now.getDay() + 6) % 7;
    const thisWeekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek, 0, 0, 0, 0).getTime();
    const thisWeekEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek + 6, 23, 59, 59, 999).getTime();

    const nextWeekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek + 7, 0, 0, 0, 0).getTime();
    const nextWeekEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek + 13, 23, 59, 59, 999).getTime();

    const thisMonthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime();
    const thisMonthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999).getTime();

    return {
      todayStart,
      todayEnd,
      thisWeekStart,
      thisWeekEnd,
      nextWeekStart,
      nextWeekEnd,
      thisMonthStart,
      thisMonthEnd,
    };
  }, [localTodayKey]);

  const { dueTodayTasks, tasksThisWeek, tasksNextWeek, tasksThisMonth, totalEvents } = useMemo(() => {
    const dueToday: TaskItem[] = [];
    const thisWeek: TaskItem[] = [];
    const nextWeek: TaskItem[] = [];
    const thisMonth: TaskItem[] = [];
    let events = 0;

    for (const t of activeTasks) {
      if (isEventType(t)) events++;
      const end = (safeParseDate(t.endDate) || new Date(t.endDate)).getTime();
      if (Number.isNaN(end)) continue;
      if (end >= dateRanges.todayStart && end <= dateRanges.todayEnd) dueToday.push(t);
      if (end >= dateRanges.thisWeekStart && end <= dateRanges.thisWeekEnd) thisWeek.push(t);
      if (end >= dateRanges.nextWeekStart && end <= dateRanges.nextWeekEnd) nextWeek.push(t);
      if (end >= dateRanges.thisMonthStart && end <= dateRanges.thisMonthEnd) thisMonth.push(t);
    }

    const byEndAsc = (a: TaskItem, b: TaskItem) => new Date(a.endDate).getTime() - new Date(b.endDate).getTime();
    thisWeek.sort(byEndAsc);
    nextWeek.sort(byEndAsc);
    thisMonth.sort(byEndAsc);

    return {
      dueTodayTasks: dueToday,
      tasksThisWeek: thisWeek,
      tasksNextWeek: nextWeek,
      tasksThisMonth: thisMonth,
      totalEvents: events,
    };
  }, [activeTasks, dateRanges]);

  const overdueTasks = useMemo(
    () =>
      activeTasks.filter((t) => {
        const end = (safeParseDate(t.endDate) || new Date(t.endDate)).getTime();
        return !Number.isNaN(end) && end < nowMs;
      }),
    [activeTasks, nowMs]
  );

  const formatOverlapDuration = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;

    if (days > 0) {
      return `${days}d ${remHours}h ${mins > 0 ? `${mins}m` : ''}`;
    }
    if (hours > 0) {
      return `${hours}h ${mins > 0 ? `${mins}m` : ''}`;
    }
    return `${mins} min`;
  };

  const handleAutoResolve = (col: TaskCollision) => {
    if (!onResolveCollision) return;

    // Move the last task in the cluster outside the 2-hour collision window
    const targetTask = col.taskB;
    const startMs = new Date(targetTask.startDate).getTime();
    const endMs = new Date(targetTask.endDate).getTime();
    const durationMs = Math.max(1000 * 60 * 30, endMs - startMs);

    const newStart = new Date(col.suggestedMoveAfterMs);
    const newEnd = new Date(newStart.getTime() + durationMs);

    onResolveCollision(targetTask.id, newStart.toISOString(), newEnd.toISOString());

    setResolvedMessage(
      `✓ Conflicto reprogramado: "${targetTask.title}" se movió fuera de la franja de 2 horas.`
    );
    setTimeout(() => setResolvedMessage(null), 5000);
  };

  const handleToggleAccept = (clusterKey: string) => {
    if (onToggleAcceptCollision) {
      onToggleAcceptCollision(clusterKey);
      const wasAccepted = acceptedCollisions.includes(clusterKey);
      setResolvedMessage(
        wasAccepted
          ? 'ℹ️ Aceptación revertida: La colisión vuelve a estar activa.'
          : '✓ Colisión aceptada: Se permitió este bloque de más de 3 tareas en 2 horas.'
      );
      setTimeout(() => setResolvedMessage(null), 4000);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top minimalistic container */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-amber-100 text-amber-800 rounded-xl">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-black text-slate-900">Panel de Colisiones y Cruces Horarios</h2>
            <p className="text-xs text-slate-500">Monitoreo cuando más de 3 tareas coinciden en un espacio de 2 horas</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="px-3 py-1.5 bg-slate-50 rounded-xl border border-slate-200 text-center">
            <span className="block text-[9px] uppercase font-bold text-slate-400">Pendientes</span>
            <span className={`text-sm font-black ${pendingCollisions.length > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
              {pendingCollisions.length}
            </span>
          </div>
          <div className="px-3 py-1.5 bg-slate-50 rounded-xl border border-slate-200 text-center">
            <span className="block text-[9px] uppercase font-bold text-slate-400">Aceptadas</span>
            <span className="text-sm font-black text-indigo-600">{acceptedList.length}</span>
          </div>
          <div className="px-3 py-1.5 bg-slate-50 rounded-xl border border-slate-200 text-center">
            <span className="block text-[9px] uppercase font-bold text-slate-400">Eventos</span>
            <span className="text-sm font-black text-purple-600">{totalEvents}</span>
          </div>
        </div>
      </div>

      {/* Floating alert toast */}
      {resolvedMessage && (
        <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-900 text-xs font-semibold flex items-center justify-between shadow-sm animate-in fade-in duration-200">
          <span>{resolvedMessage}</span>
          <button
            type="button"
            onClick={() => setResolvedMessage(null)}
            className="text-emerald-600 hover:text-emerald-900 font-bold ml-2 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Cross-board Activity Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase">Activas Totales</span>
            <Layers className="w-3.5 h-3.5 text-blue-600" />
          </div>
          <p className="text-lg sm:text-xl font-black text-slate-900 mt-1">{activeTasks.length}</p>
          <span className="text-[10px] text-slate-400 font-medium">En todos los tableros</span>
        </div>

        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-amber-700 uppercase">Para Hoy</span>
            <Clock className="w-3.5 h-3.5 text-amber-600" />
          </div>
          <p className="text-lg sm:text-xl font-black text-amber-900 mt-1">{dueTodayTasks.length}</p>
          <span className="text-[10px] text-amber-600/80 font-medium">Vencen antes de medianoche</span>
        </div>

        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-rose-700 uppercase">Vencidas</span>
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
          </div>
          <p className="text-lg sm:text-xl font-black text-rose-900 mt-1">{overdueTasks.length}</p>
          <span className="text-[10px] text-rose-600/80 font-medium">Semáforo negro</span>
        </div>

        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-purple-700 uppercase">Eventos Clave</span>
            <CalendarClock className="w-3.5 h-3.5 text-purple-600" />
          </div>
          <p className="text-lg sm:text-xl font-black text-purple-900 mt-1">{totalEvents}</p>
          <span className="text-[10px] text-purple-600/80 font-medium">Sincrónicos y estrictos</span>
        </div>
      </div>

      {/* Dashboard Section: Clasificación por Semanas y Mes */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <div className="p-2 bg-blue-100 text-blue-800 rounded-xl">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">Planificación por Semanas y Mes</h3>
              <p className="text-xs text-slate-500">
                Tareas clasificadas automáticamente según la cercanía de su fecha de entrega
              </p>
            </div>
          </div>

          {/* Delivery Range Tab Switcher */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {[
              { id: 'this_week', label: 'Esta Semana', count: tasksThisWeek.length },
              { id: 'next_week', label: 'Próxima Semana', count: tasksNextWeek.length },
              { id: 'this_month', label: 'Este Mes', count: tasksThisMonth.length },
              { id: 'overdue', label: 'Vencidas', count: overdueTasks.length, alert: true },
            ].map((t) => {
              const isSel = deliveryTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDeliveryTab(t.id as any)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer shrink-0 ${
                    isSel
                      ? t.alert
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'bg-blue-600 text-white shadow-xs'
                      : t.alert && t.count > 0
                      ? 'bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  <span>{t.label}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                      isSel
                        ? 'bg-white/20 text-white'
                        : t.alert && t.count > 0
                        ? 'bg-rose-200 text-rose-800'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {t.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Task Cards Grid for Active Tab */}
        {(() => {
          const currentList =
            deliveryTab === 'this_week'
              ? tasksThisWeek
              : deliveryTab === 'next_week'
              ? tasksNextWeek
              : deliveryTab === 'this_month'
              ? tasksThisMonth
              : overdueTasks;

          if (currentList.length === 0) {
            return (
              <div className="py-8 text-center text-slate-400">
                <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
                <p className="text-xs font-semibold text-slate-600">
                  {deliveryTab === 'overdue'
                    ? '¡Excelente! No tienes ninguna tarea vencida.'
                    : 'No hay tareas con entrega en este periodo.'}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Las tareas se ordenan dinámicamente según la fecha de finalización más cercana.
                </p>
              </div>
            );
          }

          return (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {currentList.map((t) => {
                const tBoard = getBoard(t.boardId);
                const timeCalc = calculateTimeLevel(t.startDate, t.endDate, nowMs, t.status === 'done');

                return (
                  <div
                    key={t.id}
                    onClick={() => onSelectTask(t)}
                    className="p-3 bg-white rounded-xl border border-slate-200 hover:border-blue-400 hover:shadow-xs transition-all cursor-pointer flex flex-col justify-between gap-2 group"
                  >
                    <div>
                      {/* Top Badges */}
                      <div className="flex items-center justify-between gap-1.5 mb-1.5">
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-bold text-white shadow-2xs truncate max-w-[130px]"
                          style={{ backgroundColor: tBoard.color }}
                        >
                          {tBoard.name}
                        </span>

                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-[10px] border ${timeCalc.badgeBg}`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              timeCalc.isOverdue && t.status !== 'done'
                                ? 'bg-amber-400 animate-ping'
                                : timeCalc.level === 'red'
                                ? 'bg-rose-500'
                                : 'bg-current'
                            }`}
                          />
                          {timeCalc.remainingText}
                        </span>
                      </div>

                      {/* Full title without truncation */}
                      <h4 className="text-xs sm:text-sm font-bold text-slate-900 group-hover:text-blue-600 transition-colors break-words leading-snug">
                        {t.title}
                      </h4>

                      {t.description && (
                        <p className="text-[11px] text-slate-500 mt-1 line-clamp-2 break-words">
                          {t.description}
                        </p>
                      )}
                    </div>

                    {/* Footer Info */}
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[10px] text-slate-500">
                      <div className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-400" />
                        <span>
                          {new Date(t.endDate).toLocaleDateString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>

                      <span className="capitalize font-semibold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                        {t.priority}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })()}
      </div>

      {/* Collision Filters and Tabs */}
      <div className="bg-white p-3 rounded-2xl border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setFilterMode('pending')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5 shrink-0 ${
              filterMode === 'pending'
                ? 'bg-amber-500 text-slate-950 shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Pendientes</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
              filterMode === 'pending' ? 'bg-slate-950 text-amber-300 font-black' : 'bg-slate-200 text-slate-700'
            }`}>
              {pendingCollisions.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilterMode('accepted')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5 shrink-0 ${
              filterMode === 'accepted'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Aceptadas</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
              filterMode === 'accepted' ? 'bg-indigo-800 text-white' : 'bg-slate-200 text-slate-700'
            }`}>
              {acceptedList.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5 shrink-0 ${
              filterMode === 'all'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
            }`}
          >
            <span>Todas</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
              filterMode === 'all' ? 'bg-blue-800 text-white' : 'bg-slate-200 text-slate-700'
            }`}>
              {allCollisions.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilterMode('inter_only')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5 shrink-0 ${
              filterMode === 'inter_only'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Entre Tableros</span>
          </button>
        </div>

        {/* Board Custom Modal Filter */}
        <div className="flex items-center gap-1.5 w-full sm:w-auto">
          <Filter className="w-3.5 h-3.5 text-slate-400" />
          <button
            type="button"
            onClick={() => setIsBoardPickerOpen(true)}
            className="w-full sm:w-auto px-3 py-1.5 text-xs bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-xl text-slate-800 font-semibold cursor-pointer flex items-center justify-between gap-2 shadow-2xs transition-colors"
          >
            <span>{boardFilter === 'all' ? 'Todos los tableros' : getBoard(boardFilter).name}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>
        </div>
      </div>

      {/* Collision Cards List */}
      <div className="space-y-3">
        {filteredCollisions.length === 0 ? (
          <div className="bg-white p-8 rounded-2xl border border-slate-200 text-center space-y-3 shadow-2xs">
            <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-800">
                {filterMode === 'pending'
                  ? '¡Sin colisiones de agenda pendientes!'
                  : filterMode === 'accepted'
                  ? 'No hay colisiones aceptadas'
                  : 'No se detectaron colisiones'}
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto mt-1 leading-relaxed">
                {filterMode === 'pending'
                  ? 'Ninguna franja de 2 horas supera las 3 tareas simultáneas o ya aceptaste las excepciones.'
                  : 'Usa esta vista para detectar franjas de 2 horas con más de 3 tareas coincidiendo.'}
              </p>
            </div>
          </div>
        ) : (
          filteredCollisions.map((col) => {
            const distinctBoardCount = new Set(col.tasks.map((t) => t.boardId)).size;
            const hasEvents = col.tasks.some((t) => isEventType(t));

            return (
              <div
                key={col.id}
                className={`p-4 rounded-2xl border transition-all shadow-2xs ${
                  col.isAccepted
                    ? 'bg-slate-50/70 border-slate-200 opacity-90'
                    : col.tasks.length >= 5 || hasEvents
                    ? 'bg-rose-50/60 border-rose-200 hover:border-rose-300'
                    : 'bg-amber-50/60 border-amber-200 hover:border-amber-300'
                }`}
              >
                {/* Header: Collision Count & 2h Window Badge */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/80">
                  <div className="flex items-center gap-2 flex-wrap">
                    {col.isAccepted ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                        <Check className="w-3 h-3" /> Colisión Aceptada ({col.tasks.length} tareas)
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-100 text-amber-900 border border-amber-300 flex items-center gap-1">
                        <ShieldAlert className="w-3 h-3 text-amber-700" /> {col.tasks.length} tareas en 2 horas
                      </span>
                    )}

                    {col.isInterBoard ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                        ⚡ Entre {distinctBoardCount} Tableros distintos
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
                        Tablero: {getBoard(col.taskA.boardId).name}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 bg-white px-2.5 py-1 rounded-xl border border-slate-200 shadow-2xs tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-amber-600" />
                    <span>Espacio 2h:</span>
                    <span className="text-rose-600 font-extrabold">
                      {col.windowStart.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} –{' '}
                      {col.windowEnd.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </div>

                {/* All Colliding Tasks in this 2-hour window */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 my-3">
                  {col.tasks.map((t, idx) => {
                    const tBoard = col.boards[idx] || getBoard(t.boardId);
                    const tIsEvent = isEventType(t);
                    return (
                      <div
                        key={t.id}
                        onClick={() => onSelectTask(t)}
                        className="p-3 bg-white rounded-xl border border-slate-200 hover:border-blue-300 transition-all cursor-pointer shadow-2xs group relative"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[10px] font-black text-slate-400 tabular-nums">
                              #{idx + 1}
                            </span>
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: tBoard.color }}
                            />
                            <span className="text-[11px] font-extrabold text-slate-700 truncate">
                              {tBoard.name}
                            </span>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                              tIsEvent
                                ? 'bg-purple-100 text-purple-800 border border-purple-300'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {t.type || 'Tarea'}
                          </span>
                        </div>

                        <h4 className="text-xs sm:text-sm font-black text-slate-900 group-hover:text-blue-600 transition-colors line-clamp-1">
                          {t.title}
                        </h4>

                        <div className="mt-2 text-[11px] text-slate-500 flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1 tabular-nums">
                            <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                            <span>
                              {new Date(t.startDate).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}{' '}
                              →{' '}
                              {new Date(t.endDate).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          {t.assignee?.trim() && (
                            <span className="text-[10px] font-semibold text-slate-600 truncate max-w-[130px]">
                              {t.assignee}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Window Summary & Actions */}
                <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] text-slate-600 font-medium">
                    <span>
                      Franja:{' '}
                      <strong className="text-slate-800">
                        {col.windowStart.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} a{' '}
                        {col.windowEnd.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </strong>{' '}
                      ({col.windowStart.toLocaleDateString()}) · Solapamiento base: {formatOverlapDuration(col.overlapMinutes)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Accept Collision button */}
                    <button
                      type="button"
                      onClick={() => handleToggleAccept(col.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                        col.isAccepted
                          ? 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                      }`}
                      title={
                        col.isAccepted
                          ? 'Revertir aceptación de colisión'
                          : 'Aceptar este bloque de más de 3 tareas en 2 horas'
                      }
                    >
                      {col.isAccepted ? (
                        <>
                          <Undo2 className="w-3.5 h-3.5" />
                          <span>Revertir Aceptación</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Aceptar Colisión</span>
                        </>
                      )}
                    </button>

                    {/* Auto-Resolve button */}
                    <button
                      type="button"
                      onClick={() => handleAutoResolve(col)}
                      className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                      title={`Mover "${col.taskB.title}" fuera de esta franja de 2 horas`}
                    >
                      <Zap className="w-3.5 h-3.5 text-blue-600" />
                      <span className="hidden sm:inline">Reprogramar Auto</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Educational Notice about 3-task / 2-hour rule */}
      <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 text-xs text-slate-600 space-y-1">
        <h4 className="font-bold text-slate-800 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
          Regla de Colisiones (Hasta 3 tareas en 2 horas)
        </h4>
        <p className="leading-relaxed">
          Puedes programar hasta <strong>3 tareas coincidiendo en un mismo espacio de 2 horas</strong> sin generar alertas. Una colisión se detecta únicamente cuando <strong>más de 3 tareas (4 o más)</strong> coinciden dentro de una misma ventana de 2 horas.
        </p>
      </div>

      {/* Board Filter OptionPickerModal */}
      <OptionPickerModal
        isOpen={isBoardPickerOpen}
        title="Filtrar por Tablero"
        subtitle="Selecciona el tablero para auditar colisiones"
        icon={Filter}
        options={[
          { id: 'all', label: 'Todos los tableros' },
          ...allBoards.map((b) => ({
            id: b.id,
            label: b.name,
            color: b.color,
          })),
        ]}
        selectedValue={boardFilter}
        onSelect={(val) => setBoardFilter(val)}
        onClose={() => setIsBoardPickerOpen(false)}
      />
    </div>
  );
};
