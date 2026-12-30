import React, { useMemo } from 'react';
import { TaskItem, CustomTag, Board, TaskStatus, CustomPriorityDefinition, QuadrantConfig, DEFAULT_QUADRANT_CONFIG, BackgroundTone } from '../types';
import { TaskCard } from './TaskCard';
import { calculateTimeLevel } from '../utils/timeColor';
import {
  getTaskPriorityScore,
  sortTasksByPriorityAndUrgency,
  calculateTaskUrgencyInfo,
  getDistinctTasksCount,
} from '../utils/prioritySort';
import {
  Flame,
  Zap,
  CalendarCheck,
  Clock,
  ArrowRight,
  Users,
  AlertTriangle,
  Archive,
  Trash2,
  Plus,
  Settings2,
} from 'lucide-react';

interface EisenhowerMatrixViewProps {
  tasks: TaskItem[];
  allTags: CustomTag[];
  allBoards?: Board[];
  allPriorities?: CustomPriorityDefinition[];
  quadrantConfig?: QuadrantConfig;
  bgTone?: BackgroundTone;
  isMasterView?: boolean;
  onSelectTask: (task: TaskItem) => void;
  onStatusChange: (taskId: string, newStatus: TaskStatus) => void;
  onAddTaskToQuadrant: (quadrant: number) => void;
  onReclassifyTask?: (taskId: string, targetCellId: string) => void;
  onOpenQuadrantSettings?: () => void;
  searchQuery?: string;
  filterPriority?: string;
  filterType?: string;
  filterTag?: string;
  filterAssignee?: string;
  selectionMode?: boolean;
  selectedTaskIds?: Set<string>;
  onToggleSelectTask?: (taskId: string) => void;
  onToggleSelectMany?: (taskIds: string[], select: boolean) => void;
}

export interface Quadrant3x3Definition {
  id: string; // 'q1', 'q2', ...
  quadrantNumber: number; // 1 to 9
  scoreRange: string;
  pLevel: 'high' | 'medium' | 'low';
  uLevel: 'high' | 'medium' | 'low';
  rowTitle: string;
  colTitle: string;
  title: string;
  action: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  accentColor: string;
  borderColor: string;
  bgLight: string;
  badgeBg: string;
  badgeText: string;
}

export function getQuadrants3x3(config: QuadrantConfig = DEFAULT_QUADRANT_CONFIG): Quadrant3x3Definition[] {
  const q1Days = config.q1Days || 4;
  const q2EndText = config.q2UseNextSunday ? 'Sig. Domingo' : `${config.q2CustomDays || 7}d`;
  const q2EndFullText = config.q2UseNextSunday
    ? 'el Siguiente Domingo'
    : `${config.q2CustomDays || 7} días`;

  const q6EndText = config.q6UseNextSunday ? 'Sig. Domingo' : `${config.q6CustomDays || 7}d`;
  const q6EndFullText = config.q6UseNextSunday
    ? 'el Siguiente Domingo'
    : `${config.q6CustomDays || 7} días`;

  const q3End = config.q3DaysPostSunday || 15;
  const q4End = config.q4DaysPostSunday || 30;
  const q7End = config.q7DaysPostSunday || 15;
  const q8End = config.q8DaysPostSunday || 30;

  // Suffixes based on Sunday vs Fixed Days mode
  const q3Suffix = config.q2UseNextSunday ? ' post-Dom' : '';
  const q6Suffix = config.q6UseNextSunday ? ' post-Dom' : '';

  return [
    // Fila 1: Crisis & Ejecución Activa (Q1) + Arranque Inminente (Q2, Q3)
    {
      id: 'q1',
      quadrantNumber: 1,
      scoreRange: 'Vencidas / En proceso',
      pLevel: 'high',
      uLevel: 'high',
      rowTitle: 'Fila 1: Crisis & Ejecución Activa',
      colTitle: 'Columna 1: Urgencia Máxima',
      title: 'Q1: Vencidas y en proceso',
      action: 'Atender Ahora Mismo',
      subtitle: 'Vencidas o cuya hora de inicio ya haya pasado',
      icon: Flame,
      accentColor: 'text-rose-600',
      borderColor: 'border-rose-400',
      bgLight: 'bg-rose-50/70',
      badgeBg: 'bg-rose-600',
      badgeText: 'text-white',
    },
    {
      id: 'q2',
      quadrantNumber: 2,
      scoreRange: `< ${q1Days}d (Inicio)`,
      pLevel: 'high',
      uLevel: 'medium',
      rowTitle: 'Fila 1: Crisis & Ejecución Activa',
      colTitle: 'Columna 2: Inician Inmediato',
      title: `Q2: Inician en < ${q1Days}d`,
      action: 'Arranque Inminente',
      subtitle: `Inician en menos de ${q1Days} días`,
      icon: Zap,
      accentColor: 'text-amber-600',
      borderColor: 'border-amber-400',
      bgLight: 'bg-amber-50/70',
      badgeBg: 'bg-amber-600',
      badgeText: 'text-white',
    },
    {
      id: 'q3',
      quadrantNumber: 3,
      scoreRange: `${q1Days}d a ${q2EndText}`,
      pLevel: 'high',
      uLevel: 'low',
      rowTitle: 'Fila 1: Crisis & Ejecución Activa',
      colTitle: 'Columna 3: Inician Semana',
      title: `Q3: Desde ${q1Days}d hasta ${q2EndText}`,
      action: 'Completar Esta Semana',
      subtitle: `Inician entre ${q1Days} días y ${q2EndFullText}`,
      icon: CalendarCheck,
      accentColor: 'text-blue-600',
      borderColor: 'border-blue-300',
      bgLight: 'bg-blue-50/60',
      badgeBg: 'bg-blue-600',
      badgeText: 'text-white',
    },

    // Fila 2: Zona de Planificación Próxima (Q4, Q5, Q6)
    {
      id: 'q4',
      quadrantNumber: 4,
      scoreRange: `${q2EndText} a ${q3End}d`,
      pLevel: 'medium',
      uLevel: 'high',
      rowTitle: 'Fila 2: Planificación Próxima',
      colTitle: 'Columna 1: Quincena',
      title: `Q4: Desde ${q2EndText} hasta ${q3End}d${q3Suffix}`,
      action: 'Preparar Ejecución',
      subtitle: `Inician entre ${q2EndFullText} y ${q3End} días${q3Suffix}`,
      icon: Clock,
      accentColor: 'text-orange-600',
      borderColor: 'border-orange-300',
      bgLight: 'bg-orange-50/60',
      badgeBg: 'bg-orange-500',
      badgeText: 'text-white',
    },
    {
      id: 'q5',
      quadrantNumber: 5,
      scoreRange: `${q3End}d a ${q4End}d`,
      pLevel: 'medium',
      uLevel: 'medium',
      rowTitle: 'Fila 2: Planificación Próxima',
      colTitle: 'Columna 2: Mes Próximo',
      title: `Q5: Desde ${q3End}d hasta ${q4End}d${q3Suffix}`,
      action: 'Organizar Requisitos',
      subtitle: `Inician entre ${q3End}d y ${q4End} días${q3Suffix}`,
      icon: ArrowRight,
      accentColor: 'text-yellow-800',
      borderColor: 'border-yellow-300',
      bgLight: 'bg-yellow-50/60',
      badgeBg: 'bg-yellow-500',
      badgeText: 'text-white',
    },
    {
      id: 'q6',
      quadrantNumber: 6,
      scoreRange: `< ${q6EndText} (Plan)`,
      pLevel: 'medium',
      uLevel: 'low',
      rowTitle: 'Fila 2: Planificación Próxima',
      colTitle: 'Columna 3: Ventana Activa',
      title: `Q6: Ventana hasta ${q6EndText}`,
      action: 'Puerta de Entrada',
      subtitle: `Inician antes de ${q6EndFullText}`,
      icon: Users,
      accentColor: 'text-sky-600',
      borderColor: 'border-sky-300',
      bgLight: 'bg-sky-50/50',
      badgeBg: 'bg-sky-600',
      badgeText: 'text-white',
    },

    // Fila 3: Zona de Planificación y Backlog (Q7, Q8, Q9)
    {
      id: 'q7',
      quadrantNumber: 7,
      scoreRange: `${q6EndText} a ${q7End}d`,
      pLevel: 'low',
      uLevel: 'high',
      rowTitle: 'Fila 3: Planificación y Backlog',
      colTitle: 'Columna 1: Arranque Medio Plazo',
      title: `Q7: Desde ${q6EndText} hasta ${q7End}d${q6Suffix}`,
      action: 'Revisar Alcance',
      subtitle: `Inician entre ${q6EndFullText} y ${q7End} días${q6Suffix}`,
      icon: AlertTriangle,
      accentColor: 'text-stone-700',
      borderColor: 'border-stone-300',
      bgLight: 'bg-stone-100/60',
      badgeBg: 'bg-stone-700',
      badgeText: 'text-white',
    },
    {
      id: 'q8',
      quadrantNumber: 8,
      scoreRange: `${q7End}d a ${q8End}d`,
      pLevel: 'low',
      uLevel: 'medium',
      rowTitle: 'Fila 3: Planificación y Backlog',
      colTitle: 'Columna 2: En Espera',
      title: `Q8: Desde ${q7End}d hasta ${q8End}d${q6Suffix}`,
      action: 'Backlog en Cola',
      subtitle: `Inician entre ${q7End}d y ${q8End} días${q6Suffix}`,
      icon: Archive,
      accentColor: 'text-slate-600',
      borderColor: 'border-slate-300',
      bgLight: 'bg-slate-50/70',
      badgeBg: 'bg-slate-600',
      badgeText: 'text-white',
    },
    {
      id: 'q9',
      quadrantNumber: 9,
      scoreRange: `> ${q8End}d`,
      pLevel: 'low',
      uLevel: 'low',
      rowTitle: 'Fila 3: Planificación y Backlog',
      colTitle: 'Columna 3: Horizonte Lejano',
      title: `Q9: Más de ${q8End}d${q6Suffix}`,
      action: 'Planificación Lejana',
      subtitle: `Inician a más de ${q8End} días${q6Suffix}`,
      icon: Trash2,
      accentColor: 'text-slate-500',
      borderColor: 'border-slate-200',
      bgLight: 'bg-slate-50/40',
      badgeBg: 'bg-slate-400',
      badgeText: 'text-white',
    },
  ];
}

export interface RelativePriorityInfo {
  percentElapsed: number;
  priorityLevelNum: number;
  priorityCategory: 'high' | 'medium' | 'low';
  urgencyCategory: 'high' | 'medium' | 'low';
  score: number;
  quadrantNumber: number;
}

export function getRelativePriorityInfo(
  task: TaskItem,
  allPriorities?: CustomPriorityDefinition[],
  config: QuadrantConfig = DEFAULT_QUADRANT_CONFIG
): RelativePriorityInfo {
  return calculateTaskUrgencyInfo(task, allPriorities, Date.now(), config);
}

export const EisenhowerMatrixView: React.FC<EisenhowerMatrixViewProps> = ({
  tasks,
  allTags,
  allBoards,
  allPriorities,
  quadrantConfig = DEFAULT_QUADRANT_CONFIG,
  bgTone = 'cream',
  isMasterView,
  onSelectTask,
  onStatusChange,
  onAddTaskToQuadrant,
  onReclassifyTask,
  onOpenQuadrantSettings,
  searchQuery = '',
  filterPriority = 'all',
  filterType = 'all',
  filterTag = 'all',
  filterAssignee = 'all',
  selectionMode = false,
  selectedTaskIds,
  onToggleSelectTask,
  onToggleSelectMany,
}) => {
  const quadrants = useMemo(() => getQuadrants3x3(quadrantConfig), [quadrantConfig]);

  const boardById = useMemo(() => {
    const map = new Map<string, Board>();
    allBoards?.forEach((b) => map.set(b.id, b));
    return map;
  }, [allBoards]);

  const quadrantBgClass =
    bgTone === 'cream'
      ? 'bg-[#ede8db] dark:bg-slate-900'
      : bgTone === 'gray'
      ? 'bg-[#e7ecf2] dark:bg-slate-900'
      : 'bg-white dark:bg-slate-900';

  const iconBgClass =
    bgTone === 'cream'
      ? 'bg-[#e2dcce]'
      : bgTone === 'gray'
      ? 'bg-[#dbe1e9]'
      : 'bg-white';

  const emptyPlaceholderClass =
    bgTone === 'cream'
      ? 'border-[#ded8c8] bg-[#e2dcce]/40 text-amber-950/40'
      : bgTone === 'gray'
      ? 'border-[#d0d6df] bg-[#dbe1e9]/40 text-slate-500'
      : 'border-slate-200/80 bg-white/40 text-slate-400';

  // Filter active tasks and assign all 9 quadrants in a single pass
  const quadrantBuckets = useMemo(() => {
    const buckets = new Map<number, TaskItem[]>();
    for (let qNum = 1; qNum <= 9; qNum++) {
      buckets.set(qNum, []);
    }

    const q = searchQuery.trim().toLowerCase();
    const nowMs = Date.now();

    for (const t of tasks) {
      if (t.status === 'done') continue;

      if (q) {
        const matchTitle = (t.title || '').toLowerCase().includes(q);
        const matchDesc = (t.description || '').toLowerCase().includes(q);
        const matchAssignee = (t.assignee || '').toLowerCase().includes(q);
        const matchDep = (t.dependsOnPerson || '').toLowerCase().includes(q);
        const matchTags = Array.isArray(t.tags) && t.tags.some((tag) => (tag || '').toLowerCase().includes(q));
        if (!matchTitle && !matchDesc && !matchAssignee && !matchDep && !matchTags) continue;
      }

      if (filterPriority !== 'all' && t.priority !== filterPriority) continue;
      if (filterType !== 'all' && t.type !== filterType) continue;
      if (filterTag !== 'all' && (!Array.isArray(t.tags) || !t.tags.includes(filterTag))) continue;
      if (filterAssignee !== 'all') {
        const normalized = (t.assignee || '').trim();
        const dep = (t.dependsOnPerson || '').trim();
        if (filterAssignee === '__unassigned__') {
          if (normalized || dep) continue;
        } else if (normalized !== filterAssignee && dep !== filterAssignee) {
          continue;
        }
      }

      const info = calculateTaskUrgencyInfo(t, allPriorities, nowMs, quadrantConfig);
      const list = buckets.get(info.quadrantNumber);
      if (list) list.push(t);
    }

    const result = new Map<number, { tasks: TaskItem[]; distinctCount: number; totalCount: number }>();
    for (let qNum = 1; qNum <= 9; qNum++) {
      const sorted = sortTasksByPriorityAndUrgency(buckets.get(qNum) || [], allPriorities, nowMs, quadrantConfig);
      const counts = getDistinctTasksCount(sorted);
      result.set(qNum, { tasks: sorted, ...counts });
    }
    return result;
  }, [tasks, searchQuery, filterPriority, filterType, filterTag, filterAssignee, allPriorities, quadrantConfig]);

  const handleDragStart = (e: React.DragEvent, taskId: string) => {
    e.dataTransfer.setData('text/plain', taskId);
  };

  const handleDropOn3x3Cell = (e: React.DragEvent, cellId: string) => {
    e.preventDefault();
    const taskId = e.dataTransfer.getData('text/plain');
    if (taskId && onReclassifyTask) {
      onReclassifyTask(taskId, cellId);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  return (
    <div className="space-y-3">
      {/* 3x3 GRID CONTAINER */}
      <div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {quadrants.map((q) => {
            const bucket = quadrantBuckets.get(q.quadrantNumber);
            const cellTasks = bucket?.tasks || [];
            const distinctCount = bucket?.distinctCount || 0;
            const totalCount = bucket?.totalCount || 0;
            const IconComp = q.icon;

            return (
              <div
                key={q.id}
                onDragOver={handleDragOver}
                onDrop={(e) => handleDropOn3x3Cell(e, q.id)}
                className={`rounded-2xl border-2 ${q.borderColor} ${quadrantBgClass} p-2 sm:p-2.5 flex flex-col min-h-[60px] max-w-full resize-y overflow-auto transition-all shadow-2xs relative group`}
              >
                  {/* Cell Header */}
                <div className="flex items-center justify-between gap-2 mb-2 pb-2 border-b border-slate-200/80">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className={`p-1.5 rounded-xl ${iconBgClass} shadow-2xs shrink-0 ${q.accentColor}`}>
                      <IconComp className="w-4 h-4" />
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <h3 className="text-xs sm:text-sm font-black text-slate-900 truncate">
                        {q.title}
                      </h3>
                      <span
                        className={`inline-flex items-center text-[11px] font-black px-2 py-0.5 rounded-full ${q.badgeBg} ${q.badgeText} shadow-2xs shrink-0`}
                        title={
                          totalCount > distinctCount
                            ? `${distinctCount} tarea${distinctCount === 1 ? '' : 's'} distinta${distinctCount === 1 ? '' : 's'} (${totalCount} repeticiones en este cuadrante)`
                            : `${distinctCount} tarea${distinctCount === 1 ? '' : 's'} distinta${distinctCount === 1 ? '' : 's'}`
                        }
                      >
                        {distinctCount}
                      </span>
                    </div>
                  </div>
                  {selectionMode && cellTasks.length > 0 && onToggleSelectMany && (
                    (() => {
                      const allCellSelected = cellTasks.every((t) => selectedTaskIds?.has(t.id));
                      return (
                        <button
                          type="button"
                          onClick={() =>
                            onToggleSelectMany(
                              cellTasks.map((t) => t.id),
                              !allCellSelected
                            )
                          }
                          className={`shrink-0 px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                            allCellSelected
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white/90 text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {allCellSelected ? 'Quitar' : 'Selec. todo'}
                        </button>
                      );
                    })()
                  )}
                </div>

                {/* Task List */}
                <div className="space-y-1.5 flex-1 overflow-y-auto max-h-[420px] pr-0.5">
                  {cellTasks.length === 0 ? (
                    <div className={`h-32 flex flex-col items-center justify-center text-center p-3 border-2 border-dashed rounded-xl ${emptyPlaceholderClass}`}>
                      <IconComp className="w-6 h-6 mb-1 opacity-30 text-slate-400" />
                      <p className="text-[11px] font-bold text-slate-500">Sin tareas aquí</p>
                    </div>
                  ) : (
                    cellTasks.map((task) => (
                      <TaskCard
                        key={task.id}
                        task={task}
                        allTags={allTags}
                        allPriorities={allPriorities}
                        board={boardById.get(task.boardId)}
                        isMasterView={isMasterView}
                        showStatusArrows={false}
                        onSelect={onSelectTask}
                        onStatusChange={onStatusChange}
                        onDragStart={handleDragStart}
                        bgTone={bgTone}
                        selectionMode={selectionMode}
                        isSelected={Boolean(selectedTaskIds?.has(task.id))}
                        onToggleSelection={onToggleSelectTask}
                      />
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
