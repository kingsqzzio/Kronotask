import {
  TaskItem,
  QuadrantConfig,
  DEFAULT_QUADRANT_CONFIG,
  NotificationScheduleConfig,
  DEFAULT_NOTIFICATION_SCHEDULE,
  BuiltInToneId,
  NotificationToneSpec,
  CustomTypeDefinition,
} from '../types';
import { getQuadrantForTask, getDistinctTasksCount } from '../utils/prioritySort';
import { getTaskCalendarDayRange } from '../utils/dateTime';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Capacitor, registerPlugin } from '@capacitor/core';

export interface InAppNotification {
  id: string;
  title: string;
  body: string;
  type: 'reminder' | 'warning' | 'overdue' | 'success' | 'info';
  timestamp: string;
  taskId?: string;
  quadrant?: 1 | 2;
  taskIds?: string[];
}

export interface BuiltInToneOption {
  id: BuiltInToneId;
  label: string;
  description: string;
}

export const BUILT_IN_TONES: BuiltInToneOption[] = [
  { id: 'crystal', label: 'Cristal Claro', description: 'Campana limpia ascendente' },
  { id: 'marimba', label: 'Marimba Suave', description: 'Acorde cálido de tres notas' },
  { id: 'focus', label: 'Pulso Enfoque', description: 'Doble pulso discreto' },
  { id: 'urgent', label: 'Alerta Ejecutiva', description: 'Tríada firme para prioridad alta' },
  { id: 'zen', label: 'Gota Zen', description: 'Resonancia armónica suave' },
];

export const DEFAULT_TONE_SPEC: NotificationToneSpec = {
  mode: 'preset',
  presetId: 'crystal',
};

export function formatToneLabel(tone?: NotificationToneSpec): string {
  if (!tone) return 'Cristal Claro';
  if (tone.mode === 'silent') return 'Silencioso';
  if (tone.mode === 'device') return tone.deviceTitle || 'Tono del teléfono';
  const match = BUILT_IN_TONES.find((t) => t.id === (tone.presetId || 'crystal'));
  return match ? match.label : 'Cristal Claro';
}

interface DeviceAudioState {
  ringerMode: 'normal' | 'vibrate' | 'silent';
  isInCall: boolean;
  isDndActive: boolean;
  notificationVolume: number;
  shouldPlaySound: boolean;
  shouldVibrate: boolean;
}

interface DeviceAudioPluginInterface {
  getAudioState(): Promise<DeviceAudioState>;
  pickNotificationTone(options?: { currentUri?: string }): Promise<{
    cancelled: boolean;
    uri?: string;
    title?: string;
  }>;
  previewTone(options: {
    mode: 'preset' | 'device' | 'silent';
    presetId?: BuiltInToneId;
    deviceUri?: string;
  }): Promise<{ played: boolean }>;
  ensureSoundChannel(options: {
    channelId: string;
    channelName: string;
    channelPrefix?: string;
    mode: 'preset' | 'device' | 'silent';
    presetId?: BuiltInToneId;
    deviceUri?: string;
  }): Promise<{ channelId: string }>;
}

const DeviceAudio = registerPlugin<DeviceAudioPluginInterface>('DeviceAudio');

async function getNativeAudioState(): Promise<DeviceAudioState> {
  if (!Capacitor.isNativePlatform()) {
    return {
      ringerMode: 'normal',
      isInCall: false,
      isDndActive: false,
      notificationVolume: 1,
      shouldPlaySound: true,
      shouldVibrate: true,
    };
  }

  try {
    return await DeviceAudio.getAudioState();
  } catch (e) {
    console.warn('DeviceAudio state check fallback:', e);
    return {
      ringerMode: 'normal',
      isInCall: false,
      isDndActive: false,
      notificationVolume: 0,
      shouldPlaySound: false,
      shouldVibrate: false,
    };
  }
}

class SoundService {
  private ctx: AudioContext | null = null;

  private initCtx() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
  }

  private playNotes(
    notes: Array<{
      freq: number;
      delay: number;
      duration: number;
      volume: number;
      waveform?: OscillatorType;
    }>
  ) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    notes.forEach(({ freq, delay, duration, volume, waveform = 'sine' }) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = waveform;
      osc.frequency.setValueAtTime(freq, now + delay);
      gain.gain.setValueAtTime(volume, now + delay);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + duration + 0.05);
    });
  }

  async playToneSpec(tone?: NotificationToneSpec) {
    const resolved = tone || DEFAULT_TONE_SPEC;
    if (resolved.mode === 'silent') return;

    try {
      if (Capacitor.isNativePlatform()) {
        const audioState = await getNativeAudioState();
        if (!audioState.shouldPlaySound) return;
      }

      this.initCtx();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }

      const preset: BuiltInToneId =
        resolved.mode === 'preset' ? resolved.presetId || 'crystal' : 'crystal';

      switch (preset) {
        case 'marimba':
          this.playNotes([
            { freq: 523.25, delay: 0, duration: 0.22, volume: 0.14, waveform: 'triangle' },
            { freq: 659.25, delay: 0.11, duration: 0.22, volume: 0.14, waveform: 'triangle' },
            { freq: 783.99, delay: 0.22, duration: 0.36, volume: 0.16, waveform: 'triangle' },
          ]);
          break;
        case 'focus':
          this.playNotes([
            { freq: 660, delay: 0, duration: 0.15, volume: 0.14, waveform: 'sine' },
            { freq: 660, delay: 0.22, duration: 0.28, volume: 0.16, waveform: 'sine' },
          ]);
          break;
        case 'urgent':
          this.playNotes([
            { freq: 987.77, delay: 0, duration: 0.14, volume: 0.13, waveform: 'triangle' },
            { freq: 1318.51, delay: 0.15, duration: 0.14, volume: 0.14, waveform: 'triangle' },
            { freq: 1567.98, delay: 0.3, duration: 0.32, volume: 0.16, waveform: 'triangle' },
          ]);
          break;
        case 'zen':
          this.playNotes([
            { freq: 432, delay: 0, duration: 0.55, volume: 0.15, waveform: 'sine' },
            { freq: 648, delay: 0.18, duration: 0.55, volume: 0.11, waveform: 'sine' },
          ]);
          break;
        case 'crystal':
        default:
          this.playNotes([
            { freq: 880, delay: 0, duration: 0.28, volume: 0.14, waveform: 'sine' },
            { freq: 1318.5, delay: 0.09, duration: 0.45, volume: 0.16, waveform: 'sine' },
          ]);
          break;
      }
    } catch (e) {
      console.warn('Tone spec play error:', e);
    }
  }

  async playChime(type: 'reminder' | 'overdue' | 'complete' | 'click') {
    try {
      if (Capacitor.isNativePlatform()) {
        const audioState = await getNativeAudioState();
        if (!audioState.shouldPlaySound) {
          return;
        }
      }

      this.initCtx();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }

      if (type === 'complete') {
        this.playNotes([
          { freq: 523.25, delay: 0, duration: 0.4, volume: 0.12, waveform: 'triangle' },
          { freq: 659.25, delay: 0.08, duration: 0.4, volume: 0.12, waveform: 'triangle' },
          { freq: 783.99, delay: 0.16, duration: 0.4, volume: 0.12, waveform: 'triangle' },
          { freq: 1046.5, delay: 0.24, duration: 0.4, volume: 0.12, waveform: 'triangle' },
        ]);
      } else if (type === 'overdue') {
        this.playNotes([
          { freq: 440, delay: 0, duration: 0.35, volume: 0.15, waveform: 'sawtooth' },
          { freq: 370, delay: 0.15, duration: 0.35, volume: 0.15, waveform: 'sawtooth' },
        ]);
      } else if (type === 'reminder') {
        await this.playToneSpec(DEFAULT_TONE_SPEC);
      }
    } catch (e) {
      console.warn('Audio play error:', e);
    }
  }
}

export const soundService = new SoundService();

export async function previewNotificationTone(tone: NotificationToneSpec): Promise<void> {
  if (tone.mode === 'silent') return;
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await DeviceAudio.previewTone({
        mode: tone.mode,
        presetId: tone.presetId || 'crystal',
        deviceUri: tone.deviceUri,
      });
      if (res?.played) return;
    } catch (e) {
      console.warn('Native previewTone fallback to Web Audio:', e);
    }
  }
  await soundService.playToneSpec(tone);
}

export async function pickAndroidDeviceTone(currentUri?: string): Promise<{
  cancelled: boolean;
  uri?: string;
  title?: string;
}> {
  if (!Capacitor.isNativePlatform()) {
    return { cancelled: true };
  }
  try {
    return await DeviceAudio.pickNotificationTone({ currentUri });
  } catch (e) {
    console.warn('pickAndroidDeviceTone failed:', e);
    return { cancelled: true };
  }
}

let isChannelCreated = false;
const ensuredCustomChannelIds = new Set<string>();

const ALERT_CHANNEL_ID = 'kronotask_alerts_v2';
const SILENT_CHANNEL_ID = 'kronotask_alerts_silent';
export const TASK_TIME_ACTION_TYPE_ID = 'CHRONOTASK_TASK_TIME_ACTIONS';
export const QUADRANT_SUMMARY_ACTION_TYPE_ID = 'CHRONOTASK_SUMMARY_ACTIONS';

function hashShort(input: string): string {
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = (h * 33) ^ input.charCodeAt(i);
  }
  return Math.abs(h >>> 0).toString(36).slice(0, 6);
}

function slugifyChannelPart(raw: string): string {
  return (raw || 'tipo')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 14) || 'tipo';
}

export function findTaskTypeDefinition(
  taskType: string | undefined,
  customTypes: CustomTypeDefinition[] = []
): CustomTypeDefinition | undefined {
  if (!taskType || customTypes.length === 0) return undefined;
  const lower = taskType.trim().toLowerCase();
  return (
    customTypes.find((t) => t.id === taskType) ||
    customTypes.find((t) => t.id.toLowerCase() === lower || t.name.trim().toLowerCase() === lower)
  );
}

export type ResolvedToneSource = 'task_muted' | 'task_custom' | 'type_muted' | 'type' | 'default';

export function resolveTaskNotificationSettings(
  task: TaskItem,
  customTypes: CustomTypeDefinition[] = [],
  scheduleConfig: NotificationScheduleConfig = DEFAULT_NOTIFICATION_SCHEDULE
): {
  enabled: boolean;
  tone: NotificationToneSpec;
  leadMinutes: number;
  typeDef?: CustomTypeDefinition;
  source: ResolvedToneSource;
} {
  const typeDef = findTaskTypeDefinition(task.type, customTypes);
  const defaultTone = scheduleConfig.defaultTone || DEFAULT_TONE_SPEC;
  const typeCfg = typeDef?.notificationConfig;
  const leadMinutes =
    typeCfg && typeof typeCfg.leadMinutes === 'number' && Number.isFinite(typeCfg.leadMinutes) && typeCfg.leadMinutes > 0
      ? Math.round(typeCfg.leadMinutes)
      : 15;

  const taskCfg = task.notificationConfig;

  // 1. Task explicitly muted overrides everything for this task
  if (taskCfg?.enabled === false) {
    return {
      enabled: false,
      tone: { mode: 'silent' },
      leadMinutes,
      typeDef,
      source: 'task_muted',
    };
  }

  // 2. Task explicitly defines a custom tone
  if (taskCfg?.toneMode === 'custom' && taskCfg.tone) {
    return {
      enabled: true,
      tone: taskCfg.tone,
      leadMinutes,
      typeDef,
      source: 'task_custom',
    };
  }

  // 3. Fallback to Task Type config (if present) or Global default
  if (!typeCfg) {
    return {
      enabled: true,
      tone: defaultTone,
      leadMinutes,
      typeDef,
      source: 'default',
    };
  }

  if (typeCfg.enabled === false) {
    return {
      enabled: false,
      tone: defaultTone,
      leadMinutes,
      typeDef,
      source: 'type_muted',
    };
  }

  const isTypeCustom = typeCfg.toneMode === 'custom' && Boolean(typeCfg.tone);
  return {
    enabled: true,
    tone: isTypeCustom && typeCfg.tone ? typeCfg.tone : defaultTone,
    leadMinutes,
    typeDef,
    source: isTypeCustom ? 'type' : 'default',
  };
}

function getChannelSpecForTone(
  tone: NotificationToneSpec,
  typeDef?: CustomTypeDefinition,
  isTaskCustom: boolean = false
): { channelId: string; channelPrefix?: string; channelName: string } {
  if (tone.mode === 'silent') {
    return {
      channelId: SILENT_CHANNEL_ID,
      channelName: 'Recordatorios Silenciosos Taskings',
    };
  }

  const signature = `${tone.mode}|${tone.presetId || 'crystal'}|${tone.deviceUri || ''}`;
  const hash = hashShort(signature);

  if (isTaskCustom) {
    // Per-sound deterministic channel without prefix deletion so unrelated tasks keep their channels
    return {
      channelId: `kronotask_s_${hash}`,
      channelName: `Taskings · ${formatToneLabel(tone)}`,
    };
  }

  if (typeDef && typeDef.notificationConfig?.toneMode === 'custom') {
    const slug = slugifyChannelPart(typeDef.id || typeDef.name);
    const channelPrefix = `kronotask_t_${slug}_`;
    return {
      channelId: `${channelPrefix}${hash}`,
      channelPrefix,
      channelName: `Taskings · ${typeDef.name}`,
    };
  }

  const channelPrefix = 'kronotask_def_';
  return {
    channelId: `${channelPrefix}${hash}`,
    channelPrefix,
    channelName: 'Recordatorios Taskings',
  };
}

async function ensureAndroidChannelForTone(
  tone: NotificationToneSpec = DEFAULT_TONE_SPEC,
  typeDef?: CustomTypeDefinition,
  isTaskCustom: boolean = false
): Promise<string> {
  if (!Capacitor.isNativePlatform()) return ALERT_CHANNEL_ID;
  if (tone.mode === 'silent') return SILENT_CHANNEL_ID;

  const spec = getChannelSpecForTone(tone, typeDef, isTaskCustom);
  if (ensuredCustomChannelIds.has(spec.channelId)) {
    return spec.channelId;
  }

  try {
    await DeviceAudio.ensureSoundChannel({
      channelId: spec.channelId,
      channelName: spec.channelName,
      channelPrefix: spec.channelPrefix,
      mode: tone.mode,
      presetId: tone.presetId || 'crystal',
      deviceUri: tone.deviceUri,
    });
    ensuredCustomChannelIds.add(spec.channelId);
    return spec.channelId;
  } catch (e) {
    console.warn('ensureSoundChannel fallback to default channel:', e);
    return ALERT_CHANNEL_ID;
  }
}

let areActionTypesRegistered = false;

async function ensureActionTypesRegistered() {
  if (!Capacitor.isNativePlatform() || areActionTypesRegistered) return;
  try {
    await LocalNotifications.registerActionTypes({
      types: [
        {
          id: TASK_TIME_ACTION_TYPE_ID,
          actions: [
            { id: 'extend_15m', title: '+15 min', foreground: false },
            { id: 'extend_1h', title: '+1 hora', foreground: false },
            { id: 'extend_1d', title: '+1 día', foreground: false },
          ],
        },
        {
          id: QUADRANT_SUMMARY_ACTION_TYPE_ID,
          actions: [
            { id: 'unwrap_quadrant', title: 'Separar alertas', foreground: false },
          ],
        },
      ],
    });
    areActionTypesRegistered = true;
  } catch (e) {
    console.warn('Could not register notification action types:', e);
  }
}

async function setupAndroidNotificationChannel(
  scheduleConfig?: NotificationScheduleConfig,
  customTypes: CustomTypeDefinition[] = [],
  tasks: TaskItem[] = []
) {
  if (Capacitor.isNativePlatform()) {
    await ensureActionTypesRegistered();
    if (!isChannelCreated) {
      try {
        await LocalNotifications.deleteChannel({ id: 'kronotask_alerts' }).catch(() => {});
        await LocalNotifications.createChannel({
          id: ALERT_CHANNEL_ID,
          name: 'Recordatorios Taskings',
          description: 'Alertas de vencimiento y avisos de entrega',
          importance: 4,
          visibility: 1,
          vibration: true,
        });
        await LocalNotifications.createChannel({
          id: SILENT_CHANNEL_ID,
          name: 'Recordatorios Silenciosos Taskings',
          description: 'Avisos discretos sin sonido durante llamadas o modo silencio',
          importance: 2,
          visibility: 1,
          vibration: false,
        });
        isChannelCreated = true;
      } catch (e) {
        console.warn('Could not register Android notification channel:', e);
      }
    }

    const defaultTone = scheduleConfig?.defaultTone || DEFAULT_TONE_SPEC;
    await ensureAndroidChannelForTone(defaultTone);
    for (const typeDef of customTypes) {
      if (typeDef.notificationConfig?.enabled !== false && typeDef.notificationConfig?.toneMode === 'custom') {
        const typeTone = typeDef.notificationConfig.tone || defaultTone;
        await ensureAndroidChannelForTone(typeTone, typeDef);
      }
    }

    const registeredTaskSoundSigs = new Set<string>();
    for (const task of tasks) {
      if (
        task.status !== 'done' &&
        task.notificationConfig?.enabled !== false &&
        task.notificationConfig?.toneMode === 'custom' &&
        task.notificationConfig.tone &&
        task.notificationConfig.tone.mode !== 'silent'
      ) {
        const t = task.notificationConfig.tone;
        const sig = `${t.mode}|${t.presetId || 'crystal'}|${t.deviceUri || ''}`;
        if (!registeredTaskSoundSigs.has(sig)) {
          registeredTaskSoundSigs.add(sig);
          await ensureAndroidChannelForTone(t, undefined, true);
        }
      }
    }
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await LocalNotifications.requestPermissions();
      await setupAndroidNotificationChannel();
      return res.display === 'granted' ? 'granted' : 'denied';
    } catch (e) {
      console.warn('Error requesting native permissions:', e);
    }
  }

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'denied';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  return await Notification.requestPermission();
}

let notificationIdTracker = 1000;

export interface PushNotificationOptions extends NotificationOptions {
  largeBody?: string;
  summaryText?: string;
  taskId?: string;
  actionTypeId?: string;
  extra?: Record<string, any>;
  notificationId?: number;
  iconColor?: string;
  tone?: NotificationToneSpec;
  typeDef?: CustomTypeDefinition;
  isTaskCustom?: boolean;
  channelId?: string;
}

export async function sendPushNotification(title: string, options?: PushNotificationOptions) {
  // If running in Capacitor Android, trigger native OS notification
  if (Capacitor.isNativePlatform()) {
    try {
      await setupAndroidNotificationChannel();
      const audioState = await getNativeAudioState();
      const useSilentChannel =
        audioState.isInCall ||
        audioState.ringerMode === 'silent' ||
        audioState.isDndActive ||
        options?.tone?.mode === 'silent';

      const targetChannelId = useSilentChannel
        ? SILENT_CHANNEL_ID
        : options?.channelId
        ? options.channelId
        : await ensureAndroidChannelForTone(
            options?.tone || DEFAULT_TONE_SPEC,
            options?.typeDef,
            options?.isTaskCustom
          );

      notificationIdTracker = (notificationIdTracker + 1) % 999999;
      const notifId =
        typeof options?.notificationId === 'number'
          ? options.notificationId
          : Math.floor(Date.now() % 100000) + notificationIdTracker;
      const resolvedActionType =
        options?.actionTypeId || (options?.taskId ? TASK_TIME_ACTION_TYPE_ID : undefined);
      const resolvedExtra =
        options?.extra || (options?.taskId ? { taskId: options.taskId } : undefined);

      await LocalNotifications.schedule({
        notifications: [
          {
            id: notifId,
            title,
            body: options?.body || '',
            largeBody: options?.largeBody,
            summaryText: options?.summaryText,
            channelId: targetChannelId,
            smallIcon: 'ic_stat_kronotask',
            iconColor: options?.iconColor || '#2563eb',
            actionTypeId: resolvedActionType,
            extra: resolvedExtra,
            schedule: { at: new Date(Date.now() + 150), allowWhileIdle: true },
          },
        ],
      });
      return;
    } catch (e) {
      console.warn('Capacitor LocalNotification failed, falling back to web:', e);
    }
  }

  // Web Notification fallback
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    const iconPath = `${(import.meta as any).env?.BASE_URL || '/chronotask/'}icon-192.png`;
    const notifOptions: NotificationOptions = {
      icon: iconPath,
      badge: iconPath,
      body: options?.largeBody || options?.body,
      ...options,
    };
    try {
      new Notification(title, notifOptions);
    } catch {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker
          .getRegistration()
          .then((reg) => reg?.showNotification(title, notifOptions))
          .catch((err) => console.warn('ServiceWorker notification fallback error:', err));
      }
    }
  }
}

const NOTIFIED_CACHE_STORAGE_KEY = 'kronotask_notified_cache_v1';
const MAX_NOTIFIED_CACHE_ENTRIES = 350;

function loadNotifiedCache(): Set<string> {
  try {
    if (typeof localStorage === 'undefined') return new Set<string>();
    const raw = localStorage.getItem(NOTIFIED_CACHE_STORAGE_KEY);
    if (!raw) return new Set<string>();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set<string>(parsed.filter((k): k is string => typeof k === 'string'));
    }
  } catch {
    // ignore storage errors
  }
  return new Set<string>();
}

const notifiedEventsCache = loadNotifiedCache();
const FOUR_DAYS_MS = 4 * 24 * 60 * 60 * 1000;

function persistNotifiedCache() {
  try {
    if (typeof localStorage === 'undefined') return;
    const arr = Array.from(notifiedEventsCache);
    const trimmed = arr.length > MAX_NOTIFIED_CACHE_ENTRIES
      ? arr.slice(arr.length - MAX_NOTIFIED_CACHE_ENTRIES)
      : arr;
    if (trimmed.length !== arr.length) {
      notifiedEventsCache.clear();
      trimmed.forEach((k) => notifiedEventsCache.add(k));
    }
    localStorage.setItem(NOTIFIED_CACHE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore quota errors
  }
}

function markNotified(key: string) {
  notifiedEventsCache.add(key);
  persistNotifiedCache();
}

export function cancelDeliveredNotificationsForTasks(taskIds: string[]) {
  if (!Capacitor.isNativePlatform() || taskIds.length === 0) return;
  const targetSet = new Set(taskIds);
  void LocalNotifications.getDeliveredNotifications()
    .then(({ notifications }) => {
      const matching = notifications.filter((n) => {
        const extraTaskId = (n.extra as { taskId?: string } | undefined)?.taskId;
        return Boolean(extraTaskId && targetSet.has(extraTaskId));
      });
      if (matching.length > 0) {
        return LocalNotifications.removeDeliveredNotifications({ notifications: matching });
      }
      return undefined;
    })
    .catch(() => {
      // ignore if native notification tray cannot be queried
    });
}

export function clearTaskNotificationCache(taskId: string) {
  const keysToDelete: string[] = [];
  notifiedEventsCache.forEach((key) => {
    if (
      key === `overdue-${taskId}` ||
      key.startsWith(`overdue-${taskId}-`) ||
      key === `imminent-${taskId}` ||
      key.startsWith(`imminent-${taskId}-`) ||
      key === `start-exact-${taskId}` ||
      key.startsWith(`start-exact-${taskId}-`) ||
      key.startsWith(`rem-start-${taskId}-`) ||
      key.startsWith(`rem-end-${taskId}-`) ||
      key.startsWith(`unstarted-${taskId}-`) ||
      key.startsWith(`reactivate-${taskId}-`)
    ) {
      keysToDelete.push(key);
    }
  });
  if (keysToDelete.length > 0) {
    keysToDelete.forEach((k) => notifiedEventsCache.delete(k));
    persistNotifiedCache();
  }
  cancelDeliveredNotificationsForTasks([taskId]);
}

export function registerNotificationActionListener(handlers: {
  onExtendTaskTime: (taskId: string, minutesToAdd: number) => void;
  onOpenTask?: (taskId: string) => void;
  onListQuadrantSummary?: (quadrant: 1 | 2, taskIds: string[]) => void;
  onUnwrapQuadrantSummary?: (quadrant: 1 | 2, taskIds: string[]) => void;
  getTasks?: () => TaskItem[];
  getQuadrantConfig?: () => QuadrantConfig;
}): () => void {
  if (!Capacitor.isNativePlatform()) {
    return () => {};
  }

  let isDisposed = false;
  let listenerHandle: { remove: () => Promise<void> } | null = null;

  ensureActionTypesRegistered().then(async () => {
    if (isDisposed) return;
    try {
      const handle = await LocalNotifications.addListener(
        'localNotificationActionPerformed',
        async (event) => {
          const extra = event.notification?.extra as
            | {
                taskId?: string;
                briefingQuadrant?: 1 | 2;
                taskIds?: string[];
                briefingStage?: 'compiled' | 'listed';
              }
            | undefined;
          const notifId = event.notification?.id;

          if (extra?.briefingQuadrant === 1 || extra?.briefingQuadrant === 2) {
            const quadrant = extra.briefingQuadrant;
            const taskIds = Array.isArray(extra.taskIds) ? extra.taskIds : [];

            if (typeof notifId === 'number') {
              await LocalNotifications.removeDeliveredNotificationsById({ ids: [notifId] }).catch(() => {});
            }

            if (event.actionId === 'unwrap_quadrant' || extra.briefingStage === 'listed') {
              if (handlers.getTasks) {
                await unwrapQuadrantToOSNotifications(
                  quadrant,
                  taskIds,
                  handlers.getTasks(),
                  handlers.getQuadrantConfig ? handlers.getQuadrantConfig() : DEFAULT_QUADRANT_CONFIG
                );
              }
              handlers.onUnwrapQuadrantSummary?.(quadrant, taskIds);
            } else {
              // First tap on compiled summary: expand into listed state & wait for 2nd tap or "Separar alertas"
              const currentTasks = handlers.getTasks ? handlers.getTasks() : [];
              const qConfig = handlers.getQuadrantConfig
                ? handlers.getQuadrantConfig()
                : DEFAULT_QUADRANT_CONFIG;
              const summaries = buildQuadrantSummaries(currentTasks, qConfig, Date.now());
              const targetSummary = quadrant === 1 ? summaries.q1 : summaries.q2;
              if (targetSummary) {
                await sendPushNotification(targetSummary.title, {
                  notificationId: 900 + quadrant,
                  body: `Lista desplegada (${targetSummary.tasks.length}). Toca otra vez para separar en alertas individuales.`,
                  largeBody: targetSummary.largeBody,
                  summaryText: `${targetSummary.summaryText} · Listado`,
                  actionTypeId: QUADRANT_SUMMARY_ACTION_TYPE_ID,
                  iconColor: quadrant === 1 ? '#dc2626' : '#d97706',
                  extra: {
                    briefingQuadrant: quadrant,
                    taskIds: targetSummary.taskIds,
                    briefingStage: 'listed',
                  },
                });
              }
              handlers.onListQuadrantSummary?.(quadrant, taskIds);
            }
            return;
          }

          const taskId = extra?.taskId;
          if (!taskId) return;

          if (event.actionId === 'extend_15m') {
            handlers.onExtendTaskTime(taskId, 15);
          } else if (event.actionId === 'extend_1h') {
            handlers.onExtendTaskTime(taskId, 60);
          } else if (event.actionId === 'extend_1d') {
            handlers.onExtendTaskTime(taskId, 24 * 60);
          } else if (event.actionId === 'tap' && handlers.onOpenTask) {
            handlers.onOpenTask(taskId);
          }

          if (typeof notifId === 'number') {
            LocalNotifications.removeDeliveredNotificationsById({ ids: [notifId] }).catch(() => {});
          }
        }
      );
      if (isDisposed) {
        await handle.remove();
      } else {
        listenerHandle = handle;
      }
    } catch (e) {
      console.warn('Could not attach localNotificationActionPerformed listener:', e);
    }
  });

  return () => {
    isDisposed = true;
    if (listenerHandle) {
      listenerHandle.remove().catch(() => {});
    }
  };
}

function formatTime(isoString: string): string {
  try {
    const d = new Date(isoString);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch (e) {
    return isoString;
  }
}

function buildTaskBody(task: TaskItem, extraInfo?: string): string {
  const base = task.isAllDay
    ? '📅 Todo el día'
    : `⏰ Inicio: ${formatTime(task.startDate)} - Fin: ${formatTime(task.endDate)}`;
  return extraInfo ? `${base}\n${extraInfo}` : base;
}

const LAST_BRIEFING_DATE_KEY = 'kronotask_last_briefing_date_v1';

function getLocalDateKey(ms: number = Date.now()): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseScheduleTime(timeStr: string): { hour: number; minute: number } {
  const [hRaw, mRaw] = String(timeStr || '09:00').split(':');
  const h = Number.parseInt(hRaw, 10);
  const m = Number.parseInt(mRaw, 10);
  return {
    hour: Number.isFinite(h) && h >= 0 && h <= 23 ? h : 9,
    minute: Number.isFinite(m) && m >= 0 && m <= 59 ? m : 0,
  };
}

function formatDueCompact(isoString: string, referenceMs: number): string {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return isoString;
    const ref = new Date(referenceMs);
    const sameDay =
      d.getFullYear() === ref.getFullYear() &&
      d.getMonth() === ref.getMonth() &&
      d.getDate() === ref.getDate();

    const hhmm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (sameDay) {
      return `Hoy ${hhmm}`;
    }

    const dayNames = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    return `${dayNames[d.getDay()]} ${dd}/${mm} ${hhmm}`;
  } catch {
    return isoString;
  }
}

export interface QuadrantSummaryPayload {
  quadrant: 1 | 2;
  tasks: TaskItem[];
  taskIds: string[];
  title: string;
  shortBody: string;
  largeBody: string;
  summaryText: string;
}

export interface QuadrantBriefing {
  q1Tasks: TaskItem[];
  q2Tasks: TaskItem[];
  q1Summary: QuadrantSummaryPayload | null;
  q2Summary: QuadrantSummaryPayload | null;
  title: string;
  shortBody: string;
  largeBody: string;
  summaryText: string;
}

export function buildQuadrantSummaries(
  tasks: TaskItem[],
  quadrantConfig: QuadrantConfig = DEFAULT_QUADRANT_CONFIG,
  referenceMs: number = Date.now()
): { q1: QuadrantSummaryPayload | null; q2: QuadrantSummaryPayload | null } {
  const activeTasks = tasks.filter((t) => t && t.status !== 'done');

  const q1RawTasks = activeTasks
    .filter((t) => getQuadrantForTask(t, referenceMs, quadrantConfig) === 1)
    .sort((a, b) => new Date(a.endDate).getTime() - new Date(b.endDate).getTime());

  const q2RawTasks = activeTasks
    .filter((t) => getQuadrantForTask(t, referenceMs, quadrantConfig) === 2)
    .sort((a, b) => new Date(a.endDate).getTime() - new Date(b.endDate).getTime());

  const q1Tasks = getDistinctTasksCount(q1RawTasks).distinctTasks;
  const q2Tasks = getDistinctTasksCount(q2RawTasks).distinctTasks;

  const q1: QuadrantSummaryPayload | null =
    q1Tasks.length > 0
      ? (() => {
          const lines = q1Tasks.map((t) => {
            const endMs = new Date(t.endDate).getTime();
            const dueStr = formatDueCompact(t.endDate, referenceMs);
            const overdueTag = !isNaN(endMs) && referenceMs >= endMs ? 'VENCIDA · ' : '';
            return `• [${overdueTag}${dueStr}] ${t.title}`;
          });
          const firstDue = formatDueCompact(q1Tasks[0].endDate, referenceMs);
          return {
            quadrant: 1,
            tasks: q1Tasks,
            taskIds: q1Tasks.map((t) => t.id),
            title: `🔥 Q1 Vencidas/En proceso · ${q1Tasks.length} tarea${q1Tasks.length === 1 ? '' : 's'}`,
            shortBody: `${q1Tasks[0].title} (${firstDue})${
              q1Tasks.length > 1 ? ` +${q1Tasks.length - 1} más` : ''
            }`,
            largeBody: `${lines.join('\n')}\n\nToca otra vez o pulsa "Separar alertas" para desagruparlas.`,
            summaryText: `Q1 · ${q1Tasks.length} distinta${q1Tasks.length === 1 ? '' : 's'}`,
          };
        })()
      : null;

  const q2: QuadrantSummaryPayload | null =
    q2Tasks.length > 0
      ? (() => {
          const lines = q2Tasks.map(
            (t) => `• ${formatDueCompact(t.startDate, referenceMs)} (Inicio) · ${t.title}`
          );
          const firstDue = formatDueCompact(q2Tasks[0].startDate, referenceMs);
          return {
            quadrant: 2,
            tasks: q2Tasks,
            taskIds: q2Tasks.map((t) => t.id),
            title: `⚡ Q2 Inician pronto · ${q2Tasks.length} tarea${q2Tasks.length === 1 ? '' : 's'}`,
            shortBody: `${q2Tasks[0].title} (${firstDue})${
              q2Tasks.length > 1 ? ` +${q2Tasks.length - 1} más` : ''
            }`,
            largeBody: `${lines.join('\n')}\n\nToca otra vez o pulsa "Separar alertas" para desagruparlas.`,
            summaryText: `Q2 · ${q2Tasks.length} distinta${q2Tasks.length === 1 ? '' : 's'}`,
          };
        })()
      : null;

  return { q1, q2 };
}

/**
 * Unwraps a Q1 or Q2 summary notification into individual actionable OS notifications
 * (each with +15m, +1h, +1d buttons so the user can dismiss unwanted ones and act on kept ones).
 */
export async function unwrapQuadrantToOSNotifications(
  quadrant: 1 | 2,
  taskIds: string[],
  allTasks: TaskItem[],
  quadrantConfig: QuadrantConfig = DEFAULT_QUADRANT_CONFIG
): Promise<TaskItem[]> {
  const now = Date.now();
  const activeById = new Map(
    allTasks.filter((t) => t && t.status !== 'done').map((t) => [t.id, t])
  );

  let targetTasks = taskIds
    .map((id) => activeById.get(id))
    .filter((t): t is TaskItem => Boolean(t));

  if (targetTasks.length === 0) {
    const summaries = buildQuadrantSummaries(allTasks, quadrantConfig, now);
    targetTasks = (quadrant === 1 ? summaries.q1?.tasks : summaries.q2?.tasks) || [];
  }

  if (targetTasks.length === 0) return [];

  if (Capacitor.isNativePlatform()) {
    try {
      await setupAndroidNotificationChannel();
      const audioState = await getNativeAudioState();
      const useSilentChannel =
        audioState.isInCall || audioState.ringerMode === 'silent' || audioState.isDndActive;

      const baseId = 50000 + quadrant * 1000 + Math.floor((now / 1000) % 500);
      const prefix = quadrant === 1 ? '🔥 Q1' : '⚡ Q2';
      const iconColor = quadrant === 1 ? '#dc2626' : '#d97706';

      const notificationsToSchedule = targetTasks.map((task, idx) => {
        const dueStr = formatDueCompact(task.endDate, now);
        const endMs = new Date(task.endDate).getTime();
        const isOverdue = !isNaN(endMs) && now >= endMs;
        return {
          id: baseId + idx,
          title: `${prefix} · ${task.title}`,
          body: `${isOverdue ? '🚨 VENCIDA · ' : '⏰ Vence: '}${dueStr}`,
          largeBody: buildTaskBody(task, isOverdue ? 'Fecha límite superada.' : `Vence: ${dueStr}`),
          channelId: useSilentChannel ? SILENT_CHANNEL_ID : ALERT_CHANNEL_ID,
          smallIcon: 'ic_stat_kronotask',
          iconColor,
          actionTypeId: TASK_TIME_ACTION_TYPE_ID,
          extra: { taskId: task.id },
          schedule: { at: new Date(now + 150 + idx * 60), allowWhileIdle: true },
        };
      });

      await LocalNotifications.schedule({ notifications: notificationsToSchedule });
    } catch (e) {
      console.warn('Error unwrapping quadrant notifications on Android:', e);
    }
  }

  return targetTasks;
}

/**
 * Builds both separate Q1 / Q2 summary payloads plus combined preview text for the UI.
 */
export function buildQuadrantBriefing(
  tasks: TaskItem[],
  quadrantConfig: QuadrantConfig = DEFAULT_QUADRANT_CONFIG,
  referenceMs: number = Date.now()
): QuadrantBriefing {
  const { q1, q2 } = buildQuadrantSummaries(tasks, quadrantConfig, referenceMs);
  const q1Tasks = q1?.tasks || [];
  const q2Tasks = q2?.tasks || [];

  const title =
    q1Tasks.length > 0 && q2Tasks.length > 0
      ? `📋 Q1 (${q1Tasks.length}) y Q2 (${q2Tasks.length}) · Resumen`
      : q1Tasks.length > 0
      ? `🔥 Q1 Vencidas/En proceso: ${q1Tasks.length} tarea(s)`
      : q2Tasks.length > 0
      ? `⚡ Q2 Inician próximamente: ${q2Tasks.length} tarea(s)`
      : '✅ Sin tareas en Q1 ni Q2';

  const summaryText = `${q1Tasks.length} en Q1 · ${q2Tasks.length} en Q2`;

  const sections: string[] = [];

  if (q1Tasks.length > 0) {
    const q1Lines = q1Tasks.map((t) => {
      const endMs = new Date(t.endDate).getTime();
      const dueStr = formatDueCompact(t.endDate, referenceMs);
      const overdueTag = !isNaN(endMs) && referenceMs >= endMs ? 'VENCIDA · ' : '';
      return `• [${overdueTag}${dueStr}] ${t.title}`;
    });
    sections.push(`🔥 Q1 — Vencidas y en proceso (${q1Tasks.length}):\n${q1Lines.join('\n')}`);
  }

  if (q2Tasks.length > 0) {
    const maxCompactQ2 = 8;
    const visibleQ2 = q2Tasks.slice(0, maxCompactQ2);
    const q2Lines = visibleQ2.map((t) => `• Inicia ${formatDueCompact(t.startDate, referenceMs)} · ${t.title}`);
    if (q2Tasks.length > maxCompactQ2) {
      q2Lines.push(`• ... y ${q2Tasks.length - maxCompactQ2} más en Q2`);
    }
    sections.push(`⚡ Q2 — Inician próximamente (${q2Tasks.length}):\n${q2Lines.join('\n')}`);
  }

  const largeBody =
    sections.length > 0
      ? sections.join('\n\n')
      : 'No tienes tareas pendientes en Q1 ni en Q2.';

  let shortBody = '';
  if (q1Tasks.length > 0) {
    shortBody = `Q1: ${q1Tasks[0].title} (${formatDueCompact(q1Tasks[0].endDate, referenceMs)})`;
    if (q1Tasks.length > 1) shortBody += ` +${q1Tasks.length - 1}`;
    if (q2Tasks.length > 0) shortBody += ` | Q2: ${q2Tasks.length} tarea(s)`;
  } else if (q2Tasks.length > 0) {
    shortBody = `Q2: ${q2Tasks[0].title} (${formatDueCompact(q2Tasks[0].endDate, referenceMs)})`;
    if (q2Tasks.length > 1) shortBody += ` +${q2Tasks.length - 1}`;
  } else {
    shortBody = 'Sin tareas en Q1 ni Q2.';
  }

  return {
    q1Tasks,
    q2Tasks,
    q1Summary: q1,
    q2Summary: q2,
    title,
    shortBody,
    largeBody,
    summaryText,
  };
}

function matchesPeriodicDay(
  candidate: Date,
  scheduleConfig: NotificationScheduleConfig,
  anchorMs: number
): boolean {
  const day = candidate.getDay();
  switch (scheduleConfig.periodicity) {
    case 'daily':
      return true;
    case 'weekdays':
      return day >= 1 && day <= 5;
    case 'weekly':
      return day === (scheduleConfig.weekDay ?? 1);
    case 'every_x_days': {
      const interval = Math.max(2, scheduleConfig.intervalDays || 2);
      const anchor = new Date(anchorMs);
      anchor.setHours(0, 0, 0, 0);
      const candMid = new Date(candidate.getFullYear(), candidate.getMonth(), candidate.getDate());
      const diffDays = Math.round((candMid.getTime() - anchor.getTime()) / (24 * 60 * 60 * 1000));
      return diffDays >= 0 && diffDays % interval === 0;
    }
    case 'disabled':
    default:
      return false;
  }
}

export function getNextScheduledBriefingDates(
  scheduleConfig: NotificationScheduleConfig = DEFAULT_NOTIFICATION_SCHEDULE,
  fromMs: number = Date.now(),
  count: number = 14
): Date[] {
  if (!scheduleConfig.enabled || scheduleConfig.periodicity === 'disabled') {
    return [];
  }

  const { hour, minute } = parseScheduleTime(scheduleConfig.time);
  let anchorMs = fromMs;
  try {
    const lastStr = localStorage.getItem(LAST_BRIEFING_DATE_KEY);
    if (lastStr) {
      const parsed = new Date(`${lastStr}T00:00:00`);
      if (!isNaN(parsed.getTime())) {
        anchorMs = parsed.getTime();
      }
    }
  } catch {
    // ignore storage errors
  }

  const results: Date[] = [];
  const base = new Date(fromMs);

  for (let offset = 0; offset < 180 && results.length < count; offset++) {
    const candidate = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + offset,
      hour,
      minute,
      0,
      0
    );
    if (candidate.getTime() <= fromMs) continue;
    if (matchesPeriodicDay(candidate, scheduleConfig, anchorMs)) {
      results.push(candidate);
    }
  }

  return results;
}

export function checkTaskRemindersAndSchedules(
  tasks: TaskItem[],
  onInAppNotification: (notif: InAppNotification) => void,
  onAutoReactivateWaitingTask: (taskId: string) => void,
  quadrantConfig: QuadrantConfig = DEFAULT_QUADRANT_CONFIG,
  scheduleConfig: NotificationScheduleConfig = DEFAULT_NOTIFICATION_SCHEDULE,
  customTypes: CustomTypeDefinition[] = []
) {
  const now = Date.now();
  const nowDate = new Date(now);
  const todayDateStr = getLocalDateKey(now);
  const defaultTone = scheduleConfig.defaultTone || DEFAULT_TONE_SPEC;

  // 1. Check "En Espera" auto reactivation after 4 days
  tasks.forEach((task) => {
    if (task.status === 'waiting' && task.waitingSince) {
      const waitingStartTime = new Date(task.waitingSince).getTime();
      const waitingElapsed = now - waitingStartTime;

      if (waitingElapsed >= FOUR_DAYS_MS) {
        const reactivateKey = `reactivate-${task.id}-${waitingStartTime}`;
        if (!notifiedEventsCache.has(reactivateKey)) {
          markNotified(reactivateKey);
          const settings = resolveTaskNotificationSettings(task, customTypes, scheduleConfig);
          if (settings.enabled) {
            if (!Capacitor.isNativePlatform()) {
              soundService.playToneSpec(settings.tone);
            }
            sendPushNotification(`⚡ Reactivación Automática: ${task.title}`, {
              body: buildTaskBody(task, `Estuvo pausada durante 4 días. Reactivada como 'Activa'.`),
              taskId: task.id,
              tone: settings.tone,
              typeDef: settings.typeDef,
              isTaskCustom: settings.source === 'task_custom',
            });
            onInAppNotification({
              id: reactivateKey,
              title: `Reactivación: ${task.title}`,
              body: buildTaskBody(task, `Estuvo pausada durante 4 días. Reactivada como 'Activa'.`),
              type: 'info',
              timestamp: new Date().toISOString(),
              taskId: task.id,
            });
          }
          onAutoReactivateWaitingTask(task.id);
        }
      }
    }
  });

  // 2. Configurable Periodic Q1 + Compact Q2 Briefing
  if (scheduleConfig.enabled && scheduleConfig.periodicity !== 'disabled') {
    const { hour, minute } = parseScheduleTime(scheduleConfig.time);
    const currentMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
    const targetMinutes = hour * 60 + minute;

    let lastSentDate = '';
    try {
      lastSentDate = localStorage.getItem(LAST_BRIEFING_DATE_KEY) || '';
    } catch {
      lastSentDate = '';
    }

    const anchorMs = lastSentDate
      ? new Date(`${lastSentDate}T00:00:00`).getTime() || now
      : now;

    const periodicKey = `periodic-briefing-${todayDateStr}-${scheduleConfig.periodicity}-${scheduleConfig.time}`;
    const shouldFireToday =
      lastSentDate !== todayDateStr &&
      !notifiedEventsCache.has(periodicKey) &&
      currentMinutes >= targetMinutes &&
      matchesPeriodicDay(nowDate, scheduleConfig, anchorMs);

    if (shouldFireToday) {
      const briefing = buildQuadrantBriefing(tasks, quadrantConfig, now);
      if (briefing.q1Summary || briefing.q2Summary) {
        markNotified(periodicKey);
        try {
          localStorage.setItem(LAST_BRIEFING_DATE_KEY, todayDateStr);
        } catch {
          // ignore
        }

        const summariesToSend = [briefing.q1Summary, briefing.q2Summary].filter(
          (s): s is QuadrantSummaryPayload => Boolean(s)
        );

        summariesToSend.forEach((summary, idx) => {
          sendPushNotification(summary.title, {
            notificationId: 800 + summary.quadrant,
            body: summary.shortBody,
            largeBody: summary.largeBody,
            summaryText: summary.summaryText,
            actionTypeId: QUADRANT_SUMMARY_ACTION_TYPE_ID,
            iconColor: summary.quadrant === 1 ? '#dc2626' : '#d97706',
            tone: defaultTone,
            extra: {
              briefingQuadrant: summary.quadrant,
              taskIds: summary.taskIds,
              briefingStage: 'compiled',
            },
          });
          onInAppNotification({
            id: `periodic-briefing-q${summary.quadrant}-${todayDateStr}-${now}-${idx}`,
            title: summary.title,
            body: summary.largeBody,
            type: summary.quadrant === 1 ? 'warning' : 'info',
            timestamp: new Date().toISOString(),
            quadrant: summary.quadrant,
            taskIds: summary.taskIds,
          });
        });
      }
    }
  }

  if (scheduleConfig.includeIndividualTaskAlerts === false) {
    return;
  }

  const isNative = Capacitor.isNativePlatform();

  // 4. Task Start Time & Deadline Reminders (honoring per-task-type enabled/tone/leadMinutes)
  tasks.forEach((task) => {
    if (task.status === 'done') return;

    const settings = resolveTaskNotificationSettings(task, customTypes, scheduleConfig);
    if (!settings.enabled) return;

    // All-day tasks store local anchor hours (09:00-21:00), not meeting clock times.
    // Skip timed start/end/imminent alerts and only trigger overdue on the following local day.
    if (task.isAllDay) {
      const dayRange = getTaskCalendarDayRange(task);
      if (!dayRange) return;
      const overdueKey = `overdue-${task.id}-${dayRange.endKey}`;
      if (todayDateStr > dayRange.endKey && !notifiedEventsCache.has(overdueKey)) {
        markNotified(overdueKey);
        const body = buildTaskBody(task, `Fecha límite superada.`);
        if (!isNative) {
          soundService.playToneSpec(settings.tone);
        }
        sendPushNotification(`🚨 Tarea Vencida: ${task.title}`, {
          body,
          taskId: task.id,
          tone: settings.tone,
          typeDef: settings.typeDef,
          isTaskCustom: settings.source === 'task_custom',
        });
        onInAppNotification({
          id: `notif-${overdueKey}`,
          title: `🚨 Tarea Vencida: ${task.title}`,
          body,
          type: 'overdue',
          timestamp: new Date().toISOString(),
          taskId: task.id,
        });
      }
      return;
    }

    const start = new Date(task.startDate).getTime();
    const end = new Date(task.endDate).getTime();
    if (isNaN(start) && isNaN(end)) return;

    // A) START TIME REMINDERS (uses task-type leadMinutes [default 15m] + any per-task reminders)
    if (!isNaN(start)) {
      const startOffsets = new Set<number>([settings.leadMinutes]);
      if (task.reminders && task.reminders.length > 0) {
        task.reminders.forEach((rem) => {
          if (Number.isFinite(rem.offsetMinutes) && rem.offsetMinutes > 0) {
            startOffsets.add(rem.offsetMinutes);
          }
        });
      }

      startOffsets.forEach((offsetMinutes) => {
        const startRemKey = `rem-start-${task.id}-${start}-${offsetMinutes}`;
        if (notifiedEventsCache.has(startRemKey)) return;

        const targetMs = start - offsetMinutes * 60 * 1000;
        const msSinceTarget = now - targetMs;
        if (msSinceTarget >= 0 && msSinceTarget <= 10 * 60 * 1000 && now < start) {
          markNotified(startRemKey);
          const remainingMins = Math.max(1, Math.ceil((start - now) / 60000));
          const body = buildTaskBody(task, `Inicia en ${remainingMins} minuto${remainingMins === 1 ? '' : 's'}.`);
          if (!isNative) {
            soundService.playToneSpec(settings.tone);
            sendPushNotification(`🚀 Inicia Pronto: ${task.title}`, {
              body,
              taskId: task.id,
              tone: settings.tone,
              typeDef: settings.typeDef,
              isTaskCustom: settings.source === 'task_custom',
            });
          }
          onInAppNotification({
            id: `notif-start-${Date.now()}-${Math.random()}`,
            title: `🚀 Inicia Pronto: ${task.title}`,
            body,
            type: 'reminder',
            timestamp: new Date().toISOString(),
            taskId: task.id,
          });
        }
      });

      // Exact Start Time Alert (fires at >= startDate within 10 min catch-up window, never early)
      const msSinceStart = now - start;
      const startExactKey = `start-exact-${task.id}-${start}`;
      if (msSinceStart >= 0 && msSinceStart <= 10 * 60 * 1000 && !notifiedEventsCache.has(startExactKey)) {
        markNotified(startExactKey);
        const body = buildTaskBody(task, `Llegó la hora de inicio programada.`);
        if (!isNative) {
          soundService.playToneSpec(settings.tone);
          sendPushNotification(`▶️ ¡Hora de Iniciar!: ${task.title}`, {
            body,
            taskId: task.id,
            tone: settings.tone,
            typeDef: settings.typeDef,
            isTaskCustom: settings.source === 'task_custom',
          });
        }
        onInAppNotification({
          id: `notif-startexact-${Date.now()}-${Math.random()}`,
          title: `▶️ ¡Hora de Iniciar!: ${task.title}`,
          body,
          type: 'info',
          timestamp: new Date().toISOString(),
          taskId: task.id,
        });
      }
    }

    // B) END TIME / DEADLINE REMINDERS & NOTIFICATIONS
    if (!isNaN(end)) {
      if (task.reminders && task.reminders.length > 0) {
        task.reminders.forEach((rem) => {
          const endRemKey = `rem-end-${task.id}-${end}-${rem.offsetMinutes}`;
          if (notifiedEventsCache.has(endRemKey)) return;

          const targetEndMs = end - rem.offsetMinutes * 60 * 1000;
          const msSinceTarget = now - targetEndMs;
          if (msSinceTarget >= 0 && msSinceTarget <= 10 * 60 * 1000 && now < end) {
            markNotified(endRemKey);
            const body = buildTaskBody(task, `Faltan ${rem.offsetMinutes} minutos para la fecha límite.`);
            if (!isNative) {
              soundService.playToneSpec(settings.tone);
              sendPushNotification(`⏰ Recordatorio Vencimiento: ${task.title}`, {
                body,
                taskId: task.id,
                tone: settings.tone,
                typeDef: settings.typeDef,
                isTaskCustom: settings.source === 'task_custom',
              });
            }
            onInAppNotification({
              id: `notif-end-${Date.now()}-${Math.random()}`,
              title: `Recordatorio: ${task.title}`,
              body,
              type: 'reminder',
              timestamp: new Date().toISOString(),
              taskId: task.id,
            });
          }
        });
      }

      // Imminent warning (< 15 min to deadline)
      const endDiffMinutes = Math.ceil((end - now) / (60 * 1000));
      const imminentKey = `imminent-${task.id}-${end}`;
      if (endDiffMinutes <= 15 && endDiffMinutes > 0 && !notifiedEventsCache.has(imminentKey)) {
        markNotified(imminentKey);
        const body = buildTaskBody(task, `Quedan ${endDiffMinutes} minutos para el plazo límite.`);
        if (!isNative) {
          soundService.playToneSpec(settings.tone);
          sendPushNotification(`⚠️ Vencimiento Próximo: ${task.title}`, {
            body,
            taskId: task.id,
            tone: settings.tone,
            typeDef: settings.typeDef,
            isTaskCustom: settings.source === 'task_custom',
          });
        }
        onInAppNotification({
          id: `notif-${Date.now()}-${Math.random()}`,
          title: `Vencimiento Próximo: ${task.title}`,
          body,
          type: 'warning',
          timestamp: new Date().toISOString(),
          taskId: task.id,
        });
      }

      // Overdue (Black Tier)
      const overdueKey = `overdue-${task.id}-${end}`;
      if (now >= end && !notifiedEventsCache.has(overdueKey)) {
        markNotified(overdueKey);
        const body = buildTaskBody(task, `Fecha límite superada.`);
        if (!isNative || now - end > 3 * 60 * 1000) {
          if (!isNative) {
            soundService.playToneSpec(settings.tone);
          }
          sendPushNotification(`🚨 Tarea Vencida: ${task.title}`, {
            body,
            taskId: task.id,
            tone: settings.tone,
            typeDef: settings.typeDef,
            isTaskCustom: settings.source === 'task_custom',
          });
        }
        onInAppNotification({
          id: `notif-${Date.now()}-${Math.random()}`,
          title: `🚨 Tarea Vencida: ${task.title}`,
          body,
          type: 'overdue',
          timestamp: new Date().toISOString(),
          taskId: task.id,
        });
      }
    }
  });
}

/**
 * Schedules Native Android Local Notifications in advance using Capacitor LocalNotifications plugin.
 * Includes the periodic Q1 + compact Q2 briefing at the configured time/periodicity,
 * plus optional individual task alerts sorted chronologically with per-task-type channels & tones.
 */
let isSchedulingOSNotifications = false;
let pendingOSNotificationArgs: {
  tasks: TaskItem[];
  quadrantConfig: QuadrantConfig;
  scheduleConfig: NotificationScheduleConfig;
  customTypes: CustomTypeDefinition[];
} | null = null;

export async function scheduleTaskOSNotifications(
  tasks: TaskItem[],
  quadrantConfig: QuadrantConfig = DEFAULT_QUADRANT_CONFIG,
  scheduleConfig: NotificationScheduleConfig = DEFAULT_NOTIFICATION_SCHEDULE,
  customTypes: CustomTypeDefinition[] = []
) {
  if (!Capacitor.isNativePlatform()) return;

  pendingOSNotificationArgs = {
    tasks,
    quadrantConfig,
    scheduleConfig,
    customTypes,
  };
  if (isSchedulingOSNotifications) return;

  isSchedulingOSNotifications = true;
  try {
    while (pendingOSNotificationArgs) {
      const next = pendingOSNotificationArgs;
      pendingOSNotificationArgs = null;
      await runScheduleTaskOSNotifications(
        next.tasks,
        next.quadrantConfig,
        next.scheduleConfig,
        next.customTypes
      );
    }
  } finally {
    isSchedulingOSNotifications = false;
  }
}

async function runScheduleTaskOSNotifications(
  tasks: TaskItem[],
  quadrantConfig: QuadrantConfig = DEFAULT_QUADRANT_CONFIG,
  scheduleConfig: NotificationScheduleConfig = DEFAULT_NOTIFICATION_SCHEDULE,
  customTypes: CustomTypeDefinition[] = []
) {
  try {
    await setupAndroidNotificationChannel(scheduleConfig, customTypes, tasks);

    // Cancel previous pending notifications
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length > 0) {
      await LocalNotifications.cancel(pending);
    }

    const now = Date.now();
    const defaultTone = scheduleConfig.defaultTone || DEFAULT_TONE_SPEC;
    const defaultChannelId = await ensureAndroidChannelForTone(defaultTone);
    const briefingNotifications: any[] = [];

    // 1. Schedule next 7 periodic Q1 & Q2 separate summaries at configured periodicity & time
    const nextBriefingDates = getNextScheduledBriefingDates(scheduleConfig, now, 7);
    nextBriefingDates.forEach((fireDate, idx) => {
      const briefing = buildQuadrantBriefing(tasks, quadrantConfig, fireDate.getTime());
      const summaries = [briefing.q1Summary, briefing.q2Summary].filter(
        (s): s is QuadrantSummaryPayload => Boolean(s)
      );

      summaries.forEach((summary) => {
        briefingNotifications.push({
          id: 100 + idx * 2 + (summary.quadrant - 1),
          title: summary.title,
          body: summary.shortBody,
          largeBody: summary.largeBody,
          summaryText: summary.summaryText,
          channelId: defaultChannelId,
          smallIcon: 'ic_stat_kronotask',
          iconColor: summary.quadrant === 1 ? '#dc2626' : '#d97706',
          actionTypeId: QUADRANT_SUMMARY_ACTION_TYPE_ID,
          extra: {
            briefingQuadrant: summary.quadrant,
            taskIds: summary.taskIds,
            briefingStage: 'compiled',
          },
          schedule: {
            at: new Date(fireDate.getTime() + (summary.quadrant === 2 ? 400 : 0)),
            allowWhileIdle: true,
          },
        });
      });
    });

    // 2. Schedule individual task alerts (sorted chronologically so nearest ones always fit)
    const individualAlerts: { fireAt: number; payload: Omit<any, 'id'> }[] = [];

    if (scheduleConfig.includeIndividualTaskAlerts !== false) {
      const channelIdCache = new Map<string, string>();
      const getTaskChannelId = async (task: TaskItem) => {
        const settings = resolveTaskNotificationSettings(task, customTypes, scheduleConfig);
        if (!settings.enabled) return null;
        if (settings.tone.mode === 'silent') return { settings, channelId: SILENT_CHANNEL_ID };
        const isTaskCustom = settings.source === 'task_custom';
        const cacheKey = `${isTaskCustom ? 'task_custom' : settings.typeDef?.id || 'def'}|${settings.tone.mode}|${settings.tone.presetId || 'crystal'}|${settings.tone.deviceUri || ''}`;
        let chId = channelIdCache.get(cacheKey);
        if (!chId) {
          chId = await ensureAndroidChannelForTone(settings.tone, settings.typeDef, isTaskCustom);
          channelIdCache.set(cacheKey, chId);
        }
        return { settings, channelId: chId };
      };

      for (const task of tasks) {
        if (task.status === 'done') continue;
        // All-day tasks store anchor hours (09:00-21:00) rather than meeting times;
        // they are included in periodic Q1/Q2 briefings and day-based overdue checks.
        if (task.isAllDay) continue;
        const resolved = await getTaskChannelId(task);
        if (!resolved) continue;

        const { settings, channelId } = resolved;
        const startTime = new Date(task.startDate).getTime();
        const endTime = new Date(task.endDate).getTime();
        const body = buildTaskBody(task);
        const iconColor = settings.typeDef?.color || '#2563eb';

        if (!isNaN(startTime)) {
          const startOffsets = new Set<number>([settings.leadMinutes]);
          if (task.reminders) {
            task.reminders.forEach((rem) => {
              if (Number.isFinite(rem.offsetMinutes) && rem.offsetMinutes > 0) {
                startOffsets.add(rem.offsetMinutes);
              }
            });
          }

          startOffsets.forEach((offsetMinutes) => {
            const remTime = startTime - offsetMinutes * 60 * 1000;
            if (remTime > now) {
              individualAlerts.push({
                fireAt: remTime,
                payload: {
                  title: `🚀 Inicia en ${offsetMinutes}m: ${task.title}`,
                  body,
                  channelId,
                  smallIcon: 'ic_stat_kronotask',
                  iconColor,
                  actionTypeId: TASK_TIME_ACTION_TYPE_ID,
                  extra: { taskId: task.id },
                  schedule: { at: new Date(remTime), allowWhileIdle: true },
                },
              });
            }
          });

          if (startTime > now) {
            individualAlerts.push({
              fireAt: startTime,
              payload: {
                title: `▶️ ¡Hora de Iniciar!: ${task.title}`,
                body,
                channelId,
                smallIcon: 'ic_stat_kronotask',
                iconColor,
                actionTypeId: TASK_TIME_ACTION_TYPE_ID,
                extra: { taskId: task.id },
                schedule: { at: new Date(startTime), allowWhileIdle: true },
              },
            });
          }
        }

        if (!isNaN(endTime)) {
          if (endTime > now) {
            individualAlerts.push({
              fireAt: endTime,
              payload: {
                title: `⚠️ Fecha Límite: ${task.title}`,
                body,
                channelId,
                smallIcon: 'ic_stat_kronotask',
                iconColor,
                actionTypeId: TASK_TIME_ACTION_TYPE_ID,
                extra: { taskId: task.id },
                schedule: { at: new Date(endTime), allowWhileIdle: true },
              },
            });
          }

          if (task.reminders) {
            task.reminders.forEach((rem) => {
              const remEnd = endTime - rem.offsetMinutes * 60 * 1000;
              if (remEnd > now && Math.abs(remEnd - startTime) > 60_000) {
                individualAlerts.push({
                  fireAt: remEnd,
                  payload: {
                    title: `⏰ Recordatorio Entrega (${rem.offsetMinutes}m): ${task.title}`,
                    body,
                    channelId,
                    smallIcon: 'ic_stat_kronotask',
                    iconColor,
                    actionTypeId: TASK_TIME_ACTION_TYPE_ID,
                    extra: { taskId: task.id },
                    schedule: { at: new Date(remEnd), allowWhileIdle: true },
                  },
                });
              }
            });
          }
        }
      }
    }

    individualAlerts.sort((a, b) => a.fireAt - b.fireAt);
    const maxIndividualSlots = Math.max(0, 80 - briefingNotifications.length);
    const scheduledIndividual = individualAlerts
      .slice(0, maxIndividualSlots)
      .map((item, idx) => ({
        id: 1000 + idx,
        ...item.payload,
      }));

    const allToSchedule = [...briefingNotifications, ...scheduledIndividual];
    if (allToSchedule.length > 0) {
      await LocalNotifications.schedule({
        notifications: allToSchedule,
      });
    }
  } catch (e) {
    console.warn('Error scheduling native local notifications:', e);
  }
}

