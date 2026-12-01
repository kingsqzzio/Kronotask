package com.chronotask.app;

import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "DeviceAudio")
public class DeviceAudioPlugin extends Plugin {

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
}
