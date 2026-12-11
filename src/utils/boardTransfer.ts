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
 * Encodes a single board or ALL boards into a robust UTF-8 Base64 string.
 */
export function exportBoardToBase64(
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
      exportedAt: new Date().toISOString(),
      board: { ...board },
      tasks: boardTasks,
      tags: allTags,
      types: allTypes,
      priorities: allPriorities,
    };
  }

  const jsonStr = JSON.stringify(pkg);
  const bytes = new TextEncoder().encode(jsonStr);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Parses and validates an incoming Base64 string into a BoardExportPackage.
 */
export function parseBoardFromBase64(base64Str: string): BoardExportPackage {
  const clean = base64Str.trim().replace(/\s+/g, '');
  if (!clean) {
    throw new Error('El texto proporcionado está vacío.');
  }

  try {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const jsonStr = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(jsonStr) as BoardExportPackage;

    if (!parsed || (!parsed.board && !parsed.boards) || !Array.isArray(parsed.tasks)) {
      throw new Error('El contenido decodificado no contiene una estructura de tablero válida.');
    }

    // Normalization if single board
    if (parsed.board && !parsed.boards) {
      parsed.boards = [parsed.board];
    }

    return parsed;
  } catch (e: any) {
    throw new Error(`No se pudo decodificar el código Base64: ${e.message}`);
  }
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
      calendarName: options?.customCalendarName || 'KronoTask Respaldo Completo',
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
    calendarName: options?.customCalendarName || `KronoTask · ${board.name}`,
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
 * Parses either a standard .ics file/content (including KronoTask full backups with completed tasks)
 * or a legacy .kronotask Base64 string.
 */
export function parseBoardFromIcsOrBase64(rawInput: string): BoardExportPackage {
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

  return parseBoardFromBase64(clean);
}

