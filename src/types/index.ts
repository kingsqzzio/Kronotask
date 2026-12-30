export type TaskStatus = 'todo' | 'in_progress' | 'waiting' | 'in_review' | 'done';

export type TimeColorLevel = 'green' | 'blue' | 'yellow' | 'orange' | 'red' | 'black';

export type BackgroundTone = 'cream' | 'gray' | 'white';

export type RecurrenceUnit = 'hours' | 'days' | 'workdays' | 'weeks' | 'months' | 'years';

export interface RecurrenceRule {
  enabled: boolean;
  interval: number;
  unit: RecurrenceUnit;
  weekDays?: number[]; // [1, 2, 4, 5] (1=Monday, 2=Tuesday, 3=Wednesday, 4=Thursday, 5=Friday, 6=Saturday, 0=Sunday)
  byMonthDay?: number[]; // RFC 5545 BYMONTHDAY (1..31 or -31..-1)
  byMonth?: number[]; // RFC 5545 BYMONTH (1..12)
  bySetPos?: number[]; // RFC 5545 BYSETPOS (e.g. [-1] for last matching day in period)
  wkst?: number; // RFC 5545 WKST (0=SU .. 6=SA, defaults to 1=MO)
  excludedDates?: string[]; // Local YYYY-MM-DD EXDATE keys excluded from the rule
  nextTriggerDate?: string;
  endCondition?: 'never' | 'until_date' | 'count';
  repeatUntilDate?: string;
  repeatCount?: number;
  generateInstances?: boolean; // Whether to create all individual instances in the board/views up to the limit
}

export interface TaskAttachment {
  id: string;
  name: string;
  size: number;
  type: string;
  url: string;
  uploadedAt: string;
}

export interface TaskComment {
  id: string;
  authorName: string;
  authorEmail: string;
  authorAvatar?: string;
  content: string;
  createdAt: string;
  reactions?: Record<string, number>;
}

export interface CustomTag {
  id: string;
  name: string;
  color: string;
}

export type BuiltInToneId = 'crystal' | 'marimba' | 'focus' | 'urgent' | 'zen';

export interface NotificationToneSpec {
  mode: 'preset' | 'device' | 'silent';
  presetId?: BuiltInToneId;
  deviceUri?: string;
  deviceTitle?: string;
}

export interface TypeNotificationConfig {
  enabled: boolean;
  toneMode: 'inherit_default' | 'custom';
  tone?: NotificationToneSpec;
  leadMinutes?: number;
}

export interface TaskNotificationConfig {
  enabled: boolean;
  toneMode: 'inherit_type' | 'custom';
  tone?: NotificationToneSpec;
}

export interface CustomTypeDefinition {
  id: string;
  name: string;
  color: string;
  iconName?: string;
  notificationConfig?: TypeNotificationConfig;
}

export interface CustomPriorityDefinition {
  id: string;
  name: string;
  color: string;
  badgeBg: string;
  level: number; // 1 to 5
}

export interface Board {
  id: string;
  name: string;
  description?: string;
  color: string;
  icon?: string;
  createdAt: string;
  includeInMaster?: boolean; // Default true, whether tasks from this board are included in Master board
}

export interface TaskReminder {
  id: string;
  offsetMinutes: number;
  label: string;
  notified?: boolean;
}

export type ExternalCalendarSource = 'google' | 'microsoft' | 'ics';

export interface TaskItem {
  id: string;
  boardId: string; // e.g. 'board-work', 'board-uni', 'board-personal'
  title: string;
  description: string;
  status: TaskStatus;
  waitingSince?: string | null; // ISO string when entered 'waiting' status
  waitingDays?: number; // Días asignados en espera que se sumaron a la fecha de fin
  startDate: string; // ISO string
  endDate: string; // ISO string (deadline)
  completedAt?: string | null;
  completionOutcome?: 'completed' | 'missed' | null;
  priority: string; // matches CustomPriorityDefinition.id or name
  type: string; // matches CustomTypeDefinition.id or name
  tags: string[];
  assignee?: string;
  dependsOnPerson?: string;
  frictionPoints?: number; // Historial acumulativo de fricción (+5 cada vez que entra a 'waiting')
  recurrence?: RecurrenceRule;
  recurrenceSeriesId?: string; // Common series ID connecting all recurring occurrences
  recurrenceIndex?: number; // Current cycle number (1, 2, 3...)
  recurrenceTotal?: number; // Total number of cycles in the scheduled series
  attachments: TaskAttachment[];
  comments: TaskComment[];
  reminders: TaskReminder[];
  notificationConfig?: TaskNotificationConfig;
  externalSource?: ExternalCalendarSource;
  externalEventId?: string;
  externalCalendarId?: string;
  externalCalendarName?: string;
  meetingUrl?: string;
  isAllDay?: boolean;
  timezone?: string;
  isHolidayTask?: boolean;
  lastSyncedAt?: string;
  sharedSourceId?: string;
  sharedOriginTaskId?: string;
  sharedOriginBoardId?: string;
  sharedOriginBoardName?: string;
  sharedPermission?: SharedBoardPermission;
  sharedLocalCompleted?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SharedBoardPermission = 'view' | 'edit';
export type SharedBoardScope = 'board' | 'master';
export type SharedBoardSubscriptionTargetMode = 'single_board' | 'per_origin_board';

export interface SharedBoardConfig {
  shareId: string;
  ownerKey: string;
  ownerUid?: string;
  ownerName: string;
  scope: SharedBoardScope;
  sourceBoardId: string;
  sourceBoardName: string;
  permission: SharedBoardPermission;
  allowedEditorEmails?: string[];
  feedToken: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SharedTaskRecord {
  id: string;
  originBoardId: string;
  originBoardName: string;
  title: string;
  description: string;
  status: Exclude<TaskStatus, 'done'>;
  startDate: string;
  endDate: string;
  priority: string;
  type: string;
  tags: string[];
  assignee?: string;
  dependsOnPerson?: string;
  recurrence?: RecurrenceRule;
  recurrenceSeriesId?: string;
  recurrenceIndex?: number;
  recurrenceTotal?: number;
  isAllDay?: boolean;
  timezone?: string;
  meetingUrl?: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SharedBoardSubscription {
  shareId: string;
  title: string;
  ownerName?: string;
  scope: SharedBoardScope;
  permission: SharedBoardPermission;
  targetMode: SharedBoardSubscriptionTargetMode;
  targetBoardId: string;
  originBoardMap?: Record<string, string>;
  enabled: boolean;
  createdAt: string;
  lastSyncedAt?: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  role?: string;
  authProvider?: 'kings' | 'google' | 'local';
}

export interface LightThemeConfig {
  id: string;
  name: string;
  primaryColor: string;
  cardRadius: 'rounded-md' | 'rounded-lg' | 'rounded-xl' | 'rounded-2xl';
  density: 'compact' | 'normal' | 'comfortable';
  headerColor: string;
  accentBg: string;
}

export interface BiometricRecord {
  registered: boolean;
  credentialId?: string;
  userName?: string;
  registeredAt?: string;
  lastAuthenticated?: string;
}

export interface ComplianceMetrics {
  totalTasks: number;
  completedTasks: number;
  completedOnTime: number;
  completedLate: number;
  pendingOnTime: number;
  overdueTasks: number;
  evaluatedTasks: number;
  outOfDeadlineEvaluated: number;
  closedMissedTasks: number;
  activeOverdueTasks: number;
  complianceRate: number;
  averageCompletionHours: number;
}

export type ImportResolutionMode =
  | 'overwrite'
  | 'merge'
  | 'new_board'
  | 'multi_merge'
  | 'multi_overwrite'
  | 'multi_single_board';

export interface ImportBoardAction {
  mode: ImportResolutionMode;
  targetBoardId?: string;
  newBoardName?: string;
  board: Board;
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
    nationalHolidays?: NationalHolidaysConfig;
  };
  suffix?: string;
}

export interface QuadrantConfig {
  q1Days: number; // default 4
  q2UseNextSunday: boolean; // default true
  q2CustomDays: number; // default 7
  q3DaysPostSunday: number; // default 15
  q4DaysPostSunday: number; // default 30
  q6UseNextSunday: boolean; // default true
  q6CustomDays: number; // default 7
  q7DaysPostSunday: number; // default 15
  q8DaysPostSunday: number; // default 30
}

export const DEFAULT_QUADRANT_CONFIG: QuadrantConfig = {
  q1Days: 4,
  q2UseNextSunday: true,
  q2CustomDays: 7,
  q3DaysPostSunday: 15,
  q4DaysPostSunday: 30,
  q6UseNextSunday: true,
  q6CustomDays: 7,
  q7DaysPostSunday: 15,
  q8DaysPostSunday: 30,
};

export interface PlanningPeriodConfig {
  enabled: boolean;
  name?: string;
  startDate: string; // ISO string
  endDate: string; // ISO string
}

export const DEFAULT_PLANNING_PERIOD: PlanningPeriodConfig = {
  enabled: false,
  name: 'Plan Actual',
  startDate: '',
  endDate: '',
};

export type NotificationPeriodicity = 'daily' | 'weekdays' | 'weekly' | 'every_x_days' | 'disabled';

export interface NotificationScheduleConfig {
  enabled: boolean;
  periodicity: NotificationPeriodicity;
  time: string; // HH:mm, e.g. '09:00'
  weekDay: number; // 0 (Dom) - 6 (Sáb)
  intervalDays: number; // >= 2 when periodicity === 'every_x_days'
  includeIndividualTaskAlerts: boolean;
  defaultTone?: NotificationToneSpec;
}

export const DEFAULT_NOTIFICATION_SCHEDULE: NotificationScheduleConfig = {
  enabled: true,
  periodicity: 'daily',
  time: '09:00',
  weekDay: 1,
  intervalDays: 2,
  includeIndividualTaskAlerts: true,
  defaultTone: { mode: 'preset', presetId: 'crystal' },
};

export type IcsImportMode = 'merge' | 'overwrite_synced' | 'overwrite_board';

export interface IcsFeedSource {
  id: string;
  name: string;
  url?: string;
  boardId: string;
  enabled: boolean;
  importMode?: IcsImportMode;
  onlyFlaggedFollowUps?: boolean;
  autoPeriodicFollowUp?: boolean;
  lastSyncedAt?: string;
  eventCount?: number;
}

export interface CalendarSyncSettings {
  masterEnabled: boolean; // Default: false — user must opt in from Settings -> Sincronización con otras cuentas
  dailyAutoSyncTime: string; // '08:30'
  lastAutoSyncDate?: string; // Local YYYY-MM-DD
  lastManualSyncAt?: string; // ISO string
  lastSyncSummary?: string;
  syncDaysAhead: number;
  syncDaysBehind: number;
  dismissedEventIds?: string[];
  google: {
    enabled: boolean;
    boardId: string;
    accountEmail?: string;
    lastSyncedAt?: string;
  };
  ics: {
    enabled: boolean;
    feeds: IcsFeedSource[];
  };
}

export const DEFAULT_CALENDAR_SYNC_SETTINGS: CalendarSyncSettings = {
  masterEnabled: false,
  dailyAutoSyncTime: '08:30',
  syncDaysAhead: 30,
  syncDaysBehind: 1,
  dismissedEventIds: [],
  google: {
    enabled: false,
    boardId: 'board-teams',
  },
  ics: {
    enabled: false,
    feeds: [],
  },
};

export interface NationalHoliday {
  id: string;
  date: string; // YYYY-MM-DD
  name: string;
  recurringYearly?: boolean; // Si es true, se aplica todos los años en el mismo MM-DD
}

export interface NationalHolidaysConfig {
  enabled: boolean;
  autoShiftEnabled: boolean; // Si es true, tareas/recurrencias en feriado se mueven al siguiente día hábil
  showAsTasks?: boolean; // Si es true, cada feriado se muestra como tarea de todo el día para marcarlo como listo
  holidayTaskBoardId?: string; // Tablero donde se crean las tareas de feriado (visible también en Maestro)
  holidays: NationalHoliday[];
}

export const DEFAULT_NATIONAL_HOLIDAYS: NationalHolidaysConfig = {
  enabled: true,
  autoShiftEnabled: true,
  showAsTasks: true,
  holidays: [],
};

export interface CloudBackupSnapshot {
  id: string;
  createdAt: string;
  deviceInfo?: string;
  taskCount: number;
  completedTaskCount: number;
  boardCount: number;
  data: {
    tasks: TaskItem[];
    boards: Board[];
    tags: CustomTag[];
    customTypes?: CustomTypeDefinition[];
    customPriorities?: CustomPriorityDefinition[];
    quadrantConfig?: QuadrantConfig;
    theme?: LightThemeConfig;
    acceptedCollisions?: string[];
    bgTone?: BackgroundTone;
    planningPeriod?: PlanningPeriodConfig;
    notificationSchedule?: NotificationScheduleConfig;
    calendarSyncSettings?: CalendarSyncSettings;
    nationalHolidays?: NationalHolidaysConfig;
    sharedBoards?: SharedBoardConfig[];
    sharedSubscriptions?: SharedBoardSubscription[];
    currentBoardId?: string;
  };
}
