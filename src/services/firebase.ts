import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  signInWithRedirect,
  signInWithCredential,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
  signOut,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  deleteDoc,
  collection,
  onSnapshot,
  query,
  limit,
  orderBy,
  startAfter,
  documentId,
  getDocs,
  writeBatch,
} from 'firebase/firestore';
import { Capacitor } from '@capacitor/core';
import { GoogleAuth } from '@codetrix-studio/capacitor-google-auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  UserProfile,
  Board,
  TaskItem,
  CustomTag,
  CustomTypeDefinition,
  CustomPriorityDefinition,
  QuadrantConfig,
  LightThemeConfig,
  CloudBackupSnapshot,
  BackgroundTone,
  PlanningPeriodConfig,
  NotificationScheduleConfig,
  CalendarSyncSettings,
  NationalHolidaysConfig,
  SharedBoardConfig,
  SharedTaskRecord,
  SharedBoardSubscription,
} from '../types';
import { deduplicateTaskList } from '../utils/taskDeduplication';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
const firestoreDatabaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;

function initFirestoreClient() {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firestoreDatabaseId
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        {
          localCache: persistentLocalCache(),
        },
        firestoreDatabaseId
      );
    } catch {
      return firestoreDatabaseId ? getFirestore(app, firestoreDatabaseId) : getFirestore(app);
    }
  }
}

export const db = initFirestoreClient();

const provider = new GoogleAuthProvider();
provider.setCustomParameters({
  prompt: 'select_account',
});

let cachedAccessToken: string | null = null;
let cachedGoogleIdToken: string | null = null;
const STORAGE_USER_KEY = 'kronotask_user_profile_v5';
const STORAGE_TOKEN_KEY = 'kronotask_user_token_v5';
const STORAGE_ID_TOKEN_KEY = 'kronotask_google_id_token_v5';

export function getStoredUserProfile(): UserProfile | null {
  try {
    const raw = localStorage.getItem(STORAGE_USER_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.email) return parsed;
    }
  } catch (e) {
    console.warn('Error loading stored user profile:', e);
  }
  return null;
}

export function saveStoredUserProfile(profile: UserProfile | null) {
  try {
    if (profile) {
      localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(profile));
      if (profile.email) {
        localStorage.setItem('kronotask_last_known_email', profile.email);
      }
    } else {
      localStorage.removeItem(STORAGE_USER_KEY);
    }
  } catch (e) {
    console.warn('Error saving user profile:', e);
  }
}

export function getLastKnownEmail(): string {
  try {
    return localStorage.getItem('kronotask_last_known_email') || '';
  } catch {
    return '';
  }
}

export const initAuth = (
  onAuthSuccess?: (user: User | any, token: string, profile?: UserProfile) => void,
  onAuthFailure?: () => void
) => {
  const storedProfile = getStoredUserProfile();
  const storedToken = localStorage.getItem(STORAGE_TOKEN_KEY) || '';

  if (storedProfile && storedProfile.authProvider !== 'kings' && onAuthSuccess) {
    onAuthSuccess(
      auth.currentUser || { uid: storedProfile.uid, email: storedProfile.email, displayName: storedProfile.displayName },
      storedToken,
      storedProfile
    );
  }

  // Standard Firebase Redirect Result Handler
  getRedirectResult(auth)
    .then((result) => {
      if (result && result.user) {
        const credential = GoogleAuthProvider.credentialFromResult(result);
        const accessToken = credential?.accessToken || storedToken || '';
        const idToken = credential?.idToken || '';
        cachedAccessToken = accessToken;
        if (accessToken) localStorage.setItem(STORAGE_TOKEN_KEY, accessToken);
        if (idToken) {
          cachedGoogleIdToken = idToken;
          localStorage.setItem(STORAGE_ID_TOKEN_KEY, idToken);
        }

        const profile: UserProfile = {
          uid: result.user.uid,
          displayName: result.user.displayName || result.user.email?.split('@')[0] || 'Usuario',
          email: result.user.email || '',
          photoURL: result.user.photoURL || undefined,
          authProvider: 'google',
        };
        saveStoredUserProfile(profile);

        if (onAuthSuccess) {
          onAuthSuccess(result.user, accessToken, profile);
        }
      }
    })
    .catch((err) => {
      console.warn('Redirect sign-in check notification:', err);
    });

  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      const profile: UserProfile = {
        uid: user.uid,
        displayName: user.displayName || user.email?.split('@')[0] || 'Usuario',
        email: user.email || '',
        photoURL: user.photoURL || undefined,
        authProvider: 'google',
      };
      saveStoredUserProfile(profile);
      if (onAuthSuccess) {
        onAuthSuccess(user, cachedAccessToken || storedToken || '', profile);
      }
    } else if (Capacitor.isNativePlatform()) {
      const profile = getStoredUserProfile();
      if (profile && profile.authProvider !== 'kings') {
        if (onAuthSuccess) {
          onAuthSuccess(
            { uid: profile.uid, email: profile.email, displayName: profile.displayName },
            cachedAccessToken || storedToken || '',
            profile
          );
        }
      } else {
        cachedAccessToken = null;
        if (onAuthFailure) onAuthFailure();
      }
    } else {
      cachedAccessToken = null;
      const stored = getStoredUserProfile();
      if (stored && stored.authProvider !== 'kings') {
        saveStoredUserProfile(null);
      }
      if (onAuthFailure) onAuthFailure();
    }
  });
};

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string;
    email?: string | null;
    emailVerified?: boolean;
    isAnonymous?: boolean;
    tenantId?: string | null;
  };
}

export function isFirestoreQuotaError(error: unknown): boolean {
  const code = String((error as any)?.code || '').toLowerCase();
  const msg = String(error instanceof Error ? error.message : error || '').toLowerCase();
  return (
    code.includes('resource-exhausted') ||
    msg.includes('quota exceeded') ||
    msg.includes('resource-exhausted') ||
    msg.includes('free daily')
  );
}

type QuotaErrorListener = (info: { message: string }) => void;
const quotaListeners = new Set<QuotaErrorListener>();
let quotaBackoffUntilMs = 0;

export function isFirestoreQuotaPaused(): boolean {
  return Date.now() < quotaBackoffUntilMs;
}

export function clearFirestoreQuotaPause(): void {
  quotaBackoffUntilMs = 0;
}

export function subscribeToFirestoreQuotaErrors(listener: QuotaErrorListener): () => void {
  quotaListeners.add(listener);
  return () => {
    quotaListeners.delete(listener);
  };
}

export function reportIfFirestoreQuotaError(error: unknown): boolean {
  if (!isFirestoreQuotaError(error)) return false;
  // Backoff background auto-sync writes for 5 minutes to avoid burning retry overhead
  quotaBackoffUntilMs = Date.now() + 5 * 60 * 1000;
  const rawMessage = error instanceof Error ? error.message : String(error);
  quotaListeners.forEach((cb) => {
    try {
      cb({ message: rawMessage });
    } catch {
      // ignore listener errors
    }
  });
  return true;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  reportIfFirestoreQuotaError(error);
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore está sin conexión o pendiente de configuración.');
    }
    return false;
  }
}

export interface CloudUserData {
  uid: string;
  email?: string;
  updatedAt: string;
  backups?: CloudBackupSnapshot[];
  boards?: Board[];
  tasks?: TaskItem[];
  tags?: CustomTag[];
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
}

export function getEmailDocKey(email: string): string {
  return `email_${email.toLowerCase().trim().replace(/[^a-z0-9]/g, '_')}`;
}

const STORAGE_BACKUPS_CACHE_KEY = 'kronotask_cloud_backups_cache_v5';
const STORAGE_BACKUPS_CACHE_TS_KEY = 'kronotask_cloud_backups_cache_ts_v5';
const BACKUPS_CACHE_TTL_MS = 10 * 60 * 1000;
const backupsFetchInFlight = new Map<string, Promise<CloudBackupSnapshot[]>>();
const lastBackupsFetchAtByKey = new Map<string, number>();

export function getCachedCloudBackups(): CloudBackupSnapshot[] {
  try {
    const raw = localStorage.getItem(STORAGE_BACKUPS_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Error leyendo caché local de respaldos:', e);
  }
  return [];
}

export function saveCachedCloudBackups(backups: CloudBackupSnapshot[], markFetchedKey?: string) {
  try {
    if (Array.isArray(backups)) {
      if (backups.length > 0) {
        localStorage.setItem(STORAGE_BACKUPS_CACHE_KEY, JSON.stringify(backups));
      } else {
        localStorage.removeItem(STORAGE_BACKUPS_CACHE_KEY);
      }
      localStorage.setItem(STORAGE_BACKUPS_CACHE_TS_KEY, String(Date.now()));
    }
    if (markFetchedKey) {
      lastBackupsFetchAtByKey.set(markFetchedKey, Date.now());
    }
  } catch (e) {
    console.warn('Error guardando caché local de respaldos:', e);
  }
}

function extractBackupsOrLegacyFromDoc(
  data: Partial<CloudUserData>
): { backups: CloudBackupSnapshot[]; legacyCandidate: CloudBackupSnapshot | null } {
  if (data.backups && Array.isArray(data.backups) && data.backups.length > 0) {
    return { backups: [...data.backups], legacyCandidate: null };
  }
  if (data.tasks || data.boards) {
    const legacyTasks = Array.isArray(data.tasks) ? data.tasks : [];
    const legacyBoards = Array.isArray(data.boards) ? data.boards : [];
    return {
      backups: [],
      legacyCandidate: {
        id: 'backup_initial_cloud',
        createdAt: data.updatedAt || new Date().toISOString(),
        deviceInfo: 'Copia Previa Nube',
        taskCount: legacyTasks.length,
        completedTaskCount: legacyTasks.filter((t) => t.status === 'done').length,
        boardCount: legacyBoards.length,
        data: {
          tasks: legacyTasks,
          boards: legacyBoards,
          tags: Array.isArray(data.tags) ? data.tags : [],
          customTypes: data.customTypes || [],
          customPriorities: data.customPriorities || [],
          quadrantConfig: data.quadrantConfig,
          theme: data.theme,
          acceptedCollisions: data.acceptedCollisions || [],
          bgTone: data.bgTone || 'cream',
          planningPeriod: data.planningPeriod,
          notificationSchedule: data.notificationSchedule,
          calendarSyncSettings: data.calendarSyncSettings,
          nationalHolidays: data.nationalHolidays,
          sharedBoards: data.sharedBoards || [],
          sharedSubscriptions: data.sharedSubscriptions || [],
          currentBoardId: data.currentBoardId,
        },
      },
    };
  }
  return { backups: [], legacyCandidate: null };
}

export async function fetchCloudBackupsList(
  userKeyOrProfile: string | { uid?: string; email?: string },
  options?: { forceRefresh?: boolean }
): Promise<CloudBackupSnapshot[]> {
  let uid = '';
  let email = '';

  if (typeof userKeyOrProfile === 'object' && userKeyOrProfile !== null) {
    uid = userKeyOrProfile.uid || '';
    email = userKeyOrProfile.email || '';
  } else {
    const s = String(userKeyOrProfile || '');
    if (s.includes('@')) {
      email = s;
      uid = s;
    } else {
      uid = s;
    }
  }

  const canonicalKey = getCanonicalUserKey(userKeyOrProfile);
  const forceRefresh = Boolean(options?.forceRefresh);

  // Return cached backups immediately if fresh (saves massive 900 KiB document reads)
  if (!forceRefresh) {
    const memTs = lastBackupsFetchAtByKey.get(canonicalKey) || 0;
    let storedTs = 0;
    try {
      storedTs = Number(localStorage.getItem(STORAGE_BACKUPS_CACHE_TS_KEY) || '0') || 0;
    } catch {
      storedTs = 0;
    }
    const latestTs = Math.max(memTs, storedTs);
    const cached = getCachedCloudBackups();
    if (cached.length > 0 && latestTs > 0 && Date.now() - latestTs < BACKUPS_CACHE_TTL_MS) {
      return cached;
    }
  }

  const existingInFlight = backupsFetchInFlight.get(canonicalKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const runFetch = async (): Promise<CloudBackupSnapshot[]> => {
    const candidateKeys: string[] = [canonicalKey];
    if (email) {
      candidateKeys.push(getEmailDocKey(email));
      candidateKeys.push(email.toLowerCase().trim());
    }
    if (uid && uid !== email) {
      candidateKeys.push(uid);
    }

    const uniqueKeys = Array.from(new Set(candidateKeys.filter(Boolean)));
    let allFoundBackups: CloudBackupSnapshot[] = [];
    let legacyCandidate: CloudBackupSnapshot | null = null;

    // Read canonical doc FIRST; only scan legacy alias docs if canonical has nothing
    for (const key of uniqueKeys) {
      try {
        const snap = await getDoc(doc(db, 'user_data', key));
        if (snap.exists()) {
          const parsed = extractBackupsOrLegacyFromDoc(snap.data() as Partial<CloudUserData>);
          if (parsed.backups.length > 0) {
            allFoundBackups = parsed.backups;
            break;
          }
          if (
            parsed.legacyCandidate &&
            (!legacyCandidate || parsed.legacyCandidate.taskCount > legacyCandidate.taskCount)
          ) {
            legacyCandidate = parsed.legacyCandidate;
          }
        }
      } catch (e) {
        reportIfFirestoreQuotaError(e);
        console.warn(`Error leyendo respaldos en doc ${key}:`, e);
        break;
      }
    }

    if (allFoundBackups.length > 0) {
      const sorted = allFoundBackups
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 4);
      saveCachedCloudBackups(sorted, canonicalKey);
      return sorted;
    }

    if (legacyCandidate) {
      const list = [legacyCandidate];
      saveCachedCloudBackups(list, canonicalKey);
      return list;
    }

    lastBackupsFetchAtByKey.set(canonicalKey, Date.now());
    const cached = getCachedCloudBackups();
    if (cached.length > 0) {
      return cached;
    }

    return [];
  };

  const promise = runFetch().finally(() => {
    backupsFetchInFlight.delete(canonicalKey);
  });
  backupsFetchInFlight.set(canonicalKey, promise);
  return promise;
}

export async function saveUserDataToCloud(
  userKeyOrProfile: string | { uid?: string; email?: string },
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
  }
): Promise<CloudBackupSnapshot[]> {
  let uid = '';
  let email = '';

  if (typeof userKeyOrProfile === 'object' && userKeyOrProfile !== null) {
    uid = userKeyOrProfile.uid || '';
    email = userKeyOrProfile.email || '';
  } else {
    const s = String(userKeyOrProfile || '');
    if (s.includes('@')) {
      email = s;
      uid = s;
    } else {
      uid = s;
    }
  }

  if (!uid && !email) {
    throw new Error('No hay perfil de usuario activo para sincronizar.');
  }

  const canonicalKey = getCanonicalUserKey(userKeyOrProfile);

  // 1. Reuse existing backups list (uses cache if fresh to save ~900 KiB read)
  const existingBackups = await fetchCloudBackupsList(userKeyOrProfile);

  const completedCount = (data.tasks || []).filter((t) => t.status === 'done').length;
  const isAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  const newSnapshot: CloudBackupSnapshot = {
    id: `backup_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    createdAt: new Date().toISOString(),
    deviceInfo: isAndroid ? 'Android' : 'Web',
    taskCount: (data.tasks || []).length,
    completedTaskCount: completedCount,
    boardCount: (data.boards || []).length,
    data: {
      tasks: data.tasks || [],
      boards: data.boards || [],
      tags: data.tags || [],
      customTypes: data.customTypes || [],
      customPriorities: data.customPriorities || [],
      quadrantConfig: data.quadrantConfig,
      theme: data.theme,
      acceptedCollisions: data.acceptedCollisions || [],
      bgTone: data.bgTone || 'cream',
      planningPeriod: data.planningPeriod,
      notificationSchedule: data.notificationSchedule,
      calendarSyncSettings: data.calendarSyncSettings,
      nationalHolidays: data.nationalHolidays,
      sharedBoards: data.sharedBoards || [],
      sharedSubscriptions: data.sharedSubscriptions || [],
      currentBoardId: data.currentBoardId,
    },
  };

  // FIFO rotation: Newest first, max 4 backups; trim if approaching Firestore 1 MiB doc limit.
  let updatedBackups = [
    newSnapshot,
    ...existingBackups.filter((b) => b.id !== newSnapshot.id),
  ].slice(0, 4);

  const buildCleanPayload = (backupsSlice: CloudBackupSnapshot[]) =>
    JSON.parse(
      JSON.stringify({
        uid: auth.currentUser?.uid || uid || email,
        ownerUid: auth.currentUser?.uid || undefined,
        email: email || auth.currentUser?.email || '',
        updatedAt: new Date().toISOString(),
        backups: backupsSlice,
      })
    );

  let payload = buildCleanPayload(updatedBackups);
  while (updatedBackups.length > 1 && JSON.stringify(payload).length > 880_000) {
    updatedBackups = updatedBackups.slice(0, updatedBackups.length - 1);
    payload = buildCleanPayload(updatedBackups);
  }

  // Immediately mirror to local cache so user never loses their snapshot
  saveCachedCloudBackups(updatedBackups, canonicalKey);

  try {
    // Write ONLY to canonical document (without duplicating top-level task/board arrays!)
    await setDoc(doc(db, 'user_data', canonicalKey), payload, { merge: false });
    clearFirestoreQuotaPause();
    return updatedBackups;
  } catch (e: any) {
    reportIfFirestoreQuotaError(e);
    console.error('Error guardando copia de respaldo en la nube:', e);
    if (isFirestoreQuotaError(e)) {
      throw new Error(
        'Cuota diaria de Firebase excedida. La copia quedó en caché local y se podrá subir al restablecerse la cuota.'
      );
    }
    return updatedBackups;
  }
}

export async function deleteCloudBackupSnapshot(
  userKeyOrProfile: string | { uid?: string; email?: string },
  backupId: string
): Promise<CloudBackupSnapshot[]> {
  let uid = '';
  let email = '';

  if (typeof userKeyOrProfile === 'object' && userKeyOrProfile !== null) {
    uid = userKeyOrProfile.uid || '';
    email = userKeyOrProfile.email || '';
  } else {
    const s = String(userKeyOrProfile || '');
    if (s.includes('@')) {
      email = s;
      uid = s;
    } else {
      uid = s;
    }
  }

  const canonicalKey = getCanonicalUserKey(userKeyOrProfile);
  const currentBackups = await fetchCloudBackupsList(userKeyOrProfile);
  const updatedBackups = currentBackups.filter((b) => b.id !== backupId);
  saveCachedCloudBackups(updatedBackups, canonicalKey);

  const payload = JSON.parse(
    JSON.stringify({
      uid: auth.currentUser?.uid || uid || email,
      ownerUid: auth.currentUser?.uid || undefined,
      email: email || auth.currentUser?.email || '',
      updatedAt: new Date().toISOString(),
      backups: updatedBackups,
    })
  );

  try {
    await setDoc(doc(db, 'user_data', canonicalKey), payload, { merge: false });
    clearFirestoreQuotaPause();
  } catch (e) {
    reportIfFirestoreQuotaError(e);
    throw e;
  }
  return updatedBackups;
}

export async function fetchUserDataFromCloud(
  userKeyOrProfile: string | { uid?: string; email?: string }
): Promise<Partial<CloudUserData> | null> {
  const backups = await fetchCloudBackupsList(userKeyOrProfile);
  if (backups.length > 0) {
    // Return the latest backup snapshot data cleanly without any merging!
    const latest = backups[0];
    return {
      uid: typeof userKeyOrProfile === 'object' && userKeyOrProfile ? userKeyOrProfile.uid || '' : String(userKeyOrProfile),
      updatedAt: latest.createdAt,
      backups,
      tasks: latest.data.tasks,
      boards: latest.data.boards,
      tags: latest.data.tags,
      customTypes: latest.data.customTypes,
      customPriorities: latest.data.customPriorities,
      quadrantConfig: latest.data.quadrantConfig,
      theme: latest.data.theme,
      acceptedCollisions: latest.data.acceptedCollisions,
      bgTone: latest.data.bgTone,
      planningPeriod: latest.data.planningPeriod,
      notificationSchedule: latest.data.notificationSchedule,
      calendarSyncSettings: latest.data.calendarSyncSettings,
      nationalHolidays: latest.data.nationalHolidays,
      sharedBoards: latest.data.sharedBoards,
      sharedSubscriptions: latest.data.sharedSubscriptions,
      currentBoardId: latest.data.currentBoardId,
    };
  }

  return null;
}

// ============================================================================
// GRANULAR REAL-TIME CLOUD SYNC (Low Quota Consumption & Battery Saver)
// ============================================================================

export function getCanonicalUserKey(userKeyOrProfile: string | { uid?: string; email?: string }): string {
  if (typeof userKeyOrProfile === 'object' && userKeyOrProfile !== null) {
    if (userKeyOrProfile.email) {
      return getEmailDocKey(userKeyOrProfile.email);
    }
    return userKeyOrProfile.uid || '';
  }
  const s = String(userKeyOrProfile || '').trim();
  if (s.includes('@')) {
    return getEmailDocKey(s);
  }
  return s;
}

const syncedTaskHashByKey = new Map<string, string>();

function recordSyncedTaskHash(userDocKey: string, task: TaskItem): string {
  const cleanPayload = JSON.parse(JSON.stringify(task));
  const serialized = JSON.stringify(cleanPayload);
  syncedTaskHashByKey.set(`${userDocKey}::${task.id}`, serialized);
  return serialized;
}

/**
 * Syncs ONLY the single modified task to Firestore subcollection.
 * Skips no-op writes if the serialized task already matches the last synced/received state.
 */
export async function syncSingleTaskToCloud(
  userKeyOrProfile: string | { uid?: string; email?: string },
  task: TaskItem
): Promise<void> {
  try {
    if (isFirestoreQuotaPaused()) return;
    const userDocKey = getCanonicalUserKey(userKeyOrProfile);
    if (!userDocKey || !task?.id) return;
    const cacheKey = `${userDocKey}::${task.id}`;
    const cleanPayload = JSON.parse(JSON.stringify(task));
    const serialized = JSON.stringify(cleanPayload);
    if (syncedTaskHashByKey.get(cacheKey) === serialized) {
      return;
    }
    const taskRef = doc(db, 'user_data', userDocKey, 'tasks', task.id);
    await setDoc(taskRef, cleanPayload);
    syncedTaskHashByKey.set(cacheKey, serialized);
  } catch (e) {
    reportIfFirestoreQuotaError(e);
    console.warn(`[Realtime Sync] Error syncing single task ${task?.id}:`, e);
  }
}

/**
 * Deletes ONLY the single removed task from Firestore subcollection.
 */
export async function deleteSingleTaskFromCloud(
  userKeyOrProfile: string | { uid?: string; email?: string },
  taskId: string
): Promise<void> {
  try {
    if (isFirestoreQuotaPaused()) return;
    const userDocKey = getCanonicalUserKey(userKeyOrProfile);
    if (!userDocKey || !taskId) return;
    syncedTaskHashByKey.delete(`${userDocKey}::${taskId}`);
    const taskRef = doc(db, 'user_data', userDocKey, 'tasks', taskId);
    await deleteDoc(taskRef);
  } catch (e) {
    reportIfFirestoreQuotaError(e);
    console.warn(`[Realtime Sync] Error deleting single task ${taskId}:`, e);
  }
}

/**
 * Syncs multiple task upserts & deletions in chunked Firestore writeBatch commits (<= 400 ops/batch),
 * skipping unchanged tasks via hash comparison.
 */
export async function syncTaskMutationsBatch(
  userKeyOrProfile: string | { uid?: string; email?: string },
  upsertTasks: TaskItem[] = [],
  deleteTaskIds: string[] = []
): Promise<void> {
  try {
    if (isFirestoreQuotaPaused()) return;
    const userDocKey = getCanonicalUserKey(userKeyOrProfile);
    if (!userDocKey) return;

    type BatchOp =
      | { kind: 'delete'; id: string }
      | { kind: 'set'; id: string; payload: Record<string, any>; serialized: string };

    const ops: BatchOp[] = [];
    const seenDelete = new Set<string>();
    deleteTaskIds.forEach((id) => {
      if (id && !seenDelete.has(id)) {
        seenDelete.add(id);
        syncedTaskHashByKey.delete(`${userDocKey}::${id}`);
        ops.push({ kind: 'delete', id });
      }
    });

    const seenUpsert = new Map<string, TaskItem>();
    upsertTasks.forEach((t) => {
      if (t?.id && !seenDelete.has(t.id)) {
        seenUpsert.set(t.id, t);
      }
    });

    seenUpsert.forEach((task) => {
      const cacheKey = `${userDocKey}::${task.id}`;
      const payload = JSON.parse(JSON.stringify(task));
      const serialized = JSON.stringify(payload);
      if (syncedTaskHashByKey.get(cacheKey) !== serialized) {
        ops.push({ kind: 'set', id: task.id, payload, serialized });
      }
    });

    if (ops.length === 0) return;

    const BATCH_LIMIT = 400;
    for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
      const chunk = ops.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      chunk.forEach((op) => {
        const ref = doc(db, 'user_data', userDocKey, 'tasks', op.id);
        if (op.kind === 'delete') {
          batch.delete(ref);
        } else {
          batch.set(ref, op.payload);
        }
      });
      await batch.commit();
      chunk.forEach((op) => {
        if (op.kind === 'set') {
          syncedTaskHashByKey.set(`${userDocKey}::${op.id}`, op.serialized);
        }
      });
    }
  } catch (e) {
    reportIfFirestoreQuotaError(e);
    console.warn('[Realtime Sync] Error syncing batch task mutations:', e);
  }
}

/**
 * Seeds local tasks to the cloud subcollection if the subcollection is completely empty
 * and the account has not yet completed subcollection migration.
 */
export async function seedInitialCloudTasksIfEmpty(
  userKeyOrProfile: string | { uid?: string; email?: string },
  localTasks: TaskItem[]
): Promise<void> {
  try {
    if (!localTasks || localTasks.length === 0) return;
    const userDocKey = getCanonicalUserKey(userKeyOrProfile);
    const metaRef = doc(db, 'user_data', userDocKey, 'meta', 'config');
    const tasksCol = collection(db, 'user_data', userDocKey, 'tasks');
    const [metaSnap, snap] = await Promise.all([
      getDoc(metaRef),
      getDocs(query(tasksCol, limit(1))),
    ]);

    const alreadyMigrated =
      metaSnap.exists() && metaSnap.data()?.tasksMigratedToSubcollection === true;

    // Never re-seed local tasks if this account already completed subcollection migration
    // (an empty tasks collection then means tasks were intentionally deleted elsewhere).
    if (snap.empty && !alreadyMigrated) {
      const BATCH_LIMIT = 400;
      for (let i = 0; i < localTasks.length; i += BATCH_LIMIT) {
        const chunk = localTasks.slice(i, i + BATCH_LIMIT);
        const batch = writeBatch(db);
        chunk.forEach((t) => {
          const ref = doc(db, 'user_data', userDocKey, 'tasks', t.id);
          batch.set(ref, JSON.parse(JSON.stringify(t)));
        });
        await batch.commit();
      }
      await setDoc(
        metaRef,
        {
          tasksMigratedToSubcollection: true,
          tasksMigratedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      console.log(`[Realtime Sync] Seeded ${localTasks.length} initial tasks to cloud.`);
    }
  } catch (e) {
    console.warn('[Realtime Sync] Error seeding initial tasks:', e);
  }
}

/**
 * Fetches legacy top-level user_data tasks/boards and backup snapshots for one-time
 * migration into the granular /tasks subcollection.
 */
async function fetchLegacyCloudRecoveryData(
  userKeyOrProfile: string | { uid?: string; email?: string }
): Promise<{ tasks: TaskItem[]; boards: Board[] }> {
  let uid = '';
  let email = '';

  if (typeof userKeyOrProfile === 'object' && userKeyOrProfile !== null) {
    uid = userKeyOrProfile.uid || '';
    email = userKeyOrProfile.email || '';
  } else {
    const s = String(userKeyOrProfile || '');
    if (s.includes('@')) {
      email = s;
      uid = s;
    } else {
      uid = s;
    }
  }

  const docKeys: string[] = [getCanonicalUserKey(userKeyOrProfile)];
  if (email) {
    docKeys.push(getEmailDocKey(email));
    docKeys.push(email.toLowerCase().trim());
  }
  if (uid && uid !== email) {
    docKeys.push(uid);
  }

  const uniqueKeys = Array.from(new Set(docKeys.filter(Boolean)));
  let bestTopTasks: TaskItem[] = [];
  let bestTopBoards: Board[] = [];
  let bestTopManualCount = -1;
  let bestTopUpdatedMs = 0;

  const docs = await Promise.all(
    uniqueKeys.map(async (key) => {
      try {
        return await getDoc(doc(db, 'user_data', key));
      } catch (e) {
        console.warn(`[Realtime Sync] Legacy read skip for ${key}:`, e);
        return null;
      }
    })
  );

  for (const snap of docs) {
    if (!snap || !snap.exists()) continue;
    const data = snap.data() as Partial<CloudUserData>;
    const topTasks = Array.isArray(data.tasks) ? data.tasks : [];
    const topBoards = Array.isArray(data.boards) ? data.boards : [];
    const manualCount = topTasks.filter((t) => !t?.externalSource).length;
    const updatedMs = data.updatedAt ? new Date(data.updatedAt).getTime() || 0 : 0;

    if (
      topTasks.length > 0 &&
      (manualCount > bestTopManualCount ||
        (manualCount === bestTopManualCount && updatedMs > bestTopUpdatedMs) ||
        (bestTopTasks.length === 0 && topTasks.length > 0))
    ) {
      bestTopTasks = topTasks;
      bestTopBoards = topBoards;
      bestTopManualCount = manualCount;
      bestTopUpdatedMs = updatedMs;
    } else if (bestTopBoards.length === 0 && topBoards.length > 0) {
      bestTopBoards = topBoards;
    }
  }

  const backups = await fetchCloudBackupsList(userKeyOrProfile).catch(() => []);
  const latestBackup = backups[0];
  const backupTasks = Array.isArray(latestBackup?.data?.tasks) ? latestBackup.data.tasks : [];
  const backupBoards = Array.isArray(latestBackup?.data?.boards) ? latestBackup.data.boards : [];
  const backupManualCount = backupTasks.filter((t) => !t?.externalSource).length;
  const backupUpdatedMs = latestBackup?.createdAt ? new Date(latestBackup.createdAt).getTime() || 0 : 0;

  let chosenTasks = bestTopTasks;
  if (
    backupTasks.length > 0 &&
    (bestTopTasks.length === 0 ||
      backupManualCount > bestTopManualCount ||
      (backupManualCount === bestTopManualCount && backupUpdatedMs > bestTopUpdatedMs))
  ) {
    chosenTasks = backupTasks;
  }

  const chosenBoards = bestTopBoards.length >= backupBoards.length ? bestTopBoards : backupBoards;
  return { tasks: chosenTasks, boards: chosenBoards };
}

/**
 * Reconciles initial authoritative subcollection snapshot against legacy top-level cloud docs,
 * backups, and local tasks if this account hasn't yet completed subcollection migration.
 * Ensures existing boards/tasks are never wiped by an empty or ICS-only subcollection.
 */
export async function reconcileAndMigrateCloudTasks(
  userKeyOrProfile: string | { uid?: string; email?: string },
  subcollectionTasks: TaskItem[],
  localTasks: TaskItem[],
  currentBoards: Board[] = []
): Promise<{ tasks: TaskItem[]; recoveredBoards?: Board[]; didMigrate: boolean }> {
  const userDocKey = getCanonicalUserKey(userKeyOrProfile);
  if (!userDocKey) {
    return { tasks: deduplicateTaskList(subcollectionTasks).cleanTasks, didMigrate: false };
  }

  const metaRef = doc(db, 'user_data', userDocKey, 'meta', 'config');
  const metaSnap = await getDoc(metaRef);
  const metaData = metaSnap.exists() ? (metaSnap.data() as Record<string, any>) : {};
  const alreadyMigrated = metaData?.tasksMigratedToSubcollection === true;

  if (alreadyMigrated) {
    return {
      tasks: deduplicateTaskList(subcollectionTasks).cleanTasks,
      didMigrate: false,
    };
  }

  // Account has NOT been migrated to /tasks subcollection yet:
  // Merge subcollection tasks (e.g. recent ICS) + local tasks + legacy top-level/backup cloud tasks.
  const legacy = await fetchLegacyCloudRecoveryData(userKeyOrProfile);
  const combined = [...subcollectionTasks, ...localTasks, ...legacy.tasks];
  const { cleanTasks, removedTaskIds } = deduplicateTaskList(combined);

  const subById = new Map<string, TaskItem>();
  subcollectionTasks.forEach((t) => {
    if (t?.id) subById.set(t.id, t);
  });

  const cleanIds = new Set(cleanTasks.map((t) => t.id));
  const idsToDelete = Array.from(
    new Set(removedTaskIds.filter((id) => id && !cleanIds.has(id) && subById.has(id)))
  );

  const tasksToWrite = cleanTasks.filter((t) => {
    const existing = subById.get(t.id);
    if (!existing) return true;
    return JSON.stringify(existing) !== JSON.stringify(t);
  });

  type BatchOp =
    | { kind: 'set'; id: string; payload: Record<string, any> }
    | { kind: 'delete'; id: string };
  const ops: BatchOp[] = [
    ...idsToDelete.map((id) => ({ kind: 'delete' as const, id })),
    ...tasksToWrite.map((t) => ({
      kind: 'set' as const,
      id: t.id,
      payload: JSON.parse(JSON.stringify(t)),
    })),
  ];

  const BATCH_LIMIT = 400;
  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const chunk = ops.slice(i, i + BATCH_LIMIT);
    const batch = writeBatch(db);
    chunk.forEach((op) => {
      const ref = doc(db, 'user_data', userDocKey, 'tasks', op.id);
      if (op.kind === 'delete') {
        batch.delete(ref);
      } else {
        batch.set(ref, op.payload);
      }
    });
    await batch.commit();
  }

  const existingMetaBoards: Board[] = Array.isArray(metaData?.boards)
    ? metaData.boards
    : currentBoards;
  const boardMap = new Map<string, Board>();
  existingMetaBoards.forEach((b) => {
    if (b?.id) boardMap.set(b.id, b);
  });
  let boardsChanged = false;
  legacy.boards.forEach((b) => {
    if (b?.id && !boardMap.has(b.id)) {
      boardMap.set(b.id, b);
      boardsChanged = true;
    }
  });
  const mergedBoards = Array.from(boardMap.values());

  if (metaSnap.exists() || cleanTasks.length > 0 || boardsChanged) {
    const metaPatch: Record<string, any> = {
      tasksMigratedToSubcollection: true,
      tasksMigratedAt: new Date().toISOString(),
    };
    if (boardsChanged && mergedBoards.length > 0) {
      metaPatch.boards = mergedBoards;
    }
    await setDoc(metaRef, JSON.parse(JSON.stringify(metaPatch)), { merge: true });
  }

  console.log(
    `[Realtime Sync] Migrated/reconciled ${cleanTasks.length} tasks (${tasksToWrite.length} written) to subcollection.`
  );

  return {
    tasks: cleanTasks,
    recoveredBoards: boardsChanged ? mergedBoards : undefined,
    didMigrate: tasksToWrite.length > 0 || legacy.tasks.length > 0,
  };
}

/**
 * Subscribes to real-time changes of the user's tasks.
 * On the initial snapshot of each subscription (e.g. startup or returning from background),
 * emits the authoritative cloud task list so deletions made on other devices/tabs while
 * detached are reconciled immediately. Subsequent updates emit incremental deltas.
 */
export function subscribeToCloudTasks(
  userKeyOrProfile: string | { uid?: string; email?: string },
  onTasksChange: (
    changedTasks: TaskItem[],
    removedTaskIds: string[],
    isAuthoritativeSnapshot?: boolean
  ) => void,
  onError?: (error: any) => void
): () => void {
  const userDocKey = getCanonicalUserKey(userKeyOrProfile);
  const tasksCol = collection(db, 'user_data', userDocKey, 'tasks');
  const q = query(tasksCol);
  let isFirstSnapshot = true;

  const unsubscribe = onSnapshot(
    q,
    (snapshot) => {
      // Ignore local optimistic writes to prevent re-render echo
      if (snapshot.metadata.hasPendingWrites) {
        return;
      }

      if (isFirstSnapshot) {
        isFirstSnapshot = false;
        const authoritativeTasks: TaskItem[] = [];
        snapshot.docs.forEach((d) => {
          const data = d.data() as TaskItem;
          if (data && data.id) {
            recordSyncedTaskHash(userDocKey, data);
            authoritativeTasks.push(data);
          }
        });
        onTasksChange(authoritativeTasks, [], true);
        return;
      }

      const updatedOrAddedTasks: TaskItem[] = [];
      const removedTaskIds: string[] = [];

      snapshot.docChanges().forEach((change) => {
        const data = change.doc.data() as TaskItem;
        if (change.type === 'removed') {
          syncedTaskHashByKey.delete(`${userDocKey}::${change.doc.id}`);
          removedTaskIds.push(change.doc.id);
        } else {
          if (data && data.id) {
            recordSyncedTaskHash(userDocKey, data);
            updatedOrAddedTasks.push(data);
          }
        }
      });

      if (updatedOrAddedTasks.length > 0 || removedTaskIds.length > 0) {
        onTasksChange(updatedOrAddedTasks, removedTaskIds, false);
      }
    },
    (err) => {
      reportIfFirestoreQuotaError(err);
      console.warn('[Realtime Sync] onSnapshot error:', err);
      onError?.(err);
    }
  );

  return unsubscribe;
}

type SyncableSettings = {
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
};

const lastSyncedSettingsFieldHashes = new Map<string, Map<string, string>>();
const pendingSettingsPatches = new Map<string, Record<string, any>>();
const settingsSyncTimers = new Map<string, ReturnType<typeof setTimeout>>();
const seededSettingsKeysThisSession = new Set<string>();

function sanitizeCalendarSettingsForCloud(
  cfg: CalendarSyncSettings
): CalendarSyncSettings {
  // Strip volatile local sync telemetry so periodic auto-sync checks don't rewrite meta/config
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

function recordCloudSettingsFieldHashes(userDocKey: string, data: Record<string, any>) {
  if (!data) return;
  let fieldMap = lastSyncedSettingsFieldHashes.get(userDocKey);
  if (!fieldMap) {
    fieldMap = new Map<string, string>();
    lastSyncedSettingsFieldHashes.set(userDocKey, fieldMap);
  }
  Object.keys(data).forEach((key) => {
    if (data[key] === undefined) return;
    const normalized =
      key === 'calendarSyncSettings' && data[key]
        ? sanitizeCalendarSettingsForCloud(data[key] as CalendarSyncSettings)
        : data[key];
    try {
      fieldMap!.set(key, JSON.stringify(normalized));
    } catch {
      // ignore circular
    }
  });
}

/**
 * Syncs general board and user settings ONLY to the compact meta/config document (~2 KiB).
 * Debounces & merges queued updates (800ms) and skips no-op writes via per-field hashing.
 */
export async function syncSettingsToCloud(
  userKeyOrProfile: string | { uid?: string; email?: string },
  settings: SyncableSettings
): Promise<void> {
  try {
    if (isFirestoreQuotaPaused()) return;
    const userDocKey = getCanonicalUserKey(userKeyOrProfile);
    if (!userDocKey) return;

    const cleanInput = JSON.parse(JSON.stringify(settings)) as Record<string, any>;
    if (cleanInput.calendarSyncSettings) {
      cleanInput.calendarSyncSettings = sanitizeCalendarSettingsForCloud(
        cleanInput.calendarSyncSettings as CalendarSyncSettings
      );
    }

    let fieldMap = lastSyncedSettingsFieldHashes.get(userDocKey);
    if (!fieldMap) {
      fieldMap = new Map<string, string>();
      lastSyncedSettingsFieldHashes.set(userDocKey, fieldMap);
    }

    const queued = pendingSettingsPatches.get(userDocKey) || {};
    let hasQueuedChange = false;

    Object.entries(cleanInput).forEach(([key, val]) => {
      if (val === undefined) return;
      const serialized = JSON.stringify(val);
      if (fieldMap!.get(key) !== serialized) {
        queued[key] = val;
        hasQueuedChange = true;
      }
    });

    if (!hasQueuedChange && Object.keys(queued).length === 0) {
      return;
    }

    pendingSettingsPatches.set(userDocKey, queued);

    const prevTimer = settingsSyncTimers.get(userDocKey);
    if (prevTimer) {
      clearTimeout(prevTimer);
    }

    const timer = setTimeout(async () => {
      settingsSyncTimers.delete(userDocKey);
      const patchToFlush = pendingSettingsPatches.get(userDocKey);
      pendingSettingsPatches.delete(userDocKey);
      if (!patchToFlush || Object.keys(patchToFlush).length === 0) return;
      if (isFirestoreQuotaPaused()) return;

      try {
        const metaRef = doc(db, 'user_data', userDocKey, 'meta', 'config');
        await setDoc(metaRef, patchToFlush, { merge: true });
        recordCloudSettingsFieldHashes(userDocKey, patchToFlush);
      } catch (err) {
        reportIfFirestoreQuotaError(err);
        console.warn('[Realtime Sync] Error syncing settings to cloud:', err);
      }
    }, 800);

    settingsSyncTimers.set(userDocKey, timer);
  } catch (e) {
    reportIfFirestoreQuotaError(e);
    console.warn('[Realtime Sync] Error queuing settings sync:', e);
  }
}

/**
 * Seeds missing meta/config fields (e.g. calendarSyncSettings or boards) once per session on login
 * without overwriting fields that already exist in Firestore from another device.
 */
export async function seedInitialCloudSettingsIfMissing(
  userKeyOrProfile: string | { uid?: string; email?: string },
  localSettings: SyncableSettings
): Promise<void> {
  try {
    if (isFirestoreQuotaPaused()) return;
    const userDocKey = getCanonicalUserKey(userKeyOrProfile);
    if (!userDocKey || seededSettingsKeysThisSession.has(userDocKey)) return;
    seededSettingsKeysThisSession.add(userDocKey);

    const metaRef = doc(db, 'user_data', userDocKey, 'meta', 'config');
    const snap = await getDoc(metaRef);

    if (!snap.exists()) {
      const cleanPayload = JSON.parse(JSON.stringify(localSettings));
      if (cleanPayload.calendarSyncSettings) {
        cleanPayload.calendarSyncSettings = sanitizeCalendarSettingsForCloud(
          cleanPayload.calendarSyncSettings as CalendarSyncSettings
        );
      }
      await setDoc(metaRef, cleanPayload, { merge: true });
      recordCloudSettingsFieldHashes(userDocKey, cleanPayload);
      return;
    }

    const existing = snap.data() || {};
    recordCloudSettingsFieldHashes(userDocKey, existing);
    const patch: Record<string, any> = {};

    if (
      existing.calendarSyncSettings === undefined &&
      localSettings.calendarSyncSettings &&
      (localSettings.calendarSyncSettings.masterEnabled ||
        localSettings.calendarSyncSettings.ics.feeds.length > 0 ||
        localSettings.calendarSyncSettings.google.enabled)
    ) {
      patch.calendarSyncSettings = sanitizeCalendarSettingsForCloud(
        localSettings.calendarSyncSettings
      );
    }
    if (existing.boards === undefined && localSettings.boards?.length) {
      patch.boards = localSettings.boards;
    }
    if (existing.customTypes === undefined && localSettings.customTypes?.length) {
      patch.customTypes = localSettings.customTypes;
    }
    if (existing.customPriorities === undefined && localSettings.customPriorities?.length) {
      patch.customPriorities = localSettings.customPriorities;
    }
    if (existing.tags === undefined && localSettings.tags) {
      patch.tags = localSettings.tags;
    }
    if (existing.planningPeriod === undefined && localSettings.planningPeriod) {
      patch.planningPeriod = localSettings.planningPeriod;
    }
    if (existing.notificationSchedule === undefined && localSettings.notificationSchedule) {
      patch.notificationSchedule = localSettings.notificationSchedule;
    }
    if (existing.nationalHolidays === undefined && localSettings.nationalHolidays) {
      patch.nationalHolidays = localSettings.nationalHolidays;
    }
    if (existing.sharedBoards === undefined && localSettings.sharedBoards?.length) {
      patch.sharedBoards = localSettings.sharedBoards;
    }
    if (existing.sharedSubscriptions === undefined && localSettings.sharedSubscriptions?.length) {
      patch.sharedSubscriptions = localSettings.sharedSubscriptions;
    }

    if (Object.keys(patch).length > 0) {
      const cleanPatch = JSON.parse(JSON.stringify(patch));
      await setDoc(metaRef, cleanPatch, { merge: true });
      recordCloudSettingsFieldHashes(userDocKey, cleanPatch);
    }
  } catch (e) {
    reportIfFirestoreQuotaError(e);
    console.warn('[Realtime Sync] Error seeding initial settings:', e);
  }
}

/**
 * Replaces the live Firestore realtime subcollections (tasks and meta/config)
 * so they match a restored backup snapshot 1:1 (deletes obsolete tasks,
 * writes restored tasks in chunked batches <= 400, and replaces meta/config).
 */
export async function replaceCloudRealtimeStateWithSnapshot(
  userKeyOrProfile: string | { uid?: string; email?: string },
  snapshotData: CloudBackupSnapshot['data']
): Promise<void> {
  try {
    const userDocKey = getCanonicalUserKey(userKeyOrProfile);
    if (!userDocKey) return;

    const restoredTasks = Array.isArray(snapshotData.tasks) ? snapshotData.tasks : [];
    const restoredTaskIds = new Set(restoredTasks.map((t) => t.id));

    const tasksCol = collection(db, 'user_data', userDocKey, 'tasks');
    const PAGE_SIZE = 500;
    const MAX_PAGES = 20;
    const existingIds: string[] = [];
    let lastDocSnap: any = null;

    for (let page = 0; page < MAX_PAGES; page++) {
      const q = lastDocSnap
        ? query(tasksCol, orderBy(documentId()), startAfter(lastDocSnap), limit(PAGE_SIZE))
        : query(tasksCol, orderBy(documentId()), limit(PAGE_SIZE));
      const pageSnap = await getDocs(q);
      pageSnap.docs.forEach((docSnap) => {
        existingIds.push(docSnap.id);
      });
      if (pageSnap.docs.length < PAGE_SIZE) break;
      lastDocSnap = pageSnap.docs[pageSnap.docs.length - 1];
    }

    type BatchOp =
      | { kind: 'delete'; id: string }
      | { kind: 'set'; id: string; payload: Record<string, any> };

    const ops: BatchOp[] = [];

    existingIds.forEach((existingId) => {
      if (!restoredTaskIds.has(existingId)) {
        ops.push({ kind: 'delete', id: existingId });
      }
    });

    restoredTasks.forEach((task) => {
      if (!task?.id) return;
      ops.push({
        kind: 'set',
        id: task.id,
        payload: JSON.parse(JSON.stringify(task)),
      });
    });

    const BATCH_LIMIT = 400;
    for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
      const chunk = ops.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      chunk.forEach((op) => {
        const ref = doc(db, 'user_data', userDocKey, 'tasks', op.id);
        if (op.kind === 'delete') {
          batch.delete(ref);
        } else {
          batch.set(ref, op.payload);
        }
      });
      await batch.commit();
    }

    const metaRef = doc(db, 'user_data', userDocKey, 'meta', 'config');
    const cleanMetaPayload = JSON.parse(
      JSON.stringify({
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
        tasksMigratedToSubcollection: true,
        tasksMigratedAt: new Date().toISOString(),
      })
    );
    await setDoc(metaRef, cleanMetaPayload);
  } catch (e) {
    console.warn('[Realtime Sync] Error replacing cloud realtime state after restore:', e);
  }
}

// ============================================================================
// LIVE SHARED BOARDS (KronoTask Collaboration & Public .ics Feeds)
// ============================================================================

export async function upsertSharedBoardConfig(config: SharedBoardConfig): Promise<void> {
  const path = `shared_boards/${config.shareId}`;
  try {
    const allowedEditorEmails = Array.from(
      new Set(
        (Array.isArray(config.allowedEditorEmails) ? config.allowedEditorEmails : [])
          .map((email) => String(email || '').trim().toLowerCase())
          .filter((email) => email.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      )
    ).slice(0, 50);
    const clean = JSON.parse(
      JSON.stringify({
        shareId: config.shareId,
        ownerKey: config.ownerKey,
        ownerUid: auth.currentUser?.uid || config.ownerUid || undefined,
        ownerName: (config.ownerName || 'Usuario Taskings').slice(0, 120),
        scope: config.scope,
        sourceBoardId: config.sourceBoardId,
        sourceBoardName: (config.sourceBoardName || 'Tablero').slice(0, 120),
        permission: config.permission,
        allowedEditorEmails,
        feedToken: config.feedToken,
        active: Boolean(config.active),
        createdAt: config.createdAt,
        updatedAt: config.updatedAt || new Date().toISOString(),
      })
    );
    await setDoc(doc(db, 'shared_boards', config.shareId), clean, { merge: false });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateSharedBoardMetadata(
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
  await upsertSharedBoardConfig(next);
  return next;
}

export async function syncSharedBoardActiveTasksDiff(
  shareId: string,
  desiredTasks: SharedTaskRecord[]
): Promise<void> {
  const colPath = `shared_boards/${shareId}/tasks`;
  try {
    const colRef = collection(db, 'shared_boards', shareId, 'tasks');
    const existingSnap = await getDocs(query(colRef, limit(500)));

    const existingMap = new Map<string, SharedTaskRecord>();
    existingSnap.docs.forEach((d) => {
      existingMap.set(d.id, d.data() as SharedTaskRecord);
    });

    const desiredMap = new Map<string, SharedTaskRecord>();
    desiredTasks.forEach((t) => {
      if (t && t.id) desiredMap.set(t.id, t);
    });

    type Op =
      | { kind: 'set'; id: string; payload: Record<string, any> }
      | { kind: 'delete'; id: string };
    const ops: Op[] = [];

    existingMap.forEach((_, taskId) => {
      if (!desiredMap.has(taskId)) {
        ops.push({ kind: 'delete', id: taskId });
      }
    });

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

      if (changed) {
        ops.push({
          kind: 'set',
          id: taskId,
          payload: JSON.parse(JSON.stringify(taskRec)),
        });
      }
    });

    const BATCH_LIMIT = 400;
    for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
      const chunk = ops.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      chunk.forEach((op) => {
        const ref = doc(db, 'shared_boards', shareId, 'tasks', op.id);
        if (op.kind === 'delete') {
          batch.delete(ref);
        } else {
          batch.set(ref, op.payload);
        }
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, colPath);
  }
}

export async function upsertSingleSharedTask(
  shareId: string,
  sharedTask: SharedTaskRecord
): Promise<void> {
  const path = `shared_boards/${shareId}/tasks/${sharedTask.id}`;
  try {
    const clean = JSON.parse(JSON.stringify(sharedTask));
    await setDoc(doc(db, 'shared_boards', shareId, 'tasks', sharedTask.id), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteSingleSharedTask(shareId: string, taskId: string): Promise<void> {
  const path = `shared_boards/${shareId}/tasks/${taskId}`;
  try {
    await deleteDoc(doc(db, 'shared_boards', shareId, 'tasks', taskId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function revokeAndDeleteSharedBoard(shareId: string): Promise<void> {
  const path = `shared_boards/${shareId}`;
  try {
    const colRef = collection(db, 'shared_boards', shareId, 'tasks');
    const snap = await getDocs(query(colRef, limit(500)));
    const BATCH_LIMIT = 400;
    for (let i = 0; i < snap.docs.length; i += BATCH_LIMIT) {
      const chunk = snap.docs.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      chunk.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    await deleteDoc(doc(db, 'shared_boards', shareId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchSharedBoardPreview(shareId: string): Promise<{
  config: SharedBoardConfig;
  tasks: SharedTaskRecord[];
} | null> {
  const cleanId = shareId.trim();
  if (!cleanId) return null;
  const boardPath = `shared_boards/${cleanId}`;
  try {
    const metaSnap = await getDoc(doc(db, 'shared_boards', cleanId));
    if (!metaSnap.exists()) return null;
    const config = metaSnap.data() as SharedBoardConfig;
    if (!config.active) return null;

    const tasksSnap = await getDocs(
      query(collection(db, 'shared_boards', cleanId, 'tasks'), limit(400))
    );
    const tasks: SharedTaskRecord[] = [];
    tasksSnap.docs.forEach((d) => {
      const data = d.data() as SharedTaskRecord;
      if (data && data.id) tasks.push(data);
    });
    return { config, tasks };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, boardPath);
  }
}

export function subscribeToSharedBoardMeta(
  shareId: string,
  onMetaChange: (config: SharedBoardConfig) => void,
  onRevokedOrMissing: () => void,
  onError?: (err: unknown) => void
): () => void {
  const ref = doc(db, 'shared_boards', shareId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onRevokedOrMissing();
        return;
      }
      const data = snap.data() as SharedBoardConfig;
      if (!data.active) {
        onRevokedOrMissing();
        return;
      }
      onMetaChange(data);
    },
    (err) => {
      console.warn(`[SharedBoard] meta listener error (${shareId}):`, err);
      onError?.(err);
    }
  );
}

export function subscribeToSharedBoardTasks(
  shareId: string,
  onTasksChange: (tasks: SharedTaskRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'shared_boards', shareId, 'tasks'), limit(400));
  return onSnapshot(
    q,
    (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      const list: SharedTaskRecord[] = [];
      snap.docs.forEach((d) => {
        const data = d.data() as SharedTaskRecord;
        if (data && data.id) list.push(data);
      });
      onTasksChange(list);
    },
    (err) => {
      console.warn(`[SharedBoard] tasks listener error (${shareId}):`, err);
      onError?.(err);
    }
  );
}

/**
 * Subscribes ONLY to the compact meta/config document (never the giant backups document).
 * Performs at most a single one-time legacy getDoc fallback if meta/config doesn't exist yet.
 */
export function subscribeToCloudSettings(
  userKeyOrProfile: string | { uid?: string; email?: string },
  onSettingsChange: (settings: any) => void
): () => void {
  const userDocKey = getCanonicalUserKey(userKeyOrProfile);
  const metaRef = doc(db, 'user_data', userDocKey, 'meta', 'config');
  let checkedLegacyFallback = false;

  const unsubMeta = onSnapshot(
    metaRef,
    async (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      if (snap.exists()) {
        const data = snap.data();
        if (data) {
          recordCloudSettingsFieldHashes(userDocKey, data);
          onSettingsChange(data);
        }
        return;
      }

      if (!checkedLegacyFallback) {
        checkedLegacyFallback = true;
        try {
          const legacySnap = await getDoc(doc(db, 'user_data', userDocKey));
          if (legacySnap.exists()) {
            const legacyData = legacySnap.data();
            if (legacyData) {
              onSettingsChange(legacyData);
            }
          }
        } catch (err) {
          reportIfFirestoreQuotaError(err);
        }
      }
    },
    (err) => {
      reportIfFirestoreQuotaError(err);
      console.warn('[Realtime Sync] meta settings listener error:', err);
    }
  );

  return () => {
    unsubMeta();
  };
}

let isGoogleAuthInitialized = false;

async function ensureGoogleAuthInit(): Promise<boolean> {
  if (isGoogleAuthInitialized) return true;
  if (!Capacitor.isNativePlatform()) return false;
  
  try {
    const clientId = firebaseConfig.oAuthClientId || '';
    if (clientId && GoogleAuth && typeof GoogleAuth.initialize === 'function') {
      await GoogleAuth.initialize({
        clientId: clientId,
        scopes: ['profile', 'email'],
        grantOfflineAccess: false,
      });
      isGoogleAuthInitialized = true;
      return true;
    }
  } catch (e) {
    console.warn('GoogleAuth initialize note:', e);
  }
  return false;
}

export const googleSignIn = async (): Promise<{ user: User | any; accessToken: string; profile: UserProfile } | null> => {
  try {
    const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

    // 1. Native Android App: Google Play Services Native Sign-In
    if (isNativeAndroid) {
      const canUseNative = await ensureGoogleAuthInit();
      if (!canUseNative) {
        throw new Error('No se pudo inicializar Google Sign-In nativo en Android.');
      }

      try {
        const googleUser = await GoogleAuth.signIn();
        if (!googleUser || !googleUser.email) {
          throw new Error('Google no devolvió una cuenta válida.');
        }

        const idToken = googleUser.authentication?.idToken || (googleUser as any).idToken || '';
        const accessToken =
          googleUser.authentication?.accessToken || (googleUser as any).accessToken || '';

        if (!idToken) {
          throw new Error(
            'Google Sign-In no devolvió idToken (verifica el SHA-1 3E:BD:DF:B6:71:6B:2D:8E:2B:78:42:E8:11:B5:21:E3:C0:59:35:77 para com.chronotask.app en Firebase/Google Cloud Console).'
          );
        }

        cachedGoogleIdToken = idToken;
        try {
          localStorage.setItem(STORAGE_ID_TOKEN_KEY, idToken);
        } catch {
          // ignore storage errors
        }

        const resolvedAccessToken: string = accessToken || idToken;
        cachedAccessToken = resolvedAccessToken;
        localStorage.setItem(STORAGE_TOKEN_KEY, resolvedAccessToken);

        try {
          const credential = GoogleAuthProvider.credential(idToken, accessToken || undefined);
          const userCred = await signInWithCredential(auth, credential);
          const profile: UserProfile = {
            uid: userCred.user.uid,
            displayName:
              userCred.user.displayName || googleUser.name || googleUser.email.split('@')[0],
            email: userCred.user.email || googleUser.email,
            photoURL: userCred.user.photoURL || googleUser.imageUrl,
            authProvider: 'google',
          };
          saveStoredUserProfile(profile);
          return { user: userCred.user, accessToken: resolvedAccessToken, profile };
        } catch (credErr) {
          console.warn('Firebase credential signin note:', credErr);
        }

        const profile: UserProfile = {
          uid: `google-${googleUser.email.replace(/[^a-z0-9]/gi, '_')}`,
          displayName:
            googleUser.name || googleUser.givenName || googleUser.email.split('@')[0],
          email: googleUser.email,
          photoURL: googleUser.imageUrl || undefined,
          authProvider: 'google',
        };
        saveStoredUserProfile(profile);
        return {
          user: { uid: profile.uid, email: profile.email, displayName: profile.displayName },
          accessToken: resolvedAccessToken,
          profile,
        };
      } catch (nativeErr: any) {
        const rawMsg = String(nativeErr?.message || '');
        const rawCode = String(nativeErr?.code || '');
        if (rawMsg.toLowerCase().includes('cancel') || rawCode === '12501') {
          return null; // User explicitly cancelled
        }
        if (
          rawCode === '10' ||
          rawMsg.includes(' 10') ||
          rawMsg.toLowerCase().includes('developer_error')
        ) {
          throw new Error(
            'Error 10 de Google Sign-In en Android: falta registrar la app com.chronotask.app con SHA-1 3E:BD:DF:B6:71:6B:2D:8E:2B:78:42:E8:11:B5:21:E3:C0:59:35:77 en Firebase/Google Cloud Console.'
          );
        }
        throw new Error(
          rawMsg || `Error de Google Sign-In en Android${rawCode ? ` (código ${rawCode})` : ''}.`
        );
      }
    }

    // 2. Standard Web & Standalone Flow: Firebase Google Provider Popup (with redirect fallback)
    try {
      const result = await signInWithPopup(auth, provider);
      if (result && result.user) {
        const credential = GoogleAuthProvider.credentialFromResult(result);
        const accessToken = credential?.accessToken || '';
        const idToken = credential?.idToken || (await result.user.getIdToken().catch(() => ''));
        cachedAccessToken = accessToken;
        if (accessToken) localStorage.setItem(STORAGE_TOKEN_KEY, accessToken);
        if (idToken) {
          cachedGoogleIdToken = idToken;
          localStorage.setItem(STORAGE_ID_TOKEN_KEY, idToken);
        }

        const profile: UserProfile = {
          uid: result.user.uid,
          displayName: result.user.displayName || result.user.email?.split('@')[0] || 'Usuario',
          email: result.user.email || '',
          photoURL: result.user.photoURL || undefined,
          authProvider: 'google',
        };
        saveStoredUserProfile(profile);
        return { user: result.user, accessToken, profile };
      }
    } catch (popupError: any) {
      const code = String(popupError?.code || '');
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return null;
      }
      if (code === 'auth/popup-blocked') {
        await signInWithRedirect(auth, provider);
        return null;
      }
      if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        throw new Error(
          `El dominio "${host}" no está autorizado en Firebase Authentication. Agrégalo en Firebase Console > Authentication > Settings > Authorized domains.`
        );
      }
      throw new Error(popupError?.message || 'No se pudo completar el inicio de sesión con Google.');
    }

    return null;
  } catch (globalErr: any) {
    console.warn('Google Sign In notice:', globalErr);
    throw globalErr;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const setAccessToken = (token: string) => {
  cachedAccessToken = token;
};

// In-memory only Google Workspace Calendar OAuth token (never stored in localStorage)
let inMemoryGoogleCalendarToken: string | null = null;
let inMemoryGoogleCalendarEmail: string | null = null;
let inMemoryGoogleCalendarExpiresAt = 0;
const GOOGLE_CALENDAR_TOKEN_TTL_MS = 55 * 60 * 1000;

export const getGoogleCalendarAccessToken = (): string | null => {
  if (
    inMemoryGoogleCalendarToken &&
    inMemoryGoogleCalendarExpiresAt > 0 &&
    Date.now() >= inMemoryGoogleCalendarExpiresAt
  ) {
    inMemoryGoogleCalendarToken = null;
    inMemoryGoogleCalendarExpiresAt = 0;
    return null;
  }
  return inMemoryGoogleCalendarToken;
};

export const getGoogleCalendarConnectedEmail = (): string | null => {
  return inMemoryGoogleCalendarEmail;
};

export const clearGoogleCalendarAccessToken = (): void => {
  inMemoryGoogleCalendarToken = null;
  inMemoryGoogleCalendarEmail = null;
  inMemoryGoogleCalendarExpiresAt = 0;
};

export const authorizeGoogleCalendarScope = async (): Promise<{
  accessToken: string;
  email: string;
}> => {
  const calProvider = new GoogleAuthProvider();
  calProvider.addScope('https://www.googleapis.com/auth/calendar.readonly');
  calProvider.setCustomParameters({
    prompt: 'consent select_account',
    include_granted_scopes: 'true',
  });

  const result = await signInWithPopup(auth, calProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken || '';
  const email = result.user?.email || '';

  if (!accessToken) {
    throw new Error('Google no devolvió un token de acceso de calendario. Intenta nuevamente.');
  }

  inMemoryGoogleCalendarToken = accessToken;
  inMemoryGoogleCalendarEmail = email;
  inMemoryGoogleCalendarExpiresAt = Date.now() + GOOGLE_CALENDAR_TOKEN_TTL_MS;
  return { accessToken, email };
};

export const getServerAuthToken = async (): Promise<string | null> => {
  try {
    if (auth.currentUser) {
      const firebaseToken = await auth.currentUser.getIdToken();
      if (firebaseToken) return firebaseToken;
    }
  } catch (err) {
    console.warn('Firebase getIdToken note:', err);
  }
  return getGoogleIdToken();
};

export const getGoogleIdToken = async (): Promise<string | null> => {
  const storedIdToken = (() => {
    try {
      return localStorage.getItem(STORAGE_ID_TOKEN_KEY) || '';
    } catch {
      return '';
    }
  })();

  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    const storedProfile = getStoredUserProfile();
    if (storedProfile || auth.currentUser || cachedGoogleIdToken || storedIdToken) {
      try {
        const initialized = await ensureGoogleAuthInit();
        if (initialized && GoogleAuth && typeof GoogleAuth.refresh === 'function') {
          const refreshed = await GoogleAuth.refresh();
          if (refreshed?.accessToken) {
            cachedAccessToken = refreshed.accessToken;
            try {
              localStorage.setItem(STORAGE_TOKEN_KEY, refreshed.accessToken);
            } catch {
              // ignore storage errors
            }
          }
          if (refreshed?.idToken) {
            cachedGoogleIdToken = refreshed.idToken;
            try {
              localStorage.setItem(STORAGE_ID_TOKEN_KEY, refreshed.idToken);
            } catch {
              // ignore storage errors
            }
            return refreshed.idToken;
          }
        }
      } catch (refreshErr) {
        console.warn('GoogleAuth refresh note:', refreshErr);
      }
    }
  }

  if (cachedGoogleIdToken) return cachedGoogleIdToken;
  if (storedIdToken) return storedIdToken;

  try {
    if (auth.currentUser) {
      const firebaseToken = await auth.currentUser.getIdToken();
      if (firebaseToken) return firebaseToken;
    }
  } catch (err) {
    console.warn('Firebase getIdToken note:', err);
  }

  return null;
};

function isGoogleOAuthIdToken(jwtToken?: string | null): boolean {
  if (!jwtToken || typeof jwtToken !== 'string') return false;
  const parts = jwtToken.split('.');
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    const payload = JSON.parse(json) as { iss?: string; exp?: number };
    const iss = String(payload.iss || '').toLowerCase();
    const isGoogleIssuer = iss === 'https://accounts.google.com' || iss === 'accounts.google.com';
    const notExpired = !payload.exp || payload.exp * 1000 > Date.now() + 30_000;
    return isGoogleIssuer && notExpired;
  } catch {
    return false;
  }
}

export const getPureGoogleIdToken = async (): Promise<string | null> => {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    const storedProfile = getStoredUserProfile();
    if (storedProfile || auth.currentUser || cachedGoogleIdToken) {
      try {
        const initialized = await ensureGoogleAuthInit();
        if (initialized && GoogleAuth && typeof GoogleAuth.refresh === 'function') {
          const refreshed = await GoogleAuth.refresh();
          if (refreshed?.idToken && isGoogleOAuthIdToken(refreshed.idToken)) {
            cachedGoogleIdToken = refreshed.idToken;
            try {
              localStorage.setItem(STORAGE_ID_TOKEN_KEY, refreshed.idToken);
            } catch {
              // ignore storage errors
            }
            return refreshed.idToken;
          }
        }
      } catch {
        // ignore refresh errors
      }
    }
  }

  if (isGoogleOAuthIdToken(cachedGoogleIdToken)) {
    return cachedGoogleIdToken;
  }

  try {
    const stored = localStorage.getItem(STORAGE_ID_TOKEN_KEY);
    if (isGoogleOAuthIdToken(stored)) {
      cachedGoogleIdToken = stored;
      return stored;
    }
  } catch {
    // ignore storage errors
  }

  return null;
};

export const logout = async () => {
  // 1. Immediately wipe local storage and cached tokens synchronously
  try {
    saveStoredUserProfile(null);
    localStorage.removeItem(STORAGE_USER_KEY);
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    localStorage.removeItem(STORAGE_ID_TOKEN_KEY);
    localStorage.removeItem('kronotask_user_profile_v5');
    localStorage.removeItem('kronotask_user_token_v5');
  } catch (storageErr) {
    console.warn('Storage cleanup note:', storageErr);
  }
  cachedAccessToken = null;
  cachedGoogleIdToken = null;

  // 2. Native Capacitor GoogleAuth sign out & disconnect
  try {
    if (Capacitor.isNativePlatform()) {
      await ensureGoogleAuthInit().catch(() => false);
      if (GoogleAuth && typeof GoogleAuth.signOut === 'function') {
        await GoogleAuth.signOut().catch((err: any) => console.warn('Native GoogleAuth signOut note:', err));
      }
      if (GoogleAuth && typeof (GoogleAuth as any).disconnect === 'function') {
        await (GoogleAuth as any).disconnect().catch((err: any) => console.warn('Native GoogleAuth disconnect note:', err));
      }
    }
  } catch (checkErr) {
    console.warn('Native platform check note:', checkErr);
  }

  // 3. Firebase Auth sign out
  try {
    if (auth && auth.currentUser) {
      await signOut(auth).catch((err) => console.warn('Firebase signOut note:', err));
    }
  } catch (authErr) {
    console.warn('Firebase signOut safe note:', authErr);
  }
};
