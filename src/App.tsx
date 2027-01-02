/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, useState, useEffect, useRef, useMemo } from 'react';
import {
  TaskItem,
  TaskStatus,
  CustomTag,
  LightThemeConfig,
  UserProfile,
  TimeColorLevel,
  Board,
  CustomTypeDefinition,
  CustomPriorityDefinition,
  QuadrantConfig,
  BackgroundTone,
  CloudBackupSnapshot,
  PlanningPeriodConfig,
  NotificationScheduleConfig,
  TaskNotificationConfig,
  CalendarSyncSettings,
  NationalHolidaysConfig,
  SharedBoardConfig,
  SharedBoardPermission,
  SharedBoardSubscription,
  SharedTaskRecord,
} from './types';
import {
  STORAGE_TASKS_KEY,
  STORAGE_BOARDS_KEY,
  loadTasks,
  saveTasks,
  loadTags,
  saveTags,
  loadBoards,
  saveBoards,
  loadCustomTypes,
  saveCustomTypes,
  loadCustomPriorities,
  saveCustomPriorities,
  loadTheme,
  saveTheme,
  loadAcceptedCollisions,
  saveAcceptedCollisions,
  loadQuadrantConfig,
  saveQuadrantConfig,
  loadBackgroundTone,
  saveBackgroundTone,
  loadPlanningPeriod,
  savePlanningPeriod,
  loadNationalHolidays,
  saveNationalHolidays,
  loadNotificationSchedule,
  saveNotificationSchedule,
  loadCalendarSyncSettings,
  saveCalendarSyncSettings,
  loadSharedBoards,
  saveSharedBoards,
  loadSharedSubscriptions,
  saveSharedSubscriptions,
} from './services/storage';
import {
  buildHolidayTaskSyncPlan,
  isHolidayTask,
  isIcsTask,
  sanitizeHolidaysConfig,
  setActiveHolidaysConfig,
  shiftTaskDatesOutOfHoliday,
} from './utils/holidays';
import {
  applyCalendarImportWithMode,
  ExternalCalendarEvent,
  getLocalDateKey,
  isPastDailyScheduleTime,
  MissingCalendarPeriodicPrompt,
  parseLocalIcsFileToEvents,
  previewRemoteIcsFeed,
  resolveTeamsBoardId,
  runCalendarSyncAllEnabled,
  upsertCalendarEventsIntoTasks,
} from './services/calendarSync';
import { getCoreExternalEventId } from './utils/taskDeduplication';
import { parseIcsContentDetailed } from './utils/icsParser';
import { deduplicateTaskList } from './utils/taskDeduplication';
import {
  extractShareIdFromInput,
  filterTasksForSharedConfig,
  generateFeedToken,
  generateShareId,
  mergeCollaboratorEditsIntoOwnerTasks,
  mergeIncomingSharedTasks,
  toSharedTaskRecord,
} from './services/sharedBoards';
import { Capacitor } from '@capacitor/core';
import {
  initAuth,
  googleSignIn,
  logout,
  getStoredUserProfile,
  saveStoredUserProfile,
  getCanonicalUserKey,
  subscribeToFirestoreQuotaErrors,
  clearFirestoreQuotaPause,
} from './services/firebase';
import {
  CloudProviderMode,
  MigrationSummary,
  backupCurrentStateToFirebaseDrp,
  bootstrapSupabaseConfig,
  clearSupabaseSession,
  deleteBackupUnified,
  deleteSingleTaskUnified,
  fetchCloudBackupsListUnified,
  fetchSharedBoardPreviewUnified,
  getSavedCloudProviderPreference,
  isDrpOwnerAccount,
  isSupabaseConfigured,
  migrateAllFirebaseDataToSupabase,
  refreshCloudTasksSnapshotUnified,
  replaceCloudRealtimeStateWithSnapshotUnified,
  resolveEffectiveCloudProvider,
  revokeAndDeleteSharedBoardUnified,
  saveBackupUnified,
  seedInitialCloudSettingsUnified,
  setSavedCloudProviderPreference,
  subscribeToCloudSettingsUnified,
  subscribeToCloudTasksUnified,
  subscribeToSharedBoardMetaUnified,
  subscribeToSharedBoardTasksUnified,
  subscribeToSupabaseConfig,
  subscribeToSupabaseErrors,
  syncSettingsUnified,
  syncSharedBoardActiveTasksDiffUnified,
  syncSingleTaskUnified,
  syncTaskMutationsBatchUnified,
  updateSharedBoardMetadataUnified,
  upsertSharedBoardConfigUnified,
  upsertSingleSharedTaskUnified,
} from './services/cloudSync';
import { verifyKingsHubSession } from './services/kingsAuth';
import {
  InAppNotification,
  buildQuadrantSummaries,
  checkTaskRemindersAndSchedules,
  scheduleTaskOSNotifications,
  requestNotificationPermission,
  soundService,
  clearTaskNotificationCache,
  registerNotificationActionListener,
} from './services/notifications';
import {
  calculateNextOccurrence,
  generateRecurringTaskSeries,
  extendRecurringSeries,
  stopRecurringSeriesAfter,
  consolidateSeriesToSingleTask,
  replanSeriesFromTask,
  splitSeriesAtTask,
  isCalendarFollowUpSeries,
  RecurrenceCompletionAction,
} from './utils/recurrence';
import { calculateTimeLevel } from './utils/timeColor';
import { detectCollisions } from './utils/collisionUtils';
import { getNextSundayEnd } from './utils/prioritySort';
import { Header } from './components/Header';
import { KanbanBoard } from './components/KanbanBoard';
import { TaskListView } from './components/TaskListView';
import { BoardSelectModal } from './components/BoardSelectModal';
import { TaskModal } from './components/TaskModal';
import { SemaforoFilterModal } from './components/SemaforoFilterModal';
import { OptionPickerModal, PickerOption } from './components/OptionPickerModal';
import { ConfirmationModal } from './components/ConfirmationModal';
import type {
  IcsImportConfirmationChoice,
  PendingIcsImport,
} from './components/IcsImportConfirmModal';
import { checkAppUpdates, checkAndCleanupOldApkOnStartup } from './services/updateService';

const GanttView = React.lazy(() =>
  import('./components/GanttView').then((m) => ({ default: m.GanttView }))
);
const CalendarView = React.lazy(() =>
  import('./components/CalendarView').then((m) => ({ default: m.CalendarView }))
);
const HistoryView = React.lazy(() =>
  import('./components/HistoryView').then((m) => ({ default: m.HistoryView }))
);
const GlobalDashboardView = React.lazy(() =>
  import('./components/GlobalDashboardView').then((m) => ({ default: m.GlobalDashboardView }))
);
const EisenhowerMatrixView = React.lazy(() =>
  import('./components/EisenhowerMatrixView').then((m) => ({ default: m.EisenhowerMatrixView }))
);
const QuadrantSettingsModal = React.lazy(() =>
  import('./components/QuadrantSettingsModal').then((m) => ({ default: m.QuadrantSettingsModal }))
);
const ReportsModal = React.lazy(() =>
  import('./components/ReportsModal').then((m) => ({ default: m.ReportsModal }))
);
const SettingsModal = React.lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const ShareBoardModal = React.lazy(() =>
  import('./components/ShareBoardModal').then((m) => ({ default: m.ShareBoardModal }))
);
const NotificationsModal = React.lazy(() =>
  import('./components/NotificationsModal').then((m) => ({ default: m.NotificationsModal }))
);
const AppUpdateModal = React.lazy(() =>
  import('./components/AppUpdateModal').then((m) => ({ default: m.AppUpdateModal }))
);
const WaitingDaysModal = React.lazy(() =>
  import('./components/WaitingDaysModal').then((m) => ({ default: m.WaitingDaysModal }))
);
const CompletionDateModal = React.lazy(() =>
  import('./components/CompletionDateModal').then((m) => ({ default: m.CompletionDateModal }))
);
const IcsImportConfirmModal = React.lazy(() =>
  import('./components/IcsImportConfirmModal').then((m) => ({ default: m.IcsImportConfirmModal }))
);
import { ImportBoardAction } from './types';
import {
  FolderKanban,
  LayoutGrid,
  List,
  CalendarDays,
  BarChart3,
  History,
  ShieldAlert,
  Search,
  Plus,
  ChevronDown,
  Filter,
  Clock,
  Settings,
  Settings2,
  X,
  Grid2x2,
  CalendarRange,
  RefreshCw,
  CheckSquare,
  Trash2,
  AlertTriangle,
  Repeat,
  CheckCircle2,
  User,
  Users,
} from 'lucide-react';

export default function App() {
  const deduplicateInitialTasks = (rawList: TaskItem[]): TaskItem[] => {
    return deduplicateTaskList(rawList).cleanTasks;
  };

  // Persistence States
  const [tasks, setTasks] = useState<TaskItem[]>(() => deduplicateInitialTasks(loadTasks()));
  const [boards, setBoards] = useState<Board[]>(() => loadBoards());
  const [currentBoardId, setCurrentBoardId] = useState<string>(() => {
    try {
      const savedBoard = localStorage.getItem('chronotask_last_board');
      if (savedBoard) return savedBoard;
    } catch (e) {
      console.error(e);
    }
    return 'master';
  });
  const [types, setTypes] = useState<CustomTypeDefinition[]>(() => loadCustomTypes());
  const [priorities, setPriorities] = useState<CustomPriorityDefinition[]>(() => loadCustomPriorities());
  const [tags, setTags] = useState<CustomTag[]>(() => loadTags());
  const [theme, setTheme] = useState<LightThemeConfig>(() => loadTheme());
  const [bgTone, setBgTone] = useState<BackgroundTone>(() => loadBackgroundTone());
  const [acceptedCollisions, setAcceptedCollisions] = useState<string[]>(() => loadAcceptedCollisions());
  const [planningPeriod, setPlanningPeriod] = useState<PlanningPeriodConfig>(() => loadPlanningPeriod());
  const [nationalHolidays, setNationalHolidays] = useState<NationalHolidaysConfig>(() => {
    const loaded = sanitizeHolidaysConfig(loadNationalHolidays());
    setActiveHolidaysConfig(loaded);
    return loaded;
  });
  const nationalHolidaysRef = useRef<NationalHolidaysConfig>(nationalHolidays);
  const lastLocalHolidaysEditMsRef = useRef<number>(0);
  useEffect(() => {
    nationalHolidaysRef.current = nationalHolidays;
    setActiveHolidaysConfig(nationalHolidays);
  }, [nationalHolidays]);

  const handleBgToneChange = (tone: BackgroundTone) => {
    setBgTone(tone);
    saveBackgroundTone(tone);
    if (currentUserRef.current && realtimeSyncEnabledRef.current) {
      syncSettingsToCloud(currentUserRef.current, { bgTone: tone });
    }
  };

  const handlePlanningPeriodChange = (config: PlanningPeriodConfig) => {
    setPlanningPeriod(config);
    savePlanningPeriod(config);
    if (currentUserRef.current && realtimeSyncEnabledRef.current) {
      syncSettingsToCloud(currentUserRef.current, { planningPeriod: config });
    }
  };

  const syncHolidayTasksFromConfig = (
    cfg: NationalHolidaysConfig,
    options?: { skipIfHydrating?: boolean }
  ) => {
    const isWaitingForCloud =
      Boolean(currentUserRef.current && realtimeSyncEnabledRef.current) &&
      !cloudHydrationSettledRef.current;
    if (options?.skipIfHydrating && isWaitingForCloud) {
      return;
    }

    const availBoards = boardsRef.current || [];
    const defaultBoardId =
      availBoards.find((b) => b.id === currentBoardId)?.id ||
      availBoards[0]?.id ||
      'board-personal';
    const availTypes = typesRef.current || [];
    const defaultTypeId =
      availTypes.find((t) => /event|evento|feriado|personal|otro/i.test(`${t.id} ${t.name}`))?.id ||
      availTypes[0]?.id ||
      'task';
    const availPriorities = prioritiesRef.current || [];
    const lowestPriority =
      availPriorities.find((p) => /baja|low|info|normal/i.test(`${p.id} ${p.name}`)) ||
      availPriorities[availPriorities.length - 1];
    const defaultPriorityId = lowestPriority?.id || 'low';

    const plan = buildHolidayTaskSyncPlan(cfg, tasksRef.current, {
      defaultBoardId,
      defaultTypeId,
      defaultPriorityId,
      validBoardIds: availBoards.map((b) => b.id),
    });

    if (plan.upsertedTasks.length > 0 || plan.deletedTaskIds.length > 0) {
      updateTasks(plan.nextTasks);
      if (currentUserRef.current && realtimeSyncEnabledRef.current && !isWaitingForCloud) {
        syncTaskMutationsBatch(currentUserRef.current, plan.upsertedTasks, plan.deletedTaskIds);
      }
    }
  };

  useEffect(() => {
    if (boards.length === 0) return;
    if (!nationalHolidays.holidays.length && !tasksRef.current.some(isHolidayTask)) return;
    syncHolidayTasksFromConfig(nationalHolidays, { skipIfHydrating: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nationalHolidays, boards.length]);

  const handleNationalHolidaysChange = (config: NationalHolidaysConfig) => {
    const sanitized = sanitizeHolidaysConfig(config);
    lastLocalHolidaysEditMsRef.current = Date.now();
    nationalHolidaysRef.current = sanitized;
    setActiveHolidaysConfig(sanitized);
    setNationalHolidays(sanitized);
    saveNationalHolidays(sanitized);
    syncHolidayTasksFromConfig(sanitized);
    if (currentUserRef.current && realtimeSyncEnabledRef.current) {
      syncSettingsToCloud(currentUserRef.current, { nationalHolidays: sanitized });
    }
  };

  const handleRescheduleHolidayTasks = (selectedTaskIds?: string[]): number => {
    const cfg = nationalHolidaysRef.current;
    if (!cfg.enabled || cfg.holidays.length === 0) return 0;

    const filterSet =
      Array.isArray(selectedTaskIds) ? new Set(selectedTaskIds) : null;
    if (filterSet && filterSet.size === 0) return 0;

    const currentTasks = tasksRef.current;
    const modifiedTasks: TaskItem[] = [];
    const nextTasks = currentTasks.map((t) => {
      if (t.status === 'done' || isHolidayTask(t)) return t;
      if (filterSet && !filterSet.has(t.id)) return t;
      const shiftRes = shiftTaskDatesOutOfHoliday(t.startDate, t.endDate, cfg, {
        isAllDay: t.isAllDay,
        timezone: t.timezone,
        respectToggle: false,
      });
      if (!shiftRes.shifted) return t;
      const updatedTask: TaskItem = {
        ...t,
        startDate: shiftRes.startDate,
        endDate: shiftRes.endDate,
      };
      clearTaskNotificationCache(updatedTask.id);
      modifiedTasks.push(updatedTask);
      return updatedTask;
    });

    if (modifiedTasks.length > 0) {
      updateTasks(nextTasks);
      if (currentUserRef.current && realtimeSyncEnabledRef.current) {
        syncTaskMutationsBatch(currentUserRef.current, modifiedTasks, []);
      }
    }
    return modifiedTasks.length;
  };

  // User Auth (Kings Hub delegated when opened from Kings Hub; Google Sign-In otherwise)
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => getStoredUserProfile());
  const [isKingsHubDelegated, setIsKingsHubDelegated] = useState<boolean>(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Views order requested by user:
  // tablero (modal trigger), kanban, tabla, calendario, gantt, eisenhower, historial (plus global dashboard)
  const [viewMode, setViewMode] = useState<'table' | 'calendar' | 'gantt' | 'eisenhower' | 'history' | 'global'>(() => {
    try {
      const savedView = localStorage.getItem('chronotask_last_view');
      if (
        savedView &&
        ['table', 'calendar', 'gantt', 'eisenhower', 'history', 'global'].includes(savedView)
      ) {
        return savedView as any;
      }
    } catch (e) {
      console.error(e);
    }
    return 'eisenhower';
  });

  // Persist active view & active board to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('chronotask_last_board', currentBoardId);
    } catch (e) {
      console.error(e);
    }
  }, [currentBoardId]);

  useEffect(() => {
    try {
      localStorage.setItem('chronotask_last_view', viewMode);
    } catch (e) {
      console.error(e);
    }
  }, [viewMode]);

  // Modals
  const [isBoardModalOpen, setIsBoardModalOpen] = useState(false);
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [initialStatusForNewTask, setInitialStatusForNewTask] = useState<TaskStatus>('todo');
  const [initialBoardForNewTask, setInitialBoardForNewTask] = useState<string>('');
  const [isReportsOpen, setIsReportsOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [quadrantConfig, setQuadrantConfig] = useState<QuadrantConfig>(() => loadQuadrantConfig());
  const [isQuadrantSettingsModalOpen, setIsQuadrantSettingsModalOpen] = useState(false);
  const [isNotificationsModalOpen, setIsNotificationsModalOpen] = useState(false);
  const [isSemaforoModalOpen, setIsSemaforoModalOpen] = useState(false);
  const [isAssigneeModalOpen, setIsAssigneeModalOpen] = useState(false);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const [waitingModalTask, setWaitingModalTask] = useState<TaskItem | null>(null);
  const [completionModalTask, setCompletionModalTask] = useState<TaskItem | null>(null);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const selectedTaskIdSet = useMemo(() => new Set(selectedTaskIds), [selectedTaskIds]);
  const validSelectedTaskIds = useMemo(
    () => selectedTaskIds.filter((id) => tasks.some((t) => t.id === id)),
    [selectedTaskIds, tasks]
  );
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    isDestructive?: boolean;
    onConfirm: () => void;
    onCancel?: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [filterColor, setFilterColor] = useState<TimeColorLevel | 'all'>('all');
  const [filterPriority, setFilterPriority] = useState<string>('all');
  const [filterType, setFilterType] = useState<string>('all');
  const [filterTag, setFilterTag] = useState<string>('all');
  const [filterAssignee, setFilterAssignee] = useState<string>('all');

  // Notifications
  const [inAppNotifications, setInAppNotifications] = useState<InAppNotification[]>([]);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission>(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default'
  );
  const [notificationSchedule, setNotificationSchedule] = useState<NotificationScheduleConfig>(() =>
    loadNotificationSchedule()
  );

  // Safe refs for recurring checker & native notification action handlers
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const typesRef = useRef(types);
  typesRef.current = types;
  const prioritiesRef = useRef(priorities);
  prioritiesRef.current = priorities;
  const quadrantConfigRef = useRef(quadrantConfig);
  quadrantConfigRef.current = quadrantConfig;
  const notificationScheduleRef = useRef(notificationSchedule);
  notificationScheduleRef.current = notificationSchedule;
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;
  const realtimeSyncEnabledRef = useRef(true);
  const [, setTicker] = useState(0);

  const handleNotificationScheduleChange = (nextConfig: NotificationScheduleConfig) => {
    notificationScheduleRef.current = nextConfig;
    setNotificationSchedule(nextConfig);
    saveNotificationSchedule(nextConfig);
    scheduleTaskOSNotifications(
      tasksRef.current,
      quadrantConfigRef.current,
      nextConfig,
      typesRef.current
    );
    if (currentUserRef.current && realtimeSyncEnabledRef.current) {
      syncSettingsToCloud(currentUserRef.current, { notificationSchedule: nextConfig });
    }
  };

  // Auth: Kings Hub Delegated when opened from Kings Hub; otherwise Google Sign-In (Web & Native Android)
  useEffect(() => {
    const applyUserIfChanged = (nextUser: UserProfile | null) => {
      setCurrentUser((prev) => {
        if (!prev && !nextUser) return prev;
        if (
          prev &&
          nextUser &&
          prev.uid === nextUser.uid &&
          prev.email === nextUser.email &&
          prev.displayName === nextUser.displayName &&
          prev.photoURL === nextUser.photoURL &&
          prev.authProvider === nextUser.authProvider
        ) {
          return prev;
        }
        return nextUser;
      });
    };

    const startGoogleAuthListener = () =>
      initAuth(
        (user, _token, profile) => {
          if (profile) {
            applyUserIfChanged({ ...profile, authProvider: 'google' });
          } else if (user) {
            applyUserIfChanged({
              uid: user.uid,
              displayName: user.displayName || user.email?.split('@')[0] || 'Usuario',
              email: user.email || '',
              photoURL: user.photoURL || undefined,
              authProvider: 'google',
            });
          }
        },
        () => {
          applyUserIfChanged(null);
        }
      );

    if (Capacitor.isNativePlatform()) {
      setIsKingsHubDelegated(false);
      const unsubscribe = startGoogleAuthListener();
      return () => unsubscribe();
    }

    let active = true;
    let unsubscribeGoogle: (() => void) | null = null;

    verifyKingsHubSession().then((res) => {
      if (!active) return;

      if (res.authenticated && res.user) {
        setIsKingsHubDelegated(true);
        setCurrentUser(res.user);
        return;
      }

      if (res.kingsDelegated) {
        setIsKingsHubDelegated(true);
        setCurrentUser(null);
        return;
      }

      // Opened directly outside Kings Hub: allow Google Sign-In via Firebase Auth
      setIsKingsHubDelegated(false);
      const stored = getStoredUserProfile();
      if (stored?.authProvider === 'kings') {
        saveStoredUserProfile(null);
        setCurrentUser(null);
      }
      unsubscribeGoogle = startGoogleAuthListener();
    });

    return () => {
      active = false;
      if (unsubscribeGoogle) unsubscribeGoogle();
    };
  }, []);

  // Manual Cloud Sync State & Handlers (Controlled by user to save quota)
  const formatBackupDateDisplay = (isoOrDate?: string | Date | null): string => {
    if (!isoOrDate) return '';
    const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
    if (isNaN(d.getTime())) return String(isoOrDate);
    const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const day = d.getDate();
    const month = months[d.getMonth()] || '';
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${day} ${month}, ${hours}:${minutes}`;
  };

  const [settingsInitialTab, setSettingsInitialTab] = useState<
    'boards' | 'accounts' | 'transfer' | 'planning' | 'types' | 'priorities' | 'tags' | 'theme'
  >('boards');
  const [settingsInitialMobileView, setSettingsInitialMobileView] = useState<'menu' | 'detail'>('menu');
  const [calendarSyncSettings, setCalendarSyncSettings] = useState<CalendarSyncSettings>(() =>
    loadCalendarSyncSettings()
  );
  const [isCalendarSyncing, setIsCalendarSyncing] = useState(false);
  const [calendarSyncFeedback, setCalendarSyncFeedback] = useState<{
    message: string;
    isError?: boolean;
  } | null>(null);
  const [pendingIcsImport, setPendingIcsImport] = useState<PendingIcsImport | null>(null);
  const [pendingMissingPeriodicPrompts, setPendingMissingPeriodicPrompts] = useState<
    MissingCalendarPeriodicPrompt[]
  >([]);
  const [sharedBoards, setSharedBoards] = useState<SharedBoardConfig[]>(() => loadSharedBoards());
  const [sharedSubscriptions, setSharedSubscriptions] = useState<SharedBoardSubscription[]>(() =>
    loadSharedSubscriptions()
  );
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [shareModalTarget, setShareModalTarget] = useState<string>('master');

  const calendarSyncSettingsRef = useRef(calendarSyncSettings);
  calendarSyncSettingsRef.current = calendarSyncSettings;
  const boardsRef = useRef(boards);
  boardsRef.current = boards;
  const sharedBoardsRef = useRef(sharedBoards);
  sharedBoardsRef.current = sharedBoards;
  const sharedSubscriptionsRef = useRef(sharedSubscriptions);
  sharedSubscriptionsRef.current = sharedSubscriptions;
  const lastSyncedSharedFingerprintRef = useRef<Record<string, string>>((() => {
    try {
      const raw = localStorage.getItem('kronotask_shared_fp_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return {};
  })());
  const pendingShareTasksRef = useRef<Record<string, SharedTaskRecord[]>>({});
  const isCalendarSyncingRef = useRef(false);
  const cloudHydrationSettledRef = useRef<boolean>(!getStoredUserProfile());
  const triggerPendingCalendarSyncRef = useRef<(() => void) | null>(null);

  const updateSharedBoardsState = (next: SharedBoardConfig[]) => {
    sharedBoardsRef.current = next;
    setSharedBoards(next);
    saveSharedBoards(next);
    if (currentUserRef.current && realtimeSyncEnabledRef.current) {
      syncSettingsToCloud(currentUserRef.current, { sharedBoards: next });
    }
  };

  const updateSharedSubscriptionsState = (next: SharedBoardSubscription[]) => {
    sharedSubscriptionsRef.current = next;
    setSharedSubscriptions(next);
    saveSharedSubscriptions(next);
    if (currentUserRef.current && realtimeSyncEnabledRef.current) {
      syncSettingsToCloud(currentUserRef.current, { sharedSubscriptions: next });
    }
  };

  const getOwnerIdentityKey = (): string => {
    if (currentUserRef.current) {
      return getCanonicalUserKey(currentUserRef.current);
    }
    try {
      const existing = localStorage.getItem('kronotask_local_owner_key');
      if (existing) return existing;
      const created = `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      localStorage.setItem('kronotask_local_owner_key', created);
      return created;
    } catch {
      return 'local_owner';
    }
  };

  const saveLocalCalendarSyncMeta = (next: CalendarSyncSettings) => {
    calendarSyncSettingsRef.current = next;
    setCalendarSyncSettings(next);
    saveCalendarSyncSettings(next);
  };

  const ACK_MISSING_PERIODIC_KEY = 'taskings_ack_missing_periodic_v1';
  const loadAckMissingPeriodicSeries = (): Set<string> => {
    try {
      const raw = localStorage.getItem(ACK_MISSING_PERIODIC_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return new Set(parsed.filter((v): v is string => typeof v === 'string'));
        }
      }
    } catch {
      // ignore storage errors
    }
    return new Set<string>();
  };
  const saveAckMissingPeriodicSeries = (keys: Set<string>) => {
    try {
      localStorage.setItem(ACK_MISSING_PERIODIC_KEY, JSON.stringify(Array.from(keys)));
    } catch {
      // ignore storage errors
    }
  };

  const handleResolveMissingPeriodicPrompt = (
    prompt: MissingCalendarPeriodicPrompt,
    action: 'finish' | 'keep'
  ) => {
    setPendingMissingPeriodicPrompts((prev) =>
      prev.filter((item) => item.seriesKey !== prompt.seriesKey)
    );
    const ackSet = loadAckMissingPeriodicSeries();

    if (action === 'keep') {
      ackSet.add(prompt.seriesKey);
      saveAckMissingPeriodicSeries(ackSet);
      setCalendarSyncFeedback({
        message: `Se mantuvieron ${prompt.pendingCount} tareas periódicas de "${prompt.title}" en Taskings.`,
        isError: false,
      });
      return;
    }

    if (ackSet.has(prompt.seriesKey)) {
      ackSet.delete(prompt.seriesKey);
      saveAckMissingPeriodicSeries(ackSet);
    }

    const nowIso = new Date().toISOString();
    const pendingSet = new Set(prompt.pendingTaskIds);
    const seriesTasks = tasksRef.current.filter((t) =>
      prompt.recurrenceSeriesId
        ? t.recurrenceSeriesId === prompt.recurrenceSeriesId ||
          t.id === prompt.anchorTaskId ||
          pendingSet.has(t.id)
        : t.id === prompt.anchorTaskId || pendingSet.has(t.id)
    );

    const pendingSeriesTasks = seriesTasks
      .filter((t) => t.status !== 'done')
      .sort((a, b) => {
        const idxA = typeof a.recurrenceIndex === 'number' ? a.recurrenceIndex : 999;
        const idxB = typeof b.recurrenceIndex === 'number' ? b.recurrenceIndex : 999;
        if (idxA !== idxB) return idxA - idxB;
        return new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
      });

    if (pendingSeriesTasks.length === 0) return;

    const representative = pendingSeriesTasks[0];
    const futureToRemoveIds = pendingSeriesTasks.slice(1).map((t) => t.id);
    const removedSet = new Set(futureToRemoveIds);
    const alreadyDoneCount = seriesTasks.filter((t) => t.status === 'done').length;
    const totalKeptCount = alreadyDoneCount + 1;

    const closedRepresentative: TaskItem = {
      ...representative,
      status: 'done',
      completedAt: nowIso,
      completionOutcome: 'completed',
      waitingSince: null,
      updatedAt: nowIso,
      tags: (representative.tags || []).filter((tag) => tag !== 'Seguimiento'),
      recurrence: representative.recurrence
        ? { ...representative.recurrence, enabled: false }
        : undefined,
      ...(totalKeptCount <= 1
        ? {
            recurrenceSeriesId: undefined,
            recurrenceIndex: undefined,
            recurrenceTotal: undefined,
          }
        : { recurrenceTotal: totalKeptCount }),
    };

    const changedTasks: TaskItem[] = [closedRepresentative];
    const nextTasks = tasksRef.current
      .filter((t) => !removedSet.has(t.id))
      .map((t) => {
        if (t.id === closedRepresentative.id) return closedRepresentative;
        if (
          prompt.recurrenceSeriesId &&
          t.recurrenceSeriesId === prompt.recurrenceSeriesId &&
          t.status === 'done'
        ) {
          const updatedDone: TaskItem = {
            ...t,
            recurrence: t.recurrence ? { ...t.recurrence, enabled: false } : undefined,
            recurrenceTotal: totalKeptCount,
            updatedAt: nowIso,
          };
          changedTasks.push(updatedDone);
          return updatedDone;
        }
        return t;
      });

    [closedRepresentative.id, ...futureToRemoveIds].forEach((id) =>
      clearTaskNotificationCache(id)
    );
    updateTasks(nextTasks);
    if (currentUserRef.current && realtimeSyncEnabledRef.current) {
      syncTaskMutationsBatch(currentUserRef.current, changedTasks, futureToRemoveIds);
    }

    setCalendarSyncFeedback({
      message: `Ciclo de seguimiento finalizado para "${prompt.title}".`,
      isError: false,
    });
    setInAppNotifications((prev) => [
      {
        id: `notif-cal-finish-${Date.now()}`,
        title: 'Ciclo de seguimiento finalizado',
        body:
          futureToRemoveIds.length > 0
            ? `Se cerró "${prompt.title}" y se cancelaron ${futureToRemoveIds.length} ciclos futuros pendientes.`
            : `Se finalizó el ciclo de seguimiento de "${prompt.title}".`,
        type: 'success',
        timestamp: nowIso,
        taskId: closedRepresentative.id,
      },
      ...prev,
    ]);
  };

  const handleCalendarSyncSettingsChange = (next: CalendarSyncSettings) => {
    saveLocalCalendarSyncMeta(next);
    if (currentUserRef.current && realtimeSyncEnabledRef.current) {
      syncSettingsToCloud(currentUserRef.current, { calendarSyncSettings: next });
    }
  };
  const [supabaseConfiguredState, setSupabaseConfiguredState] = useState<boolean>(() =>
    isSupabaseConfigured()
  );
  const [cloudProviderPref, setCloudProviderPref] = useState<CloudProviderMode>(() =>
    getSavedCloudProviderPreference()
  );
  const effectiveCloudProvider: CloudProviderMode = useMemo(() => {
    void cloudProviderPref;
    void supabaseConfiguredState;
    return resolveEffectiveCloudProvider(currentUser);
  }, [currentUser, cloudProviderPref, supabaseConfiguredState]);
  const effectiveCloudProviderRef = useRef<CloudProviderMode>(effectiveCloudProvider);
  effectiveCloudProviderRef.current = effectiveCloudProvider;
  const isOwnerAccount = useMemo(() => isDrpOwnerAccount(currentUser), [currentUser]);
  const [isMigratingToSupabase, setIsMigratingToSupabase] = useState(false);
  const [isBackingUpDrp, setIsBackingUpDrp] = useState(false);
  const [cloudBackups, setCloudBackups] = useState<CloudBackupSnapshot[]>([]);
  const [isLoadingBackups, setIsLoadingBackups] = useState<boolean>(false);
  const [firestoreQuotaExceeded, setFirestoreQuotaExceeded] = useState<boolean>(false);
  const loadedBackupsForUserRef = useRef<string>('');
  const [cloudSyncStatus, setCloudSyncStatus] = useState<{
    loading: boolean;
    lastSyncTime: string | null;
    msg: string | null;
    isError?: boolean;
  }>(() => {
    const savedTime = localStorage.getItem('kronotask_last_cloud_sync');
    return {
      loading: false,
      lastSyncTime: savedTime,
      msg: null,
    };
  });

  // Unified cloud delegation helpers matching existing signatures across App.tsx
  const syncSingleTaskToCloud = (user: UserProfile, task: TaskItem) =>
    syncSingleTaskUnified(user, effectiveCloudProviderRef.current, task);
  const deleteSingleTaskFromCloud = (user: UserProfile, taskId: string) =>
    deleteSingleTaskUnified(user, effectiveCloudProviderRef.current, taskId);
  const syncTaskMutationsBatch = (
    user: UserProfile,
    upsertTasks: TaskItem[] = [],
    deleteTaskIds: string[] = []
  ) => syncTaskMutationsBatchUnified(user, effectiveCloudProviderRef.current, upsertTasks, deleteTaskIds);
  const syncSettingsToCloud = (
    user: UserProfile,
    settings: Parameters<typeof syncSettingsUnified>[2]
  ) => syncSettingsUnified(user, effectiveCloudProviderRef.current, settings);
  const upsertSharedBoardConfig = (config: SharedBoardConfig) =>
    upsertSharedBoardConfigUnified(currentUserRef.current, effectiveCloudProviderRef.current, config);
  const updateSharedBoardMetadata = (
    config: SharedBoardConfig,
    patch: Partial<
      Pick<
        SharedBoardConfig,
        'permission' | 'allowedEditorEmails' | 'feedToken' | 'active' | 'sourceBoardName'
      >
    >
  ) =>
    updateSharedBoardMetadataUnified(
      currentUserRef.current,
      effectiveCloudProviderRef.current,
      config,
      patch
    );
  const syncSharedBoardActiveTasksDiff = (
    shareId: string,
    desiredTasks: SharedTaskRecord[],
    boardConfig?: SharedBoardConfig
  ) =>
    syncSharedBoardActiveTasksDiffUnified(
      currentUserRef.current,
      effectiveCloudProviderRef.current,
      shareId,
      desiredTasks,
      boardConfig
    );
  const upsertSingleSharedTask = (
    shareId: string,
    sharedTask: SharedTaskRecord,
    boardConfig?: SharedBoardConfig
  ) =>
    upsertSingleSharedTaskUnified(
      currentUserRef.current,
      effectiveCloudProviderRef.current,
      shareId,
      sharedTask,
      boardConfig
    );
  const revokeAndDeleteSharedBoard = (shareId: string) =>
    revokeAndDeleteSharedBoardUnified(
      currentUserRef.current,
      effectiveCloudProviderRef.current,
      shareId
    );
  const fetchSharedBoardPreview = (shareId: string) =>
    fetchSharedBoardPreviewUnified(
      currentUserRef.current,
      effectiveCloudProviderRef.current,
      shareId
    );
  const subscribeToSharedBoardMeta = (
    shareId: string,
    onMetaChange: (config: SharedBoardConfig) => void,
    onRevokedOrMissing: () => void,
    onError?: (err: unknown) => void
  ) =>
    subscribeToSharedBoardMetaUnified(
      currentUserRef.current,
      effectiveCloudProviderRef.current,
      shareId,
      onMetaChange,
      onRevokedOrMissing,
      onError
    );
  const subscribeToSharedBoardTasks = (
    shareId: string,
    onTasksChange: (tasks: SharedTaskRecord[]) => void,
    onError?: (err: unknown) => void
  ) =>
    subscribeToSharedBoardTasksUnified(
      currentUserRef.current,
      effectiveCloudProviderRef.current,
      shareId,
      onTasksChange,
      onError
    );

  useEffect(() => {
    const unsubQuota = subscribeToFirestoreQuotaErrors(() => {
      if (effectiveCloudProviderRef.current === 'firebase_drp') {
        setFirestoreQuotaExceeded(true);
        setCloudSyncStatus((prev) => ({
          ...prev,
          loading: false,
          msg: 'Cuota diaria de Firebase DRP alcanzada (cambios guardados localmente).',
          isError: true,
        }));
      }
    });
    const unsubSupa = subscribeToSupabaseErrors(({ message }) => {
      setCloudSyncStatus((prev) => ({
        ...prev,
        loading: false,
        msg: `Supabase: ${message}`,
        isError: true,
      }));
    });
    const unsubSupaConfig = subscribeToSupabaseConfig((configured) => {
      setSupabaseConfiguredState(configured);
    });
    void bootstrapSupabaseConfig().then((configured) => {
      if (configured) setSupabaseConfiguredState(true);
    });
    return () => {
      unsubQuota();
      unsubSupa();
      unsubSupaConfig();
    };
  }, []);

  const loadBackupsList = async (forceRefresh: boolean = false) => {
    if (!currentUser) return;
    setIsLoadingBackups(true);
    try {
      const list = await fetchCloudBackupsListUnified(
        currentUser,
        effectiveCloudProviderRef.current,
        { forceRefresh }
      );
      setCloudBackups(list);
      if (list.length > 0 && list[0]?.createdAt) {
        const lastFormatted = formatBackupDateDisplay(list[0].createdAt);
        localStorage.setItem('kronotask_last_cloud_sync', lastFormatted);
        setCloudSyncStatus((prev) => ({
          ...prev,
          lastSyncTime: lastFormatted,
        }));
      }
    } catch (e) {
      console.warn('Error cargando lista de respaldos:', e);
    } finally {
      setIsLoadingBackups(false);
    }
  };

  useEffect(() => {
    if (currentUser) {
      const key = `${getCanonicalUserKey(currentUser)}::${effectiveCloudProvider}`;
      if (loadedBackupsForUserRef.current !== key) {
        loadedBackupsForUserRef.current = key;
        loadBackupsList(false);
      }
    } else {
      loadedBackupsForUserRef.current = '';
    }
  }, [currentUser, effectiveCloudProvider]);

  // Granular Real-time Cloud Sync State (Only modified elements, lowest quota & battery saver)
  const [realtimeSyncEnabled, setRealtimeSyncEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('kronotask_realtime_sync_enabled');
    return saved !== null ? saved === 'true' : true;
  });
  realtimeSyncEnabledRef.current = realtimeSyncEnabled;
  const [realtimeStatus, setRealtimeStatus] = useState<'connected' | 'syncing' | 'idle' | 'paused'>(() => {
    const saved = localStorage.getItem('kronotask_realtime_sync_enabled');
    const enabled = saved !== null ? saved === 'true' : true;
    return enabled ? 'connected' : 'paused';
  });

  const handleToggleRealtimeSync = () => {
    setRealtimeSyncEnabled((prev) => {
      const next = !prev;
      localStorage.setItem('kronotask_realtime_sync_enabled', String(next));
      setRealtimeStatus(next ? 'connected' : 'paused');
      return next;
    });
  };

  const currentUserKey = currentUser ? getCanonicalUserKey(currentUser) : '';

  useEffect(() => {
    const activeUser = currentUserRef.current;
    if (!activeUser || !realtimeSyncEnabled) {
      cloudHydrationSettledRef.current = true;
      setRealtimeStatus('paused');
      return;
    }

    cloudHydrationSettledRef.current = false;
    let unsubscribeTasks: (() => void) | null = null;
    let unsubscribeSettings: (() => void) | null = null;
    let cancelled = false;

    const hydrationFallbackTimer = setTimeout(() => {
      if (!cancelled && !cloudHydrationSettledRef.current) {
        cloudHydrationSettledRef.current = true;
      }
    }, 12000);

    const startListening = () => {
      if (cancelled) return;
      const syncUser = currentUserRef.current || activeUser;
      const activeMode = effectiveCloudProviderRef.current;
      if (activeMode === 'local') {
        setRealtimeStatus('paused');
        cloudHydrationSettledRef.current = true;
        triggerPendingCalendarSyncRef.current?.();
        return;
      }

      setRealtimeStatus('connected');
      if (!unsubscribeTasks) {
        unsubscribeTasks = subscribeToCloudTasksUnified(
          syncUser,
          activeMode,
          tasksRef.current,
          boardsRef.current,
          {
            onTasksChange: (changedTasks, removedIds, isAuthoritativeSnapshot) => {
              if (cancelled) return;
              if (isAuthoritativeSnapshot) {
                const incomingOnlyHolidays =
                  changedTasks.length > 0 && changedTasks.every((t) => isHolidayTask(t));
                const localHasRealTasks = tasksRef.current.some((t) => !isHolidayTask(t));
                const sourceTasks =
                  changedTasks.length === 0
                    ? tasksRef.current
                    : activeMode === 'supabase' && incomingOnlyHolidays && localHasRealTasks
                    ? [...tasksRef.current, ...changedTasks]
                    : changedTasks;
                const clean = deduplicateTasks(sourceTasks);
                if (changedTasks.length > 0 || activeMode === 'supabase') {
                  tasksRef.current = clean;
                  saveTasks(clean, { skipDeduplicate: true });
                  setTasks(clean);
                }
                cloudHydrationSettledRef.current = true;
                if (
                  nationalHolidaysRef.current.holidays.length > 0 ||
                  tasksRef.current.some(isHolidayTask)
                ) {
                  syncHolidayTasksFromConfig(nationalHolidaysRef.current);
                }
                triggerPendingCalendarSyncRef.current?.();
                return;
              }

              setTasks((prev) => {
                let next = [...prev];
                if (removedIds.length > 0) {
                  next = next.filter((t) => !removedIds.includes(t.id));
                }
                changedTasks.forEach((incoming) => {
                  const idx = next.findIndex((t) => t.id === incoming.id);
                  if (idx >= 0) {
                    next[idx] = incoming;
                  } else {
                    next.unshift(incoming);
                  }
                });
                const clean = deduplicateTasks(next);
                tasksRef.current = clean;
                saveTasks(clean, { skipDeduplicate: true });
                return clean;
              });
            },
            onMigratedFromFirebase: (summary: MigrationSummary) => {
              if (cancelled) return;
              setCloudSyncStatus((prev) => ({
                ...prev,
                msg: `✓ Migración a Supabase completada: ${summary.tasksCount} tareas · ${summary.boardsCount} tableros · ${summary.backupsCount} copias`,
                isError: false,
              }));
            },
            onError: (err) => {
              console.warn('[Realtime Sync] Tasks listener notice:', err);
              if (!cancelled) {
                cloudHydrationSettledRef.current = true;
              }
            },
          }
        );
      }

      if (!unsubscribeSettings) {
        unsubscribeSettings = subscribeToCloudSettingsUnified(
          syncUser,
          activeMode,
          (cloudSettings) => {
            if (cloudSettings.boards && Array.isArray(cloudSettings.boards) && cloudSettings.boards.length > 0) {
              boardsRef.current = cloudSettings.boards;
              setBoards(cloudSettings.boards);
              saveBoards(cloudSettings.boards);
            }
            if (cloudSettings.customTypes && Array.isArray(cloudSettings.customTypes)) {
              typesRef.current = cloudSettings.customTypes;
              setTypes(cloudSettings.customTypes);
              saveCustomTypes(cloudSettings.customTypes);
            }
            if (cloudSettings.customPriorities && Array.isArray(cloudSettings.customPriorities)) {
              setPriorities(cloudSettings.customPriorities);
              saveCustomPriorities(cloudSettings.customPriorities);
            }
            if (cloudSettings.tags && Array.isArray(cloudSettings.tags)) {
              setTags(cloudSettings.tags);
              saveTags(cloudSettings.tags);
            }
            if (cloudSettings.theme) {
              setTheme(cloudSettings.theme);
              saveTheme(cloudSettings.theme);
            }
            if (cloudSettings.bgTone) {
              setBgTone(cloudSettings.bgTone);
              saveBackgroundTone(cloudSettings.bgTone);
            }
            if (cloudSettings.quadrantConfig) {
              quadrantConfigRef.current = cloudSettings.quadrantConfig;
              setQuadrantConfig(cloudSettings.quadrantConfig);
              saveQuadrantConfig(cloudSettings.quadrantConfig);
            }
            if (Array.isArray(cloudSettings.acceptedCollisions)) {
              setAcceptedCollisions(cloudSettings.acceptedCollisions);
              saveAcceptedCollisions(cloudSettings.acceptedCollisions);
            }
            if (cloudSettings.planningPeriod) {
              setPlanningPeriod(cloudSettings.planningPeriod);
              savePlanningPeriod(cloudSettings.planningPeriod);
            }
            if (
              cloudSettings.nationalHolidays &&
              Date.now() - lastLocalHolidaysEditMsRef.current > 2500
            ) {
              const sanitizedHolidays = sanitizeHolidaysConfig(cloudSettings.nationalHolidays);
              nationalHolidaysRef.current = sanitizedHolidays;
              setActiveHolidaysConfig(sanitizedHolidays);
              setNationalHolidays(sanitizedHolidays);
              saveNationalHolidays(sanitizedHolidays);
            }
            if (cloudSettings.notificationSchedule) {
              notificationScheduleRef.current = cloudSettings.notificationSchedule;
              setNotificationSchedule(cloudSettings.notificationSchedule);
              saveNotificationSchedule(cloudSettings.notificationSchedule);
            }
            if (cloudSettings.calendarSyncSettings) {
              calendarSyncSettingsRef.current = cloudSettings.calendarSyncSettings;
              setCalendarSyncSettings(cloudSettings.calendarSyncSettings);
              saveCalendarSyncSettings(cloudSettings.calendarSyncSettings);
            }
            if (Array.isArray(cloudSettings.sharedBoards)) {
              sharedBoardsRef.current = cloudSettings.sharedBoards;
              setSharedBoards(cloudSettings.sharedBoards);
              saveSharedBoards(cloudSettings.sharedBoards);
            }
            if (Array.isArray(cloudSettings.sharedSubscriptions)) {
              sharedSubscriptionsRef.current = cloudSettings.sharedSubscriptions;
              setSharedSubscriptions(cloudSettings.sharedSubscriptions);
              saveSharedSubscriptions(cloudSettings.sharedSubscriptions);
            }
          }
        );
      }
    };

    const stopListening = () => {
      setRealtimeStatus('paused');
      if (unsubscribeTasks) {
        unsubscribeTasks();
        unsubscribeTasks = null;
      }
      if (unsubscribeSettings) {
        unsubscribeSettings();
        unsubscribeSettings = null;
      }
    };

    // 1. Start listening immediately on mount / login
    startListening();

    // 2. Background seed missing settings only
    (async () => {
      try {
        if (cancelled || effectiveCloudProvider === 'local') return;
        await seedInitialCloudSettingsUnified(activeUser, effectiveCloudProvider, {
          boards: boardsRef.current,
          customTypes: types,
          customPriorities: priorities,
          tags,
          quadrantConfig: quadrantConfigRef.current,
          theme,
          bgTone,
          acceptedCollisions,
          planningPeriod,
          nationalHolidays: nationalHolidaysRef.current,
          notificationSchedule: notificationScheduleRef.current,
          calendarSyncSettings: calendarSyncSettingsRef.current,
          sharedBoards: sharedBoardsRef.current,
          sharedSubscriptions: sharedSubscriptionsRef.current,
        });
      } catch (e) {
        console.warn('[Realtime Sync] Background seed error:', e);
      }
    })();

    // 3. Multi-platform pause/resume listeners with 2-minute Android background grace period + wakeup snapshot refresh
    const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    let androidPauseTimer: ReturnType<typeof setTimeout> | null = null;
    let lastWakeupRefreshAt = 0;

    const clearAndroidPauseTimer = () => {
      if (androidPauseTimer) {
        clearTimeout(androidPauseTimer);
        androidPauseTimer = null;
      }
    };

    const refreshOnWakeup = () => {
      if (cancelled || !realtimeSyncEnabledRef.current) return;
      const syncUser = currentUserRef.current || activeUser;
      const activeMode = effectiveCloudProviderRef.current;
      if (!syncUser || activeMode !== 'supabase') return;
      const now = Date.now();
      if (now - lastWakeupRefreshAt < 8000) return;
      lastWakeupRefreshAt = now;
      void refreshCloudTasksSnapshotUnified(syncUser, activeMode)
        .then((latest) => {
          if (cancelled || !latest || latest.length === 0) return;
          const clean = deduplicateTasks(latest);
          const prevSig = JSON.stringify(tasksRef.current);
          const nextSig = JSON.stringify(clean);
          if (prevSig !== nextSig) {
            tasksRef.current = clean;
            saveTasks(clean, { skipDeduplicate: true });
            setTasks(clean);
          }
        })
        .catch(() => {
          // ignore transient wakeup refresh error
        });
    };

    const handleVisibilityChange = () => {
      if (isNativeAndroid && document.hidden) {
        clearAndroidPauseTimer();
        androidPauseTimer = setTimeout(() => {
          androidPauseTimer = null;
          if (document.hidden && !cancelled) {
            stopListening();
          }
        }, 2 * 60 * 1000);
      } else {
        clearAndroidPauseTimer();
        startListening();
        if (!document.hidden) {
          refreshOnWakeup();
        }
      }
    };

    const handleWakeup = () => {
      clearAndroidPauseTimer();
      if (!cancelled) {
        startListening();
        refreshOnWakeup();
      }
    };

    const periodicRefreshInterval = setInterval(() => {
      if (!document.hidden) {
        refreshOnWakeup();
      }
    }, 60 * 1000);

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWakeup);
    window.addEventListener('pageshow', handleWakeup);
    window.addEventListener('online', handleWakeup);

    return () => {
      cancelled = true;
      clearAndroidPauseTimer();
      clearTimeout(hydrationFallbackTimer);
      clearInterval(periodicRefreshInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWakeup);
      window.removeEventListener('pageshow', handleWakeup);
      window.removeEventListener('online', handleWakeup);
      stopListening();
    };
  }, [currentUserKey, realtimeSyncEnabled, effectiveCloudProvider]);

  const handleSwitchCloudMode = (nextMode: CloudProviderMode) => {
    const applied = setSavedCloudProviderPreference(nextMode, currentUserRef.current);
    setCloudProviderPref(applied);
    if (applied === 'supabase') {
      setFirestoreQuotaExceeded(false);
    }
    setCloudSyncStatus((prev) => ({
      ...prev,
      msg:
        applied === 'supabase'
          ? 'Proveedor cambiado a Supabase'
          : applied === 'firebase_drp'
          ? 'Modo DRP Firebase activado (solo propietario)'
          : 'Modo Solo Local activado (sin consumo nube)',
      isError: false,
    }));
  };

  const handleMigrateToSupabase = async (): Promise<void> => {
    if (!currentUser) return;
    setIsMigratingToSupabase(true);
    try {
      const summary = await migrateAllFirebaseDataToSupabase(currentUser, {
        tasks: tasksRef.current,
        boards: boardsRef.current,
        settings: {
          boards: boardsRef.current,
          customTypes: typesRef.current,
          customPriorities: priorities,
          tags,
          quadrantConfig: quadrantConfigRef.current,
          theme,
          bgTone,
          acceptedCollisions,
          planningPeriod,
          nationalHolidays: nationalHolidaysRef.current,
          notificationSchedule: notificationScheduleRef.current,
          calendarSyncSettings: calendarSyncSettingsRef.current,
          sharedBoards: sharedBoardsRef.current,
          sharedSubscriptions: sharedSubscriptionsRef.current,
          currentBoardId,
        },
      });
      setSavedCloudProviderPreference('supabase', currentUser);
      setCloudProviderPref('supabase');
      await loadBackupsList(true);
      setCloudSyncStatus((prev) => ({
        ...prev,
        loading: false,
        msg: `✓ Migrado a Supabase: ${summary.tasksCount} tareas · ${summary.boardsCount} tableros · ${summary.backupsCount} respaldos · ${summary.sharedBoardsCount} compartidos`,
        isError: false,
      }));
    } catch (e: any) {
      setCloudSyncStatus((prev) => ({
        ...prev,
        loading: false,
        msg: e?.message || 'Error al migrar hacia Supabase.',
        isError: true,
      }));
    } finally {
      setIsMigratingToSupabase(false);
    }
  };

  const handleBackupDrpToFirebase = async (): Promise<void> => {
    if (!currentUser || !isDrpOwnerAccount(currentUser)) return;
    setIsBackingUpDrp(true);
    try {
      const list = await backupCurrentStateToFirebaseDrp(currentUser, {
        tasks: tasksRef.current,
        boards: boardsRef.current,
        tags,
        customTypes: typesRef.current,
        customPriorities: priorities,
        quadrantConfig: quadrantConfigRef.current,
        theme,
        acceptedCollisions,
        bgTone,
        planningPeriod,
        nationalHolidays: nationalHolidaysRef.current,
        notificationSchedule: notificationScheduleRef.current,
        calendarSyncSettings: calendarSyncSettingsRef.current,
        sharedBoards: sharedBoardsRef.current,
        sharedSubscriptions: sharedSubscriptionsRef.current,
        currentBoardId,
      });
      setCloudSyncStatus((prev) => ({
        ...prev,
        loading: false,
        msg: `✓ Respaldo DRP guardado en Firebase (${list.length} de 4 copias)`,
        isError: false,
      }));
    } catch (e: any) {
      setCloudSyncStatus((prev) => ({
        ...prev,
        loading: false,
        msg: e?.message || 'Error guardando copia DRP en Firebase.',
        isError: true,
      }));
    } finally {
      setIsBackingUpDrp(false);
    }
  };

  const handleUploadCloudBackup = async (): Promise<boolean> => {
    if (!currentUser) {
      setCloudSyncStatus({
        loading: false,
        lastSyncTime: null,
        msg: isKingsHubDelegated
          ? 'Accede mediante Kings Hub para respaldar en la nube'
          : 'Inicia sesión con Google para respaldar en la nube',
        isError: true,
      });
      return false;
    }
    setCloudSyncStatus((prev) => ({ ...prev, loading: true, msg: null }));
    try {
      const updatedList = await saveBackupUnified(currentUser, effectiveCloudProviderRef.current, {
        tasks: tasksRef.current,
        boards: boardsRef.current,
        tags,
        customTypes: types,
        customPriorities: priorities,
        quadrantConfig: quadrantConfigRef.current,
        theme,
        acceptedCollisions,
        bgTone,
        planningPeriod,
        nationalHolidays: nationalHolidaysRef.current,
        notificationSchedule: notificationScheduleRef.current,
        calendarSyncSettings: calendarSyncSettingsRef.current,
        sharedBoards: sharedBoardsRef.current,
        sharedSubscriptions: sharedSubscriptionsRef.current,
        currentBoardId,
      });
      setCloudBackups(updatedList);
      setFirestoreQuotaExceeded(false);
      const nowFormatted = formatBackupDateDisplay(new Date());
      localStorage.setItem('kronotask_last_cloud_sync', nowFormatted);
      setCloudSyncStatus({
        loading: false,
        lastSyncTime: nowFormatted,
        msg: `✓ Respaldo completo guardado (${updatedList.length} de 4 copias)`,
        isError: false,
      });
      return true;
    } catch (e: any) {
      console.error(e);
      setCloudSyncStatus((prev) => ({
        loading: false,
        lastSyncTime: prev.lastSyncTime,
        msg: e?.message || 'Error al subir respaldo a la nube',
        isError: true,
      }));
      return false;
    }
  };

  const handleRestoreCloudBackup = async (snapshot?: CloudBackupSnapshot): Promise<boolean> => {
    if (!currentUser) {
      setCloudSyncStatus({
        loading: false,
        lastSyncTime: null,
        msg: isKingsHubDelegated
          ? 'Accede mediante Kings Hub para restaurar desde la nube'
          : 'Inicia sesión con Google para restaurar la nube',
        isError: true,
      });
      return false;
    }
    setCloudSyncStatus((prev) => ({ ...prev, loading: true, msg: null }));
    try {
      const isActualSnapshot = Boolean(
        snapshot &&
        typeof snapshot === 'object' &&
        'id' in snapshot &&
        'createdAt' in snapshot &&
        'data' in snapshot &&
        (snapshot as any).data &&
        Array.isArray((snapshot as any).data?.tasks)
      );

      let targetSnapshot = isActualSnapshot ? snapshot : undefined;
      let availableBackups = cloudBackups;

      if (!targetSnapshot) {
        const list = await fetchCloudBackupsListUnified(
          currentUser,
          effectiveCloudProviderRef.current
        );
        setCloudBackups(list);
        availableBackups = list;
        if (list.length > 0) {
          targetSnapshot = list[0];
        }
      }

      if (targetSnapshot && targetSnapshot.data) {
        const data = targetSnapshot.data;

        const restoredTasks = deduplicateTasks(Array.isArray(data.tasks) ? data.tasks : []);
        tasksRef.current = restoredTasks;
        setTasks(restoredTasks);
        saveTasks(restoredTasks);

        const restoredBoards =
          Array.isArray(data.boards) && data.boards.length > 0 ? data.boards : boardsRef.current;
        boardsRef.current = restoredBoards;
        setBoards(restoredBoards);
        saveBoards(restoredBoards);

        const restoredTags = Array.isArray(data.tags) ? data.tags : [];
        setTags(restoredTags);
        saveTags(restoredTags);

        const restoredTypes =
          Array.isArray(data.customTypes) && data.customTypes.length > 0 ? data.customTypes : types;
        setTypes(restoredTypes);
        saveCustomTypes(restoredTypes);

        const restoredPriorities =
          Array.isArray(data.customPriorities) && data.customPriorities.length > 0
            ? data.customPriorities
            : priorities;
        setPriorities(restoredPriorities);
        saveCustomPriorities(restoredPriorities);

        const restoredQuadrantConfig = data.quadrantConfig || quadrantConfigRef.current;
        if (data.quadrantConfig) {
          quadrantConfigRef.current = data.quadrantConfig;
          setQuadrantConfig(data.quadrantConfig);
          saveQuadrantConfig(data.quadrantConfig);
        }

        if (data.theme) {
          setTheme(data.theme);
          saveTheme(data.theme);
        }

        if (data.acceptedCollisions && Array.isArray(data.acceptedCollisions)) {
          setAcceptedCollisions(data.acceptedCollisions);
          saveAcceptedCollisions(data.acceptedCollisions);
        }

        if (data.bgTone) {
          setBgTone(data.bgTone);
          saveBackgroundTone(data.bgTone);
        }

        if (data.planningPeriod) {
          setPlanningPeriod(data.planningPeriod);
          savePlanningPeriod(data.planningPeriod);
        }

        if (data.nationalHolidays) {
          const sanitizedHolidays = sanitizeHolidaysConfig(data.nationalHolidays);
          nationalHolidaysRef.current = sanitizedHolidays;
          setActiveHolidaysConfig(sanitizedHolidays);
          setNationalHolidays(sanitizedHolidays);
          saveNationalHolidays(sanitizedHolidays);
        }

        const restoredNotificationSchedule =
          data.notificationSchedule || notificationScheduleRef.current;
        if (data.notificationSchedule) {
          notificationScheduleRef.current = data.notificationSchedule;
          setNotificationSchedule(data.notificationSchedule);
          saveNotificationSchedule(data.notificationSchedule);
        }

        if (data.calendarSyncSettings) {
          calendarSyncSettingsRef.current = data.calendarSyncSettings;
          setCalendarSyncSettings(data.calendarSyncSettings);
          saveCalendarSyncSettings(data.calendarSyncSettings);
        }

        if (Array.isArray(data.sharedBoards)) {
          sharedBoardsRef.current = data.sharedBoards;
          setSharedBoards(data.sharedBoards);
          saveSharedBoards(data.sharedBoards);
        }

        if (Array.isArray(data.sharedSubscriptions)) {
          sharedSubscriptionsRef.current = data.sharedSubscriptions;
          setSharedSubscriptions(data.sharedSubscriptions);
          saveSharedSubscriptions(data.sharedSubscriptions);
        }

        if (
          data.currentBoardId &&
          (data.currentBoardId === 'master' ||
            restoredBoards.some((b) => b.id === data.currentBoardId))
        ) {
          setCurrentBoardId(data.currentBoardId);
        } else if (
          currentBoardId !== 'master' &&
          !restoredBoards.some((b) => b.id === currentBoardId)
        ) {
          setCurrentBoardId(restoredBoards[0]?.id || 'master');
        }

        if (selectedTask && !restoredTasks.some((t) => t.id === selectedTask.id)) {
          setSelectedTask(null);
          setIsTaskModalOpen(false);
        }

        scheduleTaskOSNotifications(
          restoredTasks,
          restoredQuadrantConfig,
          restoredNotificationSchedule,
          restoredTypes
        );

        if (realtimeSyncEnabledRef.current) {
          await replaceCloudRealtimeStateWithSnapshotUnified(
            currentUser,
            effectiveCloudProviderRef.current,
            {
              ...data,
              tasks: restoredTasks,
              boards: restoredBoards,
              tags: restoredTags,
              customTypes: restoredTypes,
              customPriorities: restoredPriorities,
              quadrantConfig: restoredQuadrantConfig,
              theme: data.theme || theme,
              acceptedCollisions: Array.isArray(data.acceptedCollisions)
                ? data.acceptedCollisions
                : acceptedCollisions,
              bgTone: data.bgTone || bgTone,
              planningPeriod: data.planningPeriod || planningPeriod,
              nationalHolidays: data.nationalHolidays
                ? sanitizeHolidaysConfig(data.nationalHolidays)
                : nationalHolidaysRef.current,
              notificationSchedule: restoredNotificationSchedule,
              calendarSyncSettings: data.calendarSyncSettings || calendarSyncSettingsRef.current,
              sharedBoards: Array.isArray(data.sharedBoards) ? data.sharedBoards : sharedBoardsRef.current,
              sharedSubscriptions: Array.isArray(data.sharedSubscriptions)
                ? data.sharedSubscriptions
                : sharedSubscriptionsRef.current,
            }
          );
        }

        const nowFormatted = formatBackupDateDisplay(
          targetSnapshot.createdAt ? new Date(targetSnapshot.createdAt) : new Date()
        );
        localStorage.setItem('kronotask_last_cloud_sync', nowFormatted);
        setCloudSyncStatus({
          loading: false,
          lastSyncTime: nowFormatted,
          msg: `✓ Copia restaurada: ${restoredTasks.length} tareas y ${restoredBoards.length} tableros (${availableBackups.length} disponibles)`,
          isError: false,
        });
        return true;
      } else {
        setCloudSyncStatus((prev) => ({
          loading: false,
          lastSyncTime: prev.lastSyncTime,
          msg: `Sin copia previa para ${currentUser.email}`,
          isError: true,
        }));
        return false;
      }
    } catch (e: any) {
      console.error(e);
      setCloudSyncStatus((prev) => ({
        loading: false,
        lastSyncTime: prev.lastSyncTime,
        msg: 'Error al restaurar desde la nube',
        isError: true,
      }));
      return false;
    }
  };

  const handleDeleteCloudBackup = async (backupId: string): Promise<boolean> => {
    if (!currentUser) return false;
    try {
      const updated = await deleteBackupUnified(
        currentUser,
        effectiveCloudProviderRef.current,
        backupId
      );
      setCloudBackups(updated);
      setCloudSyncStatus((prev) => ({
        ...prev,
        msg: '✓ Respaldo eliminado de la nube',
        isError: false,
      }));
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  };

  // Dynamic Theme Styling Effect
  useEffect(() => {
    if (theme) {
      document.documentElement.className = `theme-${theme.id}`;
      const primaryHex =
        theme.primaryColor === 'emerald'
          ? '#059669'
          : theme.primaryColor === 'amber'
          ? '#d97706'
          : theme.primaryColor === 'violet'
          ? '#7c3aed'
          : theme.primaryColor === 'slate'
          ? '#475569'
          : '#2563eb';
      document.documentElement.style.setProperty('--theme-primary-hex', primaryHex);
    }
  }, [theme]);

  // Safe interval for reminders and 4-day waiting state rollover
  useEffect(() => {
    const runCheck = () => {
      checkTaskRemindersAndSchedules(
        tasksRef.current,
        (notif) => {
          setInAppNotifications((prev) => [...prev, notif].slice(-60));
        },
        (autoTaskId) => {
          setTasks((prev) => {
            const updated = prev.map((t) =>
              t.id === autoTaskId
                ? { ...t, status: 'todo' as TaskStatus, waitingSince: null, updatedAt: new Date().toISOString() }
                : t
            );
            saveTasks(updated);
            return updated;
          });
        },
        quadrantConfigRef.current,
        notificationScheduleRef.current,
        typesRef.current
      );
    };

    runCheck();
    const interval = setInterval(() => {
      setTicker((t) => t + 1);
      runCheck();
    }, 10000);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        runCheck();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, []);

  const handleRunCalendarSync = async (
    mode: 'auto' | 'manual' = 'manual',
    overrideSettings?: CalendarSyncSettings,
    options?: { silentIfNoChanges?: boolean }
  ) => {
    const activeSettings = overrideSettings || calendarSyncSettingsRef.current;
    if (!activeSettings.masterEnabled) return;
    if (!activeSettings.google.enabled && !activeSettings.ics.enabled) {
      return;
    }
    if (isCalendarSyncingRef.current) return;

    isCalendarSyncingRef.current = true;
    setIsCalendarSyncing(true);
    if (!options?.silentIfNoChanges) {
      setCalendarSyncFeedback(null);
    }

    const todayKey = getLocalDateKey();
    if (mode === 'auto') {
      const markedSettings: CalendarSyncSettings = {
        ...activeSettings,
        lastAutoSyncDate: todayKey,
      };
      // Local-only tracking of daily check so automatic checks never consume cloud writes
      saveLocalCalendarSyncMeta(markedSettings);
    }

    try {
      const result = await runCalendarSyncAllEnabled({
        tasks: tasksRef.current,
        settings: activeSettings,
        boards: boardsRef.current,
      });

      if (result.skipped) {
        if (!options?.silentIfNoChanges) {
          setCalendarSyncFeedback({ message: result.reason || 'Sincronización omitida.', isError: false });
        }
        return;
      }

      if (result.createdCount > 0 || result.updatedCount > 0 || result.removedCount > 0) {
        updateTasks(result.nextTasks);
        if (currentUserRef.current && realtimeSyncEnabledRef.current) {
          syncTaskMutationsBatch(
            currentUserRef.current,
            result.changedTasks,
            result.removedTaskIds
          );
        }
      }

      if (result.missingPeriodicPrompts && result.missingPeriodicPrompts.length > 0) {
        const ackSet = loadAckMissingPeriodicSeries();
        const surfacedPrompts =
          mode === 'auto'
            ? result.missingPeriodicPrompts.filter((p) => !ackSet.has(p.seriesKey))
            : result.missingPeriodicPrompts;

        if (surfacedPrompts.length > 0) {
          setPendingMissingPeriodicPrompts((prev) => {
            const existingKeys = new Set(prev.map((p) => p.seriesKey));
            const additions = surfacedPrompts.filter((p) => !existingKeys.has(p.seriesKey));
            return additions.length > 0 ? [...prev, ...additions] : prev;
          });

          const firstPrompt = surfacedPrompts[0];
          const reasonLabel =
            firstPrompt.reason === 'completed_in_calendar'
              ? 'fue marcada como completada (✅) en el calendario'
              : 'ya no existe activa en el calendario';
          setInAppNotifications((prev) => [
            {
              id: `notif-cal-missing-periodic-${Date.now()}`,
              title:
                surfacedPrompts.length === 1
                  ? 'Tarea periódica sin seguimiento en calendario'
                  : `${surfacedPrompts.length} tareas periódicas ya no están en calendario`,
              body:
                surfacedPrompts.length === 1
                  ? `"${firstPrompt.title}" ${reasonLabel}, pero aquí quedan ${firstPrompt.pendingCount} tareas periódicas. Confirma si deseas finalizar el ciclo.`
                  : `"${firstPrompt.title}" y otras ${surfacedPrompts.length - 1} ya no están en el calendario, pero mantienen ciclos periódicos aquí.`,
              type: 'warning',
              timestamp: new Date().toISOString(),
              taskId: firstPrompt.anchorTaskId,
            },
            ...prev,
          ]);
        }
      }

      const summaryParts = [
        `${result.createdCount} creadas`,
        `${result.updatedCount} actualizadas`,
      ];
      if (result.removedCount > 0) {
        summaryParts.push(`${result.removedCount} eliminadas`);
      }
      const summaryText = summaryParts.join(' · ');
      const nowIso = new Date().toISOString();
      const updatedCfg: CalendarSyncSettings = {
        ...calendarSyncSettingsRef.current,
        lastAutoSyncDate: mode === 'auto' ? todayKey : calendarSyncSettingsRef.current.lastAutoSyncDate,
        lastManualSyncAt: nowIso,
        lastSyncSummary: summaryText,
        google: {
          ...calendarSyncSettingsRef.current.google,
          lastSyncedAt: result.googleSyncedAt || calendarSyncSettingsRef.current.google.lastSyncedAt,
        },
        ics: {
          ...calendarSyncSettingsRef.current.ics,
          feeds: calendarSyncSettingsRef.current.ics.feeds.map((f) =>
            result.syncedIcsFeedIds.includes(f.id) ? { ...f, lastSyncedAt: nowIso } : f
          ),
        },
      };
      saveLocalCalendarSyncMeta(updatedCfg);

      const hasChanges = result.createdCount > 0 || result.updatedCount > 0 || result.removedCount > 0;
      if (result.errors.length > 0) {
        if (!options?.silentIfNoChanges || hasChanges) {
          setCalendarSyncFeedback({
            message: `${summaryText} (${result.errors.join(' · ')})`,
            isError: result.createdCount === 0 && result.updatedCount === 0 && result.removedCount === 0,
          });
        }
      } else if (!options?.silentIfNoChanges || hasChanges) {
        setCalendarSyncFeedback({
          message: `Sincronización completada: ${summaryText} (${result.providerMessages.join(' · ') || 'al día'}).`,
          isError: false,
        });
      }
    } catch (err: any) {
      if (!options?.silentIfNoChanges) {
        setCalendarSyncFeedback({
          message: err?.message || 'Error al sincronizar calendarios.',
          isError: true,
        });
      }
    } finally {
      isCalendarSyncingRef.current = false;
      setIsCalendarSyncing(false);
    }
  };

  // Live Shared Boards: Owner Push, Owner Edit Merge, Recipient Subscriptions & URL ?share= Auto-Join
  const handleCreateOrActivateShare = async (params: {
    scope: 'board' | 'master';
    sourceBoardId: string;
    sourceBoardName: string;
    permission: SharedBoardPermission;
    allowedEditorEmails?: string[];
  }): Promise<SharedBoardConfig> => {
    const ownerKey = getOwnerIdentityKey();
    const ownerName =
      currentUserRef.current?.displayName ||
      currentUserRef.current?.email?.split('@')[0] ||
      'Usuario Taskings';
    const existing = sharedBoardsRef.current.find((s) =>
      params.scope === 'master'
        ? s.scope === 'master'
        : s.scope === 'board' && s.sourceBoardId === params.sourceBoardId
    );
    const nowIso = new Date().toISOString();
    const allowedEditorEmails = Array.from(
      new Set(
        (params.allowedEditorEmails ?? existing?.allowedEditorEmails ?? [])
          .map((email) => String(email || '').trim().toLowerCase())
          .filter((email) => email.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      )
    ).slice(0, 50);
    const config: SharedBoardConfig = existing
      ? {
          ...existing,
          ownerKey,
          ownerName,
          sourceBoardName: params.sourceBoardName,
          permission: params.permission,
          allowedEditorEmails,
          active: true,
          updatedAt: nowIso,
        }
      : {
          shareId: generateShareId(),
          ownerKey,
          ownerName,
          scope: params.scope,
          sourceBoardId: params.sourceBoardId,
          sourceBoardName: params.sourceBoardName,
          permission: params.permission,
          allowedEditorEmails,
          feedToken: generateFeedToken(),
          active: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

    await upsertSharedBoardConfig(config);
    const desiredTasks = filterTasksForSharedConfig(
      config,
      tasksRef.current,
      boardsRef.current,
      config.ownerKey
    );
    await syncSharedBoardActiveTasksDiff(config.shareId, desiredTasks, config);
    lastSyncedSharedFingerprintRef.current[config.shareId] = JSON.stringify(desiredTasks);

    const nextList = existing
      ? sharedBoardsRef.current.map((s) => (s.shareId === config.shareId ? config : s))
      : [...sharedBoardsRef.current, config];
    updateSharedBoardsState(nextList);
    return config;
  };

  const handleUpdateSharePermission = async (
    shareId: string,
    permission: SharedBoardPermission,
    allowedEditorEmails?: string[]
  ): Promise<void> => {
    const existing = sharedBoardsRef.current.find((s) => s.shareId === shareId);
    if (!existing) return;
    const patch: Partial<Pick<SharedBoardConfig, 'permission' | 'allowedEditorEmails'>> = {
      permission,
    };
    if (allowedEditorEmails !== undefined) {
      patch.allowedEditorEmails = Array.from(
        new Set(
          allowedEditorEmails
            .map((email) => String(email || '').trim().toLowerCase())
            .filter((email) => email.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        )
      ).slice(0, 50);
    }
    const updated = await updateSharedBoardMetadata(existing, patch);
    updateSharedBoardsState(
      sharedBoardsRef.current.map((s) => (s.shareId === shareId ? updated : s))
    );
  };

  const handleRegenerateFeedToken = async (shareId: string): Promise<void> => {
    const existing = sharedBoardsRef.current.find((s) => s.shareId === shareId);
    if (!existing) return;
    const updated = await updateSharedBoardMetadata(existing, { feedToken: generateFeedToken() });
    updateSharedBoardsState(
      sharedBoardsRef.current.map((s) => (s.shareId === shareId ? updated : s))
    );
  };

  const handleRevokeShare = async (shareId: string): Promise<void> => {
    await revokeAndDeleteSharedBoard(shareId);
    delete lastSyncedSharedFingerprintRef.current[shareId];
    updateSharedBoardsState(sharedBoardsRef.current.filter((s) => s.shareId !== shareId));
  };

  const handleJoinShareByInput = async (rawInput: string): Promise<void> => {
    const shareId = extractShareIdFromInput(rawInput) || rawInput.trim();
    if (!shareId) {
      throw new Error('Ingresa un enlace en vivo de Taskings o un código sh-...');
    }
    const preview = await fetchSharedBoardPreview(shareId);
    if (!preview) {
      throw new Error('No se encontró ese tablero compartido o fue desactivado por su creador.');
    }

    pendingShareTasksRef.current[shareId] = preview.tasks;

    const originMap = new Map<string, { id: string; name: string; count: number }>();
    const events: ExternalCalendarEvent[] = preview.tasks.map((rt) => {
      if (rt.originBoardName) {
        const key = rt.originBoardId || rt.originBoardName;
        const curr = originMap.get(key);
        if (curr) curr.count += 1;
        else originMap.set(key, { id: key, name: rt.originBoardName, count: 1 });
      }
      return {
        source: 'ics',
        externalEventId: rt.id,
        externalCalendarId: shareId,
        externalCalendarName: preview.config.sourceBoardName,
        title: rt.title,
        description: rt.description,
        startDate: rt.startDate,
        endDate: rt.endDate,
        meetingUrl: rt.meetingUrl,
        targetBoardId: boardsRef.current[0]?.id || 'board-work',
        originBoardId: rt.originBoardId,
        originBoardName: rt.originBoardName,
        priority: rt.priority,
        type: rt.type,
        tags: rt.tags,
      };
    });

    setPendingIcsImport({
      sourceType: 'krono_share',
      calendarName: preview.config.sourceBoardName || 'Tablero Compartido',
      feedId: shareId,
      events,
      defaultBoardId: boardsRef.current[0]?.id || 'board-work',
      defaultMode: 'merge',
      originBoards: Array.from(originMap.values()),
      shareMeta: {
        shareId: preview.config.shareId,
        ownerName: preview.config.ownerName,
        permission: preview.config.permission,
        scope: preview.config.scope,
      },
    });
  };

  const handleToggleShareSubscription = (shareId: string, enabled: boolean) => {
    updateSharedSubscriptionsState(
      sharedSubscriptionsRef.current.map((s) => (s.shareId === shareId ? { ...s, enabled } : s))
    );
  };

  const handleRemoveShareSubscription = (shareId: string) => {
    updateSharedSubscriptionsState(
      sharedSubscriptionsRef.current.filter((s) => s.shareId !== shareId)
    );
  };

  // Detect ?share=<shareId> on initial load
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const shareParam = params.get('share');
    if (!shareParam) return;

    params.delete('share');
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash || ''}`;
    try {
      window.history.replaceState({}, '', nextUrl);
    } catch {
      // ignore history errors
    }

    handleJoinShareByInput(shareParam).catch((err) => {
      setConfirmModal({
        isOpen: true,
        title: 'Enlace Compartido No Disponible',
        message: err?.message || 'No se pudo abrir el tablero compartido.',
        confirmText: 'Entendido',
        isDestructive: false,
        onConfirm: () => setConfirmModal((prev) => ({ ...prev, isOpen: false })),
      });
    });
  }, []);

  // Owner Mirror Effect: automatically propagate active pending tasks to /shared_boards/{shareId}/tasks
  useEffect(() => {
    const activeShares = sharedBoards.filter((s) => s.active);
    if (activeShares.length === 0) return;

    const timer = setTimeout(() => {
      activeShares.forEach(async (cfg) => {
        try {
          const desired = filterTasksForSharedConfig(
            cfg,
            tasksRef.current,
            boardsRef.current,
            cfg.ownerKey
          );
          const fp = JSON.stringify(desired);
          if (lastSyncedSharedFingerprintRef.current[cfg.shareId] === fp) {
            return;
          }
          await syncSharedBoardActiveTasksDiff(cfg.shareId, desired, cfg);
          lastSyncedSharedFingerprintRef.current[cfg.shareId] = fp;
          try {
            localStorage.setItem(
              'kronotask_shared_fp_v1',
              JSON.stringify(lastSyncedSharedFingerprintRef.current)
            );
          } catch {
            // ignore storage errors
          }
        } catch (err) {
          console.warn(`[SharedBoard] owner mirror error (${cfg.shareId}):`, err);
        }
      });
    }, 550);

    return () => clearTimeout(timer);
  }, [tasks, boards, sharedBoards, currentUser]);

  // Owner Editable Collaboration Listener: absorb collaborator edits (never completions)
  const editableShareIdsKey = sharedBoards
    .filter((s) => s.active && s.permission === 'edit')
    .map((s) => s.shareId)
    .sort()
    .join('|');

  useEffect(() => {
    if (!editableShareIdsKey) return;
    const shareIds = editableShareIdsKey.split('|').filter(Boolean);
    const unsubs: (() => void)[] = [];

    shareIds.forEach((shareId) => {
      const unsub = subscribeToSharedBoardTasks(shareId, (remoteTasks) => {
        const cfg = sharedBoardsRef.current.find((s) => s.shareId === shareId && s.active);
        if (!cfg || cfg.permission !== 'edit') return;

        const { nextTasks, changedTasks } = mergeCollaboratorEditsIntoOwnerTasks({
          config: cfg,
          remoteTasks,
          ownerTasks: tasksRef.current,
          ownerBoards: boardsRef.current,
        });

        if (changedTasks.length > 0) {
          const desired = filterTasksForSharedConfig(
            cfg,
            nextTasks,
            boardsRef.current,
            cfg.ownerKey
          );
          lastSyncedSharedFingerprintRef.current[cfg.shareId] = JSON.stringify(desired);
          updateTasks(nextTasks);
          if (currentUserRef.current && realtimeSyncEnabledRef.current) {
            changedTasks.forEach((ct) => syncSingleTaskToCloud(currentUserRef.current!, ct));
          }
        }
      });
      unsubs.push(unsub);
    });

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [editableShareIdsKey]);

  // Recipient Live Subscriptions Effect: listen to metadata + active tasks of subscribed shared boards
  const activeSubscriptionsKey = sharedSubscriptions
    .filter((s) => s.enabled)
    .map((s) => `${s.shareId}:${s.permission}:${s.targetMode}:${s.targetBoardId}`)
    .sort()
    .join('|');

  useEffect(() => {
    if (!activeSubscriptionsKey) return;
    const enabledSubs = sharedSubscriptionsRef.current.filter((s) => s.enabled);
    const unsubs: (() => void)[] = [];

    enabledSubs.forEach((sub) => {
      const unsubMeta = subscribeToSharedBoardMeta(
        sub.shareId,
        (remoteMeta) => {
          const current = sharedSubscriptionsRef.current.find((s) => s.shareId === sub.shareId);
          if (!current) return;
          if (
            current.permission !== remoteMeta.permission ||
            current.title !== remoteMeta.sourceBoardName ||
            current.ownerName !== remoteMeta.ownerName
          ) {
            const nextSubs = sharedSubscriptionsRef.current.map((s) =>
              s.shareId === sub.shareId
                ? {
                    ...s,
                    permission: remoteMeta.permission,
                    title: remoteMeta.sourceBoardName,
                    ownerName: remoteMeta.ownerName,
                  }
                : s
            );
            updateSharedSubscriptionsState(nextSubs);

            const touchedTasks: TaskItem[] = [];
            const nextTasks = tasksRef.current.map((t) => {
              if (t.sharedSourceId === sub.shareId && t.sharedPermission !== remoteMeta.permission) {
                const updatedTask = { ...t, sharedPermission: remoteMeta.permission };
                touchedTasks.push(updatedTask);
                return updatedTask;
              }
              return t;
            });
            if (touchedTasks.length > 0) {
              updateTasks(nextTasks);
              if (currentUserRef.current && realtimeSyncEnabledRef.current) {
                touchedTasks.forEach((tt) => syncSingleTaskToCloud(currentUserRef.current!, tt));
              }
            }
          }
        },
        () => {
          const current = sharedSubscriptionsRef.current.find((s) => s.shareId === sub.shareId);
          if (!current || !current.enabled) return;
          updateSharedSubscriptionsState(
            sharedSubscriptionsRef.current.map((s) =>
              s.shareId === sub.shareId ? { ...s, enabled: false } : s
            )
          );
          setInAppNotifications((prev) => [
            {
              id: `share-revoked-${sub.shareId}-${Date.now()}`,
              title: 'Enlace compartido desactivado',
              body: `El creador revocó el acceso en vivo a "${sub.title}". Tus tareas completadas siguen en tu historial.`,
              type: 'warning',
              timestamp: new Date().toISOString(),
            },
            ...prev,
          ]);
        }
      );

      const unsubTasks = subscribeToSharedBoardTasks(sub.shareId, (remoteTasks) => {
        const latestSub = sharedSubscriptionsRef.current.find((s) => s.shareId === sub.shareId);
        if (!latestSub || !latestSub.enabled) return;

        const merged = mergeIncomingSharedTasks({
          subscription: latestSub,
          permission: latestSub.permission,
          remoteTasks,
          existingTasks: tasksRef.current,
          existingBoards: boardsRef.current,
        });

        if (merged.createdBoards.length > 0) {
          boardsRef.current = merged.nextBoards;
          setBoards(merged.nextBoards);
          saveBoards(merged.nextBoards);
          if (currentUserRef.current && realtimeSyncEnabledRef.current) {
            syncSettingsToCloud(currentUserRef.current, { boards: merged.nextBoards });
          }
        }

        if (
          JSON.stringify(merged.updatedOriginBoardMap) !==
          JSON.stringify(latestSub.originBoardMap || {})
        ) {
          updateSharedSubscriptionsState(
            sharedSubscriptionsRef.current.map((s) =>
              s.shareId === latestSub.shareId
                ? {
                    ...s,
                    originBoardMap: merged.updatedOriginBoardMap,
                    lastSyncedAt: new Date().toISOString(),
                  }
                : s
            )
          );
        }

        if (
          merged.createdTasks.length > 0 ||
          merged.updatedTasks.length > 0 ||
          merged.removedTaskIds.length > 0
        ) {
          updateTasks(merged.nextTasks);
          if (currentUserRef.current && realtimeSyncEnabledRef.current) {
            syncTaskMutationsBatch(
              currentUserRef.current,
              [...merged.createdTasks, ...merged.updatedTasks],
              merged.removedTaskIds
            );
          }
        }
      });

      unsubs.push(unsubMeta, unsubTasks);
    });

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [activeSubscriptionsKey]);

  const handleRequestIcsUrlImport = async (rawUrl: string, feedName?: string) => {
    const cfg = calendarSyncSettingsRef.current;
    const preview = await previewRemoteIcsFeed(
      rawUrl,
      feedName || 'Calendario Outlook',
      cfg.syncDaysBehind || 1,
      cfg.syncDaysAhead || 30
    );
    const defaultBoardId = resolveTeamsBoardId(boardsRef.current);
    const feedId = `ics-${Date.now()}`;
    const events: ExternalCalendarEvent[] = preview.events.map((ev) => ({
      source: 'ics' as const,
      externalEventId: `${feedId}::${ev.externalEventId}`,
      externalCalendarId: feedId,
      externalCalendarName: preview.detectedCalendarName,
      title: ev.title,
      description: ev.description,
      startDate: ev.startDate,
      endDate: ev.endDate,
      meetingUrl: ev.meetingUrl,
      targetBoardId: defaultBoardId,
      originBoardId: ev.originBoardId,
      originBoardName: ev.originBoardName,
      priority: ev.priority,
      type: ev.type,
      tags: ev.tags,
      assignee: ev.assignee,
      status: ev.kronoStatus,
      completedAt: ev.completedAt,
      completionOutcome: ev.completionOutcome,
    }));

    setPendingIcsImport({
      sourceType: 'url',
      calendarName: feedName || preview.detectedCalendarName || 'Calendario Outlook',
      url: preview.normalizedUrl,
      feedId,
      events,
      defaultBoardId,
      defaultMode: 'merge',
      originBoards: preview.originBoards,
    });
  };

  const handleRequestIcsFileImport = (content: string, fileName: string) => {
    const cfg = calendarSyncSettingsRef.current;
    const defaultBoardId = resolveTeamsBoardId(boardsRef.current);
    const feedId = `local-${fileName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
    const cleanName = fileName.replace(/\.ics$/i, '');
    const now = Date.now();
    const windowStart = now - (cfg.syncDaysBehind || 1) * 24 * 60 * 60 * 1000;
    const windowEnd = now + (cfg.syncDaysAhead || 30) * 24 * 60 * 60 * 1000;
    const knownIdsForFeed = new Set<string>();
    for (const t of tasksRef.current) {
      if (t.externalSource === 'ics' && t.externalEventId) {
        const coreId = getCoreExternalEventId(t.externalEventId);
        if (coreId) knownIdsForFeed.add(coreId);
      }
    }
    const detailed = parseIcsContentDetailed(
      content,
      cleanName,
      windowStart,
      windowEnd,
      knownIdsForFeed.size > 0 ? { alwaysIncludeEventIds: knownIdsForFeed } : undefined
    );
    const events: ExternalCalendarEvent[] = detailed.events.map((ev) => ({
      source: 'ics' as const,
      externalEventId: `${feedId}::${ev.externalEventId}`,
      externalCalendarId: feedId,
      externalCalendarName: ev.calendarName || cleanName,
      title: ev.title,
      description: ev.description,
      startDate: ev.startDate,
      endDate: ev.endDate,
      meetingUrl: ev.meetingUrl,
      targetBoardId: defaultBoardId,
      originBoardId: ev.originBoardId,
      originBoardName: ev.originBoardName,
      priority: ev.priority,
      type: ev.type,
      tags: ev.tags,
      assignee: ev.assignee,
      status: ev.kronoStatus,
      completedAt: ev.completedAt,
      completionOutcome: ev.completionOutcome,
    }));

    setPendingIcsImport({
      sourceType: 'file',
      calendarName: detailed.calendarName || events[0]?.externalCalendarName || cleanName || 'Calendario ICS',
      fileName,
      feedId,
      events,
      defaultBoardId,
      defaultMode: 'merge',
      originBoards: detailed.originBoards,
    });
  };

  const handleConfirmIcsImport = (choice: IcsImportConfirmationChoice) => {
    let finalBoardId = choice.targetBoardId;
    let finalBoardName =
      boardsRef.current.find((b) => b.id === finalBoardId)?.name || 'Tablero';

    if (choice.targetMode === 'single_board' && choice.boardChoice === 'new') {
      const newBoard: Board = {
        id: `board-${Date.now()}`,
        name: choice.newBoardName,
        description:
          choice.pending.sourceType === 'krono_share'
            ? `Tablero compartido (${choice.pending.calendarName})`
            : `Calendario importado (${choice.pending.calendarName})`,
        color: choice.pending.sourceType === 'krono_share' ? '#4f46e5' : '#0d9488',
        includeInMaster: true,
        createdAt: new Date().toISOString(),
      };
      const nextBoards = [...boardsRef.current, newBoard];
      boardsRef.current = nextBoards;
      setBoards(nextBoards);
      saveBoards(nextBoards);
      if (currentUserRef.current && realtimeSyncEnabledRef.current) {
        syncSettingsToCloud(currentUserRef.current, { boards: nextBoards });
      }
      finalBoardId = newBoard.id;
      finalBoardName = newBoard.name;
      setCurrentBoardId(newBoard.id);
    }

    // 1. Live KronoTask Share subscription
    if (choice.pending.sourceType === 'krono_share' && choice.pending.shareMeta) {
      const shareMeta = choice.pending.shareMeta;
      const nowIso = new Date().toISOString();
      const cachedRecords = pendingShareTasksRef.current[shareMeta.shareId];
      const remoteTasks: SharedTaskRecord[] =
        cachedRecords ||
        choice.pending.events.map((ev) => ({
          id: ev.externalEventId,
          originBoardId: ev.originBoardId || 'board-work',
          originBoardName: ev.originBoardName || choice.pending.calendarName,
          title: ev.title,
          description: ev.description,
          status: 'todo',
          startDate: ev.startDate,
          endDate: ev.endDate,
          priority: ev.priority || 'media',
          type: ev.type || 'tarea',
          tags: ev.tags || [],
          assignee: ev.assignee,
          meetingUrl: ev.meetingUrl,
          updatedBy: shareMeta.ownerName,
          createdAt: nowIso,
          updatedAt: nowIso,
        }));

      const existingSub = sharedSubscriptionsRef.current.find(
        (s) => s.shareId === shareMeta.shareId
      );
      const baseSub: SharedBoardSubscription = {
        shareId: shareMeta.shareId,
        title: choice.pending.calendarName,
        ownerName: shareMeta.ownerName,
        scope: shareMeta.scope,
        permission: shareMeta.permission,
        targetMode: choice.targetMode,
        targetBoardId: finalBoardId,
        originBoardMap: existingSub?.originBoardMap || {},
        enabled: true,
        lastSyncedAt: nowIso,
        createdAt: existingSub?.createdAt || nowIso,
      };

      const merged = mergeIncomingSharedTasks({
        subscription: baseSub,
        permission: shareMeta.permission,
        remoteTasks,
        existingTasks: tasksRef.current,
        existingBoards: boardsRef.current,
      });

      if (merged.createdBoards.length > 0) {
        boardsRef.current = merged.nextBoards;
        setBoards(merged.nextBoards);
        saveBoards(merged.nextBoards);
        if (currentUserRef.current && realtimeSyncEnabledRef.current) {
          syncSettingsToCloud(currentUserRef.current, { boards: merged.nextBoards });
        }
      }

      const finalizedSub: SharedBoardSubscription = {
        ...baseSub,
        originBoardMap: merged.updatedOriginBoardMap,
      };
      const nextSubs = existingSub
        ? sharedSubscriptionsRef.current.map((s) =>
            s.shareId === finalizedSub.shareId ? finalizedSub : s
          )
        : [...sharedSubscriptionsRef.current, finalizedSub];
      updateSharedSubscriptionsState(nextSubs);

      if (
        merged.createdTasks.length > 0 ||
        merged.updatedTasks.length > 0 ||
        merged.removedTaskIds.length > 0
      ) {
        updateTasks(merged.nextTasks);
        if (currentUserRef.current && realtimeSyncEnabledRef.current) {
          syncTaskMutationsBatch(
            currentUserRef.current,
            [...merged.createdTasks, ...merged.updatedTasks],
            merged.removedTaskIds
          );
        }
      }

      if (choice.targetMode === 'single_board') {
        setCurrentBoardId(finalBoardId);
      } else if (merged.createdBoards[0]) {
        setCurrentBoardId(merged.createdBoards[0].id);
      }

      delete pendingShareTasksRef.current[shareMeta.shareId];
      setCalendarSyncFeedback({
        message: `Conectado en vivo a "${choice.pending.calendarName}": ${merged.createdTasks.length} agregadas · ${merged.updatedTasks.length} actualizadas.`,
        isError: false,
      });
      setInAppNotifications((prev) => [
        {
          id: `share-joined-${shareMeta.shareId}-${Date.now()}`,
          title: `Conectado a "${choice.pending.calendarName}"`,
          body:
            choice.targetMode === 'per_origin_board'
              ? `Se sincronizarán los cambios en vivo separados por tablero de origen.`
              : `Se sincronizarán los cambios en vivo en "${finalBoardName}".`,
          type: 'success',
          timestamp: nowIso,
        },
        ...prev,
      ]);
      setPendingIcsImport(null);
      return;
    }

    const eventsToImport = choice.filteredEvents;

    // 2. Standard .ics URL or File with per_origin_board separation
    if (choice.targetMode === 'per_origin_board') {
      const workingBoards = [...boardsRef.current];
      const originToBoardId = new Map<string, string>();
      const palette = ['#2563eb', '#0d9488', '#6366f1', '#d97706', '#059669', '#e11d48'];
      let boardsAdded = false;

      const mappedEvents = eventsToImport.map((ev) => {
        const originName = (ev.originBoardName || '').trim();
        if (!originName) {
          return { ...ev, targetBoardId: finalBoardId };
        }
        const originKey = (ev.originBoardId || originName).toLowerCase();
        let resolvedId = originToBoardId.get(originKey);
        if (!resolvedId) {
          const matchByName = workingBoards.find(
            (b) => b.name.trim().toLowerCase() === originName.toLowerCase()
          );
          if (matchByName) {
            resolvedId = matchByName.id;
          } else {
            resolvedId = `board-ics-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            workingBoards.push({
              id: resolvedId,
              name: originName,
              description: `Importado desde ${choice.pending.calendarName}`,
              color: palette[workingBoards.length % palette.length],
              includeInMaster: true,
              createdAt: new Date().toISOString(),
            });
            boardsAdded = true;
          }
          originToBoardId.set(originKey, resolvedId);
        }
        return { ...ev, targetBoardId: resolvedId };
      });

      if (boardsAdded) {
        boardsRef.current = workingBoards;
        setBoards(workingBoards);
        saveBoards(workingBoards);
        if (currentUserRef.current && realtimeSyncEnabledRef.current) {
          syncSettingsToCloud(currentUserRef.current, { boards: workingBoards });
        }
      }

      const upsert = upsertCalendarEventsIntoTasks(
        tasksRef.current,
        mappedEvents,
        finalBoardId,
        calendarSyncSettingsRef.current.dismissedEventIds,
        choice.autoPeriodicFollowUp
          ? { autoPeriodicFollowUpFeedIds: new Set([choice.pending.feedId]) }
          : undefined
      );
      if (upsert.createdCount > 0 || upsert.updatedCount > 0) {
        updateTasks(upsert.nextTasks);
        if (currentUserRef.current && realtimeSyncEnabledRef.current) {
          syncTaskMutationsBatch(currentUserRef.current, upsert.changedTasks, []);
        }
      }

      const summaryText = `${upsert.createdCount} creadas · ${upsert.updatedCount} actualizadas`;
      setCalendarSyncFeedback({
        message: `Importado por origen: ${summaryText}.`,
        isError: false,
      });
      setPendingIcsImport(null);
      return;
    }

    // 3. Standard single-board .ics import
    const result = applyCalendarImportWithMode({
      existingTasks: tasksRef.current,
      incomingEvents: eventsToImport,
      targetBoardId: finalBoardId,
      mode: choice.mode,
      scopeCalendarId: choice.pending.feedId,
      dismissedEventIds: calendarSyncSettingsRef.current.dismissedEventIds,
      autoPeriodicFollowUp: choice.autoPeriodicFollowUp,
    });

    if (result.createdCount > 0 || result.updatedCount > 0 || result.removedCount > 0) {
      updateTasks(result.nextTasks);
      if (currentUserRef.current && realtimeSyncEnabledRef.current) {
        syncTaskMutationsBatch(
          currentUserRef.current,
          result.changedTasks,
          result.removedTaskIds
        );
      }
    }

    const nowIso = new Date().toISOString();
    const currentCfg = calendarSyncSettingsRef.current;
    let nextIcsCfg = currentCfg.ics;

    if (choice.pending.sourceType === 'url' && choice.pending.url && choice.saveRecurringFeed) {
      const existingIdx = currentCfg.ics.feeds.findIndex(
        (f) => f.url && f.url === choice.pending.url
      );
      const recurringMode =
        choice.mode === 'overwrite_board' ? 'overwrite_synced' : choice.mode;
      const feedEntry = {
        id: choice.pending.feedId,
        name: choice.pending.calendarName,
        url: choice.pending.url,
        boardId: finalBoardId,
        enabled: true,
        importMode: recurringMode,
        onlyFlaggedFollowUps: choice.onlyFlaggedFollowUps,
        autoPeriodicFollowUp: choice.autoPeriodicFollowUp,
        lastSyncedAt: nowIso,
        eventCount: eventsToImport.length,
      };
      const nextFeeds =
        existingIdx >= 0
          ? currentCfg.ics.feeds.map((f, idx) => (idx === existingIdx ? { ...feedEntry, id: f.id } : f))
          : [...currentCfg.ics.feeds, feedEntry];
      nextIcsCfg = {
        ...currentCfg.ics,
        enabled: true,
        feeds: nextFeeds,
      };
    }

    const summaryParts = [
      `${result.createdCount} creadas`,
      `${result.updatedCount} actualizadas`,
    ];
    if (result.removedCount > 0) {
      summaryParts.push(`${result.removedCount} reemplazadas`);
    }
    const summaryText = summaryParts.join(' · ');

    handleCalendarSyncSettingsChange({
      ...currentCfg,
      masterEnabled:
        choice.pending.sourceType === 'url' && choice.saveRecurringFeed
          ? true
          : currentCfg.masterEnabled,
      lastManualSyncAt: nowIso,
      lastSyncSummary: summaryText,
      ics: nextIcsCfg,
    });

    setCalendarSyncFeedback({
      message: `Importado en "${finalBoardName}": ${summaryText}.`,
      isError: false,
    });
    setPendingIcsImport(null);
  };

  const handleImportLocalIcsFile = (content: string, fileName: string, targetBoardId: string) => {
    const feedId = `local-${fileName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
    const knownIdsForFeed = new Set<string>();
    for (const t of tasksRef.current) {
      if (t.externalSource === 'ics' && t.externalEventId) {
        const coreId = getCoreExternalEventId(t.externalEventId);
        if (coreId) knownIdsForFeed.add(coreId);
      }
    }
    const events = parseLocalIcsFileToEvents(
      content,
      fileName.replace(/\.ics$/i, ''),
      feedId,
      targetBoardId || resolveTeamsBoardId(boardsRef.current),
      calendarSyncSettingsRef.current.syncDaysBehind || 1,
      calendarSyncSettingsRef.current.syncDaysAhead || 30,
      knownIdsForFeed.size > 0 ? knownIdsForFeed : undefined
    );
    const upsert = upsertCalendarEventsIntoTasks(
      tasksRef.current,
      events,
      targetBoardId || resolveTeamsBoardId(boardsRef.current),
      calendarSyncSettingsRef.current.dismissedEventIds
    );
    if (
      upsert.createdCount > 0 ||
      upsert.updatedCount > 0 ||
      (upsert.removedTaskIds && upsert.removedTaskIds.length > 0)
    ) {
      updateTasks(upsert.nextTasks);
      if (currentUserRef.current && realtimeSyncEnabledRef.current) {
        syncTaskMutationsBatch(
          currentUserRef.current,
          upsert.changedTasks,
          upsert.removedTaskIds || []
        );
      }
    }
    const summaryText = `${upsert.createdCount} creadas · ${upsert.updatedCount} actualizadas`;
    saveLocalCalendarSyncMeta({
      ...calendarSyncSettingsRef.current,
      lastManualSyncAt: new Date().toISOString(),
      lastSyncSummary: summaryText,
    });
    setCalendarSyncFeedback({
      message: `Archivo "${fileName}" procesado: ${summaryText}.`,
      isError: false,
    });
  };

  // Daily 08:30 AM + Throttled Foreground Calendar Sync (every 3 min on open/resume to catch rescheduled tasks, cancellations, and To Do updates)
  useEffect(() => {
    const FOREGROUND_SYNC_COOLDOWN_MS = 3 * 60 * 1000;

    const evaluateCalendarSync = (allowCooldownRefresh: boolean) => {
      if (
        currentUserRef.current &&
        realtimeSyncEnabledRef.current &&
        !cloudHydrationSettledRef.current
      ) {
        return;
      }
      const cfg = calendarSyncSettingsRef.current;
      if (!cfg.masterEnabled) return;
      if (!cfg.google.enabled && !cfg.ics.enabled) return;

      const todayKey = getLocalDateKey();
      const needsDailySync =
        cfg.lastAutoSyncDate !== todayKey &&
        isPastDailyScheduleTime(cfg.dailyAutoSyncTime || '08:30');

      if (needsDailySync) {
        handleRunCalendarSync('auto', cfg);
        return;
      }

      if (allowCooldownRefresh) {
        const lastSyncMs = cfg.lastManualSyncAt ? new Date(cfg.lastManualSyncAt).getTime() : 0;
        const elapsed = Date.now() - (Number.isFinite(lastSyncMs) ? lastSyncMs : 0);
        if (elapsed >= FOREGROUND_SYNC_COOLDOWN_MS) {
          handleRunCalendarSync('auto', cfg, { silentIfNoChanges: true });
        }
      }
    };

    triggerPendingCalendarSyncRef.current = () => evaluateCalendarSync(true);

    const startupTimer = setTimeout(() => evaluateCalendarSync(true), 3000);
    const interval = setInterval(() => evaluateCalendarSync(false), 30000);
    const handleForeground = () => {
      if (document.visibilityState === 'visible') {
        evaluateCalendarSync(true);
      }
    };
    document.addEventListener('visibilitychange', handleForeground);
    window.addEventListener('focus', handleForeground);
    window.addEventListener('online', handleForeground);

    return () => {
      triggerPendingCalendarSyncRef.current = null;
      clearTimeout(startupTimer);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleForeground);
      window.removeEventListener('focus', handleForeground);
      window.removeEventListener('online', handleForeground);
    };
  }, []);

  const handleExtendTaskTime = (
    taskId: string,
    minutesToAdd: number,
    options?: { logInAppNotification?: boolean }
  ) => {
    if (!taskId || !Number.isFinite(minutesToAdd) || minutesToAdd <= 0) return;

    const target = tasksRef.current.find((t) => t.id === taskId);
    if (!target || target.status === 'done') return;

    const now = Date.now();
    const currentEndMs = new Date(target.endDate).getTime();
    const baseMs = isNaN(currentEndMs) ? now : Math.max(now, currentEndMs);
    const updatedNewEndIso = new Date(baseMs + minutesToAdd * 60 * 1000).toISOString();

    const updatedTask: TaskItem = {
      ...target,
      endDate: updatedNewEndIso,
      updatedAt: new Date(now).toISOString(),
    };

    const nextTasks = tasksRef.current.map((t) => (t.id === taskId ? updatedTask : t));
    tasksRef.current = nextTasks;
    setTasks(nextTasks);
    saveTasks(nextTasks);
    clearTaskNotificationCache(taskId);
    scheduleTaskOSNotifications(
      nextTasks,
      quadrantConfigRef.current,
      notificationScheduleRef.current,
      typesRef.current
    );

    if (currentUserRef.current && realtimeSyncEnabledRef.current) {
      syncSingleTaskToCloud(currentUserRef.current, updatedTask);
    }

    if (options?.logInAppNotification) {
      const label =
        minutesToAdd >= 24 * 60 && minutesToAdd % (24 * 60) === 0
          ? `+${minutesToAdd / (24 * 60)} día(s)`
          : minutesToAdd >= 60 && minutesToAdd % 60 === 0
          ? `+${minutesToAdd / 60} h`
          : `+${minutesToAdd} min`;
      const newEndDateObj = new Date(updatedNewEndIso);
      const formattedEnd = `${newEndDateObj.toLocaleDateString([], {
        day: '2-digit',
        month: 'short',
      })} ${newEndDateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

      setInAppNotifications((prev) => [
        {
          id: `extend-${taskId}-${now}`,
          title: `⏱️ Tiempo extendido (${label}): ${updatedTask.title}`,
          body: `Nueva fecha límite: ${formattedEnd}`,
          type: 'success',
          timestamp: new Date(now).toISOString(),
          taskId: updatedTask.id,
        },
        ...prev,
      ]);
    }
  };

  const unwrapQuadrantSummaryInApp = (
    notifIdToRemove: string | null,
    quadrant: 1 | 2,
    taskIds: string[]
  ) => {
    const now = Date.now();
    const activeById = new Map(
      tasksRef.current.filter((t) => t && t.status !== 'done').map((t) => [t.id, t])
    );
    let targetTasks = taskIds
      .map((id) => activeById.get(id))
      .filter((t): t is TaskItem => Boolean(t));

    if (targetTasks.length === 0) {
      const summaries = buildQuadrantSummaries(
        tasksRef.current,
        quadrantConfigRef.current,
        now
      );
      targetTasks = (quadrant === 1 ? summaries.q1?.tasks : summaries.q2?.tasks) || [];
    }

    const individualNotifs: InAppNotification[] = targetTasks.map((task, idx) => {
      const endMs = new Date(task.endDate).getTime();
      const isOverdue = !isNaN(endMs) && now >= endMs;
      const endDateObj = new Date(task.endDate);
      const formattedEnd = isNaN(endMs)
        ? task.endDate
        : `${endDateObj.toLocaleDateString([], {
            day: '2-digit',
            month: 'short',
          })} ${endDateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
      const prefix = quadrant === 1 ? '🔥 Q1' : '⚡ Q2';
      return {
        id: `unwrap-q${quadrant}-${task.id}-${now}-${idx}`,
        title: `${prefix} · ${task.title}`,
        body: isOverdue
          ? `🚨 Vencida (${formattedEnd})`
          : quadrant === 1
          ? `⏳ En proceso (Límite: ${formattedEnd})`
          : `⏰ Inicia pronto (${new Date(task.startDate).toLocaleDateString([], { day: '2-digit', month: 'short' })})`,
        type: isOverdue ? 'overdue' : quadrant === 1 ? 'warning' : 'info',
        timestamp: new Date(now).toISOString(),
        taskId: task.id,
      };
    });

    setInAppNotifications((prev) => {
      const filtered = prev.filter((n) => {
        if (notifIdToRemove) return n.id !== notifIdToRemove;
        return n.quadrant !== quadrant;
      });
      return [...individualNotifs, ...filtered];
    });
  };

  // Register Android OS notification action buttons (+15m, +1h, +1d), summary unwrap & tap-to-open listener
  useEffect(() => {
    const cleanup = registerNotificationActionListener({
      onExtendTaskTime: (taskId, minutesToAdd) => {
        handleExtendTaskTime(taskId, minutesToAdd, { logInAppNotification: true });
      },
      onOpenTask: (taskId) => {
        const found = tasksRef.current.find((t) => t.id === taskId);
        if (found) {
          setSelectedTask(found);
          setIsTaskModalOpen(true);
        }
      },
      getTasks: () => tasksRef.current,
      getQuadrantConfig: () => quadrantConfigRef.current,
      onListQuadrantSummary: (quadrant, taskIds) => {
        setInAppNotifications((prev) => {
          if (prev.some((n) => n.quadrant === quadrant)) return prev;
          const nowMs = Date.now();
          const summaries = buildQuadrantSummaries(
            tasksRef.current,
            quadrantConfigRef.current,
            nowMs
          );
          const target = quadrant === 1 ? summaries.q1 : summaries.q2;
          if (!target) return prev;
          return [
            {
              id: `os-briefing-q${quadrant}-${nowMs}`,
              title: target.title,
              body: target.largeBody,
              type: quadrant === 1 ? 'warning' : 'info',
              timestamp: new Date(nowMs).toISOString(),
              quadrant,
              taskIds: taskIds.length > 0 ? taskIds : target.taskIds,
            },
            ...prev,
          ];
        });
        setIsNotificationsModalOpen(true);
      },
      onUnwrapQuadrantSummary: (quadrant, taskIds) => {
        unwrapQuadrantSummaryInApp(null, quadrant, taskIds);
      },
    });
    return cleanup;
  }, []);

  // One-time startup sweep: prune any historical duplicate tasks locally (cloud purge only after hydration)
  useEffect(() => {
    const { cleanTasks, removedTaskIds } = deduplicateTaskList(tasksRef.current);
    const cleanIdSet = new Set(cleanTasks.map((t) => t.id));
    const safeRemovedIds = removedTaskIds.filter((id) => Boolean(id) && !cleanIdSet.has(id));
    if (safeRemovedIds.length > 0 || cleanTasks.length !== tasksRef.current.length) {
      tasksRef.current = cleanTasks;
      setTasks(cleanTasks);
      saveTasks(cleanTasks, { skipDeduplicate: true });
      if (
        safeRemovedIds.length > 0 &&
        cloudHydrationSettledRef.current &&
        currentUserRef.current &&
        realtimeSyncEnabledRef.current
      ) {
        syncTaskMutationsBatch(currentUserRef.current, [], safeRemovedIds);
      }
    }
  }, []);

  // Cross-tab synchronization via localStorage storage events so edits in another tab don't overwrite silently
  useEffect(() => {
    const handleStorageSync = (event: StorageEvent) => {
      if (!event.newValue) return;
      if (event.key === STORAGE_TASKS_KEY) {
        try {
          const parsed = JSON.parse(event.newValue);
          if (!Array.isArray(parsed)) return;
          const clean = deduplicateTaskList(parsed).cleanTasks;
          if (JSON.stringify(tasksRef.current) === JSON.stringify(clean)) return;
          tasksRef.current = clean;
          setTasks(clean);
          scheduleTaskOSNotifications(
            clean,
            quadrantConfigRef.current,
            notificationScheduleRef.current,
            typesRef.current
          );
        } catch (err) {
          console.warn('[Cross-tab sync] Failed to parse synced tasks:', err);
        }
      } else if (event.key === STORAGE_BOARDS_KEY) {
        try {
          const parsed = JSON.parse(event.newValue);
          if (!Array.isArray(parsed) || parsed.length === 0) return;
          if (JSON.stringify(boardsRef.current) === JSON.stringify(parsed)) return;
          boardsRef.current = parsed;
          setBoards(parsed);
        } catch (err) {
          console.warn('[Cross-tab sync] Failed to parse synced boards:', err);
        }
      }
    };
    window.addEventListener('storage', handleStorageSync);
    return () => window.removeEventListener('storage', handleStorageSync);
  }, []);

  // Re-sync Android scheduled notifications whenever tasks, quadrant thresholds, schedule config, or task types change
  useEffect(() => {
    scheduleTaskOSNotifications(tasks, quadrantConfig, notificationSchedule, types);
  }, [tasks, quadrantConfig, notificationSchedule, types]);

  // Comprobar actualización únicamente en la app nativa Android (APK) y limpiar APKs de versiones previas
  const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  useEffect(() => {
    if (!isNativeAndroid) return;
    let isMounted = true;
    const initAppUpdates = async () => {
      try {
        // Limpia el APK descargado previamente si la versión actual ya está al día
        await checkAndCleanupOldApkOnStartup();

        const info = await checkAppUpdates();
        if (isMounted && info.hasUpdate) {
          setIsUpdateModalOpen(true);
        }
      } catch (e) {
        // Omisión silenciosa al iniciar si no hay red o aún no hay releases
        console.warn('Verificación de actualización al inicio omitida:', e);
      }
    };

    const timer = setTimeout(() => {
      initAppUpdates();
    }, 1200);

    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [isNativeAndroid]);

  const deduplicateTasks = (taskList: TaskItem[]): TaskItem[] => {
    const { cleanTasks, removedTaskIds } = deduplicateTaskList(taskList);
    const cleanIdSet = new Set(cleanTasks.map((t) => t.id));
    const safeRemovedIds = removedTaskIds.filter((id) => Boolean(id) && !cleanIdSet.has(id));
    if (
      safeRemovedIds.length > 0 &&
      cloudHydrationSettledRef.current &&
      currentUserRef.current &&
      realtimeSyncEnabledRef.current
    ) {
      syncTaskMutationsBatch(currentUserRef.current, [], safeRemovedIds);
    }
    return cleanTasks;
  };

  const updateTasks = (newTasks: TaskItem[]) => {
    const cleanTasks = deduplicateTasks(newTasks);
    tasksRef.current = cleanTasks;
    setTasks(cleanTasks);
    saveTasks(cleanTasks, { skipDeduplicate: true });
    scheduleTaskOSNotifications(
      cleanTasks,
      quadrantConfigRef.current,
      notificationScheduleRef.current,
      typesRef.current
    );
  };

  // Google Sign-In/Sign-Out activo en APK nativo Android y en Web directa (fuera de Kings Hub)
  const handleGoogleSignIn = async () => {
    if (isKingsHubDelegated) return;
    setIsLoggingIn(true);
    try {
      const res = await googleSignIn();
      if (res) setCurrentUser({ ...res.profile, authProvider: 'google' });
    } catch (e: any) {
      console.warn('Inicio de sesión con Google:', e?.message || e);
      setConfirmModal({
        isOpen: true,
        title: 'Inicio de Sesión',
        message: e.message || 'No se pudo completar el inicio de sesión con Google. Intente nuevamente.',
        confirmText: 'Entendido',
        isDestructive: false,
        onConfirm: () => setConfirmModal((prev) => ({ ...prev, isOpen: false })),
      });
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    if (isKingsHubDelegated) return;
    clearSupabaseSession();
    setCurrentUser(null);
    try {
      await logout();
    } catch (e) {
      console.warn('Logout safe exception handler:', e);
    } finally {
      setCurrentUser(null);
    }
  };

  const handleTaskStatusChange = (
    taskId: string,
    newStatus: TaskStatus,
    waitingDays?: number,
    completionDate?: string,
    completionOutcome?: 'completed' | 'missed',
    recurrenceAction?: RecurrenceCompletionAction
  ) => {
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;

    // Si se pasa a 'waiting' y no se han indicado los días aún, abrimos el modal para indicarlos
    if (newStatus === 'waiting' && task.status !== 'waiting' && waitingDays === undefined) {
      setWaitingModalTask(task);
      return;
    }

    // Si se pasa a 'done' y no viene completionDate especificada, abrimos el modal para indicarla
    if (newStatus === 'done' && !completionDate) {
      setCompletionModalTask(task);
      return;
    }

    let extraTask: TaskItem | null = null;
    if (
      newStatus === 'done' &&
      task.recurrence?.enabled &&
      completionOutcome !== 'missed' &&
      recurrenceAction?.type !== 'extend' &&
      recurrenceAction?.type !== 'finish'
    ) {
      // Si la tarea forma parte de una serie ya pre-generada en el tablero,
      // comprobamos si ya existen ocurrencias futuras para no duplicarlas
      const hasFutureInSeries = task.recurrenceSeriesId
        ? tasks.some((t) => t.recurrenceSeriesId === task.recurrenceSeriesId && t.id !== task.id && t.status !== 'done')
        : false;

      // Solo crear extraTask si no hay ocurrencias futuras ya generadas Y (es modo continuo o sin límite)
      if (!hasFutureInSeries && (task.recurrence.endCondition === 'never' || !task.recurrenceSeriesId)) {
        const { nextStart, nextEnd } = calculateNextOccurrence(task.startDate, task.endDate, task.recurrence);
        extraTask = {
          ...task,
          id: `task-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          title: task.title,
          status: 'todo',
          startDate: nextStart,
          endDate: nextEnd,
          completedAt: null,
          completionOutcome: null,
          recurrenceIndex: (task.recurrenceIndex || 1) + 1,
          comments: [
            {
              id: `comm-rec-${Date.now()}`,
              authorName: 'Sistema de Periodicidad',
              authorEmail: 'system@taskings.app',
              content: `Ciclo generado automáticamente tras completar el anterior.`,
              createdAt: new Date().toISOString(),
            },
          ],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        delete extraTask.externalSource;
        delete extraTask.externalEventId;
        delete extraTask.externalCalendarId;
        delete extraTask.externalCalendarName;
        delete extraTask.lastSyncedAt;
      }
    }

    let updatedTasks = tasks.map((t) => {
      if (t.id === taskId) {
        let waitingSince = t.waitingSince;
        let frictionPoints = t.frictionPoints || 0;
        let endDate = t.endDate;
        let currentWaitingDays = t.waitingDays;

        // Historial de Fricción: cada vez que entra a 'waiting' se añaden 5 puntos permanentes
        // y el tiempo en días se suma directamente a la fecha de fin de la tarea
        if (newStatus === 'waiting' && t.status !== 'waiting') {
          frictionPoints += 5;
          const daysToAdd = Math.max(1, isNaN(waitingDays as number) ? 2 : (waitingDays as number));
          currentWaitingDays = daysToAdd;
          const currentEndMs = new Date(t.endDate).getTime();
          endDate = new Date(currentEndMs + daysToAdd * 24 * 60 * 60 * 1000).toISOString();
        }

        if (newStatus === 'waiting' && !waitingSince) {
          waitingSince = new Date().toISOString();
        } else if (newStatus !== 'waiting') {
          waitingSince = null;
        }

        const updatedRecurrence =
          newStatus === 'done' && recurrenceAction?.type === 'finish' && t.recurrence
            ? {
                ...t.recurrence,
                endCondition: (t.recurrence.endCondition === 'never' ? 'count' : t.recurrence.endCondition) as 'until_date' | 'count' | 'never',
                repeatCount: t.recurrenceIndex || 1,
              }
            : t.recurrence;

        return {
          ...t,
          status: newStatus,
          waitingSince,
          waitingDays: currentWaitingDays,
          endDate,
          frictionPoints,
          recurrence: updatedRecurrence,
          completedAt: newStatus === 'done' ? (completionDate || new Date().toISOString()) : null,
          completionOutcome: newStatus === 'done' ? (completionOutcome || 'completed') : null,
          sharedLocalCompleted:
            t.sharedSourceId || t.externalSource
              ? newStatus === 'done'
              : t.sharedLocalCompleted,
          updatedAt: new Date().toISOString(),
        };
      }
      return t;
    });

    const closedTask = updatedTasks.find((t) => t.id === taskId);

    const hasFutureInSeriesForFollowUp = task.recurrenceSeriesId
      ? tasks.some((t) => t.recurrenceSeriesId === task.recurrenceSeriesId && t.id !== task.id && t.status !== 'done')
      : false;
    const shouldAutoRenewFollowUpBatch =
      newStatus === 'done' &&
      Boolean(closedTask) &&
      recurrenceAction?.type !== 'extend' &&
      recurrenceAction?.type !== 'finish' &&
      !hasFutureInSeriesForFollowUp &&
      isCalendarFollowUpSeries(tasks, task);

    if (shouldAutoRenewFollowUpBatch && closedTask) {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const { updatedExistingTasks, newlyCreatedTasks, newTotal } = extendRecurringSeries(
        updatedTasks,
        closedTask,
        6,
        { skipPastBeforeMs: todayStart.getTime(), durationHours: 2 }
      );
      const updatedMap = new Map(updatedExistingTasks.map((t) => [t.id, t]));
      updatedTasks = [
        ...newlyCreatedTasks,
        ...updatedTasks.map((t) => updatedMap.get(t.id) || t),
      ];
      setInAppNotifications((prev) => [
        ...prev,
        {
          id: `notif-followup-batch-${Date.now()}`,
          title: 'Seguimiento Renovado (+6 ciclos)',
          body: `Se generaron 6 ciclos nuevos cada 3 días hábiles para "${task.title}" (Total: ${newTotal} ciclos).`,
          type: 'info',
          timestamp: new Date().toISOString(),
          taskId: newlyCreatedTasks[0]?.id,
        },
      ]);
      updateTasks(updatedTasks);
      if (currentUser && realtimeSyncEnabled) {
        syncTaskMutationsBatch(currentUser, [...updatedExistingTasks, ...newlyCreatedTasks], []);
      }
      return;
    }

    if (newStatus === 'done' && closedTask && recurrenceAction?.type === 'extend') {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const isCalFollowUp = isCalendarFollowUpSeries(tasks, task);
      const { updatedExistingTasks, newlyCreatedTasks, newTotal } = extendRecurringSeries(
        updatedTasks,
        closedTask,
        recurrenceAction.extraCycles,
        isCalFollowUp ? { skipPastBeforeMs: todayStart.getTime(), durationHours: 2 } : undefined
      );
      const updatedMap = new Map(updatedExistingTasks.map((t) => [t.id, t]));
      updatedTasks = [
        ...newlyCreatedTasks,
        ...updatedTasks.map((t) => updatedMap.get(t.id) || t),
      ];
      setInAppNotifications((prev) => [
        ...prev,
        {
          id: `notif-ext-${Date.now()}`,
          title: 'Periodicidad Extendida',
          body: `Se agregaron ${newlyCreatedTasks.length} ciclos nuevos a "${task.title}" (Total: ${newTotal} ciclos).`,
          type: 'info',
          timestamp: new Date().toISOString(),
          taskId: newlyCreatedTasks[0]?.id,
        },
      ]);
      updateTasks(updatedTasks);
      if (currentUser && realtimeSyncEnabled) {
        syncTaskMutationsBatch(currentUser, [...updatedExistingTasks, ...newlyCreatedTasks], []);
      }
      return;
    }

    if (newStatus === 'done' && closedTask && recurrenceAction?.type === 'finish') {
      const { updatedRemainingTasks, removedTaskIds } = stopRecurringSeriesAfter(
        updatedTasks,
        closedTask
      );
      const removedSet = new Set(removedTaskIds);
      const remainingMap = new Map(updatedRemainingTasks.map((t) => [t.id, t]));
      updatedTasks = updatedTasks
        .filter((t) => !removedSet.has(t.id))
        .map((t) => remainingMap.get(t.id) || t);

      setInAppNotifications((prev) => [
        ...prev,
        {
          id: `notif-stop-${Date.now()}`,
          title: 'Seguimiento Periódico Finalizado',
          body:
            removedTaskIds.length > 0
              ? `Se cerró "${task.title}" y se eliminaron ${removedTaskIds.length} ciclos futuros pendientes.`
              : `Se cerró "${task.title}" y se detuvo la generación de nuevos ciclos.`,
          type: 'info',
          timestamp: new Date().toISOString(),
          taskId: closedTask.id,
        },
      ]);
      updateTasks(updatedTasks);
      if (currentUser && realtimeSyncEnabled) {
        syncTaskMutationsBatch(currentUser, updatedRemainingTasks, removedTaskIds);
      }
      return;
    }

    if (extraTask) {
      updatedTasks.unshift(extraTask);
      setInAppNotifications((prev) => [
        ...prev,
        {
          id: `notif-rec-${Date.now()}`,
          title: 'Nuevo Ciclo Periódico',
          body: `Programado el siguiente ciclo de "${task.title}".`,
          type: 'info',
          timestamp: new Date().toISOString(),
          taskId: extraTask?.id,
        },
      ]);
    }

    if (newStatus === 'done' || task.status === 'done') {
      clearTaskNotificationCache(taskId);
    }
    updateTasks(updatedTasks);

    // Fine-grained Realtime Cloud Sync: sync only the modified task & any recurring cycle
    if (currentUser && realtimeSyncEnabled) {
      const changed = updatedTasks.find((t) => t.id === taskId);
      if (changed) syncSingleTaskToCloud(currentUser, changed);
      if (extraTask) syncSingleTaskToCloud(currentUser, extraTask);
    }
  };

  const handleExtendSeries = (referenceTask: TaskItem, extraCycles: number) => {
    const { updatedExistingTasks, newlyCreatedTasks, newTotal } = extendRecurringSeries(
      tasks,
      referenceTask,
      extraCycles
    );
    const updatedMap = new Map(updatedExistingTasks.map((t) => [t.id, t]));
    const nextTasks = [
      ...newlyCreatedTasks,
      ...tasks.map((t) => updatedMap.get(t.id) || t),
    ];
    updateTasks(nextTasks);

    setInAppNotifications((prev) => [
      ...prev,
      {
        id: `notif-ext-modal-${Date.now()}`,
        title: 'Periodicidad Extendida',
        body: `Se agregaron ${newlyCreatedTasks.length} ciclos nuevos a "${referenceTask.title}" (Total: ${newTotal}).`,
        type: 'info',
        timestamp: new Date().toISOString(),
        taskId: newlyCreatedTasks[0]?.id,
      },
    ]);

    if (currentUser && realtimeSyncEnabled) {
      syncTaskMutationsBatch(currentUser, [...updatedExistingTasks, ...newlyCreatedTasks], []);
    }
  };

  const handleStopSeriesAfter = (referenceTask: TaskItem) => {
    const { updatedRemainingTasks, removedTaskIds } = stopRecurringSeriesAfter(
      tasks,
      referenceTask
    );
    const removedSet = new Set(removedTaskIds);
    const remainingMap = new Map(updatedRemainingTasks.map((t) => [t.id, t]));
    const nextTasks = tasks
      .filter((t) => !removedSet.has(t.id))
      .map((t) => remainingMap.get(t.id) || t);

    updateTasks(nextTasks);

    setInAppNotifications((prev) => [
      ...prev,
      {
        id: `notif-stop-modal-${Date.now()}`,
        title: 'Seguimiento Periódico Finalizado',
        body:
          removedTaskIds.length > 0
            ? `Se eliminaron ${removedTaskIds.length} ciclos futuros pendientes de "${referenceTask.title}".`
            : `Se detuvo el seguimiento futuro de "${referenceTask.title}".`,
        type: 'info',
        timestamp: new Date().toISOString(),
        taskId: referenceTask.id,
      },
    ]);

    if (currentUser && realtimeSyncEnabled) {
      syncTaskMutationsBatch(currentUser, updatedRemainingTasks, removedTaskIds);
    }
  };

  const handleConvertSeriesToSingleTask = (referenceTask: TaskItem) => {
    const { consolidatedTask, removedTaskIds } = consolidateSeriesToSingleTask(tasks, referenceTask);
    const removedSet = new Set(removedTaskIds);
    const otherTasks = tasks.filter(
      (t) => t.id !== consolidatedTask.id && !removedSet.has(t.id)
    );
    const nextTasks = [consolidatedTask, ...otherTasks];
    updateTasks(nextTasks);

    setInAppNotifications((prev) => [
      ...prev,
      {
        id: `notif-consolidate-${Date.now()}`,
        title: 'Serie Unificada en 1 Tarea',
        body:
          removedTaskIds.length > 0
            ? `"${consolidatedTask.title}" regresó a una sola tarea consolidando ${removedTaskIds.length + 1} ciclos.`
            : `"${consolidatedTask.title}" ahora es una tarea individual.`,
        type: 'info',
        timestamp: new Date().toISOString(),
        taskId: consolidatedTask.id,
      },
    ]);

    if (currentUser && realtimeSyncEnabled) {
      syncTaskMutationsBatch(currentUser, [consolidatedTask], removedTaskIds);
    }
  };

  const areTaskNotifConfigsEqual = (a?: TaskNotificationConfig, b?: TaskNotificationConfig): boolean => {
    const normalize = (cfg?: TaskNotificationConfig) => {
      if (!cfg) return null;
      const enabled = cfg.enabled !== false;
      const toneMode = cfg.toneMode === 'custom' ? 'custom' : 'inherit_type';
      if (enabled && toneMode === 'inherit_type') return null;
      return {
        enabled,
        toneMode,
        mode: toneMode === 'custom' ? cfg.tone?.mode || 'preset' : null,
        presetId: toneMode === 'custom' && cfg.tone?.mode === 'preset' ? cfg.tone.presetId || 'crystal' : null,
        deviceUri: toneMode === 'custom' && cfg.tone?.mode === 'device' ? cfg.tone.deviceUri || '' : null,
      };
    };
    return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
  };

  const handleSaveTask = (
    taskToSave: TaskItem,
    options?: { editScope?: 'single' | 'following' | 'series'; applyNotificationToPendingSeries?: boolean }
  ) => {
    const editScope = options?.editScope || 'series';
    const applyNotifToSeries = options?.applyNotificationToPendingSeries !== false;
    const originalTask = tasks.find((t) => t.id === taskToSave.id);
    const exists = Boolean(originalTask);
    const datesAreNewOrChanged =
      !originalTask ||
      originalTask.startDate !== taskToSave.startDate ||
      Boolean(originalTask.isAllDay) !== Boolean(taskToSave.isAllDay);
    if (
      datesAreNewOrChanged &&
      taskToSave.status !== 'done' &&
      !isHolidayTask(taskToSave) &&
      nationalHolidaysRef.current.enabled
    ) {
      if (isIcsTask(taskToSave) && nationalHolidaysRef.current.autoShiftEnabled) {
        const shiftRes = shiftTaskDatesOutOfHoliday(
          taskToSave.startDate,
          taskToSave.endDate,
          nationalHolidaysRef.current,
          {
            isAllDay: taskToSave.isAllDay,
            timezone: taskToSave.timezone,
            respectToggle: true,
          }
        );
        if (shiftRes.shifted && shiftRes.holiday) {
          taskToSave = {
            ...taskToSave,
            startDate: shiftRes.startDate,
            endDate: shiftRes.endDate,
          };
          setInAppNotifications((prev) => [
            {
              id: `notif-hol-moved-${taskToSave.id}-${Date.now()}`,
              title: 'Tarea ICS movida por feriado',
              body: `"${taskToSave.title}" caía en ${shiftRes.holiday!.name} (${shiftRes.movedFromKey}) y se movió al siguiente día hábil (${shiftRes.movedToKey}).`,
              type: 'info',
              timestamp: new Date().toISOString(),
              taskId: taskToSave.id,
            },
            ...prev,
          ]);
        }
      } else if (!isIcsTask(taskToSave)) {
        const checkRes = shiftTaskDatesOutOfHoliday(
          taskToSave.startDate,
          taskToSave.endDate,
          nationalHolidaysRef.current,
          {
            isAllDay: taskToSave.isAllDay,
            timezone: taskToSave.timezone,
            respectToggle: false,
          }
        );
        if (checkRes.shifted && checkRes.holiday) {
          setInAppNotifications((prev) => [
            {
              id: `notif-hol-warn-${taskToSave.id}-${Date.now()}`,
              title: `Aviso: cae en feriado (${checkRes.holiday!.name})`,
              body: `"${taskToSave.title}" se mantuvo el ${checkRes.movedFromKey}. Si deseas moverla al siguiente día hábil (${checkRes.movedToKey}), puedes hacerlo desde la tarea o en Configuración → Feriados Nacionales.`,
              type: 'warning',
              timestamp: new Date().toISOString(),
              taskId: taskToSave.id,
            },
            ...prev,
          ]);
        }
      }
    }
    const notifChanged = Boolean(
      originalTask && !areTaskNotifConfigsEqual(originalTask.notificationConfig, taskToSave.notificationConfig)
    );

    // Si estaba editando toda la serie y desactivó la periodicidad, consolidar la serie en una sola tarea
    if (
      originalTask?.recurrenceSeriesId &&
      !taskToSave.recurrence?.enabled &&
      (editScope === 'series' || tasks.filter((t) => t.recurrenceSeriesId === originalTask.recurrenceSeriesId).length <= 1)
    ) {
      const { consolidatedTask, removedTaskIds } = consolidateSeriesToSingleTask(tasks, taskToSave);
      const datesChangedManually =
        taskToSave.startDate !== originalTask.startDate || taskToSave.endDate !== originalTask.endDate;
      const preservedStatus = taskToSave.status;
      const preservedCompletedAt =
        preservedStatus === 'done'
          ? taskToSave.completedAt || consolidatedTask.completedAt || new Date().toISOString()
          : null;
      const finalConsolidated: TaskItem = {
        ...consolidatedTask,
        status: preservedStatus,
        completedAt: preservedCompletedAt,
        ...(datesChangedManually
          ? { startDate: taskToSave.startDate, endDate: taskToSave.endDate }
          : {}),
      };

      clearTaskNotificationCache(finalConsolidated.id);
      const removedSet = new Set(removedTaskIds);
      const otherTasks = tasks.filter(
        (t) => t.id !== finalConsolidated.id && !removedSet.has(t.id)
      );
      updateTasks([finalConsolidated, ...otherTasks]);

      if (currentUser && realtimeSyncEnabled) {
        syncTaskMutationsBatch(currentUser, [finalConsolidated], removedTaskIds);
      }
      return;
    }

    // RFC 5545 "Esta y las siguientes": mantiene intactos los ciclos previos y crea nueva serie desde esta tarea
    if (originalTask?.recurrenceSeriesId && editScope === 'following') {
      const oldSeriesId = originalTask.recurrenceSeriesId;
      const {
        keptEarlierTasks,
        detachedCompletedTasks,
        newSeriesTasks,
        removedTaskIds,
      } = splitSeriesAtTask(tasks, taskToSave, originalTask);

      removedTaskIds.forEach((id) => clearTaskNotificationCache(id));
      newSeriesTasks.forEach((gen) => clearTaskNotificationCache(gen.id));
      clearTaskNotificationCache(taskToSave.id);

      const otherTasks = tasks.filter(
        (t) => t.recurrenceSeriesId !== oldSeriesId && t.id !== taskToSave.id
      );
      const updated = [
        ...keptEarlierTasks,
        ...detachedCompletedTasks,
        ...newSeriesTasks,
        ...otherTasks,
      ];
      updateTasks(updated);

      if (currentUser && realtimeSyncEnabled) {
        syncTaskMutationsBatch(
          currentUser,
          [...keptEarlierTasks, ...detachedCompletedTasks, ...newSeriesTasks],
          removedTaskIds
        );
      }
      return;
    }

    // Si la tarea tiene periodicidad habilitada y está activo el flag para generar tareas en el tablero
    if (taskToSave.recurrence?.enabled && taskToSave.recurrence.generateInstances !== false) {
      if (!exists || editScope === 'series' || !taskToSave.recurrenceSeriesId) {
        const datesChanged = Boolean(
          originalTask &&
            (originalTask.startDate !== taskToSave.startDate ||
              originalTask.endDate !== taskToSave.endDate)
        );

        // Si ya pertenecía a una serie y el usuario modificó la fecha de inicio o fin en modo "Toda la serie":
        // conservar completadas en historial (desvinculadas), eliminar pendientes anteriores y replanificar desde cero
        // tomando esta tarea editada como ciclo 1.
        if (originalTask?.recurrenceSeriesId && editScope === 'series' && datesChanged) {
          const oldSeriesId = originalTask.recurrenceSeriesId;
          const {
            detachedCompletedTasks,
            regeneratedTasks,
            removedTaskIds,
          } = replanSeriesFromTask(tasks, taskToSave, originalTask);

          removedTaskIds.forEach((id) => clearTaskNotificationCache(id));
          regeneratedTasks.forEach((gen) => clearTaskNotificationCache(gen.id));
          clearTaskNotificationCache(taskToSave.id);

          const otherTasks = tasks.filter(
            (t) => t.recurrenceSeriesId !== oldSeriesId && t.id !== taskToSave.id
          );
          const updated = [...detachedCompletedTasks, ...regeneratedTasks, ...otherTasks];
          updateTasks(updated);

          if (currentUser && realtimeSyncEnabled) {
            syncTaskMutationsBatch(
              currentUser,
              [...detachedCompletedTasks, ...regeneratedTasks],
              removedTaskIds
            );
          }
          return;
        }

        const seriesId = taskToSave.recurrenceSeriesId || `series-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        const existingSeriesTasks = tasks.filter((t) => t.recurrenceSeriesId === seriesId);

        // Si se edita la serie desde un ciclo posterior al 1 sin cambiar sus fechas manualmente,
        // anclamos la generación en el ciclo 1 original para conservar las fechas previas de la serie.
        let anchorBaseTask: TaskItem = {
          ...taskToSave,
          recurrenceSeriesId: seriesId,
        };
        if (
          originalTask &&
          originalTask.recurrenceIndex &&
          originalTask.recurrenceIndex > 1 &&
          !datesChanged &&
          existingSeriesTasks.length > 1
        ) {
          const firstCycle = [...existingSeriesTasks].sort(
            (a, b) => (a.recurrenceIndex || 1) - (b.recurrenceIndex || 1)
          )[0];
          if (firstCycle) {
            anchorBaseTask = {
              ...taskToSave,
              id: firstCycle.id,
              status: firstCycle.status,
              completedAt: firstCycle.completedAt,
              startDate: firstCycle.startDate,
              endDate: firstCycle.endDate,
              recurrenceSeriesId: seriesId,
              recurrenceIndex: firstCycle.recurrenceIndex || 1,
              createdAt: firstCycle.createdAt,
            };
          }
        }

        const generatedSeries = generateRecurringTaskSeries(anchorBaseTask, { seriesId });

        if (exists || taskToSave.recurrenceSeriesId) {
          // Mantener tareas completadas anteriores de esta serie para no alterar su historial
          const otherTasks = tasks.filter((t) => t.recurrenceSeriesId !== seriesId && t.id !== taskToSave.id);
          const completedFromSeries = tasks
            .filter((t) => t.recurrenceSeriesId === seriesId && t.status === 'done')
            .map((c) => ({
              ...c,
              recurrenceTotal: generatedSeries.length,
              recurrence: c.recurrence
                ? { ...c.recurrence, repeatCount: generatedSeries.length }
                : taskToSave.recurrence,
            }));
          const existingByIndex = new Map<number, TaskItem>(
            existingSeriesTasks
              .filter((t) => typeof t.recurrenceIndex === 'number')
              .map((t) => [t.recurrenceIndex as number, t])
          );
          const pendingGenerated = generatedSeries
            .filter(
              (gen) =>
                !completedFromSeries.some(
                  (c) =>
                    c.id === gen.id ||
                    (typeof c.recurrenceIndex === 'number' && c.recurrenceIndex === gen.recurrenceIndex) ||
                    (c.recurrenceIndex === undefined && gen.recurrenceIndex === 1 && c.startDate === gen.startDate)
                )
            )
            .map((gen) => {
              const isEditedTarget = gen.recurrenceIndex === taskToSave.recurrenceIndex;
              const prevCycle = typeof gen.recurrenceIndex === 'number'
                ? existingByIndex.get(gen.recurrenceIndex)
                : undefined;
              const basePending: TaskItem = isEditedTarget
                ? { ...gen, id: taskToSave.id, status: taskToSave.status, completedAt: taskToSave.completedAt }
                : gen;
              if (!isEditedTarget && !applyNotifToSeries && prevCycle) {
                return {
                  ...basePending,
                  notificationConfig: prevCycle.notificationConfig,
                };
              }
              return basePending;
            });

          pendingGenerated.forEach((p) => {
            if (notifChanged || p.id === taskToSave.id) {
              clearTaskNotificationCache(p.id);
            }
          });

          const keepIds = new Set([
            ...completedFromSeries.map((c) => c.id),
            ...pendingGenerated.map((p) => p.id),
          ]);
          const removedFromSeries = existingSeriesTasks.filter((t) => !keepIds.has(t.id));
          removedFromSeries.forEach((rem) => clearTaskNotificationCache(rem.id));

          const updated = [...completedFromSeries, ...pendingGenerated, ...otherTasks];
          updateTasks(updated);
          if (currentUser && realtimeSyncEnabled) {
            syncTaskMutationsBatch(
              currentUser,
              [...completedFromSeries, ...pendingGenerated],
              removedFromSeries.map((rem) => rem.id)
            );
          }
          return;
        } else {
          // Nueva tarea periódica: se crean todas las tareas hasta la fecha límite
          const updated = [...generatedSeries, ...tasks];
          updateTasks(updated);
          if (currentUser && realtimeSyncEnabled) {
            syncTaskMutationsBatch(currentUser, generatedSeries, []);
          }
          return;
        }
      }
    }

    // Guardado normal de tarea única o edición de ciclo individual (propagando notificación a pendientes si aplica)
    let updated: TaskItem[];
    const extraSyncedTasks: TaskItem[] = [];
    if (exists) {
      clearTaskNotificationCache(taskToSave.id);
      const shouldPropagateNotif = Boolean(
        taskToSave.recurrenceSeriesId &&
          applyNotifToSeries &&
          (notifChanged || taskToSave.notificationConfig !== undefined)
      );
      const nowIso = new Date().toISOString();

      updated = tasks.map((t) => {
        if (t.id === taskToSave.id) return taskToSave;
        if (
          shouldPropagateNotif &&
          t.recurrenceSeriesId === taskToSave.recurrenceSeriesId &&
          t.status !== 'done' &&
          !areTaskNotifConfigsEqual(t.notificationConfig, taskToSave.notificationConfig)
        ) {
          clearTaskNotificationCache(t.id);
          const updatedSibling: TaskItem = {
            ...t,
            notificationConfig: taskToSave.notificationConfig
              ? { ...taskToSave.notificationConfig }
              : undefined,
            updatedAt: nowIso,
          };
          extraSyncedTasks.push(updatedSibling);
          return updatedSibling;
        }
        return t;
      });
    } else {
      updated = [taskToSave, ...tasks];
    }
    updateTasks(updated);

    // Fine-grained Realtime Cloud Sync: sync saved task and any updated pending series siblings
    if (currentUser && realtimeSyncEnabled) {
      syncSingleTaskToCloud(currentUser, taskToSave);
      extraSyncedTasks.forEach((sibling) => syncSingleTaskToCloud(currentUser, sibling));
    }

    // If this is a collaborator-editable shared task and not completed locally, push content/date edits upstream
    if (
      taskToSave.sharedSourceId &&
      taskToSave.sharedPermission === 'edit' &&
      taskToSave.status !== 'done'
    ) {
      const contentChanged =
        !originalTask ||
        originalTask.title !== taskToSave.title ||
        originalTask.description !== taskToSave.description ||
        originalTask.status !== taskToSave.status ||
        originalTask.startDate !== taskToSave.startDate ||
        originalTask.endDate !== taskToSave.endDate ||
        originalTask.priority !== taskToSave.priority ||
        originalTask.type !== taskToSave.type ||
        (originalTask.assignee || '') !== (taskToSave.assignee || '') ||
        (originalTask.dependsOnPerson || '') !== (taskToSave.dependsOnPerson || '') ||
        JSON.stringify(originalTask.tags || []) !== JSON.stringify(taskToSave.tags || []);

      if (contentChanged) {
        const record = toSharedTaskRecord(
          taskToSave,
          boardsRef.current,
          getOwnerIdentityKey()
        );
        upsertSingleSharedTask(taskToSave.sharedSourceId, record).catch((err) =>
          console.warn('[SharedBoard] Error syncing collaborator edit upstream:', err)
        );
      }
    }
  };

  const handleDeleteTask = (taskId: string) => {
    const taskToDelete = tasks.find((t) => t.id === taskId);
    const seriesId = taskToDelete?.recurrenceSeriesId;
    const seriesTasks = seriesId ? tasks.filter((t) => t.recurrenceSeriesId === seriesId) : [];
    const seriesHasExternalCalendar = seriesTasks.some((t) => Boolean(t.externalSource));

    if (seriesId && seriesTasks.length > 1) {
      setConfirmModal({
        isOpen: true,
        title: 'Eliminar Tarea Periódica',
        message: `Esta tarea forma parte de una serie de ${seriesTasks.length} repeticiones. ¿Deseas eliminar solo esta ocurrencia o toda la serie?${
          seriesHasExternalCalendar
            ? ' Si eliminas toda la serie y sigue activa en tu calendario, volverá a crearse al sincronizar.'
            : ''
        }`,
        confirmText: 'Eliminar toda la serie',
        cancelText: 'Solo esta ocurrencia',
        isDestructive: true,
        onConfirm: () => {
          seriesTasks.forEach((st) => clearTaskNotificationCache(st.id));
          const updated = tasksRef.current.filter((t) => t.recurrenceSeriesId !== seriesId);
          updateTasks(updated);
          if (currentUser && realtimeSyncEnabled) {
            syncTaskMutationsBatch(
              currentUser,
              [],
              seriesTasks.map((st) => st.id)
            );
          }
          setConfirmModal((prev) => ({ ...prev, isOpen: false }));
        },
        onCancel: () => {
          clearTaskNotificationCache(taskId);
          const remainingInSeries = tasksRef.current
            .filter((t) => t.id !== taskId && t.recurrenceSeriesId === seriesId)
            .sort((a, b) => {
              const idxA = typeof a.recurrenceIndex === 'number' ? a.recurrenceIndex : 999;
              const idxB = typeof b.recurrenceIndex === 'number' ? b.recurrenceIndex : 999;
              if (idxA !== idxB) return idxA - idxB;
              return new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
            });
          let updated = tasksRef.current.filter((t) => t.id !== taskId);
          let updatedSibling: TaskItem | null = null;
          if (remainingInSeries.length > 0) {
            const nextAnchor = { ...remainingInSeries[0] };
            let anchorChanged = false;
            if (taskToDelete?.externalSource && taskToDelete?.externalEventId) {
              nextAnchor.externalSource = taskToDelete.externalSource;
              nextAnchor.externalEventId = taskToDelete.externalEventId;
              nextAnchor.externalCalendarId = taskToDelete.externalCalendarId;
              nextAnchor.externalCalendarName = taskToDelete.externalCalendarName;
              nextAnchor.lastSyncedAt = taskToDelete.lastSyncedAt;
              anchorChanged = true;
            }
            if (remainingInSeries.length === 1) {
              delete nextAnchor.recurrenceSeriesId;
              delete nextAnchor.recurrenceIndex;
              delete nextAnchor.recurrenceTotal;
              anchorChanged = true;
            }
            if (anchorChanged) {
              updatedSibling = nextAnchor;
              updated = updated.map((t) => (t.id === nextAnchor.id ? nextAnchor : t));
            }
          }
          updateTasks(updated);
          if (currentUser && realtimeSyncEnabled) {
            deleteSingleTaskFromCloud(currentUser, taskId);
            if (updatedSibling) {
              syncSingleTaskToCloud(currentUser, updatedSibling);
            }
          }
          setConfirmModal((prev) => ({ ...prev, isOpen: false }));
        },
      });
      return;
    }

    setConfirmModal({
      isOpen: true,
      title: 'Eliminar Tarea',
      message: `¿Estás seguro de que deseas eliminar esta tarea permanentemente?${
        taskToDelete?.externalSource
          ? ' Si aún sigue activa en tu calendario externo, volverá a crearse al sincronizar (márcala como lista en tu calendario para cerrarla).'
          : ''
      }`,
      confirmText: 'Eliminar',
      cancelText: 'Cancelar',
      isDestructive: true,
      onConfirm: () => {
        clearTaskNotificationCache(taskId);
        const updated = tasksRef.current.filter((t) => t.id !== taskId);
        updateTasks(updated);
        if (currentUser && realtimeSyncEnabled) {
          deleteSingleTaskFromCloud(currentUser, taskId);
        }
        setConfirmModal((prev) => ({ ...prev, isOpen: false }));
      },
    });
  };

  const handleToggleSelectTask = (taskId: string) => {
    setSelectedTaskIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]
    );
  };

  const handleToggleSelectMany = (taskIds: string[], select: boolean) => {
    if (taskIds.length === 0) return;
    setSelectedTaskIds((prev) => {
      if (select) {
        const merged = new Set([...prev, ...taskIds]);
        return Array.from(merged);
      }
      const removeSet = new Set(taskIds);
      return prev.filter((id) => !removeSet.has(id));
    });
  };

  const handleExitSelectionMode = () => {
    setIsSelectionMode(false);
    setSelectedTaskIds([]);
  };

  const handleDeleteMultipleTasks = (taskIdsToDelete: string[]) => {
    const deleteSet = new Set(taskIdsToDelete);
    const targets = tasksRef.current.filter((t) => deleteSet.has(t.id));
    if (targets.length === 0) return;

    const hasExternalCalendarTasks = targets.some((t) => Boolean(t.externalSource));
    setConfirmModal({
      isOpen: true,
      title: `Eliminar ${targets.length} ${targets.length === 1 ? 'tarea' : 'tareas'}`,
      message: `¿Estás seguro de que deseas eliminar permanentemente ${targets.length} ${
        targets.length === 1 ? 'tarea seleccionada' : 'tareas seleccionadas'
      }?${
        hasExternalCalendarTasks
          ? ' Si aún siguen activas en tu calendario externo, volverán a crearse al sincronizar (para quitarlas, márcalas como listas en tu calendario).'
          : ''
      }`,
      confirmText: `Eliminar (${targets.length})`,
      cancelText: 'Cancelar',
      isDestructive: true,
      onConfirm: () => {
        targets.forEach((t) => clearTaskNotificationCache(t.id));

        const affectedSeriesIds = new Set(
          targets.map((t) => t.recurrenceSeriesId).filter((s): s is string => Boolean(s))
        );

        let updated = tasksRef.current.filter((t) => !deleteSet.has(t.id));
        const updatedSiblings: TaskItem[] = [];

        if (affectedSeriesIds.size > 0) {
          affectedSeriesIds.forEach((seriesId) => {
            const deletedAnchor = targets.find(
              (t) =>
                t.recurrenceSeriesId === seriesId &&
                Boolean(t.externalSource && t.externalEventId)
            );
            const remaining = updated
              .filter((t) => t.recurrenceSeriesId === seriesId)
              .sort((a, b) => {
                const idxA = typeof a.recurrenceIndex === 'number' ? a.recurrenceIndex : 999;
                const idxB = typeof b.recurrenceIndex === 'number' ? b.recurrenceIndex : 999;
                if (idxA !== idxB) return idxA - idxB;
                return new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
              });
            if (remaining.length > 0) {
              const nextAnchor = { ...remaining[0] };
              let changed = false;
              if (deletedAnchor?.externalSource && deletedAnchor?.externalEventId) {
                nextAnchor.externalSource = deletedAnchor.externalSource;
                nextAnchor.externalEventId = deletedAnchor.externalEventId;
                nextAnchor.externalCalendarId = deletedAnchor.externalCalendarId;
                nextAnchor.externalCalendarName = deletedAnchor.externalCalendarName;
                nextAnchor.lastSyncedAt = deletedAnchor.lastSyncedAt;
                changed = true;
              }
              if (remaining.length === 1) {
                delete nextAnchor.recurrenceSeriesId;
                delete nextAnchor.recurrenceIndex;
                delete nextAnchor.recurrenceTotal;
                changed = true;
              }
              if (changed) {
                updatedSiblings.push(nextAnchor);
                updated = updated.map((t) => (t.id === nextAnchor.id ? nextAnchor : t));
              }
            }
          });
        }

        updateTasks(updated);
        if (currentUser && realtimeSyncEnabled) {
          syncTaskMutationsBatch(
            currentUser,
            updatedSiblings,
            targets.map((t) => t.id)
          );
        }
        handleExitSelectionMode();
        setConfirmModal((prev) => ({ ...prev, isOpen: false }));
      },
    });
  };

  // Boards Management
  const handleAddBoard = (name: string, description: string, color: string, includeInMaster: boolean = true) => {
    const newBoard: Board = {
      id: `board-${Date.now()}`,
      name,
      description,
      color,
      includeInMaster,
      createdAt: new Date().toISOString(),
    };
    const updated = [...boards, newBoard];
    boardsRef.current = updated;
    setBoards(updated);
    saveBoards(updated);
    setCurrentBoardId(newBoard.id);
    if (currentUser && realtimeSyncEnabled) {
      syncSettingsToCloud(currentUser, { boards: updated });
    }
  };

  const handleUpdateBoard = (boardId: string, name: string, description: string, color: string, includeInMaster: boolean = true) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const updated = boards.map((b) =>
      b.id === boardId ? { ...b, name: trimmed, description: description.trim(), color, includeInMaster } : b
    );
    boardsRef.current = updated;
    setBoards(updated);
    saveBoards(updated);
    if (currentUser && realtimeSyncEnabled) {
      syncSettingsToCloud(currentUser, { boards: updated });
    }
  };

  const handleDeleteBoard = (boardId: string) => {
    setConfirmModal({
      isOpen: true,
      title: 'Eliminar Tablero',
      message: '¿Estás seguro de que deseas eliminar este tablero y todas sus tareas asociadas?',
      confirmText: 'Eliminar Tablero',
      isDestructive: true,
      onConfirm: () => {
        const updated = boards.filter((b) => b.id !== boardId);
        boardsRef.current = updated;
        setBoards(updated);
        saveBoards(updated);
        const removedTasks = tasks.filter((t) => t.boardId === boardId);
        if (removedTasks.length > 0) {
          const remainingTasks = tasks.filter((t) => t.boardId !== boardId);
          updateTasks(remainingTasks);
          if (currentUser && realtimeSyncEnabled) {
            syncTaskMutationsBatch(
              currentUser,
              [],
              removedTasks.map((rt) => rt.id)
            );
          }
        }
        if (currentUser && realtimeSyncEnabled) {
          syncSettingsToCloud(currentUser, { boards: updated });
        }
        if (currentBoardId === boardId && updated.length > 0) {
          setCurrentBoardId(updated[0].id);
        }
        setConfirmModal((prev) => ({ ...prev, isOpen: false }));
      },
    });
  };

  // Backup Import Board Action (.ics / .chronotask — supports multi-board and single-board modes)
  const handleImportBoardAction = (action: ImportBoardAction) => {
    const mergeUniqueByIdOrName = <T extends { id: string; name: string }>(
      current: T[],
      incoming?: T[]
    ): T[] => {
      if (!incoming || incoming.length === 0) return current;
      const result = [...current];
      incoming.forEach((item) => {
        const exists = result.some(
          (c) =>
            c.id === item.id ||
            c.name.trim().toLowerCase() === item.name.trim().toLowerCase()
        );
        if (!exists) result.push(item);
      });
      return result;
    };

    if (action.mode === 'multi_overwrite') {
      const restoredBoards =
        action.boards && action.boards.length > 0 ? action.boards : [action.board];
      const restoredTasks = deduplicateTasks(action.tasks || []);
      const restoredTags = action.tags ?? tags;
      const restoredTypes = action.types?.length ? action.types : types;
      const restoredPriorities = action.priorities?.length ? action.priorities : priorities;

      boardsRef.current = restoredBoards;
      setBoards(restoredBoards);
      saveBoards(restoredBoards);

      tasksRef.current = restoredTasks;
      updateTasks(restoredTasks);

      setTags(restoredTags);
      saveTags(restoredTags);

      setTypes(restoredTypes);
      saveCustomTypes(restoredTypes);

      setPriorities(restoredPriorities);
      saveCustomPriorities(restoredPriorities);

      if (action.extraConfig?.theme) {
        setTheme(action.extraConfig.theme);
        saveTheme(action.extraConfig.theme);
      }
      if (action.extraConfig?.bgTone) {
        setBgTone(action.extraConfig.bgTone);
        saveBackgroundTone(action.extraConfig.bgTone);
      }
      if (action.extraConfig?.planningPeriod) {
        setPlanningPeriod(action.extraConfig.planningPeriod);
        savePlanningPeriod(action.extraConfig.planningPeriod);
      }
      if (action.extraConfig?.nationalHolidays) {
        const sanitizedHolidays = sanitizeHolidaysConfig(action.extraConfig.nationalHolidays);
        nationalHolidaysRef.current = sanitizedHolidays;
        setActiveHolidaysConfig(sanitizedHolidays);
        setNationalHolidays(sanitizedHolidays);
        saveNationalHolidays(sanitizedHolidays);
      }
      if (action.extraConfig?.calendarSyncSettings) {
        calendarSyncSettingsRef.current = action.extraConfig.calendarSyncSettings;
        setCalendarSyncSettings(action.extraConfig.calendarSyncSettings);
        saveCalendarSyncSettings(action.extraConfig.calendarSyncSettings);
      }

      setCurrentBoardId(restoredBoards[0]?.id || 'master');

      if (currentUser && realtimeSyncEnabled) {
        replaceCloudRealtimeStateWithSnapshotUnified(
          currentUser,
          effectiveCloudProviderRef.current,
          {
            tasks: restoredTasks,
            boards: restoredBoards,
            tags: restoredTags,
            customTypes: restoredTypes,
            customPriorities: restoredPriorities,
            quadrantConfig: action.extraConfig?.quadrantConfig || quadrantConfigRef.current,
            theme: action.extraConfig?.theme || theme,
            bgTone: action.extraConfig?.bgTone || bgTone,
            acceptedCollisions: action.extraConfig?.acceptedCollisions || acceptedCollisions,
            planningPeriod: action.extraConfig?.planningPeriod || planningPeriod,
            nationalHolidays: action.extraConfig?.nationalHolidays
              ? sanitizeHolidaysConfig(action.extraConfig.nationalHolidays)
              : nationalHolidaysRef.current,
            notificationSchedule:
              action.extraConfig?.notificationSchedule || notificationScheduleRef.current,
            calendarSyncSettings:
              action.extraConfig?.calendarSyncSettings || calendarSyncSettingsRef.current,
          }
        );
      }

      setConfirmModal({
        isOpen: true,
        title: 'Respaldo Restaurado',
        message: `Se restauraron ${restoredBoards.length} tableros y ${restoredTasks.length} tareas en tu entorno.`,
        confirmText: 'Aceptar',
        isDestructive: false,
        onConfirm: () => setConfirmModal((prev) => ({ ...prev, isOpen: false })),
      });
      return;
    }

    if (action.mode === 'multi_merge') {
      const sourceBoards =
        action.boards && action.boards.length > 0 ? action.boards : [action.board];
      const baseTs = Date.now();
      const boardIdMap = new Map<string, string>();
      const newBoards: Board[] = sourceBoards.map((b, idx) => {
        const newId = `board-${baseTs}-${idx}-${Math.random().toString(36).substring(2, 5)}`;
        boardIdMap.set(b.id, newId);
        return {
          ...b,
          id: newId,
          createdAt: b.createdAt || new Date().toISOString(),
        };
      });

      const fallbackBoardId = newBoards[0]?.id || boardsRef.current[0]?.id || 'board-work';
      const newTasks: TaskItem[] = (action.tasks || []).map((t, idx) => ({
        ...t,
        id: `task-imp-${baseTs}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
        boardId:
          boardIdMap.get(t.boardId) ||
          (!t.boardId ? boardIdMap.get('board-work') || fallbackBoardId : fallbackBoardId),
        updatedAt: new Date().toISOString(),
      }));

      const updatedBoards = [...boardsRef.current, ...newBoards];
      boardsRef.current = updatedBoards;
      setBoards(updatedBoards);
      saveBoards(updatedBoards);

      const finalTasks = [...tasksRef.current, ...newTasks];
      tasksRef.current = finalTasks;
      updateTasks(finalTasks);

      const nextTags = mergeUniqueByIdOrName(tags, action.tags);
      if (nextTags.length !== tags.length) {
        setTags(nextTags);
        saveTags(nextTags);
      }
      const nextTypes = mergeUniqueByIdOrName(types, action.types);
      if (nextTypes.length !== types.length) {
        setTypes(nextTypes);
        saveCustomTypes(nextTypes);
      }
      const nextPriorities = mergeUniqueByIdOrName(priorities, action.priorities);
      if (nextPriorities.length !== priorities.length) {
        setPriorities(nextPriorities);
        saveCustomPriorities(nextPriorities);
      }

      if (newBoards[0]) {
        setCurrentBoardId(newBoards[0].id);
      }

      if (currentUser && realtimeSyncEnabled) {
        syncSettingsToCloud(currentUser, {
          boards: updatedBoards,
          tags: nextTags,
          customTypes: nextTypes,
          customPriorities: nextPriorities,
        });
        syncTaskMutationsBatch(currentUser, newTasks, []);
      }

      setConfirmModal({
        isOpen: true,
        title: 'Tableros Importados',
        message: `Se agregaron ${newBoards.length} tableros y ${newTasks.length} tareas correctamente.`,
        confirmText: 'Ir al Tablero',
        isDestructive: false,
        onConfirm: () => setConfirmModal((prev) => ({ ...prev, isOpen: false })),
      });
      return;
    }

    if (action.mode === 'multi_single_board') {
      const existingTarget = action.targetBoardId
        ? boardsRef.current.find((b) => b.id === action.targetBoardId)
        : undefined;
      let targetBoardId = existingTarget?.id || '';
      let targetBoardName = existingTarget?.name || '';
      let updatedBoards = boardsRef.current;

      if (!targetBoardId) {
        const newId = `board-imp-${Date.now()}`;
        const createdBoard: Board = {
          id: newId,
          name: action.newBoardName?.trim() || action.board.name || 'Respaldo Importado',
          description: action.board.description || 'Consolidado desde respaldo .ics',
          color: action.board.color || '#0d9488',
          includeInMaster: true,
          createdAt: new Date().toISOString(),
        };
        updatedBoards = [...boardsRef.current, createdBoard];
        boardsRef.current = updatedBoards;
        setBoards(updatedBoards);
        saveBoards(updatedBoards);
        targetBoardId = createdBoard.id;
        targetBoardName = createdBoard.name;
      }

      const baseTs = Date.now();
      const newTasks: TaskItem[] = (action.tasks || []).map((t, idx) => ({
        ...t,
        id: `task-single-${baseTs}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
        boardId: targetBoardId,
        updatedAt: new Date().toISOString(),
      }));

      const finalTasks = [...tasksRef.current, ...newTasks];
      tasksRef.current = finalTasks;
      updateTasks(finalTasks);

      const nextTags = mergeUniqueByIdOrName(tags, action.tags);
      if (nextTags.length !== tags.length) {
        setTags(nextTags);
        saveTags(nextTags);
      }
      const nextTypes = mergeUniqueByIdOrName(types, action.types);
      if (nextTypes.length !== types.length) {
        setTypes(nextTypes);
        saveCustomTypes(nextTypes);
      }
      const nextPriorities = mergeUniqueByIdOrName(priorities, action.priorities);
      if (nextPriorities.length !== priorities.length) {
        setPriorities(nextPriorities);
        saveCustomPriorities(nextPriorities);
      }

      setCurrentBoardId(targetBoardId);

      if (currentUser && realtimeSyncEnabled) {
        syncSettingsToCloud(currentUser, {
          boards: updatedBoards,
          tags: nextTags,
          customTypes: nextTypes,
          customPriorities: nextPriorities,
        });
        syncTaskMutationsBatch(currentUser, newTasks, []);
      }

      setConfirmModal({
        isOpen: true,
        title: 'Respaldo Consolidado',
        message: `Se importaron ${newTasks.length} tareas en el tablero "${targetBoardName}".`,
        confirmText: 'Ir al Tablero',
        isDestructive: false,
        onConfirm: () => setConfirmModal((prev) => ({ ...prev, isOpen: false })),
      });
      return;
    }

    if (action.mode === 'overwrite') {
      const targetBoard =
        boards.find(
          (b) => b.id === action.targetBoardId || b.name.toLowerCase() === action.board.name.toLowerCase()
        ) || boards[0];
      const targetId = targetBoard.id;

      // Filter out previous tasks of this board
      const removedTasks = tasks.filter(
        (t) => t.boardId === targetId || (!t.boardId && targetId === 'board-work')
      );
      const remainingTasks = tasks.filter(
        (t) => t.boardId !== targetId && (t.boardId || targetId !== 'board-work')
      );

      // Reassign imported tasks to target board with fresh unique IDs
      const imported = action.tasks.map((t, idx) => ({
        ...t,
        id: `task-imp-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
        boardId: targetId,
        updatedAt: new Date().toISOString(),
      }));

      const finalTasks = [...remainingTasks, ...imported];
      updateTasks(finalTasks);
      setCurrentBoardId(targetId);

      if (currentUser && realtimeSyncEnabled) {
        syncTaskMutationsBatch(
          currentUser,
          imported,
          removedTasks.map((rt) => rt.id)
        );
      }

      setConfirmModal({
        isOpen: true,
        title: 'Importación Exitosa',
        message: `El tablero "${targetBoard.name}" fue sobrescrito con éxito. Se cargaron ${imported.length} tareas.`,
        confirmText: 'Aceptar',
        isDestructive: false,
        onConfirm: () => setConfirmModal((prev) => ({ ...prev, isOpen: false })),
      });
    } else if (action.mode === 'merge') {
      const targetBoard =
        boards.find(
          (b) => b.id === action.targetBoardId || b.name.toLowerCase() === action.board.name.toLowerCase()
        ) || boards[0];
      const targetId = targetBoard.id;
      const suffix = action.suffix || ' (Importado)';

      const mergedTasks = action.tasks.map((t, idx) => ({
        ...t,
        id: `task-merge-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
        boardId: targetId,
        title: `${t.title}${suffix}`,
        updatedAt: new Date().toISOString(),
      }));

      const finalTasks = [...tasks, ...mergedTasks];
      updateTasks(finalTasks);
      setCurrentBoardId(targetId);

      if (currentUser && realtimeSyncEnabled) {
        syncTaskMutationsBatch(currentUser, mergedTasks, []);
      }

      setConfirmModal({
        isOpen: true,
        title: 'Importación Exitosa',
        message: `Se combinaron ${mergedTasks.length} tareas con el sufijo "${suffix}" dentro del tablero "${targetBoard.name}".`,
        confirmText: 'Aceptar',
        isDestructive: false,
        onConfirm: () => setConfirmModal((prev) => ({ ...prev, isOpen: false })),
      });
    } else {
      // mode === 'new_board'
      const newBoardId = `board-${Date.now()}`;
      const newBoard: Board = {
        id: newBoardId,
        name: action.newBoardName?.trim() || `${action.board.name} (Importado)`,
        description: action.board.description || 'Tablero importado desde respaldo',
        color: action.board.color || '#4f46e5',
        createdAt: new Date().toISOString(),
      };

      const importedTasks = action.tasks.map((t, idx) => ({
        ...t,
        id: `task-newb-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
        boardId: newBoardId,
        updatedAt: new Date().toISOString(),
      }));

      const updatedBoards = [...boards, newBoard];
      boardsRef.current = updatedBoards;
      setBoards(updatedBoards);
      saveBoards(updatedBoards);

      const finalTasks = [...tasks, ...importedTasks];
      updateTasks(finalTasks);
      setCurrentBoardId(newBoardId);

      if (currentUser && realtimeSyncEnabled) {
        syncSettingsToCloud(currentUser, { boards: updatedBoards });
        syncTaskMutationsBatch(currentUser, importedTasks, []);
      }

      setConfirmModal({
        isOpen: true,
        title: 'Nuevo Tablero Creado',
        message: `Se creó el nuevo tablero "${newBoard.name}" con ${importedTasks.length} tareas importadas.`,
        confirmText: 'Ir al Tablero',
        isDestructive: false,
        onConfirm: () => setConfirmModal((prev) => ({ ...prev, isOpen: false })),
      });
    }
  };

  // Types Management
  const handleAddType = (name: string, color: string) => {
    const newType: CustomTypeDefinition = {
      id: name.toLowerCase().replace(/\s+/g, '-'),
      name,
      color,
    };
    const updated = [...types, newType];
    typesRef.current = updated;
    setTypes(updated);
    saveCustomTypes(updated);
    if (currentUser && realtimeSyncEnabled) {
      syncSettingsToCloud(currentUser, { customTypes: updated });
    }
  };

  const handleUpdateType = (typeId: string, patch: Partial<CustomTypeDefinition>) => {
    const updated = types.map((t) => (t.id === typeId ? { ...t, ...patch } : t));
    typesRef.current = updated;
    setTypes(updated);
    saveCustomTypes(updated);
    scheduleTaskOSNotifications(
      tasksRef.current,
      quadrantConfigRef.current,
      notificationScheduleRef.current,
      updated
    );
    if (currentUser && realtimeSyncEnabled) {
      syncSettingsToCloud(currentUser, { customTypes: updated });
    }
  };

  const handleDeleteType = (typeId: string) => {
    const updated = types.filter((t) => t.id !== typeId);
    typesRef.current = updated;
    setTypes(updated);
    saveCustomTypes(updated);
    if (currentUser && realtimeSyncEnabled) {
      syncSettingsToCloud(currentUser, { customTypes: updated });
    }
  };

  // Priorities Management
  const handleAddPriority = (name: string, color: string) => {
    const newPriority: CustomPriorityDefinition = {
      id: name.toLowerCase().replace(/\s+/g, '-'),
      name,
      color,
      badgeBg: 'bg-slate-100 text-slate-800',
      level: priorities.length + 1,
    };
    const updated = [...priorities, newPriority];
    setPriorities(updated);
    saveCustomPriorities(updated);
    if (currentUser && realtimeSyncEnabled) {
      syncSettingsToCloud(currentUser, { customPriorities: updated });
    }
  };

  const handleDeletePriority = (priorityId: string) => {
    const updated = priorities.filter((p) => p.id !== priorityId);
    setPriorities(updated);
    saveCustomPriorities(updated);
    if (currentUser && realtimeSyncEnabled) {
      syncSettingsToCloud(currentUser, { customPriorities: updated });
    }
  };

  // Tags Management
  const handleAddTag = (name: string, color: string) => {
    const newTag: CustomTag = {
      id: `tag-${Date.now()}`,
      name,
      color,
    };
    const updated = [...tags, newTag];
    setTags(updated);
    saveTags(updated);
    if (currentUser && realtimeSyncEnabled) {
      syncSettingsToCloud(currentUser, { tags: updated });
    }
  };

  const handleDeleteTag = (tagId: string) => {
    const updated = tags.filter((t) => t.id !== tagId);
    setTags(updated);
    saveTags(updated);
    if (currentUser && realtimeSyncEnabled) {
      syncSettingsToCloud(currentUser, { tags: updated });
    }
  };

  const handleRequestNotifications = async () => {
    const perm = await requestNotificationPermission();
    setNotificationPermission(perm);
    if (perm === 'granted') {
      soundService.playChime('reminder');
      setConfirmModal({
        isOpen: true,
        title: 'Notificaciones Activadas',
        message: 'Recibirás alertas 15 minutos antes y al iniciar tus tareas, además de tus resúmenes programados.',
        confirmText: 'Entendido',
        isDestructive: false,
        onConfirm: () => setConfirmModal((prev) => ({ ...prev, isOpen: false })),
      });
    }
  };

  // Collision Counter using event & task collision business rules
  const collisionCount = useMemo(() => {
    return detectCollisions(tasks, boards, acceptedCollisions).filter((c) => !c.isAccepted).length;
  }, [tasks, boards, acceptedCollisions]);

  const handleResolveCollision = (taskIdToMove: string, newStartIso: string, newEndIso: string) => {
    let movedTask: TaskItem | null = null;
    const updated = tasks.map((t) => {
      if (t.id === taskIdToMove) {
        movedTask = {
          ...t,
          startDate: newStartIso,
          endDate: newEndIso,
          updatedAt: new Date().toISOString(),
        };
        return movedTask;
      }
      return t;
    });
    clearTaskNotificationCache(taskIdToMove);
    updateTasks(updated);
    if (currentUser && realtimeSyncEnabled && movedTask) {
      syncSingleTaskToCloud(currentUser, movedTask);
    }
  };

  const handleToggleAcceptCollision = (pairKey: string) => {
    const updated = acceptedCollisions.includes(pairKey)
      ? acceptedCollisions.filter((k) => k !== pairKey)
      : [...acceptedCollisions, pairKey];
    setAcceptedCollisions(updated);
    saveAcceptedCollisions(updated);
    if (currentUser && realtimeSyncEnabled) {
      syncSettingsToCloud(currentUser, { acceptedCollisions: updated });
    }
  };

  // Master Board or Individual Board State
  const isMasterBoard = currentBoardId === 'master';
  const currentBoard: Board = useMemo(
    () =>
      isMasterBoard
        ? {
            id: 'master',
            name: '⭐ Tablero Master',
            description: 'Suma y consolida las tareas de todos tus tableros',
            color: '#6366f1',
            createdAt: '',
          }
        : boards.find((b) => b.id === currentBoardId) ||
          boards[0] || {
            id: 'board-work',
            name: 'Trabajo',
            color: '#2563eb',
            createdAt: '',
          },
    [isMasterBoard, boards, currentBoardId]
  );

  const isTaskInPlanningPeriod = (t: TaskItem, plan: PlanningPeriodConfig): boolean => {
    if (!plan || !plan.enabled || !plan.startDate || !plan.endDate) return true;
    const taskStartMs = new Date(t.startDate).getTime();
    const taskEndMs = new Date(t.endDate).getTime();
    const planStartMs = new Date(plan.startDate).getTime();
    const planEndMs = new Date(plan.endDate).getTime();

    // 1. Tarea que cae dentro del rango o se solapa con el período del plan
    if (taskStartMs <= planEndMs && taskEndMs >= planStartMs) return true;

    // 2. Tarea de plan anterior que aún continúa activa (arrastre inteligente de pendientes)
    if (taskStartMs < planStartMs && t.status !== 'done') return true;

    // 3. Tarea completada durante las fechas de este plan
    if (t.status === 'done' && t.completedAt) {
      const compMs = new Date(t.completedAt).getTime();
      if (compMs >= planStartMs && compMs <= planEndMs) return true;
    }

    return false;
  };

  const rawBoardTasks = useMemo(() => {
    if (isMasterBoard) {
      const boardMap = new Map<string, Board>();
      boards.forEach((b) => boardMap.set(b.id, b));
      return tasks.filter((t) => {
        const b = boardMap.get(t.boardId);
        return !b || b.includeInMaster !== false;
      });
    }
    return tasks.filter((t) => t.boardId === currentBoard.id || (!t.boardId && currentBoard.id === 'board-work'));
  }, [isMasterBoard, boards, tasks, currentBoard.id]);

  const boardTasks = useMemo(
    () => rawBoardTasks.filter((t) => isTaskInPlanningPeriod(t, planningPeriod)),
    [rawBoardTasks, planningPeriod]
  );

  // Separate active vs completed (sorted strictly by closest deadline / fecha fin más cercana)
  const { activeTasks, completedTasks } = useMemo(() => {
    const active: TaskItem[] = [];
    const completed: TaskItem[] = [];
    for (const t of boardTasks) {
      if (t.status === 'done') completed.push(t);
      else active.push(t);
    }
    active.sort((a, b) => new Date(a.endDate).getTime() - new Date(b.endDate).getTime());
    return { activeTasks: active, completedTasks: completed };
  }, [boardTasks]);

  const availableAssignees = useMemo(
    () =>
      Array.from(
        new Set(
          boardTasks
            .flatMap((t) => [t.assignee?.trim() || '', t.dependsOnPerson?.trim() || ''])
            .filter((name) => Boolean(name))
        )
      ).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' })),
    [boardTasks]
  );

  const effectiveFilterAssignee =
    filterAssignee === 'all' ||
    filterAssignee === '__unassigned__' ||
    availableAssignees.includes(filterAssignee)
      ? filterAssignee
      : 'all';

  const assigneePickerOptions: PickerOption[] = useMemo(() => {
    const getPersonInitials = (fullName: string) => {
      const parts = fullName.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) return '?';
      if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    };

    const unassignedActiveCount = activeTasks.filter(
      (t) => !(t.assignee || '').trim() && !(t.dependsOnPerson || '').trim()
    ).length;

    const opts: PickerOption[] = [
      {
        id: 'all',
        label: 'Todas las personas',
        description: 'Muestra tareas de cualquier responsable',
        icon: Users,
        badge: String(activeTasks.length),
      },
      {
        id: '__unassigned__',
        label: 'Sin asignar',
        description: 'Tareas sin responsable ni dependencia',
        icon: User,
        badge: String(unassignedActiveCount),
      },
    ];

    for (const person of availableAssignees) {
      let assignedCount = 0;
      let depCount = 0;
      let totalPersonActive = 0;
      for (const t of activeTasks) {
        const a = (t.assignee || '').trim();
        const d = (t.dependsOnPerson || '').trim();
        if (a === person) assignedCount++;
        if (d === person) depCount++;
        if (a === person || d === person) totalPersonActive++;
      }

      let desc = 'Solo en historial completado';
      if (assignedCount > 0 && depCount > 0) {
        desc = `${assignedCount} asignadas · ${depCount} en dependencia`;
      } else if (assignedCount > 0) {
        desc = `${assignedCount} ${assignedCount === 1 ? 'tarea asignada' : 'tareas asignadas'}`;
      } else if (depCount > 0) {
        desc = `${depCount} ${depCount === 1 ? 'tarea en dependencia' : 'tareas en dependencia'}`;
      }

      opts.push({
        id: person,
        label: person,
        avatarText: getPersonInitials(person),
        description: desc,
        badge: String(totalPersonActive),
      });
    }

    return opts;
  }, [activeTasks, availableAssignees]);

  // Filtered Active Tasks by Semáforo, Persona & Search
  const colorCheckMinute = filterColor === 'all' ? 0 : Math.floor(Date.now() / 60000);
  const filteredActiveTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const checkNow = colorCheckMinute ? colorCheckMinute * 60000 : Date.now();
    return activeTasks.filter((t) => {
      if (filterColor !== 'all') {
        const calc = calculateTimeLevel(t.startDate, t.endDate, checkNow, false);
        if (calc.level !== filterColor) return false;
      }
      if (q) {
        const matchTitle = t.title.toLowerCase().includes(q);
        const matchDesc = t.description?.toLowerCase().includes(q);
        const matchAssignee = t.assignee?.toLowerCase().includes(q);
        const matchDep = t.dependsOnPerson?.toLowerCase().includes(q);
        const matchTags = t.tags.some((tag) => tag.toLowerCase().includes(q));
        if (!matchTitle && !matchDesc && !matchAssignee && !matchDep && !matchTags) return false;
      }
      if (filterPriority !== 'all' && t.priority !== filterPriority) return false;
      if (filterType !== 'all' && t.type !== filterType) return false;
      if (filterTag !== 'all' && !t.tags.includes(filterTag)) return false;
      if (effectiveFilterAssignee !== 'all') {
        const normalized = (t.assignee || '').trim();
        const dep = (t.dependsOnPerson || '').trim();
        if (effectiveFilterAssignee === '__unassigned__') {
          if (normalized || dep) return false;
        } else if (normalized !== effectiveFilterAssignee && dep !== effectiveFilterAssignee) {
          return false;
        }
      }
      return true;
    });
  }, [
    activeTasks,
    filterColor,
    colorCheckMinute,
    searchQuery,
    filterPriority,
    filterType,
    filterTag,
    effectiveFilterAssignee,
  ]);

  const appBgClass =
    bgTone === 'cream'
      ? 'bg-[#f6f5f0]'
      : bgTone === 'gray'
      ? 'bg-[#eef0f3]'
      : (theme?.accentBg || 'bg-slate-50');

  return (
    <div className={`min-h-screen ${appBgClass} text-slate-800 flex flex-col font-sans pb-20 md:pb-6 select-text transition-colors duration-200`}>
      {/* Clean Uncluttered Header */}
      <Header
        currentUser={currentUser}
        isKingsHubDelegated={isKingsHubDelegated}
        onGoogleSignIn={handleGoogleSignIn}
        onLogout={handleLogout}
        isLoggingIn={isLoggingIn}
        onOpenReports={() => setIsReportsOpen(true)}
        onOpenSettings={(tab) => {
          setSettingsInitialTab((tab as any) || 'boards');
          setSettingsInitialMobileView(tab ? 'detail' : 'menu');
          setIsSettingsOpen(true);
        }}
        calendarSyncMasterEnabled={calendarSyncSettings.masterEnabled}
        onOpenUpdates={isNativeAndroid ? () => setIsUpdateModalOpen(true) : undefined}
        onOpenGlobalDashboard={() => setViewMode('global')}
        isGlobalDashboardActive={viewMode === 'global'}
        collisionCount={collisionCount}
        onOpenNotifications={() => setIsNotificationsModalOpen(true)}
        notificationCount={inAppNotifications.length}
        onOpenBoardSelect={() => setIsBoardModalOpen(true)}
        currentBoardName={isMasterBoard ? 'Tablero Master' : currentBoard.name}
        currentTheme={theme}
        bgTone={bgTone}
        onUploadCloudBackup={handleUploadCloudBackup}
        onRestoreCloudBackup={handleRestoreCloudBackup}
        cloudSyncStatus={cloudSyncStatus}
        cloudBackups={cloudBackups}
        realtimeSyncEnabled={realtimeSyncEnabled}
        onToggleRealtimeSync={handleToggleRealtimeSync}
        realtimeStatus={realtimeStatus}
      />

      {/* Main Single-Scroll Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-3 flex flex-col gap-3">
        {/* Graceful Firestore Quota Exceeded Banner (offline/local editing preserved) */}
        {firestoreQuotaExceeded && (
          <div className="bg-amber-50/95 border border-amber-300/90 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs shadow-2xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="p-1.5 bg-amber-600 text-white rounded-lg shrink-0 shadow-2xs">
                <ShieldAlert className="w-4 h-4" />
              </span>
              <div className="min-w-0 text-amber-950">
                <span className="font-bold">Cuota diaria gratuita de Firebase alcanzada. </span>
                <span className="text-amber-800">
                  Tus cambios se siguen guardando localmente y se sincronizarán al restablecerse la cuota (medianoche hora del Pacífico).
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                clearFirestoreQuotaPause();
                setFirestoreQuotaExceeded(false);
              }}
              className="p-1 text-amber-700 hover:text-amber-950 rounded-lg cursor-pointer shrink-0"
              title="Ocultar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Active Planning Period Pill / Banner */}
        {planningPeriod.enabled && planningPeriod.startDate && (
          <div className="bg-sky-50/90 border border-sky-200/90 rounded-2xl px-3.5 py-2 flex items-center justify-between gap-3 text-xs shadow-2xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="p-1.5 bg-sky-600 text-white rounded-lg shrink-0 shadow-2xs">
                <CalendarRange className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-sky-950">
                    {planningPeriod.name || 'Planificación Actual'}
                  </span>
                  <span className="text-[11px] text-sky-700 font-medium">
                    ({new Date(planningPeriod.startDate).toLocaleDateString()} - {new Date(planningPeriod.endDate).toLocaleDateString()})
                  </span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-300/80">
                    {boardTasks.length} tareas ({boardTasks.filter((t) => new Date(t.startDate).getTime() < new Date(planningPeriod.startDate).getTime() && t.status !== 'done').length} arrastradas de planes previos)
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSettingsInitialTab('planning');
                  setSettingsInitialMobileView('detail');
                  setIsSettingsOpen(true);
                }}
                className="px-2.5 py-1 text-[11px] font-bold text-sky-700 hover:text-sky-900 hover:bg-sky-100/70 rounded-lg transition-colors cursor-pointer"
              >
                Ajustar Plan
              </button>
              <button
                type="button"
                onClick={() => handlePlanningPeriodChange({ ...planningPeriod, enabled: false })}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/50 cursor-pointer"
                title="Pausar filtro de plan (ver todas las tareas)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Surface calendar sync errors only when an issue occurs */}
        {calendarSyncFeedback?.isError && calendarSyncFeedback.message && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl px-3.5 py-2 flex items-center justify-between gap-2 text-xs text-rose-700">
            <span className="font-semibold truncate">{calendarSyncFeedback.message}</span>
            <button
              type="button"
              onClick={() => setCalendarSyncFeedback(null)}
              className="p-1 rounded-lg hover:bg-rose-100 text-rose-600 shrink-0 cursor-pointer"
              title="Cerrar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Navigation & Controls Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          {/* Desktop Views Switcher: Eisenhower, Gantt, Tabla, Calendario, Historial */}
          <div className="hidden md:flex items-center gap-1 bg-white dark:bg-slate-800 p-1.5 rounded-2xl border border-slate-200/90 dark:border-slate-700/80 shadow-2xs">
            <button
              type="button"
              onClick={() => setViewMode('eisenhower')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-black rounded-xl transition-all cursor-pointer ${
                viewMode === 'eisenhower' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60'
              }`}
            >
              <Grid2x2 className="w-3.5 h-3.5" />
              <span>Matriz</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('gantt')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                viewMode === 'gantt' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Gantt</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                viewMode === 'table' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>Tabla</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                viewMode === 'calendar' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              <span>Calendario</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('history')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                viewMode === 'history' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Historial</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                viewMode === 'history' ? 'bg-blue-700 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
              }`}>
                {completedTasks.length}
              </span>
            </button>
          </div>

          {/* Action & Filter Controls */}
          <div className="flex items-center justify-between gap-2 w-full md:w-auto flex-wrap">
            {/* Search Input */}
            <div className="relative flex-1 min-w-[150px] md:w-52">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Buscar tareas o persona..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-800 placeholder-slate-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Person / Assignee Filter Modal Trigger */}
            <button
              type="button"
              onClick={() => setIsAssigneeModalOpen(true)}
              aria-label="Filtrar por persona asignada"
              title="Filtrar por persona asignada"
              className={`px-2.5 py-1.5 rounded-xl border transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 text-[11px] font-bold ${
                effectiveFilterAssignee !== 'all'
                  ? 'bg-blue-50 border-blue-300 text-blue-700'
                  : 'bg-white/90 border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <User className={`w-3.5 h-3.5 shrink-0 ${effectiveFilterAssignee !== 'all' ? 'text-blue-600' : 'text-slate-400'}`} />
              <span className="max-w-[130px] sm:max-w-[160px] truncate">
                {effectiveFilterAssignee === 'all'
                  ? 'Todas las personas'
                  : effectiveFilterAssignee === '__unassigned__'
                  ? 'Sin asignar'
                  : effectiveFilterAssignee}
              </span>
              <ChevronDown className="w-3 h-3 opacity-70 shrink-0" />
            </button>

            {/* Multi-Select Mode Toggle (Matriz, Tabla, Historial) */}
            {(viewMode === 'eisenhower' || viewMode === 'table' || viewMode === 'history') && (
              <button
                type="button"
                onClick={() => {
                  if (isSelectionMode) {
                    handleExitSelectionMode();
                  } else {
                    setIsSelectionMode(true);
                  }
                }}
                className={`p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 text-xs font-bold ${
                  isSelectionMode
                    ? 'bg-blue-600 border-blue-600 text-white shadow-xs'
                    : 'bg-white/90 border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
                title={isSelectionMode ? 'Salir de selección múltiple' : 'Seleccionar múltiples tareas para eliminar'}
              >
                <CheckSquare className={`w-3.5 h-3.5 ${isSelectionMode ? 'text-white' : 'text-blue-600'}`} />
                <span className="text-[11px] hidden sm:inline">
                  {isSelectionMode ? 'Listo' : 'Seleccionar'}
                </span>
              </button>
            )}

            {/* Quick Semáforo modal trigger button */}
            <button
              type="button"
              onClick={() => setIsSemaforoModalOpen(true)}
              className={`p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 text-xs font-bold ${
                filterColor !== 'all'
                  ? 'bg-blue-50 border-blue-300 text-blue-700'
                  : 'bg-white/90 border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
              title="Filtrar por color de semáforo"
            >
              <Clock className="w-3.5 h-3.5 text-blue-600" />
              <span className="text-[11px] hidden sm:inline">Semáforo</span>
              {filterColor !== 'all' && (
                <span className="w-2 h-2 rounded-full bg-blue-600" />
              )}
            </button>

            {/* Compact Manual Calendar Sync Trigger when enabled */}
            {calendarSyncSettings.masterEnabled &&
              (calendarSyncSettings.google.enabled || calendarSyncSettings.ics.enabled) && (
                <button
                  type="button"
                  disabled={isCalendarSyncing}
                  onClick={() => handleRunCalendarSync('manual')}
                  className="p-2 rounded-xl border border-slate-200 bg-white/90 text-indigo-600 hover:bg-indigo-50 disabled:opacity-50 transition-colors cursor-pointer shrink-0 flex items-center justify-center shadow-2xs"
                  title={isCalendarSyncing ? 'Sincronizando calendarios...' : 'Sincronizar calendarios'}
                >
                  <RefreshCw className={`w-4 h-4 ${isCalendarSyncing ? 'animate-spin' : ''}`} />
                </button>
              )}

            {/* Gear Button for Range Settings (Ajustar Rangos Q1 a Q9) */}
            <button
              type="button"
              onClick={() => setIsQuadrantSettingsModalOpen(true)}
              className="p-2 rounded-xl border border-slate-200 bg-white/90 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer shrink-0 flex items-center justify-center shadow-2xs"
              title="Ajustar Rangos de Q1 a Q9"
            >
              <Settings2 className="w-4 h-4 text-slate-600" />
            </button>
          </div>
        </div>

        {/* View Component Rendering */}

        {viewMode === 'table' && (
          <TaskListView
            tasks={filteredActiveTasks}
            allTags={tags}
            allBoards={boards}
            allPriorities={priorities}
            isMasterView={isMasterBoard}
            onSelectTask={(task) => {
              setSelectedTask(task);
              setIsTaskModalOpen(true);
            }}
            onStatusChange={handleTaskStatusChange}
            bgTone={bgTone}
            selectionMode={isSelectionMode}
            selectedTaskIds={selectedTaskIdSet}
            onToggleSelectTask={handleToggleSelectTask}
            onToggleSelectMany={handleToggleSelectMany}
          />
        )}

        <Suspense
          fallback={
            <div className="flex items-center justify-center py-16 text-xs font-semibold text-slate-400">
              Cargando vista...
            </div>
          }
        >
        {viewMode === 'calendar' && (
          <CalendarView
            tasks={filteredActiveTasks}
            allBoards={boards}
            isMasterView={isMasterBoard}
            nationalHolidays={nationalHolidays}
            onSelectTask={(task) => {
              setSelectedTask(task);
              setIsTaskModalOpen(true);
            }}
            onAddTaskOnDate={(date) => {
              const targetBoard = currentBoardId === 'master' ? (boards[0]?.id || 'board-work') : currentBoardId;
              setSelectedTask(null);
              setInitialStatusForNewTask('todo');
              setInitialBoardForNewTask(targetBoard);
              setIsTaskModalOpen(true);
            }}
          />
        )}

        {viewMode === 'gantt' && (
          <GanttView
            tasks={filteredActiveTasks}
            allTags={tags}
            allBoards={boards}
            allPriorities={priorities}
            isMasterView={isMasterBoard}
            onSelectTask={(task) => {
              setSelectedTask(task);
              setIsTaskModalOpen(true);
            }}
          />
        )}

        {viewMode === 'eisenhower' && (
          <EisenhowerMatrixView
            tasks={filteredActiveTasks}
            allTags={tags}
            allBoards={boards}
            allPriorities={priorities}
            quadrantConfig={quadrantConfig}
            bgTone={bgTone}
            isMasterView={isMasterBoard}
            searchQuery={searchQuery}
            filterPriority={filterPriority}
            filterType={filterType}
            filterTag={filterTag}
            filterAssignee={effectiveFilterAssignee}
            selectionMode={isSelectionMode}
            selectedTaskIds={selectedTaskIdSet}
            onToggleSelectTask={handleToggleSelectTask}
            onToggleSelectMany={handleToggleSelectMany}
            onSelectTask={(task) => {
              setSelectedTask(task);
              setIsTaskModalOpen(true);
            }}
            onStatusChange={handleTaskStatusChange}
            onAddTaskToQuadrant={(quadrant) => {
              const targetBoard = currentBoardId === 'master' ? (boards[0]?.id || 'board-work') : currentBoardId;
              setSelectedTask(null);
              setInitialStatusForNewTask('todo');
              setInitialBoardForNewTask(targetBoard);
              setIsTaskModalOpen(true);
            }}
            onOpenQuadrantSettings={() => setIsQuadrantSettingsModalOpen(true)}
            onReclassifyTask={(taskId, targetQuadrant) => {
              const now = Date.now();
              const updated = tasks.map((t) => {
                if (t.id !== taskId) return t;
                let newPriority = t.priority;
                let start = new Date(t.startDate).getTime();
                let end = new Date(t.endDate).getTime();
                let totalDuration = Math.max(1000 * 60 * 30, end - start);

                if (typeof targetQuadrant === 'string' && targetQuadrant.includes('_')) {
                  const [pLevel, uLevel] = targetQuadrant.split('_');
                  if (pLevel === 'high') newPriority = 'critica';
                  else if (pLevel === 'med') newPriority = 'media';
                  else if (pLevel === 'low') newPriority = 'baja';

                  if (uLevel === 'high') {
                    // Set end date so ~80% of task window has elapsed
                    end = now + Math.max(1000 * 60 * 15, Math.floor(totalDuration * 0.2));
                  } else if (uLevel === 'med' || uLevel === 'medium') {
                    // Set end date so ~60% elapsed
                    end = now + Math.max(1000 * 60 * 60, Math.floor(totalDuration * 0.4));
                  } else if (uLevel === 'low') {
                    // Set end date so ~30% elapsed (plazo holgado)
                    end = now + Math.max(1000 * 60 * 60 * 24, Math.floor(totalDuration * 0.7));
                  }
                } else {
                  const qNum = typeof targetQuadrant === 'string' && targetQuadrant.startsWith('q')
                    ? parseInt(targetQuadrant.slice(1), 10)
                    : Number(targetQuadrant);
                  const nextSunEnd = getNextSundayEnd(now);
                  const msDay = 1000 * 60 * 60 * 24;

                  if (qNum === 1) {
                    newPriority = 'critica';
                    start = now - msDay;
                    end = now + msDay * 2; // < 4 días
                  } else if (qNum === 2) {
                    newPriority = 'alta';
                    start = now - msDay;
                    end = nextSunEnd - 1000 * 60 * 60 * 12; // Termina antes del siguiente domingo -> Q2
                  } else if (qNum === 3) {
                    newPriority = 'alta';
                    start = now - msDay;
                    end = nextSunEnd + msDay * 7; // Termina en 15 días post-domingo -> Q3
                  } else if (qNum === 4) {
                    newPriority = 'media';
                    start = now - msDay;
                    end = nextSunEnd + msDay * 20; // Termina en 15-30d post-domingo -> Q4
                  } else if (qNum === 5) {
                    newPriority = 'media';
                    start = now - msDay;
                    end = nextSunEnd + msDay * 40; // Termina +30d post-domingo -> Q5
                  } else if (qNum === 6) {
                    newPriority = 'baja';
                    start = nextSunEnd - msDay * 2; // Inicia antes del siguiente domingo -> Q6
                    end = nextSunEnd + msDay * 10;
                  } else if (qNum === 7) {
                    newPriority = 'media';
                    start = nextSunEnd + msDay * 5; // Inicia hasta 15d post-domingo -> Q7
                    end = nextSunEnd + msDay * 25;
                  } else if (qNum === 8) {
                    newPriority = 'media';
                    start = nextSunEnd + msDay * 20; // Inicia en 15 a 30d post-domingo -> Q8
                    end = nextSunEnd + msDay * 50;
                  } else if (qNum === 9) {
                    newPriority = 'baja';
                    start = nextSunEnd + msDay * 40; // Inicia +30d post-domingo -> Q9
                    end = nextSunEnd + msDay * 80;
                  }
                }

                return {
                  ...t,
                  priority: newPriority,
                  startDate: new Date(start).toISOString(),
                  endDate: new Date(end).toISOString(),
                  updatedAt: new Date().toISOString(),
                };
              });
              updateTasks(updated);
              if (currentUser && realtimeSyncEnabled) {
                const movedTask = updated.find((t) => t.id === taskId);
                if (movedTask) syncSingleTaskToCloud(currentUser, movedTask);
              }
            }}
          />
        )}

        {viewMode === 'history' && (
          <HistoryView
            completedTasks={completedTasks}
            allTags={tags}
            allBoards={boards}
            isMasterView={isMasterBoard}
            filterAssignee={effectiveFilterAssignee}
            onSelectTask={(task) => {
              setSelectedTask(task);
              setIsTaskModalOpen(true);
            }}
            onReopenTask={(taskId) => handleTaskStatusChange(taskId, 'todo')}
            selectionMode={isSelectionMode}
            selectedTaskIds={selectedTaskIdSet}
            onToggleSelectTask={handleToggleSelectTask}
            onToggleSelectMany={handleToggleSelectMany}
          />
        )}

        {viewMode === 'global' && (
          <GlobalDashboardView
            allTasks={tasks}
            allBoards={boards}
            allTags={tags}
            acceptedCollisions={acceptedCollisions}
            onSelectTask={(task) => {
              setSelectedTask(task);
              setIsTaskModalOpen(true);
            }}
            onResolveCollision={handleResolveCollision}
            onToggleAcceptCollision={handleToggleAcceptCollision}
          />
        )}
        </Suspense>
      </main>

      {/* Multi-Select Floating Action Bar */}
      {isSelectionMode && (viewMode === 'eisenhower' || viewMode === 'table' || viewMode === 'history') && (
        <div className="fixed bottom-16 md:bottom-6 left-3 right-3 sm:left-1/2 sm:-translate-x-1/2 sm:w-auto sm:min-w-[440px] max-w-xl z-[45] bg-slate-900/95 backdrop-blur-md text-white rounded-2xl border border-slate-700/80 shadow-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 animate-in fade-in slide-in-from-bottom-2 duration-150">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center justify-center min-w-[26px] h-6 px-2 rounded-lg bg-blue-600 text-white text-xs font-black tabular-nums shrink-0">
              {validSelectedTaskIds.length}
            </span>
            <span className="text-xs font-bold truncate">
              {validSelectedTaskIds.length === 1 ? 'tarea seleccionada' : 'tareas seleccionadas'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {validSelectedTaskIds.length > 0 ? (
              <button
                type="button"
                onClick={() => setSelectedTaskIds([])}
                className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-slate-200 bg-slate-800 hover:bg-slate-700 transition-colors cursor-pointer"
              >
                Limpiar
              </button>
            ) : (
              (() => {
                const candidateTasks = viewMode === 'history' ? completedTasks : filteredActiveTasks;
                if (candidateTasks.length === 0) return null;
                return (
                  <button
                    type="button"
                    onClick={() => handleToggleSelectMany(candidateTasks.map((t) => t.id), true)}
                    className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-slate-200 bg-slate-800 hover:bg-slate-700 transition-colors cursor-pointer"
                  >
                    Selec. todas
                  </button>
                );
              })()
            )}

            <button
              type="button"
              disabled={validSelectedTaskIds.length === 0}
              onClick={() => handleDeleteMultipleTasks(validSelectedTaskIds)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed text-white flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Eliminar</span>
            </button>

            <button
              type="button"
              onClick={handleExitSelectionMode}
              className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              title="Salir de selección"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Floating Action Button (FAB) for Pocket Quick Add */}
      {!(isSelectionMode && (viewMode === 'eisenhower' || viewMode === 'table' || viewMode === 'history')) && (
        <button
          type="button"
          onClick={() => {
            const targetBoard = currentBoardId === 'master' ? (boards[0]?.id || 'board-work') : currentBoardId;
            setSelectedTask(null);
            setInitialStatusForNewTask('todo');
            setInitialBoardForNewTask(targetBoard);
            setIsTaskModalOpen(true);
          }}
          className="fixed bottom-18 right-4 md:bottom-6 md:right-8 z-40 w-12 h-12 rounded-full bg-blue-600 hover:bg-blue-700 text-white shadow-xl shadow-blue-300 flex items-center justify-center cursor-pointer transition-transform active:scale-95"
          title="Crear nueva tarea"
        >
          <Plus className="w-6 h-6" />
        </button>
      )}

      {/* Mobile Pocket Bottom Navigation Bar */}
      <nav className={`md:hidden fixed bottom-0 left-0 right-0 z-40 ${
        bgTone === 'cream'
          ? 'bg-[#f7f6f2]/95 border-[#e5e3da]'
          : bgTone === 'gray'
          ? 'bg-[#eef0f3]/95 border-[#d8dde3]'
          : 'bg-white/95 border-slate-200'
      } backdrop-blur-md border-t px-2 py-1.5 flex items-center justify-around shadow-lg`}>
        {/* Matriz Eisenhower */}
        <button
          type="button"
          onClick={() => setViewMode('eisenhower')}
          className={`flex flex-col items-center gap-0.5 py-1 px-2 rounded-xl text-[10px] font-bold cursor-pointer transition-all ${
            viewMode === 'eisenhower' ? 'text-indigo-600 font-black bg-indigo-50/80 shadow-2xs' : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <Grid2x2 className="w-4 h-4" />
          <span>Matriz</span>
        </button>

        {/* Gantt */}
        <button
          type="button"
          onClick={() => setViewMode('gantt')}
          className={`flex flex-col items-center gap-0.5 py-1 px-2 rounded-xl text-[10px] font-bold cursor-pointer transition-all ${
            viewMode === 'gantt' ? 'text-blue-600 font-black bg-blue-50/80 shadow-2xs' : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          <span>Gantt</span>
        </button>

        {/* Tabla */}
        <button
          type="button"
          onClick={() => setViewMode('table')}
          className={`flex flex-col items-center gap-0.5 py-1 px-2 rounded-xl text-[10px] font-bold cursor-pointer transition-all ${
            viewMode === 'table' ? 'text-blue-600 font-black bg-blue-50/80 shadow-2xs' : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <List className="w-4 h-4" />
          <span>Tabla</span>
        </button>

        {/* Kanban */}


        {/* Calendario */}
        <button
          type="button"
          onClick={() => setViewMode('calendar')}
          className={`flex flex-col items-center gap-0.5 py-1 px-2 rounded-xl text-[10px] font-bold cursor-pointer transition-all ${
            viewMode === 'calendar' ? 'text-blue-600 font-black bg-blue-50/80 shadow-2xs' : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <CalendarDays className="w-4 h-4" />
          <span>Calendario</span>
        </button>

        {/* Historial / Completadas */}
        <button
          type="button"
          onClick={() => setViewMode('history')}
          className={`flex flex-col items-center gap-0.5 py-1 px-2 rounded-xl text-[10px] font-bold cursor-pointer transition-all relative ${
            viewMode === 'history' ? 'text-blue-600 font-black bg-blue-50/80 shadow-2xs' : 'text-slate-500 hover:text-slate-900'
          }`}
          title="Ver tareas completadas e historial"
        >
          <History className="w-4 h-4" />
          <span>Completadas</span>
          {completedTasks.length > 0 && (
            <span className="absolute -top-1 -right-1 px-1 py-0.2 rounded-full text-[9px] font-black bg-emerald-500 text-white shadow-2xs">
              {completedTasks.length}
            </span>
          )}
        </button>
      </nav>



      {/* Board Selection Modal */}
      <BoardSelectModal
        isOpen={isBoardModalOpen}
        onClose={() => setIsBoardModalOpen(false)}
        boards={boards}
        currentBoardId={currentBoardId}
        onSelectBoard={(id) => setCurrentBoardId(id)}
        onAddBoard={handleAddBoard}
        onUpdateBoard={handleUpdateBoard}
        onDeleteBoard={handleDeleteBoard}
        onShareBoard={(boardOrMaster) => {
          setIsBoardModalOpen(false);
          setShareModalTarget(boardOrMaster);
          setIsShareModalOpen(true);
        }}
        onOpenJoinOrImport={() => {
          setShareModalTarget(currentBoardId || 'master');
          setIsShareModalOpen(true);
        }}
        allTasks={tasks}
      />

      {/* Task Creation / Edit Modal */}
      <TaskModal
        isOpen={isTaskModalOpen}
        task={selectedTask}
        initialStatus={initialStatusForNewTask}
        initialBoardId={initialBoardForNewTask}
        currentBoardId={currentBoardId}
        allBoards={boards}
        allTypes={types}
        allPriorities={priorities}
        allTags={tags}
        notificationSchedule={notificationSchedule}
        currentUser={currentUser}
        allTasks={tasks}
        acceptedCollisions={acceptedCollisions}
        onAcceptCollision={handleToggleAcceptCollision}
        onClose={() => {
          setIsTaskModalOpen(false);
          setSelectedTask(null);
        }}
        onSave={handleSaveTask}
        onDelete={handleDeleteTask}
        onAddTag={handleAddTag}
        onExtendSeries={handleExtendSeries}
        onStopSeriesAfter={handleStopSeriesAfter}
        onConvertSeriesToSingle={handleConvertSeriesToSingleTask}
      />

      <Suspense fallback={null}>
        {/* Reports Modal */}
        {isReportsOpen && (
          <ReportsModal
            isOpen={isReportsOpen}
            tasks={boardTasks}
            onClose={() => setIsReportsOpen(false)}
            onSelectTask={(task) => {
              setSelectedTask(task);
              setIsTaskModalOpen(true);
            }}
          />
        )}

        {/* Settings Modal (Planning, Backups, Accounts, Types, Priorities, Theme) */}
        {isSettingsOpen && (
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
            boards={boards}
            onAddBoard={handleAddBoard}
            onUpdateBoard={handleUpdateBoard}
            onDeleteBoard={handleDeleteBoard}
            types={types}
            onAddType={handleAddType}
            onUpdateType={handleUpdateType}
            onDeleteType={handleDeleteType}
            notificationSchedule={notificationSchedule}
            onUpdateNotificationSchedule={handleNotificationScheduleChange}
            priorities={priorities}
            onAddPriority={handleAddPriority}
            onDeletePriority={handleDeletePriority}
            tags={tags}
            onAddTag={handleAddTag}
            onDeleteTag={handleDeleteTag}
            currentTheme={theme}
            onThemeChange={(newTheme) => {
              setTheme(newTheme);
              saveTheme(newTheme);
              if (currentUser && realtimeSyncEnabled) {
                syncSettingsToCloud(currentUser, { theme: newTheme });
              }
            }}
            currentUser={currentUser}
            isKingsHubDelegated={isKingsHubDelegated}
            allTasks={tasks}
            onImportBoard={handleImportBoardAction}
            onUploadCloudBackup={handleUploadCloudBackup}
            onRestoreCloudBackup={handleRestoreCloudBackup}
            cloudBackups={cloudBackups}
            isLoadingBackups={isLoadingBackups}
            onRefreshCloudBackups={() => loadBackupsList(true)}
            onDeleteCloudBackup={handleDeleteCloudBackup}
            cloudSyncStatus={cloudSyncStatus}
            cloudProviderMode={effectiveCloudProvider}
            supabaseConfigured={supabaseConfiguredState}
            isDrpOwner={isOwnerAccount}
            isMigratingToSupabase={isMigratingToSupabase}
            isBackingUpDrp={isBackingUpDrp}
            onSwitchCloudProvider={handleSwitchCloudMode}
            onMigrateFirebaseToSupabase={handleMigrateToSupabase}
            onBackupDrpToFirebase={handleBackupDrpToFirebase}
            bgTone={bgTone}
            onBgToneChange={handleBgToneChange}
            planningPeriod={planningPeriod}
            onPlanningPeriodChange={handlePlanningPeriodChange}
            nationalHolidays={nationalHolidays}
            onNationalHolidaysChange={handleNationalHolidaysChange}
            onRescheduleHolidayTasks={handleRescheduleHolidayTasks}
            calendarSyncSettings={calendarSyncSettings}
            onCalendarSyncSettingsChange={handleCalendarSyncSettingsChange}
            onRunManualCalendarSync={(override) => handleRunCalendarSync('manual', override)}
            isCalendarSyncing={isCalendarSyncing}
            calendarSyncFeedback={calendarSyncFeedback}
            onImportLocalIcsFile={handleImportLocalIcsFile}
            onRequestIcsUrlImport={handleRequestIcsUrlImport}
            onRequestIcsFileImport={handleRequestIcsFileImport}
            sharedBoards={sharedBoards}
            sharedSubscriptions={sharedSubscriptions}
            onOpenShareBoardModal={(boardOrMaster) => {
              setIsSettingsOpen(false);
              setShareModalTarget(boardOrMaster);
              setIsShareModalOpen(true);
            }}
            onJoinShareByInput={handleJoinShareByInput}
            onToggleShareSubscription={handleToggleShareSubscription}
            onRemoveShareSubscription={handleRemoveShareSubscription}
            initialTab={settingsInitialTab}
            initialMobileView={settingsInitialMobileView}
          />
        )}

        {/* Live Share & ICS Feed Modal */}
        {isShareModalOpen && (
          <ShareBoardModal
            isOpen={isShareModalOpen}
            initialScopeOrBoardId={shareModalTarget}
            boards={boards}
            allTasks={tasks}
            sharedBoards={sharedBoards}
            currentUser={currentUser}
            onClose={() => setIsShareModalOpen(false)}
            onCreateOrActivateShare={handleCreateOrActivateShare}
            onUpdateSharePermission={handleUpdateSharePermission}
            onRegenerateFeedToken={handleRegenerateFeedToken}
            onRevokeShare={handleRevokeShare}
            onJoinShareByInput={handleJoinShareByInput}
            onOpenFullBackupExport={() => {
              setSettingsInitialTab('transfer');
              setSettingsInitialMobileView('detail');
              setIsSettingsOpen(true);
            }}
          />
        )}

        {/* Notifications Modal Center */}
        {isNotificationsModalOpen && (
          <NotificationsModal
            isOpen={isNotificationsModalOpen}
            onClose={() => setIsNotificationsModalOpen(false)}
            notifications={inAppNotifications}
            onDismiss={(id) => setInAppNotifications((prev) => prev.filter((n) => n.id !== id))}
            onClearAll={() => setInAppNotifications([])}
            onSelectTask={(taskId) => {
              const t = tasks.find((item) => item.id === taskId);
              if (t) {
                setSelectedTask(t);
                setIsTaskModalOpen(true);
              }
            }}
            onExtendTaskTime={(taskId, minutesToAdd) => handleExtendTaskTime(taskId, minutesToAdd)}
            scheduleConfig={notificationSchedule}
            onUpdateScheduleConfig={handleNotificationScheduleChange}
            tasks={tasks}
            quadrantConfig={quadrantConfig}
            onAddInAppNotification={(notif) => setInAppNotifications((prev) => [notif, ...prev].slice(0, 60))}
            onUnwrapSummaryNotification={(notifId, quadrant, taskIds) =>
              unwrapQuadrantSummaryInApp(notifId, quadrant, taskIds)
            }
          />
        )}
      </Suspense>

      {/* Semáforo Filter Modal */}
      <SemaforoFilterModal
        isOpen={isSemaforoModalOpen}
        onClose={() => setIsSemaforoModalOpen(false)}
        selectedColor={filterColor}
        onSelectColor={(color) => {
          setFilterColor(color);
          setIsSemaforoModalOpen(false);
        }}
        tasks={boardTasks}
      />

      {/* Person / Assignee Filter Modal */}
      <OptionPickerModal
        isOpen={isAssigneeModalOpen}
        title="Filtrar por Persona"
        subtitle="Selecciona un responsable o dependencia del tablero"
        icon={User}
        searchable={availableAssignees.length > 0}
        searchPlaceholder="Buscar persona por nombre..."
        emptyMessage="No hay personas que coincidan con la búsqueda"
        options={assigneePickerOptions}
        selectedValue={effectiveFilterAssignee}
        onSelect={(val) => setFilterAssignee(String(val))}
        onClear={
          effectiveFilterAssignee !== 'all'
            ? () => {
                setFilterAssignee('all');
                setIsAssigneeModalOpen(false);
              }
            : undefined
        }
        onClose={() => setIsAssigneeModalOpen(false)}
      />

      <Suspense fallback={null}>
        {/* App Update & APK CI/CD Modal (Android APK only) */}
        {isNativeAndroid && isUpdateModalOpen && (
          <AppUpdateModal
            isOpen={isUpdateModalOpen}
            onClose={() => setIsUpdateModalOpen(false)}
          />
        )}
      </Suspense>

      {/* Global Confirmation Modal */}
      <ConfirmationModal
        isOpen={confirmModal.isOpen}
        title={confirmModal.title}
        message={confirmModal.message}
        confirmText={confirmModal.confirmText}
        cancelText={confirmModal.cancelText}
        isDestructive={confirmModal.isDestructive}
        onConfirm={confirmModal.onConfirm}
        onCancel={() => {
          if (confirmModal.onCancel) {
            confirmModal.onCancel();
          } else {
            setConfirmModal((prev) => ({ ...prev, isOpen: false }));
          }
        }}
      />

      <Suspense fallback={null}>
        {/* Quadrant Settings Modal (Ajuste de días Q1-Q9) */}
        {isQuadrantSettingsModalOpen && (
          <QuadrantSettingsModal
            isOpen={isQuadrantSettingsModalOpen}
            config={quadrantConfig}
            onClose={() => setIsQuadrantSettingsModalOpen(false)}
            onSave={(newCfg) => {
              quadrantConfigRef.current = newCfg;
              setQuadrantConfig(newCfg);
              saveQuadrantConfig(newCfg);
              if (currentUser && realtimeSyncEnabled) {
                syncSettingsToCloud(currentUser, { quadrantConfig: newCfg });
              }
            }}
          />
        )}

        {/* Waiting Days Modal (agrega días a fecha de fin y registra fricción) */}
        {Boolean(waitingModalTask) && (
          <WaitingDaysModal
            isOpen={Boolean(waitingModalTask)}
            task={waitingModalTask}
            onClose={() => setWaitingModalTask(null)}
            onConfirm={(days) => {
              if (waitingModalTask) {
                const taskId = waitingModalTask.id;
                setWaitingModalTask(null);
                handleTaskStatusChange(taskId, 'waiting', days);
              }
            }}
          />
        )}

        {/* Completion Date Modal (indica fecha y hora de cierre real) */}
        {Boolean(completionModalTask) && (
          <CompletionDateModal
            isOpen={Boolean(completionModalTask)}
            task={completionModalTask}
            allTasks={tasks}
            onClose={() => setCompletionModalTask(null)}
            onConfirm={(completedAtIso, outcome, recurrenceAction) => {
              if (completionModalTask) {
                const taskId = completionModalTask.id;
                setCompletionModalTask(null);
                handleTaskStatusChange(taskId, 'done', undefined, completedAtIso, outcome, recurrenceAction);
              }
            }}
          />
        )}

        {/* Guided ICS Import Confirmation Modal (Board + Merge vs Overwrite) */}
        {Boolean(pendingIcsImport) && (
          <IcsImportConfirmModal
            pending={pendingIcsImport}
            boards={boards}
            allTasks={tasks}
            onCancel={() => setPendingIcsImport(null)}
            onConfirm={handleConfirmIcsImport}
          />
        )}
      </Suspense>

      {/* Confirmation Modal when a periodic follow-up disappears or is marked ✅ in external calendar */}
      {pendingMissingPeriodicPrompts[0] && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-amber-200 bg-amber-50/70 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-amber-100 text-amber-700 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Tarea ya no activa en el calendario
                  </h3>
                  <p className="text-xs text-amber-800 mt-0.5">
                    {pendingMissingPeriodicPrompts[0].calendarName}
                    {pendingMissingPeriodicPrompts.length > 1
                      ? ` · 1 de ${pendingMissingPeriodicPrompts.length} avisos`
                      : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setPendingMissingPeriodicPrompts((prev) =>
                    prev.filter((p) => p.seriesKey !== pendingMissingPeriodicPrompts[0].seriesKey)
                  )
                }
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-amber-100/60 cursor-pointer"
                title="Decidir luego"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <p className="text-xs font-bold text-slate-900 break-words">
                  {pendingMissingPeriodicPrompts[0].title}
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {pendingMissingPeriodicPrompts[0].reason === 'completed_in_calendar'
                    ? 'Se detectó que esta tarea fue marcada como completada (✅) en tu calendario.'
                    : 'Se detectó que esta tarea ya no aparece con bandera activa en tu calendario.'}
                </p>
              </div>

              <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800">
                <Repeat className="w-4 h-4 shrink-0" />
                <span className="text-xs font-semibold">
                  Aquí en Taskings quedan{' '}
                  {pendingMissingPeriodicPrompts[0].pendingCount}{' '}
                  {pendingMissingPeriodicPrompts[0].pendingCount === 1
                    ? 'tarea periódica pendiente'
                    : 'tareas periódicas pendientes'}.
                </span>
              </div>

              <p className="text-xs text-slate-600">
                ¿Deseas finalizar el ciclo de seguimiento completo o mantener las tareas periódicas aquí?
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row gap-2 sm:justify-end">
              <button
                type="button"
                onClick={() =>
                  handleResolveMissingPeriodicPrompt(pendingMissingPeriodicPrompts[0], 'keep')
                }
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold cursor-pointer transition-colors"
              >
                Mantener periódicas aquí
              </button>
              <button
                type="button"
                onClick={() =>
                  handleResolveMissingPeriodicPrompt(pendingMissingPeriodicPrompts[0], 'finish')
                }
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow-sm"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Finalizar ciclo de seguimiento
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
