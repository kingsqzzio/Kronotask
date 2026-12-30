import { createClient, RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import {
  BackgroundTone,
  Board,
  CalendarSyncSettings,
  CloudBackupSnapshot,
  CustomPriorityDefinition,
  CustomTag,
  CustomTypeDefinition,
  LightThemeConfig,
  NationalHolidaysConfig,
  NotificationScheduleConfig,
  PlanningPeriodConfig,
  QuadrantConfig,
  SharedBoardConfig,
  SharedBoardSubscription,
  SharedTaskRecord,
  TaskItem,
} from '../types';
import { getPublicAppBaseUrl } from './sharedBoards';
import { getCanonicalUserKey, getPureGoogleIdToken, getServerAuthToken } from './firebase';

const BUILD_SUPABASE_URL = String((import.meta as any).env?.VITE_SUPABASE_URL || '').trim();
const BUILD_SUPABASE_ANON_KEY = String((import.meta as any).env?.VITE_SUPABASE_ANON_KEY || '').trim();
const STORAGE_SUPA_PUBLIC_CFG = 'kronotask_supa_public_cfg_v1';

function readCachedPublicConfig(): { url: string; anonKey: string } {
  try {
    const raw = localStorage.getItem(STORAGE_SUPA_PUBLIC_CFG);
    if (raw) {
      const parsed = JSON.parse(raw) as { url?: string; anonKey?: string };
      return {
        url: String(parsed?.url || '').trim(),
        anonKey: String(parsed?.anonKey || '').trim(),
      };
    }
  } catch {
    // ignore storage errors
  }
  return { url: '', anonKey: '' };
}

const initialCachedCfg = readCachedPublicConfig();
let runtimeSupabaseUrl = BUILD_SUPABASE_URL || initialCachedCfg.url;
let runtimeSupabaseAnonKey = BUILD_SUPABASE_ANON_KEY || initialCachedCfg.anonKey;

export type SyncableSettingsPayload = {
  boards?: Board[];
  customTypes?: CustomTypeDefinition[];
  customPriorities?: CustomPriorityDefinition[];
  tags?: CustomTag[];
  quadrantConfig?: QuadrantConfig;
  theme?: LightThemeConfig;
  bgTone?: BackgroundTone;
  acceptedCollisions?: string[];
  planningPeriod?: PlanningPeriodConfig;
  notificationSchedule?: NotificationScheduleConfig;
  calendarSyncSettings?: CalendarSyncSettings;
  nationalHolidays?: NationalHolidaysConfig;
  sharedBoards?: SharedBoardConfig[];
  sharedSubscriptions?: SharedBoardSubscription[];
  currentBoardId?: string;
};

interface CachedSupabaseJwt {
  userKey: string;
  token: string;
  expiresAtMs: number;
}

let cachedJwt: CachedSupabaseJwt | null = null;
let supabaseClientInstance: SupabaseClient | null = null;
let supabaseClientToken = '';
let anonClientInstance: SupabaseClient | null = null;
let sessionPromise: Promise<{ ok: boolean; userKey: string; reason?: string }> | null = null;
let configBootstrapPromise: Promise<boolean> | null = null;
let lastSupabaseError: string | null = null;
let directGoogleIdTokenDisabled = false;

type SupabaseErrorListener = (info: { message: string }) => void;
const supabaseErrorListeners = new Set<SupabaseErrorListener>();
type SupabaseConfigListener = (configured: boolean) => void;
const supabaseConfigListeners = new Set<SupabaseConfigListener>();

function getSupabasePublicConfig(): { url: string; anonKey: string } {
  return {
    url: runtimeSupabaseUrl,
    anonKey: runtimeSupabaseAnonKey,
  };
}

export function isSupabaseConfigured(): boolean {
  const { url, anonKey } = getSupabasePublicConfig();
  return Boolean(url && anonKey);
}

export function subscribeToSupabaseConfig(listener: SupabaseConfigListener): () => void {
  supabaseConfigListeners.add(listener);
  return () => {
    supabaseConfigListeners.delete(listener);
  };
}

function applyRuntimeSupabaseConfig(urlRaw?: string, anonKeyRaw?: string): boolean {
  const nextUrl = String(urlRaw || '').trim();
  const nextKey = String(anonKeyRaw || '').trim();
  if (!nextUrl || !nextKey) return isSupabaseConfigured();

  const changed = nextUrl !== runtimeSupabaseUrl || nextKey !== runtimeSupabaseAnonKey;
  runtimeSupabaseUrl = nextUrl;
  runtimeSupabaseAnonKey = nextKey;

  try {
    localStorage.setItem(
      STORAGE_SUPA_PUBLIC_CFG,
      JSON.stringify({ url: nextUrl, anonKey: nextKey })
    );
  } catch {
    // ignore storage errors
  }

  if (changed) {
    anonClientInstance = null;
    supabaseClientInstance = null;
    supabaseClientToken = '';
    supabaseConfigListeners.forEach((cb) => {
      try {
        cb(true);
      } catch {
        // ignore listener errors
      }
    });
  }
  return true;
}

export function subscribeToSupabaseErrors(listener: SupabaseErrorListener): () => void {
  supabaseErrorListeners.add(listener);
  return () => {
    supabaseErrorListeners.delete(listener);
  };
}

export function formatSupabaseErrorMessage(err: unknown): string {
  if (!err) return 'Error de conexión con Supabase';
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'object') {
    const anyErr = err as Record<string, any>;
    if (typeof anyErr.message === 'string' && anyErr.message.trim()) {
      const extra = anyErr.hint || anyErr.details;
      return extra ? `${anyErr.message} (${extra})` : anyErr.message;
    }
    if (typeof anyErr.error === 'string' && anyErr.error.trim()) {
      return anyErr.error;
    }
    if (typeof anyErr.error_description === 'string' && anyErr.error_description.trim()) {
      return anyErr.error_description;
    }
    if (typeof anyErr.msg === 'string' && anyErr.msg.trim()) {
      return anyErr.msg;
    }
    try {
      const json = JSON.stringify(err);
      if (json && json !== '{}' && json !== '[]') return json;
    } catch {
      // ignore serialization error
    }
  }
  const str = String(err);
  return str === '[object Object]' ? 'Error de consulta en Supabase' : str;
}

function reportSupabaseError(err: unknown): void {
  const msg = formatSupabaseErrorMessage(err);
  lastSupabaseError = msg;
  supabaseErrorListeners.forEach((cb) => {
    try {
      cb({ message: msg });
    } catch {
      // ignore listener errors
    }
  });
}

export function getSupabaseStatusInfo(): {
  configured: boolean;
  authenticated: boolean;
  lastError: string | null;
} {
  return {
    configured: isSupabaseConfigured(),
    authenticated: Boolean(cachedJwt && cachedJwt.expiresAtMs > Date.now()),
    lastError: lastSupabaseError,
  };
}

function getAnonClient(): SupabaseClient {
  const { url, anonKey } = getSupabasePublicConfig();
  if (!url || !anonKey) {
    throw new Error('Supabase no está configurado en las variables de entorno.');
  }
  if (!anonClientInstance) {
    anonClientInstance = createClient(url, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  return anonClientInstance;
}

function getAuthedClient(): SupabaseClient {
  const { url, anonKey } = getSupabasePublicConfig();
  if (!url || !anonKey) {
    throw new Error('Supabase no está configurado en las variables de entorno.');
  }
  const token = cachedJwt?.token || '';
  if (!token) {
    return getAnonClient();
  }
  if (!supabaseClientInstance || supabaseClientToken !== token) {
    supabaseClientInstance = createClient(url, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
      realtime: {
        headers: {
          apikey: anonKey,
        },
        params: {
          eventsPerSecond: 10,
        },
      },
    });
    try {
      supabaseClientInstance.realtime.setAuth(token);
    } catch {
      // ignore realtime setAuth fallback
    }
    supabaseClientToken = token;
  }
  return supabaseClientInstance;
}

const STORAGE_SUPA_REFRESH_TOKEN = 'kronotask_supa_refresh_token_v1';

function readStoredRefreshToken(userKey: string): string {
  try {
    const raw = localStorage.getItem(STORAGE_SUPA_REFRESH_TOKEN);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { userKey?: string; refreshToken?: string };
    if (parsed?.userKey === userKey && parsed?.refreshToken) {
      return String(parsed.refreshToken);
    }
  } catch {
    // ignore storage errors
  }
  return '';
}

function saveStoredRefreshToken(userKey: string, refreshToken?: string | null): void {
  try {
    if (userKey && refreshToken) {
      localStorage.setItem(
        STORAGE_SUPA_REFRESH_TOKEN,
        JSON.stringify({ userKey, refreshToken })
      );
    } else {
      localStorage.removeItem(STORAGE_SUPA_REFRESH_TOKEN);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearSupabaseSession(): void {
  cachedJwt = null;
  supabaseClientToken = '';
  saveStoredRefreshToken('', null);
  if (supabaseClientInstance) {
    try {
      supabaseClientInstance.removeAllChannels();
    } catch {
      // ignore cleanup error
    }
    supabaseClientInstance = null;
  }
  lastSupabaseError = null;
}

const STORAGE_API_BASE_URL = 'kronotask_api_base_url_v1';

function getNativeApiBaseCandidates(): string[] {
  const candidates: string[] = [];
  const pushUnique = (raw?: string | null) => {
    const clean = String(raw || '').trim().replace(/\/+$/, '');
    if (clean && clean.startsWith('http') && !candidates.includes(clean)) {
      candidates.push(clean);
    }
  };

  try {
    const cached = localStorage.getItem(STORAGE_API_BASE_URL);
    if (cached && !cached.includes('kings.qzz.io')) {
      pushUnique(cached);
    }
  } catch {
    // ignore storage errors
  }

  const explicitApiBase = String((import.meta as any).env?.VITE_API_BASE_URL || '').trim();
  pushUnique(explicitApiBase);

  const publicAppUrl = getPublicAppBaseUrl();
  if (publicAppUrl && !publicAppUrl.includes('kings.qzz.io')) {
    pushUnique(publicAppUrl);
  }

  pushUnique('https://chronotask.onrender.com');
  pushUnique('https://chronotask-1921.onrender.com');
  pushUnique(publicAppUrl);

  return candidates;
}

function resolveApiEndpoint(subpath: string): string {
  if (Capacitor.isNativePlatform()) {
    const candidates = getNativeApiBaseCandidates();
    return `${candidates[0] || getPublicAppBaseUrl()}${subpath}`;
  }
  const base = (import.meta as any).env?.BASE_URL || '/chronotask/';
  const cleanPrefix = base.endsWith('/') ? base.slice(0, -1) : base;
  if (typeof window !== 'undefined' && cleanPrefix && !window.location.pathname.startsWith(cleanPrefix)) {
    return subpath;
  }
  return `${cleanPrefix}${subpath}`;
}

async function fetchApiJsonWithNativeFallback<T extends Record<string, any>>(
  subpath: string,
  init: RequestInit,
  isReadyResult: (res: Response, body: T) => boolean
): Promise<{ res: Response; body: T } | null> {
  if (!Capacitor.isNativePlatform()) {
    const res = await fetch(resolveApiEndpoint(subpath), {
      ...init,
      credentials: 'include',
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return null;
    }
    const body = (await res.json().catch(() => ({}))) as T;
    return { res, body };
  }

  const candidates = getNativeApiBaseCandidates();
  let lastValidResponse: { res: Response; body: T } | null = null;

  for (const base of candidates) {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 9000) : null;
      const res = await fetch(`${base}${subpath}`, {
        ...init,
        credentials: 'omit',
        cache: 'no-store',
        signal: controller?.signal,
      }).finally(() => {
        if (timer) clearTimeout(timer);
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        // Redirected to Kings Hub HTML login or non-API page -> skip candidate
        continue;
      }

      const body = (await res.json().catch(() => ({}))) as T;
      lastValidResponse = { res, body };
      if (isReadyResult(res, body)) {
        try {
          if (!base.includes('kings.qzz.io')) {
            localStorage.setItem(STORAGE_API_BASE_URL, base);
          }
        } catch {
          // ignore storage errors
        }
        return { res, body };
      }
    } catch {
      // Try next candidate
    }
  }

  return lastValidResponse;
}

export async function bootstrapSupabaseConfig(): Promise<boolean> {
  if (BUILD_SUPABASE_URL && BUILD_SUPABASE_ANON_KEY) {
    return true;
  }
  if (configBootstrapPromise) {
    return configBootstrapPromise;
  }

  configBootstrapPromise = (async () => {
    try {
      const result = await fetchApiJsonWithNativeFallback<{
        configured?: boolean;
        url?: string;
        anonKey?: string;
      }>(
        '/api/auth/supabase-config',
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
        },
        (res, body) => res.ok && Boolean(body.configured && body.url && body.anonKey)
      );
      if (!result || !result.res.ok) return isSupabaseConfigured();
      const { body } = result;
      if (body.configured && body.url && body.anonKey) {
        return applyRuntimeSupabaseConfig(body.url, body.anonKey);
      }
      return isSupabaseConfigured();
    } catch {
      return isSupabaseConfigured();
    } finally {
      configBootstrapPromise = null;
    }
  })();

  return configBootstrapPromise;
}

export async function ensureSupabaseSession(
  userKeyOrProfile: string | { uid?: string; email?: string }
): Promise<{ ok: boolean; userKey: string; reason?: string }> {
  const userKey = getCanonicalUserKey(userKeyOrProfile);
  if (!isSupabaseConfigured()) {
    await bootstrapSupabaseConfig();
  }
  if (!isSupabaseConfigured()) {
    return { ok: false, userKey, reason: 'Supabase no está configurado en el servidor todavía.' };
  }
  if (!userKey) {
    return { ok: false, userKey: '', reason: 'Usuario no identificado.' };
  }

  // Reuse valid cached JWT if still fresh (> 3 minutes left)
  if (
    cachedJwt &&
    cachedJwt.userKey === userKey &&
    cachedJwt.expiresAtMs - Date.now() > 3 * 60 * 1000
  ) {
    return { ok: true, userKey };
  }

  if (sessionPromise) {
    return sessionPromise;
  }

  sessionPromise = (async () => {
    try {
      // 0. Direct Supabase Auth refresh_token (zero Render dependency, works across app restarts)
      const storedRefreshToken = readStoredRefreshToken(userKey);
      if (storedRefreshToken) {
        try {
          const { data, error } = await getAnonClient().auth.refreshSession({
            refresh_token: storedRefreshToken,
          });
          if (!error && data?.session?.access_token) {
            const expiresAtMs = data.session.expires_at
              ? data.session.expires_at * 1000
              : Date.now() + Math.max(600, Number(data.session.expires_in || 3600)) * 1000;
            cachedJwt = {
              userKey,
              token: data.session.access_token,
              expiresAtMs,
            };
            if (data.session.refresh_token) {
              saveStoredRefreshToken(userKey, data.session.refresh_token);
            }
            lastSupabaseError = null;
            getAuthedClient();
            return { ok: true, userKey };
          }
          saveStoredRefreshToken('', null);
        } catch {
          saveStoredRefreshToken('', null);
        }
      }

      // 1. Direct Supabase Auth (zero Render dependency) when Google OAuth ID Token is available
      if (!directGoogleIdTokenDisabled) {
        try {
          const pureGoogleIdToken = await getPureGoogleIdToken();
          if (pureGoogleIdToken) {
            const { data, error } = await getAnonClient().auth.signInWithIdToken({
              provider: 'google',
              token: pureGoogleIdToken,
            });
            if (!error && data?.session?.access_token) {
              const expiresAtMs = data.session.expires_at
                ? data.session.expires_at * 1000
                : Date.now() + Math.max(600, Number(data.session.expires_in || 3600)) * 1000;
              cachedJwt = {
                userKey,
                token: data.session.access_token,
                expiresAtMs,
              };
              if (data.session.refresh_token) {
                saveStoredRefreshToken(userKey, data.session.refresh_token);
              }
              lastSupabaseError = null;
              getAuthedClient();
              return { ok: true, userKey };
            }
            const errMsg = String(error?.message || '').toLowerCase();
            if (
              errMsg.includes('provider') ||
              errMsg.includes('not enabled') ||
              errMsg.includes('unacceptable') ||
              errMsg.includes('nonce')
            ) {
              directGoogleIdTokenDisabled = true;
            }
          }
        } catch {
          // Fall through seamlessly to backend bridge
        }
      }

      // 2. Backend token bridge fallback (Render / Kings Hub)
      const idToken = await getServerAuthToken();
      if (Capacitor.isNativePlatform() && !idToken) {
        const reason =
          'No se encontró token de Google activo en Android. Cierra sesión y vuelve a iniciar sesión con Google.';
        reportSupabaseError(reason);
        return { ok: false, userKey, reason };
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }

      const result = await fetchApiJsonWithNativeFallback<{
        ok?: boolean;
        token?: string;
        userKey?: string;
        expiresAt?: number;
        error?: string;
        configured?: boolean;
        supabaseUrl?: string;
        supabaseAnonKey?: string;
      }>(
        '/api/auth/supabase-token',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ userKey }),
        },
        (res, body) => res.ok && Boolean(body.token)
      );

      if (!result) {
        const reason = 'No se pudo conectar con el servidor de Taskings para autenticar Supabase.';
        reportSupabaseError(reason);
        return { ok: false, userKey, reason };
      }

      const { res, body } = result;
      if (!res.ok || !body.token) {
        const reason =
          body.error ||
          (body.configured === false
            ? 'Falta configurar SUPABASE_SECRET_KEY o SUPABASE_JWT_SECRET en el servidor.'
            : `No se pudo autenticar sesión en Supabase (HTTP ${res.status}).`);
        reportSupabaseError(reason);
        return { ok: false, userKey, reason };
      }

      if (body.supabaseUrl && body.supabaseAnonKey) {
        applyRuntimeSupabaseConfig(body.supabaseUrl, body.supabaseAnonKey);
      }

      cachedJwt = {
        userKey: body.userKey || userKey,
        token: body.token,
        expiresAtMs: body.expiresAt || Date.now() + 90 * 60 * 1000,
      };
      lastSupabaseError = null;
      getAuthedClient();
      return { ok: true, userKey: cachedJwt.userKey };
    } catch (err) {
      reportSupabaseError(err);
      return {
        ok: false,
        userKey,
        reason: err instanceof Error ? err.message : 'Error conectando con el puente de sesión Supabase.',
      };
    } finally {
      sessionPromise = null;
    }
  })();

  return sessionPromise;
}

function sanitizeCalendarSettingsForCloud(cfg: CalendarSyncSettings): CalendarSyncSettings {
  return {
    masterEnabled: cfg.masterEnabled,
    syncDaysBehind: cfg.syncDaysBehind,
    syncDaysAhead: cfg.syncDaysAhead,
    dailyAutoSyncTime: cfg.dailyAutoSyncTime,
    google: {
      enabled: cfg.google.enabled,
      boardId: cfg.google.boardId,
      accountEmail: cfg.google.accountEmail,
    },
    ics: {
      enabled: cfg.ics.enabled,
      feeds: (cfg.ics.feeds || []).map((f) => ({
        id: f.id,
        name: f.name,
        url: f.url,
        boardId: f.boardId,
        enabled: f.enabled,
        importMode: f.importMode,
      })),
    },
  };
}

// ============================================================================
// TASKS (Row-level persistence + Delta Sync + Realtime)
// ============================================================================

const syncedTaskHashByKey = new Map<string, string>();

function recordTaskHash(userKey: string, task: TaskItem): string {
  const clean = JSON.parse(JSON.stringify(task));
  const serialized = JSON.stringify(clean);
  syncedTaskHashByKey.set(`${userKey}::${task.id}`, serialized);
  return serialized;
}

function toTaskRow(userKey: string, task: TaskItem) {
  const clean = JSON.parse(JSON.stringify(task)) as TaskItem;
  return {
    user_key: userKey,
    id: clean.id,
    board_id: clean.boardId || 'board-work',
    status: clean.status || 'todo',
    title: (clean.title || '').slice(0, 500),
    start_date: clean.startDate || '',
    end_date: clean.endDate || '',
    updated_at: clean.updatedAt || new Date().toISOString(),
    payload: clean,
  };
}

export async function fetchAllSupabaseTasks(
  userKeyOrProfile: string | { uid?: string; email?: string }
): Promise<TaskItem[]> {
  const session = await ensureSupabaseSession(userKeyOrProfile);
  if (!session.ok || !session.userKey) {
    throw new Error(session.reason || 'Sesión Supabase no disponible.');
  }
  const client = getAuthedClient();
  const { data, error } = await client
    .from('chronotask_tasks')
    .select('id, payload')
    .eq('user_key', session.userKey)
    .order('updated_at', { ascending: false })
    .limit(2500);

  if (error) {
    reportSupabaseError(error);
    throw new Error(error.message);
  }

  const tasks: TaskItem[] = [];
  (data || []).forEach((row: any) => {
    const t = row?.payload as TaskItem | undefined;
    if (t && t.id) {
      recordTaskHash(session.userKey, t);
      tasks.push(t);
    }
  });
  return tasks;
}

export async function syncSingleTaskToSupabase(
  userKeyOrProfile: string | { uid?: string; email?: string },
  task: TaskItem
): Promise<void> {
  if (!task?.id) return;
  const session = await ensureSupabaseSession(userKeyOrProfile);
  if (!session.ok || !session.userKey) return;

  const cacheKey = `${session.userKey}::${task.id}`;
  const clean = JSON.parse(JSON.stringify(task)) as TaskItem;
  const serialized = JSON.stringify(clean);
  if (syncedTaskHashByKey.get(cacheKey) === serialized) return;

  const client = getAuthedClient();
  const { error } = await client
    .from('chronotask_tasks')
    .upsert(toTaskRow(session.userKey, clean), { onConflict: 'user_key,id' });

  if (error) {
    reportSupabaseError(error);
    throw new Error(error.message);
  }
  syncedTaskHashByKey.set(cacheKey, serialized);
}

export async function deleteSingleTaskFromSupabase(
  userKeyOrProfile: string | { uid?: string; email?: string },
  taskId: string
): Promise<void> {
  if (!taskId) return;
  const session = await ensureSupabaseSession(userKeyOrProfile);
  if (!session.ok || !session.userKey) return;

  syncedTaskHashByKey.delete(`${session.userKey}::${taskId}`);
  const client = getAuthedClient();
  const { error } = await client
    .from('chronotask_tasks')
    .delete()
    .eq('user_key', session.userKey)
    .eq('id', taskId);

  if (error) {
    reportSupabaseError(error);
    throw new Error(error.message);
  }
}

export async function syncTaskMutationsBatchToSupabase(
  userKeyOrProfile: string | { uid?: string; email?: string },
  upsertTasks: TaskItem[] = [],
  deleteTaskIds: string[] = []
): Promise<void> {
  const session = await ensureSupabaseSession(userKeyOrProfile);
  if (!session.ok || !session.userKey) return;
  const client = getAuthedClient();
  const userKey = session.userKey;

  const uniqueDeletes = Array.from(new Set(deleteTaskIds.filter(Boolean)));
  const deleteSet = new Set(uniqueDeletes);

  if (uniqueDeletes.length > 0) {
    uniqueDeletes.forEach((id) => syncedTaskHashByKey.delete(`${userKey}::${id}`));
    for (let i = 0; i < uniqueDeletes.length; i += 200) {
      const chunk = uniqueDeletes.slice(i, i + 200);
      const { error } = await client
        .from('chronotask_tasks')
        .delete()
        .eq('user_key', userKey)
        .in('id', chunk);
      if (error) {
        reportSupabaseError(error);
        throw new Error(error.message);
      }
    }
  }

  const dedupedUpserts = new Map<string, { task: TaskItem; serialized: string }>();
  upsertTasks.forEach((t) => {
    if (!t?.id || deleteSet.has(t.id)) return;
    const clean = JSON.parse(JSON.stringify(t)) as TaskItem;
    const serialized = JSON.stringify(clean);
    if (syncedTaskHashByKey.get(`${userKey}::${clean.id}`) !== serialized) {
      dedupedUpserts.set(clean.id, { task: clean, serialized });
    }
  });

  const rowsToUpsert = Array.from(dedupedUpserts.values());
  for (let i = 0; i < rowsToUpsert.length; i += 200) {
    const chunk = rowsToUpsert.slice(i, i + 200);
    const { error } = await client
      .from('chronotask_tasks')
      .upsert(
        chunk.map((item) => toTaskRow(userKey, item.task)),
        { onConflict: 'user_key,id' }
      );
    if (error) {
      reportSupabaseError(error);
      throw new Error(error.message);
    }
    chunk.forEach((item) => {
      syncedTaskHashByKey.set(`${userKey}::${item.task.id}`, item.serialized);
    });
  }
}

export function subscribeToSupabaseTasks(
  userKeyOrProfile: string | { uid?: string; email?: string },
  onTasksChange: (
    changedTasks: TaskItem[],
    removedTaskIds: string[],
    isAuthoritativeSnapshot?: boolean
  ) => void,
  onError?: (error: unknown) => void
): () => void {
  let cancelled = false;
  let channel: RealtimeChannel | null = null;
  let lastDeltaIso = '';

  (async () => {
    try {
      const session = await ensureSupabaseSession(userKeyOrProfile);
      if (cancelled) return;
      if (!session.ok || !session.userKey) {
        onError?.(new Error(session.reason || 'Sesión Supabase no disponible.'));
        return;
      }

      const client = getAuthedClient();
      const userKey = session.userKey;

      const { data, error } = await client
        .from('chronotask_tasks')
        .select('id, updated_at, payload')
        .eq('user_key', userKey)
        .order('updated_at', { ascending: false })
        .limit(2500);

      if (cancelled) return;
      if (error) {
        reportSupabaseError(error);
        onError?.(error);
        return;
      }

      const initialTasks: TaskItem[] = [];
      let newestIso = '';
      (data || []).forEach((row: any) => {
        const t = row?.payload as TaskItem | undefined;
        if (t && t.id) {
          recordTaskHash(userKey, t);
          initialTasks.push(t);
        }
        const rowTs = String(row?.updated_at || '');
        if (rowTs && rowTs > newestIso) newestIso = rowTs;
      });
      lastDeltaIso = newestIso || new Date().toISOString();
      onTasksChange(initialTasks, [], true);

      channel = client
        .channel(`kronotask-tasks-${userKey}-${Date.now()}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'chronotask_tasks',
            filter: `user_key=eq.${userKey}`,
          },
          (payload: any) => {
            if (cancelled) return;
            if (payload.eventType === 'DELETE') {
              const oldId = String(payload.old?.id || '');
              if (oldId) {
                syncedTaskHashByKey.delete(`${userKey}::${oldId}`);
                onTasksChange([], [oldId], false);
              }
              return;
            }
            const nextTask = payload.new?.payload as TaskItem | undefined;
            if (nextTask && nextTask.id) {
              const cacheKey = `${userKey}::${nextTask.id}`;
              const incomingSerialized = JSON.stringify(JSON.parse(JSON.stringify(nextTask)));
              if (syncedTaskHashByKey.get(cacheKey) === incomingSerialized) {
                return;
              }
              syncedTaskHashByKey.set(cacheKey, incomingSerialized);
              if (payload.new?.updated_at && String(payload.new.updated_at) > lastDeltaIso) {
                lastDeltaIso = String(payload.new.updated_at);
              }
              onTasksChange([nextTask], [], false);
            }
          }
        )
        .subscribe((status) => {
          if (status === 'CHANNEL_ERROR') {
            onError?.(new Error('Error en canal Realtime de tareas Supabase.'));
          }
        });
    } catch (err) {
      if (!cancelled) {
        reportSupabaseError(err);
        onError?.(err);
      }
    }
  })();

  return () => {
    cancelled = true;
    if (channel) {
      try {
        getAuthedClient().removeChannel(channel);
      } catch {
        // ignore unsubscribe error
      }
      channel = null;
    }
  };
}

// ============================================================================
// USER SETTINGS (Debounce + Per-field Hash Skip + Realtime)
// ============================================================================

const lastSyncedSettingsFieldHashes = new Map<string, Map<string, string>>();
const pendingSettingsPatches = new Map<string, Record<string, any>>();
const settingsSyncTimers = new Map<string, ReturnType<typeof setTimeout>>();
const seededSettingsKeysThisSession = new Set<string>();

function mapSettingsRowToClient(row: Record<string, any>): Record<string, any> {
  return {
    boards: Array.isArray(row.boards) ? row.boards : undefined,
    customTypes: Array.isArray(row.custom_types) ? row.custom_types : undefined,
    customPriorities: Array.isArray(row.custom_priorities) ? row.custom_priorities : undefined,
    tags: Array.isArray(row.tags) ? row.tags : undefined,
    quadrantConfig: row.quadrant_config ?? undefined,
    theme: row.theme ?? undefined,
    bgTone: row.bg_tone ?? undefined,
    acceptedCollisions: Array.isArray(row.accepted_collisions) ? row.accepted_collisions : undefined,
    planningPeriod: row.planning_period ?? undefined,
    notificationSchedule: row.notification_schedule ?? undefined,
    calendarSyncSettings: row.calendar_sync_settings ?? undefined,
    nationalHolidays: row.national_holidays ?? undefined,
    sharedBoards: Array.isArray(row.shared_boards) ? row.shared_boards : undefined,
    sharedSubscriptions: Array.isArray(row.shared_subscriptions) ? row.shared_subscriptions : undefined,
    currentBoardId: row.current_board_id ?? undefined,
    migratedFromFirebase: Boolean(row.migrated_from_firebase),
    migratedAt: row.migrated_at ?? undefined,
  };
}

function mapClientSettingsToDbPatch(input: Record<string, any>): Record<string, any> {
  const dbPatch: Record<string, any> = {};
  if (input.boards !== undefined) dbPatch.boards = input.boards;
  if (input.customTypes !== undefined) dbPatch.custom_types = input.customTypes;
  if (input.customPriorities !== undefined) dbPatch.custom_priorities = input.customPriorities;
  if (input.tags !== undefined) dbPatch.tags = input.tags;
  if (input.quadrantConfig !== undefined) dbPatch.quadrant_config = input.quadrantConfig;
  if (input.theme !== undefined) dbPatch.theme = input.theme;
  if (input.bgTone !== undefined) dbPatch.bg_tone = input.bgTone;
  if (input.acceptedCollisions !== undefined) dbPatch.accepted_collisions = input.acceptedCollisions;
  if (input.planningPeriod !== undefined) dbPatch.planning_period = input.planningPeriod;
  if (input.notificationSchedule !== undefined) dbPatch.notification_schedule = input.notificationSchedule;
  if (input.calendarSyncSettings !== undefined) {
    dbPatch.calendar_sync_settings = sanitizeCalendarSettingsForCloud(
      input.calendarSyncSettings as CalendarSyncSettings
    );
  }
  if (input.nationalHolidays !== undefined) dbPatch.national_holidays = input.nationalHolidays;
  if (input.sharedBoards !== undefined) dbPatch.shared_boards = input.sharedBoards;
  if (input.sharedSubscriptions !== undefined) dbPatch.shared_subscriptions = input.sharedSubscriptions;
  if (input.currentBoardId !== undefined) dbPatch.current_board_id = input.currentBoardId;
  return dbPatch;
}

function recordSettingsFieldHashes(userKey: string, clientSettings: Record<string, any>) {
  let fieldMap = lastSyncedSettingsFieldHashes.get(userKey);
  if (!fieldMap) {
    fieldMap = new Map<string, string>();
    lastSyncedSettingsFieldHashes.set(userKey, fieldMap);
  }
  Object.entries(clientSettings).forEach(([k, v]) => {
    if (v === undefined) return;
    const normalized =
      k === 'calendarSyncSettings' && v
        ? sanitizeCalendarSettingsForCloud(v as CalendarSyncSettings)
        : v;
    try {
      fieldMap!.set(k, JSON.stringify(normalized));
    } catch {
      // ignore circular
    }
  });
}

export async function fetchSupabaseSettingsRow(
  userKeyOrProfile: string | { uid?: string; email?: string }
): Promise<Record<string, any> | null> {
  const session = await ensureSupabaseSession(userKeyOrProfile);
  if (!session.ok || !session.userKey) return null;
  const client = getAuthedClient();
  const { data, error } = await client
    .from('chronotask_user_settings')
    .select('*')
    .eq('user_key', session.userKey)
    .maybeSingle();

  if (error) {
    reportSupabaseError(error);
    return null;
  }
  if (!data) return null;
  const mapped = mapSettingsRowToClient(data);
  recordSettingsFieldHashes(session.userKey, mapped);
  return mapped;
}

export async function upsertSupabaseSettingsImmediate(
  userKeyOrProfile: string | { uid?: string; email?: string },
  settings: SyncableSettingsPayload & { migratedFromFirebase?: boolean; migratedAt?: string }
): Promise<void> {
  const session = await ensureSupabaseSession(userKeyOrProfile);
  if (!session.ok || !session.userKey) {
    throw new Error(session.reason || 'Sesión Supabase no disponible.');
  }
  const email =
    typeof userKeyOrProfile === 'object' && userKeyOrProfile?.email
      ? userKeyOrProfile.email
      : '';
  const cleanInput = JSON.parse(JSON.stringify(settings)) as Record<string, any>;
  const dbPatch = mapClientSettingsToDbPatch(cleanInput);
  if (settings.migratedFromFirebase !== undefined) {
    dbPatch.migrated_from_firebase = Boolean(settings.migratedFromFirebase);
  }
  if (settings.migratedAt !== undefined) {
    dbPatch.migrated_at = settings.migratedAt;
  }

  const client = getAuthedClient();
  const { error } = await client.from('chronotask_user_settings').upsert(
    {
      user_key: session.userKey,
      email,
      ...dbPatch,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_key' }
  );

  if (error) {
    reportSupabaseError(error);
    throw new Error(error.message);
  }
  recordSettingsFieldHashes(session.userKey, cleanInput);
}

export async function syncSettingsToSupabase(
  userKeyOrProfile: string | { uid?: string; email?: string },
  settings: SyncableSettingsPayload
): Promise<void> {
  try {
    const userKey = getCanonicalUserKey(userKeyOrProfile);
    if (!userKey || !isSupabaseConfigured()) return;

    const cleanInput = JSON.parse(JSON.stringify(settings)) as Record<string, any>;
    if (cleanInput.calendarSyncSettings) {
      cleanInput.calendarSyncSettings = sanitizeCalendarSettingsForCloud(
        cleanInput.calendarSyncSettings as CalendarSyncSettings
      );
    }

    let fieldMap = lastSyncedSettingsFieldHashes.get(userKey);
    if (!fieldMap) {
      fieldMap = new Map<string, string>();
      lastSyncedSettingsFieldHashes.set(userKey, fieldMap);
    }

    const queued = pendingSettingsPatches.get(userKey) || {};
    let hasQueuedChange = false;
    Object.entries(cleanInput).forEach(([key, val]) => {
      if (val === undefined) return;
      const serialized = JSON.stringify(val);
      if (fieldMap!.get(key) !== serialized) {
        queued[key] = val;
        hasQueuedChange = true;
      }
    });

    if (!hasQueuedChange && Object.keys(queued).length === 0) return;

    pendingSettingsPatches.set(userKey, queued);
    const prevTimer = settingsSyncTimers.get(userKey);
    if (prevTimer) clearTimeout(prevTimer);

    const timer = setTimeout(async () => {
      settingsSyncTimers.delete(userKey);
      const patchToFlush = pendingSettingsPatches.get(userKey);
      pendingSettingsPatches.delete(userKey);
      if (!patchToFlush || Object.keys(patchToFlush).length === 0) return;
      try {
        await upsertSupabaseSettingsImmediate(userKeyOrProfile, patchToFlush);
      } catch (err) {
        console.warn('[Supabase Sync] Error flushing settings patch:', err);
      }
    }, 800);

    settingsSyncTimers.set(userKey, timer);
  } catch (err) {
    reportSupabaseError(err);
  }
}

export async function seedInitialSupabaseSettingsIfMissing(
  userKeyOrProfile: string | { uid?: string; email?: string },
  localSettings: SyncableSettingsPayload
): Promise<void> {
  const userKey = getCanonicalUserKey(userKeyOrProfile);
  if (!userKey || seededSettingsKeysThisSession.has(userKey)) return;
  seededSettingsKeysThisSession.add(userKey);

  try {
    const existing = await fetchSupabaseSettingsRow(userKeyOrProfile);
    if (!existing) {
      await upsertSupabaseSettingsImmediate(userKeyOrProfile, localSettings);
      return;
    }

    const patch: Record<string, any> = {};
    if (
      !existing.calendarSyncSettings &&
      localSettings.calendarSyncSettings &&
      (localSettings.calendarSyncSettings.masterEnabled ||
        localSettings.calendarSyncSettings.ics.feeds.length > 0 ||
        localSettings.calendarSyncSettings.google.enabled)
    ) {
      patch.calendarSyncSettings = localSettings.calendarSyncSettings;
    }
    if ((!existing.boards || existing.boards.length === 0) && localSettings.boards?.length) {
      patch.boards = localSettings.boards;
    }
    if (
      (!existing.customTypes || existing.customTypes.length === 0) &&
      localSettings.customTypes?.length
    ) {
      patch.customTypes = localSettings.customTypes;
    }
    if (
      (!existing.customPriorities || existing.customPriorities.length === 0) &&
      localSettings.customPriorities?.length
    ) {
      patch.customPriorities = localSettings.customPriorities;
    }
    if ((!existing.tags || existing.tags.length === 0) && localSettings.tags?.length) {
      patch.tags = localSettings.tags;
    }
    if (!existing.planningPeriod && localSettings.planningPeriod) {
      patch.planningPeriod = localSettings.planningPeriod;
    }
    if (!existing.notificationSchedule && localSettings.notificationSchedule) {
      patch.notificationSchedule = localSettings.notificationSchedule;
    }
    if (!existing.nationalHolidays && localSettings.nationalHolidays?.holidays?.length) {
      patch.nationalHolidays = localSettings.nationalHolidays;
    }
    if ((!existing.sharedBoards || existing.sharedBoards.length === 0) && localSettings.sharedBoards?.length) {
      patch.sharedBoards = localSettings.sharedBoards;
    }
    if (
      (!existing.sharedSubscriptions || existing.sharedSubscriptions.length === 0) &&
      localSettings.sharedSubscriptions?.length
    ) {
      patch.sharedSubscriptions = localSettings.sharedSubscriptions;
    }

    if (Object.keys(patch).length > 0) {
      await upsertSupabaseSettingsImmediate(userKeyOrProfile, patch);
    }
  } catch (err) {
    console.warn('[Supabase Sync] Error seeding settings:', err);
  }
}

export function subscribeToSupabaseSettings(
  userKeyOrProfile: string | { uid?: string; email?: string },
  onSettingsChange: (settings: Record<string, any>) => void
): () => void {
  let cancelled = false;
  let channel: RealtimeChannel | null = null;

  (async () => {
    const session = await ensureSupabaseSession(userKeyOrProfile);
    if (cancelled || !session.ok || !session.userKey) return;

    const existing = await fetchSupabaseSettingsRow(userKeyOrProfile);
    if (!cancelled && existing) {
      onSettingsChange(existing);
    }

    const client = getAuthedClient();
    channel = client
      .channel(`kronotask-settings-${session.userKey}-${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chronotask_user_settings',
          filter: `user_key=eq.${session.userKey}`,
        },
        (payload: any) => {
          if (cancelled || !payload.new) return;
          const mapped = mapSettingsRowToClient(payload.new);
          recordSettingsFieldHashes(session.userKey, mapped);
          onSettingsChange(mapped);
        }
      )
      .subscribe();
  })();

  return () => {
    cancelled = true;
    if (channel) {
      try {
        getAuthedClient().removeChannel(channel);
      } catch {
        // ignore unsubscribe error
      }
      channel = null;
    }
  };
}

// ============================================================================
// CLOUD BACKUPS (FIFO max 4 rows in public.chronotask_cloud_backups)
// ============================================================================

const STORAGE_SUPA_BACKUPS_CACHE = 'kronotask_supabase_backups_cache_v1';

export function getCachedSupabaseBackups(): CloudBackupSnapshot[] {
  try {
    const raw = localStorage.getItem(STORAGE_SUPA_BACKUPS_CACHE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

function saveCachedSupabaseBackups(list: CloudBackupSnapshot[]) {
  try {
    if (list.length > 0) {
      localStorage.setItem(STORAGE_SUPA_BACKUPS_CACHE, JSON.stringify(list));
    } else {
      localStorage.removeItem(STORAGE_SUPA_BACKUPS_CACHE);
    }
  } catch {
    // ignore storage errors
  }
}

export async function fetchSupabaseBackupsList(
  userKeyOrProfile: string | { uid?: string; email?: string }
): Promise<CloudBackupSnapshot[]> {
  const session = await ensureSupabaseSession(userKeyOrProfile);
  if (!session.ok || !session.userKey) {
    return getCachedSupabaseBackups();
  }

  const client = getAuthedClient();
  const { data, error } = await client
    .from('chronotask_cloud_backups')
    .select('id, created_at, device_info, task_count, completed_task_count, board_count, payload')
    .eq('user_key', session.userKey)
    .order('created_at', { ascending: false })
    .limit(4);

  if (error) {
    reportSupabaseError(error);
    return getCachedSupabaseBackups();
  }

  const list: CloudBackupSnapshot[] = (data || []).map((row: any) => ({
    id: String(row.id),
    createdAt: String(row.created_at),
    deviceInfo: row.device_info || 'Web',
    taskCount: Number(row.task_count || 0),
    completedTaskCount: Number(row.completed_task_count || 0),
    boardCount: Number(row.board_count || 0),
    data: row.payload || { tasks: [], boards: [], tags: [] },
  }));

  saveCachedSupabaseBackups(list);
  return list;
}

export async function saveUserDataToSupabase(
  userKeyOrProfile: string | { uid?: string; email?: string },
  data: CloudBackupSnapshot['data']
): Promise<CloudBackupSnapshot[]> {
  const session = await ensureSupabaseSession(userKeyOrProfile);
  if (!session.ok || !session.userKey) {
    throw new Error(session.reason || 'Inicia sesión para guardar respaldos en Supabase.');
  }

  const isAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const cleanData = JSON.parse(JSON.stringify(data)) as CloudBackupSnapshot['data'];
  const completedCount = (cleanData.tasks || []).filter((t) => t.status === 'done').length;

  const newSnapshot: CloudBackupSnapshot = {
    id: `backup_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    createdAt: new Date().toISOString(),
    deviceInfo: isAndroid ? 'Android' : 'Web',
    taskCount: (cleanData.tasks || []).length,
    completedTaskCount: completedCount,
    boardCount: (cleanData.boards || []).length,
    data: cleanData,
  };

  const client = getAuthedClient();
  const { error } = await client.from('chronotask_cloud_backups').upsert(
    {
      user_key: session.userKey,
      id: newSnapshot.id,
      created_at: newSnapshot.createdAt,
      device_info: newSnapshot.deviceInfo,
      task_count: newSnapshot.taskCount,
      completed_task_count: newSnapshot.completedTaskCount,
      board_count: newSnapshot.boardCount,
      payload: newSnapshot.data,
    },
    { onConflict: 'user_key,id' }
  );

  if (error) {
    reportSupabaseError(error);
    throw new Error(error.message);
  }

  // Enforce FIFO rotation (keep max 4 newest)
  const { data: allRows } = await client
    .from('chronotask_cloud_backups')
    .select('id, created_at')
    .eq('user_key', session.userKey)
    .order('created_at', { ascending: false });

  if (allRows && allRows.length > 4) {
    const obsoleteIds = allRows.slice(4).map((r: any) => String(r.id));
    if (obsoleteIds.length > 0) {
      await client
        .from('chronotask_cloud_backups')
        .delete()
        .eq('user_key', session.userKey)
        .in('id', obsoleteIds);
    }
  }

  return fetchSupabaseBackupsList(userKeyOrProfile);
}

export async function importBackupSnapshotsToSupabase(
  userKeyOrProfile: string | { uid?: string; email?: string },
  snapshots: CloudBackupSnapshot[]
): Promise<void> {
  if (!snapshots || snapshots.length === 0) return;
  const session = await ensureSupabaseSession(userKeyOrProfile);
  if (!session.ok || !session.userKey) return;

  const client = getAuthedClient();
  const top4 = snapshots.slice(0, 4);
  const rows = top4.map((snap) => ({
    user_key: session.userKey,
    id: snap.id,
    created_at: snap.createdAt || new Date().toISOString(),
    device_info: snap.deviceInfo || 'Migrado Firebase',
    task_count: snap.taskCount || snap.data?.tasks?.length || 0,
    completed_task_count:
      snap.completedTaskCount || (snap.data?.tasks || []).filter((t) => t.status === 'done').length,
    board_count: snap.boardCount || snap.data?.boards?.length || 0,
    payload: JSON.parse(JSON.stringify(snap.data || { tasks: [], boards: [], tags: [] })),
  }));

  const { error } = await client
    .from('chronotask_cloud_backups')
    .upsert(rows, { onConflict: 'user_key,id' });

  if (error) {
    reportSupabaseError(error);
    throw new Error(error.message);
  }
  saveCachedSupabaseBackups(top4);
}

export async function deleteSupabaseBackupSnapshot(
  userKeyOrProfile: string | { uid?: string; email?: string },
  backupId: string
): Promise<CloudBackupSnapshot[]> {
  const session = await ensureSupabaseSession(userKeyOrProfile);
  if (!session.ok || !session.userKey) {
    throw new Error(session.reason || 'Sesión Supabase no disponible.');
  }

  const client = getAuthedClient();
  const { error } = await client
    .from('chronotask_cloud_backups')
    .delete()
    .eq('user_key', session.userKey)
    .eq('id', backupId);

  if (error) {
    reportSupabaseError(error);
    throw new Error(error.message);
  }
  return fetchSupabaseBackupsList(userKeyOrProfile);
}

export async function replaceSupabaseRealtimeStateWithSnapshot(
  userKeyOrProfile: string | { uid?: string; email?: string },
  snapshotData: CloudBackupSnapshot['data']
): Promise<void> {
  const session = await ensureSupabaseSession(userKeyOrProfile);
  if (!session.ok || !session.userKey) return;
  const client = getAuthedClient();
  const userKey = session.userKey;

  const restoredTasks = Array.isArray(snapshotData.tasks) ? snapshotData.tasks : [];
  const restoredIds = new Set(restoredTasks.map((t) => t.id));

  const { data: existingRows } = await client
    .from('chronotask_tasks')
    .select('id')
    .eq('user_key', userKey);

  const idsToDelete = (existingRows || [])
    .map((r: any) => String(r.id))
    .filter((id) => !restoredIds.has(id));

  await syncTaskMutationsBatchToSupabase(userKeyOrProfile, restoredTasks, idsToDelete);
  await upsertSupabaseSettingsImmediate(userKeyOrProfile, {
    boards: snapshotData.boards,
    customTypes: snapshotData.customTypes,
    customPriorities: snapshotData.customPriorities,
    tags: snapshotData.tags,
    quadrantConfig: snapshotData.quadrantConfig,
    theme: snapshotData.theme,
    bgTone: snapshotData.bgTone,
    acceptedCollisions: snapshotData.acceptedCollisions,
    planningPeriod: snapshotData.planningPeriod,
    notificationSchedule: snapshotData.notificationSchedule,
    calendarSyncSettings: snapshotData.calendarSyncSettings,
    nationalHolidays: snapshotData.nationalHolidays,
    sharedBoards: snapshotData.sharedBoards,
    sharedSubscriptions: snapshotData.sharedSubscriptions,
  });
}

// ============================================================================
// SHARED BOARDS IN SUPABASE (Collaboration + Public .ics Feeds)
// ============================================================================

function mapSharedBoardRow(row: Record<string, any>): SharedBoardConfig {
  const rawEditors = Array.isArray(row.allowed_editor_emails)
    ? row.allowed_editor_emails
        .map((email: any) => String(email || '').trim().toLowerCase())
        .filter((email: string) => Boolean(email) && email.includes('@'))
        .slice(0, 50)
    : [];
  return {
    shareId: String(row.share_id),
    ownerKey: String(row.owner_key),
    ownerName: String(row.owner_name || 'Usuario Taskings'),
    scope: row.scope === 'master' ? 'master' : 'board',
    sourceBoardId: String(row.source_board_id),
    sourceBoardName: String(row.source_board_name || 'Tablero'),
    permission: row.permission === 'edit' ? 'edit' : 'view',
    allowedEditorEmails: rawEditors,
    feedToken: String(row.feed_token),
    active: Boolean(row.active),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function upsertSharedBoardConfigInSupabase(
  config: SharedBoardConfig
): Promise<void> {
  const session = await ensureSupabaseSession(config.ownerKey);
  if (!session.ok) {
    throw new Error(session.reason || 'Sesión Supabase requerida para compartir tablero.');
  }
  const allowedEditorEmails = Array.from(
    new Set(
      (Array.isArray(config.allowedEditorEmails) ? config.allowedEditorEmails : [])
        .map((email) => String(email || '').trim().toLowerCase())
        .filter((email) => email.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    )
  ).slice(0, 50);
  const client = getAuthedClient();
  const { error } = await client.from('chronotask_shared_boards').upsert(
    {
      share_id: config.shareId,
      owner_key: session.userKey || config.ownerKey,
      owner_name: (config.ownerName || 'Usuario Taskings').slice(0, 120),
      scope: config.scope,
      source_board_id: config.sourceBoardId,
      source_board_name: (config.sourceBoardName || 'Tablero').slice(0, 120),
      permission: config.permission,
      allowed_editor_emails: allowedEditorEmails,
      feed_token: config.feedToken,
      active: Boolean(config.active),
      created_at: config.createdAt || new Date().toISOString(),
      updated_at: config.updatedAt || new Date().toISOString(),
    },
    { onConflict: 'share_id' }
  );

  if (error) {
    reportSupabaseError(error);
    throw new Error(error.message);
  }
}

export async function updateSharedBoardMetadataInSupabase(
  config: SharedBoardConfig,
  patch: Partial<
    Pick<
      SharedBoardConfig,
      'permission' | 'allowedEditorEmails' | 'feedToken' | 'active' | 'sourceBoardName'
    >
  >
): Promise<SharedBoardConfig> {
  const next: SharedBoardConfig = {
    ...config,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  await upsertSharedBoardConfigInSupabase(next);
  return next;
}

function toSharedTaskDbRow(shareId: string, taskRec: SharedTaskRecord) {
  const clean = JSON.parse(JSON.stringify(taskRec)) as SharedTaskRecord;
  return {
    share_id: shareId,
    id: clean.id,
    origin_board_id: clean.originBoardId || 'board-work',
    origin_board_name: clean.originBoardName || 'Tablero',
    title: clean.title || 'Tarea',
    status: clean.status || 'todo',
    start_date: clean.startDate || '',
    end_date: clean.endDate || '',
    updated_by: clean.updatedBy || 'owner',
    updated_at: clean.updatedAt || new Date().toISOString(),
    payload: clean,
  };
}

export async function syncSharedBoardActiveTasksDiffInSupabase(
  shareId: string,
  desiredTasks: SharedTaskRecord[],
  ownerKeyOrProfile?: string | { uid?: string; email?: string }
): Promise<void> {
  if (ownerKeyOrProfile) {
    await ensureSupabaseSession(ownerKeyOrProfile).catch(() => {});
  }
  const client = cachedJwt ? getAuthedClient() : getAnonClient();
  const { data: existingRows, error: fetchErr } = await client
    .from('chronotask_shared_tasks')
    .select('id, payload')
    .eq('share_id', shareId);

  if (fetchErr) {
    reportSupabaseError(fetchErr);
    throw new Error(fetchErr.message);
  }

  const existingMap = new Map<string, SharedTaskRecord>();
  (existingRows || []).forEach((r: any) => {
    if (r?.id && r?.payload) {
      existingMap.set(String(r.id), r.payload as SharedTaskRecord);
    }
  });

  const desiredMap = new Map<string, SharedTaskRecord>();
  desiredTasks.forEach((t) => {
    if (t?.id) desiredMap.set(t.id, t);
  });

  const idsToDelete: string[] = [];
  existingMap.forEach((_, taskId) => {
    if (!desiredMap.has(taskId)) idsToDelete.push(taskId);
  });

  const toUpsert: SharedTaskRecord[] = [];
  desiredMap.forEach((taskRec, taskId) => {
    const prev = existingMap.get(taskId);
    const changed =
      !prev ||
      prev.title !== taskRec.title ||
      prev.description !== taskRec.description ||
      prev.status !== taskRec.status ||
      prev.startDate !== taskRec.startDate ||
      prev.endDate !== taskRec.endDate ||
      prev.priority !== taskRec.priority ||
      prev.type !== taskRec.type ||
      prev.originBoardId !== taskRec.originBoardId ||
      prev.originBoardName !== taskRec.originBoardName ||
      (prev.assignee || '') !== (taskRec.assignee || '') ||
      (prev.dependsOnPerson || '') !== (taskRec.dependsOnPerson || '') ||
      (prev.meetingUrl || '') !== (taskRec.meetingUrl || '') ||
      JSON.stringify(prev.tags || []) !== JSON.stringify(taskRec.tags || []) ||
      JSON.stringify(prev.recurrence || null) !== JSON.stringify(taskRec.recurrence || null);
    if (changed) toUpsert.push(taskRec);
  });

  if (idsToDelete.length === 0 && toUpsert.length === 0) {
    return;
  }

  if (idsToDelete.length > 0) {
    const { error: delErr } = await client
      .from('chronotask_shared_tasks')
      .delete()
      .eq('share_id', shareId)
      .in('id', idsToDelete);
    if (delErr) {
      reportSupabaseError(delErr);
      throw new Error(delErr.message);
    }
  }

  for (let i = 0; i < toUpsert.length; i += 200) {
    const chunk = toUpsert.slice(i, i + 200);
    const { error: upErr } = await client
      .from('chronotask_shared_tasks')
      .upsert(
        chunk.map((t) => toSharedTaskDbRow(shareId, t)),
        { onConflict: 'share_id,id' }
      );
    if (upErr) {
      reportSupabaseError(upErr);
      throw new Error(upErr.message);
    }
  }
}

export async function upsertSingleSharedTaskInSupabase(
  shareId: string,
  sharedTask: SharedTaskRecord,
  ownerKeyOrProfile?: string | { uid?: string; email?: string }
): Promise<void> {
  if (ownerKeyOrProfile) {
    await ensureSupabaseSession(ownerKeyOrProfile).catch(() => {});
  }
  const client = cachedJwt ? getAuthedClient() : getAnonClient();
  const { error } = await client
    .from('chronotask_shared_tasks')
    .upsert(toSharedTaskDbRow(shareId, sharedTask), { onConflict: 'share_id,id' });
  if (error) {
    reportSupabaseError(error);
    throw new Error(error.message);
  }
}

export async function deleteSingleSharedTaskInSupabase(
  shareId: string,
  taskId: string
): Promise<void> {
  const client = cachedJwt ? getAuthedClient() : getAnonClient();
  const { error } = await client
    .from('chronotask_shared_tasks')
    .delete()
    .eq('share_id', shareId)
    .eq('id', taskId);
  if (error) {
    reportSupabaseError(error);
    throw new Error(error.message);
  }
}

export async function revokeAndDeleteSharedBoardInSupabase(shareId: string): Promise<void> {
  const client = cachedJwt ? getAuthedClient() : getAnonClient();
  await client.from('chronotask_shared_tasks').delete().eq('share_id', shareId);
  const { error } = await client.from('chronotask_shared_boards').delete().eq('share_id', shareId);
  if (error) {
    reportSupabaseError(error);
    throw new Error(error.message);
  }
}

export async function fetchSharedBoardPreviewFromSupabase(shareId: string): Promise<{
  config: SharedBoardConfig;
  tasks: SharedTaskRecord[];
} | null> {
  const cleanId = shareId.trim();
  if (!cleanId) return null;
  if (!isSupabaseConfigured()) {
    await bootstrapSupabaseConfig();
  }
  if (!isSupabaseConfigured()) return null;

  const client = cachedJwt ? getAuthedClient() : getAnonClient();
  const { data: metaRow, error: metaErr } = await client
    .from('chronotask_shared_boards')
    .select('*')
    .eq('share_id', cleanId)
    .eq('active', true)
    .maybeSingle();

  if (metaErr || !metaRow) return null;
  const config = mapSharedBoardRow(metaRow);

  const { data: taskRows } = await client
    .from('chronotask_shared_tasks')
    .select('payload')
    .eq('share_id', cleanId)
    .limit(500);

  const tasks: SharedTaskRecord[] = (taskRows || [])
    .map((r: any) => r?.payload as SharedTaskRecord)
    .filter((t) => Boolean(t && t.id));

  return { config, tasks };
}

export function subscribeToSharedBoardMetaInSupabase(
  shareId: string,
  onMetaChange: (config: SharedBoardConfig) => void,
  onRevokedOrMissing: () => void,
  onError?: (err: unknown) => void
): () => void {
  let cancelled = false;
  let channel: RealtimeChannel | null = null;
  let activeClient: SupabaseClient | null = null;

  (async () => {
    if (!isSupabaseConfigured()) {
      await bootstrapSupabaseConfig();
    }
    if (cancelled || !isSupabaseConfigured()) return;
    const client = cachedJwt ? getAuthedClient() : getAnonClient();
    activeClient = client;

    const { data, error } = await client
      .from('chronotask_shared_boards')
      .select('*')
      .eq('share_id', shareId)
      .maybeSingle();

    if (cancelled) return;
    if (error) {
      onError?.(error);
      return;
    }
    if (!data || !data.active) {
      onRevokedOrMissing();
      return;
    }
    onMetaChange(mapSharedBoardRow(data));

    channel = client
      .channel(`kronotask-shared-meta-${shareId}-${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chronotask_shared_boards',
          filter: `share_id=eq.${shareId}`,
        },
        (payload: any) => {
          if (cancelled) return;
          if (payload.eventType === 'DELETE' || !payload.new?.active) {
            onRevokedOrMissing();
            return;
          }
          onMetaChange(mapSharedBoardRow(payload.new));
        }
      )
      .subscribe();
  })();

  return () => {
    cancelled = true;
    if (channel && activeClient) {
      try {
        activeClient.removeChannel(channel);
      } catch {
        // ignore unsubscribe error
      }
      channel = null;
    }
  };
}

export function subscribeToSharedBoardTasksInSupabase(
  shareId: string,
  onTasksChange: (tasks: SharedTaskRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  let cancelled = false;
  let channel: RealtimeChannel | null = null;
  let activeClient: SupabaseClient | null = null;
  const taskMap = new Map<string, SharedTaskRecord>();

  (async () => {
    if (!isSupabaseConfigured()) {
      await bootstrapSupabaseConfig();
    }
    if (cancelled || !isSupabaseConfigured()) return;
    const client = cachedJwt ? getAuthedClient() : getAnonClient();
    activeClient = client;

    const { data, error } = await client
      .from('chronotask_shared_tasks')
      .select('id, payload')
      .eq('share_id', shareId)
      .limit(500);

    if (cancelled) return;
    if (error) {
      onError?.(error);
      return;
    }

    (data || []).forEach((r: any) => {
      const rec = r?.payload as SharedTaskRecord | undefined;
      if (rec?.id) taskMap.set(rec.id, rec);
    });
    onTasksChange(Array.from(taskMap.values()));

    channel = client
      .channel(`kronotask-shared-tasks-${shareId}-${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chronotask_shared_tasks',
          filter: `share_id=eq.${shareId}`,
        },
        (payload: any) => {
          if (cancelled) return;
          if (payload.eventType === 'DELETE') {
            const oldId = String(payload.old?.id || '');
            if (oldId) taskMap.delete(oldId);
          } else {
            const rec = payload.new?.payload as SharedTaskRecord | undefined;
            if (rec?.id) taskMap.set(rec.id, rec);
          }
          onTasksChange(Array.from(taskMap.values()));
        }
      )
      .subscribe();
  })();

  return () => {
    cancelled = true;
    if (channel && activeClient) {
      try {
        activeClient.removeChannel(channel);
      } catch {
        // ignore unsubscribe error
      }
      channel = null;
    }
  };
}
