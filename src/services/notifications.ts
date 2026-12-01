import {
  TaskItem,
  QuadrantConfig,
  DEFAULT_QUADRANT_CONFIG,
  NotificationScheduleConfig,
  DEFAULT_NOTIFICATION_SCHEDULE,
} from '../types';
import { getQuadrantForTask } from '../utils/prioritySort';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Capacitor, registerPlugin } from '@capacitor/core';

export interface InAppNotification {
  id: string;
  title: string;
  body: string;
  type: 'reminder' | 'warning' | 'overdue' | 'success' | 'info';
  timestamp: string;
  taskId?: string;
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

      const now = this.ctx.currentTime;

      if (type === 'complete') {
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
          if (!this.ctx) return;
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now + idx * 0.08);
          gain.gain.setValueAtTime(0.12, now + idx * 0.08);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.4);
          osc.connect(gain);
          gain.connect(this.ctx.destination);
          osc.start(now + idx * 0.08);
          osc.stop(now + idx * 0.08 + 0.45);
        });
      } else if (type === 'overdue') {
        [440, 370].forEach((freq, idx) => {
          if (!this.ctx) return;
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(freq, now + idx * 0.15);
          gain.gain.setValueAtTime(0.15, now + idx * 0.15);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.15 + 0.35);
          osc.connect(gain);
          gain.connect(this.ctx.destination);
          osc.start(now + idx * 0.15);
          osc.stop(now + idx * 0.15 + 0.4);
        });
      } else if (type === 'reminder') {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.exponentialRampToValueAtTime(1320, now + 0.1);
        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.65);
      }
    } catch (e) {
      console.warn('Audio play error:', e);
    }
  }
}

export const soundService = new SoundService();

let isChannelCreated = false;

const ALERT_CHANNEL_ID = 'kronotask_alerts_v2';
const SILENT_CHANNEL_ID = 'kronotask_alerts_silent';
export const TASK_TIME_ACTION_TYPE_ID = 'CHRONOTASK_TASK_TIME_ACTIONS';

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
      ],
    });
    areActionTypesRegistered = true;
  } catch (e) {
    console.warn('Could not register notification action types:', e);
  }
}

async function setupAndroidNotificationChannel() {
  if (Capacitor.isNativePlatform()) {
    await ensureActionTypesRegistered();
    if (!isChannelCreated) {
      try {
        await LocalNotifications.deleteChannel({ id: 'kronotask_alerts' }).catch(() => {});
        await LocalNotifications.createChannel({
          id: ALERT_CHANNEL_ID,
          name: 'Recordatorios KronoTask',
          description: 'Alertas de vencimiento y avisos de entrega',
          importance: 4,
          visibility: 1,
          vibration: true,
        });
        await LocalNotifications.createChannel({
          id: SILENT_CHANNEL_ID,
          name: 'Recordatorios Silenciosos KronoTask',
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
}

export async function sendPushNotification(title: string, options?: PushNotificationOptions) {
  // If running in Capacitor Android, trigger native OS notification
  if (Capacitor.isNativePlatform()) {
    try {
      await setupAndroidNotificationChannel();
      const audioState = await getNativeAudioState();
      const useSilentChannel =
        audioState.isInCall || audioState.ringerMode === 'silent' || audioState.isDndActive;

      notificationIdTracker = (notificationIdTracker + 1) % 999999;
      await LocalNotifications.schedule({
        notifications: [
          {
            id: Math.floor(Date.now() % 100000) + notificationIdTracker,
            title,
            body: options?.body || '',
            largeBody: options?.largeBody,
            summaryText: options?.summaryText,
            channelId: useSilentChannel ? SILENT_CHANNEL_ID : ALERT_CHANNEL_ID,
            smallIcon: 'ic_launcher',
            largeIcon: 'ic_launcher',
            iconColor: '#2563eb',
            actionTypeId: options?.taskId ? TASK_TIME_ACTION_TYPE_ID : undefined,
            extra: options?.taskId ? { taskId: options.taskId } : undefined,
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
    try {
      const iconPath = `${(import.meta as any).env?.BASE_URL || '/chronotask/'}icon-192.png`;
      new Notification(title, {
        icon: iconPath,
        badge: iconPath,
        body: options?.largeBody || options?.body,
        ...options,
      });
    } catch (e) {
      console.warn('Error sending native web notification:', e);
    }
  }
}

const notifiedEventsCache = new Set<string>();
const FOUR_DAYS_MS = 4 * 24 * 60 * 60 * 1000;

export function clearTaskNotificationCache(taskId: string) {
  const keysToDelete: string[] = [];
  notifiedEventsCache.forEach((key) => {
    if (
      key === `overdue-${taskId}` ||
      key === `imminent-${taskId}` ||
      key === `start-exact-${taskId}` ||
      key.startsWith(`rem-start-${taskId}-`) ||
      key.startsWith(`rem-end-${taskId}-`) ||
      key.startsWith(`unstarted-${taskId}-`)
    ) {
      keysToDelete.push(key);
    }
  });
  keysToDelete.forEach((k) => notifiedEventsCache.delete(k));
}

export function registerNotificationActionListener(handlers: {
  onExtendTaskTime: (taskId: string, minutesToAdd: number) => void;
  onOpenTask?: (taskId: string) => void;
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
        (event) => {
          const extra = event.notification?.extra as { taskId?: string } | undefined;
          const taskId = extra?.taskId;
          if (!taskId) return;

          const notifId = event.notification?.id;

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

function getStatusLabel(status: string): string {
  switch (status) {
    case 'todo':
      return 'Por Hacer';
    case 'in_progress':
      return 'En Progreso';
    case 'waiting':
      return 'En Espera';
    case 'in_review':
      return 'En Revisión';
    case 'done':
      return 'Completada';
    default:
      return status;
  }
}

function buildTaskBody(task: TaskItem, extraInfo?: string): string {
  const sTime = formatTime(task.startDate);
  const eTime = formatTime(task.endDate);
  const stLabel = getStatusLabel(task.status);
  const base = `⏰ Inicio: ${sTime} - Fin: ${eTime} | Estado: ${stLabel}`;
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

export interface QuadrantBriefing {
  q1Tasks: TaskItem[];
  q2Tasks: TaskItem[];
  title: string;
  shortBody: string;
  largeBody: string;
  summaryText: string;
}

/**
 * Builds the notification briefing showing Q1 tasks and ONLY a compact list of Q2 tasks,
 * both strictly ordered by due date (endDate ascending).
 */
export function buildQuadrantBriefing(
  tasks: TaskItem[],
  quadrantConfig: QuadrantConfig = DEFAULT_QUADRANT_CONFIG,
  referenceMs: number = Date.now()
): QuadrantBriefing {
  const activeTasks = tasks.filter((t) => t && t.status !== 'done');

  const q1Tasks = activeTasks
    .filter((t) => getQuadrantForTask(t, referenceMs, quadrantConfig) === 1)
    .sort((a, b) => new Date(a.endDate).getTime() - new Date(b.endDate).getTime());

  const q2Tasks = activeTasks
    .filter((t) => getQuadrantForTask(t, referenceMs, quadrantConfig) === 2)
    .sort((a, b) => new Date(a.endDate).getTime() - new Date(b.endDate).getTime());

  const title =
    q1Tasks.length > 0 && q2Tasks.length > 0
      ? `📋 Q1 (${q1Tasks.length}) y Q2 (${q2Tasks.length}) · Resumen`
      : q1Tasks.length > 0
      ? `🔥 Q1 Urgente: ${q1Tasks.length} tarea(s)`
      : q2Tasks.length > 0
      ? `⚡ Q2 Esta Semana: ${q2Tasks.length} tarea(s)`
      : '✅ Sin tareas en Q1 ni Q2';

  const summaryText = `${q1Tasks.length} en Q1 · ${q2Tasks.length} en Q2`;

  const sections: string[] = [];

  if (q1Tasks.length > 0) {
    const q1Lines = q1Tasks.map((t) => {
      const endMs = new Date(t.endDate).getTime();
      const dueStr = formatDueCompact(t.endDate, referenceMs);
      const overdueTag = !isNaN(endMs) && referenceMs >= endMs ? 'VENCIDA · ' : '';
      return `• [${overdueTag}${dueStr}] ${t.title} (${getStatusLabel(t.status)})`;
    });
    sections.push(`🔥 Q1 — Atender ahora (${q1Tasks.length}):\n${q1Lines.join('\n')}`);
  }

  if (q2Tasks.length > 0) {
    const maxCompactQ2 = 8;
    const visibleQ2 = q2Tasks.slice(0, maxCompactQ2);
    const q2Lines = visibleQ2.map((t) => `• ${formatDueCompact(t.endDate, referenceMs)} · ${t.title}`);
    if (q2Tasks.length > maxCompactQ2) {
      q2Lines.push(`• ... y ${q2Tasks.length - maxCompactQ2} más en Q2`);
    }
    sections.push(`⚡ Q2 — Esta semana (${q2Tasks.length}):\n${q2Lines.join('\n')}`);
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
  scheduleConfig: NotificationScheduleConfig = DEFAULT_NOTIFICATION_SCHEDULE
) {
  const now = Date.now();
  const nowDate = new Date(now);
  const todayDateStr = getLocalDateKey(now);

  // 1. Check "En Espera" auto reactivation after 4 days
  tasks.forEach((task) => {
    if (task.status === 'waiting' && task.waitingSince) {
      const waitingStartTime = new Date(task.waitingSince).getTime();
      const waitingElapsed = now - waitingStartTime;

      if (waitingElapsed >= FOUR_DAYS_MS) {
        if (!Capacitor.isNativePlatform()) {
          soundService.playChime('reminder');
        }
        const bodyText = buildTaskBody(task, `Estuvo en espera durante 4 días. Cambiada a 'En Progreso'.`);
        sendPushNotification(`⚡ Reactivación Automática: ${task.title}`, {
          body: bodyText,
          taskId: task.id,
        });
        onInAppNotification({
          id: `reactivate-${task.id}-${now}`,
          title: `Reactivación: ${task.title}`,
          body: bodyText,
          type: 'info',
          timestamp: new Date().toISOString(),
          taskId: task.id,
        });
        onAutoReactivateWaitingTask(task.id);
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
      if (briefing.q1Tasks.length > 0 || briefing.q2Tasks.length > 0) {
        notifiedEventsCache.add(periodicKey);
        try {
          localStorage.setItem(LAST_BRIEFING_DATE_KEY, todayDateStr);
        } catch {
          // ignore
        }

        sendPushNotification(briefing.title, {
          body: briefing.shortBody,
          largeBody: briefing.largeBody,
          summaryText: briefing.summaryText,
        });
        onInAppNotification({
          id: `periodic-briefing-${todayDateStr}-${now}`,
          title: briefing.title,
          body: briefing.largeBody,
          type: briefing.q1Tasks.length > 0 ? 'warning' : 'info',
          timestamp: new Date().toISOString(),
        });
      }
    }
  }

  if (scheduleConfig.includeIndividualTaskAlerts === false) {
    return;
  }

  // 4. Task Start Time & Deadline Reminders
  tasks.forEach((task) => {
    if (task.status === 'done') return;

    const start = new Date(task.startDate).getTime();
    const end = new Date(task.endDate).getTime();

    const startDiffMinutes = Math.floor((start - now) / (60 * 1000));
    const endDiffMinutes = Math.floor((end - now) / (60 * 1000));

    // A) START TIME REMINDERS & NOTIFICATIONS
    if (task.reminders && task.reminders.length > 0) {
      task.reminders.forEach((rem) => {
        const startRemKey = `rem-start-${task.id}-${rem.offsetMinutes}`;
        if (!notifiedEventsCache.has(startRemKey)) {
          if (startDiffMinutes <= rem.offsetMinutes && startDiffMinutes >= rem.offsetMinutes - 2) {
            notifiedEventsCache.add(startRemKey);
            if (!Capacitor.isNativePlatform()) {
              soundService.playChime('reminder');
            }
            const body = buildTaskBody(task, `Inicia en ${rem.offsetMinutes} minutos.`);
            sendPushNotification(`🚀 Inicia Pronto: ${task.title}`, { body, taskId: task.id });
            onInAppNotification({
              id: `notif-start-${Date.now()}-${Math.random()}`,
              title: `🚀 Inicia Pronto: ${task.title}`,
              body,
              type: 'reminder',
              timestamp: new Date().toISOString(),
              taskId: task.id,
            });
          }
        }
      });
    }

    // Task Start Time Exact Alert
    const startExactKey = `start-exact-${task.id}`;
    if (startDiffMinutes <= 0 && startDiffMinutes >= -3 && !notifiedEventsCache.has(startExactKey)) {
      notifiedEventsCache.add(startExactKey);
      if (!Capacitor.isNativePlatform()) {
        soundService.playChime('reminder');
      }
      const body = buildTaskBody(task, `Llegó la hora de inicio programada.`);
      sendPushNotification(`▶️ ¡Hora de Iniciar!: ${task.title}`, { body, taskId: task.id });
      onInAppNotification({
        id: `notif-startexact-${Date.now()}-${Math.random()}`,
        title: `▶️ ¡Hora de Iniciar!: ${task.title}`,
        body,
        type: 'info',
        timestamp: new Date().toISOString(),
        taskId: task.id,
      });
    }

    // Task Start Passed but Still in "Por Hacer"
    const unstartedPendingKey = `unstarted-${task.id}-${todayDateStr}`;
    if (now > start && task.status === 'todo' && !notifiedEventsCache.has(unstartedPendingKey)) {
      notifiedEventsCache.add(unstartedPendingKey);
      if (!Capacitor.isNativePlatform()) {
        soundService.playChime('reminder');
      }
      const body = buildTaskBody(task, `Hora de inicio transcurrida; sigue en 'Por Hacer'.`);
      sendPushNotification(`⚠️ Inicio Pendiente: ${task.title}`, { body, taskId: task.id });
      onInAppNotification({
        id: `notif-unstarted-${Date.now()}-${Math.random()}`,
        title: `⚠️ Tarea por Iniciar: ${task.title}`,
        body,
        type: 'warning',
        timestamp: new Date().toISOString(),
        taskId: task.id,
      });
    }

    // B) END TIME / DEADLINE REMINDERS & NOTIFICATIONS
    if (task.reminders && task.reminders.length > 0) {
      task.reminders.forEach((rem) => {
        const endRemKey = `rem-end-${task.id}-${rem.offsetMinutes}`;
        if (!notifiedEventsCache.has(endRemKey)) {
          if (endDiffMinutes <= rem.offsetMinutes && endDiffMinutes >= rem.offsetMinutes - 2) {
            notifiedEventsCache.add(endRemKey);
            if (!Capacitor.isNativePlatform()) {
              soundService.playChime('reminder');
            }
            const body = buildTaskBody(task, `Faltan ${rem.offsetMinutes} minutos para la fecha límite.`);
            sendPushNotification(`⏰ Recordatorio Vencimiento: ${task.title}`, { body, taskId: task.id });
            onInAppNotification({
              id: `notif-end-${Date.now()}-${Math.random()}`,
              title: `Recordatorio: ${task.title}`,
              body,
              type: 'reminder',
              timestamp: new Date().toISOString(),
              taskId: task.id,
            });
          }
        }
      });
    }

    // Imminent warning (< 15 min to deadline)
    const imminentKey = `imminent-${task.id}`;
    if (endDiffMinutes <= 15 && endDiffMinutes > 0 && !notifiedEventsCache.has(imminentKey)) {
      notifiedEventsCache.add(imminentKey);
      if (!Capacitor.isNativePlatform()) {
        soundService.playChime('reminder');
      }
      const body = buildTaskBody(task, `Quedan ${endDiffMinutes} minutos para el plazo límite.`);
      sendPushNotification(`⚠️ Vencimiento Próximo: ${task.title}`, { body, taskId: task.id });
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
    const overdueKey = `overdue-${task.id}`;
    if (now >= end && !notifiedEventsCache.has(overdueKey)) {
      notifiedEventsCache.add(overdueKey);
      if (!Capacitor.isNativePlatform()) {
        soundService.playChime('overdue');
      }
      const body = buildTaskBody(task, `Fecha límite superada.`);
      sendPushNotification(`🚨 Tarea Vencida: ${task.title}`, { body, taskId: task.id });
      onInAppNotification({
        id: `notif-${Date.now()}-${Math.random()}`,
        title: `🚨 Tarea Vencida: ${task.title}`,
        body,
        type: 'overdue',
        timestamp: new Date().toISOString(),
        taskId: task.id,
      });
    }
  });
}

/**
 * Schedules Native Android Local Notifications in advance using Capacitor LocalNotifications plugin.
 * Includes the periodic Q1 + compact Q2 briefing at the configured time/periodicity,
 * plus optional individual task alerts sorted chronologically.
 */
export async function scheduleTaskOSNotifications(
  tasks: TaskItem[],
  quadrantConfig: QuadrantConfig = DEFAULT_QUADRANT_CONFIG,
  scheduleConfig: NotificationScheduleConfig = DEFAULT_NOTIFICATION_SCHEDULE
) {
  if (!Capacitor.isNativePlatform()) return;

  try {
    await setupAndroidNotificationChannel();

    // Cancel previous pending notifications
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length > 0) {
      await LocalNotifications.cancel(pending);
    }

    const now = Date.now();
    const briefingNotifications: any[] = [];

    // 1. Schedule next 14 periodic Q1 + compact Q2 briefings at configured periodicity & time
    const nextBriefingDates = getNextScheduledBriefingDates(scheduleConfig, now, 14);
    nextBriefingDates.forEach((fireDate, idx) => {
      const briefing = buildQuadrantBriefing(tasks, quadrantConfig, fireDate.getTime());
      if (briefing.q1Tasks.length === 0 && briefing.q2Tasks.length === 0) return;

      briefingNotifications.push({
        id: 100 + idx,
        title: briefing.title,
        body: briefing.shortBody,
        largeBody: briefing.largeBody,
        summaryText: briefing.summaryText,
        channelId: ALERT_CHANNEL_ID,
        smallIcon: 'ic_launcher',
        largeIcon: 'ic_launcher',
        iconColor: '#2563eb',
        schedule: { at: fireDate, allowWhileIdle: true },
      });
    });

    // 2. Schedule individual task alerts (sorted chronologically so nearest ones always fit)
    const individualAlerts: { fireAt: number; payload: Omit<any, 'id'> }[] = [];

    if (scheduleConfig.includeIndividualTaskAlerts !== false) {
      tasks.forEach((task) => {
        if (task.status === 'done') return;

        const startTime = new Date(task.startDate).getTime();
        const endTime = new Date(task.endDate).getTime();
        const body = buildTaskBody(task);

        if (startTime > now) {
          individualAlerts.push({
            fireAt: startTime,
            payload: {
              title: `▶️ ¡Hora de Iniciar!: ${task.title}`,
              body,
              channelId: ALERT_CHANNEL_ID,
              smallIcon: 'ic_launcher',
              largeIcon: 'ic_launcher',
              iconColor: '#2563eb',
              actionTypeId: TASK_TIME_ACTION_TYPE_ID,
              extra: { taskId: task.id },
              schedule: { at: new Date(startTime), allowWhileIdle: true },
            },
          });
        }

        if (task.reminders) {
          task.reminders.forEach((rem) => {
            const remTime = startTime - rem.offsetMinutes * 60 * 1000;
            if (remTime > now) {
              individualAlerts.push({
                fireAt: remTime,
                payload: {
                  title: `🚀 Recordatorio (Faltan ${rem.offsetMinutes}m): ${task.title}`,
                  body,
                  channelId: ALERT_CHANNEL_ID,
                  smallIcon: 'ic_launcher',
                  largeIcon: 'ic_launcher',
                  iconColor: '#2563eb',
                  actionTypeId: TASK_TIME_ACTION_TYPE_ID,
                  extra: { taskId: task.id },
                  schedule: { at: new Date(remTime), allowWhileIdle: true },
                },
              });
            }
          });
        }

        if (endTime > now) {
          individualAlerts.push({
            fireAt: endTime,
            payload: {
              title: `⚠️ Fecha Límite: ${task.title}`,
              body,
              channelId: ALERT_CHANNEL_ID,
              smallIcon: 'ic_launcher',
              largeIcon: 'ic_launcher',
              iconColor: '#2563eb',
              actionTypeId: TASK_TIME_ACTION_TYPE_ID,
              extra: { taskId: task.id },
              schedule: { at: new Date(endTime), allowWhileIdle: true },
            },
          });
        }

        if (task.reminders) {
          task.reminders.forEach((rem) => {
            const remEnd = endTime - rem.offsetMinutes * 60 * 1000;
            if (remEnd > now) {
              individualAlerts.push({
                fireAt: remEnd,
                payload: {
                  title: `⏰ Recordatorio Entrega (${rem.offsetMinutes}m): ${task.title}`,
                  body,
                  channelId: ALERT_CHANNEL_ID,
                  smallIcon: 'ic_launcher',
                  largeIcon: 'ic_launcher',
                  iconColor: '#2563eb',
                  actionTypeId: TASK_TIME_ACTION_TYPE_ID,
                  extra: { taskId: task.id },
                  schedule: { at: new Date(remEnd), allowWhileIdle: true },
                },
              });
            }
          });
        }
      });
    }

    individualAlerts.sort((a, b) => a.fireAt - b.fireAt);
    const maxIndividualSlots = Math.max(0, 50 - briefingNotifications.length);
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

