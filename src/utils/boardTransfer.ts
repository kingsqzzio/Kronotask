import {
  Board,
  TaskItem,
  CustomTag,
  CustomTypeDefinition,
  CustomPriorityDefinition,
  QuadrantConfig,
  LightThemeConfig,
  BackgroundTone,
  PlanningPeriodConfig,
  NotificationScheduleConfig,
  CalendarSyncSettings,
} from '../types';
import { exportTasksToIcs, parseIcsToFullBackupPackage } from './icsParser';

export interface BoardExportPackage {
  format: 'kronotask-board-v1' | 'kronotask-multi-v1';
  app?: 'chronotask';
  exportedAt: string;
  board?: Board;
  boards?: Board[];
  tasks: TaskItem[];
  tags?: CustomTag[];
  types?: CustomTypeDefinition[];
  priorities?: CustomPriorityDefinition[];
  extraConfig?: {
    quadrantConfig?: QuadrantConfig;
    theme?: LightThemeConfig;
    bgTone?: BackgroundTone;
    acceptedCollisions?: string[];
    planningPeriod?: PlanningPeriodConfig;
    notificationSchedule?: NotificationScheduleConfig;
    calendarSyncSettings?: CalendarSyncSettings;
  };
}

/**
 * Exports a single board or ALL boards into the custom ChronoTask JSON package (.chronotask).
 */
export function exportBoardToChronoTaskFile(
  board: Board | 'all',
  allBoards: Board[],
  allTasks: TaskItem[],
  allTags?: CustomTag[],
  allTypes?: CustomTypeDefinition[],
  allPriorities?: CustomPriorityDefinition[],
  extraConfig?: BoardExportPackage['extraConfig']
): string {
  let pkg: BoardExportPackage;

  if (board === 'all') {
    pkg = {
      format: 'kronotask-multi-v1',
      app: 'chronotask',
      exportedAt: new Date().toISOString(),
      boards: allBoards,
      tasks: allTasks,
      tags: allTags,
      types: allTypes,
      priorities: allPriorities,
      extraConfig,
    };
  } else {
    const boardTasks = allTasks.filter(
      (t) => t.boardId === board.id || (!t.boardId && board.id === 'board-work')
    );
    pkg = {
      format: 'kronotask-board-v1',
      app: 'chronotask',
      exportedAt: new Date().toISOString(),
      board: { ...board },
      boards: [{ ...board }],
      tasks: boardTasks,
      tags: allTags,
      types: allTypes,
      priorities: allPriorities,
      extraConfig,
    };
  }

  return JSON.stringify(pkg, null, 2);
}

/**
 * Triggers browser download for a custom .chronotask backup file.
 */
export function triggerChronoTaskDownload(jsonContent: string, filename: string): void {
  const lower = filename.toLowerCase();
  const safeName =
    lower.endsWith('.chronotask') || lower.endsWith('.kronotask')
      ? filename
      : `${filename}.chronotask`;
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Exports a single board or ALL boards (including completed tasks, all boards, dates, and settings)
 * into a standard RFC 5545 .ics backup compatible with external calendars and lossless KronoTask restore.
 */
export function exportBoardToIcs(
  board: Board | 'all',
  allBoards: Board[],
  allTasks: TaskItem[],
  allTags?: CustomTag[],
  allTypes?: CustomTypeDefinition[],
  allPriorities?: CustomPriorityDefinition[],
  extraConfig?: BoardExportPackage['extraConfig'],
  options?: { includeCompleted?: boolean; customCalendarName?: string }
): string {
  const includeCompleted = options?.includeCompleted !== false;
  if (board === 'all') {
    return exportTasksToIcs(allTasks, {
      calendarName: options?.customCalendarName || 'ChronoTask Respaldo Completo',
      includeCompleted,
      scope: 'backup',
      boards: allBoards,
      tags: allTags,
      types: allTypes,
      priorities: allPriorities,
      extraConfig: extraConfig as Record<string, unknown>,
    });
  }

  const boardTasks = allTasks.filter(
    (t) => t.boardId === board.id || (!t.boardId && board.id === 'board-work')
  );
  return exportTasksToIcs(boardTasks, {
    calendarName: options?.customCalendarName || `ChronoTask · ${board.name}`,
    includeCompleted,
    scope: 'board',
    boards: [board],
    tags: allTags,
    types: allTypes,
    priorities: allPriorities,
    extraConfig: extraConfig as Record<string, unknown>,
  });
}

/**
 * Parses either a standard .ics file/content (full backup or external calendar)
 * or a custom ChronoTask (.chronotask / .kronotask / JSON) backup package.
 */
export function parseBoardFromFileContent(rawInput: string): BoardExportPackage {
  const clean = rawInput.trim();
  if (!clean) {
    throw new Error('El contenido proporcionado está vacío.');
  }

  if (clean.includes('BEGIN:VCALENDAR') || clean.includes('BEGIN:VEVENT')) {
    const parsedIcs = parseIcsToFullBackupPackage(clean);
    return {
      format: parsedIcs.format,
      exportedAt: parsedIcs.exportedAt,
      board: parsedIcs.board,
      boards: parsedIcs.boards,
      tasks: parsedIcs.tasks,
      tags: parsedIcs.tags,
      types: parsedIcs.types,
      priorities: parsedIcs.priorities,
      extraConfig: parsedIcs.extraConfig as BoardExportPackage['extraConfig'],
    };
  }

  if (clean.startsWith('{')) {
    try {
      const parsed = JSON.parse(clean) as BoardExportPackage;
      if (!parsed || (!parsed.board && !parsed.boards) || !Array.isArray(parsed.tasks)) {
        throw new Error('El archivo .chronotask no contiene una estructura de tableros y tareas válida.');
      }
      if (parsed.board && !parsed.boards) {
        parsed.boards = [parsed.board];
      }
      if (!parsed.board && parsed.boards && parsed.boards.length > 0) {
        parsed.board = parsed.boards[0];
      }
      return parsed;
    } catch (e: any) {
      throw new Error(`No se pudo leer el archivo .chronotask: ${e.message}`);
    }
  }

  throw new Error(
    'Formato no compatible. Utiliza un archivo .ics estándar o un respaldo personalizado .chronotask.'
  );
}
