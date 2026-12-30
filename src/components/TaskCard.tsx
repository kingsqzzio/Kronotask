import React from 'react';
import { TaskItem, CustomTag, Board, BackgroundTone, CustomPriorityDefinition } from '../types';
import { calculateTimeLevel } from '../utils/timeColor';
import { calculateTaskUrgencyInfo, getQuadrantStyle } from '../utils/prioritySort';
import { formatRecurrenceLabel } from '../utils/recurrence';
import { PriorityIcon } from './PriorityIcon';
import { formatShortDateWithDayInitial } from '../utils/dateFormat';
import { isHolidayTask } from '../utils/holidays';
import {
  Check,
  CheckCircle2,
  Paperclip,
  Repeat,
  User,
  Users,
  XCircle,
} from 'lucide-react';
import { soundService } from '../services/notifications';

const formatCardDate = (dateStr?: string | null): string => {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '';
    const hasTime = d.getHours() !== 0 || d.getMinutes() !== 0;
    return formatShortDateWithDayInitial(d, {
      includeTime: hasTime,
      includeYearIfDifferent: true,
    });
  } catch {
    return '';
  }
};

const formatFullDateTime = (dateStr?: string | null): string => {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString('es-ES', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
};

interface TaskCardProps {
  task: TaskItem;
  allTags: CustomTag[];
  allPriorities?: CustomPriorityDefinition[];
  board?: Board;
  isMasterView?: boolean;
  showStatusArrows?: boolean;
  onSelect: (task: TaskItem) => void;
  onStatusChange: (taskId: string, newStatus: TaskItem['status']) => void;
  onDragStart?: (e: React.DragEvent, taskId: string) => void;
  bgTone?: BackgroundTone;
  selectionMode?: boolean;
  isSelected?: boolean;
  onToggleSelection?: (taskId: string) => void;
}

const TaskCardInner: React.FC<TaskCardProps> = ({
  task,
  allTags,
  allPriorities,
  board,
  isMasterView,
  showStatusArrows = true,
  onSelect,
  onStatusChange,
  onDragStart,
  bgTone = 'cream',
  selectionMode = false,
  isSelected = false,
  onToggleSelection,
}) => {
  const isDone = task.status === 'done';
  const isMissed = isDone && task.completionOutcome === 'missed';
  const isWaiting = task.status === 'waiting';
  const timeCalc = calculateTimeLevel(task.startDate, task.endDate, Date.now(), isDone, task.completionOutcome);
  const urgencyInfo = calculateTaskUrgencyInfo(task, undefined, Date.now());
  const isBlack = !isDone && timeCalc.level === 'black';

  // Calculate 4-day waiting remaining time if applicable
  let waitingRemainingText = '';
  if (isWaiting && task.waitingSince) {
    const elapsedMs = Date.now() - new Date(task.waitingSince).getTime();
    const fourDaysMs = 4 * 24 * 60 * 60 * 1000;
    const remainingWaitingMs = Math.max(0, fourDaysMs - elapsedMs);
    const hoursLeft = Math.floor(remainingWaitingMs / (1000 * 60 * 60));
    const daysLeft = Math.floor(hoursLeft / 24);
    const remHours = hoursLeft % 24;
    waitingRemainingText = `${daysLeft}d ${remHours}h`;
  }

  const handleComplete = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isDone) {
      soundService.playChime('complete');
      void import('canvas-confetti')
        .then(({ default: fireConfetti }) => {
          fireConfetti({
            particleCount: 40,
            spread: 50,
            origin: { y: 0.7 },
          });
        })
        .catch(() => {
          // ignore confetti load errors
        });
      onStatusChange(task.id, 'done');
    } else {
      onStatusChange(task.id, 'todo');
    }
  };

  // Las tarjetas adaptan su fondo al tono elegido (Cremita, Gris o Blanco) para evitar el brillo escandaloso
  const getCardColorClass = () => {
    const qStyle = getQuadrantStyle(urgencyInfo.quadrantNumber);

    if (isDone) {
      if (isMissed) {
        return 'border-l-4 border-l-rose-600 border-rose-300 bg-rose-50/70 text-rose-900 opacity-80';
      }
      if (bgTone === 'cream') {
        return 'border-l-4 border-l-slate-400 border-[#dedad0] bg-[#efebe1]/70 text-slate-500 opacity-70';
      }
      if (bgTone === 'gray') {
        return 'border-l-4 border-l-slate-400 border-[#d2d7de] bg-[#e4e8ee]/70 text-slate-500 opacity-70';
      }
      return 'border-l-4 border-l-slate-400 border-slate-200 bg-slate-50 text-slate-500 opacity-70';
    }

    if (bgTone === 'cream') {
      return `border-l-4 ${qStyle.borderLeft} border-[#ded9cb] bg-[#faf7ef] hover:bg-[#f3efe2] text-slate-900 shadow-2xs hover:shadow-xs`;
    }

    if (bgTone === 'gray') {
      return `border-l-4 ${qStyle.borderLeft} border-[#d6dbe2] bg-[#f5f7fa] hover:bg-[#ebeef3] text-slate-900 shadow-2xs hover:shadow-xs`;
    }

    return `border-l-4 ${qStyle.borderLeft} border-slate-200/90 bg-white hover:bg-slate-50/80 text-slate-900 shadow-2xs hover:shadow-xs`;
  };

  const criticidadClass =
    bgTone === 'cream'
      ? 'bg-[#ece7da] text-amber-950 border-[#ddd8cb]'
      : bgTone === 'gray'
      ? 'bg-[#e2e7ed] text-slate-800 border-[#d2d7de]'
      : 'bg-slate-100 text-slate-700 border-slate-200/80';

  const dateBadgeClass =
    bgTone === 'cream'
      ? 'bg-[#ede8db] text-amber-950/80 border-[#ded8c8]'
      : bgTone === 'gray'
      ? 'bg-[#e2e7ed] text-slate-800 border-[#d2d7de]'
      : 'bg-slate-100 text-slate-700 border-slate-200/80';

  const arrowBtnHover =
    bgTone === 'cream'
      ? 'hover:bg-[#eae5d8] text-amber-900/60 hover:text-amber-950'
      : bgTone === 'gray'
      ? 'hover:bg-[#dce1e7] text-slate-600 hover:text-slate-900'
      : 'hover:bg-slate-100 text-slate-400 hover:text-slate-800';

  return (
    <div
      draggable={!selectionMode}
      onDragStart={(e) => {
        if (selectionMode) return;
        if (onDragStart) onDragStart(e, task.id);
      }}
      onClick={() => {
        if (selectionMode && onToggleSelection) {
          onToggleSelection(task.id);
          return;
        }
        onSelect(task);
      }}
      className={`group relative rounded-lg border px-2 py-1 transition-all duration-150 hover:shadow-2xs cursor-pointer select-none active:scale-[0.99] animate-in fade-in duration-200 ${getCardColorClass()} ${
        selectionMode && isSelected
          ? 'ring-2 ring-blue-600 border-blue-500 bg-blue-50/70'
          : ''
      }`}
      title={
        selectionMode
          ? isSelected
            ? 'Toca para deseleccionar'
            : 'Toca para seleccionar'
          : 'Toca para ver o editar la información completa'
      }
    >
      {/* Fila 1 (Arriba): Checkbox + Nombre Completo de la Tarea + Fecha Inicio */}
      <div className="flex items-center gap-1.5 min-w-0">
        {selectionMode ? (
          <span
            aria-hidden="true"
            className={`shrink-0 w-4 h-4 rounded border flex items-center justify-center transition-colors ${
              isSelected
                ? 'bg-blue-600 border-blue-600 text-white'
                : 'bg-white border-slate-300 text-transparent'
            }`}
          >
            <Check className="w-3 h-3 stroke-[3]" />
          </span>
        ) : (
          <button
            type="button"
            onClick={handleComplete}
            className={`shrink-0 p-0 transition-colors cursor-pointer ${
              isMissed
                ? 'text-rose-600 hover:text-rose-700'
                : isDone
                ? 'text-emerald-600 hover:text-emerald-700'
                : 'text-slate-300 hover:text-emerald-600'
            }`}
            title={isDone ? (isMissed ? 'No Cumplida (Vencida). Clic para reabrir.' : 'Completada. Clic para reabrir.') : 'Marcar como completada'}
          >
            {isMissed ? <XCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
          </button>
        )}

        <h3
          className={`text-xs font-bold leading-tight break-words flex-1 min-w-0 ${
            isMissed
              ? 'line-through text-rose-600/80 font-medium'
              : isDone
              ? 'line-through text-slate-400 font-normal'
              : 'text-slate-900 group-hover:text-blue-700'
          }`}
        >
          {task.title}
        </h3>

        {isMissed && (
          <span className="inline-flex items-center px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 font-bold text-[9px] border border-rose-300 shrink-0">
            No Cumplida
          </span>
        )}

        {/* Fecha de Inicio al lado del nombre */}
        {task.startDate && (
          <span
            className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded font-semibold text-[10px] leading-tight border shrink-0 ${dateBadgeClass}`}
            title={`Fecha de inicio: ${formatFullDateTime(task.startDate)}`}
          >
            <span className="opacity-60 font-normal">Ini:</span>
            <span>{formatCardDate(task.startDate)}</span>
          </span>
        )}

        {task.recurrenceSeriesId && task.recurrenceIndex ? (
          <span
            className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-indigo-50 text-indigo-700 font-extrabold text-[9px] border border-indigo-200 shrink-0"
            title={`Periodicidad: Ciclo ${task.recurrenceIndex}${task.recurrenceTotal ? ` de ${task.recurrenceTotal}` : ''}`}
          >
            <Repeat className="w-2.5 h-2.5" />
            <span>{task.recurrenceIndex}{task.recurrenceTotal ? `/${task.recurrenceTotal}` : ''}</span>
          </span>
        ) : task.recurrence?.enabled ? (
          <span
            className="inline-flex items-center px-1 py-0.2 rounded bg-indigo-50 text-indigo-700 text-[9px] border border-indigo-200 shrink-0"
            title="Tarea periódica"
          >
            <Repeat className="w-2.5 h-2.5" />
          </span>
        ) : null}

        {isHolidayTask(task) && (
          <span
            className="text-[9px] font-bold px-1 py-0.2 rounded bg-rose-50 text-rose-700 border border-rose-200/80 shrink-0"
            title="Feriado nacional (puedes marcarlo como listo)"
          >
            Feriado
          </span>
        )}

        {task.sharedSourceId && (
          <span
            className="text-[9px] font-bold px-1 py-0.2 rounded bg-blue-50 text-blue-700 border border-blue-200/80 shrink-0"
            title={`Compartida (${task.sharedPermission === 'edit' ? 'Edición' : 'Solo ver'})${task.sharedOriginBoardName ? ` · ${task.sharedOriginBoardName}` : ''}`}
          >
            Compartida
          </span>
        )}

        {task.externalSource && (
          <span
            className="text-[9px] font-bold px-1 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/80 shrink-0"
            title={`Sincronizado desde ${task.externalCalendarName || task.externalSource}`}
          >
            {task.externalSource === 'microsoft'
              ? task.externalCalendarName?.toLowerCase().includes('teams')
                ? 'Teams'
                : 'Outlook'
              : task.externalSource === 'google'
              ? 'Google'
              : 'ICS'}
          </span>
        )}

        {task.attachments.length > 0 && (
          <span className="flex items-center gap-0.5 text-slate-400 shrink-0" title="Archivos adjuntos">
            <Paperclip className="w-3 h-3" />
            <span className="text-[10px] font-bold">{task.attachments.length}</span>
          </span>
        )}
      </div>

      {/* Fila 2 (Abajo): Tiempo/Fecha Fin a la izquierda + Tablero y Prioridad alineados a la derecha */}
      <div className="flex items-center justify-between gap-1.5 mt-0.5 min-w-0">
        {/* 1. Tiempo Queda / Inicia con Horas y Minutos + Fecha Fin */}
        <span
          className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded font-extrabold text-[10px] leading-tight min-w-0 truncate ${timeCalc.badgeBg}`}
          title={`Nivel ${timeCalc.label}: ${timeCalc.remainingText}${task.endDate ? ` | Fecha fin (entrega): ${formatFullDateTime(task.endDate)}` : ''}`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              timeCalc.isOverdue && !isDone
                ? 'bg-amber-400 animate-ping'
                : timeCalc.level === 'red'
                ? 'bg-rose-500 animate-pulse'
                : 'bg-current'
            }`}
          />
          <span className="truncate">{timeCalc.remainingText}</span>
          {task.endDate && (
            <span className="opacity-80 font-semibold border-l border-current/30 pl-1 shrink-0">
              Fin: {formatCardDate(task.endDate)}
            </span>
          )}
        </span>

        {/* 2. Tablero / Etiqueta, Prioridad y Flechas (alineados a la derecha) */}
        <div className="flex items-center gap-1 shrink-0 ml-auto">
          {board ? (
            <span
              className="inline-flex items-center px-1.5 py-0.2 rounded text-white font-bold text-[10px] leading-tight shrink-0 shadow-2xs max-w-[85px]"
              style={{ backgroundColor: board.color || '#3b82f6' }}
              title={`Tablero: ${board.name}`}
            >
              <span className="truncate">{board.name}</span>
            </span>
          ) : task.tags && task.tags.length > 0 ? (
            <span
              className="inline-flex items-center px-1.5 py-0.2 rounded bg-blue-100/80 text-blue-800 font-bold text-[10px] leading-tight shrink-0 max-w-[80px]"
              title={`Etiqueta: ${task.tags[0]}`}
            >
              <span className="truncate">#{task.tags[0]}</span>
            </span>
          ) : null}

          <span
            className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded border shrink-0 ${criticidadClass}`}
            title={`Prioridad: ${task.priority}`}
            aria-label={`Prioridad: ${task.priority}`}
          >
            <PriorityIcon priorityId={task.priority} priorities={allPriorities} className="w-3 h-3 shrink-0" />
          </span>
        </div>
      </div>

      {(task.assignee?.trim() || task.dependsOnPerson?.trim()) && (
        <div className="flex items-center flex-wrap gap-x-2.5 gap-y-0.5 mt-0.5 min-w-0 text-[10px] font-semibold">
          {task.assignee?.trim() && (
            <div
              className="flex items-center gap-1 min-w-0 text-slate-600"
              title={`Asignado a: ${task.assignee}`}
            >
              <User className="w-3 h-3 text-slate-400 shrink-0" />
              <span className="truncate">{task.assignee}</span>
            </div>
          )}
          {task.dependsOnPerson?.trim() && (
            <div
              className="flex items-center gap-1 min-w-0 text-amber-700"
              title={`Depende de: ${task.dependsOnPerson}`}
            >
              <Users className="w-3 h-3 text-amber-500 shrink-0" />
              <span className="truncate">Dep: {task.dependsOnPerson}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const TaskCard = React.memo(TaskCardInner);
