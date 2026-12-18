package com.chronotask.app;

import android.app.DownloadManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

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
        res.put("githubRepo", BuildConfig.GITHUB_REPO);
        call.resolve(res);
    }

    private boolean isKingsHubHost(String host) {
        if (host == null) return false;
        String lower = host.toLowerCase();
        return lower.equals("kings.qzz.io") || lower.endsWith(".kings.qzz.io");
    }

    private int compareSemver(String v1, String v2) {
        String[] p1 = (v1 == null ? "" : v1).replaceFirst("^[vV]", "").split("\\.");
        String[] p2 = (v2 == null ? "" : v2).replaceFirst("^[vV]", "").split("\\.");
        int len = Math.max(p1.length, p2.length);
        for (int i = 0; i < len; i++) {
            int n1 = 0;
            int n2 = 0;
            try {
                if (i < p1.length && !p1[i].isEmpty()) {
                    n1 = Integer.parseInt(p1[i].replaceAll("[^0-9].*$", ""));
                }
            } catch (Exception ignored) {}
            try {
                if (i < p2.length && !p2[i].isEmpty()) {
                    n2 = Integer.parseInt(p2[i].replaceAll("[^0-9].*$", ""));
                }
            } catch (Exception ignored) {}
            if (n1 > n2) return 1;
            if (n1 < n2) return -1;
        }
        return 0;
    }

    private int extractVersionCodeFromBody(String body) {
        if (body == null || body.isEmpty()) return 0;
        Matcher m = Pattern.compile("versionCode\\s*[:=]\\s*(\\d+)", Pattern.CASE_INSENSITIVE).matcher(body);
        if (m.find()) {
            try {
                return Integer.parseInt(m.group(1));
            } catch (Exception ignored) {}
        }
        return 0;
    }

    private String readResponseBody(HttpURLConnection conn) throws Exception {
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(
            new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
        )) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
        }
        return sb.toString();
    }

    private JSObject fetchGithubRelease(String githubRepo) throws Exception {
        if (githubRepo == null || githubRepo.trim().isEmpty()) {
            throw new Exception("Repositorio de GitHub no configurado.");
        }
        String apiUrl = "https://api.github.com/repos/" + githubRepo.trim() + "/releases/latest";
        HttpURLConnection conn = null;
        try {
            URL url = new URL(apiUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Accept", "application/vnd.github+json");
            conn.setRequestProperty("User-Agent", "ChronoTask-Android");
            conn.setRequestProperty("Cache-Control", "no-cache");
            conn.setUseCaches(false);
            conn.setConnectTimeout(UPDATE_CHECK_TIMEOUT_MS);
            conn.setReadTimeout(UPDATE_CHECK_TIMEOUT_MS);
            conn.setInstanceFollowRedirects(true);
            conn.connect();

            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_NOT_FOUND) {
                throw new Exception("GitHub Releases no accesible públicamente (HTTP 404).");
            }
            if (code == HttpURLConnection.HTTP_FORBIDDEN) {
                throw new Exception("Límite o acceso restringido en GitHub Releases (HTTP 403).");
            }
            if (code != HttpURLConnection.HTTP_OK) {
                throw new Exception("GitHub Releases respondió HTTP " + code);
            }

            JSONObject json = new JSONObject(readResponseBody(conn));
            String tagName = json.optString("tag_name", BuildConfig.VERSION_NAME);
            String latestVersionName = tagName.replaceFirst("^[vV]", "");
            String body = json.optString("body", "");
            int latestVersionCode = extractVersionCodeFromBody(body);

            JSONArray assets = json.optJSONArray("assets");
            String apkUrl = "";
            long sizeBytes = 0;
            if (assets != null) {
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject asset = assets.optJSONObject(i);
                    if (asset == null) continue;
                    String assetName = asset.optString("name", "").toLowerCase();
                    if (!assetName.endsWith(".apk")) continue;
                    String dl = asset.optString("browser_download_url", "").trim();
                    if (dl.isEmpty()) continue;
                    apkUrl = dl;
                    sizeBytes = asset.optLong("size", 0);
                    if (assetName.contains("app-release")) {
                        break;
                    }
                }
            }

            if (apkUrl.isEmpty()) {
                throw new Exception("El último release en GitHub no contiene ningún archivo .apk.");
            }

            boolean hasUpdate = latestVersionCode > 0
                ? latestVersionCode > BuildConfig.VERSION_CODE
                : compareSemver(latestVersionName, BuildConfig.VERSION_NAME) > 0;

            JSObject res = new JSObject();
            res.put("hasUpdate", hasUpdate);
            res.put("source", "github");
            res.put("currentVersionCode", BuildConfig.VERSION_CODE);
            res.put("currentVersionName", BuildConfig.VERSION_NAME);
            res.put("latestVersionCode", latestVersionCode > 0 ? latestVersionCode : BuildConfig.VERSION_CODE);
            res.put("latestVersionName", latestVersionName);
            res.put("apkUrl", apkUrl);
            res.put("releaseNotes", body);
            res.put("publishedAt", json.optString("published_at", ""));
            res.put("releaseName", json.optString("name", tagName));
            if (sizeBytes > 0) {
                res.put("sizeBytes", sizeBytes);
            }
            return res;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private JSObject fetchKingsHubFallback(String targetUrl, String idToken) throws Exception {
        if (targetUrl == null || targetUrl.trim().isEmpty()) {
            throw new Exception("Endpoint de respaldo Kings Hub no configurado.");
        }
        HttpURLConnection conn = null;
        try {
            URL url = new URL(targetUrl.trim());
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
                throw new Exception("Inicia sesión con Google para consultar el respaldo privado en Kings Hub.");
            }
            if (code == HttpURLConnection.HTTP_FORBIDDEN) {
                throw new Exception("Tu cuenta de Google no tiene acceso autorizado en Kings Hub.");
            }
            if (code != HttpURLConnection.HTTP_OK) {
                throw new Exception("Respaldo Kings Hub respondió HTTP " + code);
            }

            JSONObject json = new JSONObject(readResponseBody(conn));
            int latestVersionCode = json.optInt("version_code", json.optInt("versionCode", 0));
            String latestVersionName = json.optString("version_name",
                json.optString("versionName",
                    json.optString("version",
                        json.optString("tag_name", BuildConfig.VERSION_NAME)))).replaceFirst("^[vV]", "");
            String rawApkUrl = json.optString("apk_url", json.optString("apkUrl", "")).trim();
            String apkUrl = rawApkUrl.isEmpty() ? "" : new URL(url, rawApkUrl).toString();
            String releaseNotes = json.optString("release_notes",
                json.optString("releaseNotes",
                    json.optString("notes", json.optString("changelog", ""))));
            long sizeBytes = json.optLong("size_bytes", json.optLong("sizeBytes", 0));

            boolean hasUpdate = !apkUrl.isEmpty() && (
                latestVersionCode > 0
                    ? latestVersionCode > BuildConfig.VERSION_CODE
                    : compareSemver(latestVersionName, BuildConfig.VERSION_NAME) > 0
            );

            JSObject res = new JSObject();
            res.put("hasUpdate", hasUpdate);
            res.put("source", "kingshub");
            res.put("currentVersionCode", BuildConfig.VERSION_CODE);
            res.put("currentVersionName", BuildConfig.VERSION_NAME);
            res.put("latestVersionCode", latestVersionCode > 0 ? latestVersionCode : BuildConfig.VERSION_CODE);
            res.put("latestVersionName", latestVersionName);
            res.put("apkUrl", apkUrl);
            res.put("releaseNotes", releaseNotes);
            if (sizeBytes > 0) {
                res.put("sizeBytes", sizeBytes);
            }
            return res;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    @PluginMethod
    public void checkForUpdates(PluginCall call) {
        String passedUrl = call.getString("url");
        String passedRepo = call.getString("githubRepo");
        final String targetUrl = (passedUrl != null && !passedUrl.trim().isEmpty())
            ? passedUrl.trim()
            : BuildConfig.APK_UPDATE_URL;
        final String targetRepo = (passedRepo != null && !passedRepo.trim().isEmpty())
            ? passedRepo.trim()
            : BuildConfig.GITHUB_REPO;
        final String idToken = call.getString("idToken");

        new Thread(() -> {
            String githubErr = null;
            try {
                JSObject githubRes = fetchGithubRelease(targetRepo);
                call.resolve(githubRes);
                return;
            } catch (Exception e) {
                githubErr = e.getMessage();
            }

            try {
                JSObject kingsRes = fetchKingsHubFallback(targetUrl, idToken);
                call.resolve(kingsRes);
            } catch (Exception fallbackErr) {
                call.reject(
                    "GitHub Releases: " + (githubErr != null ? githubErr : "no disponible") +
                    " · Respaldo Kings Hub: " + fallbackErr.getMessage()
                );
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
            Uri parsedUri = Uri.parse(apkUrl);
            DownloadManager.Request request = new DownloadManager.Request(parsedUri);
            if (idToken != null && !idToken.trim().isEmpty() && isKingsHubHost(parsedUri.getHost())) {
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
        conn.setRequestProperty("User-Agent", "ChronoTask-Android");
        if (!trimmedToken.isEmpty() && isKingsHubHost(originalHost)) {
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
            conn.setRequestProperty("User-Agent", "ChronoTask-Android");
            if (!trimmedToken.isEmpty() && isKingsHubHost(url.getHost())) {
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

            // Primary path: Android DownloadManager (attach Bearer auth only for Kings Hub URLs)
            try {
                DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm != null) {
                    Uri parsedUri = Uri.parse(apkUrl);
                    DownloadManager.Request request = new DownloadManager.Request(parsedUri);
                    if (idToken != null && !idToken.trim().isEmpty() && isKingsHubHost(parsedUri.getHost())) {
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

    @PluginMethod
    public void saveExportFile(PluginCall call) {
        String content = call.getString("content");
        String rawFileName = call.getString("fileName", "chronotask-export.ics");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        boolean openShare = Boolean.TRUE.equals(call.getBoolean("share", false));

        if (content == null || content.isEmpty()) {
            call.reject("El contenido a exportar está vacío.");
            return;
        }

        String cleanName = rawFileName == null ? "chronotask-export.ics" : rawFileName.trim();
        cleanName = cleanName.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (cleanName.isEmpty()) {
            cleanName = "chronotask-export.ics";
        }
        final String finalFileName = cleanName;

        String cleanMime = (mimeType == null || mimeType.trim().isEmpty())
            ? "application/octet-stream"
            : mimeType.trim();
        int semiIdx = cleanMime.indexOf(';');
        if (semiIdx > 0) {
            cleanMime = cleanMime.substring(0, semiIdx).trim();
        }
        if (cleanMime.isEmpty()) {
            cleanMime = "application/octet-stream";
        }
        final String finalMimeType = cleanMime;

        new Thread(() -> {
            try {
                Context context = getContext();
                byte[] bytes = content.getBytes(StandardCharsets.UTF_8);

                // Always prepare cache copy for FileProvider sharing/opening
                File exportCacheDir = new File(context.getCacheDir(), "exports");
                if (!exportCacheDir.exists()) {
                    exportCacheDir.mkdirs();
                }
                File cacheFile = new File(exportCacheDir, finalFileName);
                try (FileOutputStream fos = new FileOutputStream(cacheFile)) {
                    fos.write(bytes);
                    fos.flush();
                }

                boolean savedToPublicDownloads = false;
                String savedLocation = "Descargas";

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    Uri itemUri = null;
                    try {
                        ContentValues values = new ContentValues();
                        values.put(MediaStore.MediaColumns.DISPLAY_NAME, finalFileName);
                        values.put(MediaStore.MediaColumns.MIME_TYPE, finalMimeType);
                        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                        values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                        itemUri = context.getContentResolver().insert(
                            MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                            values
                        );
                        if (itemUri != null) {
                            try (OutputStream os = context.getContentResolver().openOutputStream(itemUri)) {
                                if (os != null) {
                                    os.write(bytes);
                                    os.flush();
                                    savedToPublicDownloads = true;
                                }
                            }
                            if (savedToPublicDownloads) {
                                ContentValues doneValues = new ContentValues();
                                doneValues.put(MediaStore.MediaColumns.IS_PENDING, 0);
                                context.getContentResolver().update(itemUri, doneValues, null, null);
                            } else {
                                context.getContentResolver().delete(itemUri, null, null);
                            }
                        }
                    } catch (Exception mediaErr) {
                        savedToPublicDownloads = false;
                        if (itemUri != null) {
                            try {
                                context.getContentResolver().delete(itemUri, null, null);
                            } catch (Exception ignored) {}
                        }
                    }
                }

                if (!savedToPublicDownloads) {
                    File extDownloads = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (extDownloads != null) {
                        if (!extDownloads.exists()) {
                            extDownloads.mkdirs();
                        }
                        File fallbackFile = new File(extDownloads, finalFileName);
                        try (FileOutputStream fos = new FileOutputStream(fallbackFile)) {
                            fos.write(bytes);
                            fos.flush();
                        }
                        savedLocation = fallbackFile.getAbsolutePath();
                    }
                }

                if (openShare || !savedToPublicDownloads) {
                    Uri shareUri = FileProvider.getUriForFile(
                        context,
                        context.getPackageName() + ".fileprovider",
                        cacheFile
                    );
                    Intent shareIntent = new Intent(Intent.ACTION_SEND);
                    shareIntent.setType(finalMimeType);
                    shareIntent.putExtra(Intent.EXTRA_STREAM, shareUri);
                    shareIntent.putExtra(Intent.EXTRA_SUBJECT, finalFileName);
                    shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                    Intent chooser = Intent.createChooser(shareIntent, "Exportar " + finalFileName);
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(chooser);
                }

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("fileName", finalFileName);
                res.put("savedToDownloads", savedToPublicDownloads);
                res.put("location", savedLocation);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("No se pudo exportar el archivo: " + e.getMessage());
            }
        }).start();
    }
}
