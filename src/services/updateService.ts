import { registerPlugin, Capacitor } from '@capacitor/core';
import { getGoogleIdToken } from './firebase';

export interface AppVersionInfo {
  versionCode: number;
  versionName: string;
  updateUrl?: string;
}

export interface NativeUpdateCheckResult {
  hasUpdate: boolean;
  currentVersionCode: number;
  currentVersionName: string;
  latestVersionCode?: number;
  latestVersionName?: string;
  apkUrl?: string;
  releaseNotes?: string;
  sizeBytes?: number;
}

export interface AppUpdaterPluginInterface {
  getAppVersionInfo(): Promise<AppVersionInfo>;
  checkForUpdates(options?: { url?: string; idToken?: string }): Promise<NativeUpdateCheckResult>;
  enqueueDownloadManager(options: {
    url: string;
    idToken?: string;
    fileName?: string;
  }): Promise<{ success: boolean; downloadId: number }>;
  downloadApk(options: { url: string; idToken?: string }): Promise<{ success: boolean; path?: string }>;
  installApk(): Promise<{ success: boolean }>;
  downloadAndInstall(options: { url: string; idToken?: string }): Promise<{ success: boolean }>;
  checkDownloadedApk(): Promise<{ exists: boolean; sizeBytes?: number; path?: string }>;
  deleteDownloadedApk(): Promise<{ success: boolean }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (data: { progress: number; bytesDownloaded: number; totalBytes: number }) => void
  ): Promise<{ remove: () => void }>;
  addListener(
    eventName: 'downloadComplete',
    listenerFunc: (data: { success: boolean; path?: string }) => void
  ): Promise<{ remove: () => void }>;
}

export const AppUpdater = registerPlugin<AppUpdaterPluginInterface>('AppUpdater');

export const APP_CURRENT_VERSION = (import.meta as any).env?.VITE_APP_VERSION || '1.0.0';
export const APP_CURRENT_VERSION_CODE =
  parseInt(String((import.meta as any).env?.VITE_APP_VERSION_CODE || '1'), 10) || 1;
export const APK_UPDATE_URL = 'https://kings.qzz.io/api/apk/chronotask/latest';

const STORAGE_KEY_DOWNLOADED_VER = 'kronotask_downloaded_apk_version';
const APK_DOWNLOAD_TIMEOUT_MS = 60_000;

function resolveAbsoluteUpdateUrl(rawUrl: string, baseUrl = APK_UPDATE_URL): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return trimmed;
  }
}

export function compareVersions(v1: string, v2: string): number {
  const cleanV1 = v1.replace(/^v/i, '').split('.').map((p) => parseInt(p, 10) || 0);
  const cleanV2 = v2.replace(/^v/i, '').split('.').map((p) => parseInt(p, 10) || 0);

  const maxLen = Math.max(cleanV1.length, cleanV2.length);
  for (let i = 0; i < maxLen; i++) {
    const num1 = cleanV1[i] || 0;
    const num2 = cleanV2[i] || 0;
    if (num1 > num2) return 1;
    if (num1 < num2) return -1;
  }
  return 0;
}

export interface ReleaseInfo {
  hasUpdate: boolean;
  currentVersion: string;
  currentVersionCode?: number;
  latestVersion: string;
  latestVersionCode?: number;
  releaseNotes: string;
  apkDownloadUrl: string;
  apkSizeMb?: number;
  publishedAt?: string;
  releaseName?: string;
}

export function cleanReleaseNotes(rawBody: string | undefined): string {
  if (!rawBody || !rawBody.trim()) {
    return '• Mejoras de estabilidad, rendimiento y corrección de errores.';
  }

  const lines = rawBody.split('\n');
  const filteredLines = lines
    .map((l) => l.trim())
    .filter((l) => {
      if (!l) return false;
      if (/^👉?\s*\[.*descargar.*\]/i.test(l)) return false;
      if (/app-release\.apk/i.test(l)) return false;
      if (/^##+\s*.*KronoTask/i.test(l)) return false;
      if (/^https?:\/\//i.test(l)) return false;
      if (/^\*\*Full Changelog\*\*/i.test(l)) return false;
      return true;
    });

  if (filteredLines.length === 0) {
    return '• Mejoras de estabilidad, rendimiento y corrección de errores.';
  }

  return filteredLines.join('\n');
}

export async function checkAppUpdates(updateUrl = APK_UPDATE_URL): Promise<ReleaseInfo> {
  let activeVersionCode = APP_CURRENT_VERSION_CODE;
  let activeVersionName = APP_CURRENT_VERSION;
  let resolvedUpdateUrl = updateUrl.trim() || APK_UPDATE_URL;
  const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  if (isNativeAndroid) {
    try {
      const info = await AppUpdater.getAppVersionInfo();
      if (typeof info.versionCode === 'number' && info.versionCode > 0) {
        activeVersionCode = info.versionCode;
      }
      if (info.versionName) {
        activeVersionName = info.versionName;
      }
      if (!updateUrl.trim() && info.updateUrl) {
        resolvedUpdateUrl = info.updateUrl.trim();
      }
    } catch (e) {
      console.warn('No se pudo leer BuildConfig nativo, usando variables web:', e);
    }
  }

  const idToken = await getGoogleIdToken();

  if (isNativeAndroid) {
    if (!idToken) {
      throw new Error(
        'Inicia sesión con Google en la app para consultar y descargar actualizaciones privadas de Kings Hub.'
      );
    }

    const nativeRes = await AppUpdater.checkForUpdates({
      url: resolvedUpdateUrl,
      idToken,
    });
    const latestVersionCode = Number(nativeRes?.latestVersionCode || 0);
    const latestVersionName = String(nativeRes?.latestVersionName || activeVersionName).replace(/^v/i, '');
    const apkDownloadUrl = resolveAbsoluteUpdateUrl(String(nativeRes?.apkUrl || ''), resolvedUpdateUrl);
    const sizeBytes = Number(nativeRes?.sizeBytes || 0);

    const hasUpdateByCode = latestVersionCode > 0 ? latestVersionCode > activeVersionCode : false;
    const hasUpdateBySemver =
      latestVersionCode <= 0 ? compareVersions(latestVersionName, activeVersionName) > 0 : false;
    const hasUpdate = Boolean(apkDownloadUrl) && (Boolean(nativeRes?.hasUpdate) || hasUpdateByCode || hasUpdateBySemver);

    return {
      hasUpdate,
      currentVersion: activeVersionName,
      currentVersionCode: activeVersionCode,
      latestVersion: latestVersionName,
      latestVersionCode: latestVersionCode || activeVersionCode,
      releaseNotes: cleanReleaseNotes(nativeRes?.releaseNotes),
      apkDownloadUrl,
      apkSizeMb: sizeBytes > 0 ? Math.round((sizeBytes / (1024 * 1024)) * 10) / 10 : undefined,
      releaseName: `v${latestVersionName}`,
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15_000);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }

    const response = await fetch(resolvedUpdateUrl, {
      method: 'GET',
      credentials: 'include',
      headers,
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (response.status === 401) {
      throw new Error('Inicia sesión con Google o Kings Hub para consultar actualizaciones privadas.');
    }
    if (response.status === 403) {
      throw new Error('Tu cuenta no tiene acceso autorizado en Kings Hub para esta aplicación.');
    }
    if (!response.ok) {
      throw new Error(`No se pudo consultar actualizaciones (HTTP ${response.status}).`);
    }

    const data = await response.json();
    const latestVersionCode = Number(data?.version_code ?? data?.versionCode ?? 0);
    const latestVersionName = String(
      data?.version_name || data?.versionName || data?.version || data?.tag_name || activeVersionName
    ).replace(/^v/i, '');
    const apkDownloadUrl = resolveAbsoluteUpdateUrl(String(data?.apk_url || data?.apkUrl || ''), resolvedUpdateUrl);
    const sizeBytes = Number(data?.size_bytes || data?.sizeBytes || 0);

    const hasUpdateByCode = latestVersionCode > 0 ? latestVersionCode > activeVersionCode : false;
    const hasUpdateBySemver =
      latestVersionCode <= 0 ? compareVersions(latestVersionName, activeVersionName) > 0 : false;
    const hasUpdate = Boolean(apkDownloadUrl) && (hasUpdateByCode || hasUpdateBySemver);

    return {
      hasUpdate,
      currentVersion: activeVersionName,
      currentVersionCode: activeVersionCode,
      latestVersion: latestVersionName,
      latestVersionCode: latestVersionCode || activeVersionCode,
      releaseNotes: cleanReleaseNotes(
        data?.release_notes || data?.releaseNotes || data?.notes || data?.changelog || data?.body
      ),
      apkDownloadUrl,
      apkSizeMb: sizeBytes > 0 ? Math.round((sizeBytes / (1024 * 1024)) * 10) / 10 : undefined,
      publishedAt: data?.published_at || data?.updated_at,
      releaseName: data?.name || `v${latestVersionName}`,
    };
  } catch (err: any) {
    clearTimeout(timeoutId);
    throw new Error(err?.message || 'Error al consultar el servidor de actualizaciones.');
  }
}

let cachedDownloadedBlobUrl: string | null = null;

export async function isApkReadyToInstall(_targetVersion?: string): Promise<boolean> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    try {
      const res = await AppUpdater.checkDownloadedApk();
      return !!res?.exists;
    } catch {
      return false;
    }
  }
  return !!cachedDownloadedBlobUrl;
}

export async function cleanupDownloadedApk(): Promise<void> {
  try {
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      await AppUpdater.deleteDownloadedApk();
    }
    cachedDownloadedBlobUrl = null;
    localStorage.removeItem(STORAGE_KEY_DOWNLOADED_VER);
  } catch (e) {
    console.warn('Error limpiando APK descargado:', e);
  }
}

export async function checkAndCleanupOldApkOnStartup(): Promise<void> {
  const downloadedVer = localStorage.getItem(STORAGE_KEY_DOWNLOADED_VER);
  if (downloadedVer) {
    if (compareVersions(APP_CURRENT_VERSION, downloadedVer) >= 0) {
      await cleanupDownloadedApk();
    }
  }
}

export async function downloadApkFile(
  apkUrl: string,
  targetVersion?: string,
  onProgress?: (progress: number, bytesDownloaded: number, totalBytes: number) => void
): Promise<void> {
  const resolvedApkUrl = resolveAbsoluteUpdateUrl(apkUrl);
  const idToken = await getGoogleIdToken();

  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    if (!idToken) {
      throw new Error('Inicia sesión con Google para descargar la actualización privada desde Kings Hub.');
    }

    let progressSub: any;
    try {
      progressSub = await AppUpdater.addListener('downloadProgress', (data) => {
        onProgress?.(data.progress, data.bytesDownloaded, data.totalBytes);
      });

      await AppUpdater.downloadApk({ url: resolvedApkUrl, idToken });
      if (targetVersion) {
        localStorage.setItem(STORAGE_KEY_DOWNLOADED_VER, targetVersion);
      }
    } finally {
      if (progressSub && typeof progressSub.remove === 'function') {
        progressSub.remove();
      }
    }
  } else {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), APK_DOWNLOAD_TIMEOUT_MS);
    try {
      const headers: Record<string, string> = {};
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }

      const response = await fetch(resolvedApkUrl, {
        credentials: 'include',
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (response.status === 401) {
        throw new Error('Inicia sesión con Google o Kings Hub para descargar el APK.');
      }
      if (response.status === 403) {
        throw new Error('Tu cuenta no tiene acceso autorizado para descargar este APK.');
      }
      if (!response.ok) {
        throw new Error(`Error al descargar APK (HTTP ${response.status}).`);
      }

      const contentLength = response.headers.get('content-length');
      const total = contentLength ? parseInt(contentLength, 10) : 15 * 1024 * 1024;
      let loaded = 0;

      if (response.body) {
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            loaded += value.length;
            const pct = Math.min(100, Math.round((loaded / total) * 100));
            onProgress?.(pct, loaded, total);
          }
        }
        const blob = new Blob(chunks as any, { type: 'application/vnd.android.package-archive' });
        cachedDownloadedBlobUrl = URL.createObjectURL(blob);
      } else {
        const blob = await response.blob();
        cachedDownloadedBlobUrl = URL.createObjectURL(blob);
        onProgress?.(100, total, total);
      }
      if (targetVersion) {
        localStorage.setItem(STORAGE_KEY_DOWNLOADED_VER, targetVersion);
      }
    } catch (err: any) {
      clearTimeout(timeoutId);
      throw new Error(err?.message || 'Error al descargar el archivo de actualización.');
    }
  }
}

export async function installDownloadedApk(fallbackUrl?: string): Promise<void> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    await AppUpdater.installApk();
  } else {
    const targetUrl = cachedDownloadedBlobUrl || fallbackUrl;
    if (targetUrl) {
      const link = document.createElement('a');
      link.href = targetUrl;
      link.download = 'ChronoTask-update.apk';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  }
}

export async function startApkUpdate(
  apkUrl: string,
  targetVersion?: string,
  onProgress?: (progress: number, bytesDownloaded: number, totalBytes: number) => void
): Promise<void> {
  await downloadApkFile(apkUrl, targetVersion, onProgress);
  await installDownloadedApk(apkUrl);
}
