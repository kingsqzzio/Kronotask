import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  TaskItem,
  TaskStatus,
  CustomTag,
  RecurrenceUnit,
  TaskAttachment,
  TaskComment,
  UserProfile,
  Board,
  CustomTypeDefinition,
  CustomPriorityDefinition,
  NotificationToneSpec,
  TaskNotificationConfig,
  NotificationScheduleConfig,
} from '../types';
import { calculateTimeLevel } from '../utils/timeColor';
import {
  calculateAllOccurrences,
  getFuturePendingSeriesTasks,
  getSeriesEarliestPendingTask,
} from '../utils/recurrence';
import {
  addCalendarMonthsLocal,
  addCalendarYearsLocal,
  getLocalIanaTimeZone,
  parseLocalDateKey,
  safeParseDate,
  toDateKeyInTimeZone,
} from '../utils/dateTime';
import { getHolidayForDate, getNextBusinessDay } from '../utils/holidays';
import { ConfirmationModal } from './ConfirmationModal';
import { checkTaskCollisionWithExisting } from '../utils/collisionUtils';
import { OptionPickerModal } from './OptionPickerModal';
import { CustomDateTimePicker } from './CustomDateTimePicker';
import { PriorityIcon } from './PriorityIcon';
import { ToneSelector } from './ToneSelector';
import {
  DEFAULT_TONE_SPEC,
  findTaskTypeDefinition,
  formatToneLabel,
  previewNotificationTone,
} from '../services/notifications';
import {
  X,
  Calendar,
  CalendarOff,
  Clock,
  Repeat,
  Tag,
  Paperclip,
  MessageSquare,
  Send,
  Trash2,
  Plus,
  FolderKanban,
  FileText,
  Check,
  ChevronDown,
  PlusCircle,
  StopCircle,
  Layers,
  ExternalLink,
  Video,
  Bell,
  BellOff,
  Volume2,
  User,
  Users,
  CheckCircle2,
} from 'lucide-react';

const MICROTASK_HOURS_KEY = 'chronotask_microtask_hours';

function loadSavedMicroHours(): number {
  try {
    const raw = localStorage.getItem(MICROTASK_HOURS_KEY);
    if (!raw) return 2;
    const parsed = parseFloat(raw);
    return !isNaN(parsed) && parsed >= 0.5 && parsed <= 12 ? parsed : 2;
  } catch {
    return 2;
  }
}

function saveMicroHours(hours: number) {
  try {
    localStorage.setItem(MICROTASK_HOURS_KEY, String(hours));
  } catch {
    // ignore storage quota errors
  }
}

interface TaskModalProps {
  isOpen: boolean;
  task: TaskItem | null;
  initialStatus?: TaskStatus;
  initialBoardId?: string;
  currentBoardId: string;
  allBoards: Board[];
  allTypes: CustomTypeDefinition[];
  allPriorities: CustomPriorityDefinition[];
  allTags: CustomTag[];
  notificationSchedule?: NotificationScheduleConfig;
  currentUser: UserProfile | null;
  allTasks?: TaskItem[];
  acceptedCollisions?: string[];
  onAcceptCollision?: (pairKey: string) => void;
  onClose: () => void;
  onSave: (
    task: TaskItem,
    options?: { editScope?: 'single' | 'following' | 'series'; applyNotificationToPendingSeries?: boolean }
  ) => void;
  onDelete: (taskId: string) => void;
  onAddTag: (name: string, color: string) => void;
  onExtendSeries?: (task: TaskItem, extraCycles: number) => void;
  onStopSeriesAfter?: (task: TaskItem) => void;
  onConvertSeriesToSingle?: (task: TaskItem) => void;
}

export const TaskModal: React.FC<TaskModalProps> = ({
  isOpen,
  task,
  initialStatus = 'todo',
  initialBoardId,
  currentBoardId,
  allBoards,
  allTypes,
  allPriorities,
  allTags,
  notificationSchedule,
  currentUser,
  allTasks = [],
  acceptedCollisions = [],
  onAcceptCollision,
  onClose,
  onSave,
  onDelete,
  onAddTag,
  onExtendSeries,
  onStopSeriesAfter,
  onConvertSeriesToSingle,
}) => {
  const isEditing = Boolean(task);
  const isSharedTask = Boolean(task?.sharedSourceId);
  const isSharedReadOnly = Boolean(task?.sharedSourceId && task?.sharedPermission === 'view');

  // Form states
  const [boardId, setBoardId] = useState(currentBoardId);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignee, setAssignee] = useState('');
  const [dependsOnPerson, setDependsOnPerson] = useState('');
  const [status, setStatus] = useState<TaskStatus>(initialStatus);
  const [priority, setPriority] = useState<string>('media');
  const [type, setType] = useState<string>('tarea');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [isAllDay, setIsAllDay] = useState(false);
  const [endMode, setEndMode] = useState<'date' | 'duration'>('date');
  const [durationValue, setDurationValue] = useState<number>(2);
  const [durationUnit, setDurationUnit] = useState<'minutes' | 'hours' | 'days' | 'weeks' | 'months' | 'years'>('hours');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [acceptedLocally, setAcceptedLocally] = useState<string[]>([]);

  // Recurrence & Microtask effective dedication
  const [recurrenceEnabled, setRecurrenceEnabled] = useState(false);
  const [recurrenceInterval, setRecurrenceInterval] = useState(1);
  const [recurrenceUnit, setRecurrenceUnit] = useState<RecurrenceUnit>('days');
  const [recurrenceWeekDays, setRecurrenceWeekDays] = useState<number[]>([]);
  const [recurrenceEndCondition, setRecurrenceEndCondition] = useState<'until_date' | 'count' | 'never'>('until_date');
  const [recurrenceUntilDate, setRecurrenceUntilDate] = useState<string>('');
  const [recurrenceCount, setRecurrenceCount] = useState<number>(6);
  const [generateInstances, setGenerateInstances] = useState<boolean>(true);
  const [seriesEditScope, setSeriesEditScope] = useState<'single' | 'following' | 'series'>('series');
  const [quickExtendCycles, setQuickExtendCycles] = useState<number>(3);
  const [microSessionHours, setMicroSessionHours] = useState<number>(() => loadSavedMicroHours());
  const [recurrenceTouchedManually, setRecurrenceTouchedManually] = useState<boolean>(false);
  const [untilDateTouchedManually, setUntilDateTouchedManually] = useState<boolean>(false);
  const [endConditionTouchedManually, setEndConditionTouchedManually] = useState<boolean>(false);
  const prevOverTwoDaysRef = useRef<boolean>(false);
  const origTaskStartMsRef = useRef<number>(NaN);
  const origTaskUntilMsRef = useRef<number>(NaN);
  const isSubmittingRef = useRef<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Reminders & Per-task Notification Tone
  const [reminders, setReminders] = useState<{ id: string; offsetMinutes: number; label: string }[]>([]);
  const [newReminderMinutes, setNewReminderMinutes] = useState(30);
  const [taskNotifEnabled, setTaskNotifEnabled] = useState<boolean>(true);
  const [taskNotifToneMode, setTaskNotifToneMode] = useState<'inherit_type' | 'custom'>('inherit_type');
  const [taskNotifTone, setTaskNotifTone] = useState<NotificationToneSpec>(DEFAULT_TONE_SPEC);
  const [applyNotifToPendingSeries, setApplyNotifToPendingSeries] = useState<boolean>(true);

  // Attachments & Comments
  const [attachments, setAttachments] = useState<TaskAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [newCommentText, setNewCommentText] = useState('');

  // New tag state
  const [isAddingTag, setIsAddingTag] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState('#3b82f6');

  // Confirmation dialog
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    isDestructive: boolean;
    action: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    isDestructive: false,
    action: () => {},
  });

  // Custom Modal Pickers (replacing default <select>)
  const [isBoardPickerOpen, setIsBoardPickerOpen] = useState(false);
  const [isPriorityPickerOpen, setIsPriorityPickerOpen] = useState(false);
  const [isTypePickerOpen, setIsTypePickerOpen] = useState(false);
  const [isDurationPickerOpen, setIsDurationPickerOpen] = useState(false);
  const [isRecurrenceUnitPickerOpen, setIsRecurrenceUnitPickerOpen] = useState(false);
  const [isRecurrenceShortcutPickerOpen, setIsRecurrenceShortcutPickerOpen] = useState(false);
  const [isReminderPickerOpen, setIsReminderPickerOpen] = useState(false);
  const [isAssigneePickerOpen, setIsAssigneePickerOpen] = useState(false);
  const [isDependsOnPickerOpen, setIsDependsOnPickerOpen] = useState(false);

  const [selectedShortcutId, setSelectedShortcutId] = useState<string>('custom');
  const [activeTab, setActiveTab] = useState<'details' | 'comments' | 'attachments'>('details');

  const toDateTimeLocal = (date: Date) => {
    const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
    const pad = (n: number) => (n < 10 ? '0' + n : n);
    const yyyy = safeDate.getFullYear();
    const mm = pad(safeDate.getMonth() + 1);
    const dd = pad(safeDate.getDate());
    const hh = pad(safeDate.getHours());
    const min = pad(safeDate.getMinutes());
    return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
  };

  const getValidBoardId = (bId?: string) => {
    if (!bId || bId === 'master') {
      return allBoards[0]?.id || 'board-work';
    }
    return bId;
  };

  useEffect(() => {
    isSubmittingRef.current = false;
    setIsSubmitting(false);
    if (task) {
      const parsedTaskStart = safeParseDate(task.startDate) || new Date();
      const parsedTaskEnd = safeParseDate(task.endDate) || new Date(parsedTaskStart.getTime() + 2 * 60 * 60 * 1000);
      setBoardId(getValidBoardId(task.boardId || currentBoardId));
      setTitle(task.title);
      setDescription(task.description || '');
      setAssignee(task.assignee || '');
      setDependsOnPerson(task.dependsOnPerson || '');
      setStatus(task.status);
      setPriority(task.priority);
      setType(task.type);
      setIsAllDay(Boolean(task.isAllDay));
      if (task.isAllDay) {
        const sKey = toDateKeyInTimeZone(parsedTaskStart, task.timezone);
        const eKeyRaw = toDateKeyInTimeZone(parsedTaskEnd, task.timezone);
        const eKey = eKeyRaw >= sKey ? eKeyRaw : sKey;
        setStartDate(`${sKey}T09:00`);
        setEndDate(`${eKey}T21:00`);
      } else {
        setStartDate(toDateTimeLocal(parsedTaskStart));
        setEndDate(toDateTimeLocal(parsedTaskEnd));
      }
      setSelectedTags(task.tags || []);
      setRecurrenceEnabled(task.recurrence?.enabled || false);
      const existingInterval = task.recurrence?.interval || 15;
      const existingUnit = task.recurrence?.unit || 'days';
      const existingWeekDays = task.recurrence?.weekDays || [];
      setRecurrenceInterval(existingInterval);
      setRecurrenceUnit(existingUnit);
      setRecurrenceWeekDays(
        existingUnit === 'workdays'
          ? existingWeekDays.filter((d) => d !== 0 && d !== 6)
          : existingWeekDays
      );
      setSelectedShortcutId('custom');
      setRecurrenceEndCondition(
        task.recurrence?.endCondition || (task.recurrence?.repeatCount ? 'count' : 'until_date')
      );
      const parsedUntil = safeParseDate(task.recurrence?.repeatUntilDate);
      if (parsedUntil) {
        setRecurrenceUntilDate(toDateTimeLocal(parsedUntil));
      } else {
        const inThreeMonths = addCalendarMonthsLocal(parsedTaskStart, 3);
        setRecurrenceUntilDate(toDateTimeLocal(inThreeMonths));
      }
      setRecurrenceCount(task.recurrence?.repeatCount || 6);
      setGenerateInstances(task.recurrence?.generateInstances !== false);
      setSeriesEditScope(task.recurrenceSeriesId ? 'single' : 'series');
      setReminders(task.reminders || []);
      const nCfg = task.notificationConfig;
      setTaskNotifEnabled(nCfg ? nCfg.enabled !== false : true);
      setTaskNotifToneMode(nCfg?.toneMode === 'custom' ? 'custom' : 'inherit_type');
      setTaskNotifTone(nCfg?.tone || notificationSchedule?.defaultTone || DEFAULT_TONE_SPEC);
      setApplyNotifToPendingSeries(true);
      setAttachments(task.attachments || []);
      setComments(task.comments || []);
      const existingSpanDays =
        (new Date(task.endDate).getTime() - new Date(task.startDate).getTime()) / (1000 * 60 * 60 * 24);
      const existingDurationHours = existingSpanDays * 24;
      prevOverTwoDaysRef.current = existingSpanDays > 2;
      origTaskStartMsRef.current = new Date(task.startDate).getTime();
      origTaskUntilMsRef.current = task.recurrence?.repeatUntilDate
        ? new Date(task.recurrence.repeatUntilDate).getTime()
        : NaN;
      setRecurrenceTouchedManually(Boolean(task.recurrence?.enabled));
      setUntilDateTouchedManually(false);
      setEndConditionTouchedManually(false);
      if (
        task.recurrence?.enabled &&
        existingDurationHours >= 0.5 &&
        existingDurationHours <= 12
      ) {
        const roundedHours = Math.round(existingDurationHours * 2) / 2;
        setMicroSessionHours(Math.max(0.5, Math.min(12, roundedHours)));
      } else {
        setMicroSessionHours(loadSavedMicroHours());
      }
    } else {
      const now = new Date();
      const inTwoHours = new Date(now.getTime() + 1000 * 60 * 60 * 2);
      // Strictly associate with initialBoardId or currentBoardId
      const targetBoard = initialBoardId || (currentBoardId === 'master' ? (allBoards[0]?.id || 'board-work') : currentBoardId);
      setBoardId(targetBoard);
      setTitle('');
      setDescription('');
      setAssignee('');
      setDependsOnPerson('');
      setStatus(initialStatus);
      setPriority(allPriorities[1]?.id || 'media');
      setType(allTypes.find(t => t.id === 'tarea' || t.name.toLowerCase() === 'tarea')?.id || 'tarea');
      setIsAllDay(false);
      setStartDate(toDateTimeLocal(now));
      setEndDate(toDateTimeLocal(inTwoHours));
      setEndMode('date');
      setDurationValue(2);
      setDurationUnit('hours');
      setSelectedTags([]);
      setRecurrenceEnabled(false);
      setRecurrenceInterval(1);
      setRecurrenceUnit('days');
      setRecurrenceWeekDays([]);
      setSelectedShortcutId('custom');
      setRecurrenceEndCondition('until_date');
      setRecurrenceUntilDate(toDateTimeLocal(inTwoHours));
      setRecurrenceCount(6);
      setGenerateInstances(true);
      setSeriesEditScope('series');
      setReminders([]);
      setTaskNotifEnabled(true);
      setTaskNotifToneMode('inherit_type');
      setTaskNotifTone(notificationSchedule?.defaultTone || DEFAULT_TONE_SPEC);
      setApplyNotifToPendingSeries(true);
      setAttachments([]);
      setComments([]);
      setAcceptedLocally([]);
      prevOverTwoDaysRef.current = false;
      origTaskStartMsRef.current = NaN;
      origTaskUntilMsRef.current = NaN;
      setRecurrenceTouchedManually(false);
      setUntilDateTouchedManually(false);
      setEndConditionTouchedManually(false);
      setMicroSessionHours(loadSavedMicroHours());
    }

    setActiveTab('details');
    setQuickExtendCycles(3);
  }, [task, initialStatus, initialBoardId, currentBoardId, isOpen]);

  const selectedTypeDefForNotif = useMemo(
    () => findTaskTypeDefinition(type, allTypes),
    [type, allTypes]
  );
  const inheritedTypeCfg = selectedTypeDefForNotif?.notificationConfig;
  const inheritedIsTypeMuted = inheritedTypeCfg?.enabled === false;
  const globalDefaultTone = notificationSchedule?.defaultTone || DEFAULT_TONE_SPEC;
  const inheritedEffectiveTone: NotificationToneSpec =
    inheritedTypeCfg?.toneMode === 'custom' && inheritedTypeCfg.tone
      ? inheritedTypeCfg.tone
      : globalDefaultTone;
  const pendingSeriesSiblingsCount = useMemo(() => {
    if (!task?.recurrenceSeriesId) return 0;
    return allTasks.filter(
      (t) => t.recurrenceSeriesId === task.recurrenceSeriesId && t.id !== task.id && t.status !== 'done'
    ).length;
  }, [allTasks, task?.id, task?.recurrenceSeriesId]);

  const availableAssignees = useMemo(() => {
    const unique = new Set<string>();
    for (const t of allTasks) {
      const name = t.assignee?.trim();
      if (name) unique.add(name);
      const dep = t.dependsOnPerson?.trim();
      if (dep) unique.add(dep);
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
  }, [allTasks]);

  const personPickerOptions = useMemo(() => {
    const getPersonInitials = (fullName: string) => {
      const parts = fullName.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) return '?';
      if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    };
    return [
      {
        id: '__clear__',
        label: 'Sin asignar',
        description: 'Dejar este campo vacío',
        icon: User,
      },
      ...availableAssignees.map((person) => ({
        id: person,
        label: person,
        avatarText: getPersonInitials(person),
      })),
    ];
  }, [availableAssignees]);

  const spanHours = useMemo(() => {
    if (!startDate || !endDate) return 0;
    const s = new Date(startDate).getTime();
    const e = new Date(endDate).getTime();
    if (isNaN(s) || isNaN(e) || e <= s) return 0;
    return (e - s) / (1000 * 60 * 60);
  }, [startDate, endDate]);

  const origCycleSpanDays = useMemo(() => {
    if (!task?.startDate || !task?.endDate) return 0;
    const s = new Date(task.startDate).getTime();
    const e = new Date(task.endDate).getTime();
    if (isNaN(s) || isNaN(e) || e <= s) return 0;
    return (e - s) / (1000 * 60 * 60 * 24);
  }, [task?.startDate, task?.endDate]);

  const spanDays = spanHours / 24;
  const isMicrotaskMode =
    recurrenceEnabled &&
    spanDays > 2 &&
    (!task?.recurrenceSeriesId || (seriesEditScope === 'series' && origCycleSpanDays <= 2));

  const seriesDatesChanged = useMemo(() => {
    if (!task?.recurrenceSeriesId || !startDate || !endDate) return false;
    const origStartLocal = toDateTimeLocal(new Date(task.startDate));
    const origEndLocal = toDateTimeLocal(new Date(task.endDate));
    return startDate !== origStartLocal || endDate !== origEndLocal;
  }, [task?.recurrenceSeriesId, task?.startDate, task?.endDate, startDate, endDate]);

  const earliestPendingSeriesTask = useMemo(() => {
    if (!task?.recurrenceSeriesId) return null;
    return getSeriesEarliestPendingTask(allTasks, task);
  }, [allTasks, task]);

  const isSameDaySeriesTimeEdit = useMemo(() => {
    if (!task?.recurrenceSeriesId || seriesEditScope !== 'series' || !startDate) return false;
    const origStart = new Date(task.startDate);
    const curStart = new Date(startDate);
    if (isNaN(origStart.getTime()) || isNaN(curStart.getTime())) return false;
    const sameDay =
      origStart.getFullYear() === curStart.getFullYear() &&
      origStart.getMonth() === curStart.getMonth() &&
      origStart.getDate() === curStart.getDate();
    return Boolean(
      sameDay &&
        earliestPendingSeriesTask &&
        earliestPendingSeriesTask.id !== task.id &&
        (!isMicrotaskMode || origCycleSpanDays <= 2)
    );
  }, [task, seriesEditScope, startDate, earliestPendingSeriesTask, isMicrotaskMode, origCycleSpanDays]);

  useEffect(() => {
    if (!isOpen || !task?.recurrenceSeriesId || seriesEditScope !== 'series') return;
    if (!recurrenceEnabled || recurrenceEndCondition !== 'until_date' || untilDateTouchedManually || isMicrotaskMode) return;
    const newStartMs = new Date(startDate).getTime();
    if (isNaN(newStartMs)) return;

    const origStartMs = origTaskStartMsRef.current;
    const origUntilMs = origTaskUntilMsRef.current;
    if (!isNaN(origStartMs) && !isNaN(origUntilMs)) {
      const deltaMs = newStartMs - origStartMs;
      const shiftedUntilMs = Math.max(newStartMs, origUntilMs + deltaMs);
      const nextUntilLocal = toDateTimeLocal(new Date(shiftedUntilMs));
      if (nextUntilLocal !== recurrenceUntilDate) {
        setRecurrenceUntilDate(nextUntilLocal);
      }
      return;
    }

    const currentUntilMs = new Date(recurrenceUntilDate).getTime();
    if (isNaN(currentUntilMs) || currentUntilMs < newStartMs) {
      const shiftedUntil = addCalendarMonthsLocal(new Date(newStartMs), 3);
      setRecurrenceUntilDate(toDateTimeLocal(shiftedUntil));
    }
  }, [
    isOpen,
    task?.recurrenceSeriesId,
    seriesEditScope,
    startDate,
    recurrenceEnabled,
    recurrenceEndCondition,
    recurrenceUntilDate,
    untilDateTouchedManually,
    isMicrotaskMode,
  ]);

  // Regla automática: si la planificación supera los 2 días (> 48h), deja de ser tarea continua
  // y activa automáticamente la periodicidad con microtareas de dedicación efectiva.
  useEffect(() => {
    if (!isOpen) return;
    if (task?.recurrenceSeriesId && (seriesEditScope !== 'series' || origCycleSpanDays > 2)) return;
    const isOverTwoDays = spanDays > 2;
    const wasOverTwoDays = prevOverTwoDaysRef.current;

    if (isOverTwoDays && !wasOverTwoDays) {
      if (!task?.recurrenceSeriesId && !recurrenceTouchedManually) {
        setRecurrenceEnabled(true);
        setRecurrenceInterval(1);
        setRecurrenceUnit('days');
        setRecurrenceWeekDays([]);
        setSelectedShortcutId('custom');
        setRecurrenceEndCondition('until_date');
        if (endDate) setRecurrenceUntilDate(endDate);
        setGenerateInstances(true);
        setUntilDateTouchedManually(false);
      } else if (task?.recurrenceSeriesId && recurrenceEnabled) {
        if (!endConditionTouchedManually) {
          setRecurrenceEndCondition('until_date');
        }
        if (!untilDateTouchedManually && endDate) {
          setRecurrenceUntilDate(endDate);
        }
      }
    } else if (!isOverTwoDays && wasOverTwoDays && !task?.recurrenceSeriesId && !recurrenceTouchedManually) {
      setRecurrenceEnabled(false);
    } else if (
      isOverTwoDays &&
      recurrenceEnabled &&
      recurrenceEndCondition === 'until_date' &&
      !untilDateTouchedManually &&
      endDate
    ) {
      setRecurrenceUntilDate(endDate);
    }

    prevOverTwoDaysRef.current = isOverTwoDays;
  }, [
    isOpen,
    task?.recurrenceSeriesId,
    seriesEditScope,
    origCycleSpanDays,
    spanDays,
    endDate,
    recurrenceEnabled,
    recurrenceEndCondition,
    recurrenceTouchedManually,
    untilDateTouchedManually,
    endConditionTouchedManually,
  ]);

  const previewTime = calculateTimeLevel(
    startDate || new Date().toISOString(),
    endDate || new Date(Date.now() + 3600000).toISOString(),
    Date.now(),
    status === 'done'
  );

  const combinedAccepted = useMemo(() => {
    return [...acceptedCollisions, ...acceptedLocally];
  }, [acceptedCollisions, acceptedLocally]);

  const collisionEndDate = useMemo(() => {
    if (!isMicrotaskMode || !startDate || !endDate) return endDate;
    const sMs = new Date(startDate).getTime();
    const eMs = new Date(endDate).getTime();
    if (isNaN(sMs) || isNaN(eMs)) return endDate;
    const sessionMs = Math.max(30 * 60 * 1000, microSessionHours * 60 * 60 * 1000);
    return toDateTimeLocal(new Date(Math.min(eMs, sMs + sessionMs)));
  }, [isMicrotaskMode, startDate, endDate, microSessionHours]);

  const collisionCheck = useMemo(() => {
    if (!allTasks || allTasks.length === 0 || !startDate || !collisionEndDate) {
      return { collides: false, totalTasksInWindow: 0, collidingTasks: [] };
    }
    return checkTaskCollisionWithExisting(
      task?.id,
      type,
      startDate,
      collisionEndDate,
      allTasks,
      allBoards,
      combinedAccepted
    );
  }, [task?.id, type, startDate, collisionEndDate, allTasks, allBoards, combinedAccepted]);

  const previewOccurrences = useMemo(() => {
    if (!recurrenceEnabled || !startDate || !endDate) return [];
    try {
      const sMs = new Date(startDate).getTime();
      const eMs = new Date(endDate).getTime();
      if (isNaN(sMs) || isNaN(eMs) || eMs <= sMs) return [];

      const sessionMs = Math.max(30 * 60 * 1000, microSessionHours * 60 * 60 * 1000);
      const effectiveDurationMs = isMicrotaskMode
        ? Math.min(eMs - sMs, sessionMs)
        : eMs - sMs;

      let previewStartMs = sMs;
      if (isSameDaySeriesTimeEdit && earliestPendingSeriesTask && task) {
        const sDate = new Date(sMs);
        if (recurrenceUnit === 'hours') {
          const deltaMs = sMs - new Date(task.startDate).getTime();
          previewStartMs = new Date(earliestPendingSeriesTask.startDate).getTime() + deltaMs;
        } else {
          const anchor = new Date(earliestPendingSeriesTask.startDate);
          anchor.setHours(
            sDate.getHours(),
            sDate.getMinutes(),
            sDate.getSeconds(),
            sDate.getMilliseconds()
          );
          previewStartMs = anchor.getTime();
        }
      }

      const occEndIso = new Date(previewStartMs + Math.max(30 * 60 * 1000, effectiveDurationMs)).toISOString();

      const untilIso = recurrenceEndCondition === 'until_date' && recurrenceUntilDate
        ? new Date(recurrenceUntilDate).toISOString()
        : isMicrotaskMode && recurrenceEndCondition === 'until_date'
        ? new Date(eMs).toISOString()
        : undefined;

      return calculateAllOccurrences(
        new Date(previewStartMs).toISOString(),
        occEndIso,
        {
          enabled: true,
          interval: Math.max(1, recurrenceInterval),
          unit: recurrenceUnit,
          weekDays: recurrenceWeekDays.length > 0 ? recurrenceWeekDays : undefined,
          endCondition: recurrenceEndCondition,
          repeatUntilDate: untilIso,
          repeatCount: recurrenceEndCondition === 'count' ? Math.max(1, recurrenceCount) : undefined,
        },
        90
      );
    } catch {
      return [];
    }
  }, [
    recurrenceEnabled,
    startDate,
    endDate,
    isMicrotaskMode,
    microSessionHours,
    isSameDaySeriesTimeEdit,
    earliestPendingSeriesTask,
    task,
    recurrenceInterval,
    recurrenceUnit,
    recurrenceWeekDays,
    recurrenceEndCondition,
    recurrenceUntilDate,
    recurrenceCount,
  ]);

  const selectedBoardObj = allBoards.find((b) => b.id === boardId) || allBoards[0];
  const selectedPriorityObj = allPriorities.find((p) => p.id === priority) || allPriorities[0];
  const selectedTypeObj = allTypes.find((t) => t.id === type) || allTypes[0];

  if (!isOpen) return null;

  const toggleLocalAccept = (clusterKey: string) => {
    setAcceptedLocally((prev) =>
      prev.includes(clusterKey) ? prev.filter((k) => k !== clusterKey) : [...prev, clusterKey]
    );
    if (onAcceptCollision && !clusterKey.includes('__draft__')) {
      onAcceptCollision(clusterKey);
    }
  };

  const handleAvoidCollision = (collidingEndIso: string, suggestedMoveAfterMs?: number) => {
    const endMs = new Date(collidingEndIso).getTime();
    const curStartMs = new Date(startDate).getTime();
    const curEndMs = new Date(endDate).getTime();
    const durationMs = Math.max(1000 * 60 * 30, curEndMs - curStartMs);

    const newStart = new Date(
      suggestedMoveAfterMs && !isNaN(suggestedMoveAfterMs)
        ? suggestedMoveAfterMs
        : endMs + 1000 * 60 * 15
    );
    const newEnd = new Date(newStart.getTime() + durationMs);

    setStartDate(toDateTimeLocal(newStart));
    setEndDate(toDateTimeLocal(newEnd));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current) return;
    if (!title.trim()) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);

    try {
      const startKey = startDate.slice(0, 10);
      const endKey = endDate.slice(0, 10);
      const parsedStart = isAllDay
        ? parseLocalDateKey(startKey, 9, 0, 0, 0) || safeParseDate(startDate) || new Date()
        : safeParseDate(startDate) || new Date();
      const startMs = parsedStart.getTime();
      let finalEndMs = isAllDay
        ? (
            parseLocalDateKey(endKey >= startKey ? endKey : startKey, 21, 0, 0, 0) ||
            new Date(parsedStart.getFullYear(), parsedStart.getMonth(), parsedStart.getDate(), 21, 0, 0, 0)
          ).getTime()
        : safeParseDate(endDate)?.getTime() ?? NaN;

      // Si la fecha fin queda antes o igual a la fecha de inicio, desplazar automáticamente 12 horas después
      if (isNaN(finalEndMs) || finalEndMs <= startMs) {
        finalEndMs = isAllDay
          ? new Date(parsedStart.getFullYear(), parsedStart.getMonth(), parsedStart.getDate(), 21, 0, 0, 0).getTime()
          : startMs + 12 * 60 * 60 * 1000;
      }

      const sessionDurationMs = Math.max(30 * 60 * 1000, microSessionHours * 60 * 60 * 1000);
      const effectiveEndMs =
        !isAllDay && isMicrotaskMode && finalEndMs > startMs
          ? Math.min(finalEndMs, startMs + sessionDurationMs)
          : finalEndMs;

    const isSingleCycleEdit = Boolean(task?.recurrenceSeriesId && seriesEditScope === 'single');
    const effectiveRecurrence = isSingleCycleEdit
      ? task?.recurrence
      : recurrenceEnabled
      ? {
          enabled: true,
          interval: Math.max(1, recurrenceInterval),
          unit: recurrenceUnit,
          weekDays: recurrenceWeekDays.length > 0 ? recurrenceWeekDays : undefined,
          endCondition: recurrenceEndCondition,
          repeatUntilDate:
            recurrenceEndCondition === 'until_date'
              ? recurrenceUntilDate
                ? new Date(recurrenceUntilDate).toISOString()
                : new Date(finalEndMs).toISOString()
              : undefined,
          repeatCount: recurrenceEndCondition === 'count' ? Math.max(1, recurrenceCount) : undefined,
          generateInstances,
          byMonthDay: task?.recurrence?.byMonthDay,
          byMonth: task?.recurrence?.byMonth,
          bySetPos: task?.recurrence?.bySetPos,
          wkst: task?.recurrence?.wkst,
          excludedDates: task?.recurrence?.excludedDates,
        }
      : undefined;

    const nextNotificationConfig: TaskNotificationConfig | undefined =
      !taskNotifEnabled || taskNotifToneMode === 'custom'
        ? {
            enabled: taskNotifEnabled,
            toneMode: taskNotifToneMode,
            ...(taskNotifToneMode === 'custom' ? { tone: taskNotifTone } : {}),
          }
        : undefined;

    const shouldClearSeries = !isSingleCycleEdit && !effectiveRecurrence;
    const updatedTask: TaskItem = {
      id: task ? task.id : `task-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      boardId,
      title: title.trim(),
      description: description.trim(),
      assignee: assignee.trim() || undefined,
      dependsOnPerson: dependsOnPerson.trim() || undefined,
      status,
      waitingSince: task?.waitingSince ?? null,
      waitingDays: task?.waitingDays,
      frictionPoints: task?.frictionPoints || 0,
      priority,
      type,
      startDate: parsedStart.toISOString(),
      endDate: new Date(effectiveEndMs).toISOString(),
      isAllDay: isAllDay || undefined,
      timezone: isAllDay ? getLocalIanaTimeZone() : task?.timezone || getLocalIanaTimeZone(),
      completedAt: status === 'done' ? task?.completedAt || new Date().toISOString() : null,
      tags: selectedTags,
      recurrence: effectiveRecurrence,
      recurrenceSeriesId: shouldClearSeries ? undefined : task?.recurrenceSeriesId,
      recurrenceIndex: shouldClearSeries ? undefined : task?.recurrenceIndex,
      recurrenceTotal: shouldClearSeries ? undefined : task?.recurrenceTotal,
      reminders,
      notificationConfig: nextNotificationConfig,
      attachments,
      comments,
      externalSource: task?.externalSource,
      externalEventId: task?.externalEventId,
      externalCalendarId: task?.externalCalendarId,
      externalCalendarName: task?.externalCalendarName,
      meetingUrl: task?.meetingUrl,
      lastSyncedAt: task?.lastSyncedAt,
      sharedSourceId: task?.sharedSourceId,
      sharedOriginTaskId: task?.sharedOriginTaskId,
      sharedOriginBoardId: task?.sharedOriginBoardId,
      sharedOriginBoardName: task?.sharedOriginBoardName,
      sharedPermission: task?.sharedPermission,
      sharedLocalCompleted: task?.sharedSourceId
        ? status === 'done'
          ? true
          : false
        : task?.sharedLocalCompleted,
      createdAt: task ? task.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    onSave(updatedTask, {
      editScope: isMicrotaskMode ? 'series' : seriesEditScope,
      applyNotificationToPendingSeries: task?.recurrenceSeriesId ? applyNotifToPendingSeries : true,
    });

    if (onAcceptCollision && acceptedLocally.length > 0) {
      const processedKeys = new Set<string>();
      acceptedLocally.forEach((key) => {
        if (!key.includes('__draft__')) return;
        const actualKey = key
          .split('___')
          .map((part) => (part === '__draft__' ? updatedTask.id : part))
          .sort()
          .join('___');
        if (!processedKeys.has(actualKey)) {
          processedKeys.add(actualKey);
          onAcceptCollision(actualKey);
        }
      });
    }

    onClose();
    } catch (err) {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      throw err;
    }
  };

  const handleDeleteTask = () => {
    if (!task) return;
    setConfirmDialog({
      isOpen: true,
      title: '¿Eliminar tarea?',
      message: `¿Estás seguro de que deseas eliminar permanentemente "${task.title}"?`,
      isDestructive: true,
      action: () => {
        onDelete(task.id);
        onClose();
      },
    });
  };

  const handleConvertToSingleTask = () => {
    if (!task || !onConvertSeriesToSingle) return;
    setConfirmDialog({
      isOpen: true,
      title: '¿Regresar serie a una sola tarea?',
      message: `Se consolidarán todos los ciclos de "${task.title}" en una única tarea desde el inicio del primer ciclo hasta el fin del último.`,
      isDestructive: false,
      action: () => {
        onConvertSeriesToSingle(task);
        onClose();
      },
    });
  };

  const MAX_ATTACHMENT_SIZE_BYTES = 750 * 1024;
  const MAX_ATTACHMENTS_PER_TASK = 10;
  const ALLOWED_ATTACHMENT_EXTS = new Set([
    'png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'txt', 'csv',
    'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'ics',
  ]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setAttachmentError(null);
    const errors: string[] = [];
    let remainingSlots = Math.max(0, MAX_ATTACHMENTS_PER_TASK - attachments.length);

    Array.from(files).forEach((file) => {
      if (remainingSlots <= 0) {
        errors.push(`Máximo ${MAX_ATTACHMENTS_PER_TASK} adjuntos por tarea.`);
        return;
      }

      const ext = (file.name.split('.').pop() || '').toLowerCase();
      const mime = (file.type || '').toLowerCase();
      const isDangerousMime =
        mime.includes('svg') || mime.includes('html') || mime.includes('javascript');

      if (!ALLOWED_ATTACHMENT_EXTS.has(ext) || isDangerousMime) {
        errors.push(`Tipo no permitido: ${file.name}`);
        return;
      }

      if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
        errors.push(`${file.name} supera el límite de 750 KB.`);
        return;
      }

      remainingSlots -= 1;
      const reader = new FileReader();
      reader.onload = (uploadEvent) => {
        const resultUrl = (uploadEvent.target?.result as string) || '';
        if (!resultUrl.startsWith('data:') || resultUrl.startsWith('data:text/html') || resultUrl.startsWith('data:image/svg+xml')) {
          setAttachmentError(`Formato de contenido inválido en ${file.name}.`);
          return;
        }
        const newAttachment: TaskAttachment = {
          id: `att-${Date.now()}-${Math.random()}`,
          name: file.name.slice(0, 180),
          size: file.size,
          type: file.type || 'application/octet-stream',
          url: resultUrl,
          uploadedAt: new Date().toISOString(),
        };
        setAttachments((prev) => [...prev, newAttachment]);
      };
      reader.readAsDataURL(file);
    });

    if (errors.length > 0) {
      setAttachmentError(errors.join(' '));
    }
    e.target.value = '';
  };

  const handleAddComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCommentText.trim()) return;

    const newComment: TaskComment = {
      id: `comm-${Date.now()}-${Math.random()}`,
      authorName: currentUser?.displayName || 'Tú',
      authorEmail: currentUser?.email || 'yo@taskings.app',
      authorAvatar: currentUser?.photoURL,
      content: newCommentText.trim(),
      createdAt: new Date().toISOString(),
      reactions: {},
    };

    setComments((prev) => [...prev, newComment]);
    setNewCommentText('');
  };

  const handleToggleReaction = (commentId: string, emoji: string) => {
    setComments((prev) =>
      prev.map((c) => {
        if (c.id !== commentId) return c;
        const currentReactions = { ...(c.reactions || {}) };
        currentReactions[emoji] = (currentReactions[emoji] || 0) + 1;
        return { ...c, reactions: currentReactions };
      })
    );
  };

  const handleCreateTag = () => {
    if (!newTagName.trim()) return;
    onAddTag(newTagName.trim(), newTagColor);
    setSelectedTags((prev) => [...prev, newTagName.trim()]);
    setNewTagName('');
    setIsAddingTag(false);
  };

  const toggleTagSelection = (tagName: string) => {
    setSelectedTags((prev) =>
      prev.includes(tagName) ? prev.filter((t) => t !== tagName) : [...prev, tagName]
    );
  };

  const renderRecurrenceAndRemindersSection = () => (
    <div className="space-y-4 animate-in fade-in duration-200">
      <div className={`bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3 ${isSharedReadOnly ? 'opacity-75 pointer-events-none select-none' : ''}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Repeat className="w-5 h-5 text-indigo-600 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h4 className="text-sm font-bold text-slate-900">Periodicidad de la Tarea</h4>
                {isMicrotaskMode && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200">
                    Auto &gt; 2 días · Microtareas
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                {isMicrotaskMode
                  ? `Ventana de ${Math.round(spanDays * 10) / 10} días dividida en sesiones de ${microSessionHours}h de dedicación efectiva.`
                  : 'Ajuste en horas, días, semanas, meses o años. Al completarla avanza de ciclo.'}
              </p>
            </div>
          </div>
          {!(task?.recurrenceSeriesId && seriesEditScope === 'single') && (
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={recurrenceEnabled}
                onChange={(e) => {
                  setRecurrenceEnabled(e.target.checked);
                  setRecurrenceTouchedManually(true);
                }}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-slate-300 peer-focus:outline-hidden rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
            </label>
          )}
        </div>

        {task?.recurrenceSeriesId && seriesEditScope === 'single' ? (
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="p-3 bg-blue-50/80 border border-blue-200 rounded-xl flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs text-blue-950">
                <p className="font-bold">
                  Modo ciclo individual ({task.recurrenceIndex || 1}/{task.recurrenceTotal || '?'})
                </p>
                <p className="text-[11px] text-blue-800/90 mt-0.5">
                  Cambiar su fecha, hora o duración solo modificará este ciclo, sin afectar a los demás.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSeriesEditScope('series')}
                className="px-2.5 py-1 bg-white hover:bg-blue-100 text-blue-700 border border-blue-300 rounded-lg text-[11px] font-bold cursor-pointer transition-colors shrink-0"
              >
                Editar regla de toda la serie
              </button>
            </div>

            {(() => {
              const futurePending = getFuturePendingSeriesTasks(allTasks, task);
              const totalCycles = task.recurrenceTotal || previewOccurrences.length || 1;
              if (!onExtendSeries && !(onStopSeriesAfter && futurePending.length > 0)) return null;
              return (
                <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 space-y-2">
                  {onExtendSeries && (
                    <div className="flex items-center justify-between gap-2 flex-wrap bg-white p-2 rounded-lg border border-amber-200/80">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
                        <PlusCircle className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span>¿Aún no termina? Agregar ciclos al final:</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={1}
                          max={60}
                          value={quickExtendCycles}
                          onChange={(e) => setQuickExtendCycles(Math.max(1, parseInt(e.target.value, 10) || 1))}
                          className="w-14 px-2 py-1 text-xs font-bold bg-slate-50 border border-slate-300 rounded-lg text-center text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onExtendSeries(task, Math.max(1, quickExtendCycles));
                            onClose();
                          }}
                          className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[11px] font-bold cursor-pointer transition-colors shadow-2xs"
                        >
                          + Extender ({totalCycles} → {totalCycles + Math.max(1, quickExtendCycles)})
                        </button>
                      </div>
                    </div>
                  )}

                  {onStopSeriesAfter && futurePending.length > 0 && (
                    <div className="flex items-center justify-between gap-2 flex-wrap bg-white p-2 rounded-lg border border-amber-200/80">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
                        <StopCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                        <span>¿Ya se resolvió? Quedan {futurePending.length} ciclos futuros.</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onStopSeriesAfter(task);
                          onClose();
                        }}
                        className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-lg text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        Detener seguimiento aquí
                      </button>
                    </div>
                  )}

                  {onConvertSeriesToSingle && (
                    <div className="flex items-center justify-between gap-2 flex-wrap bg-white p-2 rounded-lg border border-amber-200/80">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
                        <Layers className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                        <span>¿La prefieres sin dividir en ciclos?</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleConvertToSingleTask}
                        className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-300 rounded-lg text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        Regresar a 1 sola tarea
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        ) : task?.recurrenceSeriesId && seriesEditScope === 'series' && !recurrenceEnabled ? (
          <div className="pt-3 border-t border-slate-200">
            <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs text-indigo-950">
                <p className="font-bold">Periodicidad desactivada para toda la serie</p>
                <p className="text-[11px] text-indigo-800 mt-0.5">
                  Al guardar, todos los ciclos se unificarán en una sola tarea.
                </p>
              </div>
              {onConvertSeriesToSingle && (
                <button
                  type="button"
                  onClick={handleConvertToSingleTask}
                  className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold cursor-pointer transition-colors shrink-0"
                >
                  Unificar ahora
                </button>
              )}
            </div>
          </div>
        ) : recurrenceEnabled && (
          <div className="pt-3 border-t border-slate-200 grid grid-cols-2 gap-3">
            {/* Horas de dedicación efectiva por microtarea cuando supera 2 días */}
            {isMicrotaskMode && (
              <div className="col-span-2 p-3 bg-indigo-50/90 border border-indigo-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="p-1.5 rounded-lg bg-indigo-600 text-white shrink-0">
                    <Layers className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-indigo-950">
                      Dedicación efectiva por microtarea
                    </div>
                    <p className="text-[11px] text-indigo-800/80">
                      Horas reales que dedicarás en cada sesión programada
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                  {[1, 2, 3, 4].map((hrs) => (
                    <button
                      key={hrs}
                      type="button"
                      onClick={() => {
                        setMicroSessionHours(hrs);
                        saveMicroHours(hrs);
                      }}
                      className={`px-2.5 py-1 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                        microSessionHours === hrs
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                          : 'bg-white text-slate-700 border-indigo-200 hover:bg-indigo-100/70'
                      }`}
                    >
                      {hrs}h
                    </button>
                  ))}
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0.5}
                      max={12}
                      step={0.5}
                      value={microSessionHours}
                      onChange={(e) => {
                        const val = Math.max(0.5, Math.min(12, parseFloat(e.target.value) || 1));
                        setMicroSessionHours(val);
                        saveMicroHours(val);
                      }}
                      className="w-14 px-2 py-1 text-xs font-bold bg-white border border-indigo-300 rounded-lg text-center text-slate-900"
                    />
                    <span className="text-[11px] font-bold text-indigo-900">h</span>
                  </div>
                </div>
              </div>
            )}

            {/* Atajos primero; solo si es Personalizado mostrar Repetir cada y Unidad */}
            <div className="col-span-2 space-y-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Atajos:
                </label>
                <button
                  type="button"
                  onClick={() => setIsRecurrenceShortcutPickerOpen(true)}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 cursor-pointer hover:bg-indigo-50/70 hover:border-indigo-300 font-semibold transition-colors"
                >
                  <span className="truncate">
                    {{
                      custom: 'Personalizado',
                      daily: 'Diario (cada 1 día)',
                      workdays_3: 'Cada 3 días hábiles',
                      weekdays: 'Lunes a Viernes (cada 1 día)',
                      mon_wed_fri: 'Lun, Mié y Vie',
                      tue_thu_fri: 'Mar, Jue y Vie',
                      mondays: 'Cada Lunes',
                      weekly: 'Semanal (cada 1 semana)',
                      every_15d: 'Cada 15 días',
                      biweekly: 'Quincenal (cada 2 semanas)',
                      monthly: 'Mensual (cada 1 mes)',
                      yearly: 'Anual (cada 1 año)',
                    }[selectedShortcutId] || 'Personalizado'}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-1" />
                </button>
              </div>

              {selectedShortcutId === 'custom' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Repetir cada:
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={recurrenceInterval}
                        onChange={(e) => setRecurrenceInterval(parseInt(e.target.value) || 1)}
                        className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 font-semibold"
                      />
                    </div>

                    <div className="sm:col-span-8">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Unidad:
                      </label>
                      <button
                        type="button"
                        onClick={() => setIsRecurrenceUnitPickerOpen(true)}
                        className="w-full flex items-center justify-between px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 cursor-pointer hover:bg-slate-50 font-medium"
                      >
                        <span className="truncate">
                          {recurrenceUnit === 'hours'
                            ? 'Horas'
                            : recurrenceUnit === 'days'
                            ? 'Días'
                            : recurrenceUnit === 'workdays'
                            ? 'Días Hábiles'
                            : recurrenceUnit === 'weeks'
                            ? 'Semanas'
                            : recurrenceUnit === 'months'
                            ? 'Meses'
                            : 'Años'}
                        </span>
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-1" />
                      </button>
                    </div>
                  </div>

                  {/* Selector de días específicos (ocultando Sáb y Dom cuando Unidad = Días Hábiles) */}
                  <div className="p-3 bg-white rounded-xl border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-semibold text-slate-800">
                        Solo en días específicos <span className="text-slate-400 font-normal">(opcional)</span>:
                      </label>
                      {recurrenceWeekDays.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setRecurrenceWeekDays([])}
                          className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer shrink-0"
                        >
                          Limpiar (todos)
                        </button>
                      ) : (
                        <span className="text-[10px] text-slate-400 font-medium shrink-0">
                          {recurrenceUnit === 'workdays' ? 'Lun a Vie (hábiles)' : 'Todos los días'}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {[
                        { id: 1, label: 'Lun' },
                        { id: 2, label: 'Mar' },
                        { id: 3, label: 'Mié' },
                        { id: 4, label: 'Jue' },
                        { id: 5, label: 'Vie' },
                        { id: 6, label: 'Sáb' },
                        { id: 0, label: 'Dom' },
                      ]
                        .filter((d) => recurrenceUnit !== 'workdays' || (d.id !== 0 && d.id !== 6))
                        .map((d) => {
                          const isSelected = recurrenceWeekDays.includes(d.id);
                          const monOrder = (day: number) => (day + 6) % 7;
                          return (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => {
                                setRecurrenceWeekDays((prev) =>
                                  prev.includes(d.id)
                                    ? prev.filter((w) => w !== d.id)
                                    : [...prev, d.id].sort((a, b) => monOrder(a) - monOrder(b))
                                );
                              }}
                              className={`px-2.5 py-1 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                                isSelected
                                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-indigo-50'
                              }`}
                            >
                              {d.label}
                            </button>
                          );
                        })}
                    </div>
                    {recurrenceWeekDays.length > 0 && (
                      <p className="text-[10px] text-indigo-700 font-medium">
                        {recurrenceUnit === 'days' || recurrenceUnit === 'workdays'
                          ? 'El intervalo cuenta únicamente los días marcados.'
                          : 'Solo programará en los días marcados.'}
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Límite de la Periodicidad */}
            <div className="col-span-2 pt-2 border-t border-slate-200 space-y-2">
              <label className="block text-xs font-bold text-slate-800">
                Límite de la Periodicidad (¿Hasta cuándo se repite?)
              </label>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-200/60 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setRecurrenceEndCondition('until_date');
                    setEndConditionTouchedManually(true);
                  }}
                  className={`py-1.5 px-2 text-xs font-bold rounded-lg transition-all cursor-pointer text-center ${
                    recurrenceEndCondition === 'until_date'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Hasta fecha límite
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecurrenceEndCondition('count');
                    setEndConditionTouchedManually(true);
                  }}
                  className={`py-1.5 px-2 text-xs font-bold rounded-lg transition-all cursor-pointer text-center ${
                    recurrenceEndCondition === 'count'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Por repeticiones
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecurrenceEndCondition('never');
                    setEndConditionTouchedManually(true);
                  }}
                  className={`py-1.5 px-2 text-xs font-bold rounded-lg transition-all cursor-pointer text-center ${
                    recurrenceEndCondition === 'never'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sin fin (continuo)
                </button>
              </div>

              {recurrenceEndCondition === 'until_date' && (
                <div className="p-3 bg-white rounded-xl border border-slate-200 space-y-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] text-slate-500 font-bold mr-0.5">Fijar hasta:</span>
                    {[
                      { label: '+1 Mes', months: 1 },
                      { label: '+3 Meses', months: 3 },
                      { label: '+6 Meses', months: 6 },
                      { label: '+1 Año', years: 1 },
                    ].map((btn) => (
                      <button
                        key={btn.label}
                        type="button"
                        onClick={() => {
                          const base = safeParseDate(startDate) || new Date();
                          const target = btn.months
                            ? addCalendarMonthsLocal(base, btn.months)
                            : addCalendarYearsLocal(base, btn.years || 1);
                          setRecurrenceUntilDate(toDateTimeLocal(target));
                          setUntilDateTouchedManually(true);
                        }}
                        className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 rounded-md border border-slate-200 cursor-pointer"
                      >
                        {btn.label}
                      </button>
                    ))}
                    {endDate && (
                      <button
                        type="button"
                        onClick={() => {
                          setRecurrenceUntilDate(endDate);
                          setUntilDateTouchedManually(!isMicrotaskMode);
                        }}
                        className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 rounded-md border border-slate-200 cursor-pointer"
                      >
                        Misma fecha fin de tarea
                      </button>
                    )}
                  </div>
                  <CustomDateTimePicker
                    label="Fecha límite hasta donde se crearán tareas"
                    value={recurrenceUntilDate}
                    onChange={(val) => {
                      setRecurrenceUntilDate(val);
                      setUntilDateTouchedManually(true);
                    }}
                    required
                  />
                </div>
              )}

              {recurrenceEndCondition === 'count' && (
                <div className="p-3 bg-white rounded-xl border border-slate-200 space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Número total de tareas a programar:
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={recurrenceCount}
                      onChange={(e) => {
                        setRecurrenceCount(Math.max(1, parseInt(e.target.value) || 1));
                        setRecurrenceEndCondition('count');
                      }}
                      className="w-24 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 font-bold"
                    />
                    <div className="flex flex-wrap items-center gap-1">
                      {[3, 6, 12, 24].map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => {
                            setRecurrenceCount(cnt);
                            setRecurrenceEndCondition('count');
                          }}
                          className={`px-2 py-1 text-[10px] font-bold rounded-md border cursor-pointer ${
                            recurrenceCount === cnt && recurrenceEndCondition === 'count'
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-indigo-50'
                          }`}
                        >
                          {cnt} veces
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {recurrenceEndCondition === 'never' && (
                <div className="p-3 bg-indigo-50/70 rounded-xl border border-indigo-100 text-xs text-indigo-900">
                  <p className="font-semibold">Modo continuo</p>
                  <p className="text-[11px] text-indigo-700 mt-0.5">
                    Al completar cada ciclo, el sistema abrirá automáticamente el siguiente periodo manteniendo la cadena sin fin.
                  </p>
                </div>
              )}
            </div>

            {/* Generar tareas en el tablero */}
            <div className="col-span-2 pt-2 border-t border-slate-200">
              <label className="flex items-start gap-2.5 p-3 bg-white rounded-xl border border-indigo-100 cursor-pointer hover:bg-slate-50 transition-colors">
                <input
                  type="checkbox"
                  checked={generateInstances}
                  onChange={(e) => setGenerateInstances(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                />
                <div className="flex-1">
                  <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <span>Crear todas las tareas programadas hasta la fecha fin</span>
                    <span className="px-1.5 py-0.2 bg-emerald-100 text-emerald-800 text-[9px] font-extrabold rounded">Recomendado</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                    Crea de inmediato una tarea individual para cada ciclo en el tablero Kanban, Calendario y Gantt para verlas y gestionarlas en el tiempo.
                  </p>
                </div>
              </label>
            </div>

            {/* Vista Previa de la Serie */}
            {previewOccurrences.length > 0 && (
              <div className="col-span-2 p-3 bg-indigo-50/90 rounded-xl border border-indigo-200 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-extrabold text-indigo-950 flex items-center gap-1.5">
                    <Repeat className="w-3.5 h-3.5 text-indigo-600" />
                    {isMicrotaskMode
                      ? `Vista previa: ${previewOccurrences.length} sesiones de ${microSessionHours}h c/u`
                      : `Vista previa: ${previewOccurrences.length} tareas programadas`}
                  </span>
                  {isMicrotaskMode && (
                    <span className="text-[10px] font-bold text-indigo-700 bg-white px-2 py-0.5 rounded-full border border-indigo-200">
                      Total: {Math.round(previewOccurrences.length * microSessionHours * 10) / 10}h efectivas
                    </span>
                  )}
                </div>

                <div className="max-h-36 overflow-y-auto space-y-1 pr-1 text-[11px]">
                  {previewOccurrences.slice(0, 15).map((occ) => {
                    const occStart = new Date(occ.startDate);
                    const occEnd = new Date(occ.endDate);
                    const dateText = occStart.toLocaleDateString('es-ES', {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    });
                    const startTimeText = `${occStart.getHours().toString().padStart(2, '0')}:${occStart.getMinutes().toString().padStart(2, '0')}`;
                    const endTimeText = `${occEnd.getHours().toString().padStart(2, '0')}:${occEnd.getMinutes().toString().padStart(2, '0')}`;
                    const displayTitle = title.trim() || 'Nueva tarea';
                    return (
                      <div
                        key={occ.index}
                        className="flex items-center justify-between gap-2 p-1.5 bg-white rounded-lg border border-indigo-100 text-slate-700"
                      >
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          <span className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 font-extrabold text-[10px] flex items-center justify-center shrink-0">
                            {occ.index}
                          </span>
                          <span className="font-semibold text-slate-800 truncate">
                            {displayTitle} {occ.index}/{previewOccurrences.length}
                          </span>
                        </div>
                        <span className="text-[10px] font-medium text-slate-500 shrink-0 tabular-nums">
                          {dateText} · {isMicrotaskMode || (task?.recurrenceSeriesId && seriesEditScope === 'series') ? `${startTimeText}–${endTimeText}` : startTimeText}
                        </span>
                      </div>
                    );
                  })}
                  {previewOccurrences.length > 15 && (
                    <p className="text-[10px] text-center text-indigo-600 font-bold pt-1">
                      + {previewOccurrences.length - 15} tareas programadas más...
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Scope Selector & Quick Series Actions if editing an existing task from a series */}
            {task && (task.recurrenceSeriesId || task.recurrence?.enabled) && (() => {
              const futurePending = task.recurrenceSeriesId
                ? getFuturePendingSeriesTasks(allTasks, task)
                : [];
              const currentCycle = task.recurrenceIndex || 1;
              const totalCycles = task.recurrenceTotal || previewOccurrences.length || 1;

              return (
                <div className="col-span-2 p-3 bg-amber-50 rounded-xl border border-amber-200 space-y-3">
                  <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                    <Repeat className="w-3.5 h-3.5 text-amber-600" />
                    {task.recurrenceSeriesId
                      ? `Esta tarea pertenece a una serie de repeticiones (Ciclo ${currentCycle} de ${totalCycles})`
                      : 'Acciones rápidas de periodicidad'}
                  </p>

                  {task.recurrenceSeriesId && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setSeriesEditScope('single')}
                        className={`p-2 rounded-lg border text-left cursor-pointer transition-all ${
                          seriesEditScope === 'single'
                            ? 'bg-amber-100 border-amber-400 font-bold text-amber-950 shadow-2xs'
                            : 'bg-white border-amber-200 text-amber-800 hover:bg-amber-100/50'
                        }`}
                      >
                        <div>Solo esta</div>
                        <div className="text-[10px] opacity-75 font-normal">Solo el ciclo {currentCycle}</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSeriesEditScope('following')}
                        className={`p-2 rounded-lg border text-left cursor-pointer transition-all ${
                          seriesEditScope === 'following'
                            ? 'bg-amber-100 border-amber-400 font-bold text-amber-950 shadow-2xs'
                            : 'bg-white border-amber-200 text-amber-800 hover:bg-amber-100/50'
                        }`}
                      >
                        <div>Esta y siguientes</div>
                        <div className="text-[10px] opacity-75 font-normal">Desde el ciclo {currentCycle}</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSeriesEditScope('series')}
                        className={`p-2 rounded-lg border text-left cursor-pointer transition-all ${
                          seriesEditScope === 'series'
                            ? 'bg-amber-100 border-amber-400 font-bold text-amber-950 shadow-2xs'
                            : 'bg-white border-amber-200 text-amber-800 hover:bg-amber-100/50'
                        }`}
                      >
                        <div>Toda la serie</div>
                        <div className="text-[10px] opacity-75 font-normal">Aplica a toda la cadena</div>
                      </button>
                    </div>
                  )}

                  {/* Acciones rápidas: Extender serie o Detener seguimiento */}
                  {(onExtendSeries || (onStopSeriesAfter && futurePending.length > 0)) && (
                    <div className="pt-2 border-t border-amber-200/80 space-y-2">
                      {onExtendSeries && (
                        <div className="flex items-center justify-between gap-2 flex-wrap bg-white p-2 rounded-lg border border-amber-200/80">
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
                            <PlusCircle className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span>¿Aún no termina? Agregar ciclos al final:</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={1}
                              max={60}
                              value={quickExtendCycles}
                              onChange={(e) => setQuickExtendCycles(Math.max(1, parseInt(e.target.value, 10) || 1))}
                              className="w-14 px-2 py-1 text-xs font-bold bg-slate-50 border border-slate-300 rounded-lg text-center text-slate-900"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                onExtendSeries(task, Math.max(1, quickExtendCycles));
                                onClose();
                              }}
                              className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[11px] font-bold cursor-pointer transition-colors shadow-2xs"
                            >
                              + Extender ({totalCycles} → {totalCycles + Math.max(1, quickExtendCycles)})
                            </button>
                          </div>
                        </div>
                      )}

                      {onStopSeriesAfter && futurePending.length > 0 && (
                        <div className="flex items-center justify-between gap-2 flex-wrap bg-white p-2 rounded-lg border border-amber-200/80">
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
                            <StopCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                            <span>¿Ya se resolvió? Quedan {futurePending.length} ciclos futuros.</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onStopSeriesAfter(task);
                              onClose();
                            }}
                            className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-lg text-[11px] font-bold cursor-pointer transition-colors"
                          >
                            Detener seguimiento aquí
                          </button>
                        </div>
                      )}

                      {onConvertSeriesToSingle && task.recurrenceSeriesId && (
                        <div className="flex items-center justify-between gap-2 flex-wrap bg-white p-2 rounded-lg border border-amber-200/80">
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
                            <Layers className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                            <span>¿La prefieres sin dividir en ciclos?</span>
                          </div>
                          <button
                            type="button"
                            onClick={handleConvertToSingleTask}
                            className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-300 rounded-lg text-[11px] font-bold cursor-pointer transition-colors"
                          >
                            Regresar a 1 sola tarea
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* Per-Task Notification Tone & Mute Controls */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            {taskNotifEnabled ? (
              <Bell className="w-5 h-5 text-indigo-600 shrink-0" />
            ) : (
              <BellOff className="w-5 h-5 text-slate-500 shrink-0" />
            )}
            <div className="min-w-0">
              <h4 className="text-sm font-bold text-slate-900">Tono y Alerta de la Tarea</h4>
              <p className="text-xs text-slate-500 truncate">
                {!taskNotifEnabled
                  ? 'Tarea silenciada · No emitirá notificaciones'
                  : taskNotifToneMode === 'custom'
                  ? `Tono propio: ${formatToneLabel(taskNotifTone)}`
                  : inheritedIsTypeMuted
                  ? `Heredado: Tipo "${selectedTypeDefForNotif?.name || type}" tiene alertas pausadas`
                  : inheritedTypeCfg?.toneMode === 'custom'
                  ? `Heredado de ${selectedTypeDefForNotif?.name || type}: ${formatToneLabel(inheritedEffectiveTone)}`
                  : `Heredado (default): ${formatToneLabel(inheritedEffectiveTone)}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setTaskNotifEnabled((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              !taskNotifEnabled
                ? 'bg-slate-800 text-white border-slate-800'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            {taskNotifEnabled ? (
              <>
                <BellOff className="w-3.5 h-3.5 shrink-0" />
                <span>Silenciar tarea</span>
              </>
            ) : (
              <>
                <Bell className="w-3.5 h-3.5 shrink-0" />
                <span>Activar alertas</span>
              </>
            )}
          </button>
        </div>

        {taskNotifEnabled && (
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setTaskNotifToneMode('inherit_type')}
                className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-bold border text-center cursor-pointer transition-colors whitespace-nowrap truncate ${
                  taskNotifToneMode !== 'custom'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                Usar tono del tipo / default
              </button>
              <button
                type="button"
                onClick={() => {
                  if (taskNotifToneMode !== 'custom') {
                    setTaskNotifTone((prev) => prev || inheritedEffectiveTone);
                  }
                  setTaskNotifToneMode('custom');
                }}
                className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-bold border text-center cursor-pointer transition-colors whitespace-nowrap truncate ${
                  taskNotifToneMode === 'custom'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                Tono personalizado
              </button>
            </div>

            {taskNotifToneMode !== 'custom' ? (
              <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                <span className="text-slate-600 truncate">
                  {inheritedIsTypeMuted
                    ? `Las alertas de "${selectedTypeDefForNotif?.name || type}" están pausadas en Ajustes.`
                    : `Sonará con "${formatToneLabel(inheritedEffectiveTone)}".`}
                </span>
                {!inheritedIsTypeMuted && inheritedEffectiveTone.mode !== 'silent' && (
                  <button
                    type="button"
                    onClick={() => previewNotificationTone(inheritedEffectiveTone).catch(() => {})}
                    className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Probar</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="pt-1">
                <ToneSelector
                  compact
                  allowSilent
                  value={taskNotifTone}
                  onChange={setTaskNotifTone}
                />
              </div>
            )}
          </div>
        )}

        {task?.recurrenceSeriesId && (
          <div className="pt-3 border-t border-slate-100">
            <label className="flex items-start justify-between gap-3 cursor-pointer select-none min-h-[40px]">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-800">
                  Aplicar tono y alerta a toda la serie pendiente
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {pendingSeriesSiblingsCount > 0
                    ? `Actualizará ${pendingSeriesSiblingsCount} repetición(es) pendiente(s); las completadas quedarán sin cambio.`
                    : 'Solo hay ocurrencias completadas adicionales; se conservarán sin cambio.'}
                </p>
              </div>
              <input
                type="checkbox"
                checked={applyNotifToPendingSeries}
                onChange={(e) => setApplyNotifToPendingSeries(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
              />
            </label>
          </div>
        )}
      </div>

      {/* Reminders */}
      <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
        <div className="flex items-center gap-2">
          <Clock className="w-5 h-5 text-blue-600" />
          <div>
            <h4 className="text-sm font-bold text-slate-900">Recordatorios Push</h4>
            <p className="text-xs text-slate-500">
              {taskNotifEnabled
                ? 'Avisos automáticos antes de vencer la fecha límite'
                : 'Desactivados temporalmente porque esta tarea está silenciada'}
            </p>
          </div>
        </div>

        <div className="space-y-2 pt-1">
          {reminders.map((rem, idx) => (
            <div
              key={rem.id}
              className="flex items-center justify-between p-2 bg-white rounded-lg border border-slate-200 text-xs"
            >
              <span className="font-semibold text-slate-800">
                ⏰ {rem.offsetMinutes >= 60 ? `${rem.offsetMinutes / 60}h antes` : `${rem.offsetMinutes}m antes`}
              </span>
              <button
                type="button"
                onClick={() => setReminders(reminders.filter((_, i) => i !== idx))}
                className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setIsReminderPickerOpen(true)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 font-medium"
            >
              <span>
                {newReminderMinutes >= 60 ? `${newReminderMinutes / 60}h antes` : `${newReminderMinutes}m antes`}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>
            <button
              type="button"
              onClick={() => {
                const newRem = {
                  id: `rem-${Date.now()}`,
                  offsetMinutes: newReminderMinutes,
                  label: `${newReminderMinutes}m antes`,
                };
                setReminders([...reminders, newRem]);
              }}
              className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold cursor-pointer"
            >
              + Añadir
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/50 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-200">
        <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full border border-slate-200 overflow-hidden my-auto animate-in fade-in slide-in-from-bottom-8 duration-300">
          {/* Modal Header */}
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50/70">
            <div className="flex items-center gap-3">
              <span
                className={`w-3.5 h-3.5 rounded-full ${
                  previewTime.level === 'black'
                    ? 'bg-stone-900'
                    : previewTime.level === 'red'
                    ? 'bg-rose-500'
                    : previewTime.level === 'orange'
                    ? 'bg-amber-500'
                    : previewTime.level === 'yellow'
                    ? 'bg-yellow-400'
                    : previewTime.level === 'blue'
                    ? 'bg-sky-500'
                    : 'bg-emerald-500'
                }`}
              />
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {isEditing ? 'Editar Tarea' : 'Nueva Tarea'}
                </h2>
                <div className="flex items-center gap-2 text-xs">
                  <span className={`font-semibold ${previewTime.badgeText}`}>
                    {previewTime.label} ({previewTime.percentElapsed.toFixed(0)}%)
                  </span>
                  <span className="text-slate-400">•</span>
                  <span className="text-slate-500">{previewTime.remainingText}</span>
                </div>
              </div>
            </div>

            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/50 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-1.5 px-5 py-2.5 border-b border-slate-100 bg-slate-50/60 text-xs font-semibold overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setActiveTab('details')}
              className={`py-1.5 px-3 rounded-xl transition-all cursor-pointer shrink-0 flex items-center gap-1.5 ${
                activeTab === 'details'
                  ? 'bg-blue-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 hover:bg-slate-200/60'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Detalles
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('comments')}
              className={`py-1.5 px-3 rounded-xl transition-all cursor-pointer shrink-0 flex items-center gap-1.5 ${
                activeTab === 'comments'
                  ? 'bg-blue-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 hover:bg-slate-200/60'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Comentarios
              {comments.length > 0 && (
                <span className={`text-[10px] px-1.5 rounded-full font-bold ${
                  activeTab === 'comments' ? 'bg-blue-700 text-white' : 'bg-slate-200 text-slate-700'
                }`}>
                  {comments.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('attachments')}
              className={`py-1.5 px-3 rounded-xl transition-all cursor-pointer shrink-0 flex items-center gap-1.5 ${
                activeTab === 'attachments'
                  ? 'bg-blue-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 hover:bg-slate-200/60'
              }`}
            >
              <Paperclip className="w-3.5 h-3.5" />
              Adjuntos
              {attachments.length > 0 && (
                <span className={`text-[10px] px-1.5 rounded-full font-bold ${
                  activeTab === 'attachments' ? 'bg-blue-700 text-white' : 'bg-slate-200 text-slate-700'
                }`}>
                  {attachments.length}
                </span>
              )}
            </button>
          </div>

          {/* Form Body */}
          <form onSubmit={handleSubmit} className="p-5 sm:p-6 max-h-[calc(80vh-120px)] overflow-y-auto space-y-4">
            {activeTab === 'details' && (
              <>
                {/* Shared Board Banner & Personal Local Completion Toggle */}
                {isSharedTask && (
                  <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-start gap-2 min-w-0">
                      <Users className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900">
                          {isSharedReadOnly
                            ? 'Tarea compartida (Solo ver)'
                            : 'Tarea compartida (Edición compartida)'}
                          {task?.sharedOriginBoardName ? ` · ${task.sharedOriginBoardName}` : ''}
                        </p>
                        <p className="text-[11px] text-slate-600">
                          {isSharedReadOnly
                            ? 'El contenido lo gestiona el creador. Completarla afecta solo tu tablero local.'
                            : 'Tus cambios de texto/fecha se sincronizan; completarla afecta solo tu tablero local.'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setStatus((prev) => (prev === 'done' ? 'todo' : 'done'))}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 ${
                        status === 'done'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{status === 'done' ? 'Completada (solo tú)' : 'Marcar completada'}</span>
                    </button>
                  </div>
                )}

                {/* External Calendar Sync Banner & Meeting Link */}
                {(task?.externalSource || task?.meetingUrl) && (
                  <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-xl flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2 min-w-0">
                      <Video className="w-4 h-4 text-indigo-600 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-indigo-950 truncate">
                          Sincronizado desde{' '}
                          {task.externalCalendarName ||
                            (task.externalSource === 'microsoft'
                              ? 'Microsoft Teams / Outlook'
                              : task.externalSource === 'google'
                              ? 'Google Calendar'
                              : 'Calendario ICS')}
                        </p>
                        {task.lastSyncedAt && (
                          <p className="text-[10px] text-indigo-700/80 tabular-nums">
                            Actualizado: {new Date(task.lastSyncedAt).toLocaleString('es-ES')}
                          </p>
                        )}
                      </div>
                    </div>
                    {task.meetingUrl && /^https?:\/\//i.test(task.meetingUrl) && (
                      <a
                        href={task.meetingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors"
                      >
                        <span>Unirse a reunión</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                )}

                {/* Board Selector with Custom Modal Trigger */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    <FolderKanban className="w-3.5 h-3.5 text-blue-600" />
                    Tablero Asignado
                  </label>
                  <button
                    type="button"
                    disabled={isSharedReadOnly}
                    onClick={() => setIsBoardPickerOpen(true)}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs sm:text-sm bg-slate-50 hover:bg-slate-100/90 disabled:opacity-70 disabled:cursor-not-allowed border border-slate-300 rounded-xl focus:bg-white text-slate-900 font-semibold cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <span
                        className="w-3 h-3 rounded-md shrink-0 shadow-2xs"
                        style={{ backgroundColor: selectedBoardObj?.color || '#3b82f6' }}
                      />
                      <span className="truncate">Tablero: {selectedBoardObj?.name || 'General'}</span>
                    </div>
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                </div>

                {/* Title */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Título de la Tarea *
                  </label>
                  <input
                    type="text"
                    required
                    disabled={isSharedReadOnly}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Ej. Entregar proyecto final de arquitectura"
                    className="w-full px-3.5 py-2 text-sm bg-slate-50 disabled:opacity-75 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-blue-500 transition-all text-slate-900 font-medium"
                  />
                </div>

                {/* Description */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Descripción
                  </label>
                  <textarea
                    rows={2}
                    disabled={isSharedReadOnly}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Detalles, criterios de aceptación, links o requerimientos..."
                    className="w-full px-3.5 py-2 text-sm bg-slate-50 disabled:opacity-75 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-blue-500 transition-all text-slate-900 resize-none"
                  />
                </div>

                {/* Priority & Type Row with Custom Modals */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Prioridad
                    </label>
                    <button
                      type="button"
                      disabled={isSharedReadOnly}
                      onClick={() => setIsPriorityPickerOpen(true)}
                      className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs sm:text-sm bg-slate-50 hover:bg-slate-100/90 disabled:opacity-70 disabled:cursor-not-allowed border border-slate-300 rounded-xl focus:bg-white text-slate-900 font-medium cursor-pointer capitalize transition-colors"
                    >
                      <div className="flex items-center gap-2 truncate">
                        <PriorityIcon priorityId={priority} priorities={allPriorities} className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{selectedPriorityObj?.name || priority}</span>
                      </div>
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Tipo de Tarea
                    </label>
                    <button
                      type="button"
                      disabled={isSharedReadOnly}
                      onClick={() => setIsTypePickerOpen(true)}
                      className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs sm:text-sm bg-slate-50 hover:bg-slate-100/90 disabled:opacity-70 disabled:cursor-not-allowed border border-slate-300 rounded-xl focus:bg-white text-slate-900 font-medium cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-2 truncate">
                        <Tag className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                        <span className="truncate">{selectedTypeObj?.name || type}</span>
                      </div>
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>
                  </div>
                </div>

                {/* Assigned Person & Dependency Person */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Asignado a
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        list="taskings-assignees-list"
                        disabled={isSharedReadOnly}
                        value={assignee}
                        onChange={(e) => setAssignee(e.target.value)}
                        placeholder="Responsable (opcional)"
                        className="w-full pl-9 pr-16 py-2 text-sm bg-slate-50 disabled:opacity-75 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-blue-500 transition-all text-slate-900 font-medium"
                      />
                      {!isSharedReadOnly && (
                        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                          {assignee && (
                            <button
                              type="button"
                              onClick={() => setAssignee('')}
                              title="Quitar persona asignada"
                              className="p-1 text-slate-400 hover:text-slate-600 rounded-md hover:bg-slate-200/60 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {availableAssignees.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setIsAssigneePickerOpen(true)}
                              title="Elegir persona de la lista"
                              className="p-1 text-slate-500 hover:text-blue-600 rounded-md hover:bg-blue-50 cursor-pointer transition-colors"
                            >
                              <ChevronDown className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Depende de (persona)
                    </label>
                    <div className="relative">
                      <Users className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        list="taskings-assignees-list"
                        disabled={isSharedReadOnly}
                        value={dependsOnPerson}
                        onChange={(e) => setDependsOnPerson(e.target.value)}
                        placeholder="Si depende de otra persona"
                        className="w-full pl-9 pr-16 py-2 text-sm bg-slate-50 disabled:opacity-75 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-blue-500 transition-all text-slate-900 font-medium"
                      />
                      {!isSharedReadOnly && (
                        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                          {dependsOnPerson && (
                            <button
                              type="button"
                              onClick={() => setDependsOnPerson('')}
                              title="Quitar persona de dependencia"
                              className="p-1 text-slate-400 hover:text-slate-600 rounded-md hover:bg-slate-200/60 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {availableAssignees.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setIsDependsOnPickerOpen(true)}
                              title="Elegir persona de la lista"
                              className="p-1 text-slate-500 hover:text-blue-600 rounded-md hover:bg-blue-50 cursor-pointer transition-colors"
                            >
                              <ChevronDown className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <datalist id="taskings-assignees-list">
                    {availableAssignees.map((person) => (
                      <option key={person} value={person} />
                    ))}
                  </datalist>
                </div>

                {/* Real-time Collision Inspector inside TaskModal */}
                {collisionCheck.collides && (
                  <div className="p-3 bg-amber-50/70 border border-amber-200/90 rounded-2xl text-xs space-y-2 shadow-2xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-bold text-amber-950">
                        <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>
                          Colisión: {collisionCheck.totalTasksInWindow} tareas coinciden en 2 horas
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const uniqueKeys = Array.from(
                            new Set(
                              collisionCheck.collidingTasks
                                .filter((item) => !item.isAccepted)
                                .map((item) => item.pairKey)
                            )
                          );
                          uniqueKeys.forEach((k) => toggleLocalAccept(k));
                        }}
                        className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer shrink-0 shadow-2xs"
                      >
                        Permitir todas
                      </button>
                    </div>

                    <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                      {collisionCheck.collidingTasks.map((item) => {
                        const sTime = new Date(item.task.startDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                        const eTime = new Date(item.task.endDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                        return (
                          <div
                            key={`${item.pairKey}-${item.task.id}`}
                            className="p-2 bg-white rounded-xl border border-amber-200/80 shadow-2xs flex flex-col gap-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: item.board?.color || '#3b82f6' }}
                                />
                                <span className="font-bold text-xs text-slate-800 truncate">
                                  {item.task.title}
                                </span>
                              </div>
                              <span className="text-[10px] bg-slate-100 text-slate-600 font-semibold px-1.5 py-0.5 rounded shrink-0">
                                {sTime} - {eTime}
                              </span>
                              {item.isAccepted && (
                                <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 rounded font-bold text-[10px] shrink-0">
                                  ✓ Permitida
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                              {!item.isAccepted ? (
                                <button
                                  type="button"
                                  onClick={() => toggleLocalAccept(item.pairKey)}
                                  className="flex-1 py-0.5 px-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 rounded-lg font-bold text-[10px] text-center cursor-pointer transition-colors"
                                >
                                  Permitir Bloque
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => toggleLocalAccept(item.pairKey)}
                                  className="py-0.5 px-2 text-slate-500 hover:text-slate-800 text-[10px] font-semibold cursor-pointer"
                                >
                                  Revocar
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  handleAvoidCollision(item.task.endDate, collisionCheck.suggestedMoveAfterMs)
                                }
                                className="flex-1 py-0.5 px-2 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-300 rounded-lg font-bold text-[10px] text-center cursor-pointer transition-colors"
                              >
                                Mover después
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Dates & Duration: Start & End */}
                <div className={`bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-3 ${isSharedReadOnly ? 'opacity-75 pointer-events-none select-none' : ''}`}>
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 uppercase tracking-wider">
                      <Calendar className="w-3.5 h-3.5 text-blue-600" />
                      Planificación de Tiempo
                    </label>

                    {/* Mode Switcher: Fecha vs Duración */}
                    <div className="flex items-center bg-slate-200/80 p-0.5 rounded-lg text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => setEndMode('date')}
                        className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                          endMode === 'date'
                            ? 'bg-white text-blue-600 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Fecha Exacta
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEndMode('duration');
                          // Compute duration based on current start and end
                          const s = new Date(startDate).getTime();
                          const e = new Date(endDate).getTime();
                          const diffHours = Math.max(0.5, (e - s) / (1000 * 60 * 60));
                          setDurationValue(Math.round(diffHours * 10) / 10);
                          setDurationUnit('hours');
                        }}
                        className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                          endMode === 'duration'
                            ? 'bg-white text-blue-600 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Por Duración
                      </button>
                    </div>
                  </div>

                  {/* Selector de alcance visible al editar un ciclo de una serie */}
                  {task?.recurrenceSeriesId && (
                    <div className="p-2.5 bg-white rounded-xl border border-indigo-200/90 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                          <Repeat className="w-3.5 h-3.5 text-indigo-600" />
                          Ciclo {task.recurrenceIndex || 1} de {task.recurrenceTotal || '?'} · ¿A qué aplica este cambio?
                        </span>
                        <div className="flex flex-wrap items-center bg-slate-100 p-0.5 rounded-lg text-[11px] font-bold">
                          <button
                            type="button"
                            onClick={() => setSeriesEditScope('single')}
                            className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                              seriesEditScope === 'single'
                                ? 'bg-blue-600 text-white shadow-2xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Solo este ({task.recurrenceIndex || 1}/{task.recurrenceTotal || '?'})
                          </button>
                          <button
                            type="button"
                            onClick={() => setSeriesEditScope('following')}
                            className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                              seriesEditScope === 'following'
                                ? 'bg-indigo-600 text-white shadow-2xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Este y siguientes
                          </button>
                          <button
                            type="button"
                            onClick={() => setSeriesEditScope('series')}
                            className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                              seriesEditScope === 'series'
                                ? 'bg-amber-600 text-white shadow-2xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Toda la serie
                          </button>
                        </div>
                      </div>
                      <p className="text-[10px] text-slate-500">
                        {seriesEditScope === 'single'
                          ? 'Puedes mover la fecha o extender la duración solo de este ciclo sin alterar los demás.'
                          : seriesEditScope === 'following'
                          ? 'Los ciclos anteriores quedan intactos y desde este ciclo se crea una nueva serie con tus cambios.'
                          : seriesDatesChanged && recurrenceEnabled
                          ? isSameDaySeriesTimeEdit
                            ? `Al guardar, se actualizarán todas las microtareas pendientes (${Math.max(1, previewOccurrences.length)} ciclos) con el nuevo horario y duración (conservando completadas en el historial).`
                            : `Al guardar, se replanificarán todas las microtareas pendientes (${Math.max(1, previewOccurrences.length)} ciclos) desde estas nuevas fechas (conservando completadas en el historial).`
                          : 'Se recalcularán la regla de periodicidad y las fechas para toda la serie.'}
                      </p>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={isAllDay}
                        onChange={(e) => {
                          const nextAllDay = e.target.checked;
                          setIsAllDay(nextAllDay);
                          if (nextAllDay) {
                            setEndMode('date');
                            const sKey = (startDate || toDateTimeLocal(new Date())).slice(0, 10);
                            const eKeyRaw = (endDate || startDate || toDateTimeLocal(new Date())).slice(0, 10);
                            const eKey = eKeyRaw >= sKey ? eKeyRaw : sKey;
                            setStartDate(`${sKey}T09:00`);
                            setEndDate(`${eKey}T21:00`);
                          }
                        }}
                        className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>Todo el día</span>
                    </label>
                    {isAllDay && (
                      <span className="text-[11px] font-medium text-slate-500">
                        Sin hora específica · {getLocalIanaTimeZone()}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Start Date */}
                    <div>
                      {isAllDay ? (
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                            Inicio *
                          </label>
                          <input
                            type="date"
                            required
                            value={startDate.slice(0, 10)}
                            onChange={(e) => {
                              const nextKey = e.target.value;
                              if (!nextKey) return;
                              setStartDate(`${nextKey}T09:00`);
                              const curEndKey = endDate.slice(0, 10);
                              if (!curEndKey || curEndKey < nextKey) {
                                setEndDate(`${nextKey}T21:00`);
                              }
                            }}
                            className="w-full min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                      ) : (
                        <CustomDateTimePicker
                          label="Inicio"
                          required
                          value={startDate}
                          onChange={(newVal) => {
                            const prevStartMs = new Date(startDate).getTime();
                            const newStartMs = new Date(newVal).getTime();
                            const currentEndMs = new Date(endDate).getTime();
                            setStartDate(newVal);
                            if (endMode === 'duration') {
                              const d = new Date(newVal);
                              if (durationUnit === 'minutes') d.setMinutes(d.getMinutes() + durationValue);
                              else if (durationUnit === 'hours') d.setHours(d.getHours() + durationValue);
                              else if (durationUnit === 'days') d.setDate(d.getDate() + durationValue);
                              else if (durationUnit === 'weeks') d.setDate(d.getDate() + durationValue * 7);
                              else if (durationUnit === 'months') d.setMonth(d.getMonth() + durationValue);
                              else if (durationUnit === 'years') d.setFullYear(d.getFullYear() + durationValue);
                              setEndDate(toDateTimeLocal(d));
                            } else {
                              // Si la fecha fin queda antes o igual a la nueva fecha inicio,
                              // conservar la duración previa válida (mín. 30 min; fallback 12h).
                              if (!isNaN(newStartMs) && (isNaN(currentEndMs) || currentEndMs <= newStartMs)) {
                                const prevValidDurationMs =
                                  !isNaN(prevStartMs) && !isNaN(currentEndMs) && currentEndMs > prevStartMs
                                    ? Math.max(30 * 60 * 1000, currentEndMs - prevStartMs)
                                    : 12 * 60 * 60 * 1000;
                                const pushedEnd = new Date(newStartMs + prevValidDurationMs);
                                setEndDate(toDateTimeLocal(pushedEnd));
                              }
                            }
                          }}
                        />
                      )}
                    </div>

                    {/* Holiday inline warning */}
                    {(() => {
                      const sKey = startDate ? startDate.slice(0, 10) : '';
                      if (!/^\d{4}-\d{2}-\d{2}$/.test(sKey)) return null;
                      const hol = getHolidayForDate(sKey);
                      if (!hol) return null;
                      const startParsed = parseLocalDateKey(sKey, 9, 0, 0, 0) || safeParseDate(startDate);
                      if (!startParsed) return null;
                      const nextBiz = getNextBusinessDay(startParsed, undefined, false);
                      const nextBizKey = `${nextBiz.getFullYear()}-${String(nextBiz.getMonth() + 1).padStart(2, '0')}-${String(nextBiz.getDate()).padStart(2, '0')}`;
                      return (
                        <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                          <div className="flex items-center gap-2 text-[11px] font-medium min-w-0">
                            <CalendarOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span>
                              Cae en feriado nacional: <strong className="font-bold">{hol.name}</strong>. Siguiente día hábil: <strong>{nextBizKey}</strong>.
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const prevStart = safeParseDate(startDate);
                              const prevEnd = safeParseDate(endDate);
                              if (!prevStart) return;
                              const nextStart = new Date(
                                nextBiz.getFullYear(),
                                nextBiz.getMonth(),
                                nextBiz.getDate(),
                                prevStart.getHours(),
                                prevStart.getMinutes(),
                                0,
                                0
                              );
                              const durMs =
                                prevEnd && prevEnd.getTime() > prevStart.getTime()
                                  ? prevEnd.getTime() - prevStart.getTime()
                                  : 60 * 60 * 1000;
                              const nextEnd = new Date(nextStart.getTime() + durMs);
                              setStartDate(toDateTimeLocal(nextStart));
                              if (isAllDay) {
                                const endDays = Math.max(0, Math.round((durMs) / (24 * 60 * 60 * 1000)));
                                const shiftedEnd = new Date(nextStart.getFullYear(), nextStart.getMonth(), nextStart.getDate() + endDays, 21, 0, 0, 0);
                                setEndDate(toDateTimeLocal(shiftedEnd));
                              } else {
                                setEndDate(toDateTimeLocal(nextEnd));
                              }
                            }}
                            className="px-2.5 py-1 text-[10px] font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg cursor-pointer shrink-0 transition-colors"
                          >
                            Mover al {nextBizKey}
                          </button>
                        </div>
                      );
                    })()}

                    {/* End Date (by Date or by Duration) */}
                    {isAllDay ? (
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                          Fin (Último día) *
                        </label>
                        <input
                          type="date"
                          required
                          min={startDate.slice(0, 10)}
                          value={endDate.slice(0, 10)}
                          onChange={(e) => {
                            const nextEndKey = e.target.value;
                            if (!nextEndKey) return;
                            const startKey = startDate.slice(0, 10);
                            setEndDate(`${nextEndKey < startKey ? startKey : nextEndKey}T21:00`);
                          }}
                          className="w-full min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    ) : endMode === 'date' ? (
                      <div>
                        <CustomDateTimePicker
                          label="Fin (Fecha Límite)"
                          required
                          value={endDate}
                          minDate={startDate}
                          onChange={(newVal) => {
                            const chosenEndMs = new Date(newVal).getTime();
                            const currentStartMs = new Date(startDate).getTime();
                            const currentEndMs = new Date(endDate).getTime();
                            if (!isNaN(chosenEndMs) && !isNaN(currentStartMs) && chosenEndMs <= currentStartMs) {
                              const prevValidDurationMs =
                                !isNaN(currentEndMs) && currentEndMs > currentStartMs
                                  ? Math.max(30 * 60 * 1000, currentEndMs - currentStartMs)
                                  : 12 * 60 * 60 * 1000;
                              const pushedEnd = new Date(currentStartMs + prevValidDurationMs);
                              setEndDate(toDateTimeLocal(pushedEnd));
                            } else {
                              setEndDate(newVal);
                            }
                          }}
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                          Duración de la Tarea *
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            max={999}
                            value={durationValue}
                            onChange={(e) => {
                              const val = Math.max(1, parseFloat(e.target.value) || 1);
                              setDurationValue(val);
                              const d = new Date(startDate);
                              if (durationUnit === 'minutes') d.setMinutes(d.getMinutes() + val);
                              else if (durationUnit === 'hours') d.setHours(d.getHours() + val);
                              else if (durationUnit === 'days') d.setDate(d.getDate() + val);
                              else if (durationUnit === 'weeks') d.setDate(d.getDate() + val * 7);
                              else if (durationUnit === 'months') d.setMonth(d.getMonth() + val);
                              else if (durationUnit === 'years') d.setFullYear(d.getFullYear() + val);
                              setEndDate(toDateTimeLocal(d));
                            }}
                            className="w-20 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 font-bold"
                          />
                          <button
                            type="button"
                            onClick={() => setIsDurationPickerOpen(true)}
                            className="flex-1 flex items-center justify-between px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 cursor-pointer font-medium hover:bg-slate-50"
                          >
                            <span>
                              {durationUnit === 'minutes'
                                ? 'Minutos'
                                : durationUnit === 'hours'
                                ? 'Horas'
                                : durationUnit === 'days'
                                ? 'Días'
                                : durationUnit === 'weeks'
                                ? 'Semanas'
                                : durationUnit === 'months'
                                ? 'Meses'
                                : 'Años'}
                            </span>
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                          </button>
                        </div>

                        {/* Quick Presets for Duration (minutes, hours, days, weeks, months, years) */}
                        <div className="flex flex-wrap items-center gap-1 mt-2">
                          <span className="text-[10px] text-slate-500 font-bold mr-0.5">Rápido:</span>
                          {[
                            { label: '30m', val: 30, unit: 'minutes' as const },
                            { label: '2h', val: 2, unit: 'hours' as const },
                            { label: '4h', val: 4, unit: 'hours' as const },
                            { label: '1d', val: 1, unit: 'days' as const },
                            { label: '3d', val: 3, unit: 'days' as const },
                            { label: '1 sem', val: 1, unit: 'weeks' as const },
                            { label: '2 sem', val: 2, unit: 'weeks' as const },
                            { label: '1 mes', val: 1, unit: 'months' as const },
                            { label: '3 meses', val: 3, unit: 'months' as const },
                            { label: '6 meses', val: 6, unit: 'months' as const },
                            { label: '1 año', val: 1, unit: 'years' as const },
                          ].map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => {
                                setDurationValue(preset.val);
                                setDurationUnit(preset.unit);
                                const d = new Date(startDate);
                                if (preset.unit === 'minutes') d.setMinutes(d.getMinutes() + preset.val);
                                else if (preset.unit === 'hours') d.setHours(d.getHours() + preset.val);
                                else if (preset.unit === 'days') d.setDate(d.getDate() + preset.val);
                                else if (preset.unit === 'weeks') d.setDate(d.getDate() + preset.val * 7);
                                else if (preset.unit === 'months') d.setMonth(d.getMonth() + preset.val);
                                else if (preset.unit === 'years') d.setFullYear(d.getFullYear() + preset.val);
                                setEndDate(toDateTimeLocal(d));
                              }}
                              className={`px-2 py-0.5 text-[10px] font-bold rounded-md border transition-all cursor-pointer ${
                                durationValue === preset.val && durationUnit === preset.unit
                                  ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                                  : 'bg-white text-slate-700 border-slate-200 hover:bg-blue-50 hover:text-blue-600'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>

                        <span className="text-[10px] text-slate-500 mt-1 block">
                          Fin calculado: {new Date(endDate).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}{' '}
                          {new Date(endDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between text-xs">
                    <span className="text-slate-500">Semáforo proyectado:</span>
                    <span className={`px-2.5 py-0.5 rounded-full font-bold border ${previewTime.badgeBg}`}>
                      {previewTime.label}
                    </span>
                  </div>

                </div>

                {/* Periodicidad y Recordatorios integrados en Detalles */}
                {renderRecurrenceAndRemindersSection()}

                {/* Tags Selector & Add Tag */}
                <div className={isSharedReadOnly ? 'opacity-75 pointer-events-none select-none' : ''}>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 uppercase tracking-wider">
                      <Tag className="w-3.5 h-3.5 text-slate-500" />
                      Etiquetas
                    </label>
                    <button
                      type="button"
                      onClick={() => setIsAddingTag(!isAddingTag)}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Nueva etiqueta
                    </button>
                  </div>

                  {isAddingTag && (
                    <div className="p-2.5 bg-slate-100 rounded-xl mb-2 flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="Nombre etiqueta..."
                        value={newTagName}
                        onChange={(e) => setNewTagName(e.target.value)}
                        className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 flex-1"
                      />
                      <input
                        type="color"
                        value={newTagColor}
                        onChange={(e) => setNewTagColor(e.target.value)}
                        className="w-7 h-7 rounded border border-slate-300 cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={handleCreateTag}
                        className="px-3 py-1 bg-blue-600 text-white rounded-lg text-xs font-semibold hover:bg-blue-700 cursor-pointer"
                      >
                        Crear
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {allTags.map((t) => {
                      const isSelected = selectedTags.includes(t.name);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => toggleTagSelection(t.name)}
                          className={`text-xs font-medium px-2.5 py-0.5 rounded-full border transition-all cursor-pointer ${
                            isSelected ? 'font-bold ring-2 ring-blue-400' : 'opacity-70 hover:opacity-100'
                          }`}
                          style={{
                            backgroundColor: isSelected ? `${t.color}25` : '#f8fafc',
                            borderColor: isSelected ? t.color : '#e2e8f0',
                            color: isSelected ? t.color : '#475569',
                          }}
                        >
                          #{t.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* Comments Tab */}
            {activeTab === 'comments' && (
              <div className="space-y-3">
                <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
                  {comments.length === 0 ? (
                    <div className="text-center py-6 text-xs text-slate-400">
                      Sin comentarios aún.
                    </div>
                  ) : (
                    comments.map((comm) => (
                      <div key={comm.id} className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-800">{comm.authorName}</span>
                          <span className="text-[10px] text-slate-400">
                            {new Date(comm.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 whitespace-pre-wrap">{comm.content}</p>
                        <div className="flex items-center gap-1.5 pt-1">
                          {['👍', '❤️', '🚀', '👀'].map((emoji) => {
                            const count = comm.reactions?.[emoji] || 0;
                            return (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => handleToggleReaction(comm.id, emoji)}
                                className={`text-[11px] px-2 py-0.5 rounded-full border transition-colors cursor-pointer ${
                                  count > 0 ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-white border-slate-200 text-slate-500'
                                }`}
                              >
                                {emoji} {count > 0 && count}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-slate-200">
                  <input
                    type="text"
                    value={newCommentText}
                    onChange={(e) => setNewCommentText(e.target.value)}
                    placeholder="Escribe un comentario..."
                    className="flex-1 px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:bg-white text-slate-900"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleAddComment(e);
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleAddComment}
                    className="p-2 bg-blue-600 text-white rounded-xl hover:bg-blue-700 cursor-pointer shadow-xs"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Attachments Tab */}
            {activeTab === 'attachments' && (
              <div className="space-y-3">
                <div className="border-2 border-dashed border-slate-300 rounded-xl p-5 text-center bg-slate-50/50">
                  <Paperclip className="w-6 h-6 text-slate-400 mx-auto mb-1.5" />
                  <p className="text-xs font-semibold text-slate-700">Subir archivos adjuntos (máx. 750 KB c/u)</p>
                  <label className="mt-2 inline-block px-3 py-1.5 bg-white border border-slate-300 text-slate-700 rounded-lg text-xs font-bold hover:bg-slate-50 cursor-pointer shadow-xs">
                    Examinar...
                    <input
                      type="file"
                      multiple
                      accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.ics"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                  {attachmentError && (
                    <p className="mt-2 text-[11px] font-semibold text-rose-600">{attachmentError}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between p-2.5 bg-white rounded-lg border border-slate-200 text-xs"
                    >
                      <span className="font-semibold text-slate-800 truncate max-w-[80%]">{att.name}</span>
                      <button
                        type="button"
                        onClick={() => setAttachments(attachments.filter((a) => a.id !== att.id))}
                        className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Footer Buttons */}
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
              {isEditing && !isSharedTask ? (
                <button
                  type="button"
                  onClick={handleDeleteTask}
                  className="px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-xl transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Eliminar
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-1.5 text-xs font-bold bg-blue-600 hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl shadow-md shadow-blue-200 transition-colors cursor-pointer"
                >
                  {task?.recurrenceSeriesId
                    ? seriesEditScope === 'single'
                      ? `Guardar solo ciclo ${task.recurrenceIndex || 1}/${task.recurrenceTotal || '?'}`
                      : seriesEditScope === 'following'
                      ? `Actualizar desde ciclo ${task.recurrenceIndex || 1}`
                      : seriesDatesChanged && recurrenceEnabled && generateInstances
                      ? `Replanificar serie (${Math.max(1, previewOccurrences.length)} ciclos)`
                      : 'Actualizar toda la serie'
                    : isMicrotaskMode && generateInstances && previewOccurrences.length > 1
                    ? `${isEditing ? 'Segmentar en' : 'Crear'} ${previewOccurrences.length} Microtareas`
                    : recurrenceEnabled && generateInstances && !isEditing && previewOccurrences.length > 1
                    ? `Crear ${previewOccurrences.length} Tareas`
                    : isEditing
                    ? 'Guardar Cambios'
                    : 'Crear Tarea'}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      <ConfirmationModal
        isOpen={confirmDialog.isOpen}
        title={confirmDialog.title}
        message={confirmDialog.message}
        isDestructive={confirmDialog.isDestructive}
        onConfirm={() => {
          confirmDialog.action();
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        }}
        onCancel={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
      />

      {/* 1. Custom Board Picker Modal */}
      {isBoardPickerOpen && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-100">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between p-4 border-b border-slate-100 bg-slate-50">
              <div className="flex items-center gap-2">
                <FolderKanban className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-800">Seleccionar Tablero</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsBoardPickerOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 space-y-1.5 max-h-72 overflow-y-auto">
              {allBoards.map((b) => {
                const isSelected = boardId === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      setBoardId(b.id);
                      setIsBoardPickerOpen(false);
                    }}
                    className={`w-full flex items-center justify-between p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/80 border-blue-400 shadow-2xs font-bold'
                        : 'bg-white hover:bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-3.5 h-3.5 rounded-md shrink-0 shadow-xs"
                        style={{ backgroundColor: b.color }}
                      />
                      <div className="min-w-0">
                        <p className="text-xs text-slate-900 truncate">{b.name}</p>
                        {b.description && (
                          <p className="text-[10px] text-slate-400 truncate">{b.description}</p>
                        )}
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 2. Custom Priority Picker Modal */}
      {isPriorityPickerOpen && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-100">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between p-4 border-b border-slate-100 bg-slate-50">
              <div className="flex items-center gap-2">
                <PriorityIcon priorityId={priority} priorities={allPriorities} className="w-4 h-4 shrink-0" />
                <h3 className="text-sm font-bold text-slate-800">Seleccionar Prioridad</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsPriorityPickerOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 space-y-1.5 max-h-72 overflow-y-auto">
              {allPriorities.map((p) => {
                const isSelected = priority === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setPriority(p.id);
                      setIsPriorityPickerOpen(false);
                    }}
                    className={`w-full flex items-center justify-between p-3 rounded-xl border text-left transition-all cursor-pointer capitalize ${
                      isSelected
                        ? 'bg-blue-50/80 border-blue-400 shadow-2xs font-bold'
                        : 'bg-white hover:bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <PriorityIcon priorityId={p.id} priorities={allPriorities} className="w-4 h-4 shrink-0" />
                      <span className="text-xs text-slate-900">{p.name}</span>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 3. Custom Type Picker Modal */}
      {isTypePickerOpen && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-100">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between p-4 border-b border-slate-100 bg-slate-50">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-800">Tipo de Actividad</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsTypePickerOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 space-y-1.5 max-h-72 overflow-y-auto">
              {allTypes.map((t) => {
                const isSelected = type === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setType(t.id);
                      setIsTypePickerOpen(false);
                    }}
                    className={`w-full flex items-center justify-between p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/80 border-blue-400 shadow-2xs font-bold'
                        : 'bg-white hover:bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900">{t.name}</p>
                      {t.id === 'evento' || t.name.toLowerCase().includes('evento') ? (
                        <span className="inline-block text-[10px] text-amber-700 font-semibold bg-amber-50 px-1.5 py-0.2 rounded mt-0.5">
                          Evento con horario exclusivo
                        </span>
                      ) : (
                        <span className="inline-block text-[10px] text-slate-500 font-normal mt-0.5">
                          Permite ejecución paralela
                        </span>
                      )}
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-blue-600 shrink-0 ml-2" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 4. Custom Duration Unit Picker Modal */}
      <OptionPickerModal
        isOpen={isDurationPickerOpen}
        title="Unidad de Duración"
        subtitle="Selecciona la escala de tiempo"
        icon={Clock}
        options={[
          { id: 'minutes', label: 'Minutos' },
          { id: 'hours', label: 'Horas' },
          { id: 'days', label: 'Días' },
          { id: 'weeks', label: 'Semanas' },
          { id: 'months', label: 'Meses' },
          { id: 'years', label: 'Años' },
        ]}
        selectedValue={durationUnit}
        onSelect={(val) => {
          setDurationUnit(val);
          const d = new Date(startDate);
          if (val === 'minutes') d.setMinutes(d.getMinutes() + durationValue);
          else if (val === 'hours') d.setHours(d.getHours() + durationValue);
          else if (val === 'days') d.setDate(d.getDate() + durationValue);
          else if (val === 'weeks') d.setDate(d.getDate() + durationValue * 7);
          else if (val === 'months') d.setMonth(d.getMonth() + durationValue);
          else if (val === 'years') d.setFullYear(d.getFullYear() + durationValue);
          setEndDate(toDateTimeLocal(d));
        }}
        onClose={() => setIsDurationPickerOpen(false)}
      />

      {/* 5. Custom Recurrence Unit Picker Modal */}
      <OptionPickerModal
        isOpen={isRecurrenceUnitPickerOpen}
        title="Unidad de Repetición"
        subtitle="Elige la escala de tiempo del intervalo"
        icon={Repeat}
        options={[
          { id: 'hours', label: 'Horas' },
          { id: 'days', label: 'Días' },
          { id: 'workdays', label: 'Días Hábiles' },
          { id: 'weeks', label: 'Semanas' },
          { id: 'months', label: 'Meses' },
          { id: 'years', label: 'Años' },
        ]}
        selectedValue={recurrenceUnit}
        onSelect={(val) => {
          const nextUnit = val as RecurrenceUnit;
          setRecurrenceUnit(nextUnit);
          if (nextUnit === 'workdays') {
            setRecurrenceWeekDays((prev) => prev.filter((d) => d !== 0 && d !== 6));
          }
          setSelectedShortcutId('custom');
        }}
        onClose={() => setIsRecurrenceUnitPickerOpen(false)}
      />

      {/* 5b. Custom Recurrence Shortcut Picker Modal */}
      <OptionPickerModal
        isOpen={isRecurrenceShortcutPickerOpen}
        title="Atajos de Periodicidad"
        subtitle="Elige un atajo o Personalizado para ajustar manualmente"
        icon={Repeat}
        options={[
          { id: 'custom', label: 'Personalizado' },
          { id: 'daily', label: 'Diario (cada 1 día)' },
          { id: 'workdays_3', label: 'Cada 3 días hábiles' },
          { id: 'weekdays', label: 'Lunes a Viernes (cada 1 día)' },
          { id: 'mon_wed_fri', label: 'Lun, Mié y Vie' },
          { id: 'tue_thu_fri', label: 'Mar, Jue y Vie' },
          { id: 'mondays', label: 'Cada Lunes' },
          { id: 'weekly', label: 'Semanal (cada 1 semana)' },
          { id: 'every_15d', label: 'Cada 15 días' },
          { id: 'biweekly', label: 'Quincenal (cada 2 semanas)' },
          { id: 'monthly', label: 'Mensual (cada 1 mes)' },
          { id: 'yearly', label: 'Anual (cada 1 año)' },
        ]}
        selectedValue={selectedShortcutId}
        onSelect={(val) => {
          const id = String(val);
          if (id === 'custom') {
            setSelectedShortcutId('custom');
            return;
          }
          const presets: Record<
            string,
            { interval: number; unit: RecurrenceUnit; weekDays: number[] }
          > = {
            daily: { interval: 1, unit: 'days', weekDays: [] },
            workdays_3: { interval: 3, unit: 'workdays', weekDays: [] },
            weekdays: { interval: 1, unit: 'days', weekDays: [1, 2, 3, 4, 5] },
            mon_wed_fri: { interval: 1, unit: 'days', weekDays: [1, 3, 5] },
            tue_thu_fri: { interval: 1, unit: 'days', weekDays: [2, 4, 5] },
            mondays: { interval: 1, unit: 'days', weekDays: [1] },
            weekly: { interval: 1, unit: 'weeks', weekDays: [] },
            every_15d: { interval: 15, unit: 'days', weekDays: [] },
            biweekly: { interval: 2, unit: 'weeks', weekDays: [] },
            monthly: { interval: 1, unit: 'months', weekDays: [] },
            yearly: { interval: 1, unit: 'years', weekDays: [] },
          };
          const chosen = presets[id];
          if (chosen) {
            setRecurrenceInterval(chosen.interval);
            setRecurrenceUnit(chosen.unit);
            setRecurrenceWeekDays(chosen.weekDays);
            setSelectedShortcutId(id);
          }
        }}
        onClose={() => setIsRecurrenceShortcutPickerOpen(false)}
      />

      {/* 6. Custom Push Reminder Offset Picker Modal */}
      <OptionPickerModal
        isOpen={isReminderPickerOpen}
        title="Anticipación del Recordatorio"
        subtitle="Momento de envío de la notificación"
        icon={Clock}
        options={[
          { id: 10, label: '10 minutos antes' },
          { id: 30, label: '30 minutos antes' },
          { id: 60, label: '1 hora antes' },
          { id: 120, label: '2 horas antes' },
          { id: 1440, label: '1 día antes' },
        ]}
        selectedValue={newReminderMinutes}
        onSelect={(val) => setNewReminderMinutes(Number(val))}
        onClose={() => setIsReminderPickerOpen(false)}
      />

      {/* 7. Custom Assignee Picker Modal */}
      <OptionPickerModal
        isOpen={isAssigneePickerOpen}
        title="Asignar a Persona"
        subtitle="Elige un responsable existente o escribe uno nuevo"
        icon={User}
        searchable={availableAssignees.length > 4}
        searchPlaceholder="Buscar persona..."
        emptyMessage="No hay personas que coincidan"
        options={personPickerOptions}
        selectedValue={assignee.trim() || '__clear__'}
        onSelect={(val) => setAssignee(val === '__clear__' ? '' : String(val))}
        onClose={() => setIsAssigneePickerOpen(false)}
      />

      {/* 8. Custom Dependency Person Picker Modal */}
      <OptionPickerModal
        isOpen={isDependsOnPickerOpen}
        title="Depende de (Persona)"
        subtitle="Elige una persona existente o escribe una nueva"
        icon={Users}
        searchable={availableAssignees.length > 4}
        searchPlaceholder="Buscar persona..."
        emptyMessage="No hay personas que coincidan"
        options={personPickerOptions}
        selectedValue={dependsOnPerson.trim() || '__clear__'}
        onSelect={(val) => setDependsOnPerson(val === '__clear__' ? '' : String(val))}
        onClose={() => setIsDependsOnPickerOpen(false)}
      />
    </>
  );
};
