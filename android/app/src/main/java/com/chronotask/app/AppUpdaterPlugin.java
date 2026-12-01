package com.chronotask.app;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private static final int APK_HTTP_TIMEOUT_MS = 60_000;
    private static final int UPDATE_CHECK_TIMEOUT_MS = 15_000;

    @PluginMethod
    public void getAppVersionInfo(PluginCall call) {
        JSObject res = new JSObject();
        res.put("versionCode", BuildConfig.VERSION_CODE);
        res.put("versionName", BuildConfig.VERSION_NAME);
        res.put("updateUrl", BuildConfig.APK_UPDATE_URL);
        call.resolve(res);
    }

    @PluginMethod
    public void checkForUpdates(PluginCall call) {
        String passedUrl = call.getString("url");
        final String targetUrl = (passedUrl != null && !passedUrl.trim().isEmpty())
            ? passedUrl.trim()
            : BuildConfig.APK_UPDATE_URL;
        final String idToken = call.getString("idToken");

        if (targetUrl == null || targetUrl.isEmpty()) {
            JSObject res = new JSObject();
            res.put("hasUpdate", false);
            res.put("currentVersionCode", BuildConfig.VERSION_CODE);
            res.put("currentVersionName", BuildConfig.VERSION_NAME);
            call.resolve(res);
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(targetUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Accept", "application/json");
                conn.setRequestProperty("Cache-Control", "no-cache");
                if (idToken != null && !idToken.trim().isEmpty()) {
                    conn.setRequestProperty("Authorization", "Bearer " + idToken.trim());
                }
                conn.setUseCaches(false);
                conn.setConnectTimeout(UPDATE_CHECK_TIMEOUT_MS);
                conn.setReadTimeout(UPDATE_CHECK_TIMEOUT_MS);
                conn.setInstanceFollowRedirects(true);
                conn.connect();

                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_UNAUTHORIZED) {
                    call.reject("Inicia sesión con Google para comprobar actualizaciones privadas en Kings Hub.");
                    return;
                }
                if (code == HttpURLConnection.HTTP_FORBIDDEN) {
                    call.reject("Tu cuenta de Google no tiene acceso autorizado en Kings Hub.");
                    return;
                }
                if (code != HttpURLConnection.HTTP_OK) {
                    call.reject("Error al consultar actualizaciones: HTTP " + code);
                    return;
                }

                StringBuilder sb = new StringBuilder();
                try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
                )) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        sb.append(line);
                    }
                }

                JSONObject json = new JSONObject(sb.toString());
                int latestVersionCode = json.optInt("version_code", json.optInt("versionCode", 0));
                String latestVersionName = json.optString("version_name",
                    json.optString("versionName",
                        json.optString("version",
                            json.optString("tag_name", BuildConfig.VERSION_NAME))));
                String rawApkUrl = json.optString("apk_url", json.optString("apkUrl", "")).trim();
                String apkUrl = rawApkUrl.isEmpty() ? "" : new URL(url, rawApkUrl).toString();
                String releaseNotes = json.optString("release_notes",
                    json.optString("releaseNotes",
                        json.optString("notes", json.optString("changelog", ""))));
                long sizeBytes = json.optLong("size_bytes", json.optLong("sizeBytes", 0));

                boolean hasUpdate = latestVersionCode > BuildConfig.VERSION_CODE && !apkUrl.isEmpty();

                JSObject res = new JSObject();
                res.put("hasUpdate", hasUpdate);
                res.put("currentVersionCode", BuildConfig.VERSION_CODE);
                res.put("currentVersionName", BuildConfig.VERSION_NAME);
                res.put("latestVersionCode", latestVersionCode);
                res.put("latestVersionName", latestVersionName);
                res.put("apkUrl", apkUrl);
                res.put("releaseNotes", releaseNotes);
                if (sizeBytes > 0) {
                    res.put("sizeBytes", sizeBytes);
                }
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Fallo comprobando actualizaciones: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @PluginMethod
    public void enqueueDownloadManager(PluginCall call) {
        String apkUrl = call.getString("url");
        String idToken = call.getString("idToken");
        String fileName = call.getString("fileName", "chronotask-update.apk");
        if (apkUrl == null || apkUrl.isEmpty()) {
            call.reject("URL del APK inválida");
            return;
        }
        try {
            Context context = getContext();
            DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) {
                call.reject("DownloadManager no disponible");
                return;
            }
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(apkUrl));
            if (idToken != null && !idToken.trim().isEmpty()) {
                request.addRequestHeader("Authorization", "Bearer " + idToken.trim());
            }
            request.setTitle("Actualización ChronoTask");
            request.setDescription("Descargando nueva versión...");
            request.setMimeType("application/vnd.android.package-archive");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, fileName);

            long downloadId = dm.enqueue(request);
            JSObject res = new JSObject();
            res.put("success", true);
            res.put("downloadId", downloadId);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Error al iniciar DownloadManager: " + e.getMessage());
        }
    }

    private HttpURLConnection openApkConnectionWithTimeout(String apkUrl, String idToken) throws Exception {
        URL url = new URL(apkUrl);
        String originalHost = url.getHost();
        String trimmedToken = idToken != null ? idToken.trim() : "";

        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestProperty("Accept-Encoding", "identity");
        if (!trimmedToken.isEmpty()) {
            conn.setRequestProperty("Authorization", "Bearer " + trimmedToken);
        }
        conn.setConnectTimeout(APK_HTTP_TIMEOUT_MS);
        conn.setReadTimeout(APK_HTTP_TIMEOUT_MS);
        conn.setInstanceFollowRedirects(false);
        conn.connect();

        int responseCode = conn.getResponseCode();
        int redirectCount = 0;
        while ((responseCode == HttpURLConnection.HTTP_MOVED_PERM ||
                responseCode == HttpURLConnection.HTTP_MOVED_TEMP ||
                responseCode == HttpURLConnection.HTTP_SEE_OTHER ||
                responseCode == 307 || responseCode == 308) && redirectCount < 8) {
            String location = conn.getHeaderField("Location");
            conn.disconnect();
            if (location == null || location.trim().isEmpty()) {
                throw new Exception("Redirección de descarga inválida");
            }
            url = new URL(url, location.trim());
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestProperty("Accept-Encoding", "identity");
            if (!trimmedToken.isEmpty() && originalHost != null && originalHost.equalsIgnoreCase(url.getHost())) {
                conn.setRequestProperty("Authorization", "Bearer " + trimmedToken);
            }
            conn.setConnectTimeout(APK_HTTP_TIMEOUT_MS);
            conn.setReadTimeout(APK_HTTP_TIMEOUT_MS);
            conn.setInstanceFollowRedirects(false);
            conn.connect();
            responseCode = conn.getResponseCode();
            redirectCount++;
        }

        if (responseCode == HttpURLConnection.HTTP_UNAUTHORIZED) {
            conn.disconnect();
            throw new Exception("Inicia sesión con Google para descargar esta actualización privada.");
        }
        if (responseCode == HttpURLConnection.HTTP_FORBIDDEN) {
            conn.disconnect();
            throw new Exception("Tu cuenta no tiene permisos para descargar esta actualización.");
        }
        if (responseCode != HttpURLConnection.HTTP_OK) {
            conn.disconnect();
            throw new Exception("Error de descarga: Código HTTP " + responseCode);
        }

        return conn;
    }

    private File getApkDestinationFile(Context context) {
        File downloadDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (downloadDir == null) {
            downloadDir = context.getExternalFilesDir(null);
        }
        if (downloadDir == null) {
            downloadDir = context.getCacheDir();
        }
        if (!downloadDir.exists()) {
            downloadDir.mkdirs();
        }
        return new File(downloadDir, "app-update.apk");
    }

    @PluginMethod
    public void downloadApk(PluginCall call) {
        String apkUrl = call.getString("url");
        final String idToken = call.getString("idToken");
        if (apkUrl == null || apkUrl.isEmpty()) {
            call.reject("URL del APK inválida");
            return;
        }

        new Thread(() -> {
            Context context = getContext();
            File apkFile = getApkDestinationFile(context);
            if (apkFile.exists()) {
                apkFile.delete();
            }

            // Primary path: Android DownloadManager with Authorization header
            try {
                DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm != null) {
                    DownloadManager.Request request = new DownloadManager.Request(Uri.parse(apkUrl));
                    if (idToken != null && !idToken.trim().isEmpty()) {
                        request.addRequestHeader("Authorization", "Bearer " + idToken.trim());
                    }
                    request.setTitle("Actualización ChronoTask");
                    request.setDescription("Descargando nueva versión...");
                    request.setMimeType("application/vnd.android.package-archive");
                    request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    request.setAllowedOverMetered(true);
                    request.setAllowedOverRoaming(true);
                    request.setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, "app-update.apk");

                    long downloadId = dm.enqueue(request);
                    long deadline = System.currentTimeMillis() + 180_000L;
                    boolean dmSucceeded = false;

                    while (System.currentTimeMillis() < deadline) {
                        DownloadManager.Query query = new DownloadManager.Query().setFilterById(downloadId);
                        try (android.database.Cursor cursor = dm.query(query)) {
                            if (cursor == null || !cursor.moveToFirst()) {
                                break;
                            }
                            int statusIdx = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS);
                            int bytesIdx = cursor.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR);
                            int totalIdx = cursor.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES);

                            int status = statusIdx >= 0 ? cursor.getInt(statusIdx) : DownloadManager.STATUS_FAILED;
                            long downloaded = bytesIdx >= 0 ? cursor.getLong(bytesIdx) : 0L;
                            long total = totalIdx >= 0 ? cursor.getLong(totalIdx) : -1L;

                            if (total > 0) {
                                int progress = (int) Math.min(100, (downloaded * 100L) / total);
                                JSObject progressObj = new JSObject();
                                progressObj.put("progress", progress);
                                progressObj.put("bytesDownloaded", downloaded);
                                progressObj.put("totalBytes", total);
                                notifyListeners("downloadProgress", progressObj);
                            }

                            if (status == DownloadManager.STATUS_SUCCESSFUL) {
                                dmSucceeded = apkFile.exists() && apkFile.length() > 100 * 1024;
                                break;
                            } else if (status == DownloadManager.STATUS_FAILED) {
                                dm.remove(downloadId);
                                break;
                            }
                        }
                        Thread.sleep(350);
                    }

                    if (dmSucceeded) {
                        JSObject completeObj = new JSObject();
                        completeObj.put("success", true);
                        completeObj.put("path", apkFile.getAbsolutePath());
                        notifyListeners("downloadComplete", completeObj);
                        call.resolve(completeObj);
                        return;
                    }
                }
            } catch (Exception dmErr) {
                // Fall back to direct HTTP download with 60s timeout
            }

            // Fallback path: Direct HttpURLConnection with same-host Bearer auth
            HttpURLConnection conn = null;
            try {
                if (apkFile.exists()) {
                    apkFile.delete();
                }
                conn = openApkConnectionWithTimeout(apkUrl, idToken);
                int fileLength = conn.getContentLength();

                try (InputStream is = conn.getInputStream();
                     FileOutputStream fos = new FileOutputStream(apkFile)) {
                    byte[] buffer = new byte[8192];
                    int bytesRead;
                    long totalRead = 0;

                    while ((bytesRead = is.read(buffer)) != -1) {
                        fos.write(buffer, 0, bytesRead);
                        totalRead += bytesRead;

                        if (fileLength > 0) {
                            int progress = (int) ((totalRead * 100) / fileLength);
                            JSObject progressObj = new JSObject();
                            progressObj.put("progress", progress);
                            progressObj.put("bytesDownloaded", totalRead);
                            progressObj.put("totalBytes", fileLength);
                            notifyListeners("downloadProgress", progressObj);
                        }
                    }

                    fos.flush();
                }

                JSObject completeObj = new JSObject();
                completeObj.put("success", true);
                completeObj.put("path", apkFile.getAbsolutePath());
                notifyListeners("downloadComplete", completeObj);
                call.resolve(completeObj);

            } catch (Exception e) {
                call.reject("Fallo al descargar: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @PluginMethod
    public void checkDownloadedApk(PluginCall call) {
        try {
            Context context = getContext();
            File apkFile = getApkDestinationFile(context);
            boolean exists = apkFile.exists() && apkFile.length() > 500 * 1024;
            JSObject res = new JSObject();
            res.put("exists", exists);
            if (exists) {
                res.put("sizeBytes", apkFile.length());
                res.put("path", apkFile.getAbsolutePath());
            }
            call.resolve(res);
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("exists", false);
            call.resolve(res);
        }
    }

    @PluginMethod
    public void deleteDownloadedApk(PluginCall call) {
        try {
            Context context = getContext();
            File apkFile = getApkDestinationFile(context);
            boolean deleted = false;
            if (apkFile.exists()) {
                deleted = apkFile.delete();
            }
            JSObject res = new JSObject();
            res.put("success", deleted);
            call.resolve(res);
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("success", false);
            call.resolve(res);
        }
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        try {
            Context context = getContext();
            File apkFile = getApkDestinationFile(context);
            if (!apkFile.exists()) {
                call.reject("No se encontró el archivo APK descargado. Por favor, descargue nuevamente.");
                return;
            }

            launchInstallIntent(apkFile);
            JSObject res = new JSObject();
            res.put("success", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Error al iniciar instalación: " + e.getMessage());
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String apkUrl = call.getString("url");
        final String idToken = call.getString("idToken");
        if (apkUrl == null || apkUrl.isEmpty()) {
            call.reject("URL del APK inválida");
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                Context context = getContext();
                conn = openApkConnectionWithTimeout(apkUrl, idToken);

                int fileLength = conn.getContentLength();
                File apkFile = getApkDestinationFile(context);
                if (apkFile.exists()) {
                    apkFile.delete();
                }

                try (InputStream is = conn.getInputStream();
                     FileOutputStream fos = new FileOutputStream(apkFile)) {
                    byte[] buffer = new byte[8192];
                    int bytesRead;
                    long totalRead = 0;

                    while ((bytesRead = is.read(buffer)) != -1) {
                        fos.write(buffer, 0, bytesRead);
                        totalRead += bytesRead;

                        if (fileLength > 0) {
                            int progress = (int) ((totalRead * 100) / fileLength);
                            JSObject progressObj = new JSObject();
                            progressObj.put("progress", progress);
                            progressObj.put("bytesDownloaded", totalRead);
                            progressObj.put("totalBytes", fileLength);
                            notifyListeners("downloadProgress", progressObj);
                        }
                    }

                    fos.flush();
                }

                JSObject completeObj = new JSObject();
                completeObj.put("success", true);
                notifyListeners("downloadComplete", completeObj);

                launchInstallIntent(apkFile);
                call.resolve(completeObj);

            } catch (Exception e) {
                call.reject("Fallo al descargar o instalar: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private void launchInstallIntent(File apkFile) {
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (!context.getPackageManager().canRequestPackageInstalls()) {
                Intent permissionIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                permissionIntent.setData(Uri.parse("package:" + context.getPackageName()));
                permissionIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(permissionIntent);
            }
        }

        Uri apkUri = FileProvider.getUriForFile(
            context,
            context.getPackageName() + ".fileprovider",
            apkFile
        );

        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
        context.startActivity(intent);
    }
}
