import React, { useState } from 'react';
import { TaskItem } from '../types';
import {
  calculateComplianceMetrics,
  calculateWeeklyComplianceStats,
  exportTasksToExcel,
  filterTasksByDateRange,
  printCompliancePDF,
  ReportDateRange,
  WeeklyComplianceStat,
} from '../services/reports';
import { calculateTimeLevel } from '../utils/timeColor';
import {
  X,
  FileSpreadsheet,
  Printer,
  TrendingUp,
  CheckCircle,
  AlertTriangle,
  AlertCircle,
  Clock,
  ChevronRight,
  Search,
  CheckCircle2,
  Calendar,
  CalendarRange,
  BarChart3,
  RotateCcw,
  Layers,
  ArrowLeft,
  ExternalLink,
  XCircle,
  Filter,
} from 'lucide-react';

interface ReportsModalProps {
  isOpen: boolean;
  tasks: TaskItem[];
  onClose: () => void;
  onSelectTask?: (task: TaskItem) => void;
}

type DrilldownCategory =
  | 'all'
  | 'compliance'
  | 'completed'
  | 'completed_ontime'
  | 'completed_late'
  | 'overdue'
  | 'pending_ontime'
  | 'out_of_deadline'
  | 'green'
  | 'blue'
  | 'yellow'
  | 'orange'
  | 'red'
  | 'black';

export const ReportsModal: React.FC<ReportsModalProps> = ({
  isOpen,
  tasks,
  onClose,
  onSelectTask,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<DrilldownCategory | null>(null);
  const [completedFilter, setCompletedFilter] = useState<'all' | 'ontime' | 'late'>('all');
  const [searchFilter, setSearchFilter] = useState('');

  // Date Range and Weekly Filter States
  const [dateRange, setDateRange] = useState<ReportDateRange>({
    preset: 'all',
    startDate: null,
    endDate: null,
  });
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [selectedWeekFilter, setSelectedWeekFilter] = useState<WeeklyComplianceStat | null>(null);

  if (!isOpen) return null;

  // 1. Date Range Filtering
  const baseFilteredTasks = filterTasksByDateRange(tasks, dateRange);

  // 2. Optional Week Drilldown Filter
  const currentScopeTasks = selectedWeekFilter
    ? baseFilteredTasks.filter((t) => {
        const taskEnd = new Date(t.endDate).getTime();
        const taskComp = t.completedAt ? new Date(t.completedAt).getTime() : null;
        const startMs = new Date(selectedWeekFilter.startDate).getTime();
        const endMs = new Date(selectedWeekFilter.endDate).getTime();
        const eventTime = taskComp || taskEnd;
        return eventTime >= startMs && eventTime <= endMs;
      })
    : baseFilteredTasks;

  const metrics = calculateComplianceMetrics(currentScopeTasks);
  const weeklyStats = calculateWeeklyComplianceStats(tasks, 8, dateRange);

  const applyPreset = (preset: NonNullable<ReportDateRange['preset']>) => {
    setSelectedWeekFilter(null);
    const now = new Date();
    if (preset === 'all') {
      setDateRange({ preset: 'all', startDate: null, endDate: null });
      setCustomStart('');
      setCustomEnd('');
      return;
    }
    if (preset === '7d') {
      const start = new Date(now);
      start.setDate(now.getDate() - 7);
      start.setHours(0, 0, 0, 0);
      const end = new Date(now);
      end.setHours(23, 59, 59, 999);
      setDateRange({ preset: '7d', startDate: start.toISOString(), endDate: end.toISOString() });
      setCustomStart(start.toISOString().slice(0, 10));
      setCustomEnd(end.toISOString().slice(0, 10));
      return;
    }
    if (preset === '30d') {
      const start = new Date(now);
      start.setDate(now.getDate() - 30);
      start.setHours(0, 0, 0, 0);
      const end = new Date(now);
      end.setHours(23, 59, 59, 999);
      setDateRange({ preset: '30d', startDate: start.toISOString(), endDate: end.toISOString() });
      setCustomStart(start.toISOString().slice(0, 10));
      setCustomEnd(end.toISOString().slice(0, 10));
      return;
    }
    if (preset === 'this_month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
      setDateRange({ preset: 'this_month', startDate: start.toISOString(), endDate: end.toISOString() });
      setCustomStart(start.toISOString().slice(0, 10));
      setCustomEnd(end.toISOString().slice(0, 10));
      return;
    }
    if (preset === 'last_month') {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0);
      const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
      setDateRange({ preset: 'last_month', startDate: start.toISOString(), endDate: end.toISOString() });
      setCustomStart(start.toISOString().slice(0, 10));
      setCustomEnd(end.toISOString().slice(0, 10));
      return;
    }
    if (preset === 'custom') {
      setDateRange((prev) => ({ ...prev, preset: 'custom' }));
    }
  };

  const handleApplyCustomDates = () => {
    setSelectedWeekFilter(null);
    if (!customStart && !customEnd) return;
    const s = customStart ? new Date(`${customStart}T00:00:00`).toISOString() : null;
    const e = customEnd ? new Date(`${customEnd}T23:59:59.999`).toISOString() : null;
    setDateRange({ preset: 'custom', startDate: s, endDate: e });
  };

  const handleResetDateRange = () => {
    setSelectedWeekFilter(null);
    setDateRange({ preset: 'all', startDate: null, endDate: null });
    setCustomStart('');
    setCustomEnd('');
  };

  const getDateRangeLabel = (): string => {
    if (selectedWeekFilter) {
      return `Semana ${selectedWeekFilter.shortLabel}`;
    }
    if (!dateRange || dateRange.preset === 'all') return 'Todas las fechas';
    if (dateRange.preset === '7d') return 'Últimos 7 días';
    if (dateRange.preset === '30d') return 'Últimos 30 días';
    if (dateRange.preset === 'this_month') return 'Este mes';
    if (dateRange.preset === 'last_month') return 'Mes anterior';
    if (dateRange.startDate && dateRange.endDate) {
      return `Desde ${dateRange.startDate.slice(0, 10)} hasta ${dateRange.endDate.slice(0, 10)}`;
    }
    return 'Rango personalizado';
  };

  // Calculate breakdown by color level
  const colorCounts = {
    green: 0,
    blue: 0,
    yellow: 0,
    orange: 0,
    red: 0,
    black: 0,
  };

  const now = Date.now();

  currentScopeTasks.forEach((t) => {
    const calc = calculateTimeLevel(t.startDate, t.endDate, now, t.status === 'done', t.completionOutcome);
    colorCounts[calc.level]++;
  });

  // Filter tasks for drilldown
  const getDrilldownTasks = (): { title: string; tasks: TaskItem[]; subtitle?: string } => {
    if (!selectedCategory) return { title: '', tasks: [] };

    switch (selectedCategory) {
      case 'all':
        return {
          title: 'Todas las Tareas',
          subtitle: `${metrics.totalTasks} tareas (${getDateRangeLabel()}) · ${metrics.evaluatedTasks} evaluadas`,
          tasks: currentScopeTasks,
        };
      case 'compliance': {
        const evalTasks = currentScopeTasks.filter((t) => {
          if (t.status === 'done') return true;
          const end = new Date(t.endDate).getTime();
          return now > end;
        });
        return {
          title: 'Tareas Evaluadas para Cumplimiento',
          subtitle: `${metrics.completedOnTime} a tiempo de ${metrics.evaluatedTasks} evaluadas (${metrics.complianceRate}% efectividad)`,
          tasks: evalTasks,
        };
      }
      case 'completed': {
        const doneTasks = currentScopeTasks.filter((t) => t.status === 'done' && t.completionOutcome !== 'missed');
        let filtered = doneTasks;
        if (completedFilter === 'ontime') {
          filtered = doneTasks.filter((t) => {
            const end = new Date(t.endDate).getTime();
            const comp = t.completedAt ? new Date(t.completedAt).getTime() : now;
            return comp <= end;
          });
        } else if (completedFilter === 'late') {
          filtered = doneTasks.filter((t) => {
            const end = new Date(t.endDate).getTime();
            const comp = t.completedAt ? new Date(t.completedAt).getTime() : now;
            return comp > end;
          });
        }
        return {
          title: 'Tareas Completadas (Cumplidas)',
          subtitle: `${metrics.completedTasks} completadas (${metrics.completedOnTime} a tiempo • ${metrics.completedLate} a destiempo)`,
          tasks: filtered,
        };
      }
      case 'completed_ontime': {
        const onTimeTasks = currentScopeTasks.filter((t) => {
          if (t.status !== 'done' || t.completionOutcome === 'missed') return false;
          const end = new Date(t.endDate).getTime();
          const comp = t.completedAt ? new Date(t.completedAt).getTime() : now;
          return comp <= end;
        });
        return {
          title: 'Tareas Completadas a Tiempo',
          subtitle: `${metrics.completedOnTime} tareas entregadas dentro del plazo (${metrics.complianceRate}% de cumplimiento)`,
          tasks: onTimeTasks,
        };
      }
      case 'completed_late': {
        const lateTasks = currentScopeTasks.filter((t) => {
          if (t.status !== 'done' || t.completionOutcome === 'missed') return false;
          const end = new Date(t.endDate).getTime();
          const comp = t.completedAt ? new Date(t.completedAt).getTime() : now;
          return comp > end;
        });
        return {
          title: 'Tareas Completadas a Destiempo',
          subtitle: `${metrics.completedLate} tareas entregadas con retraso`,
          tasks: lateTasks,
        };
      }
      case 'overdue': {
        const overdue = currentScopeTasks.filter((t) => {
          if (t.status === 'done') {
            return t.completionOutcome === 'missed';
          }
          return now > new Date(t.endDate).getTime();
        });
        return {
          title: 'Tareas Vencidas / No Cumplidas',
          subtitle: `${metrics.overdueTasks} tareas (${metrics.closedMissedTasks > 0 ? `${metrics.closedMissedTasks} cerradas sin ejecutar + ` : ''}${metrics.activeOverdueTasks} activas fuera de plazo)`,
          tasks: overdue,
        };
      }
      case 'pending_ontime': {
        const pendingOnTimeTasks = currentScopeTasks.filter((t) => {
          if (t.status === 'done') {
            const end = new Date(t.endDate).getTime();
            const comp = t.completedAt ? new Date(t.completedAt).getTime() : now;
            return comp <= end;
          }
          return now <= new Date(t.endDate).getTime();
        });
        return {
          title: 'Tareas en Tiempo de Cumplimiento',
          subtitle: 'Tareas activas dentro del plazo o completadas a tiempo',
          tasks: pendingOnTimeTasks,
        };
      }
      case 'out_of_deadline': {
        const outOfDeadlineTasks = currentScopeTasks.filter((t) => {
          if (t.status === 'done') {
            if (t.completionOutcome === 'missed') return true;
            const end = new Date(t.endDate).getTime();
            const comp = t.completedAt ? new Date(t.completedAt).getTime() : now;
            return comp > end;
          }
          return now > new Date(t.endDate).getTime();
        });
        return {
          title: 'Tareas Fuera de Plazo (Evaluadas)',
          subtitle: `${metrics.outOfDeadlineEvaluated} tareas (${metrics.completedLate} completadas con retraso + ${metrics.overdueTasks} vencidas no cumplidas)`,
          tasks: outOfDeadlineTasks,
        };
      }
      case 'green':
      case 'blue':
      case 'yellow':
      case 'orange':
      case 'red':
      case 'black': {
        const colorLabels: Record<string, string> = {
          green: 'Semáforo Verde (0-24% consumido)',
          blue: 'Semáforo Azul (25-49% consumido)',
          yellow: 'Semáforo Amarillo (50-74% consumido)',
          orange: 'Semáforo Naranja (75-89% consumido)',
          red: 'Semáforo Rojo (90-99% consumido)',
          black: 'Semáforo Negro (Vencidas / No Cumplidas)',
        };
        const matching = currentScopeTasks.filter((t) => {
          const calc = calculateTimeLevel(t.startDate, t.endDate, now, t.status === 'done', t.completionOutcome);
          return calc.level === selectedCategory;
        });
        return {
          title: colorLabels[selectedCategory],
          subtitle: `Tareas en el rango de tiempo ${selectedCategory.toUpperCase()}`,
          tasks: matching,
        };
      }
      default:
        return { title: 'Tareas', tasks: [] };
    }
  };

  const drilldownData = selectedCategory ? getDrilldownTasks() : null;

  const filteredDrilldownTasks = drilldownData
    ? drilldownData.tasks.filter((t) => {
        if (!searchFilter.trim()) return true;
        const q = searchFilter.toLowerCase();
        return (
          t.title.toLowerCase().includes(q) ||
          (t.description && t.description.toLowerCase().includes(q)) ||
          t.priority.toLowerCase().includes(q) ||
          t.type.toLowerCase().includes(q)
        );
      })
    : [];

  const handleTaskClick = (task: TaskItem) => {
    if (onSelectTask) {
      onSelectTask(task);
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full border border-slate-200 overflow-hidden my-auto animate-in fade-in zoom-in-95 duration-150 flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-5 sm:p-6 border-b border-slate-100 bg-slate-50/80 shrink-0">
          <div className="flex items-center gap-3">
            {selectedCategory ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory(null);
                  setSearchFilter('');
                  setCompletedFilter('all');
                }}
                className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition-colors cursor-pointer flex items-center gap-1.5 text-xs font-bold"
                title="Volver al resumen de métricas"
              >
                <ArrowLeft className="w-4 h-4" />
                <span className="hidden sm:inline">Volver</span>
              </button>
            ) : (
              <div className="p-2.5 bg-blue-600 text-white rounded-xl shadow-xs">
                <TrendingUp className="w-5 h-5" />
              </div>
            )}
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                {selectedCategory ? drilldownData?.title : 'Reporte Ejecutivo de Cumplimiento y Plazos'}
              </h2>
              <p className="text-xs text-slate-500">
                {selectedCategory
                  ? drilldownData?.subtitle
                  : 'Métricas de desempeño, tareas a tiempo y auditoría de vencimientos'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!selectedCategory && (
              <>
                <button
                  type="button"
                  onClick={() => exportTasksToExcel(currentScopeTasks, getDateRangeLabel())}
                  className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors cursor-pointer"
                  title="Descargar reporte en formato Excel CSV con el rango actual"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => printCompliancePDF(currentScopeTasks, getDateRangeLabel())}
                  className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                  title="Imprimir informe oficial o guardar en PDF con el rango actual"
                >
                  <Printer className="w-3.5 h-3.5" />
                  PDF
                </button>
              </>
            )}

            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/50 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-5 sm:p-6 space-y-6 overflow-y-auto flex-1">
          {selectedCategory ? (
            /* =================== DRILLDOWN VIEW =================== */
            <div className="space-y-4">
              {/* Category-specific controls (for completed tasks: Todas / A tiempo / A destiempo) */}
              {selectedCategory === 'completed' && (
                <div className="flex items-center gap-2 p-1.5 bg-slate-100 rounded-xl border border-slate-200 text-xs font-bold overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setCompletedFilter('all')}
                    className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                      completedFilter === 'all'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Todas ({metrics.completedTasks})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompletedFilter('ontime')}
                    className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                      completedFilter === 'ontime'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-emerald-700 hover:bg-emerald-50'
                    }`}
                  >
                    <CheckCircle className="w-3.5 h-3.5" />
                    A tiempo ({metrics.completedOnTime})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompletedFilter('late')}
                    className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                      completedFilter === 'late'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : 'text-amber-800 hover:bg-amber-50'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    A destiempo ({metrics.completedLate})
                  </button>
                </div>
              )}

              {/* Search Bar within drilldown */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Buscar tarea por título, prioridad o tipo..."
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
                />
              </div>

              {/* Task Cards List */}
              {filteredDrilldownTasks.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-2xl">
                  <p className="text-xs font-bold text-slate-600">No hay tareas en este criterio</p>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Prueba cambiando el filtro o la búsqueda.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-400 px-1">
                    <span>MOSTRANDO {filteredDrilldownTasks.length} TAREAS</span>
                    {onSelectTask && <span>Haz clic en una tarea para abrirla</span>}
                  </div>

                  {filteredDrilldownTasks.map((task, idx) => {
                    const isDone = task.status === 'done';
                    const isMissed = isDone && task.completionOutcome === 'missed';
                    const timeCalc = calculateTimeLevel(task.startDate, task.endDate, now, isDone);
                    const endMs = new Date(task.endDate).getTime();
                    const completedMs = task.completedAt ? new Date(task.completedAt).getTime() : now;
                    const wasCompletedOnTime = isDone && !isMissed && completedMs <= endMs;
                    const wasCompletedLate = isDone && !isMissed && completedMs > endMs;

                    return (
                      <div
                        key={`${task.id}-${idx}`}
                        onClick={() => handleTaskClick(task)}
                        className={`p-3.5 rounded-xl border transition-all text-left group ${
                          onSelectTask ? 'cursor-pointer hover:border-blue-400 hover:shadow-md' : ''
                        } ${
                          isMissed
                            ? 'bg-rose-50/70 border-rose-300'
                            : isDone
                            ? wasCompletedOnTime
                              ? 'bg-emerald-50/40 border-emerald-200/70'
                              : 'bg-amber-50/50 border-amber-200/80'
                            : timeCalc.isOverdue
                            ? 'bg-rose-50/50 border-rose-200'
                            : 'bg-white border-slate-200'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap mb-1">
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md uppercase tracking-wider ${
                                  isMissed
                                    ? 'bg-rose-100 text-rose-900 border border-rose-200'
                                    : task.status === 'done'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-blue-100 text-blue-800'
                                }`}
                              >
                                {isMissed
                                  ? 'No Cumplida'
                                  : task.status === 'done'
                                  ? 'Completada'
                                  : 'Activa'}
                              </span>

                              {isMissed && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-stone-900 text-rose-300 shadow-2xs">
                                  <XCircle className="w-3 h-3" />
                                  Vencida sin Ejecutar
                                </span>
                              )}

                              {isDone && !isMissed && wasCompletedOnTime && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-600 text-white shadow-2xs">
                                  <CheckCircle className="w-3 h-3" />
                                  A Tiempo
                                </span>
                              )}

                              {isDone && !isMissed && wasCompletedLate && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-600 text-white shadow-2xs">
                                  <AlertTriangle className="w-3 h-3" />
                                  A Destiempo (Fuera de Plazo)
                                </span>
                              )}

                              {!isDone && timeCalc.isOverdue && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-stone-900 text-amber-300">
                                  <AlertCircle className="w-3 h-3" />
                                  Vencida
                                </span>
                              )}

                              <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded capitalize">
                                {task.priority}
                              </span>
                            </div>

                            <h4 className="text-xs sm:text-sm font-bold text-slate-900 group-hover:text-blue-600 transition-colors">
                              {task.title}
                            </h4>

                            {task.description && (
                              <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                                {task.description}
                              </p>
                            )}

                            {/* Dates details */}
                            <div className="flex items-center gap-3 mt-2 text-[11px] text-slate-500 flex-wrap">
                              <span className="flex items-center gap-1">
                                <span className="text-slate-400 font-medium">Inicio:</span>
                                <span className="font-semibold text-slate-700">
                                  {new Date(task.startDate).toLocaleDateString()}
                                </span>
                              </span>
                              <span>•</span>
                              <span className="flex items-center gap-1">
                                <span className="text-slate-400 font-medium">Límite:</span>
                                <span className="font-semibold text-slate-700">
                                  {new Date(task.endDate).toLocaleDateString()} {new Date(task.endDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </span>
                              </span>

                              {isDone && task.completedAt && (
                                <>
                                  <span>•</span>
                                  <span className="flex items-center gap-1">
                                    <span className="text-slate-400 font-medium">Completada el:</span>
                                    <span
                                      className={`font-semibold ${
                                        wasCompletedOnTime ? 'text-emerald-700' : 'text-amber-800'
                                      }`}
                                    >
                                      {new Date(task.completedAt).toLocaleDateString()} {new Date(task.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="text-right shrink-0 flex flex-col items-end justify-between self-stretch">
                            <span
                              className={`text-[10px] font-bold px-2 py-1 rounded-lg ${
                                timeCalc.level === 'green'
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : timeCalc.level === 'blue'
                                  ? 'bg-sky-100 text-sky-800 border border-sky-300'
                                  : timeCalc.level === 'yellow'
                                  ? 'bg-yellow-100 text-yellow-800 border border-yellow-300'
                                  : timeCalc.level === 'orange'
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                  : timeCalc.level === 'red'
                                  ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                  : 'bg-stone-900 text-amber-300 border border-stone-800'
                              }`}
                            >
                              {timeCalc.label}
                            </span>

                            {onSelectTask && (
                              <span className="text-[10px] text-blue-600 font-bold flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform mt-2">
                                Abrir <ChevronRight className="w-3 h-3" />
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* =================== MAIN METRICS OVERVIEW =================== */
            <>
              {/* Date Range Selector Toolbar */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3 shadow-2xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 bg-blue-100 text-blue-700 rounded-lg shrink-0">
                      <CalendarRange className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-800">
                          Rango de Fechas del Reporte
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-white border border-slate-200 text-slate-700 tabular-nums">
                          {currentScopeTasks.length} de {tasks.length} tareas
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {getDateRangeLabel()}
                      </p>
                    </div>
                  </div>

                  {(dateRange.preset !== 'all' || selectedWeekFilter) && (
                    <button
                      type="button"
                      onClick={handleResetDateRange}
                      className="self-start sm:self-auto text-[11px] font-semibold text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 px-2.5 py-1 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                      title="Restablecer filtro a todas las tareas"
                    >
                      <RotateCcw className="w-3 h-3 text-slate-400" />
                      Restablecer todo
                    </button>
                  )}
                </div>

                {/* Preset Chips */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { id: 'all', label: 'Todo' },
                    { id: '7d', label: '7 días' },
                    { id: '30d', label: '30 días' },
                    { id: 'this_month', label: 'Este Mes' },
                    { id: 'last_month', label: 'Mes Anterior' },
                    { id: 'custom', label: 'Personalizado' },
                  ].map((p) => {
                    const isActive = dateRange.preset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyPreset(p.id as any)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-xl transition-all cursor-pointer ${
                          isActive
                            ? 'bg-blue-600 text-white shadow-xs font-bold ring-2 ring-blue-300/60'
                            : 'bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900 border border-slate-200'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>

                {/* Custom Date Pickers (Desde / Hasta) */}
                {dateRange.preset === 'custom' && (
                  <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center gap-3 bg-white p-3 rounded-xl border border-slate-100">
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] font-bold text-slate-600">Desde:</label>
                      <input
                        type="date"
                        value={customStart}
                        onChange={(e) => setCustomStart(e.target.value)}
                        className="px-2.5 py-1 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 font-medium"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] font-bold text-slate-600">Hasta:</label>
                      <input
                        type="date"
                        value={customEnd}
                        onChange={(e) => setCustomEnd(e.target.value)}
                        className="px-2.5 py-1 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 font-medium"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleApplyCustomDates}
                      disabled={!customStart && !customEnd}
                      className="px-3.5 py-1.5 bg-slate-900 text-white text-xs font-bold rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer shadow-2xs transition-colors"
                    >
                      Filtrar período
                    </button>
                  </div>
                )}
              </div>

              {/* Click instruction banner */}
              <div className="bg-blue-50/70 border border-blue-200/80 rounded-xl px-3.5 py-2 flex items-center justify-between text-xs text-blue-900 font-medium">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />
                  Haz clic en cualquiera de las tarjetas para ver el listado detallado de tareas.
                </span>
                <span className="text-[10px] font-bold uppercase text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded-md">
                  Interactivo
                </span>
              </div>

              {/* Main KPI Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                {/* Total Tareas */}
                <div
                  onClick={() => setSelectedCategory('all')}
                  className="p-4 rounded-xl bg-slate-50 hover:bg-slate-100/90 border border-slate-200 hover:border-slate-300 transition-all text-center cursor-pointer group shadow-2xs hover:shadow-md"
                  role="button"
                  tabIndex={0}
                  title="Ver todas las tareas"
                >
                  <div className="flex items-center justify-center gap-1">
                    <span className="text-2xl font-black text-slate-900 group-hover:scale-105 transition-transform">
                      {metrics.totalTasks}
                    </span>
                    <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-slate-700 group-hover:translate-x-0.5 transition-all" />
                  </div>
                  <p className="text-[11px] font-bold text-slate-500 uppercase mt-1">Total Tareas</p>
                  <p className="text-[10px] text-slate-400 mt-1">
                    {metrics.evaluatedTasks} evaluadas · {metrics.pendingOnTime} en plazo
                  </p>
                </div>

                {/* Tasa Cumplimiento */}
                <div
                  onClick={() => setSelectedCategory('compliance')}
                  className="p-4 rounded-xl bg-emerald-50/70 hover:bg-emerald-100/80 border border-emerald-200 hover:border-emerald-300 transition-all text-center cursor-pointer group shadow-2xs hover:shadow-md"
                  role="button"
                  tabIndex={0}
                  title="Ver tareas evaluadas para cumplimiento"
                >
                  <div className="flex items-center justify-center gap-1">
                    <span className="text-2xl font-black text-emerald-700 group-hover:scale-105 transition-transform">
                      {metrics.complianceRate}%
                    </span>
                    <ChevronRight className="w-4 h-4 text-emerald-500 group-hover:text-emerald-800 group-hover:translate-x-0.5 transition-all" />
                  </div>
                  <p className="text-[11px] font-bold text-emerald-800 uppercase mt-1">Tasa Cumplimiento</p>
                  <p className="text-[10px] text-emerald-600 mt-1">
                    {metrics.completedOnTime} a tiempo de {metrics.evaluatedTasks} evaluadas
                  </p>
                </div>

                {/* Completadas (highlighting completed on time and completed late) */}
                <div
                  onClick={() => {
                    setSelectedCategory('completed');
                    setCompletedFilter('all');
                  }}
                  className="p-4 rounded-xl bg-sky-50/70 hover:bg-sky-100/80 border border-sky-200 hover:border-sky-300 transition-all text-center cursor-pointer group shadow-2xs hover:shadow-md"
                  role="button"
                  tabIndex={0}
                  title="Ver tareas completadas (a tiempo y a destiempo)"
                >
                  <div className="flex items-center justify-center gap-1">
                    <span className="text-2xl font-black text-sky-700 group-hover:scale-105 transition-transform">
                      {metrics.completedTasks}
                    </span>
                    <ChevronRight className="w-4 h-4 text-sky-500 group-hover:text-sky-800 group-hover:translate-x-0.5 transition-all" />
                  </div>
                  <p className="text-[11px] font-bold text-sky-800 uppercase mt-1">Completadas</p>
                  <div className="flex items-center justify-center gap-1 text-[10px] font-semibold mt-1 flex-wrap">
                    <span className="text-emerald-700 font-bold">{metrics.completedOnTime} a tiempo</span>
                    <span className="text-slate-300">•</span>
                    <span className={`font-bold ${metrics.completedLate > 0 ? 'text-amber-700' : 'text-slate-500'}`}>
                      {metrics.completedLate} a destiempo
                    </span>
                  </div>
                </div>

                {/* Vencidas / No Cumplidas */}
                <div
                  onClick={() => setSelectedCategory('overdue')}
                  className="p-4 rounded-xl bg-rose-50/70 hover:bg-rose-100/80 border border-rose-200 hover:border-rose-300 transition-all text-center cursor-pointer group shadow-2xs hover:shadow-md"
                  role="button"
                  tabIndex={0}
                  title="Ver tareas vencidas o no cumplidas"
                >
                  <div className="flex items-center justify-center gap-1">
                    <span className="text-2xl font-black text-rose-700 group-hover:scale-105 transition-transform">
                      {metrics.overdueTasks}
                    </span>
                    <ChevronRight className="w-4 h-4 text-rose-500 group-hover:text-rose-800 group-hover:translate-x-0.5 transition-all" />
                  </div>
                  <p className="text-[11px] font-bold text-rose-800 uppercase mt-1">
                    Vencidas / No Cumplidas
                  </p>
                  <p className="text-[10px] text-rose-600 mt-1">
                    Plazo vencido (en las {metrics.evaluatedTasks} evaluadas)
                  </p>
                </div>
              </div>

              {/* Reconciliación Aritmética de Cumplimiento */}
              <div className="bg-slate-50 border border-slate-200/90 rounded-xl p-3 text-xs text-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-2xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-slate-800">Desglose de tareas evaluadas:</span>
                  <span className="text-slate-600">
                    <strong className="text-slate-900">{metrics.evaluatedTasks} evaluadas</strong> ={' '}
                    <strong className="text-emerald-700">{metrics.completedOnTime} a tiempo</strong> +{' '}
                    <strong className="text-amber-700">{metrics.completedLate} a destiempo</strong> +{' '}
                    <strong className="text-rose-700">{metrics.overdueTasks} vencidas (no cumplidas)</strong>
                  </span>
                </div>
                <div className="text-[11px] font-semibold text-slate-600 self-start sm:self-auto bg-white border border-slate-200 px-2.5 py-1 rounded-md">
                  Efectividad: {metrics.completedOnTime} / {metrics.evaluatedTasks} = <span className="text-emerald-700 font-bold">{metrics.complianceRate}%</span>
                </div>
              </div>

              {/* Compliance Bar */}
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                  <div className="flex items-center gap-1.5">
                    <span>Rendimiento Global sobre Tareas Evaluadas</span>
                    <span className="text-[11px] text-slate-400 font-normal">({metrics.evaluatedTasks} de {metrics.totalTasks})</span>
                  </div>
                  <span className="text-emerald-700 font-bold">{metrics.complianceRate}% Efectividad</span>
                </div>
                <div className="w-full bg-slate-200 rounded-full h-3 overflow-hidden flex">
                  <div
                    className="bg-emerald-500 h-full transition-all duration-500"
                    style={{ width: `${metrics.complianceRate}%` }}
                    title={`A tiempo: ${metrics.complianceRate}% (${metrics.completedOnTime} tareas)`}
                  />
                  <div
                    className="bg-rose-500 h-full transition-all duration-500"
                    style={{ width: `${100 - metrics.complianceRate}%` }}
                    title={`Fuera de plazo: ${100 - metrics.complianceRate}% (${metrics.outOfDeadlineEvaluated} tareas)`}
                  />
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between text-[11px] text-slate-500 gap-1 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('completed_ontime')}
                    className="flex items-center gap-1 text-emerald-700 font-semibold hover:underline cursor-pointer"
                    title="Ver tareas completadas a tiempo"
                  >
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    {metrics.completedOnTime} tareas a tiempo ({metrics.complianceRate}%)
                    <ChevronRight className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('out_of_deadline')}
                    className="flex items-center gap-1 text-rose-700 font-semibold hover:underline cursor-pointer"
                    title="Ver tareas fuera de plazo (con retraso + vencidas)"
                  >
                    <span className="w-2 h-2 rounded-full bg-rose-500" />
                    {metrics.outOfDeadlineEvaluated} fuera de plazo ({100 - metrics.complianceRate}%: {metrics.completedLate} con retraso + {metrics.overdueTasks} vencidas)
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>
                {metrics.pendingOnTime > 0 && (
                  <div className="pt-1.5 border-t border-slate-200/70 text-[10px] text-slate-500 flex items-center justify-between">
                    <span>Tareas activas en plazo (en curso hacia su fecha fin):</span>
                    <span className="font-semibold text-slate-700">{metrics.pendingOnTime} tareas</span>
                  </div>
                )}
              </div>

              {/* Estadísticas Semanales en Gráfica */}
              <div className="bg-slate-50 p-4 sm:p-5 rounded-2xl border border-slate-200 space-y-3.5 shadow-2xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 bg-sky-100 text-sky-700 rounded-lg shrink-0">
                      <BarChart3 className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                        Estadísticas Semanales en Gráfica
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Evolución de cumplimiento por semana: entregas a tiempo vs fuera de plazo
                      </p>
                    </div>
                  </div>

                  {/* Chart Legend */}
                  <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-600 flex-wrap">
                    <span className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block shadow-2xs" />
                      A tiempo
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block shadow-2xs" />
                      A destiempo
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-rose-500 inline-block shadow-2xs" />
                      Vencidas
                    </span>
                  </div>
                </div>

                {/* Bars Chart Container */}
                <div className="pt-2 bg-white p-3.5 rounded-xl border border-slate-200/80">
                  <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 items-end min-h-[170px] pb-2 border-b border-slate-100">
                    {weeklyStats.map((w) => {
                      const maxTasksInAWeek = Math.max(...weeklyStats.map((item) => item.totalEvaluated), 1);
                      const barHeightPercent = w.totalEvaluated > 0
                        ? Math.max(Math.round((w.totalEvaluated / maxTasksInAWeek) * 100), 20)
                        : 8;

                      const onTimePct = w.totalEvaluated > 0 ? (w.completedOnTime / w.totalEvaluated) * 100 : 0;
                      const latePct = w.totalEvaluated > 0 ? (w.completedLate / w.totalEvaluated) * 100 : 0;
                      const overduePct = w.totalEvaluated > 0 ? (w.overdue / w.totalEvaluated) * 100 : 0;

                      const isSelectedWeek = selectedWeekFilter?.weekKey === w.weekKey;

                      return (
                        <div
                          key={w.weekKey}
                          onClick={() => {
                            if (isSelectedWeek) {
                              setSelectedWeekFilter(null);
                            } else {
                              setSelectedWeekFilter(w);
                            }
                          }}
                          className={`flex flex-col items-center justify-end h-full group cursor-pointer transition-all select-none ${
                            isSelectedWeek ? 'scale-103' : 'hover:scale-102'
                          }`}
                          title={`${w.label}\n${w.totalEvaluated} evaluadas (${w.completedOnTime} a tiempo, ${w.completedLate} a destiempo, ${w.overdue} vencidas)\nEfectividad: ${w.complianceRate}%`}
                        >
                          {/* Compliance % Badge above bar */}
                          <div className="mb-1.5 text-center">
                            {w.totalEvaluated > 0 ? (
                              <span
                                className={`text-[10px] font-black px-1.5 py-0.5 rounded-md tabular-nums block shadow-2xs transition-transform group-hover:scale-110 ${
                                  w.complianceRate >= 80
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                    : w.complianceRate >= 50
                                    ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                    : 'bg-rose-100 text-rose-800 border border-rose-300'
                                } ${isSelectedWeek ? 'ring-2 ring-blue-500' : ''}`}
                              >
                                {w.complianceRate}%
                              </span>
                            ) : (
                              <span className="text-[10px] font-medium text-slate-400">0</span>
                            )}
                          </div>

                          {/* Vertical Bar Stack */}
                          <div
                            className={`w-full max-w-[38px] flex flex-col justify-end rounded-t-lg overflow-hidden transition-all h-28 ${
                              isSelectedWeek
                                ? 'ring-2 ring-blue-500 shadow-md bg-slate-200'
                                : 'bg-slate-100 group-hover:ring-1 group-hover:ring-slate-400 group-hover:bg-slate-200/70'
                            }`}
                          >
                            {w.totalEvaluated > 0 ? (
                              <div
                                className="w-full flex flex-col justify-end transition-all duration-300"
                                style={{ height: `${barHeightPercent}%` }}
                              >
                                {/* Overdue (Crimson / Rose) */}
                                {w.overdue > 0 && (
                                  <div
                                    style={{ height: `${overduePct}%` }}
                                    className="w-full bg-rose-500 transition-colors group-hover:bg-rose-600"
                                  />
                                )}
                                {/* Late (Amber) */}
                                {w.completedLate > 0 && (
                                  <div
                                    style={{ height: `${latePct}%` }}
                                    className="w-full bg-amber-500 transition-colors group-hover:bg-amber-600"
                                  />
                                )}
                                {/* On Time (Emerald) */}
                                {w.completedOnTime > 0 && (
                                  <div
                                    style={{ height: `${onTimePct}%` }}
                                    className="w-full bg-emerald-500 transition-colors group-hover:bg-emerald-600"
                                  />
                                )}
                              </div>
                            ) : (
                              <div className="w-full h-1 bg-slate-300 rounded-t" />
                            )}
                          </div>

                          {/* Week Date Label */}
                          <div className="mt-2 text-center min-w-0 w-full">
                            <span
                              className={`text-[10px] truncate block leading-tight ${
                                isSelectedWeek
                                  ? 'font-black text-blue-700'
                                  : 'font-semibold text-slate-700 group-hover:text-slate-900'
                              }`}
                            >
                              {w.shortLabel}
                            </span>
                            <span className="text-[9px] text-slate-400 font-medium tabular-nums block mt-0.5">
                              {w.totalEvaluated} {w.totalEvaluated === 1 ? 'eval.' : 'eval.'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Active Week Filter indicator */}
                  {selectedWeekFilter && (
                    <div className="mt-3 p-2.5 bg-blue-50 border border-blue-200 rounded-xl flex items-center justify-between text-xs text-blue-900">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold">Filtro de semana activo:</span>
                        <span>{selectedWeekFilter.label}</span>
                        <span className="font-semibold text-blue-700">
                          ({selectedWeekFilter.totalEvaluated} evaluadas: {selectedWeekFilter.completedOnTime} a tiempo · {selectedWeekFilter.completedLate} a destiempo · {selectedWeekFilter.overdue} vencidas)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedWeekFilter(null)}
                        className="text-[11px] font-bold text-blue-700 hover:text-blue-900 underline cursor-pointer shrink-0"
                      >
                        Ver todas las semanas
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Semáforo Distribution */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Distribución por Niveles de Semáforo
                  </h3>
                  <span className="text-[10px] text-slate-400 font-medium">
                    Haz clic en cualquier nivel
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                  <div
                    onClick={() => setSelectedCategory('green')}
                    className="p-2.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100/90 text-center cursor-pointer transition-all hover:scale-102 hover:shadow-xs group"
                    role="button"
                    tabIndex={0}
                    title="Ver tareas Nivel Verde"
                  >
                    <span className="text-lg font-bold text-emerald-800">{colorCounts.green}</span>
                    <p className="text-[10px] font-bold text-emerald-700 uppercase mt-0.5 flex items-center justify-center gap-0.5">
                      Verde <ChevronRight className="w-2.5 h-2.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </p>
                    <p className="text-[9px] text-emerald-600">0-24%</p>
                  </div>

                  <div
                    onClick={() => setSelectedCategory('blue')}
                    className="p-2.5 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100/90 text-center cursor-pointer transition-all hover:scale-102 hover:shadow-xs group"
                    role="button"
                    tabIndex={0}
                    title="Ver tareas Nivel Azul"
                  >
                    <span className="text-lg font-bold text-sky-800">{colorCounts.blue}</span>
                    <p className="text-[10px] font-bold text-sky-700 uppercase mt-0.5 flex items-center justify-center gap-0.5">
                      Azul <ChevronRight className="w-2.5 h-2.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </p>
                    <p className="text-[9px] text-sky-600">25-49%</p>
                  </div>

                  <div
                    onClick={() => setSelectedCategory('yellow')}
                    className="p-2.5 rounded-lg border border-yellow-300 bg-yellow-50 hover:bg-yellow-100/90 text-center cursor-pointer transition-all hover:scale-102 hover:shadow-xs group"
                    role="button"
                    tabIndex={0}
                    title="Ver tareas Nivel Amarillo"
                  >
                    <span className="text-lg font-bold text-yellow-800">{colorCounts.yellow}</span>
                    <p className="text-[10px] font-bold text-yellow-700 uppercase mt-0.5 flex items-center justify-center gap-0.5">
                      Amarillo <ChevronRight className="w-2.5 h-2.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </p>
                    <p className="text-[9px] text-yellow-700">50-74%</p>
                  </div>

                  <div
                    onClick={() => setSelectedCategory('orange')}
                    className="p-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100/90 text-center cursor-pointer transition-all hover:scale-102 hover:shadow-xs group"
                    role="button"
                    tabIndex={0}
                    title="Ver tareas Nivel Naranja"
                  >
                    <span className="text-lg font-bold text-amber-900">{colorCounts.orange}</span>
                    <p className="text-[10px] font-bold text-amber-800 uppercase mt-0.5 flex items-center justify-center gap-0.5">
                      Naranja <ChevronRight className="w-2.5 h-2.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </p>
                    <p className="text-[9px] text-amber-700">75-89%</p>
                  </div>

                  <div
                    onClick={() => setSelectedCategory('red')}
                    className="p-2.5 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100/90 text-center cursor-pointer transition-all hover:scale-102 hover:shadow-xs group"
                    role="button"
                    tabIndex={0}
                    title="Ver tareas Nivel Rojo"
                  >
                    <span className="text-lg font-bold text-rose-800">{colorCounts.red}</span>
                    <p className="text-[10px] font-bold text-rose-700 uppercase mt-0.5 flex items-center justify-center gap-0.5">
                      Rojo <ChevronRight className="w-2.5 h-2.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </p>
                    <p className="text-[9px] text-rose-600">90-99%</p>
                  </div>

                  <div
                    onClick={() => setSelectedCategory('black')}
                    className="p-2.5 rounded-lg border border-stone-800 bg-stone-900 hover:bg-stone-800 text-center text-amber-200 cursor-pointer transition-all hover:scale-102 hover:shadow-xs group"
                    role="button"
                    tabIndex={0}
                    title="Ver tareas Nivel Negro (Vencidas)"
                  >
                    <span className="text-lg font-bold text-amber-200">{colorCounts.black}</span>
                    <p className="text-[10px] font-bold text-amber-300 uppercase mt-0.5 flex items-center justify-center gap-0.5">
                      Negro <ChevronRight className="w-2.5 h-2.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </p>
                    <p className="text-[9px] text-amber-400">Vencida</p>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between shrink-0">
          <div className="text-xs text-slate-500 font-medium">
            {selectedCategory ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory(null);
                  setSearchFilter('');
                }}
                className="text-blue-600 hover:underline flex items-center gap-1 font-bold cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Volver al panel general
              </button>
            ) : (
              <span>Auditoría de cumplimiento en tiempo real</span>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};
