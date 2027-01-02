import React, { useState, useEffect, useRef } from 'react';
import {
  Board,
  CustomPriorityDefinition,
  CustomTag,
  CustomTypeDefinition,
  LightThemeConfig,
  UserProfile,
  TaskItem,
  ImportBoardAction,
  ImportResolutionMode,
  BackgroundTone,
  CloudBackupSnapshot,
  PlanningPeriodConfig,
  CalendarSyncSettings,
  DEFAULT_CALENDAR_SYNC_SETTINGS,
  NationalHolidaysConfig,
  DEFAULT_NATIONAL_HOLIDAYS,
  NotificationScheduleConfig,
  DEFAULT_NOTIFICATION_SCHEDULE,
  TypeNotificationConfig,
  SharedBoardConfig,
  SharedBoardSubscription,
} from '../types';
import type { CloudProviderMode } from '../services/cloudSync';
import { AccountSyncSettingsTab } from './AccountSyncSettingsTab';
import { HolidaysSettingsTab } from './HolidaysSettingsTab';
import { ToneSelector } from './ToneSelector';
import { DEFAULT_TONE_SPEC, formatToneLabel } from '../services/notifications';
import { LIGHT_THEMES } from '../services/storage';
import { CustomDateTimePicker } from './CustomDateTimePicker';
import {
  exportBoardToIcs,
  exportBoardToChronoTaskFile,
  triggerCtskDownload,
  parseBoardFromFileContent,
  BoardExportPackage,
} from '../utils/boardTransfer';
import { triggerIcsDownload } from '../utils/icsParser';
import { toLocalDateKey } from '../utils/dateTime';
import { OptionPickerModal } from './OptionPickerModal';
import { PriorityIcon } from './PriorityIcon';
import {
  X,
  Settings,
  FolderKanban,
  Tag,
  Flame,
  Layers,
  Palette,
  Trash2,
  Check,
  CheckCircle2,
  AlertCircle,
  Share2,
  Copy,
  Download,
  Upload,
  FileCode2,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Pencil,
  CloudUpload,
  RotateCcw,
  RefreshCw,
  AlertTriangle,
  History,
  CalendarRange,
  CalendarOff,
  Bell,
  BellOff,
  Star,
  Search,
  Database,
  HardDrive,
  ShieldCheck,
  ArrowRightLeft,
} from 'lucide-react';

export type SettingsTabId =
  | 'boards'
  | 'accounts'
  | 'transfer'
  | 'planning'
  | 'holidays'
  | 'types'
  | 'priorities'
  | 'tags'
  | 'theme';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  boards: Board[];
  onAddBoard: (name: string, description: string, color: string, includeInMaster?: boolean) => void;
  onUpdateBoard?: (
    boardId: string,
    name: string,
    description: string,
    color: string,
    includeInMaster?: boolean
  ) => void;
  onDeleteBoard: (boardId: string) => void;
  types: CustomTypeDefinition[];
  onAddType: (name: string, color: string) => void;
  onUpdateType?: (typeId: string, patch: Partial<CustomTypeDefinition>) => void;
  onDeleteType: (typeId: string) => void;
  notificationSchedule?: NotificationScheduleConfig;
  onUpdateNotificationSchedule?: (config: NotificationScheduleConfig) => void;
  priorities: CustomPriorityDefinition[];
  onAddPriority: (name: string, color: string) => void;
  onDeletePriority: (priorityId: string) => void;
  tags: CustomTag[];
  onAddTag: (name: string, color: string) => void;
  onDeleteTag: (tagId: string) => void;
  currentTheme: LightThemeConfig;
  onThemeChange: (theme: LightThemeConfig) => void;
  currentUser: UserProfile | null;
  isKingsHubDelegated?: boolean;
  allTasks: TaskItem[];
  onImportBoard: (action: ImportBoardAction) => void;
  onUploadCloudBackup?: () => Promise<boolean>;
  onRestoreCloudBackup?: (snapshot?: CloudBackupSnapshot) => Promise<boolean>;
  cloudBackups?: CloudBackupSnapshot[];
  isLoadingBackups?: boolean;
  onRefreshCloudBackups?: () => Promise<void>;
  onDeleteCloudBackup?: (backupId: string) => Promise<boolean>;
  cloudSyncStatus?: { loading: boolean; lastSyncTime: string | null; msg: string | null; isError?: boolean };
  cloudProviderMode?: CloudProviderMode;
  supabaseConfigured?: boolean;
  isDrpOwner?: boolean;
  isMigratingToSupabase?: boolean;
  isBackingUpDrp?: boolean;
  onSwitchCloudProvider?: (mode: CloudProviderMode) => void;
  onMigrateFirebaseToSupabase?: () => Promise<void>;
  onBackupDrpToFirebase?: () => Promise<void>;
  bgTone?: BackgroundTone;
  onBgToneChange?: (tone: BackgroundTone) => void;
  planningPeriod?: PlanningPeriodConfig;
  onPlanningPeriodChange?: (config: PlanningPeriodConfig) => void;
  nationalHolidays?: NationalHolidaysConfig;
  onNationalHolidaysChange?: (config: NationalHolidaysConfig) => void;
  onRescheduleHolidayTasks?: (taskIds?: string[]) => number;
  calendarSyncSettings?: CalendarSyncSettings;
  onCalendarSyncSettingsChange?: (settings: CalendarSyncSettings) => void;
  onRunManualCalendarSync?: (overrideSettings?: CalendarSyncSettings) => Promise<void>;
  isCalendarSyncing?: boolean;
  calendarSyncFeedback?: { message: string; isError?: boolean } | null;
  onImportLocalIcsFile?: (content: string, fileName: string, targetBoardId: string) => void;
  onRequestIcsUrlImport?: (url: string, feedName?: string) => Promise<void>;
  onRequestIcsFileImport?: (content: string, fileName: string) => void;
  sharedBoards?: SharedBoardConfig[];
  sharedSubscriptions?: SharedBoardSubscription[];
  onOpenShareBoardModal?: (boardIdOrMaster: string) => void;
  onJoinShareByInput?: (shareId: string) => Promise<void>;
  onToggleShareSubscription?: (shareId: string, enabled: boolean) => void;
  onRemoveShareSubscription?: (shareId: string) => void;
  initialTab?: SettingsTabId;
  initialMobileView?: 'menu' | 'detail';
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  boards,
  onAddBoard,
  onUpdateBoard,
  onDeleteBoard,
  types,
  onAddType,
  onUpdateType,
  onDeleteType,
  notificationSchedule = DEFAULT_NOTIFICATION_SCHEDULE,
  onUpdateNotificationSchedule,
  priorities,
  onAddPriority,
  onDeletePriority,
  tags,
  onAddTag,
  onDeleteTag,
  currentTheme,
  onThemeChange,
  currentUser,
  isKingsHubDelegated = false,
  allTasks,
  onImportBoard,
  onUploadCloudBackup,
  onRestoreCloudBackup,
  cloudBackups = [],
  isLoadingBackups = false,
  onRefreshCloudBackups,
  onDeleteCloudBackup,
  cloudSyncStatus,
  cloudProviderMode = 'supabase',
  supabaseConfigured = false,
  isDrpOwner = false,
  isMigratingToSupabase = false,
  isBackingUpDrp = false,
  onSwitchCloudProvider,
  onMigrateFirebaseToSupabase,
  onBackupDrpToFirebase,
  bgTone = 'cream',
  onBgToneChange,
  planningPeriod = { enabled: false, startDate: '', endDate: '', name: 'Plan Actual' },
  onPlanningPeriodChange,
  nationalHolidays = DEFAULT_NATIONAL_HOLIDAYS,
  onNationalHolidaysChange,
  onRescheduleHolidayTasks,
  calendarSyncSettings = DEFAULT_CALENDAR_SYNC_SETTINGS,
  onCalendarSyncSettingsChange,
  onRunManualCalendarSync,
  isCalendarSyncing = false,
  calendarSyncFeedback,
  onImportLocalIcsFile,
  onRequestIcsUrlImport,
  onRequestIcsFileImport,
  sharedBoards = [],
  sharedSubscriptions = [],
  onOpenShareBoardModal,
  onJoinShareByInput,
  onToggleShareSubscription,
  onRemoveShareSubscription,
  initialTab,
  initialMobileView = 'menu',
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab || 'boards');
  const [mobileView, setMobileView] = useState<'menu' | 'detail'>(initialMobileView || 'menu');
  const [settingsSearch, setSettingsSearch] = useState('');
  const [expandedTypeNotifId, setExpandedTypeNotifId] = useState<string | null>(null);
  const holidaysPendingCommitRef = useRef<(() => boolean) | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (initialTab) {
      setActiveTab(initialTab);
    }
    setMobileView(initialMobileView || 'menu');
    setExportFeedback(null);
  }, [isOpen, initialTab, initialMobileView]);

  // Cloud Backups Confirmation States
  const [backupToRestoreConfirm, setBackupToRestoreConfirm] = useState<CloudBackupSnapshot | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [backupToDeleteConfirm, setBackupToDeleteConfirm] = useState<CloudBackupSnapshot | null>(null);
  const [isDeletingBackup, setIsDeletingBackup] = useState(false);

  // Form states
  const [newBoardName, setNewBoardName] = useState('');
  const [newBoardDesc, setNewBoardDesc] = useState('');
  const [newBoardColor, setNewBoardColor] = useState('#2563eb');
  const [newBoardIncludeInMaster, setNewBoardIncludeInMaster] = useState(true);

  const [editingBoardId, setEditingBoardId] = useState<string | null>(null);
  const [editBoardName, setEditBoardName] = useState('');
  const [editBoardDesc, setEditBoardDesc] = useState('');
  const [editBoardColor, setEditBoardColor] = useState('#2563eb');
  const [editBoardIncludeInMaster, setEditBoardIncludeInMaster] = useState(true);

  const [newTypeName, setNewTypeName] = useState('');
  const [newTypeColor, setNewTypeColor] = useState('#64748b');

  const [newPriorityName, setNewPriorityName] = useState('');
  const [newPriorityColor, setNewPriorityColor] = useState('#ea580c');

  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState('#3b82f6');

  // Transfer (Export / Import / Cloud) states — ONLY .ics and .ctsk (no Base64)
  const [transferMode, setTransferMode] = useState<'export' | 'import' | 'cloud'>('export');
  const [selectedExportBoardId, setSelectedExportBoardId] = useState<string>('all');
  const [isExportBoardPickerOpen, setIsExportBoardPickerOpen] = useState(false);
  const [previewExportText, setPreviewExportText] = useState('');
  const [previewExportLabel, setPreviewExportLabel] = useState('');
  const [copiedPreview, setCopiedPreview] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<{
    message: string;
    isError?: boolean;
    format: 'ics' | 'ctsk';
  } | null>(null);

  // Import states
  const [importRawInput, setImportRawInput] = useState('');
  const [importedFileName, setImportedFileName] = useState('');
  const [showManualPaste, setShowManualPaste] = useState(false);
  const [parsedPackage, setParsedPackage] = useState<BoardExportPackage | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResolution, setImportResolution] = useState<ImportResolutionMode>('new_board');
  const [importSingleTargetBoardId, setImportSingleTargetBoardId] = useState<string>('__new__');
  const [importSuffix, setImportSuffix] = useState(' (Importado)');
  const [importNewBoardName, setImportNewBoardName] = useState('');
  const [importSuccessMsg, setImportSuccessMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const formatBackupDate = (isoString: string) => {
    try {
      const d = new Date(isoString);
      if (isNaN(d.getTime())) return isoString;
      return d.toLocaleDateString('es-ES', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return isoString;
    }
  };

  const formatRelativeTime = (isoString: string) => {
    try {
      const ms = Date.now() - new Date(isoString).getTime();
      const mins = Math.floor(ms / (1000 * 60));
      const hours = Math.floor(mins / 60);
      const days = Math.floor(hours / 24);
      if (days > 0) return `hace ${days}d`;
      if (hours > 0) return `hace ${hours}h`;
      if (mins > 0) return `hace ${mins}m`;
      return 'hace instantes';
    } catch {
      return '';
    }
  };

  const handleCreateBoard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBoardName.trim()) return;
    onAddBoard(newBoardName.trim(), newBoardDesc.trim(), newBoardColor, newBoardIncludeInMaster);
    setNewBoardName('');
    setNewBoardDesc('');
    setNewBoardIncludeInMaster(true);
  };

  const handleCreateType = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTypeName.trim()) return;
    onAddType(newTypeName.trim(), newTypeColor);
    setNewTypeName('');
  };

  const handleCreatePriority = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPriorityName.trim()) return;
    onAddPriority(newPriorityName.trim(), newPriorityColor);
    setNewPriorityName('');
  };

  const handleCreateTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim()) return;
    onAddTag(newTagName.trim(), newTagColor);
    setNewTagName('');
  };

  const buildIcsExportContent = (): string => {
    if (selectedExportBoardId === 'all') {
      return exportBoardToIcs(
        'all',
        boards,
        allTasks,
        tags,
        types,
        priorities,
        {
          theme: currentTheme,
          bgTone,
          planningPeriod,
          notificationSchedule,
          calendarSyncSettings,
          nationalHolidays,
        },
        { includeCompleted: true }
      );
    }
    const boardToExport = boards.find((b) => b.id === selectedExportBoardId) || boards[0];
    if (!boardToExport) return '';
    return exportBoardToIcs(
      boardToExport,
      boards,
      allTasks,
      tags,
      types,
      priorities,
      undefined,
      { includeCompleted: true }
    );
  };

  const buildChronoTaskExportContent = (): string => {
    const extraCfg = {
      theme: currentTheme,
      bgTone,
      planningPeriod,
      notificationSchedule,
      calendarSyncSettings,
      nationalHolidays,
    };
    if (selectedExportBoardId === 'all') {
      return exportBoardToChronoTaskFile('all', boards, allTasks, tags, types, priorities, extraCfg);
    }
    const boardToExport = boards.find((b) => b.id === selectedExportBoardId) || boards[0];
    if (!boardToExport) return '';
    return exportBoardToChronoTaskFile(
      boardToExport,
      boards,
      allTasks,
      tags,
      types,
      priorities,
      extraCfg
    );
  };

  const getExportSlug = () => {
    const todayKey = toLocalDateKey(new Date());
    if (selectedExportBoardId === 'all') {
      return `taskings-respaldo-${todayKey}`;
    }
    const boardToExport = boards.find((b) => b.id === selectedExportBoardId);
    const slug = (boardToExport?.name || 'tablero')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    return `taskings-${slug || 'tablero'}-${todayKey}`;
  };

  const handleDownloadIcs = async (share = false) => {
    const ics = buildIcsExportContent();
    if (!ics) return;
    setExportFeedback(null);
    try {
      const result = await triggerIcsDownload(ics, `${getExportSlug()}.ics`, { share });
      if (result.success) {
        setExportFeedback({
          format: 'ics',
          message:
            result.method === 'android-downloads'
              ? `Guardado en Descargas: ${result.fileName}`
              : result.method === 'android-share' || result.method === 'web-share'
              ? `Archivo listo para compartir: ${result.fileName}`
              : `Descarga iniciada: ${result.fileName}`,
        });
      }
    } catch (err: any) {
      setExportFeedback({
        format: 'ics',
        isError: true,
        message: err?.message || 'No se pudo exportar el archivo .ics.',
      });
    }
  };

  const handleDownloadCtsk = async (share = false) => {
    const json = buildChronoTaskExportContent();
    if (!json) return;
    setExportFeedback(null);
    try {
      const result = await triggerCtskDownload(json, `${getExportSlug()}.ctsk`, { share });
      if (result.success) {
        setExportFeedback({
          format: 'ctsk',
          message:
            result.method === 'android-downloads'
              ? `Guardado en Descargas: ${result.fileName}`
              : result.method === 'android-share' || result.method === 'web-share'
              ? `Archivo listo para compartir: ${result.fileName}`
              : `Descarga iniciada: ${result.fileName}`,
        });
      }
    } catch (err: any) {
      setExportFeedback({
        format: 'ctsk',
        isError: true,
        message: err?.message || 'No se pudo exportar el archivo .ctsk.',
      });
    }
  };

  const handlePreviewExport = (format: 'ics' | 'ctsk') => {
    const content = format === 'ics' ? buildIcsExportContent() : buildChronoTaskExportContent();
    if (!content) return;
    setPreviewExportText(content);
    setPreviewExportLabel(format === 'ics' ? 'Vista previa .ics' : 'Vista previa .ctsk');
    setCopiedPreview(false);
  };

  const handleCopyPreview = async () => {
    if (!previewExportText) return;
    await navigator.clipboard.writeText(previewExportText);
    setCopiedPreview(true);
    setTimeout(() => setCopiedPreview(false), 2400);
  };

  const handleParseImport = (overrideContent?: string) => {
    const raw = (overrideContent ?? importRawInput).trim();
    setImportError(null);
    setImportSuccessMsg(null);
    if (!raw) return;
    try {
      const parsed = parseBoardFromFileContent(raw);
      if (!parsed.board && parsed.boards && parsed.boards.length > 0) {
        parsed.board = parsed.boards[0];
      }
      setParsedPackage(parsed);

      const isMulti =
        parsed.format === 'kronotask-multi-v1' ||
        (Array.isArray(parsed.boards) && parsed.boards.length > 1);

      if (isMulti) {
        setImportResolution('multi_merge');
        setImportSingleTargetBoardId(boards[0]?.id || '__new__');
        setImportNewBoardName('Calendario Importado');
      } else {
        const targetName = parsed.board?.name || 'Tablero';
        const match = boards.find(
          (b) => b.name.trim().toLowerCase() === targetName.trim().toLowerCase()
        );
        setImportResolution(match ? 'merge' : 'new_board');
        setImportNewBoardName(`${targetName} (Importado)`);
      }
    } catch (e: any) {
      setImportError(e.message || 'Archivo .ics o .ctsk no válido.');
      setParsedPackage(null);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      if (content) {
        const trimmed = content.trim();
        setImportedFileName(file.name);
        setImportRawInput(trimmed);
        setImportError(null);
        handleParseImport(trimmed);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExecuteImport = () => {
    if (!parsedPackage) return;

    const isMulti =
      parsedPackage.format === 'kronotask-multi-v1' ||
      (Array.isArray(parsedPackage.boards) && parsedPackage.boards.length > 1);

    if (isMulti && parsedPackage.boards && parsedPackage.boards.length > 0) {
      if (importResolution === 'multi_single_board') {
        onImportBoard({
          mode: 'multi_single_board',
          targetBoardId:
            importSingleTargetBoardId === '__new__' ? undefined : importSingleTargetBoardId,
          newBoardName: importNewBoardName.trim() || 'Respaldo Importado',
          board: parsedPackage.boards[0],
          boards: parsedPackage.boards,
          tasks: parsedPackage.tasks,
          tags: parsedPackage.tags,
          types: parsedPackage.types,
          priorities: parsedPackage.priorities,
          suffix: '',
        });
        setImportSuccessMsg(
          `Se consolidaron ${parsedPackage.tasks.length} tareas en un solo tablero.`
        );
      } else {
        const multiMode: ImportResolutionMode =
          importResolution === 'multi_overwrite' ? 'multi_overwrite' : 'multi_merge';
        onImportBoard({
          mode: multiMode,
          board: parsedPackage.boards[0],
          boards: parsedPackage.boards,
          tasks: parsedPackage.tasks,
          tags: parsedPackage.tags,
          types: parsedPackage.types,
          priorities: parsedPackage.priorities,
          extraConfig: parsedPackage.extraConfig,
          suffix: '',
        });
        setImportSuccessMsg(
          `Se importaron ${parsedPackage.boards.length} tableros y ${parsedPackage.tasks.length} tareas.`
        );
      }
    } else {
      const targetBoard = parsedPackage.board || (parsedPackage.boards && parsedPackage.boards[0]);
      if (!targetBoard) return;
      const matchingBoard = boards.find(
        (b) => b.name.trim().toLowerCase() === targetBoard.name.trim().toLowerCase()
      );

      onImportBoard({
        mode: importResolution,
        targetBoardId: matchingBoard?.id || boards[0]?.id,
        newBoardName: importNewBoardName.trim() || `${targetBoard.name} (Importado)`,
        board: targetBoard,
        tasks: parsedPackage.tasks,
        tags: parsedPackage.tags,
        types: parsedPackage.types,
        priorities: parsedPackage.priorities,
        suffix: importSuffix,
      });

      setImportSuccessMsg(
        `Tablero "${targetBoard.name}" importado con éxito (${parsedPackage.tasks.length} tareas).`
      );
    }

    setParsedPackage(null);
    setImportRawInput('');
    setImportedFileName('');
  };

  type SectionMeta = {
    id: SettingsTabId;
    group: 'workspace' | 'sync' | 'system';
    label: string;
    description: string;
    icon: React.FC<{ className?: string }>;
    accentClass: string;
    iconBgClass: string;
    statusText?: string;
  };

  const SECTIONS: SectionMeta[] = [
    {
      id: 'boards',
      group: 'workspace',
      label: 'Tableros',
      description: 'Crear, renombrar y definir qué tableros alimentan el Master',
      icon: FolderKanban,
      accentClass: 'text-blue-600',
      iconBgClass: 'bg-blue-500/12 text-blue-600',
      statusText: `${boards.length}`,
    },
    {
      id: 'planning',
      group: 'workspace',
      label: 'Planificación Actual',
      description: 'Horizonte temporal activo y arrastre automático de pendientes',
      icon: CalendarRange,
      accentClass: 'text-sky-600',
      iconBgClass: 'bg-sky-500/12 text-sky-600',
      statusText: planningPeriod?.enabled ? 'Activo' : undefined,
    },
    {
      id: 'holidays',
      group: 'workspace',
      label: 'Feriados Nacionales',
      description: 'Cargar y editar feriados para mover tareas al siguiente día hábil',
      icon: CalendarOff,
      accentClass: 'text-rose-600',
      iconBgClass: 'bg-rose-500/12 text-rose-600',
      statusText:
        nationalHolidays?.enabled && nationalHolidays.holidays.length > 0
          ? `${nationalHolidays.holidays.length}`
          : undefined,
    },
    {
      id: 'types',
      group: 'workspace',
      label: 'Tipos y Alertas',
      description: 'Categorías de tareas, tono predeterminado y avisos por tipo',
      icon: Layers,
      accentClass: 'text-cyan-600',
      iconBgClass: 'bg-cyan-500/12 text-cyan-600',
      statusText: `${types.length}`,
    },
    {
      id: 'priorities',
      group: 'workspace',
      label: 'Prioridades',
      description: 'Niveles de criticidad e indicadores visuales',
      icon: Flame,
      accentClass: 'text-rose-600',
      iconBgClass: 'bg-rose-500/12 text-rose-600',
      statusText: `${priorities.length}`,
    },
    {
      id: 'tags',
      group: 'workspace',
      label: 'Etiquetas',
      description: 'Etiquetas de clasificación rápida para tableros y filtros',
      icon: Tag,
      accentClass: 'text-teal-600',
      iconBgClass: 'bg-teal-500/12 text-teal-600',
      statusText: `${tags.length}`,
    },
    {
      id: 'transfer',
      group: 'sync',
      label: 'Respaldo y Exportación',
      description: 'Exportar o restaurar en formato .ics estándar, .ctsk o en la nube',
      icon: Download,
      accentClass: 'text-indigo-600',
      iconBgClass: 'bg-indigo-500/12 text-indigo-600',
    },
    {
      id: 'accounts',
      group: 'sync',
      label: 'Cuentas y Enlaces',
      description: 'Tableros compartidos en vivo, feeds .ics y Google Calendar',
      icon: RefreshCw,
      accentClass: 'text-emerald-600',
      iconBgClass: 'bg-emerald-500/12 text-emerald-600',
      statusText:
        calendarSyncSettings?.masterEnabled ||
        sharedSubscriptions.some((s) => s.enabled) ||
        sharedBoards.length > 0
          ? 'Activo'
          : undefined,
    },
    {
      id: 'theme',
      group: 'system',
      label: 'Apariencia y Tema',
      description: 'Tono de fondo anti-reflejo y densidad visual de la interfaz',
      icon: Palette,
      accentClass: 'text-violet-600',
      iconBgClass: 'bg-violet-500/12 text-violet-600',
    },
  ];

  const NAV_GROUPS: { id: SectionMeta['group']; title: string }[] = [
    { id: 'workspace', title: 'Espacio de trabajo' },
    { id: 'sync', title: 'Respaldos y cuentas' },
    { id: 'system', title: 'Sistema' },
  ];

  const currentSection = SECTIONS.find((s) => s.id === activeTab) || SECTIONS[0];
  const ActiveIcon = currentSection.icon;
  const searchQuery = settingsSearch.trim().toLowerCase();
  const filteredNavSections = searchQuery
    ? SECTIONS.filter(
        (s) =>
          s.label.toLowerCase().includes(searchQuery) ||
          s.description.toLowerCase().includes(searchQuery)
      )
    : SECTIONS;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 md:p-6 bg-slate-900/45 backdrop-blur-xs">
      <div className="bg-[#f4f5f7] md:bg-white rounded-t-[28px] sm:rounded-2xl shadow-2xl max-w-4xl w-full border border-slate-200 overflow-hidden flex flex-col md:flex-row h-[92vh] sm:h-[min(86vh,760px)] animate-in fade-in zoom-in-95 duration-150">
        {/* Desktop Left Navigation Rail */}
        <aside className="hidden md:flex md:flex-col w-64 shrink-0 border-r border-slate-200 bg-slate-50/80">
          <div className="px-5 py-4 border-b border-slate-200/80 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Settings className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 leading-tight">Ajustes Generales</h2>
              <p className="text-[11px] text-slate-500 truncate">Configuración del entorno</p>
            </div>
          </div>

          {/* Quick Search in Settings */}
          <div className="px-3 pt-3 pb-1">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={settingsSearch}
                onChange={(e) => setSettingsSearch(e.target.value)}
                placeholder="Buscar ajuste..."
                className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-blue-500 placeholder:text-slate-400 transition-all shadow-2xs"
              />
              {settingsSearch && (
                <button
                  type="button"
                  onClick={() => setSettingsSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer text-xs"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4" aria-label="Secciones de ajustes">
            {filteredNavSections.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">
                No se encontraron secciones para "{settingsSearch}"
              </div>
            ) : (
              NAV_GROUPS.map((grp) => {
                const items = filteredNavSections.filter((s) => s.group === grp.id);
                if (items.length === 0) return null;
                return (
                  <div key={grp.id} className="space-y-1">
                    <div className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {grp.title}
                    </div>
                    {items.map((sec) => {
                      const Icon = sec.icon;
                      const isSelected = activeTab === sec.id;
                      return (
                        <button
                          key={sec.id}
                          type="button"
                          onClick={() => setActiveTab(sec.id)}
                          className={`w-full min-h-[40px] px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200 font-bold'
                              : 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900 font-medium'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                isSelected ? sec.accentClass : 'text-slate-400'
                              }`}
                            />
                            <span className="text-xs truncate">{sec.label}</span>
                          </span>
                          {sec.statusText && (
                            <span
                              className={`text-[11px] tabular-nums shrink-0 ${
                                sec.statusText === 'Activo'
                                  ? 'text-emerald-700 font-semibold'
                                  : 'text-slate-400 font-medium'
                              }`}
                            >
                              {sec.statusText}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })
            )}
          </nav>
        </aside>

        {/* Mobile One UI Main Menu (Level 1) */}
        <div
          className={`${
            mobileView === 'menu' ? 'flex' : 'hidden'
          } md:hidden flex-col flex-1 min-h-0 overflow-hidden bg-[#f4f5f7]`}
        >
          {/* One UI Expressive Title Header */}
          <div className="px-5 pt-5 pb-3 flex items-start justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 leading-tight">
                Ajustes Generales
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Selecciona una categoría para configurar
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar ajustes"
              className="min-h-[44px] min-w-[44px] -mt-1 -mr-1.5 flex items-center justify-center text-slate-500 hover:text-slate-900 bg-white/80 hover:bg-white rounded-full shadow-2xs cursor-pointer shrink-0 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* One UI Pill Search */}
          <div className="px-4 pb-3 shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={settingsSearch}
                onChange={(e) => setSettingsSearch(e.target.value)}
                placeholder="Buscar ajuste..."
                className="w-full min-h-[44px] pl-10 pr-10 py-2 text-sm bg-white border border-slate-200/80 rounded-full focus:outline-none focus:ring-2 focus:ring-blue-500/30 placeholder:text-slate-400 shadow-2xs transition-all"
              />
              {settingsSearch && (
                <button
                  type="button"
                  onClick={() => setSettingsSearch('')}
                  aria-label="Limpiar búsqueda"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Grouped White Cards */}
          <div className="flex-1 overflow-y-auto px-4 pb-7 space-y-5">
            {filteredNavSections.length === 0 ? (
              <div className="p-8 bg-white rounded-[24px] text-center text-sm text-slate-500 shadow-2xs">
                No se encontraron ajustes para "{settingsSearch}"
              </div>
            ) : (
              NAV_GROUPS.map((grp) => {
                const items = filteredNavSections.filter((s) => s.group === grp.id);
                if (items.length === 0) return null;
                return (
                  <section key={grp.id} className="space-y-1.5">
                    <h3 className="px-3 text-[13px] font-semibold text-slate-500">
                      {grp.title}
                    </h3>
                    <div className="bg-white rounded-[24px] divide-y divide-slate-100 border border-slate-200/50 shadow-2xs overflow-hidden">
                      {items.map((sec) => {
                        const Icon = sec.icon;
                        return (
                          <button
                            key={sec.id}
                            type="button"
                            onClick={() => {
                              setActiveTab(sec.id);
                              setMobileView('detail');
                            }}
                            className="w-full min-h-[64px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 active:bg-slate-100 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-3.5 min-w-0 flex-1">
                              <div
                                className={`w-10 h-10 rounded-[14px] flex items-center justify-center shrink-0 ${sec.iconBgClass}`}
                              >
                                <Icon className="w-5 h-5" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-[15px] font-semibold text-slate-900 leading-snug truncate">
                                  {sec.label}
                                </div>
                                <div className="text-xs text-slate-500 truncate mt-0.5">
                                  {sec.description}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0 ml-1">
                              {sec.statusText && (
                                <span
                                  className={`text-xs font-semibold tabular-nums ${
                                    sec.statusText === 'Activo'
                                      ? 'text-emerald-600'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {sec.statusText}
                                </span>
                              )}
                              <ChevronRight className="w-4 h-4 text-slate-400" />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })
            )}
          </div>
        </div>

        {/* Main Content Column (Desktop Detail + Mobile One UI Level 2 Detail) */}
        <div
          className={`${
            mobileView === 'detail' ? 'flex' : 'hidden md:flex'
          } flex-1 flex-col min-w-0 bg-white overflow-hidden`}
        >
          {/* Mobile Detail Header with Back to Menu */}
          <div className="md:hidden flex items-center justify-between gap-2 px-2.5 py-2.5 border-b border-slate-200/80 bg-white shrink-0">
            <button
              type="button"
              onClick={() => setMobileView('menu')}
              className="min-h-[44px] px-2.5 rounded-full flex items-center gap-0.5 text-blue-600 hover:bg-blue-50 active:bg-blue-100 font-semibold text-sm cursor-pointer shrink-0 transition-colors"
            >
              <ChevronLeft className="w-5 h-5 -ml-1" />
              <span>Ajustes</span>
            </button>

            <div className="flex items-center gap-2 min-w-0 flex-1 justify-center px-1">
              <ActiveIcon className={`w-4 h-4 shrink-0 ${currentSection.accentClass}`} />
              <h3 className="text-sm font-bold text-slate-900 truncate">
                {currentSection.label}
              </h3>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar ajustes"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-full cursor-pointer shrink-0 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Desktop Section Header */}
          <div className="hidden md:flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-200/80 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">
                <ActiveIcon className={`w-4 h-4 ${currentSection.accentClass}`} />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  {currentSection.label}
                </h3>
                <p className="text-xs text-slate-500 truncate">{currentSection.description}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar ajustes"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
            {/* TAB: BOARDS */}
            {activeTab === 'boards' && (
              <div className="space-y-5">
                <form
                  onSubmit={handleCreateBoard}
                  className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">Nuevo tablero</span>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {boards.length} activos
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      placeholder="Nombre del tablero..."
                      value={newBoardName}
                      onChange={(e) => setNewBoardName(e.target.value)}
                      className="min-h-[42px] px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white focus:ring-2 focus:ring-blue-500 outline-none sm:col-span-2"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={newBoardColor}
                        onChange={(e) => setNewBoardColor(e.target.value)}
                        className="w-10 h-10 p-1 border border-slate-300 rounded-xl cursor-pointer bg-white shrink-0"
                        title="Color distintivo"
                      />
                      <button
                        type="submit"
                        disabled={!newBoardName.trim()}
                        className="flex-1 min-h-[42px] px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Crear
                      </button>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 font-medium cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={newBoardIncludeInMaster}
                      onChange={(e) => setNewBoardIncludeInMaster(e.target.checked)}
                      className="w-4 h-4 text-blue-600 rounded cursor-pointer"
                    />
                    <Star className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>Incluir sus tareas en el Tablero Master</span>
                  </label>
                </form>

                <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
                  {boards.map((b) => {
                    const isEditing = editingBoardId === b.id;
                    const boardTaskCount = allTasks.filter(
                      (t) => t.boardId === b.id || (!t.boardId && b.id === 'board-work')
                    ).length;
                    const isIncludedInMaster = b.includeInMaster !== false;

                    if (isEditing) {
                      return (
                        <form
                          key={b.id}
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!editBoardName.trim()) return;
                            onUpdateBoard?.(
                              b.id,
                              editBoardName.trim(),
                              editBoardDesc.trim(),
                              editBoardColor,
                              editBoardIncludeInMaster
                            );
                            setEditingBoardId(null);
                          }}
                          className="p-4 bg-blue-50/50 space-y-3"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-blue-950 flex items-center gap-1.5">
                              <Pencil className="w-3.5 h-3.5 text-blue-600" />
                              Editar tablero
                            </span>
                            <button
                              type="button"
                              onClick={() => setEditingBoardId(null)}
                              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              required
                              value={editBoardName}
                              onChange={(e) => setEditBoardName(e.target.value)}
                              placeholder="Nombre del tablero..."
                              className="min-h-[40px] px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white font-semibold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                              autoFocus
                            />
                            <input
                              type="text"
                              value={editBoardDesc}
                              onChange={(e) => setEditBoardDesc(e.target.value)}
                              placeholder="Descripción opcional..."
                              className="min-h-[40px] px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white text-slate-700 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                            />
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                            <div className="flex items-center gap-4 flex-wrap">
                              <label className="flex items-center gap-2 text-xs text-slate-800 font-medium cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editBoardIncludeInMaster}
                                  onChange={(e) => setEditBoardIncludeInMaster(e.target.checked)}
                                  className="w-4 h-4 text-blue-600 rounded cursor-pointer"
                                />
                                <span>Incluir en Master</span>
                              </label>
                              <label className="flex items-center gap-2 text-xs text-slate-600 font-medium">
                                <span>Color</span>
                                <input
                                  type="color"
                                  value={editBoardColor}
                                  onChange={(e) => setEditBoardColor(e.target.value)}
                                  className="w-8 h-8 rounded-lg border border-slate-300 cursor-pointer p-0.5 bg-white"
                                />
                              </label>
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingBoardId(null)}
                                className="min-h-[38px] px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-200/70 rounded-xl font-semibold cursor-pointer"
                              >
                                Cancelar
                              </button>
                              <button
                                type="submit"
                                className="min-h-[38px] px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Guardar</span>
                              </button>
                            </div>
                          </div>
                        </form>
                      );
                    }

                    return (
                      <div
                        key={b.id}
                        className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <span
                            className="w-3 h-3 rounded-full shrink-0"
                            style={{ backgroundColor: b.color }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-slate-900 truncate">{b.name}</div>
                            <div className="text-[11px] text-slate-500 truncate tabular-nums">
                              {boardTaskCount} {boardTaskCount === 1 ? 'tarea' : 'tareas'}
                              {b.description ? ` · ${b.description}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateBoard?.(
                                b.id,
                                b.name,
                                b.description || '',
                                b.color,
                                !isIncludedInMaster
                              )
                            }
                            className={`min-h-[36px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                              isIncludedInMaster
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                                : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
                            }`}
                            title="Alternar inclusión en Tablero Master"
                          >
                            <Star
                              className={`w-3 h-3 ${
                                isIncludedInMaster ? 'fill-indigo-600 text-indigo-600' : 'text-slate-400'
                              }`}
                            />
                            <span className="hidden sm:inline">
                              {isIncludedInMaster ? 'En Master' : 'Excluido'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setEditingBoardId(b.id);
                              setEditBoardName(b.name);
                              setEditBoardDesc(b.description || '');
                              setEditBoardColor(b.color);
                              setEditBoardIncludeInMaster(b.includeInMaster !== false);
                            }}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-blue-600 rounded-lg hover:bg-blue-50 cursor-pointer transition-colors"
                            title="Editar tablero"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          {boards.length > 1 && (
                            <button
                              type="button"
                              onClick={() => onDeleteBoard(b.id)}
                              className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer transition-colors"
                              title="Eliminar tablero"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB: TRANSFER (RESPALDO .ICS, .CTSK Y NUBE) */}
            {activeTab === 'transfer' && (
              <div className="space-y-5">
                {/* Sub-navigation: Exportar / Importar / Nube */}
                <div className="grid grid-cols-3 p-1 bg-slate-100 rounded-xl border border-slate-200 gap-1">
                  <button
                    type="button"
                    onClick={() => setTransferMode('export')}
                    className={`min-h-[40px] px-2.5 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      transferMode === 'export'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>Exportar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTransferMode('import')}
                    className={`min-h-[40px] px-2.5 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      transferMode === 'import'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0" />
                    <span>Importar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTransferMode('cloud')}
                    className={`min-h-[40px] px-2.5 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      transferMode === 'cloud'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                    <span>Nube ({cloudBackups.length}/4)</span>
                  </button>
                </div>

                {/* SUBVIEW: EXPORT (.ics or .ctsk ONLY) */}
                {transferMode === 'export' && (() => {
                  const scopedTasks =
                    selectedExportBoardId === 'all'
                      ? allTasks
                      : allTasks.filter(
                          (t) =>
                            t.boardId === selectedExportBoardId ||
                            (!t.boardId && selectedExportBoardId === 'board-work')
                        );
                  const doneCount = scopedTasks.filter((t) => t.status === 'done').length;
                  const activeCount = scopedTasks.length - doneCount;
                  const boardLabel =
                    selectedExportBoardId === 'all'
                      ? `Todos los tableros (${boards.length})`
                      : boards.find((b) => b.id === selectedExportBoardId)?.name || 'Tablero';

                  return (
                    <div className="space-y-4">
                      {/* Scope selector */}
                      <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-900">
                            Alcance del respaldo
                          </span>
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {activeCount} activas · {doneCount} completadas · {scopedTasks.length} total
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => setIsExportBoardPickerOpen(true)}
                          className="w-full min-h-[44px] px-3.5 py-2.5 bg-white border border-slate-300 hover:border-slate-400 rounded-xl text-xs font-bold text-slate-800 flex items-center justify-between cursor-pointer transition-colors"
                        >
                          <span className="truncate">{boardLabel}</span>
                          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 ml-2" />
                        </button>
                      </div>

                      {/* Two Format Cards: .ics and .ctsk */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* Format 1: .ics Standard */}
                        <div className="p-4 rounded-2xl border border-slate-200 bg-white flex flex-col justify-between gap-4">
                          <div className="space-y-2">
                            <div className="flex items-center gap-2.5">
                              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                                <Calendar className="w-4 h-4" />
                              </div>
                              <div>
                                <h4 className="text-xs font-bold text-slate-900">
                                  Calendario estándar (.ics)
                                </h4>
                                <p className="text-[11px] text-slate-500">
                                  Compatible con Google, Outlook y Apple
                                </p>
                              </div>
                            </div>
                            <p className="text-[11px] text-slate-600 leading-relaxed">
                              Exporta todas tus fechas, tareas activas y completadas en estándar RFC 5545 listo para abrir en cualquier calendario o restaurar en Taskings.
                            </p>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleDownloadIcs(false)}
                              className="flex-1 min-h-[42px] px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Descargar .ics</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePreviewExport('ics')}
                              className="min-h-[42px] px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors"
                            >
                              Ver
                            </button>
                          </div>
                        </div>

                        {/* Format 2: Custom .ctsk */}
                        <div className="p-4 rounded-2xl border border-slate-200 bg-white flex flex-col justify-between gap-4">
                          <div className="space-y-2">
                            <div className="flex items-center gap-2.5">
                              <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                                <FileCode2 className="w-4 h-4" />
                              </div>
                              <div>
                                <h4 className="text-xs font-bold text-slate-900">
                                  Formato personalizado (.ctsk)
                                </h4>
                                <p className="text-[11px] text-slate-500">
                                  Paquete completo nativo sin pérdidas
                                </p>
                              </div>
                            </div>
                            <p className="text-[11px] text-slate-600 leading-relaxed">
                              Guarda el respaldo integral en archivo <code className="font-mono">.ctsk</code> con tableros, tareas, prioridades, etiquetas, tonos y tema visual.
                            </p>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleDownloadCtsk(false)}
                              className="flex-1 min-h-[42px] px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Descargar .ctsk</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePreviewExport('ctsk')}
                              className="min-h-[42px] px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors"
                            >
                              Ver
                            </button>
                          </div>
                        </div>
                      </div>

                      {exportFeedback && (
                        <div
                          className={`p-3 rounded-2xl border text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${
                            exportFeedback.isError
                              ? 'bg-rose-50 border-rose-200 text-rose-800'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {exportFeedback.isError ? (
                              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                            ) : (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            )}
                            <span className="truncate">{exportFeedback.message}</span>
                          </div>
                          {!exportFeedback.isError && (
                            <button
                              type="button"
                              onClick={() =>
                                exportFeedback.format === 'ics'
                                  ? handleDownloadIcs(true)
                                  : handleDownloadCtsk(true)
                              }
                              className="min-h-[34px] px-3 py-1 bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-800 rounded-xl text-[11px] font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                              <span>Compartir / Abrir</span>
                            </button>
                          )}
                        </div>
                      )}

                      {/* Optional Preview Drawer */}
                      {previewExportText && (
                        <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-800">
                              {previewExportLabel}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={handleCopyPreview}
                                className="min-h-[34px] px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                              >
                                {copiedPreview ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                <span>{copiedPreview ? 'Copiado' : 'Copiar'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setPreviewExportText('')}
                                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                          <textarea
                            readOnly
                            rows={5}
                            value={previewExportText}
                            onClick={(e) => (e.target as HTMLTextAreaElement).select()}
                            className="w-full p-2.5 bg-slate-900 text-slate-100 font-mono text-[11px] rounded-xl border border-slate-800 outline-none resize-none"
                          />
                        </div>
                      )}

                      {/* Live Board Sharing Shortcut */}
                      {onOpenShareBoardModal && (
                        <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900">
                              Compartir tablero en vivo con otras personas
                            </div>
                            <p className="text-[11px] text-slate-500">
                              Genera un enlace en vivo o feed <code className="font-mono">.ics</code> con solo tareas pendientes.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenShareBoardModal('master');
                            }}
                            className="min-h-[40px] px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                          >
                            <Share2 className="w-3.5 h-3.5 text-blue-600" />
                            <span>Compartir en vivo</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* SUBVIEW: IMPORT (.ics or .ctsk ONLY) */}
                {transferMode === 'import' && (
                  <div className="space-y-4">
                    {importSuccessMsg && (
                      <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center gap-2 font-semibold">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>{importSuccessMsg}</span>
                      </div>
                    )}

                    {/* File Upload Drop Card */}
                    <div className="p-5 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 hover:border-indigo-400 transition-colors text-center space-y-3">
                      <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 text-indigo-600 flex items-center justify-center mx-auto">
                        <Upload className="w-5 h-5" />
                      </div>
                      <div className="space-y-1">
                        <div className="text-xs font-bold text-slate-900">
                          Selecciona un archivo <code className="font-mono">.ics</code> o{' '}
                          <code className="font-mono">.ctsk</code>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {importedFileName
                            ? `Archivo cargado: ${importedFileName}`
                            : 'Admite respaldos completos de Taskings (.ctsk) o calendarios externos estándar'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <label className="min-h-[42px] px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap transition-colors">
                          <Upload className="w-3.5 h-3.5" />
                          <span>Elegir archivo (.ics / .ctsk)</span>
                          <input
                            type="file"
                            accept=".ics,.ctsk,.chronotask,.kronotask,.json,text/calendar,application/json"
                            onChange={handleFileUpload}
                            className="hidden"
                          />
                        </label>

                        <button
                          type="button"
                          onClick={() => setShowManualPaste((prev) => !prev)}
                          className="min-h-[42px] px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors"
                        >
                          {showManualPaste ? 'Ocultar texto' : 'Pegar contenido'}
                        </button>
                      </div>
                    </div>

                    {showManualPaste && (
                      <div className="p-3.5 rounded-2xl border border-slate-200 bg-white space-y-2.5">
                        <label className="text-xs font-bold text-slate-800 block">
                          Pega el contenido <code className="font-mono">.ics</code> (BEGIN:VCALENDAR...) o JSON <code className="font-mono">.ctsk</code>
                        </label>
                        <textarea
                          rows={4}
                          placeholder="BEGIN:VCALENDAR... o { ... }"
                          value={importRawInput}
                          onChange={(e) => {
                            setImportRawInput(e.target.value);
                            setParsedPackage(null);
                            setImportError(null);
                          }}
                          className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500"
                        />
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleParseImport()}
                            disabled={!importRawInput.trim()}
                            className="min-h-[40px] px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer"
                          >
                            Analizar contenido
                          </button>
                        </div>
                      </div>
                    )}

                    {importError && (
                      <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 flex items-start gap-2 font-semibold">
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <span>{importError}</span>
                      </div>
                    )}

                    {/* Parsed Import Preview & Resolution */}
                    {parsedPackage && (() => {
                      const isMulti =
                        parsedPackage.format === 'kronotask-multi-v1' ||
                        (Array.isArray(parsedPackage.boards) && parsedPackage.boards.length > 1);
                      const detectedBoards =
                        parsedPackage.boards || (parsedPackage.board ? [parsedPackage.board] : []);

                      return (
                        <div className="p-4 rounded-2xl border border-indigo-200 bg-indigo-50/40 space-y-3.5">
                          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-indigo-200/70">
                            <div className="min-w-0">
                              <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-700">
                                {isMulti ? 'Respaldo multitableta' : 'Tablero detectado'}
                              </div>
                              <div className="text-sm font-bold text-slate-900 truncate flex items-center gap-2">
                                {isMulti ? (
                                  <span>{detectedBoards.length} tableros detectados</span>
                                ) : (
                                  <>
                                    <span
                                      className="w-3 h-3 rounded-full shrink-0"
                                      style={{ backgroundColor: detectedBoards[0]?.color || '#3b82f6' }}
                                    />
                                    <span className="truncate">{detectedBoards[0]?.name || 'Tablero'}</span>
                                  </>
                                )}
                              </div>
                            </div>
                            <span className="text-xs font-bold text-indigo-900 tabular-nums shrink-0">
                              {parsedPackage.tasks.length} tareas
                            </span>
                          </div>

                          {isMulti && (
                            <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
                              {detectedBoards.map((b) => {
                                const count = parsedPackage.tasks.filter(
                                  (t) => t.boardId === b.id || (!t.boardId && b.id === 'board-work')
                                ).length;
                                return (
                                  <span key={b.id} className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{ backgroundColor: b.color || '#3b82f6' }}
                                    />
                                    <span>{b.name}</span>
                                    <span className="text-slate-400">({count})</span>
                                  </span>
                                );
                              })}
                            </div>
                          )}

                          {isMulti ? (
                            <div className="space-y-2">
                              <span className="text-xs font-bold text-slate-800 block">
                                ¿Cómo deseas importar estos {detectedBoards.length} tableros?
                              </span>

                              <label
                                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                                  importResolution === 'multi_merge'
                                    ? 'bg-white border-emerald-600'
                                    : 'bg-white/70 border-slate-200 hover:bg-white'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name="resolution"
                                  value="multi_merge"
                                  checked={importResolution === 'multi_merge'}
                                  onChange={() => setImportResolution('multi_merge')}
                                  className="mt-0.5 accent-emerald-600"
                                />
                                <div className="text-xs">
                                  <span className="font-bold text-slate-900 block">
                                    Agregar separados por tablero ({detectedBoards.length})
                                  </span>
                                  <span className="text-[11px] text-slate-500">
                                    Conserva tus tableros actuales y añade cada tablero del respaldo por separado.
                                  </span>
                                </div>
                              </label>

                              <label
                                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                                  importResolution === 'multi_single_board'
                                    ? 'bg-white border-blue-600'
                                    : 'bg-white/70 border-slate-200 hover:bg-white'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name="resolution"
                                  value="multi_single_board"
                                  checked={importResolution === 'multi_single_board'}
                                  onChange={() => setImportResolution('multi_single_board')}
                                  className="mt-0.5 accent-blue-600"
                                />
                                <div className="text-xs flex-1 space-y-2">
                                  <div>
                                    <span className="font-bold text-slate-900 block">
                                      Poner todo en un solo tablero específico
                                    </span>
                                    <span className="text-[11px] text-slate-500">
                                      Consolida las tareas de los {detectedBoards.length} tableros en un único destino.
                                    </span>
                                  </div>
                                  {importResolution === 'multi_single_board' && (
                                    <div className="space-y-2 pt-1">
                                      <select
                                        value={importSingleTargetBoardId}
                                        onChange={(e) => setImportSingleTargetBoardId(e.target.value)}
                                        className="w-full min-h-[40px] px-2.5 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg"
                                      >
                                        {boards.map((b) => (
                                          <option key={b.id} value={b.id}>
                                            Tablero existente: {b.name}
                                          </option>
                                        ))}
                                        <option value="__new__">+ Crear tablero nuevo...</option>
                                      </select>
                                      {importSingleTargetBoardId === '__new__' && (
                                        <input
                                          type="text"
                                          value={importNewBoardName}
                                          onChange={(e) => setImportNewBoardName(e.target.value)}
                                          placeholder="Nombre del nuevo tablero..."
                                          className="w-full min-h-[40px] px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold"
                                        />
                                      )}
                                    </div>
                                  )}
                                </div>
                              </label>

                              <label
                                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                                  importResolution === 'multi_overwrite'
                                    ? 'bg-white border-rose-500'
                                    : 'bg-white/70 border-slate-200 hover:bg-white'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name="resolution"
                                  value="multi_overwrite"
                                  checked={importResolution === 'multi_overwrite'}
                                  onChange={() => setImportResolution('multi_overwrite')}
                                  className="mt-0.5 accent-rose-600"
                                />
                                <div className="text-xs">
                                  <span className="font-bold text-slate-900 block">
                                    Reemplazar todo el entorno local
                                  </span>
                                  <span className="text-[11px] text-slate-500">
                                    Sobrescribe por completo tus tableros, tareas y configuración con el respaldo.
                                  </span>
                                </div>
                              </label>
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <span className="text-xs font-bold text-slate-800 block">
                                ¿Cómo deseas importar las tareas?
                              </span>

                              <label
                                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                                  importResolution === 'overwrite'
                                    ? 'bg-white border-rose-500'
                                    : 'bg-white/70 border-slate-200 hover:bg-white'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name="resolution"
                                  value="overwrite"
                                  checked={importResolution === 'overwrite'}
                                  onChange={() => setImportResolution('overwrite')}
                                  className="mt-0.5 accent-rose-600"
                                />
                                <div className="text-xs">
                                  <span className="font-bold text-slate-900 block">
                                    Sobrescribir tablero existente
                                  </span>
                                  <span className="text-[11px] text-slate-500">
                                    Reemplaza las tareas actuales del tablero coincidente por las importadas.
                                  </span>
                                </div>
                              </label>

                              <label
                                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                                  importResolution === 'merge'
                                    ? 'bg-white border-blue-600'
                                    : 'bg-white/70 border-slate-200 hover:bg-white'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name="resolution"
                                  value="merge"
                                  checked={importResolution === 'merge'}
                                  onChange={() => setImportResolution('merge')}
                                  className="mt-0.5 accent-blue-600"
                                />
                                <div className="text-xs flex-1 space-y-1.5">
                                  <span className="font-bold text-slate-900 block">
                                    Combinar agregando un sufijo
                                  </span>
                                  <span className="text-[11px] text-slate-500 block">
                                    Conserva tus tareas actuales y añade las importadas con un sufijo:
                                  </span>
                                  {importResolution === 'merge' && (
                                    <input
                                      type="text"
                                      value={importSuffix}
                                      onChange={(e) => setImportSuffix(e.target.value)}
                                      placeholder="Sufijo, ej:  (Importado)"
                                      className="w-full min-h-[38px] px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:ring-1 focus:ring-blue-500"
                                    />
                                  )}
                                </div>
                              </label>

                              <label
                                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                                  importResolution === 'new_board'
                                    ? 'bg-white border-emerald-600'
                                    : 'bg-white/70 border-slate-200 hover:bg-white'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name="resolution"
                                  value="new_board"
                                  checked={importResolution === 'new_board'}
                                  onChange={() => setImportResolution('new_board')}
                                  className="mt-0.5 accent-emerald-600"
                                />
                                <div className="text-xs flex-1 space-y-1.5">
                                  <span className="font-bold text-slate-900 block">
                                    Crear un tablero nuevo independiente
                                  </span>
                                  <span className="text-[11px] text-slate-500 block">
                                    Crea un tablero separado con este nombre:
                                  </span>
                                  {importResolution === 'new_board' && (
                                    <input
                                      type="text"
                                      value={importNewBoardName}
                                      onChange={(e) => setImportNewBoardName(e.target.value)}
                                      placeholder="Nombre del nuevo tablero"
                                      className="w-full min-h-[38px] px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:ring-1 focus:ring-emerald-500"
                                    />
                                  )}
                                </div>
                              </label>
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={handleExecuteImport}
                            className="w-full min-h-[44px] py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                            <span>Confirmar e importar</span>
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* SUBVIEW: CLOUD PROVIDER, DRP & BACKUPS */}
                {transferMode === 'cloud' && (
                  <div className="space-y-4">
                    {/* Cloud Provider Selector & Quota Protection */}
                    <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                            <Database className="w-4 h-4 text-indigo-600 shrink-0" />
                            <span>Motor de Nube y Sincronización</span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {cloudProviderMode === 'supabase'
                              ? 'Supabase activo · Base común multi-dispositivo con filas ligeras.'
                              : cloudProviderMode === 'firebase_drp'
                              ? 'Modo DRP Firebase activo · Contingencia exclusiva del propietario.'
                              : 'Modo Solo Local activo · Cero escrituras o lecturas en la nube.'}
                          </p>
                        </div>
                        <span className="text-[11px] font-bold text-slate-700 tabular-nums shrink-0">
                          {cloudProviderMode === 'supabase'
                            ? 'Supabase'
                            : cloudProviderMode === 'firebase_drp'
                            ? 'Firebase DRP'
                            : 'Solo Local'}
                        </span>
                      </div>

                      {!supabaseConfigured && (
                        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <span>
                            Pendiente configurar las credenciales del proyecto Supabase en el entorno.
                            {isDrpOwner
                              ? ' Mientras tanto puedes usar tu modo DRP Firebase o Solo Local.'
                              : ' Mientras tanto tus datos se conservan en Modo Solo Local.'}
                          </span>
                        </div>
                      )}

                      {onSwitchCloudProvider && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <button
                            type="button"
                            disabled={!supabaseConfigured}
                            onClick={() => onSwitchCloudProvider('supabase')}
                            className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                              cloudProviderMode === 'supabase'
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            <Database className="w-3.5 h-3.5 shrink-0" />
                            <span>Supabase</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onSwitchCloudProvider('local')}
                            className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                              cloudProviderMode === 'local'
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            <HardDrive className="w-3.5 h-3.5 shrink-0" />
                            <span>Solo Local</span>
                          </button>

                          {isDrpOwner && (
                            <button
                              type="button"
                              onClick={() => onSwitchCloudProvider('firebase_drp')}
                              className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                                cloudProviderMode === 'firebase_drp'
                                  ? 'bg-amber-600 text-white border-amber-600'
                                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              <span>DRP Firebase</span>
                            </button>
                          )}
                        </div>
                      )}

                      {isDrpOwner && currentUser && (
                        <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row gap-2">
                          {onMigrateFirebaseToSupabase && (
                            <button
                              type="button"
                              disabled={!supabaseConfigured || isMigratingToSupabase}
                              onClick={onMigrateFirebaseToSupabase}
                              className="flex-1 min-h-[42px] px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100/80 disabled:opacity-45 text-indigo-900 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                            >
                              {isMigratingToSupabase ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span>
                                {isMigratingToSupabase
                                  ? 'Migrando todo...'
                                  : 'Migrar todo Firebase → Supabase'}
                              </span>
                            </button>
                          )}

                          {onBackupDrpToFirebase && (
                            <button
                              type="button"
                              disabled={isBackingUpDrp}
                              onClick={onBackupDrpToFirebase}
                              className="flex-1 min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-45 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                            >
                              {isBackingUpDrp ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <ShieldCheck className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              )}
                              <span>
                                {isBackingUpDrp
                                  ? 'Respaldando DRP...'
                                  : 'Guardar copia DRP en Firebase'}
                              </span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900">
                            Respaldos en la Nube ({cloudProviderMode === 'firebase_drp' ? 'Firebase DRP' : cloudProviderMode === 'local' ? 'Caché local' : 'Supabase'} · rotación de 4 copias)
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Cada copia guarda el estado completo. Al restaurar se reemplaza el entorno local sin fusionar.
                          </p>
                        </div>
                        {onRefreshCloudBackups && (
                          <button
                            type="button"
                            disabled={isLoadingBackups}
                            onClick={onRefreshCloudBackups}
                            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 cursor-pointer shrink-0"
                            title="Actualizar historial"
                          >
                            <RefreshCw
                              className={`w-4 h-4 ${isLoadingBackups ? 'animate-spin text-indigo-600' : ''}`}
                            />
                          </button>
                        )}
                      </div>

                      {currentUser ? (
                        <div className="space-y-3">
                          {cloudSyncStatus?.msg && (
                            <div
                              className={`p-2.5 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 ${
                                cloudSyncStatus.isError
                                  ? 'bg-rose-50 text-rose-800 border border-rose-200'
                                  : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              }`}
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                {cloudSyncStatus.isError ? (
                                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                                ) : (
                                  <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                                )}
                                <span className="truncate">{cloudSyncStatus.msg}</span>
                              </span>
                              {cloudSyncStatus.lastSyncTime && (
                                <span className="text-[11px] opacity-80 tabular-nums shrink-0">
                                  {cloudSyncStatus.lastSyncTime}
                                </span>
                              )}
                            </div>
                          )}

                          <button
                            type="button"
                            disabled={cloudSyncStatus?.loading || cloudProviderMode === 'local'}
                            onClick={onUploadCloudBackup}
                            className="w-full min-h-[44px] px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
                          >
                            <CloudUpload className="w-4 h-4" />
                            <span>
                              Subir nueva copia completa ({allTasks.length} tareas)
                            </span>
                          </button>
                        </div>
                      ) : (
                        <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-600">
                          {isKingsHubDelegated
                            ? 'Accede mediante Kings Hub para consultar y restaurar respaldos en la nube.'
                            : 'Inicia sesión con Google desde tu perfil para acceder al historial de respaldos en la nube.'}
                        </div>
                      )}
                    </div>

                    {currentUser && (
                      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                        <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
                          <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                            <History className="w-3.5 h-3.5 text-indigo-600" />
                            Historial disponible
                          </span>
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {cloudBackups.length} de 4 copias
                          </span>
                        </div>

                        {isLoadingBackups ? (
                          <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                            <RefreshCw className="w-4 h-4 animate-spin text-indigo-600" />
                            <span>Cargando respaldos...</span>
                          </div>
                        ) : cloudBackups.length === 0 ? (
                          <div className="p-6 text-center space-y-1">
                            <p className="text-xs font-bold text-slate-700">
                              No hay respaldos guardados en la nube
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Usa el botón superior para crear tu primera copia de seguridad.
                            </p>
                          </div>
                        ) : (
                          <div className="divide-y divide-slate-100">
                            {cloudBackups.map((backup, idx) => {
                              const isNewest = idx === 0;
                              const isOldest =
                                idx === cloudBackups.length - 1 && cloudBackups.length >= 4;
                              return (
                                <div key={backup.id} className="p-4 space-y-2.5">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                                        <span>
                                          {isNewest
                                            ? 'Copia #1 · Más reciente'
                                            : isOldest
                                            ? `Copia #${idx + 1} · Próxima a rotar`
                                            : `Copia #${idx + 1}`}
                                        </span>
                                        <span className="text-slate-400 font-normal">·</span>
                                        <span className="font-semibold text-slate-700">
                                          {formatBackupDate(backup.createdAt)}
                                        </span>
                                      </div>
                                      <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                                        {backup.taskCount} tareas · {backup.completedTaskCount}{' '}
                                        completadas · {backup.boardCount} tableros ·{' '}
                                        {backup.deviceInfo || 'Nube'} ·{' '}
                                        {formatRelativeTime(backup.createdAt)}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center justify-between gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setBackupToRestoreConfirm(backup)}
                                      className="min-h-[38px] px-3 py-1.5 bg-slate-100 hover:bg-indigo-50 text-slate-800 hover:text-indigo-800 border border-slate-200 hover:border-indigo-200 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                      <span>Restaurar y sobrescribir</span>
                                    </button>

                                    {onDeleteCloudBackup && (
                                      <button
                                        type="button"
                                        onClick={() => setBackupToDeleteConfirm(backup)}
                                        className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl cursor-pointer transition-colors"
                                        title="Eliminar respaldo"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TAB: ACCOUNT SYNC */}
            {activeTab === 'accounts' && (
              <AccountSyncSettingsTab
                boards={boards}
                currentUser={currentUser}
                settings={calendarSyncSettings}
                onChange={(next) => onCalendarSyncSettingsChange?.(next)}
                onRunManualSync={async (override) => {
                  if (onRunManualCalendarSync) {
                    await onRunManualCalendarSync(override);
                  }
                }}
                isSyncing={isCalendarSyncing}
                syncFeedback={calendarSyncFeedback}
                onImportLocalIcsFile={(content, fileName, targetBoardId) =>
                  onImportLocalIcsFile?.(content, fileName, targetBoardId)
                }
                onRequestIcsUrlImport={onRequestIcsUrlImport}
                onRequestIcsFileImport={onRequestIcsFileImport}
                sharedSubscriptions={sharedSubscriptions}
                onJoinShareByInput={onJoinShareByInput}
                onToggleShareSubscription={onToggleShareSubscription}
                onRemoveShareSubscription={onRemoveShareSubscription}
                onOpenShareBoardModal={onOpenShareBoardModal}
              />
            )}

            {/* TAB: NATIONAL HOLIDAYS */}
            {activeTab === 'holidays' && (
              <HolidaysSettingsTab
                config={nationalHolidays}
                allTasks={allTasks}
                boards={boards}
                onChange={(next) => onNationalHolidaysChange?.(next)}
                onRescheduleAffectedTasks={(taskIds) => onRescheduleHolidayTasks?.(taskIds) || 0}
                commitPendingBulkRef={holidaysPendingCommitRef}
              />
            )}

            {/* TAB: PLANNING PERIOD */}
            {activeTab === 'planning' && (() => {
              const currentPlan = planningPeriod || {
                enabled: false,
                startDate: '',
                endDate: '',
                name: '',
              };

              return (
                <div className="space-y-4">
                  {/* Status Banner */}
                  <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h4 className="text-xs font-bold text-slate-900">
                          Activar filtro de período de planificación
                        </h4>
                        {currentPlan.enabled && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 border border-sky-200">
                            Filtro Activo
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Enfoca el tablero en las fechas del plan actual y arrastra automáticamente pendientes de períodos previos.
                      </p>
                    </div>

                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={Boolean(currentPlan.enabled)}
                        onChange={(e) => {
                          if (!onPlanningPeriodChange) return;
                          const willEnable = e.target.checked;
                          let start = currentPlan.startDate;
                          let end = currentPlan.endDate;
                          if (willEnable && (!start || !end)) {
                            const now = new Date();
                            const startD = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
                            const endD = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
                            start = startD.toISOString();
                            end = endD.toISOString();
                          }
                          onPlanningPeriodChange({
                            ...currentPlan,
                            enabled: willEnable,
                            startDate: start,
                            endDate: end,
                          });
                        }}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-slate-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-sky-600" />
                    </label>
                  </div>

                  {/* Configuration Form */}
                  <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-4">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="block text-xs font-bold text-slate-700">
                          Nombre del plan o sprint
                        </label>
                        {currentPlan.name && (
                          <button
                            type="button"
                            onClick={() => {
                              onPlanningPeriodChange?.({
                                ...currentPlan,
                                name: '',
                              });
                            }}
                            className="text-[11px] text-slate-400 hover:text-slate-600 cursor-pointer"
                          >
                            Limpiar nombre
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={currentPlan.name || ''}
                        placeholder="Ej. Sprint Noviembre / Metas Q4"
                        onChange={(e) => {
                          onPlanningPeriodChange?.({
                            ...currentPlan,
                            name: e.target.value,
                          });
                        }}
                        className="w-full min-h-[42px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-sky-500 focus:bg-white outline-none transition-all"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                          Rangos rápidos predefinidos
                        </span>
                        {currentPlan.enabled && (
                          <button
                            type="button"
                            onClick={() => {
                              onPlanningPeriodChange?.({
                                ...currentPlan,
                                enabled: false,
                              });
                            }}
                            className="text-[11px] text-amber-700 hover:text-amber-800 font-semibold cursor-pointer"
                          >
                            Pausar filtro
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (!onPlanningPeriodChange) return;
                            const now = new Date();
                            const day = now.getDay();
                            const diffToMonday = (day === 0 ? -6 : 1) - day;
                            const monday = new Date(now);
                            monday.setDate(now.getDate() + diffToMonday);
                            monday.setHours(0, 0, 0, 0);
                            const sunday = new Date(monday);
                            sunday.setDate(monday.getDate() + 6);
                            sunday.setHours(23, 59, 59, 999);
                            onPlanningPeriodChange({
                              enabled: true,
                              startDate: monday.toISOString(),
                              endDate: sunday.toISOString(),
                              name: 'Esta Semana',
                            });
                          }}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border font-semibold cursor-pointer text-[11px] transition-all ${
                            currentPlan.name === 'Esta Semana'
                              ? 'bg-sky-50 border-sky-400 text-sky-800 ring-2 ring-sky-200'
                              : 'border-slate-200 bg-slate-50 hover:bg-sky-50 hover:border-sky-300 hover:text-sky-700 text-slate-700'
                          }`}
                        >
                          Esta Semana
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!onPlanningPeriodChange) return;
                            const now = new Date();
                            now.setHours(0, 0, 0, 0);
                            const end = new Date(now);
                            end.setDate(now.getDate() + 14);
                            end.setHours(23, 59, 59, 999);
                            onPlanningPeriodChange({
                              enabled: true,
                              startDate: now.toISOString(),
                              endDate: end.toISOString(),
                              name: 'Próximos 15 Días',
                            });
                          }}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border font-semibold cursor-pointer text-[11px] transition-all ${
                            currentPlan.name === 'Próximos 15 Días'
                              ? 'bg-sky-50 border-sky-400 text-sky-800 ring-2 ring-sky-200'
                              : 'border-slate-200 bg-slate-50 hover:bg-sky-50 hover:border-sky-300 hover:text-sky-700 text-slate-700'
                          }`}
                        >
                          Próximos 15 Días
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!onPlanningPeriodChange) return;
                            const now = new Date();
                            const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
                            const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
                            onPlanningPeriodChange({
                              enabled: true,
                              startDate: start.toISOString(),
                              endDate: end.toISOString(),
                              name: 'Este Mes',
                            });
                          }}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border font-semibold cursor-pointer text-[11px] transition-all ${
                            currentPlan.name === 'Este Mes'
                              ? 'bg-sky-50 border-sky-400 text-sky-800 ring-2 ring-sky-200'
                              : 'border-slate-200 bg-slate-50 hover:bg-sky-50 hover:border-sky-300 hover:text-sky-700 text-slate-700'
                          }`}
                        >
                          Este Mes
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!onPlanningPeriodChange) return;
                            const now = new Date();
                            const start = new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0);
                            const end = new Date(now.getFullYear(), now.getMonth() + 2, 0, 23, 59, 59);
                            onPlanningPeriodChange({
                              enabled: true,
                              startDate: start.toISOString(),
                              endDate: end.toISOString(),
                              name: 'Próximo Mes',
                            });
                          }}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border font-semibold cursor-pointer text-[11px] transition-all ${
                            currentPlan.name === 'Próximo Mes'
                              ? 'bg-sky-50 border-sky-400 text-sky-800 ring-2 ring-sky-200'
                              : 'border-slate-200 bg-slate-50 hover:bg-sky-50 hover:border-sky-300 hover:text-sky-700 text-slate-700'
                          }`}
                        >
                          Próximo Mes
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          Inicio del plan
                        </label>
                        <CustomDateTimePicker
                          value={currentPlan.startDate || new Date().toISOString()}
                          onChange={(newStart) => {
                            if (!onPlanningPeriodChange) return;
                            let end = currentPlan.endDate;
                            const startMs = new Date(newStart).getTime();
                            const endMs = end ? new Date(end).getTime() : 0;
                            if (!end || endMs <= startMs) {
                              end = new Date(startMs + 14 * 24 * 60 * 60 * 1000).toISOString();
                            }
                            onPlanningPeriodChange({
                              ...currentPlan,
                              startDate: newStart,
                              endDate: end,
                            });
                          }}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          Fin del plan
                        </label>
                        <CustomDateTimePicker
                          value={
                            currentPlan.endDate ||
                            new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString()
                          }
                          minDate={currentPlan.startDate}
                          onChange={(newEnd) => {
                            onPlanningPeriodChange?.({
                              ...currentPlan,
                              endDate: newEnd,
                            });
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  {currentPlan.startDate && currentPlan.endDate && (() => {
                    const startMs = new Date(currentPlan.startDate).getTime();
                    const endMs = new Date(currentPlan.endDate).getTime();
                    let inPeriod = 0;
                    let carriedOver = 0;
                    let archivedDone = 0;

                    allTasks.forEach((t) => {
                      const tStart = new Date(t.startDate).getTime();
                      const tEnd = new Date(t.endDate).getTime();
                      const tComp = t.completedAt ? new Date(t.completedAt).getTime() : null;

                      // En el período por fecha fin, completado o solape
                      if (
                        (tComp && tComp >= startMs && tComp <= endMs) ||
                        (tEnd >= startMs && tEnd <= endMs) ||
                        (tStart >= startMs && tStart <= endMs) ||
                        (tStart <= endMs && tEnd >= startMs)
                      ) {
                        inPeriod++;
                      } else if (t.status !== 'done' && (tStart < startMs || tEnd < startMs)) {
                        carriedOver++;
                      } else {
                        archivedDone++;
                      }
                    });

                    const totalInCurrentPlan = inPeriod + carriedOver;

                    return (
                      <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-900">
                            Balance del período actual
                          </span>
                          <span
                            className={`font-semibold ${
                              currentPlan.enabled ? 'text-sky-700' : 'text-slate-500'
                            }`}
                          >
                            {currentPlan.enabled ? 'Filtro activo' : 'Filtro pausado'}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2.5 text-center tabular-nums">
                          <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs">
                            <div className="text-lg font-black text-sky-700">{totalInCurrentPlan}</div>
                            <div className="text-[10px] font-bold text-slate-700 uppercase">En plan</div>
                            <div className="text-[10px] text-slate-400">
                              {inPeriod} activas · {carriedOver} arrastradas
                            </div>
                          </div>
                          <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs">
                            <div className="text-lg font-black text-amber-700">{carriedOver}</div>
                            <div className="text-[10px] font-bold text-slate-700 uppercase">Arrastradas</div>
                            <div className="text-[10px] text-slate-400">Pendientes previas</div>
                          </div>
                          <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs">
                            <div className="text-lg font-black text-slate-600">{archivedDone}</div>
                            <div className="text-[10px] font-bold text-slate-700 uppercase">Archivadas</div>
                            <div className="text-[10px] text-slate-400">Fuera de foco</div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              );
            })()}

            {/* TAB: TYPES & PER-TYPE NOTIFICATIONS */}
            {activeTab === 'types' && (
              <div className="space-y-4">
                <div className="p-4 bg-white rounded-2xl border border-slate-200 space-y-2.5">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <Bell className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Tono predeterminado de notificaciones</span>
                    </h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Se aplica a cualquier tipo de tarea que no tenga un tono propio configurado.
                    </p>
                  </div>
                  <ToneSelector
                    value={notificationSchedule?.defaultTone || DEFAULT_TONE_SPEC}
                    onChange={(nextTone) => {
                      onUpdateNotificationSchedule?.({
                        ...notificationSchedule,
                        defaultTone: nextTone,
                      });
                    }}
                  />
                </div>

                <form
                  onSubmit={handleCreateType}
                  className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-2.5"
                >
                  <span className="text-xs font-bold text-slate-800 block">Nuevo tipo de tarea</span>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Ej. Diseño, Backend, Reunión..."
                      value={newTypeName}
                      onChange={(e) => setNewTypeName(e.target.value)}
                      className="flex-1 min-h-[42px] px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <input
                      type="color"
                      value={newTypeColor}
                      onChange={(e) => setNewTypeColor(e.target.value)}
                      className="w-10 h-10 p-1 border border-slate-300 rounded-xl cursor-pointer bg-white shrink-0"
                    />
                    <button
                      type="submit"
                      disabled={!newTypeName.trim()}
                      className="min-h-[42px] px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap"
                    >
                      Crear
                    </button>
                  </div>
                </form>

                <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
                  {types.map((t) => {
                    const cfg: TypeNotificationConfig = t.notificationConfig || {
                      enabled: true,
                      toneMode: 'inherit_default',
                      leadMinutes: 15,
                    };
                    const isExpanded = expandedTypeNotifId === t.id;
                    const effectiveToneLabel = !cfg.enabled
                      ? 'Alertas pausadas'
                      : cfg.toneMode === 'custom' && cfg.tone
                      ? formatToneLabel(cfg.tone)
                      : `Default (${formatToneLabel(
                          notificationSchedule?.defaultTone || DEFAULT_TONE_SPEC
                        )})`;
                    const effectiveLead = cfg.leadMinutes && cfg.leadMinutes > 0 ? cfg.leadMinutes : 15;

                    const updateCfg = (patch: Partial<TypeNotificationConfig>) => {
                      onUpdateType?.(t.id, {
                        notificationConfig: {
                          ...cfg,
                          ...patch,
                        },
                      });
                    };

                    return (
                      <div key={t.id} className="p-3.5 transition-colors">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-3 h-3 rounded-full shrink-0"
                              style={{ backgroundColor: t.color }}
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900 truncate">{t.name}</div>
                              <div className="text-[11px] text-slate-500 truncate tabular-nums">
                                {effectiveToneLabel} ·{' '}
                                {cfg.enabled ? `${effectiveLead}m antes` : 'Sin aviso'}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setExpandedTypeNotifId(isExpanded ? null : t.id)}
                              className={`inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors whitespace-nowrap ${
                                isExpanded
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : cfg.enabled === false
                                  ? 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200/70'
                                  : cfg.toneMode === 'custom'
                                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {cfg.enabled === false ? (
                                <BellOff className="w-3.5 h-3.5" />
                              ) : (
                                <Bell className="w-3.5 h-3.5" />
                              )}
                              <span>{isExpanded ? 'Listo' : 'Notificación'}</span>
                            </button>

                            {types.length > 1 && (
                              <button
                                type="button"
                                onClick={() => onDeleteType(t.id)}
                                className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-rose-600 cursor-pointer rounded-lg hover:bg-rose-50"
                                title="Eliminar tipo"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="mt-3 pt-3 border-t border-slate-100 space-y-3">
                            <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                              <span className="text-xs font-semibold text-slate-800">
                                Recibir alertas para tareas "{t.name}"
                              </span>
                              <input
                                type="checkbox"
                                checked={cfg.enabled !== false}
                                onChange={(e) => updateCfg({ enabled: e.target.checked })}
                                className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                              />
                            </label>

                            {cfg.enabled !== false && (
                              <>
                                <div className="grid grid-cols-2 gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => updateCfg({ toneMode: 'inherit_default' })}
                                    className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold border text-center cursor-pointer transition-colors ${
                                      cfg.toneMode !== 'custom'
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                    }`}
                                  >
                                    Usar tono default
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateCfg({
                                        toneMode: 'custom',
                                        tone:
                                          cfg.tone ||
                                          notificationSchedule?.defaultTone ||
                                          DEFAULT_TONE_SPEC,
                                      })
                                    }
                                    className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold border text-center cursor-pointer transition-colors ${
                                      cfg.toneMode === 'custom'
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                    }`}
                                  >
                                    Tono propio
                                  </button>
                                </div>

                                {cfg.toneMode === 'custom' && (
                                  <ToneSelector
                                    compact
                                    allowSilent
                                    value={
                                      cfg.tone ||
                                      notificationSchedule?.defaultTone ||
                                      DEFAULT_TONE_SPEC
                                    }
                                    onChange={(nextTone) =>
                                      updateCfg({ toneMode: 'custom', tone: nextTone })
                                    }
                                  />
                                )}

                                <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-slate-100">
                                  <span className="text-[11px] font-semibold text-slate-600">
                                    Aviso previo al inicio:
                                  </span>
                                  <div className="flex items-center gap-1 flex-wrap">
                                    {[5, 15, 30, 60].map((mins) => (
                                      <button
                                        key={mins}
                                        type="button"
                                        onClick={() => updateCfg({ leadMinutes: mins })}
                                        className={`px-2 py-1 rounded-md text-[11px] font-bold border cursor-pointer tabular-nums ${
                                          effectiveLead === mins
                                            ? 'bg-indigo-600 text-white border-indigo-600'
                                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                        }`}
                                      >
                                        {mins}m
                                      </button>
                                    ))}
                                    <input
                                      type="number"
                                      min={1}
                                      max={240}
                                      value={effectiveLead}
                                      onChange={(e) => {
                                        const val = Math.max(
                                          1,
                                          Math.min(240, parseInt(e.target.value, 10) || 15)
                                        );
                                        updateCfg({ leadMinutes: val });
                                      }}
                                      className="w-14 px-1.5 py-1 text-[11px] font-bold text-center border border-slate-300 rounded-md bg-slate-50 text-slate-800 tabular-nums"
                                    />
                                    <span className="text-[11px] text-slate-500">min</span>
                                  </div>
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB: PRIORITIES */}
            {activeTab === 'priorities' && (
              <div className="space-y-4">
                <form
                  onSubmit={handleCreatePriority}
                  className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-2.5"
                >
                  <span className="text-xs font-bold text-slate-800 block">Nueva prioridad</span>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Ej. Crítica, Bloqueante..."
                      value={newPriorityName}
                      onChange={(e) => setNewPriorityName(e.target.value)}
                      className="flex-1 min-h-[42px] px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <input
                      type="color"
                      value={newPriorityColor}
                      onChange={(e) => setNewPriorityColor(e.target.value)}
                      className="w-10 h-10 p-1 border border-slate-300 rounded-xl cursor-pointer bg-white shrink-0"
                    />
                    <button
                      type="submit"
                      disabled={!newPriorityName.trim()}
                      className="min-h-[42px] px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap"
                    >
                      Crear
                    </button>
                  </div>
                </form>

                <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
                  {priorities.map((p) => (
                    <div
                      key={p.id}
                      className="px-4 py-3 flex items-center justify-between text-xs font-bold"
                    >
                      <div className="flex items-center gap-2.5">
                        <PriorityIcon
                          priorityId={p.id}
                          priorities={priorities}
                          className="w-4 h-4 shrink-0"
                        />
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: p.color }}
                        />
                        <span className="text-slate-900">{p.name}</span>
                      </div>
                      {priorities.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeletePriority(p.id)}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                          title="Eliminar prioridad"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB: TAGS */}
            {activeTab === 'tags' && (
              <div className="space-y-4">
                <form
                  onSubmit={handleCreateTag}
                  className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-2.5"
                >
                  <span className="text-xs font-bold text-slate-800 block">Nueva etiqueta</span>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Ej. Frontend, Bug, Sprint1..."
                      value={newTagName}
                      onChange={(e) => setNewTagName(e.target.value)}
                      className="flex-1 min-h-[42px] px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <input
                      type="color"
                      value={newTagColor}
                      onChange={(e) => setNewTagColor(e.target.value)}
                      className="w-10 h-10 p-1 border border-slate-300 rounded-xl cursor-pointer bg-white shrink-0"
                    />
                    <button
                      type="submit"
                      disabled={!newTagName.trim()}
                      className="min-h-[42px] px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap"
                    >
                      Crear
                    </button>
                  </div>
                </form>

                <div className="p-4 rounded-2xl border border-slate-200 bg-white flex flex-wrap gap-2">
                  {tags.map((t) => (
                    <div
                      key={t.id}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold"
                      style={{
                        backgroundColor: `${t.color}12`,
                        borderColor: `${t.color}38`,
                        color: t.color,
                      }}
                    >
                      <span>#{t.name}</span>
                      {tags.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteTag(t.id)}
                          className="p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                          title="Eliminar etiqueta"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB: THEME & BACKGROUND TONE */}
            {activeTab === 'theme' && (
              <div className="space-y-6">
                <div className="space-y-3">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                      Tono de fondo
                    </h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Suaviza el brillo de la pantalla para jornadas prolongadas.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <button
                      type="button"
                      onClick={() => onBgToneChange?.('cream')}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                        bgTone === 'cream'
                          ? 'border-amber-500 bg-[#faf8f2] ring-1 ring-amber-400/40'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="w-6 h-6 rounded-full bg-[#f6f5f0] border border-amber-400" />
                          {bgTone === 'cream' && (
                            <span className="w-5 h-5 rounded-full bg-amber-500 text-white flex items-center justify-center shrink-0">
                              <Check className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-bold text-slate-900">Cremita Cálido</div>
                        <p className="text-[11px] text-slate-500 leading-snug">
                          Tono arena suave anti-reflejo. Recomendado para descanso visual.
                        </p>
                      </div>
                      <div className="h-2.5 rounded-md bg-[#f0eee4] border border-amber-200/80 w-full" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onBgToneChange?.('gray')}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                        bgTone === 'gray'
                          ? 'border-slate-600 bg-[#f4f6f9] ring-1 ring-slate-400/40'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="w-6 h-6 rounded-full bg-[#eef0f3] border border-slate-400" />
                          {bgTone === 'gray' && (
                            <span className="w-5 h-5 rounded-full bg-slate-700 text-white flex items-center justify-center shrink-0">
                              <Check className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-bold text-slate-900">Gris Suave</div>
                        <p className="text-[11px] text-slate-500 leading-snug">
                          Tono neutro mate con contraste equilibrado sin resplandor.
                        </p>
                      </div>
                      <div className="h-2.5 rounded-md bg-[#e2e6eb] border border-slate-300/80 w-full" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onBgToneChange?.('white')}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                        bgTone === 'white'
                          ? 'border-blue-600 bg-white ring-1 ring-blue-400/40'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="w-6 h-6 rounded-full bg-white border border-slate-300" />
                          {bgTone === 'white' && (
                            <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0">
                              <Check className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-bold text-slate-900">Blanco Puro</div>
                        <p className="text-[11px] text-slate-500 leading-snug">
                          Superficie luminosa de alto contraste clásico.
                        </p>
                      </div>
                      <div className="h-2.5 rounded-md bg-slate-50 border border-slate-200 w-full" />
                    </button>
                  </div>
                </div>

                <div className="space-y-3 pt-4 border-t border-slate-200/80">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                      Densidad visual
                    </h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Ajusta el espaciado y tamaño general de las tarjetas y tableros.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {LIGHT_THEMES.map((theme) => {
                      const isSelected = currentTheme.id === theme.id;
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          onClick={() => onThemeChange(theme)}
                          className={`min-h-[54px] px-4 py-3 rounded-xl border text-left transition-colors flex items-center justify-between cursor-pointer ${
                            isSelected
                              ? 'border-blue-600 bg-blue-50/40'
                              : 'border-slate-200 hover:border-slate-300 bg-white'
                          }`}
                        >
                          <div>
                            <span className="text-xs font-bold text-slate-900 block">
                              {theme.name}
                            </span>
                            <span className="text-[11px] text-slate-500 capitalize">
                              Densidad {theme.density}
                            </span>
                          </div>
                          {isSelected && (
                            <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0">
                              <Check className="w-3 h-3" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Desktop Footer */}
          <div className="hidden md:flex items-center justify-end px-6 py-3 border-t border-slate-200/80 bg-slate-50/60 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (activeTab === 'holidays') {
                  holidaysPendingCommitRef.current?.();
                }
                onClose();
              }}
              className="min-h-[40px] px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold cursor-pointer transition-colors"
            >
              Listo
            </button>
          </div>
        </div>
      </div>

      {/* Pre-Restore Full Overwrite Confirmation Modal */}
      {backupToRestoreConfirm && (
        <div className="fixed inset-0 z-70 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden space-y-4 p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-amber-100 text-amber-800 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900">
                  ¿Restaurar y sobrescribir datos locales?
                </h3>
                <p className="text-xs text-slate-500">
                  Se reemplazará por completo la información de este dispositivo por el respaldo seleccionado.
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-2 text-xs">
              <div className="flex items-center justify-between text-slate-600">
                <span>Fecha:</span>
                <span className="font-bold text-slate-900 tabular-nums">
                  {formatBackupDate(backupToRestoreConfirm.createdAt)}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>Origen:</span>
                <span className="font-bold text-slate-900">
                  {backupToRestoreConfirm.deviceInfo || 'Nube'}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600 pt-1.5 border-t border-slate-200">
                <span>Contenido:</span>
                <span className="font-bold text-indigo-700 tabular-nums">
                  {backupToRestoreConfirm.taskCount} tareas · {backupToRestoreConfirm.boardCount}{' '}
                  tableros
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isRestoring}
                onClick={() => setBackupToRestoreConfirm(null)}
                className="min-h-[40px] px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isRestoring}
                onClick={async () => {
                  if (!onRestoreCloudBackup || !backupToRestoreConfirm) return;
                  setIsRestoring(true);
                  try {
                    await onRestoreCloudBackup(backupToRestoreConfirm);
                    setBackupToRestoreConfirm(null);
                  } finally {
                    setIsRestoring(false);
                  }
                }}
                className="min-h-[40px] px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              >
                {isRestoring ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Restaurando...</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Confirmar restauración</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Single Backup Confirmation Modal */}
      {backupToDeleteConfirm && (
        <div className="fixed inset-0 z-70 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-sm w-full shadow-2xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-center gap-2.5 text-rose-600">
              <Trash2 className="w-5 h-5 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900">¿Eliminar este respaldo?</h3>
            </div>
            <p className="text-xs text-slate-600">
              Se eliminará de la nube la copia del{' '}
              <strong>{formatBackupDate(backupToDeleteConfirm.createdAt)}</strong> con{' '}
              {backupToDeleteConfirm.taskCount} tareas.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isDeletingBackup}
                onClick={() => setBackupToDeleteConfirm(null)}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isDeletingBackup}
                onClick={async () => {
                  if (!onDeleteCloudBackup || !backupToDeleteConfirm) return;
                  setIsDeletingBackup(true);
                  try {
                    await onDeleteCloudBackup(backupToDeleteConfirm.id);
                    setBackupToDeleteConfirm(null);
                  } finally {
                    setIsDeletingBackup(false);
                  }
                }}
                className="min-h-[38px] px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl disabled:opacity-50 cursor-pointer"
              >
                {isDeletingBackup ? 'Eliminando...' : 'Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export Board Selection Modal Picker */}
      <OptionPickerModal
        isOpen={isExportBoardPickerOpen}
        title="Seleccionar tablero a exportar"
        subtitle="Elige todos los tableros o uno específico"
        icon={FolderKanban}
        options={[
          {
            id: 'all',
            label: `Todos los tableros (${boards.length} tableros)`,
            description: `Respaldo maestro con ${allTasks.length} tareas totales`,
          },
          ...boards.map((b) => ({
            id: b.id,
            label: b.name,
            description: `${
              allTasks.filter((t) => t.boardId === b.id || (!t.boardId && b.id === 'board-work'))
                .length
            } tareas`,
            color: b.color,
          })),
        ]}
        selectedValue={selectedExportBoardId}
        onSelect={(id) => {
          setSelectedExportBoardId(id as string);
          setPreviewExportText('');
        }}
        onClose={() => setIsExportBoardPickerOpen(false)}
      />
    </div>
  );
};
