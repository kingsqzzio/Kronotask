import { collection, doc, getDoc, getDocs, limit, query } from 'firebase/firestore';
import {
  Board,
  CloudBackupSnapshot,
  SharedBoardConfig,
  SharedTaskRecord,
  TaskItem,
  UserProfile,
} from '../types';
import { deduplicateTaskList } from '../utils/taskDeduplication';
import { isHolidayTask } from '../utils/holidays';
import {
  db as firestoreDb,
  deleteCloudBackupSnapshot as deleteFirebaseBackupSnapshot,
  deleteSingleSharedTask as deleteFirebaseSingleSharedTask,
  deleteSingleTaskFromCloud as deleteFirebaseSingleTask,
  fetchCloudBackupsList as fetchFirebaseBackupsList,
  fetchSharedBoardPreview as fetchFirebaseSharedBoardPreview,
  getCanonicalUserKey,
  reconcileAndMigrateCloudTasks as reconcileAndMigrateFirebaseTasks,
  replaceCloudRealtimeStateWithSnapshot as replaceFirebaseRealtimeStateWithSnapshot,
  revokeAndDeleteSharedBoard as revokeAndDeleteFirebaseSharedBoard,
  saveUserDataToCloud as saveFirebaseBackupSnapshot,
  seedInitialCloudSettingsIfMissing as seedInitialFirebaseSettingsIfMissing,
  subscribeToCloudSettings as subscribeToFirebaseSettings,
  subscribeToCloudTasks as subscribeToFirebaseTasks,
  subscribeToSharedBoardMeta as subscribeToFirebaseSharedBoardMeta,
  subscribeToSharedBoardTasks as subscribeToFirebaseSharedBoardTasks,
  syncSettingsToCloud as syncFirebaseSettings,
  syncSharedBoardActiveTasksDiff as syncFirebaseSharedBoardActiveTasksDiff,
  syncSingleTaskToCloud as syncFirebaseSingleTask,
  syncTaskMutationsBatch as syncFirebaseTaskMutationsBatch,
  updateSharedBoardMetadata as updateFirebaseSharedBoardMetadata,
  upsertSharedBoardConfig as upsertFirebaseSharedBoardConfig,
  upsertSingleSharedTask as upsertFirebaseSingleSharedTask,
} from './firebase';
import {
  bootstrapSupabaseConfig,
  clearSupabaseSession,
  deleteSingleSharedTaskInSupabase,
  deleteSingleTaskFromSupabase,
  deleteSupabaseBackupSnapshot,
  ensureSupabaseSession,
  fetchAllSupabaseTasks,
  fetchSharedBoardPreviewFromSupabase,
  fetchSupabaseBackupsList,
  fetchSupabaseSettingsRow,
  getCachedSupabaseBackups,
  getSupabaseStatusInfo,
  importBackupSnapshotsToSupabase,
  isSupabaseConfigured,
  replaceSupabaseRealtimeStateWithSnapshot,
  revokeAndDeleteSharedBoardInSupabase,
  saveUserDataToSupabase,
  seedInitialSupabaseSettingsIfMissing,
  subscribeToSharedBoardMetaInSupabase,
  subscribeToSharedBoardTasksInSupabase,
  subscribeToSupabaseConfig,
  subscribeToSupabaseErrors,
  subscribeToSupabaseSettings,
  subscribeToSupabaseTasks,
  SyncableSettingsPayload,
  syncSettingsToSupabase,
  syncSharedBoardActiveTasksDiffInSupabase,
  syncSingleTaskToSupabase,
  syncTaskMutationsBatchToSupabase,
  updateSharedBoardMetadataInSupabase,
  upsertSharedBoardConfigInSupabase,
  upsertSingleSharedTaskInSupabase,
  upsertSupabaseSettingsImmediate,
} from './supabase';

export type CloudProviderMode = 'supabase' | 'firebase_drp' | 'local';

const STORAGE_CLOUD_MODE_KEY = 'kronotask_cloud_provider_mode_v1';
const STORAGE_MIGRATION_DONE_PREFIX = 'kronotask_supa_migrated_v1_';

function getConfiguredOwnerEmails(): string[] {
  const raw = String((import.meta as any).env?.VITE_OWNER_EMAIL || '').trim();
  const base = ['lissandro545@gmail.com'];
  if (raw) {
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
      .forEach((em) => base.push(em));
  }
  return Array.from(new Set(base));
}

export function isDrpOwnerAccount(
  user?: UserProfile | { uid?: string; email?: string; role?: string } | null
): boolean {
  if (!user) return false;
  const email = String(user.email || '').trim().toLowerCase();
  if (email && getConfiguredOwnerEmails().includes(email)) {
    return true;
  }
  if ((user as UserProfile).role?.toLowerCase() === 'admin') {
    return true;
  }
  return false;
}

export function getSavedCloudProviderPreference(): CloudProviderMode {
  try {
    const raw = localStorage.getItem(STORAGE_CLOUD_MODE_KEY);
    if (raw === 'supabase' || raw === 'firebase_drp' || raw === 'local') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'supabase';
}

export function setSavedCloudProviderPreference(
  mode: CloudProviderMode,
  user?: UserProfile | { uid?: string; email?: string; role?: string } | null
): CloudProviderMode {
  const safeMode: CloudProviderMode =
    mode === 'firebase_drp' && !isDrpOwnerAccount(user) ? 'supabase' : mode;
  try {
    localStorage.setItem(STORAGE_CLOUD_MODE_KEY, safeMode);
  } catch {
    // ignore storage errors
  }
  return safeMode;
}

/**
 * Resolves the effective cloud provider for the current user:
 * - Third-party users NEVER use Firebase Firestore (either 'supabase' or 'local').
 * - Owner uses 'supabase' by default when configured, 'local' if chosen, or 'firebase_drp'
 *   either when explicitly toggled for DRP or while Supabase env credentials are pending.
 */
export function resolveEffectiveCloudProvider(
  user?: UserProfile | { uid?: string; email?: string; role?: string } | null
): CloudProviderMode {
  const pref = getSavedCloudProviderPreference();
  if (pref === 'local') return 'local';

  const owner = isDrpOwnerAccount(user);
  if (pref === 'firebase_drp') {
    return owner ? 'firebase_drp' : isSupabaseConfigured() ? 'supabase' : 'local';
  }

  if (isSupabaseConfigured()) {
    return 'supabase';
  }

  // Supabase not yet configured in environment: owner keeps Firestore DRP continuity;
  // non-owners run cleanly in Solo Local so they never burn owner's Firestore quota.
  return owner ? 'firebase_drp' : 'local';
}

export {
  bootstrapSupabaseConfig,
  isSupabaseConfigured,
  clearSupabaseSession,
  getSupabaseStatusInfo,
  subscribeToSupabaseConfig,
  subscribeToSupabaseErrors,
};

export function subscribeToCloudTasksUnified(
  user: UserProfile,
  mode: CloudProviderMode,
  localTasks: TaskItem[],
  localBoards: Board[],
  callbacks: {
    onTasksChange: (
      changedTasks: TaskItem[],
      removedTaskIds: string[],
      isAuthoritativeSnapshot?: boolean
    ) => void;
    onMigratedFromFirebase?: (summary: MigrationSummary) => void;
    onError?: (err: unknown) => void;
  }
): () => void {
  if (mode === 'local') {
    callbacks.onTasksChange(localTasks, [], true);
    return () => {};
  }

  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) {
      callbacks.onTasksChange(localTasks, [], true);
      return () => {};
    }
    return subscribeToFirebaseTasks(
      user,
      async (changedTasks, removedIds, isAuthoritative) => {
        if (isAuthoritative) {
          try {
            const result = await reconcileAndMigrateFirebaseTasks(
              user,
              changedTasks,
              localTasks,
              localBoards
            );
            callbacks.onTasksChange(result.tasks, [], true);
          } catch (err) {
            callbacks.onTasksChange(changedTasks, removedIds, true);
            callbacks.onError?.(err);
          }
          return;
        }
        callbacks.onTasksChange(changedTasks, removedIds, false);
      },
      callbacks.onError
    );
  }

  // Primary mode: Supabase
  let autoMigrationChecked = false;
  return subscribeToSupabaseTasks(
    user,
    async (changedTasks, removedIds, isAuthoritative) => {
      if (isAuthoritative && !autoMigrationChecked) {
        autoMigrationChecked = true;
        const userKey = getCanonicalUserKey(user);
        const flagKey = `${STORAGE_MIGRATION_DONE_PREFIX}${userKey}`;
        const alreadyMarked = (() => {
          try {
            return localStorage.getItem(flagKey) === 'true';
          } catch {
            return false;
          }
        })();

        const hasOnlyHolidayTasks =
          changedTasks.length > 0 && changedTasks.every((t) => isHolidayTask(t));
        if (!alreadyMarked && (changedTasks.length === 0 || hasOnlyHolidayTasks)) {
          try {
            const settingsRow = await fetchSupabaseSettingsRow(user);
            const supaMigrated = Boolean(settingsRow?.migratedFromFirebase);
            if (!supaMigrated && isDrpOwnerAccount(user)) {
              const summary = await migrateAllFirebaseDataToSupabase(user, {
                tasks: localTasks,
                boards: localBoards,
              });
              try {
                localStorage.setItem(flagKey, 'true');
              } catch {
                // ignore storage
              }
              callbacks.onMigratedFromFirebase?.(summary);
              const refreshed = await fetchAllSupabaseTasks(user);
              callbacks.onTasksChange(refreshed, [], true);
              return;
            }
            if (supaMigrated) {
              try {
                localStorage.setItem(flagKey, 'true');
              } catch {
                // ignore storage
              }
            }
          } catch (err) {
            console.warn('[CloudSync] Auto-migration check notice:', err);
          }
        }
      }
      callbacks.onTasksChange(changedTasks, removedIds, isAuthoritative);
    },
    callbacks.onError
  );
}

export async function refreshCloudTasksSnapshotUnified(
  user: UserProfile,
  mode: CloudProviderMode
): Promise<TaskItem[] | null> {
  if (mode !== 'supabase') return null;
  return fetchAllSupabaseTasks(user);
}

export function subscribeToCloudSettingsUnified(
  user: UserProfile,
  mode: CloudProviderMode,
  onSettingsChange: (settings: Record<string, any>) => void
): () => void {
  if (mode === 'local') return () => {};
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return () => {};
    return subscribeToFirebaseSettings(user, onSettingsChange);
  }
  return subscribeToSupabaseSettings(user, onSettingsChange);
}

export async function seedInitialCloudSettingsUnified(
  user: UserProfile,
  mode: CloudProviderMode,
  localSettings: SyncableSettingsPayload
): Promise<void> {
  if (mode === 'local') return;
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return;
    await seedInitialFirebaseSettingsIfMissing(user, localSettings);
    return;
  }
  await seedInitialSupabaseSettingsIfMissing(user, localSettings);
}

export async function syncSingleTaskUnified(
  user: UserProfile,
  mode: CloudProviderMode,
  task: TaskItem
): Promise<void> {
  if (mode === 'local') return;
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return;
    await syncFirebaseSingleTask(user, task);
    return;
  }
  await syncSingleTaskToSupabase(user, task);
}

export async function deleteSingleTaskUnified(
  user: UserProfile,
  mode: CloudProviderMode,
  taskId: string
): Promise<void> {
  if (mode === 'local') return;
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return;
    await deleteFirebaseSingleTask(user, taskId);
    return;
  }
  await deleteSingleTaskFromSupabase(user, taskId);
}

export async function syncTaskMutationsBatchUnified(
  user: UserProfile,
  mode: CloudProviderMode,
  upsertTasks: TaskItem[] = [],
  deleteTaskIds: string[] = []
): Promise<void> {
  if (mode === 'local') return;
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return;
    await syncFirebaseTaskMutationsBatch(user, upsertTasks, deleteTaskIds);
    return;
  }
  await syncTaskMutationsBatchToSupabase(user, upsertTasks, deleteTaskIds);
}

export async function syncSettingsUnified(
  user: UserProfile,
  mode: CloudProviderMode,
  settings: SyncableSettingsPayload
): Promise<void> {
  if (mode === 'local') return;
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return;
    await syncFirebaseSettings(user, settings);
    return;
  }
  await syncSettingsToSupabase(user, settings);
}

export async function fetchCloudBackupsListUnified(
  user: UserProfile,
  mode: CloudProviderMode,
  options?: { forceRefresh?: boolean }
): Promise<CloudBackupSnapshot[]> {
  if (mode === 'local') return getCachedSupabaseBackups();
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return [];
    return fetchFirebaseBackupsList(user, options);
  }
  return fetchSupabaseBackupsList(user);
}

export async function saveBackupUnified(
  user: UserProfile,
  mode: CloudProviderMode,
  data: CloudBackupSnapshot['data']
): Promise<CloudBackupSnapshot[]> {
  if (mode === 'local') {
    throw new Error('Estás en Modo Solo Local. Cambia a Supabase para guardar copias en la nube.');
  }
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) {
      throw new Error('El respaldo en Firebase DRP está restringido a la cuenta propietaria.');
    }
    return saveFirebaseBackupSnapshot(user, data);
  }
  return saveUserDataToSupabase(user, data);
}

export async function deleteBackupUnified(
  user: UserProfile,
  mode: CloudProviderMode,
  backupId: string
): Promise<CloudBackupSnapshot[]> {
  if (mode === 'local') return [];
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return [];
    return deleteFirebaseBackupSnapshot(user, backupId);
  }
  return deleteSupabaseBackupSnapshot(user, backupId);
}

export async function replaceCloudRealtimeStateWithSnapshotUnified(
  user: UserProfile,
  mode: CloudProviderMode,
  data: CloudBackupSnapshot['data']
): Promise<void> {
  if (mode === 'local') return;
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return;
    await replaceFirebaseRealtimeStateWithSnapshot(user, data);
    return;
  }
  await replaceSupabaseRealtimeStateWithSnapshot(user, data);
}

// ============================================================================
// SHARED BOARDS UNIFIED ROUTING (Supabase Primary + DRP Owner Fallback)
// ============================================================================

export async function upsertSharedBoardConfigUnified(
  user: UserProfile | null,
  mode: CloudProviderMode,
  config: SharedBoardConfig
): Promise<void> {
  if (mode === 'local') {
    throw new Error('Los tableros compartidos en vivo requieren usar la nube de Supabase.');
  }
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) {
      throw new Error('El modo DRP de Firebase está restringido al propietario.');
    }
    await upsertFirebaseSharedBoardConfig(config);
    return;
  }
  await upsertSharedBoardConfigInSupabase(config);
}

export async function updateSharedBoardMetadataUnified(
  user: UserProfile | null,
  mode: CloudProviderMode,
  config: SharedBoardConfig,
  patch: Partial<
    Pick<
      SharedBoardConfig,
      'permission' | 'allowedEditorEmails' | 'feedToken' | 'active' | 'sourceBoardName'
    >
  >
): Promise<SharedBoardConfig> {
  if (mode === 'local') {
    throw new Error('Los tableros compartidos requieren Supabase activo.');
  }
  if (mode === 'firebase_drp' && isDrpOwnerAccount(user)) {
    return updateFirebaseSharedBoardMetadata(config, patch);
  }
  return updateSharedBoardMetadataInSupabase(config, patch);
}

export async function syncSharedBoardActiveTasksDiffUnified(
  user: UserProfile | null,
  mode: CloudProviderMode,
  shareId: string,
  desiredTasks: SharedTaskRecord[],
  boardConfig?: SharedBoardConfig
): Promise<void> {
  if (mode === 'local') return;
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return;
    await syncFirebaseSharedBoardActiveTasksDiff(shareId, desiredTasks);
    return;
  }
  if (boardConfig) {
    await upsertSharedBoardConfigInSupabase(boardConfig).catch((err) => {
      console.warn('[Supabase Sync] Pre-sync shared board notice:', err);
    });
  }
  await syncSharedBoardActiveTasksDiffInSupabase(
    shareId,
    desiredTasks,
    user || boardConfig?.ownerKey
  );
}

export async function upsertSingleSharedTaskUnified(
  user: UserProfile | null,
  mode: CloudProviderMode,
  shareId: string,
  sharedTask: SharedTaskRecord,
  boardConfig?: SharedBoardConfig
): Promise<void> {
  if (mode === 'local') return;
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return;
    await upsertFirebaseSingleSharedTask(shareId, sharedTask);
    return;
  }
  if (boardConfig) {
    await upsertSharedBoardConfigInSupabase(boardConfig).catch(() => {});
  }
  try {
    await upsertSingleSharedTaskInSupabase(shareId, sharedTask, user || boardConfig?.ownerKey);
  } catch (err) {
    // Allow collaborator writes to Firebase only if that share originated in legacy Firebase DRP
    if (isDrpOwnerAccount(user)) {
      await upsertFirebaseSingleSharedTask(shareId, sharedTask);
      return;
    }
    throw err;
  }
}

export async function deleteSingleSharedTaskUnified(
  user: UserProfile | null,
  mode: CloudProviderMode,
  shareId: string,
  taskId: string
): Promise<void> {
  if (mode === 'local') return;
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return;
    await deleteFirebaseSingleSharedTask(shareId, taskId);
    return;
  }
  await deleteSingleSharedTaskInSupabase(shareId, taskId);
}

export async function revokeAndDeleteSharedBoardUnified(
  user: UserProfile | null,
  mode: CloudProviderMode,
  shareId: string
): Promise<void> {
  if (mode === 'local') return;
  if (mode === 'firebase_drp') {
    if (!isDrpOwnerAccount(user)) return;
    await revokeAndDeleteFirebaseSharedBoard(shareId);
    return;
  }
  await revokeAndDeleteSharedBoardInSupabase(shareId);
}

export async function fetchSharedBoardPreviewUnified(
  user: UserProfile | null,
  mode: CloudProviderMode,
  shareId: string
): Promise<{ config: SharedBoardConfig; tasks: SharedTaskRecord[] } | null> {
  if (mode !== 'firebase_drp') {
    if (!isSupabaseConfigured()) {
      await bootstrapSupabaseConfig();
    }
    if (isSupabaseConfigured()) {
      const supa = await fetchSharedBoardPreviewFromSupabase(shareId);
      if (supa) return supa;
    }
  }
  if (mode === 'firebase_drp' || isDrpOwnerAccount(user)) {
    return fetchFirebaseSharedBoardPreview(shareId);
  }
  return null;
}

export function subscribeToSharedBoardMetaUnified(
  user: UserProfile | null,
  mode: CloudProviderMode,
  shareId: string,
  onMetaChange: (config: SharedBoardConfig) => void,
  onRevokedOrMissing: () => void,
  onError?: (err: unknown) => void
): () => void {
  if (mode === 'firebase_drp' && isDrpOwnerAccount(user)) {
    return subscribeToFirebaseSharedBoardMeta(shareId, onMetaChange, onRevokedOrMissing, onError);
  }
  return subscribeToSharedBoardMetaInSupabase(shareId, onMetaChange, onRevokedOrMissing, onError);
}

export function subscribeToSharedBoardTasksUnified(
  user: UserProfile | null,
  mode: CloudProviderMode,
  shareId: string,
  onTasksChange: (tasks: SharedTaskRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (mode === 'firebase_drp' && isDrpOwnerAccount(user)) {
    return subscribeToFirebaseSharedBoardTasks(shareId, onTasksChange, onError);
  }
  return subscribeToSharedBoardTasksInSupabase(shareId, onTasksChange, onError);
}

// ============================================================================
// ONE-TIME IDEMPOTENT MIGRATOR (Firebase -> Supabase) & OWNER DRP BACKUP
// ============================================================================

export interface MigrationSummary {
  tasksCount: number;
  boardsCount: number;
  backupsCount: number;
  sharedBoardsCount: number;
}

export async function migrateAllFirebaseDataToSupabase(
  user: UserProfile,
  localFallback?: {
    tasks?: TaskItem[];
    boards?: Board[];
    settings?: SyncableSettingsPayload;
  }
): Promise<MigrationSummary> {
  if (!isSupabaseConfigured()) {
    await bootstrapSupabaseConfig();
  }
  if (!isSupabaseConfigured()) {
    throw new Error('Configura SUPABASE_URL y SUPABASE_ANON_KEY en el servidor (Render) antes de migrar.');
  }
  const session = await ensureSupabaseSession(user);
  if (!session.ok || !session.userKey) {
    throw new Error(session.reason || 'No se pudo iniciar sesión autenticada en Supabase.');
  }

  const canonicalKey = getCanonicalUserKey(user);
  const canReadFirebase = isDrpOwnerAccount(user);

  let fbTasks: TaskItem[] = [];
  let fbMeta: Record<string, any> = {};
  let fbBackups: CloudBackupSnapshot[] = [];

  if (canReadFirebase) {
    try {
      const [tasksSnap, metaSnap, backupsList] = await Promise.all([
        getDocs(query(collection(firestoreDb, 'user_data', canonicalKey, 'tasks'), limit(2500))),
        getDoc(doc(firestoreDb, 'user_data', canonicalKey, 'meta', 'config')),
        fetchFirebaseBackupsList(user, { forceRefresh: true }).catch(() => []),
      ]);

      tasksSnap.docs.forEach((d) => {
        const t = d.data() as TaskItem;
        if (t && t.id) fbTasks.push(t);
      });
      if (metaSnap.exists()) {
        fbMeta = metaSnap.data() || {};
      }
      fbBackups = backupsList || [];
    } catch (err) {
      console.warn('[Migration] Notice reading Firestore DRP source:', err);
    }
  }

  // Also grab latest backup snapshot tasks if /tasks subcollection was incomplete
  const latestBackupTasks = Array.isArray(fbBackups[0]?.data?.tasks) ? fbBackups[0].data.tasks : [];
  const mergedCombined = deduplicateTaskList([
    ...fbTasks,
    ...(fbTasks.length === 0 ? latestBackupTasks : []),
    ...(localFallback?.tasks || []),
  ]).cleanTasks;

  // Merge boards
  const boardMap = new Map<string, Board>();
  [
    ...(Array.isArray(fbMeta.boards) ? fbMeta.boards : []),
    ...(Array.isArray(fbBackups[0]?.data?.boards) ? fbBackups[0].data.boards : []),
    ...(localFallback?.boards || []),
    ...(localFallback?.settings?.boards || []),
  ].forEach((b: Board) => {
    if (b?.id && !boardMap.has(b.id)) boardMap.set(b.id, b);
  });
  const finalBoards = Array.from(boardMap.values());

  const mergedSettings: SyncableSettingsPayload & {
    migratedFromFirebase: boolean;
    migratedAt: string;
  } = {
    ...(localFallback?.settings || {}),
    boards: finalBoards,
    customTypes: fbMeta.customTypes ?? localFallback?.settings?.customTypes,
    customPriorities: fbMeta.customPriorities ?? localFallback?.settings?.customPriorities,
    tags: fbMeta.tags ?? localFallback?.settings?.tags,
    quadrantConfig: fbMeta.quadrantConfig ?? localFallback?.settings?.quadrantConfig,
    theme: fbMeta.theme ?? localFallback?.settings?.theme,
    bgTone: fbMeta.bgTone ?? localFallback?.settings?.bgTone,
    acceptedCollisions: fbMeta.acceptedCollisions ?? localFallback?.settings?.acceptedCollisions,
    planningPeriod: fbMeta.planningPeriod ?? localFallback?.settings?.planningPeriod,
    notificationSchedule: fbMeta.notificationSchedule ?? localFallback?.settings?.notificationSchedule,
    calendarSyncSettings: fbMeta.calendarSyncSettings ?? localFallback?.settings?.calendarSyncSettings,
    nationalHolidays: fbMeta.nationalHolidays ?? localFallback?.settings?.nationalHolidays,
    sharedBoards: Array.isArray(fbMeta.sharedBoards)
      ? fbMeta.sharedBoards
      : localFallback?.settings?.sharedBoards,
    sharedSubscriptions: Array.isArray(fbMeta.sharedSubscriptions)
      ? fbMeta.sharedSubscriptions
      : localFallback?.settings?.sharedSubscriptions,
    migratedFromFirebase: true,
    migratedAt: new Date().toISOString(),
  };

  // 1. Push tasks & settings to Supabase
  if (mergedCombined.length > 0) {
    await syncTaskMutationsBatchToSupabase(user, mergedCombined, []);
  }
  await upsertSupabaseSettingsImmediate(user, mergedSettings);

  // 2. Push up to 4 backup snapshots to Supabase
  if (fbBackups.length > 0) {
    await importBackupSnapshotsToSupabase(user, fbBackups);
  }

  // 3. Migrate active shared boards + their live tasks
  let migratedShares = 0;
  const shareList: SharedBoardConfig[] = Array.isArray(mergedSettings.sharedBoards)
    ? mergedSettings.sharedBoards
    : [];

  for (const shareCfg of shareList) {
    if (!shareCfg?.shareId) continue;
    try {
      await upsertSharedBoardConfigInSupabase(shareCfg);
      if (canReadFirebase) {
        const fbPreview = await fetchFirebaseSharedBoardPreview(shareCfg.shareId).catch(() => null);
        if (fbPreview?.tasks?.length) {
          await syncSharedBoardActiveTasksDiffInSupabase(shareCfg.shareId, fbPreview.tasks);
        }
      }
      migratedShares += 1;
    } catch (err) {
      console.warn(`[Migration] Skip shared board ${shareCfg.shareId}:`, err);
    }
  }

  try {
    localStorage.setItem(`${STORAGE_MIGRATION_DONE_PREFIX}${canonicalKey}`, 'true');
  } catch {
    // ignore storage errors
  }

  return {
    tasksCount: mergedCombined.length,
    boardsCount: finalBoards.length,
    backupsCount: Math.min(4, fbBackups.length),
    sharedBoardsCount: migratedShares,
  };
}

export async function backupCurrentStateToFirebaseDrp(
  user: UserProfile,
  data: CloudBackupSnapshot['data']
): Promise<CloudBackupSnapshot[]> {
  if (!isDrpOwnerAccount(user)) {
    throw new Error('La copia DRP en Firebase está restringida únicamente a la cuenta propietaria.');
  }
  return saveFirebaseBackupSnapshot(user, data);
}
