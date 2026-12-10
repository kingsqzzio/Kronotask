package com.chronotask.app;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;

@CapacitorPlugin(name = "DeviceAudio")
public class DeviceAudioPlugin extends Plugin {

    private Ringtone activePreviewRingtone;
    private final Handler previewHandler = new Handler(Looper.getMainLooper());
    private Runnable stopPreviewRunnable;

    private Uri resolveSoundUri(String mode, String presetId, String deviceUri) {
        if ("silent".equals(mode)) {
            return null;
        }
        if ("device".equals(mode) && deviceUri != null && !deviceUri.trim().isEmpty()) {
            try {
                return Uri.parse(deviceUri.trim());
            } catch (Exception ignored) {
            }
        }
        if ("preset".equals(mode) || mode == null || mode.isEmpty()) {
            String rawName = "kt_crystal";
            if ("marimba".equals(presetId)) {
                rawName = "kt_marimba";
            } else if ("focus".equals(presetId)) {
                rawName = "kt_focus";
            } else if ("urgent".equals(presetId)) {
                rawName = "kt_urgent";
            } else if ("zen".equals(presetId)) {
                rawName = "kt_zen";
            }
            Context context = getContext();
            int resId = context.getResources().getIdentifier(rawName, "raw", context.getPackageName());
            if (resId != 0) {
                return Uri.parse(
                    ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + context.getPackageName() + "/" + resId
                );
            }
        }
        return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
    }

    private void stopCurrentPreview() {
        if (stopPreviewRunnable != null) {
            previewHandler.removeCallbacks(stopPreviewRunnable);
            stopPreviewRunnable = null;
        }
        if (activePreviewRingtone != null) {
            try {
                if (activePreviewRingtone.isPlaying()) {
                    activePreviewRingtone.stop();
                }
            } catch (Exception ignored) {
            }
            activePreviewRingtone = null;
        }
    }

    @PluginMethod
    public void getAudioState(PluginCall call) {
        try {
            Context context = getContext();
            AudioManager audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            NotificationManager notificationManager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);

            int ringerModeInt = audioManager != null ? audioManager.getRingerMode() : AudioManager.RINGER_MODE_NORMAL;
            int audioModeInt = audioManager != null ? audioManager.getMode() : AudioManager.MODE_NORMAL;
            int notifVolume = audioManager != null ? audioManager.getStreamVolume(AudioManager.STREAM_NOTIFICATION) : 1;

            String ringerMode = "normal";
            if (ringerModeInt == AudioManager.RINGER_MODE_SILENT) {
                ringerMode = "silent";
            } else if (ringerModeInt == AudioManager.RINGER_MODE_VIBRATE) {
                ringerMode = "vibrate";
            }

            boolean isInCall =
                audioModeInt == AudioManager.MODE_IN_CALL ||
                audioModeInt == AudioManager.MODE_IN_COMMUNICATION ||
                audioModeInt == AudioManager.MODE_RINGTONE ||
                (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    audioModeInt == AudioManager.MODE_CALL_SCREENING);

            boolean isDndActive = false;
            if (notificationManager != null) {
                int filter = notificationManager.getCurrentInterruptionFilter();
                isDndActive = filter != NotificationManager.INTERRUPTION_FILTER_ALL &&
                    filter != NotificationManager.INTERRUPTION_FILTER_UNKNOWN;
            }

            boolean shouldPlaySound =
                ringerModeInt == AudioManager.RINGER_MODE_NORMAL &&
                !isInCall &&
                !isDndActive &&
                notifVolume > 0;

            boolean shouldVibrate =
                (ringerModeInt == AudioManager.RINGER_MODE_NORMAL || ringerModeInt == AudioManager.RINGER_MODE_VIBRATE) &&
                !isInCall &&
                !isDndActive;

            JSObject res = new JSObject();
            res.put("ringerMode", ringerMode);
            res.put("isInCall", isInCall);
            res.put("isDndActive", isDndActive);
            res.put("notificationVolume", notifVolume);
            res.put("shouldPlaySound", shouldPlaySound);
            res.put("shouldVibrate", shouldVibrate);
            call.resolve(res);
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("ringerMode", "normal");
            res.put("isInCall", false);
            res.put("isDndActive", false);
            res.put("notificationVolume", 1);
            res.put("shouldPlaySound", false);
            res.put("shouldVibrate", false);
            call.resolve(res);
        }
    }

    @PluginMethod
    public void pickNotificationTone(PluginCall call) {
        try {
            Intent intent = new Intent(RingtoneManager.ACTION_RINGTONE_PICKER);
            intent.putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_ALL);
            intent.putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "Seleccionar tono de notificación");
            intent.putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true);
            intent.putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false);

            String currentUriStr = call.getString("currentUri");
            if (currentUriStr != null && !currentUriStr.trim().isEmpty()) {
                intent.putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, Uri.parse(currentUriStr.trim()));
            } else {
                intent.putExtra(
                    RingtoneManager.EXTRA_RINGTONE_EXISTING_URI,
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                );
            }

            startActivityForResult(call, intent, "onTonePicked");
        } catch (Exception e) {
            call.reject("No se pudo abrir el selector de tonos del dispositivo", e);
        }
    }

    @ActivityCallback
    private void onTonePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject res = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            res.put("cancelled", true);
            call.resolve(res);
            return;
        }

        Intent data = result.getData();
        Uri pickedUri;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pickedUri = data.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI, Uri.class);
        } else {
            @SuppressWarnings("deprecation")
            Uri legacyUri = data.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI);
            pickedUri = legacyUri;
        }

        if (pickedUri == null) {
            res.put("cancelled", true);
            call.resolve(res);
            return;
        }

        String title = "Tono del dispositivo";
        try {
            Ringtone ringtone = RingtoneManager.getRingtone(getContext(), pickedUri);
            if (ringtone != null) {
                String fetched = ringtone.getTitle(getContext());
                if (fetched != null && !fetched.trim().isEmpty()) {
                    title = fetched.trim();
                }
            }
        } catch (Exception ignored) {
        }

        res.put("cancelled", false);
        res.put("uri", pickedUri.toString());
        res.put("title", title);
        call.resolve(res);
    }

    @PluginMethod
    public void previewTone(PluginCall call) {
        try {
            stopCurrentPreview();
            String mode = call.getString("mode", "preset");
            String presetId = call.getString("presetId", "crystal");
            String deviceUri = call.getString("deviceUri");

            if ("silent".equals(mode)) {
                JSObject res = new JSObject();
                res.put("played", false);
                call.resolve(res);
                return;
            }

            Uri soundUri = resolveSoundUri(mode, presetId, deviceUri);
            if (soundUri == null) {
                JSObject res = new JSObject();
                res.put("played", false);
                call.resolve(res);
                return;
            }

            Ringtone ringtone = RingtoneManager.getRingtone(getContext(), soundUri);
            if (ringtone == null) {
                JSObject res = new JSObject();
                res.put("played", false);
                call.resolve(res);
                return;
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
                ringtone.setAudioAttributes(attrs);
            }

            activePreviewRingtone = ringtone;
            ringtone.play();

            stopPreviewRunnable = () -> {
                if (activePreviewRingtone == ringtone) {
                    try {
                        if (ringtone.isPlaying()) {
                            ringtone.stop();
                        }
                    } catch (Exception ignored) {
                    }
                    activePreviewRingtone = null;
                }
            };
            previewHandler.postDelayed(stopPreviewRunnable, 2600);

            JSObject res = new JSObject();
            res.put("played", true);
            call.resolve(res);
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("played", false);
            call.resolve(res);
        }
    }

    @PluginMethod
    public void ensureSoundChannel(PluginCall call) {
        String channelId = call.getString("channelId");
        String channelName = call.getString("channelName", "Recordatorios KronoTask");
        String channelPrefix = call.getString("channelPrefix");
        String mode = call.getString("mode", "preset");
        String presetId = call.getString("presetId", "crystal");
        String deviceUri = call.getString("deviceUri");

        if (channelId == null || channelId.trim().isEmpty()) {
            call.reject("channelId es requerido");
            return;
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager nm =
                    (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    if (channelPrefix != null && !channelPrefix.isEmpty()) {
                        List<NotificationChannel> existing = nm.getNotificationChannels();
                        if (existing != null) {
                            for (NotificationChannel ch : existing) {
                                if (ch != null && ch.getId() != null &&
                                    ch.getId().startsWith(channelPrefix) &&
                                    !ch.getId().equals(channelId)) {
                                    nm.deleteNotificationChannel(ch.getId());
                                }
                            }
                        }
                    }

                    if (nm.getNotificationChannel(channelId) == null) {
                        if ("silent".equals(mode)) {
                            NotificationChannel silentCh = new NotificationChannel(
                                channelId,
                                channelName,
                                NotificationManager.IMPORTANCE_LOW
                            );
                            silentCh.setDescription("Alertas silenciosas KronoTask");
                            silentCh.setSound(null, null);
                            silentCh.enableVibration(false);
                            silentCh.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                            nm.createNotificationChannel(silentCh);
                        } else {
                            NotificationChannel soundCh = new NotificationChannel(
                                channelId,
                                channelName,
                                NotificationManager.IMPORTANCE_HIGH
                            );
                            soundCh.setDescription("Alertas personalizadas KronoTask");
                            Uri soundUri = resolveSoundUri(mode, presetId, deviceUri);
                            AudioAttributes attrs = new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build();
                            soundCh.setSound(soundUri, attrs);
                            soundCh.enableVibration(true);
                            soundCh.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                            nm.createNotificationChannel(soundCh);
                        }
                    }
                }
            }

            JSObject res = new JSObject();
            res.put("channelId", channelId);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Error al crear canal de notificación", e);
        }
    }
}

