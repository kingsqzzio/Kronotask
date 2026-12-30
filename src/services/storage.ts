import {
  Board,
  CustomPriorityDefinition,
  CustomTag,
  CustomTypeDefinition,
  LightThemeConfig,
  TaskItem,
  QuadrantConfig,
  DEFAULT_QUADRANT_CONFIG,
  BackgroundTone,
  PlanningPeriodConfig,
  DEFAULT_PLANNING_PERIOD,
  NotificationScheduleConfig,
  DEFAULT_NOTIFICATION_SCHEDULE,
  CalendarSyncSettings,
  DEFAULT_CALENDAR_SYNC_SETTINGS,
  SharedBoardConfig,
  SharedBoardSubscription,
  NationalHolidaysConfig,
  DEFAULT_NATIONAL_HOLIDAYS,
} from '../types';
import { deduplicateTaskList } from '../utils/taskDeduplication';
import { sanitizeHolidaysConfig } from '../utils/holidays';

const STORAGE_BG_TONE_KEY = 'kronotask_bg_tone_v1';

export function loadBackgroundTone(): BackgroundTone {
  try {
    const raw = localStorage.getItem(STORAGE_BG_TONE_KEY);
    if (raw === 'cream' || raw === 'gray' || raw === 'white') {
      return raw;
    }
  } catch (e) {
    console.error(e);
  }
  return 'cream';
}

export function saveBackgroundTone(tone: BackgroundTone) {
  try {
    localStorage.setItem(STORAGE_BG_TONE_KEY, tone);
  } catch (e) {
    console.error(e);
  }
}

export const STORAGE_TASKS_KEY = 'kronotask_tasks_v5';
const STORAGE_TAGS_KEY = 'kronotask_tags_v5';
export const STORAGE_BOARDS_KEY = 'kronotask_boards_v5';
const STORAGE_TYPES_KEY = 'kronotask_types_v5';
const STORAGE_PRIORITIES_KEY = 'kronotask_priorities_v5';
const STORAGE_THEME_KEY = 'kronotask_theme_v5';

export const DEFAULT_BOARDS: Board[] = [
  {
    id: 'board-work',
    name: 'Principal',
    description: 'Tablero principal de tareas',
    color: '#2563eb',
    icon: 'Briefcase',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'board-teams',
    name: 'Teams',
    description: 'Reuniones y eventos sincronizados de Teams, Outlook y Google',
    color: '#4f46e5',
    icon: 'Users',
    createdAt: new Date().toISOString(),
    includeInMaster: true,
  },
];

export const DEFAULT_TAGS: CustomTag[] = [];

export const DEFAULT_TYPES: CustomTypeDefinition[] = [
  { id: 'tarea', name: 'Tarea', color: '#64748b' },
  { id: 'evento', name: 'Evento', color: '#8b5cf6', iconName: 'Calendar' },
  { id: 'caracteristica', name: 'Función', color: '#2563eb' },
  { id: 'bug', name: 'Bug / Error', color: '#e11d48' },
  { id: 'hito', name: 'Hito', color: '#7c3aed' },
  { id: 'mantenimiento', name: 'Mantenimiento', color: '#d97706' },
  { id: 'investigacion', name: 'Investigación', color: '#059669' },
];

export const DEFAULT_PRIORITIES: CustomPriorityDefinition[] = [
  { id: 'baja', name: 'Baja', color: '#64748b', badgeBg: 'bg-slate-100 text-slate-700', level: 1 },
  { id: 'media', name: 'Media', color: '#2563eb', badgeBg: 'bg-blue-50 text-blue-700', level: 2 },
  { id: 'alta', name: 'Alta', color: '#d97706', badgeBg: 'bg-amber-50 text-amber-800', level: 3 },
  { id: 'urgente', name: 'Urgente', color: '#ea580c', badgeBg: 'bg-orange-100 text-orange-900', level: 4 },
  { id: 'critica', name: 'Crítica', color: '#e11d48', badgeBg: 'bg-rose-100 text-rose-900 font-bold', level: 5 },
];

export const LIGHT_THEMES: LightThemeConfig[] = [
  {
    id: 'slate-blue',
    name: 'Azul Ejecutivo',
    primaryColor: 'blue',
    cardRadius: 'rounded-xl',
    density: 'normal',
    headerColor: 'bg-white/95 backdrop-blur-md border-b border-slate-200/80',
    accentBg: 'bg-slate-50',
  },
  {
    id: 'emerald-mint',
    name: 'Menta Fresca',
    primaryColor: 'emerald',
    cardRadius: 'rounded-2xl',
    density: 'comfortable',
    headerColor: 'bg-emerald-50/95 backdrop-blur-md border-b border-emerald-200/80',
    accentBg: 'bg-emerald-50/30',
  },
  {
    id: 'warm-amber',
    name: 'Ámbar Cálido',
    primaryColor: 'amber',
    cardRadius: 'rounded-lg',
    density: 'normal',
    headerColor: 'bg-amber-50/95 backdrop-blur-md border-b border-amber-200/80',
    accentBg: 'bg-amber-50/30',
  },
  {
    id: 'soft-violet',
    name: 'Lavanda Moderna',
    primaryColor: 'violet',
    cardRadius: 'rounded-xl',
    density: 'normal',
    headerColor: 'bg-violet-50/95 backdrop-blur-md border-b border-violet-200/80',
    accentBg: 'bg-violet-50/30',
  },
  {
    id: 'clean-minimal',
    name: 'Blanco Puro / Minimal',
    primaryColor: 'slate',
    cardRadius: 'rounded-lg',
    density: 'compact',
    headerColor: 'bg-white border-b border-stone-200',
    accentBg: 'bg-stone-50/50',
  },
];

export function getInitialTasks(): TaskItem[] {
  return [];
}

export function deduplicateStorageTasks(tasks: TaskItem[]): TaskItem[] {
  if (!Array.isArray(tasks) || tasks.length === 0) return [];
  return deduplicateTaskList(tasks).cleanTasks;
}

export function loadTasks(): TaskItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_TASKS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return deduplicateStorageTasks(parsed);
    }
  } catch (e) {
    console.error('Error loading tasks:', e);
  }
  return [];
}

export function saveTasks(tasks: TaskItem[], options?: { skipDeduplicate?: boolean }) {
  try {
    const clean = options?.skipDeduplicate ? tasks : deduplicateStorageTasks(tasks);
    localStorage.setItem(STORAGE_TASKS_KEY, JSON.stringify(clean));
  } catch (e) {
    console.error('Error saving tasks:', e);
  }
}

const STORAGE_TEAMS_BOARD_SEEDED_KEY = 'kronotask_teams_board_seeded_v1';

export function ensureTeamsBoardInList(boards: Board[]): Board[] {
  const hasTeams = boards.some(
    (b) => b.id === 'board-teams' || b.name.trim().toLowerCase() === 'teams'
  );
  if (hasTeams) return boards;
  return [
    ...boards,
    {
      id: 'board-teams',
      name: 'Teams',
      description: 'Reuniones y eventos sincronizados de Teams, Outlook y Google',
      color: '#4f46e5',
      icon: 'Users',
      createdAt: new Date().toISOString(),
      includeInMaster: true,
    },
  ];
}

export function loadBoards(): Board[] {
  try {
    const raw = localStorage.getItem(STORAGE_BOARDS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const seededFlag = localStorage.getItem(STORAGE_TEAMS_BOARD_SEEDED_KEY);
        if (!seededFlag) {
          const withTeams = ensureTeamsBoardInList(parsed);
          localStorage.setItem(STORAGE_TEAMS_BOARD_SEEDED_KEY, '1');
          if (withTeams.length !== parsed.length) {
            saveBoards(withTeams);
          }
          return withTeams;
        }
        return parsed;
      }
    }
  } catch (e) {
    console.error(e);
  }
  return DEFAULT_BOARDS;
}

export function saveBoards(boards: Board[]) {
  try {
    localStorage.setItem(STORAGE_BOARDS_KEY, JSON.stringify(boards));
  } catch (e) {
    console.error(e);
  }
}

const STORAGE_ACCEPTED_COLLISIONS_KEY = 'kronotask_accepted_collisions_v5';

export function loadCustomTypes(): CustomTypeDefinition[] {
  try {
    const raw = localStorage.getItem(STORAGE_TYPES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Ensure 'tarea' is at index 0 and always available
        const hasTarea = parsed.some(
          (t: CustomTypeDefinition) => t.id === 'tarea' || t.name?.toLowerCase() === 'tarea'
        );
        if (!hasTarea) {
          parsed.unshift({ id: 'tarea', name: 'Tarea', color: '#64748b' });
        }
        const tareaIdx = parsed.findIndex((t: CustomTypeDefinition) => t.id === 'tarea');
        if (tareaIdx > 0) {
          const [tItem] = parsed.splice(tareaIdx, 1);
          parsed.unshift(tItem);
        }

        // Ensure 'evento' type is also available
        const hasEvento = parsed.some(
          (t: CustomTypeDefinition) => t.id === 'evento' || t.name?.toLowerCase() === 'evento'
        );
        if (!hasEvento) {
          parsed.push({ id: 'evento', name: 'Evento', color: '#8b5cf6', iconName: 'Calendar' });
        }
        saveCustomTypes(parsed);
        return parsed;
      }
    }
  } catch (e) {
    console.error(e);
  }
  return DEFAULT_TYPES;
}

export function saveCustomTypes(types: CustomTypeDefinition[]) {
  try {
    localStorage.setItem(STORAGE_TYPES_KEY, JSON.stringify(types));
  } catch (e) {
    console.error(e);
  }
}

export function loadAcceptedCollisions(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_ACCEPTED_COLLISIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    console.error(e);
  }
  return [];
}

export function saveAcceptedCollisions(keys: string[]) {
  try {
    localStorage.setItem(STORAGE_ACCEPTED_COLLISIONS_KEY, JSON.stringify(keys));
  } catch (e) {
    console.error(e);
  }
}

export function loadCustomPriorities(): CustomPriorityDefinition[] {
  try {
    const raw = localStorage.getItem(STORAGE_PRIORITIES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch (e) {
    console.error(e);
  }
  return DEFAULT_PRIORITIES;
}

export function saveCustomPriorities(priorities: CustomPriorityDefinition[]) {
  try {
    localStorage.setItem(STORAGE_PRIORITIES_KEY, JSON.stringify(priorities));
  } catch (e) {
    console.error(e);
  }
}

export function loadTags(): CustomTag[] {
  try {
    const raw = localStorage.getItem(STORAGE_TAGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    console.error(e);
  }
  return DEFAULT_TAGS;
}

export function saveTags(tags: CustomTag[]) {
  try {
    localStorage.setItem(STORAGE_TAGS_KEY, JSON.stringify(tags));
  } catch (e) {
    console.error(e);
  }
}

export function loadTheme(): LightThemeConfig {
  try {
    const raw = localStorage.getItem(STORAGE_THEME_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.id) return parsed;
    }
  } catch (e) {
    console.error(e);
  }
  return LIGHT_THEMES[0];
}

export function saveTheme(theme: LightThemeConfig) {
  try {
    localStorage.setItem(STORAGE_THEME_KEY, JSON.stringify(theme));
  } catch (e) {
    console.error(e);
  }
}

const STORAGE_QUADRANT_CONFIG_KEY = 'kronotask_quadrant_config_v5';

export function loadQuadrantConfig(): QuadrantConfig {
  try {
    const raw = localStorage.getItem(STORAGE_QUADRANT_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.q1Days === 'number') {
        return {
          ...DEFAULT_QUADRANT_CONFIG,
          ...parsed,
        };
      }
    }
  } catch (e) {
    console.error('Error loading quadrant config:', e);
  }
  return DEFAULT_QUADRANT_CONFIG;
}

export function saveQuadrantConfig(config: QuadrantConfig) {
  try {
    localStorage.setItem(STORAGE_QUADRANT_CONFIG_KEY, JSON.stringify(config));
  } catch (e) {
    console.error('Error saving quadrant config:', e);
  }
}

const STORAGE_PLANNING_PERIOD_KEY = 'kronotask_planning_period_v1';

export function loadPlanningPeriod(): PlanningPeriodConfig {
  try {
    const raw = localStorage.getItem(STORAGE_PLANNING_PERIOD_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.enabled === 'boolean') {
        return {
          ...DEFAULT_PLANNING_PERIOD,
          ...parsed,
        };
      }
    }
  } catch (e) {
    console.error('Error loading planning period:', e);
  }
  return DEFAULT_PLANNING_PERIOD;
}

export function savePlanningPeriod(config: PlanningPeriodConfig) {
  try {
    localStorage.setItem(STORAGE_PLANNING_PERIOD_KEY, JSON.stringify(config));
  } catch (e) {
    console.error('Error saving planning period:', e);
  }
}

const STORAGE_NOTIFICATION_SCHEDULE_KEY = 'kronotask_notification_schedule_v1';

export function loadNotificationSchedule(): NotificationScheduleConfig {
  try {
    const raw = localStorage.getItem(STORAGE_NOTIFICATION_SCHEDULE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          ...DEFAULT_NOTIFICATION_SCHEDULE,
          ...parsed,
          defaultTone: parsed.defaultTone && parsed.defaultTone.mode
            ? parsed.defaultTone
            : DEFAULT_NOTIFICATION_SCHEDULE.defaultTone,
        };
      }
    }
  } catch (e) {
    console.error('Error loading notification schedule:', e);
  }
  return DEFAULT_NOTIFICATION_SCHEDULE;
}

export function saveNotificationSchedule(config: NotificationScheduleConfig) {
  try {
    localStorage.setItem(STORAGE_NOTIFICATION_SCHEDULE_KEY, JSON.stringify(config));
  } catch (e) {
    console.error('Error saving notification schedule:', e);
  }
}

const STORAGE_CALENDAR_SYNC_KEY = 'kronotask_calendar_sync_v1';

export function loadCalendarSyncSettings(): CalendarSyncSettings {
  try {
    const raw = localStorage.getItem(STORAGE_CALENDAR_SYNC_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          ...DEFAULT_CALENDAR_SYNC_SETTINGS,
          ...parsed,
          masterEnabled: Boolean(parsed.masterEnabled),
          google: {
            ...DEFAULT_CALENDAR_SYNC_SETTINGS.google,
            ...(parsed.google || {}),
            enabled: Boolean(parsed.google?.enabled),
          },
          ics: {
            ...DEFAULT_CALENDAR_SYNC_SETTINGS.ics,
            ...(parsed.ics || {}),
            enabled: Boolean(parsed.ics?.enabled),
            feeds: Array.isArray(parsed.ics?.feeds) ? parsed.ics.feeds : [],
          },
        };
      }
    }
  } catch (e) {
    console.error('Error loading calendar sync settings:', e);
  }
  return DEFAULT_CALENDAR_SYNC_SETTINGS;
}

export function saveCalendarSyncSettings(settings: CalendarSyncSettings) {
  try {
    localStorage.setItem(STORAGE_CALENDAR_SYNC_KEY, JSON.stringify(settings));
  } catch (e) {
    console.error('Error saving calendar sync settings:', e);
  }
}

const STORAGE_SHARED_BOARDS_KEY = 'kronotask_shared_boards_v1';
const STORAGE_SHARED_SUBSCRIPTIONS_KEY = 'kronotask_shared_subscriptions_v1';

export function loadSharedBoards(): SharedBoardConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_SHARED_BOARDS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    console.error('Error loading shared boards:', e);
  }
  return [];
}

export function saveSharedBoards(sharedBoards: SharedBoardConfig[]) {
  try {
    localStorage.setItem(STORAGE_SHARED_BOARDS_KEY, JSON.stringify(sharedBoards));
  } catch (e) {
    console.error('Error saving shared boards:', e);
  }
}

export function loadSharedSubscriptions(): SharedBoardSubscription[] {
  try {
    const raw = localStorage.getItem(STORAGE_SHARED_SUBSCRIPTIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    console.error('Error loading shared subscriptions:', e);
  }
  return [];
}

export function saveSharedSubscriptions(subs: SharedBoardSubscription[]) {
  try {
    localStorage.setItem(STORAGE_SHARED_SUBSCRIPTIONS_KEY, JSON.stringify(subs));
  } catch (e) {
    console.error('Error saving shared subscriptions:', e);
  }
}

const STORAGE_NATIONAL_HOLIDAYS_KEY = 'kronotask_national_holidays_v1';

export function loadNationalHolidays(): NationalHolidaysConfig {
  try {
    const raw = localStorage.getItem(STORAGE_NATIONAL_HOLIDAYS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return sanitizeHolidaysConfig(parsed);
    }
  } catch (e) {
    console.error('Error loading national holidays:', e);
  }
  return { ...DEFAULT_NATIONAL_HOLIDAYS, holidays: [] };
}

export function saveNationalHolidays(config: NationalHolidaysConfig) {
  try {
    localStorage.setItem(
      STORAGE_NATIONAL_HOLIDAYS_KEY,
      JSON.stringify(sanitizeHolidaysConfig(config))
    );
  } catch (e) {
    console.error('Error saving national holidays:', e);
  }
}

