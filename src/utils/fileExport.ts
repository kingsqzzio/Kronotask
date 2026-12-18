import { Capacitor } from '@capacitor/core';
import { AppUpdater } from '../services/updateService';

export interface ExportDownloadResult {
  success: boolean;
  fileName: string;
  method: 'android-downloads' | 'android-share' | 'web-share' | 'browser-download';
  location?: string;
}

/**
 * Exports/downloads text content safely across Desktop browsers, Mobile browsers/PWA,
 * and Native Capacitor Android APKs (bypassing Android WebView's broken blob: <a download>).
 */
export async function exportTextFile(
  content: string,
  filename: string,
  mimeType: string,
  options?: { share?: boolean }
): Promise<ExportDownloadResult> {
  const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  if (isNativeAndroid) {
    try {
      const res = await AppUpdater.saveExportFile({
        content,
        fileName: filename,
        mimeType,
        share: Boolean(options?.share),
      });
      if (res?.success) {
        return {
          success: true,
          fileName: res.fileName || filename,
          method: res.savedToDownloads && !options?.share ? 'android-downloads' : 'android-share',
          location: res.location || 'Descargas',
        };
      }
    } catch (nativeErr) {
      console.warn('[Export] Native saveExportFile fallback triggered:', nativeErr);
    }

    // Fallback if running on an older APK build without saveExportFile: try Web Share API with File
    try {
      const file = new File([content], filename, { type: mimeType });
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        (!navigator.canShare || navigator.canShare({ files: [file] }))
      ) {
        await navigator.share({
          files: [file],
          title: filename,
        });
        return {
          success: true,
          fileName: filename,
          method: 'web-share',
        };
      }
    } catch (shareErr: any) {
      if (shareErr?.name === 'AbortError') {
        return {
          success: false,
          fileName: filename,
          method: 'web-share',
        };
      }
      console.warn('[Export] Web Share fallback failed:', shareErr);
    }
  }

  // On Android mobile browser/PWA when explicit share requested, use Web Share API if available
  const isMobileAndroidBrowser =
    !isNativeAndroid && typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '');

  if (options?.share && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([content], filename, { type: mimeType });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: filename,
        });
        return {
          success: true,
          fileName: filename,
          method: 'web-share',
        };
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { success: false, fileName: filename, method: 'web-share' };
      }
    }
  }

  // Standard browser download: keep Blob URL alive for 60s so Android Chrome/Samsung Internet
  // can finish reading the blob stream asynchronously before URL.revokeObjectURL runs.
  try {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      try {
        if (link.parentNode) document.body.removeChild(link);
      } catch {
        // ignore cleanup errors
      }
      URL.revokeObjectURL(url);
    }, 60000);

    return {
      success: true,
      fileName: filename,
      method: 'browser-download',
      location: isMobileAndroidBrowser ? 'Descargas' : undefined,
    };
  } catch (err) {
    // Last-resort fallback for restricted Android WebViews using Web Share API
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const file = new File([content], filename, { type: mimeType });
      await navigator.share({ files: [file], title: filename });
      return {
        success: true,
        fileName: filename,
        method: 'web-share',
      };
    }
    throw err;
  }
}
