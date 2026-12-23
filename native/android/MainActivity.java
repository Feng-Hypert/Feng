
import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.media.audiofx.Equalizer;
import android.media.audiofx.PresetReverb;
import android.view.View;
import android.view.WindowManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import android.app.Dialog;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.documentfile.provider.DocumentFile;

import com.getcapacitor.BridgeActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {
    private static final String PREF_NAME = "feng_android_folder";
    private static final String KEY_GRANTS = "tree_grants_v1";
    private static final int MAX_DEPTH = 8;
    private static final long MAX_LRC_BYTES = 256L * 1024L;
    private static final int PATCH_BATCH_SIZE = 6;
    private static final Set<String> AUDIO_EXTS = new HashSet<>(
        Arrays.asList("mp3", "flac", "m4a", "wav", "aac", "ogg")
    );
    private static final Pattern YEAR_PATTERN = Pattern.compile("\\b(19\\d{2}|20\\d{2})\\b");

    private final ExecutorService scanExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService coverExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService gaplessExecutor = Executors.newSingleThreadExecutor();
    volatile boolean destroyedFlag = false;

    private ActivityResultLauncher<Uri> folderPickerLauncher;
    private ActivityResultLauncher<String[]> audioFilesLauncher;
    private ActivityResultLauncher<String> mediaPermissionLauncher;
    private ActivityResultLauncher<String> notifPermissionLauncher;
    private volatile boolean notifPermissionRequested = false;

    // Native Android MediaPlayer + 5-Band Hardware Equalizer + PresetReverb + Overlapping Crossfade / Gapless + AudioFocus
    private final Object audioLock = new Object();
    private MediaPlayer activePlayer = null;
    private MediaPlayer nextGaplessPlayer = null;
    private MediaPlayer fadingOutPlayer = null;
    private Equalizer hwEqualizer = null;
    private PresetReverb hwReverb = null;
    private AudioManager audioManager = null;
    private AudioFocusRequest audioFocusRequest = null;
    private final Handler audioTimerHandler = new Handler(Looper.getMainLooper());
    private Runnable audioTimeTicker = null;
    private Runnable audioVolumeRampTask = null;
    private Runnable crossfadeTimerTask = null;
    private volatile boolean nativeAudioActive = false;
    private volatile boolean nativeAudioPlaying = false;
    private volatile boolean nativeAudioPrepared = false;
    private volatile boolean nativeAudioAutoPlay = false;
    private volatile boolean nativeLoadingAutoAdvance = false;
    private volatile int nativePendingResumeMs = 0;
    private volatile float nativePlaybackRate = 1.0f;
    private volatile boolean fxEqEnabled = false;
    private final float[] fxEqGains = new float[]{0f, 0f, 0f, 0f, 0f};
    private volatile String fxReverbPreset = "off";
    private volatile boolean fxFadeEnabled = false;
    private volatile double fxFadeSecs = 0.0;
    private volatile float fxLoudnessGain = 1.0f;
    private volatile float fxFadeFactor = 1.0f;
    private volatile float currentAppliedVol = 1.0f;
    private volatile boolean gaplessEnabled = true;
    private volatile String nativeCurrentTrackId = "";
    private volatile String nativeCurrentTitle = "FENG MUSIC";
    private volatile String nativeCurrentArtist = "";
    private volatile String nativeCurrentAlbum = "";
    private volatile String nativeCurrentQuality = "LOSSLESS";
    private volatile double nativeCurrentDurationSec = 0.0;
    private volatile JSONObject nextUpSpec = null;
    private volatile boolean nextGaplessArmed = false;
    private volatile boolean nextCrossfadeReady = false;
    private volatile boolean crossfadeInProgress = false;
    private volatile int audioLoadGeneration = 0;
    private volatile boolean activityInForeground = true;
    // Native desktop floating overlay lyrics (SYSTEM_ALERT_WINDOW)
    private volatile boolean androidOverlayLyricsEnabled = false;
    private volatile boolean pendingOverlayAfterGrant = false;
    private View overlayLyricView = null;
    private TextView overlayLyricMainTv = null;
    private TextView overlayLyricSubTv = null;
    private WindowManager.LayoutParams overlayLyricParams = null;
    private final List<TimedLyricItem> nativeLyricsList = new ArrayList<>();
    private volatile double nativeLyricOffsetSec = 0.0;
    private volatile int activeNativeLyricIdx = -1;
    private volatile String currentOverlayLyricMain = "";
    private volatile String currentOverlayLyricSub = "";

    private static class TimedLyricItem {
        final double t;
        final String text;
        TimedLyricItem(double t, String text) {
            this.t = t;
            this.text = text;
        }
    }

    private final AudioManager.OnAudioFocusChangeListener focusChangeListener = focusChange -> {
        if (!nativeAudioActive) return;
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            pauseNativeAudioInternal(true);
        } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
            applyEffectiveVolume(Math.min(1.0f, currentAppliedVol * 0.25f));
        } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
            applyEffectiveVolume(Math.max(0f, Math.min(1.0f, fxLoudnessGain * fxFadeFactor)));
        }
    };

    private static class AudioTarget {
        final Uri uri;
        final String uriStr;
        final String relKey;
        final String name;
        final String lrc;
        final String title;
        final String artist;
        final String album;
        final String year;

        AudioTarget(Uri uri, String relKey, String name, String lrc, String title, String artist, String album, String year) {
            this.uri = uri;
            this.uriStr = uri.toString();
            this.relKey = relKey;
            this.name = name;
            this.lrc = lrc != null ? lrc : "";
            this.title = title != null ? title : "";
            this.artist = artist != null ? artist : "";
            this.album = album != null ? album : "";
            this.year = year != null ? year : "";
        }
    }

    // §12 Samsung bottom inset extra buffer (dp) — adjust here if needed
    private static final int SAMSUNG_BOTTOM_INSET_EXTRA_DP = 4;

    // §13 Android Home Screen Widget host & sync state
    public static final String WIDGET_PREF_NAME = "feng_widget";
    public static final String WIDGET_COVER_FILE = "widget_cover.jpg";
    public static final String EXTRA_WIDGET_OPEN = "widget_open";
    private static volatile WeakReference<MainActivity> widgetHost = new WeakReference<>(null);
    private final Handler widgetSyncHandler = new Handler(Looper.getMainLooper());
    private Runnable pendingWidgetSyncRunnable = null;
    private volatile boolean pendingOpenNowPlaying = false;
    private volatile boolean webIsPlaying = false;
    private volatile String webCurrentTitle = "FENG MUSIC";
    private volatile String webCurrentArtist = "";
    private volatile String webCurrentAlbum = "";
    private volatile String webCurrentQuality = "LOSSLESS";
    private volatile boolean lastKeepAlivePlaying = false;
    private volatile String lastKeepAliveTitle = "";
    private volatile String lastKeepAliveArtist = "";

    private void requestNotifPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < 33 || notifPermissionRequested || destroyedFlag) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            notifPermissionRequested = true;
            return;
        }
        notifPermissionRequested = true;
        try {
            if (notifPermissionLauncher != null) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS);
            }
        } catch (Exception ignored) {}
    }

    private void syncBackgroundKeepAliveService(boolean playing, String title, String artist, String album, double elapsedSec, double durationSec, boolean forceMeta) {
        webIsPlaying = playing;
        if (title != null && !title.isEmpty()) webCurrentTitle = title;
        webCurrentArtist = artist == null ? "" : artist;
        webCurrentAlbum = album == null ? "" : album;
        if (playing) requestNotifPermissionIfNeeded();
        boolean stateChanged = (playing != lastKeepAlivePlaying)
            || !webCurrentTitle.equals(lastKeepAliveTitle)
            || !webCurrentArtist.equals(lastKeepAliveArtist);
        if (!forceMeta && !stateChanged && FengMediaKeepAliveService.isRunning()) {
            FengMediaKeepAliveService.updatePlaybackPosition(playing, (long) (Math.max(0.0, elapsedSec) * 1000.0), (long) (Math.max(0.0, durationSec) * 1000.0), nativePlaybackRate);
            return;
        }
        lastKeepAlivePlaying = playing;
        lastKeepAliveTitle = webCurrentTitle;
        lastKeepAliveArtist = webCurrentArtist;
        if (FengMediaKeepAliveService.isRunning()) {
            FengMediaKeepAliveService.updateNowPlaying(
                getApplicationContext(),
                playing,
                webCurrentTitle,
                webCurrentArtist,
                webCurrentAlbum,
                (long) (Math.max(0.0, elapsedSec) * 1000.0),
                (long) (Math.max(0.0, durationSec) * 1000.0),
                nativePlaybackRate
            );
            return;
        }
        if (!playing) return;
        // Only call startForegroundService when service is not running (avoids Android 12+ ForegroundServiceStartNotAllowedException on background track changes)
        try {
            Intent svc = new Intent(getApplicationContext(), FengMediaKeepAliveService.class);
            svc.setAction(FengMediaKeepAliveService.ACTION_START_OR_UPDATE);
            svc.putExtra("playing", true);
            svc.putExtra("title", webCurrentTitle);
            svc.putExtra("artist", webCurrentArtist);
            svc.putExtra("album", webCurrentAlbum);
            svc.putExtra("elapsedMs", (long) (Math.max(0.0, elapsedSec) * 1000.0));
            svc.putExtra("durationMs", (long) (Math.max(0.0, durationSec) * 1000.0));
            svc.putExtra("rate", nativePlaybackRate);
            ContextCompat.startForegroundService(getApplicationContext(), svc);
        } catch (Exception ignored) {
        }
    }

    public static boolean dispatchWidgetCommand(String cmd) {
        MainActivity host = widgetHost != null ? widgetHost.get() : null;
        if (host == null || host.destroyedFlag) return false;
        if (host.nativeAudioActive) {
            if ("toggle".equals(cmd)) {
                host.runOnUiThread(() -> {
                    if (host.nativeAudioPlaying) {
                        host.pauseNativeAudioInternal(true);
                    } else {
                        host.resumeNativeAudioInternal(true);
                    }
                });
                return true;
            } else if ("play".equals(cmd)) {
                host.runOnUiThread(() -> host.resumeNativeAudioInternal(true));
                return true;
            } else if ("pause".equals(cmd)) {
                host.runOnUiThread(() -> host.pauseNativeAudioInternal(true));
                return true;
            } else if (cmd != null && cmd.startsWith("seek:")) {
                try {
                    long posMs = Long.parseLong(cmd.substring(5));
                    host.runOnUiThread(() -> host.seekNativeAudioInternal(posMs / 1000.0, true));
                    return true;
                } catch (Exception ignored) {}
            }
        }
        if (host.getBridge() == null) return false;
        WebView wv = host.getBridge().getWebView();
        if (wv == null) return false;
        final String js = "window.__fengWidgetCommand && window.__fengWidgetCommand(" + JSONObject.quote(cmd) + ");";
        wv.post(() -> {
            if (!host.destroyedFlag) {
                wv.evaluateJavascript(js, null);
            }
        });
        return true;
    }

    // MARK: - Native Android Audio Engine (MediaPlayer + Hardware 5-Band EQ + Gapless + MediaSession)
    private void requestAudioFocus() {
        try {
            if (audioManager == null) {
                audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            }
            if (audioManager == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (audioFocusRequest == null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build();
                    audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(attrs)
                        .setAcceptsDelayedFocusGain(false)
                        .setOnAudioFocusChangeListener(focusChangeListener)
                        .build();
                }
                audioManager.requestAudioFocus(audioFocusRequest);
            } else {
                audioManager.requestAudioFocus(focusChangeListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
            }
        } catch (Exception ignored) {}
    }

    private void abandonAudioFocus() {
        try {
            if (audioManager == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
                audioManager.abandonAudioFocusRequest(audioFocusRequest);
            } else {
                audioManager.abandonAudioFocus(focusChangeListener);
            }
        } catch (Exception ignored) {}
    }

    private void emitNativeAudioEvent(String type, JSONObject extra) {
        if (destroyedFlag || getBridge() == null) return;
        WebView wv = getBridge().getWebView();
        if (wv == null) return;
        final String jsonStr = (extra != null) ? extra.toString() : "{}";
        final String js = "window.__fengNativeAudioEvent && window.__fengNativeAudioEvent(" + JSONObject.quote(type) + "," + jsonStr + ");";
        wv.post(() -> {
            if (!destroyedFlag) {
                wv.evaluateJavascript(js, null);
            }
        });
    }

    private void releaseHwEqualizer() {
        if (hwEqualizer != null) {
            try { hwEqualizer.release(); } catch (Exception ignored) {}
            hwEqualizer = null;
        }
    }

    private void attachAndApplyHwEqualizer(MediaPlayer mp) {
        releaseHwEqualizer();
        if (mp == null) return;
        try {
            int sessionId = mp.getAudioSessionId();
            if (sessionId == 0) return;
            Equalizer eq = new Equalizer(0, sessionId);
            hwEqualizer = eq;
            applyHwEqualizerGains();
        } catch (Exception ignored) {}
    }

    private void applyHwEqualizerGains() {
        Equalizer eq = hwEqualizer;
        if (eq == null) return;
        try {
            eq.setEnabled(fxEqEnabled);
            if (!fxEqEnabled) return;
            short numBands = eq.getNumberOfBands();
            short[] range = eq.getBandLevelRange();
            if (range == null || range.length < 2 || numBands <= 0) return;
            short minLv = range[0];
            short maxLv = range[1];
            int[] targetHz = new int[]{60, 230, 910, 3600, 14000};
            for (short b = 0; b < numBands; b++) {
                int centerHz = eq.getCenterFreq(b) / 1000;
                int bestIdx = 0;
                int bestDiff = Integer.MAX_VALUE;
                for (int i = 0; i < targetHz.length; i++) {
                    int d = Math.abs(centerHz - targetHz[i]);
                    if (d < bestDiff) { bestDiff = d; bestIdx = i; }
                }
                int mb = Math.round(fxEqGains[bestIdx] * 100f);
                short clamped = (short) Math.max(minLv, Math.min(maxLv, mb));
                eq.setBandLevel(b, clamped);
            }
        } catch (Exception ignored) {}
    }

    private void releaseHwReverb() {
        if (hwReverb != null) {
            try { hwReverb.release(); } catch (Throwable ignored) {}
            hwReverb = null;
        }
    }

    private void attachAndApplyHwReverb(MediaPlayer mp) {
        releaseHwReverb();
        if (mp == null) return;
        try {
            int sessionId = mp.getAudioSessionId();
            if (sessionId == 0) return;
            PresetReverb rev = new PresetReverb(0, sessionId);
            hwReverb = rev;
            applyHwReverbPreset();
        } catch (Throwable ignored) {}
    }

    private void applyHwReverbPreset() {
        PresetReverb rev = hwReverb;
        if (rev == null) return;
        try {
            String p = fxReverbPreset != null ? fxReverbPreset : "off";
            if ("hall".equals(p)) {
                rev.setPreset(PresetReverb.PRESET_LARGEHALL);
                rev.setEnabled(true);
            } else if ("livehouse".equals(p)) {
                rev.setPreset(PresetReverb.PRESET_MEDIUMHALL);
                rev.setEnabled(true);
            } else if ("vinyl_room".equals(p)) {
                rev.setPreset(PresetReverb.PRESET_SMALLROOM);
                rev.setEnabled(true);
            } else if ("midnight".equals(p)) {
                rev.setPreset(PresetReverb.PRESET_PLATE);
                rev.setEnabled(true);
            } else {
                rev.setPreset(PresetReverb.PRESET_NONE);
                rev.setEnabled(false);
            }
        } catch (Throwable ignored) {}
    }

    private void stopFadingOutPlayer() {
        if (crossfadeTimerTask != null) {
            audioTimerHandler.removeCallbacks(crossfadeTimerTask);
            crossfadeTimerTask = null;
        }
        crossfadeInProgress = false;
        synchronized (audioLock) {
            if (fadingOutPlayer != null) {
                try { fadingOutPlayer.stop(); } catch (Exception ignored) {}
                try { fadingOutPlayer.release(); } catch (Exception ignored) {}
                fadingOutPlayer = null;
            }
        }
    }

    private void beginNativeCrossfade(double fadeDurSec) {
        if (destroyedFlag || crossfadeInProgress) return;
        final JSONObject next = nextUpSpec;
        if (next == null) return;
        MediaPlayer outgoing = null;
        MediaPlayer incoming = null;
        synchronized (audioLock) {
            if (!nextCrossfadeReady || nextGaplessPlayer == null || activePlayer == null) return;
            outgoing = activePlayer;
            incoming = nextGaplessPlayer;
            nextGaplessPlayer = null;
            nextGaplessArmed = false;
            nextCrossfadeReady = false;
            fadingOutPlayer = outgoing;
            activePlayer = incoming;
        }
        crossfadeInProgress = true;
        try { outgoing.setOnCompletionListener(null); } catch (Exception ignored) {}
        try { outgoing.setOnErrorListener(null); } catch (Exception ignored) {}
        final String nextTid = next.optString("trackId", "");
        final String forTid = next.optString("forTrackId", "");
        if (!forTid.equals(nextTid)) nextUpSpec = null;
        nativeCurrentTrackId = nextTid;
        nativeCurrentTitle = next.optString("title", "FENG MUSIC");
        nativeCurrentArtist = next.optString("artist", "");
        nativeCurrentAlbum = next.optString("album", "");
        nativeCurrentQuality = next.optString("qualityBadge", "LOSSLESS");
        nativeAudioPrepared = true;
        nativeAudioPlaying = true;
        setAndroidNativeLyrics(next.optJSONArray("lyrics"), next.optDouble("lyricOffset", 0.0));
        int dMs = 0;
        try { dMs = incoming.getDuration(); } catch (Exception ignored) {}
        nativeCurrentDurationSec = dMs > 0 ? (dMs / 1000.0) : next.optDouble("duration", 0.0);
        final int nextGen = ++audioLoadGeneration;
        final MediaPlayer inRef = incoming;
        final MediaPlayer outRef = outgoing;
        attachAndApplyHwEqualizer(inRef);
        attachAndApplyHwReverb(inRef);
        inRef.setOnCompletionListener(mp -> runOnUiThread(() -> handleNativeTrackCompleted(nextGen)));
        inRef.setOnErrorListener((mp, what, extra) -> {
            runOnUiThread(() -> handleNativeAudioError(nextGen, "音频解码错误 (" + what + ")"));
            return true;
        });
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && Math.abs(nativePlaybackRate - 1.0f) > 0.01f) {
                PlaybackParams pp = inRef.getPlaybackParams();
                pp.setSpeed(Math.max(0.25f, Math.min(2.0f, nativePlaybackRate)));
                inRef.setPlaybackParams(pp);
            }
        } catch (Exception ignored) {}
        try {
            inRef.setVolume(0f, 0f);
            inRef.start();
        } catch (Exception e) {
            stopFadingOutPlayer();
            handleNativeAudioError(nextGen, e.getMessage());
            return;
        }
        syncBackgroundKeepAliveService(true, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, 0, nativeCurrentDurationSec, true);
        String nextCover = next.optString("cover", "");
        scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, true, 0, nativeCurrentDurationSec, !nextCover.isEmpty(), nextCover, nativeCurrentQuality);
        try {
            JSONObject ev = new JSONObject();
            ev.put("trackId", nextTid);
            ev.put("duration", nativeCurrentDurationSec);
            ev.put("crossfade", true);
            emitNativeAudioEvent("autoAdvanced", ev);
        } catch (Exception ignored) {}
        final int totalSteps = Math.max(4, (int) Math.round(Math.max(0.35, fadeDurSec) / 0.025));
        final int[] step = new int[]{0};
        crossfadeTimerTask = new Runnable() {
            @Override
            public void run() {
                if (destroyedFlag || !crossfadeInProgress) return;
                step[0]++;
                double t = Math.min(1.0, (double) step[0] / (double) totalSteps);
                float baseVol = Math.max(0f, Math.min(1.0f, fxLoudnessGain * fxFadeFactor));
                float outV = (float) Math.cos(t * Math.PI * 0.5) * baseVol;
                float inV = (float) Math.sin(t * Math.PI * 0.5) * baseVol;
                synchronized (audioLock) {
                    if (fadingOutPlayer == outRef) {
                        try { outRef.setVolume(outV, outV); } catch (Exception ignored) {}
                    }
                    if (activePlayer == inRef) {
                        try { inRef.setVolume(inV, inV); } catch (Exception ignored) {}
                    }
                }
                if (step[0] < totalSteps) {
                    audioTimerHandler.postDelayed(this, 25L);
                } else {
                    currentAppliedVol = baseVol;
                    stopFadingOutPlayer();
                }
            }
        };
        audioTimerHandler.post(crossfadeTimerTask);
        startAudioTimeTicker();
    }

    private void applyEffectiveVolume(float vol) {
        float clamped = Math.max(0f, Math.min(1.0f, vol));
        currentAppliedVol = clamped;
        synchronized (audioLock) {
            if (activePlayer != null) {
                try { activePlayer.setVolume(clamped, clamped); } catch (Exception ignored) {}
            }
        }
    }

    private void rampNativeVolume(float targetVol, double rampSec) {
        if (audioVolumeRampTask != null) {
            audioTimerHandler.removeCallbacks(audioVolumeRampTask);
            audioVolumeRampTask = null;
        }
        final float clampedTarget = Math.max(0f, Math.min(1.0f, targetVol));
        if (rampSec <= 0.04) {
            applyEffectiveVolume(clampedTarget);
            return;
        }
        final float startVol = currentAppliedVol;
        final int steps = Math.max(2, (int) Math.round(rampSec / 0.025));
        final int[] stepIdx = new int[]{0};
        audioVolumeRampTask = new Runnable() {
            @Override
            public void run() {
                if (destroyedFlag) return;
                stepIdx[0]++;
                float frac = Math.min(1f, (float) stepIdx[0] / (float) steps);
                applyEffectiveVolume(startVol + (clampedTarget - startVol) * frac);
                if (stepIdx[0] < steps) {
                    audioTimerHandler.postDelayed(this, 25L);
                } else {
                    audioVolumeRampTask = null;
                }
            }
        };
        audioTimerHandler.post(audioVolumeRampTask);
    }

    private void startAudioTimeTicker() {
        stopAudioTimeTicker();
        audioTimeTicker = new Runnable() {
            @Override
            public void run() {
                if (destroyedFlag || !nativeAudioActive) return;
                double curSec = 0;
                double durSec = nativeCurrentDurationSec;
                boolean playingNow = false;
                synchronized (audioLock) {
                    if (activePlayer != null && nativeAudioPrepared) {
                        try {
                            playingNow = activePlayer.isPlaying();
                            curSec = Math.max(0, activePlayer.getCurrentPosition()) / 1000.0;
                            int dMs = activePlayer.getDuration();
                            if (dMs > 0) {
                                durSec = dMs / 1000.0;
                                nativeCurrentDurationSec = durSec;
                            }
                        } catch (Exception ignored) {}
                    }
                }
                if (playingNow) {
                    if (!crossfadeInProgress && fxFadeEnabled && fxFadeSecs >= 0.5 && nextCrossfadeReady && nextGaplessPlayer != null && nextUpSpec != null
                        && durSec > fxFadeSecs * 2.0 + 1.5 && (durSec - curSec) <= fxFadeSecs && (durSec - curSec) > 0.12) {
                        beginNativeCrossfade(Math.max(0.35, Math.min(fxFadeSecs, durSec - curSec)));
                        return;
                    }
                    updateAndroidNativeLyricsForTime(curSec, false);
                    try {
                        JSONObject extra = new JSONObject();
                        extra.put("currentTime", curSec);
                        extra.put("duration", durSec);
                        emitNativeAudioEvent("timeupdate", extra);
                    } catch (Exception ignored) {}
                    audioTimerHandler.postDelayed(this, 250L);
                }
            }
        };
        audioTimerHandler.postDelayed(audioTimeTicker, 250L);
    }

    private void stopAudioTimeTicker() {
        if (audioTimeTicker != null) {
            audioTimerHandler.removeCallbacks(audioTimeTicker);
            audioTimeTicker = null;
        }
    }

    private void releaseNextGaplessPlayer() {
        synchronized (audioLock) {
            if (nextGaplessPlayer != null) {
                try {
                    if (activePlayer != null) activePlayer.setNextMediaPlayer(null);
                } catch (Exception ignored) {}
                try { nextGaplessPlayer.release(); } catch (Exception ignored) {}
                nextGaplessPlayer = null;
                nextGaplessArmed = false;
                nextCrossfadeReady = false;
            }
        }
    }

    private void releaseActivePlayerOnly() {
        stopAudioTimeTicker();
        stopFadingOutPlayer();
        if (audioVolumeRampTask != null) {
            audioTimerHandler.removeCallbacks(audioVolumeRampTask);
            audioVolumeRampTask = null;
        }
        releaseHwEqualizer();
        releaseHwReverb();
        synchronized (audioLock) {
            if (activePlayer != null) {
                try { activePlayer.setNextMediaPlayer(null); } catch (Exception ignored) {}
                try { activePlayer.stop(); } catch (Exception ignored) {}
                try { activePlayer.release(); } catch (Exception ignored) {}
                activePlayer = null;
            }
        }
        nativeAudioPrepared = false;
        nativeAudioPlaying = false;
    }

    private void setMediaPlayerDataSource(MediaPlayer mp, String urlStr) throws Exception {
        if (urlStr.startsWith("content://")) {
            mp.setDataSource(getApplicationContext(), Uri.parse(urlStr));
        } else if (urlStr.startsWith("file://")) {
            Uri u = Uri.parse(urlStr);
            String p = u.getPath();
            if (p != null && new File(p).exists()) {
                mp.setDataSource(p);
            } else {
                mp.setDataSource(getApplicationContext(), u);
            }
        } else if (urlStr.startsWith("/")) {
            mp.setDataSource(urlStr);
        } else {
            Map<String, String> headers = new HashMap<>();
            headers.put("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36");
            if (urlStr.contains("qqmusic") || urlStr.contains("qq.com")) {
                headers.put("Referer", "https://y.qq.com/");
            } else if (urlStr.contains("126.net") || urlStr.contains("163.com")) {
                headers.put("Referer", "https://music.163.com/");
            }
            mp.setDataSource(getApplicationContext(), Uri.parse(urlStr), headers);
        }
    }

    private JSONObject extractAudioSpec(String urlStr) {
        JSONObject spec = new JSONObject();
        if (urlStr == null || urlStr.isEmpty() || urlStr.startsWith("http://") || urlStr.startsWith("https://")) {
            return spec;
        }
        MediaExtractor extractor = new MediaExtractor();
        try {
            if (urlStr.startsWith("content://")) {
                extractor.setDataSource(getApplicationContext(), Uri.parse(urlStr), null);
            } else if (urlStr.startsWith("file://")) {
                String p = Uri.parse(urlStr).getPath();
                if (p != null) extractor.setDataSource(p);
            } else if (urlStr.startsWith("/")) {
                extractor.setDataSource(urlStr);
            }
            int tracks = extractor.getTrackCount();
            for (int i = 0; i < tracks; i++) {
                MediaFormat fmt = extractor.getTrackFormat(i);
                String mime = fmt.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    String codec = mime.substring(6).toUpperCase(Locale.ROOT);
                    if (codec.contains("MPEG")) codec = "MP3";
                    else if (codec.contains("MP4A") || codec.contains("AAC")) codec = "AAC";
                    else if (codec.contains("FLAC")) codec = "FLAC";
                    else if (codec.contains("RAW") || codec.contains("PCM")) codec = "WAV";
                    else if (codec.contains("VORBIS") || codec.contains("OPUS")) codec = "OGG";
                    spec.put("codec", codec);
                    if (fmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                        spec.put("sampleRate", fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE));
                    }
                    if (fmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                        spec.put("channels", fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT));
                    }
                    if (fmt.containsKey(MediaFormat.KEY_BIT_RATE)) {
                        spec.put("bitrate", fmt.getInteger(MediaFormat.KEY_BIT_RATE));
                    }
                    if (Build.VERSION.SDK_INT >= 24 && fmt.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                        int enc = fmt.getInteger(MediaFormat.KEY_PCM_ENCODING);
                        int bits = (enc == android.media.AudioFormat.ENCODING_PCM_FLOAT) ? 32
                            : (Build.VERSION.SDK_INT >= 31 && enc == android.media.AudioFormat.ENCODING_PCM_24BIT_PACKED) ? 24
                            : (Build.VERSION.SDK_INT >= 31 && enc == android.media.AudioFormat.ENCODING_PCM_32BIT) ? 32
                            : 16;
                        spec.put("bitDepth", bits);
                    }
                    break;
                }
            }
        } catch (Exception ignored) {
        } finally {
            try { extractor.release(); } catch (Exception ignored) {}
        }
        return spec;
    }

    private void armNextGaplessIfPossible() {
        releaseNextGaplessPlayer();
        final boolean wantCrossfade = fxFadeEnabled && fxFadeSecs >= 0.5;
        if ((!gaplessEnabled && !wantCrossfade) || !nativeAudioActive || !nativeAudioPrepared || nextUpSpec == null) return;
        final JSONObject spec = nextUpSpec;
        final String nextUrl = spec.optString("url", "");
        final String forTid = spec.optString("forTrackId", "");
        final String nextTid = spec.optString("trackId", "");
        if (nextUrl.isEmpty() || nextTid.isEmpty()) return;
        if (!forTid.isEmpty() && !nativeCurrentTrackId.isEmpty() && !forTid.equals(nativeCurrentTrackId)) return;
        // Gapless / Crossfade pre-arm works on local files
        if (nextUrl.startsWith("http://") || nextUrl.startsWith("https://")) return;
        final int myGen = audioLoadGeneration;
        gaplessExecutor.execute(() -> {
            if (destroyedFlag || myGen != audioLoadGeneration) return;
            MediaPlayer np = new MediaPlayer();
            try {
                np.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build());
                setMediaPlayerDataSource(np, nextUrl);
                np.prepare();
                runOnUiThread(() -> {
                    synchronized (audioLock) {
                        if (destroyedFlag || myGen != audioLoadGeneration || activePlayer == null || !nativeAudioPrepared) {
                            try { np.release(); } catch (Exception ignored) {}
                            return;
                        }
                        try {
                            if (fxFadeEnabled && fxFadeSecs >= 0.5) {
                                np.setVolume(0f, 0f);
                                nextGaplessPlayer = np;
                                nextGaplessArmed = false;
                                nextCrossfadeReady = true;
                            } else {
                                float vol = Math.max(0f, Math.min(1.0f, fxLoudnessGain * fxFadeFactor));
                                np.setVolume(vol, vol);
                                activePlayer.setNextMediaPlayer(np);
                                nextGaplessPlayer = np;
                                nextGaplessArmed = true;
                                nextCrossfadeReady = false;
                            }
                        } catch (Exception e) {
                            try { np.release(); } catch (Exception ignored) {}
                        }
                    }
                });
            } catch (Exception e) {
                try { np.release(); } catch (Exception ignored) {}
            }
        });
    }

    private void handleNativeTrackCompleted(int gen) {
        if (destroyedFlag || gen != audioLoadGeneration) return;
        MediaPlayer promoted = null;
        JSONObject next = nextUpSpec;
        synchronized (audioLock) {
            if (nextGaplessArmed && nextGaplessPlayer != null && next != null) {
                promoted = nextGaplessPlayer;
                nextGaplessPlayer = null;
                nextGaplessArmed = false;
                if (activePlayer != null) {
                    try { activePlayer.release(); } catch (Exception ignored) {}
                }
                activePlayer = promoted;
            }
        }
        if (promoted != null && next != null) {
            final String nextTid = next.optString("trackId", "");
            final String forTid = next.optString("forTrackId", "");
            if (!forTid.equals(nextTid)) nextUpSpec = null;
            nativeCurrentTrackId = nextTid;
            nativeCurrentTitle = next.optString("title", "FENG MUSIC");
            nativeCurrentArtist = next.optString("artist", "");
            nativeCurrentAlbum = next.optString("album", "");
            nativeCurrentQuality = next.optString("qualityBadge", "LOSSLESS");
            nativeAudioPrepared = true;
            nativeAudioPlaying = true;
            setAndroidNativeLyrics(next.optJSONArray("lyrics"), next.optDouble("lyricOffset", 0.0));
            int dMs = 0;
            try { dMs = promoted.getDuration(); } catch (Exception ignored) {}
            nativeCurrentDurationSec = dMs > 0 ? (dMs / 1000.0) : next.optDouble("duration", 0.0);
            attachAndApplyHwEqualizer(promoted);
            attachAndApplyHwReverb(promoted);
            final int nextGen = ++audioLoadGeneration;
            promoted.setOnCompletionListener(mp -> runOnUiThread(() -> handleNativeTrackCompleted(nextGen)));
            promoted.setOnErrorListener((mp, what, extra) -> {
                runOnUiThread(() -> handleNativeAudioError(nextGen, "音频解码错误 (" + what + ")"));
                return true;
            });
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && Math.abs(nativePlaybackRate - 1.0f) > 0.01f) {
                    PlaybackParams pp = promoted.getPlaybackParams();
                    pp.setSpeed(Math.max(0.25f, Math.min(2.0f, nativePlaybackRate)));
                    promoted.setPlaybackParams(pp);
                }
            } catch (Exception ignored) {}
            startAudioTimeTicker();
            syncBackgroundKeepAliveService(true, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, 0, nativeCurrentDurationSec, true);
            String nextCover = next.optString("cover", "");
            scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, true, 0, nativeCurrentDurationSec, !nextCover.isEmpty(), nextCover, nativeCurrentQuality);
            try {
                JSONObject ev = new JSONObject();
                ev.put("trackId", nextTid);
                ev.put("duration", nativeCurrentDurationSec);
                emitNativeAudioEvent("autoAdvanced", ev);
            } catch (Exception ignored) {}
            return;
        }
        // Fallback: if nextUpSpec is set (e.g. online stream), load it natively in background
        if (next != null && !next.optString("url", "").isEmpty()) {
            String nextTid = next.optString("trackId", "");
            String forTid = next.optString("forTrackId", "");
            if (forTid.isEmpty() || nativeCurrentTrackId.isEmpty() || forTid.equals(nativeCurrentTrackId)) {
                if (!forTid.equals(nextTid)) nextUpSpec = null;
                loadNativeAudioFromPayload(next, true);
                return;
            }
        }
        nativeAudioPlaying = false;
        stopAudioTimeTicker();
        syncBackgroundKeepAliveService(false, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, nativeCurrentDurationSec, nativeCurrentDurationSec, true);
        emitNativeAudioEvent("ended", new JSONObject());
    }

    private void handleNativeAudioError(int gen, String msg) {
        if (destroyedFlag || gen != audioLoadGeneration) return;
        nativeAudioPlaying = false;
        nativeAudioPrepared = false;
        boolean wasAutoAdv = nativeLoadingAutoAdvance;
        nativeLoadingAutoAdvance = false;
        stopAudioTimeTicker();
        try {
            JSONObject ev = new JSONObject();
            ev.put("trackId", nativeCurrentTrackId);
            ev.put("isAutoAdvance", wasAutoAdv);
            ev.put("message", msg != null ? msg : "音频播放失败");
            emitNativeAudioEvent("error", ev);
        } catch (Exception ignored) {}
    }

    private void loadNativeAudioFromPayload(JSONObject body, boolean isAutoAdvance) {
        final String rawUrl = body.optString("url", "");
        if (rawUrl.isEmpty()) return;
        final int myGen = ++audioLoadGeneration;
        releaseNextGaplessPlayer();
        releaseActivePlayerOnly();

        nativeAudioActive = true;
        nativeLoadingAutoAdvance = isAutoAdvance;
        nativeCurrentTrackId = body.optString("trackId", "");
        nativeCurrentTitle = body.optString("title", "FENG MUSIC");
        nativeCurrentArtist = body.optString("artist", "");
        nativeCurrentAlbum = body.optString("album", "");
        nativeCurrentQuality = body.optString("qualityBadge", "LOSSLESS");
        setAndroidNativeLyrics(body.optJSONArray("lyrics"), body.optDouble("lyricOffset", 0.0));
        nativePlaybackRate = (float) Math.max(0.25, Math.min(2.0, body.optDouble("rate", 1.0)));
        nativePendingResumeMs = isAutoAdvance ? 0 : (int) Math.max(0, Math.round(body.optDouble("resumeTime", 0.0) * 1000.0));
        nativeAudioAutoPlay = isAutoAdvance || body.optBoolean("autoPlay", false);
        nativeCurrentDurationSec = Math.max(0.0, body.optDouble("duration", 0.0));
        if (body.has("eqEnabled")) fxEqEnabled = body.optBoolean("eqEnabled", false);
        JSONArray eqArr = body.optJSONArray("eqGains");
        if (eqArr != null && eqArr.length() == 5) {
            for (int i = 0; i < 5; i++) {
                fxEqGains[i] = (float) Math.max(-12.0, Math.min(12.0, eqArr.optDouble(i, 0.0)));
            }
        }
        if (body.has("loudnessGain")) fxLoudnessGain = (float) Math.max(0.25, Math.min(2.0, body.optDouble("loudnessGain", 1.0)));
        if (body.has("gaplessEnabled")) gaplessEnabled = body.optBoolean("gaplessEnabled", true);
        if (body.has("reverbPreset")) fxReverbPreset = body.optString("reverbPreset", "off");
        if (body.has("fadeEnabled")) fxFadeEnabled = body.optBoolean("fadeEnabled", false);
        if (body.has("fadeSecs")) fxFadeSecs = Math.max(0.0, Math.min(8.0, body.optDouble("fadeSecs", 0.0)));

        final String effectiveUrl = rawUrl;
        final String coverStr = body.optString("cover", "");

        MediaPlayer mp = new MediaPlayer();
        try {
            mp.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build());
            mp.setOnPreparedListener(player -> runOnUiThread(() -> {
                if (destroyedFlag || myGen != audioLoadGeneration) {
                    try { player.release(); } catch (Exception ignored) {}
                    return;
                }
                nativeAudioPrepared = true;
                int dMs = 0;
                try { dMs = player.getDuration(); } catch (Exception ignored) {}
                if (dMs > 0) nativeCurrentDurationSec = dMs / 1000.0;
                if (nativePendingResumeMs > 0 && dMs > 1000 && nativePendingResumeMs < dMs - 800) {
                    try { player.seekTo(nativePendingResumeMs); } catch (Exception ignored) {}
                }
                attachAndApplyHwEqualizer(player);
                attachAndApplyHwReverb(player);
                applyEffectiveVolume(Math.max(0f, Math.min(1.0f, fxLoudnessGain * fxFadeFactor)));
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && Math.abs(nativePlaybackRate - 1.0f) > 0.01f) {
                        PlaybackParams pp = player.getPlaybackParams();
                        pp.setSpeed(nativePlaybackRate);
                        player.setPlaybackParams(pp);
                    }
                } catch (Exception ignored) {}
                if (nativeAudioAutoPlay) {
                    requestAudioFocus();
                    try {
                        player.start();
                        nativeAudioPlaying = true;
                        startAudioTimeTicker();
                    } catch (Exception e) {
                        handleNativeAudioError(myGen, e.getMessage());
                        return;
                    }
                } else {
                    nativeAudioPlaying = false;
                }
                // Extract real audio spec in background
                final String specUrl = effectiveUrl;
                coverExecutor.execute(() -> {
                    JSONObject specObj = extractAudioSpec(specUrl);
                    if (specObj.length() > 0 && myGen == audioLoadGeneration) {
                        try {
                            specObj.put("trackId", nativeCurrentTrackId);
                            emitNativeAudioEvent("audiospec", specObj);
                        } catch (Exception ignored) {}
                    }
                });
                syncBackgroundKeepAliveService(nativeAudioPlaying, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, nativePendingResumeMs / 1000.0, nativeCurrentDurationSec, true);
                scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, nativeAudioPlaying, nativePendingResumeMs / 1000.0, nativeCurrentDurationSec, !coverStr.isEmpty(), coverStr, nativeCurrentQuality);
                try {
                    nativeLoadingAutoAdvance = false;
                    JSONObject metaEv = new JSONObject();
                    metaEv.put("duration", nativeCurrentDurationSec);
                    if (isAutoAdvance) {
                        metaEv.put("trackId", nativeCurrentTrackId);
                        metaEv.put("isPlaying", nativeAudioPlaying);
                        emitNativeAudioEvent("autoAdvanced", metaEv);
                    } else {
                        emitNativeAudioEvent("loadedmetadata", metaEv);
                        if (nativeAudioPlaying) {
                            JSONObject playEv = new JSONObject();
                            playEv.put("trackId", nativeCurrentTrackId);
                            emitNativeAudioEvent("play", playEv);
                            emitNativeAudioEvent("playing", playEv);
                        }
                    }
                } catch (Exception ignored) {}
                armNextGaplessIfPossible();
            }));
            mp.setOnCompletionListener(player -> runOnUiThread(() -> handleNativeTrackCompleted(myGen)));
            mp.setOnErrorListener((player, what, extra) -> {
                runOnUiThread(() -> handleNativeAudioError(myGen, "音频播放失败 (" + what + "/" + extra + ")"));
                return true;
            });
            setMediaPlayerDataSource(mp, effectiveUrl);
            synchronized (audioLock) {
                activePlayer = mp;
            }
            mp.prepareAsync();
        } catch (Exception e) {
            try { mp.release(); } catch (Exception ignored) {}
            handleNativeAudioError(myGen, e.getMessage());
        }
    }

    private void pauseNativeAudioInternal(boolean emitToWeb) {
        nativeAudioAutoPlay = false;
        stopFadingOutPlayer();
        double curSec = 0;
        synchronized (audioLock) {
            if (activePlayer != null && nativeAudioPrepared) {
                try {
                    if (activePlayer.isPlaying()) activePlayer.pause();
                    curSec = Math.max(0, activePlayer.getCurrentPosition()) / 1000.0;
                } catch (Exception ignored) {}
            }
        }
        nativeAudioPlaying = false;
        stopAudioTimeTicker();
        syncBackgroundKeepAliveService(false, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, curSec, nativeCurrentDurationSec, true);
        scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, false, curSec, nativeCurrentDurationSec, false, null, nativeCurrentQuality);
        if (emitToWeb) emitNativeAudioEvent("pause", new JSONObject());
    }

    private void resumeNativeAudioInternal(boolean emitToWeb) {
        nativeAudioAutoPlay = true;
        double curSec = 0;
        boolean started = false;
        synchronized (audioLock) {
            if (activePlayer != null && nativeAudioPrepared) {
                try {
                    requestAudioFocus();
                    activePlayer.start();
                    started = true;
                    curSec = Math.max(0, activePlayer.getCurrentPosition()) / 1000.0;
                } catch (Exception ignored) {}
            }
        }
        if (started) {
            nativeAudioPlaying = true;
            startAudioTimeTicker();
            syncBackgroundKeepAliveService(true, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, curSec, nativeCurrentDurationSec, true);
            scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, true, curSec, nativeCurrentDurationSec, false, null, nativeCurrentQuality);
            if (emitToWeb) emitNativeAudioEvent("play", new JSONObject());
        }
    }

    private void seekNativeAudioInternal(double targetSec, boolean emitToWeb) {
        stopFadingOutPlayer();
        int ms = (int) Math.max(0, Math.round(targetSec * 1000.0));
        synchronized (audioLock) {
            if (activePlayer != null && nativeAudioPrepared) {
                try { activePlayer.seekTo(ms); } catch (Exception ignored) {}
            }
        }
        syncBackgroundKeepAliveService(nativeAudioPlaying, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, targetSec, nativeCurrentDurationSec, false);
        if (emitToWeb) {
            try {
                JSONObject ev = new JSONObject();
                ev.put("currentTime", targetSec);
                ev.put("duration", nativeCurrentDurationSec);
                emitNativeAudioEvent("timeupdate", ev);
            } catch (Exception ignored) {}
        }
    }

    private void handleWidgetIntent(Intent intent) {
        if (intent == null) return;
        if ("nowplaying".equals(intent.getStringExtra(EXTRA_WIDGET_OPEN))) {
            pendingOpenNowPlaying = true;
            intent.removeExtra(EXTRA_WIDGET_OPEN);
            flushPendingOpenNowPlaying();
        }
        Uri data = intent.getData();
        if (data != null && "fengmusic".equalsIgnoreCase(data.getScheme())) {
            String host = data.getHost() != null ? data.getHost().toLowerCase(Locale.ROOT) : "";
            if (host.isEmpty() || "nowplaying".equals(host)) {
                pendingOpenNowPlaying = true;
                flushPendingOpenNowPlaying();
            }
        }
    }

    private void setAndroidNativeLyrics(JSONArray arr, double offsetSec) {
        synchronized (nativeLyricsList) {
            nativeLyricsList.clear();
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o == null) continue;
                    double t = o.optDouble("t", -1.0);
                    String txt = o.optString("text", "").trim();
                    if (t >= 0 && !txt.isEmpty()) {
                        nativeLyricsList.add(new TimedLyricItem(t, txt));
                    }
                }
            }
            Collections.sort(nativeLyricsList, (a, b) -> Double.compare(a.t, b.t));
        }
        nativeLyricOffsetSec = offsetSec;
        activeNativeLyricIdx = -1;
        if (androidOverlayLyricsEnabled) {
            updateAndroidOverlayText(nativeCurrentTitle, nativeCurrentArtist);
        }
    }

    private void updateAndroidNativeLyricsForTime(double curSec, boolean force) {
        if (!androidOverlayLyricsEnabled) return;
        String mainLine = "";
        String subLine = "";
        synchronized (nativeLyricsList) {
            if (nativeLyricsList.isEmpty()) return;
            double eff = curSec + nativeLyricOffsetSec;
            int idx = -1;
            for (int i = 0; i < nativeLyricsList.size(); i++) {
                if (eff >= nativeLyricsList.get(i).t) idx = i;
                else break;
            }
            int target = Math.max(0, idx);
            if (!force && target == activeNativeLyricIdx) return;
            activeNativeLyricIdx = target;
            mainLine = nativeLyricsList.get(target).text;
            subLine = (target + 1 < nativeLyricsList.size()) ? nativeLyricsList.get(target + 1).text : nativeCurrentTitle;
        }
        updateAndroidOverlayText(mainLine, subLine);
    }

    private void setAndroidOverlayLyricsEnabled(boolean enabled, boolean requestPermissionIfNeeded) {
        androidOverlayLyricsEnabled = enabled;
        if (!enabled) {
            pendingOverlayAfterGrant = false;
            removeAndroidOverlayLyrics();
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            pendingOverlayAfterGrant = true;
            if (requestPermissionIfNeeded) {
                try {
                    Toast.makeText(this, "请授予悬浮窗权限以启用桌面悬浮歌词", Toast.LENGTH_LONG).show();
                    Intent permIntent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()));
                    startActivity(permIntent);
                } catch (Exception ignored) {}
            }
            return;
        }
        pendingOverlayAfterGrant = false;
        ensureAndroidOverlayLyricsView();
        updateAndroidOverlayText(
            currentOverlayLyricMain.isEmpty() ? nativeCurrentTitle : currentOverlayLyricMain,
            currentOverlayLyricSub.isEmpty() ? nativeCurrentArtist : currentOverlayLyricSub
        );
    }

    private void ensureAndroidOverlayLyricsView() {
        if (overlayLyricView != null || destroyedFlag) return;
        try {
            WindowManager wm = (WindowManager) getSystemService(WINDOW_SERVICE);
            if (wm == null) return;
            float dp = getResources().getDisplayMetrics().density;
            LinearLayout box = new LinearLayout(this);
            box.setOrientation(LinearLayout.VERTICAL);
            int padH = Math.round(16 * dp);
            int padV = Math.round(9 * dp);
            box.setPadding(padH, padV, padH, padV);
            GradientDrawable bg = new GradientDrawable();
            bg.setColor(0xD20B101C);
            bg.setCornerRadius(22 * dp);
            bg.setStroke(Math.max(1, Math.round(1 * dp)), 0x44BAE6FD);
            box.setBackground(bg);

            TextView tvMain = new TextView(this);
            tvMain.setTextColor(Color.WHITE);
            tvMain.setTextSize(14f);
            tvMain.setMaxLines(1);
            tvMain.setEllipsize(android.text.TextUtils.TruncateAt.END);
            tvMain.setGravity(Gravity.CENTER_HORIZONTAL);
            tvMain.setText(nativeCurrentTitle);

            TextView tvSub = new TextView(this);
            tvSub.setTextColor(0xB8BAE6FD);
            tvSub.setTextSize(11f);
            tvSub.setMaxLines(1);
            tvSub.setEllipsize(android.text.TextUtils.TruncateAt.END);
            tvSub.setGravity(Gravity.CENTER_HORIZONTAL);
            tvSub.setText(nativeCurrentArtist);

            box.addView(tvMain);
            box.addView(tvSub);

            int overlayType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                Math.round(Math.min(getResources().getDisplayMetrics().widthPixels * 0.86f, 360 * dp)),
                WindowManager.LayoutParams.WRAP_CONTENT,
                overlayType,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.TRANSLUCENT
            );
            lp.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
            lp.x = 0;
            lp.y = Math.round(78 * dp);

            final int[] downPos = new int[2];
            final float[] downTouch = new float[2];
            final long[] lastTapMs = new long[]{0L};
            box.setOnTouchListener((v, ev) -> {
                int act = ev.getActionMasked();
                if (act == MotionEvent.ACTION_DOWN) {
                    downPos[0] = lp.x;
                    downPos[1] = lp.y;
                    downTouch[0] = ev.getRawX();
                    downTouch[1] = ev.getRawY();
                    return true;
                } else if (act == MotionEvent.ACTION_MOVE) {
                    lp.x = downPos[0] + Math.round(ev.getRawX() - downTouch[0]);
                    lp.y = downPos[1] + Math.round(ev.getRawY() - downTouch[1]);
                    try { wm.updateViewLayout(box, lp); } catch (Exception ignored) {}
                    return true;
                } else if (act == MotionEvent.ACTION_UP) {
                    float dist = Math.abs(ev.getRawX() - downTouch[0]) + Math.abs(ev.getRawY() - downTouch[1]);
                    if (dist < 14 * dp) {
                        long nowMs = System.currentTimeMillis();
                        if (nowMs - lastTapMs[0] < 320L) {
                            setAndroidOverlayLyricsEnabled(false, false);
                            lastTapMs[0] = 0L;
                        } else {
                            lastTapMs[0] = nowMs;
                        }
                    }
                    return true;
                }
                return false;
            });

            wm.addView(box, lp);
            overlayLyricView = box;
            overlayLyricMainTv = tvMain;
            overlayLyricSubTv = tvSub;
            overlayLyricParams = lp;
        } catch (Throwable ignored) {}
    }

    private void updateAndroidOverlayText(String mainLine, String subLine) {
        currentOverlayLyricMain = mainLine != null ? mainLine : "";
        currentOverlayLyricSub = subLine != null ? subLine : "";
        if (!androidOverlayLyricsEnabled || overlayLyricMainTv == null) return;
        runOnUiThread(() -> {
            if (overlayLyricMainTv != null) {
                overlayLyricMainTv.setText(currentOverlayLyricMain.isEmpty() ? nativeCurrentTitle : currentOverlayLyricMain);
            }
            if (overlayLyricSubTv != null) {
                overlayLyricSubTv.setText(currentOverlayLyricSub);
                overlayLyricSubTv.setVisibility(currentOverlayLyricSub.isEmpty() ? View.GONE : View.VISIBLE);
            }
        });
    }

    private void removeAndroidOverlayLyrics() {
        View v = overlayLyricView;
        overlayLyricView = null;
        overlayLyricMainTv = null;
        overlayLyricSubTv = null;
        overlayLyricParams = null;
        if (v != null) {
            try {
                WindowManager wm = (WindowManager) getSystemService(WINDOW_SERVICE);
                if (wm != null) wm.removeViewImmediate(v);
            } catch (Throwable ignored) {}
        }
    }

    private void flushPendingOpenNowPlaying() {
        if (!pendingOpenNowPlaying || destroyedFlag || getBridge() == null) return;
        WebView wv = getBridge().getWebView();
        if (wv == null) return;
        wv.postDelayed(() -> {
            if (!pendingOpenNowPlaying || destroyedFlag) return;
            wv.evaluateJavascript(
                "(function(){ if (typeof window.__fengOpenNowPlaying === 'function') { window.__fengOpenNowPlaying(); return 'ok'; } return 'wait'; })()",
                val -> {
                    if (val != null && val.contains("ok")) {
                        pendingOpenNowPlaying = false;
                    }
                }
            );
        }, 180);
    }

    private volatile String lastWidgetCoverDigest = "";

    private void scheduleWidgetSync(String title, String artist, String album, boolean isPlaying, double elapsed, double duration, boolean coverChanged, String coverDataUrl, String qualityBadge) {
        if (pendingWidgetSyncRunnable != null) {
            widgetSyncHandler.removeCallbacks(pendingWidgetSyncRunnable);
        }
        final String qBadge = (qualityBadge != null && !qualityBadge.isEmpty()) ? qualityBadge : "LOSSLESS";
        pendingWidgetSyncRunnable = () -> {
            if (destroyedFlag) return;
            coverExecutor.execute(() -> {
                try {
                    File coverFile = new File(getFilesDir(), WIDGET_COVER_FILE);
                    if (coverChanged) {
                        if (coverDataUrl != null && !coverDataUrl.isEmpty()) {
                            String b64 = coverDataUrl;
                            int comma = b64.indexOf(',');
                            if (comma >= 0) b64 = b64.substring(comma + 1);
                            byte[] decoded = Base64.decode(b64, Base64.DEFAULT);
                            if (decoded != null && decoded.length > 0) {
                                String digest = decoded.length + ":" + java.util.Arrays.hashCode(decoded);
                                if (!coverFile.exists() || !digest.equals(lastWidgetCoverDigest)) {
                                    try (FileOutputStream fos = new FileOutputStream(coverFile, false)) {
                                        fos.write(decoded);
                                        fos.flush();
                                    }
                                    lastWidgetCoverDigest = digest;
                                    FengWidgetProvider.invalidateCoverCache();
                                }
                            } else {
                                if (coverFile.exists()) coverFile.delete();
                                lastWidgetCoverDigest = "";
                                FengWidgetProvider.invalidateCoverCache();
                            }
                        } else {
                            if (coverFile.exists()) coverFile.delete();
                            lastWidgetCoverDigest = "";
                            FengWidgetProvider.invalidateCoverCache();
                        }
                    }
                    SharedPreferences sp = getSharedPreferences(WIDGET_PREF_NAME, MODE_PRIVATE);
                    sp.edit()
                        .putBoolean("w_has_data", title != null && !title.isEmpty())
                        .putString("w_title", title == null ? "" : title)
                        .putString("w_artist", artist == null ? "" : artist)
                        .putString("w_album", album == null ? "" : album)
                        .putString("w_quality", qBadge)
                        .putBoolean("w_playing", isPlaying)
                        .putFloat("w_elapsed", (float) Math.max(0.0, elapsed))
                        .putFloat("w_duration", (float) Math.max(0.0, duration))
                        .apply();
                    FengWidgetProvider.refreshAll(getApplicationContext());
                } catch (Exception ignored) {
                }
            });
        };
        widgetSyncHandler.postDelayed(pendingWidgetSyncRunnable, 180);
    }

    private volatile int lastInsetTopPx = 0;
    private volatile int lastInsetBottomPx = 0;
    private volatile int lastInsetLeftPx = 0;
    private volatile int lastInsetRightPx = 0;

    private int adjustBottomInsetDp(int bottomDp) {
        if (Build.MANUFACTURER != null && "samsung".equalsIgnoreCase(Build.MANUFACTURER.trim())) {
            return bottomDp + SAMSUNG_BOTTOM_INSET_EXTRA_DP;
        }
        return bottomDp;
    }

    private void refreshInsetsFromRoot() {
        try {
            View decorView = getWindow().getDecorView();
            WindowInsetsCompat rootInsets = ViewCompat.getRootWindowInsets(decorView);
            if (rootInsets != null) {
                Insets bars = rootInsets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                float density = getResources().getDisplayMetrics().density;
                if (density <= 0f) density = 1f;
                lastInsetTopPx = Math.round(bars.top / density);
                lastInsetBottomPx = adjustBottomInsetDp(Math.round(bars.bottom / density));
                lastInsetLeftPx = Math.round(bars.left / density);
                lastInsetRightPx = Math.round(bars.right / density);
            }
        } catch (Exception ignored) {}
    }

    private void pushSystemInsetsToWeb() {
        if (destroyedFlag) return;
        runOnUiThread(() -> {
            refreshInsetsFromRoot();
            final int top = lastInsetTopPx;
            final int bottom = lastInsetBottomPx;
            final int left = lastInsetLeftPx;
            final int right = lastInsetRightPx;
            final String js = "window.__fengSetSystemInsets && window.__fengSetSystemInsets(" + top + "," + bottom + "," + left + "," + right + ");";
            try {
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().evaluateJavascript(js, null);
                }
            } catch (Exception ignored) {}
        });
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().clearFlags(
            WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS
            | WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION
        );
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) {
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
        }
        WindowInsetsControllerCompat insetsController =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (insetsController != null) {
            insetsController.setAppearanceLightStatusBars(false);
            insetsController.setAppearanceLightNavigationBars(false);
        }
        View decorView = getWindow().getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decorView, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            float density = getResources().getDisplayMetrics().density;
            if (density <= 0f) density = 1f;
            lastInsetTopPx = Math.round(bars.top / density);
            lastInsetBottomPx = adjustBottomInsetDp(Math.round(bars.bottom / density));
            lastInsetLeftPx = Math.round(bars.left / density);
            lastInsetRightPx = Math.round(bars.right / density);
            pushSystemInsetsToWeb();
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(decorView);

        folderPickerLauncher = registerForActivityResult(
            new ActivityResultContracts.OpenDocumentTree(),
            this::onFolderPicked
        );

        audioFilesLauncher = registerForActivityResult(
            new ActivityResultContracts.OpenMultipleDocuments(),
            this::onAudioFilesPicked
        );

        mediaPermissionLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestPermission(),
            granted -> {
                if (Boolean.TRUE.equals(granted)) {
                    runMediaStoreScan();
                } else {
                    dispatchStringToWeb("__fengFolderPickerStatus", "未获得媒体权限，无法扫描本机音乐库");
                }
            }
        );

        notifPermissionLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestPermission(),
            granted -> {}
        );

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                final WebView wv = (getBridge() != null) ? getBridge().getWebView() : null;
                if (wv != null && !destroyedFlag) {
                    wv.evaluateJavascript(
                        "(function(){try{return !!(window.__fengHandleBackGesture && window.__fengHandleBackGesture());}catch(e){return false;}})();",
                        value -> {
                            if ("true".equals(value)) {
                                return;
                            }
                            if (webIsPlaying || nativeAudioPlaying) {
                                moveTaskToBack(true);
                            } else {
                                setEnabled(false);
                                getOnBackPressedDispatcher().onBackPressed();
                                setEnabled(true);
                            }
                        }
                    );
                    return;
                }
                if (webIsPlaying || nativeAudioPlaying) {
                    moveTaskToBack(true);
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });

        widgetHost = new WeakReference<>(this);
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView wv = getBridge().getWebView();
            wv.setBackgroundColor(Color.parseColor("#090b10"));
            wv.addJavascriptInterface(new FengFolderJsBridge(), "FengAndroidBridge");
            wv.setVerticalScrollBarEnabled(false);
        }
        handleWidgetIntent(getIntent());
        invokeOptionalAuthReturnIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (invokeOptionalAuthReturnIntent(intent)) return;
        handleWidgetIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        activityInForeground = true;
        if (pendingOverlayAfterGrant && androidOverlayLyricsEnabled) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
                pendingOverlayAfterGrant = false;
                ensureAndroidOverlayLyricsView();
                updateAndroidOverlayText(currentOverlayLyricMain, currentOverlayLyricSub);
            }
        }
        pushSystemInsetsToWeb();
        getWindow().getDecorView().postDelayed(this::pushSystemInsetsToWeb, 500);
        getWindow().getDecorView().postDelayed(this::pushSystemInsetsToWeb, 1200);
        if (getBridge() != null && getBridge().getWebView() != null && !destroyedFlag) {
            final WebView wv = getBridge().getWebView();
            wv.post(() -> {
                if (!destroyedFlag && wv.isAttachedToWindow()) {
                    wv.evaluateJavascript("window.__fengAppForegroundResume && window.__fengAppForegroundResume()", null);
                }
            });
        }
    }

    @Override
    public void onPause() {
        super.onPause();
        activityInForeground = false;
        // Native MediaPlayer plays independently in background; only keep WebView alive if web-only audio is active
        if ((!nativeAudioActive && webIsPlaying) && getBridge() != null && getBridge().getWebView() != null) {
            try {
                WebView wv = getBridge().getWebView();
                wv.onResume();
                wv.resumeTimers();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onDestroy() {
        removeAndroidOverlayLyrics();
        stopFadingOutPlayer();
        releaseNextGaplessPlayer();
        releaseActivePlayerOnly();
        abandonAudioFocus();
        try {
            getApplicationContext().stopService(new Intent(getApplicationContext(), FengMediaKeepAliveService.class));
        } catch (Exception ignored) {}
        destroyedFlag = true;
        widgetSyncHandler.removeCallbacksAndMessages(null);
        audioTimerHandler.removeCallbacksAndMessages(null);
        MainActivity current = widgetHost != null ? widgetHost.get() : null;
        if (current == this) {
            widgetHost = new WeakReference<>(null);
        }
        scanExecutor.shutdownNow();
        coverExecutor.shutdownNow();
        gaplessExecutor.shutdownNow();
        super.onDestroy();
    }

    private class FengFolderJsBridge {
        @JavascriptInterface
        public void performHaptic(String kind) {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || getBridge() == null) return;
                WebView view = getBridge().getWebView();
                if (view == null || !view.isShown() || !view.hasWindowFocus()) return;
                int effect = "selection".equals(kind) ? android.view.HapticFeedbackConstants.CLOCK_TICK
                        : "impact".equals(kind) ? android.view.HapticFeedbackConstants.LONG_PRESS
                        : android.view.HapticFeedbackConstants.KEYBOARD_TAP;
                view.performHapticFeedback(effect);
            });
        }

        @JavascriptInterface
        public void setOrientationMode(String mode) {
            runOnUiThread(() -> {
                try {
                    if ("portrait".equals(mode)) {
                        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                    } else if ("landscape".equals(mode)) {
                        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                    } else {
                        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                    }
                } catch (Exception ignored) {}
            });
        }

        // Let WebView commit the player's DOM and decoded artwork before the slide.
        // Only the numeric request ID crosses back to JavaScript.
        @JavascriptInterface
        public void awaitPlayerPaint(int sequence) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || getBridge() == null) return;
                WebView view = getBridge().getWebView();
                if (view == null || !view.isAttachedToWindow()) return;
                view.postVisualStateCallback(sequence, new WebView.VisualStateCallback() {
                    @Override
                    public void onComplete(long requestId) {
                        view.postOnAnimation(() -> {
                            if (!isDestroyed() && view.isAttachedToWindow()) {
                                view.evaluateJavascript("window.__fengPlayerPaintReady && window.__fengPlayerPaintReady(" + requestId + ")", null);
                            }
                        });
                    }
                });
            });
        }

        @JavascriptInterface
        public void setStatusBarHidden(boolean hidden) {
            runOnUiThread(() -> {
                try {
                    WindowInsetsControllerCompat ic =
                        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
                    if (ic != null) {
                        if (hidden) {
                            ic.setSystemBarsBehavior(
                                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                            );
                            ic.hide(WindowInsetsCompat.Type.statusBars());
                        } else {
                            ic.show(WindowInsetsCompat.Type.statusBars());
                        }
                    }
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void postAudioMessage(String jsonStr) {
            if (jsonStr == null || jsonStr.isEmpty()) return;
            runOnUiThread(() -> {
                try {
                    JSONObject msg = new JSONObject(jsonStr);
                    String action = msg.optString("action", "");
                    if ("load".equals(action)) {
                        loadNativeAudioFromPayload(msg, false);
                    } else if ("play".equals(action)) {
                        resumeNativeAudioInternal(false);
                    } else if ("pause".equals(action)) {
                        pauseNativeAudioInternal(false);
                    } else if ("seek".equals(action)) {
                        seekNativeAudioInternal(msg.optDouble("time", 0.0), false);
                    } else if ("rate".equals(action)) {
                        nativePlaybackRate = (float) Math.max(0.25, Math.min(2.0, msg.optDouble("rate", 1.0)));
                        synchronized (audioLock) {
                            if (activePlayer != null && nativeAudioPrepared && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                                try {
                                    boolean wasPlaying = activePlayer.isPlaying();
                                    PlaybackParams pp = activePlayer.getPlaybackParams();
                                    pp.setSpeed(nativePlaybackRate);
                                    activePlayer.setPlaybackParams(pp);
                                    if (!wasPlaying && activePlayer.isPlaying()) activePlayer.pause();
                                } catch (Exception ignored) {}
                            }
                        }
                    } else if ("setAudioFx".equals(action)) {
                        if (msg.has("eqEnabled")) fxEqEnabled = msg.optBoolean("eqEnabled", false);
                        JSONArray arr = msg.optJSONArray("eqGains");
                        if (arr != null && arr.length() == 5) {
                            for (int i = 0; i < 5; i++) {
                                fxEqGains[i] = (float) Math.max(-12.0, Math.min(12.0, arr.optDouble(i, 0.0)));
                            }
                        }
                        if (msg.has("loudnessGain")) fxLoudnessGain = (float) Math.max(0.25, Math.min(2.0, msg.optDouble("loudnessGain", 1.0)));
                        if (msg.has("fadeFactor")) fxFadeFactor = (float) Math.max(0.0, Math.min(1.0, msg.optDouble("fadeFactor", 1.0)));
                        if (msg.has("reverbPreset")) fxReverbPreset = msg.optString("reverbPreset", "off");
                        boolean prevFadeOn = fxFadeEnabled;
                        double prevFadeSecs = fxFadeSecs;
                        boolean prevGapless = gaplessEnabled;
                        if (msg.has("fadeEnabled")) fxFadeEnabled = msg.optBoolean("fadeEnabled", false);
                        if (msg.has("fadeSecs")) fxFadeSecs = Math.max(0.0, Math.min(8.0, msg.optDouble("fadeSecs", 0.0)));
                        if (msg.has("gaplessEnabled")) gaplessEnabled = msg.optBoolean("gaplessEnabled", true);
                        double rampSec = msg.optDouble("rampSec", 0.08);
                        applyHwEqualizerGains();
                        applyHwReverbPreset();
                        rampNativeVolume(Math.max(0f, Math.min(1.0f, fxLoudnessGain * fxFadeFactor)), rampSec);
                        if (nextUpSpec != null && (prevFadeOn != fxFadeEnabled || Math.abs(prevFadeSecs - fxFadeSecs) > 0.05 || prevGapless != gaplessEnabled)) {
                            armNextGaplessIfPossible();
                        }
                    } else if ("openAudioRoutePicker".equals(action)) {
                        try {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                                startActivity(new Intent(Settings.Panel.ACTION_VOLUME));
                            } else {
                                startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS));
                            }
                        } catch (Exception e1) {
                            try {
                                startActivity(new Intent(Settings.ACTION_SOUND_SETTINGS));
                            } catch (Exception ignored) {}
                        }
                    } else if ("setNextUp".equals(action)) {
                        String tid = msg.optString("trackId", "");
                        String u = msg.optString("url", "");
                        if (!tid.isEmpty() && !u.isEmpty()) {
                            nextUpSpec = msg;
                            armNextGaplessIfPossible();
                        } else {
                            nextUpSpec = null;
                            releaseNextGaplessPlayer();
                        }
                    } else if ("stop".equals(action)) {
                        nextUpSpec = null;
                        releaseNextGaplessPlayer();
                        releaseActivePlayerOnly();
                        nativeAudioActive = false;
                        abandonAudioFocus();
                    } else if ("setEnergyMonitor".equals(action)) {
                        // Optional audio energy hint (no-op on Android MediaPlayer to avoid RECORD_AUDIO permission prompt)
                    } else if ("setLyrics".equals(action)) {
                        setAndroidNativeLyrics(msg.optJSONArray("lyrics"), msg.optDouble("offset", 0.0));
                    } else if ("updateLyric".equals(action)) {
                        updateAndroidOverlayText(msg.optString("lyricLine", ""), msg.optString("nextLyricLine", ""));
                    } else if ("setAndroidOverlayLyrics".equals(action)) {
                        setAndroidOverlayLyricsEnabled(msg.optBoolean("enabled", false), true);
                    }
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void postFolderMessage(String jsonStr) {
            if (jsonStr == null || jsonStr.isEmpty()) return;
            runOnUiThread(() -> {
                try {
                    JSONObject msg = new JSONObject(jsonStr);
                    String action = msg.optString("action", "");
                    if ("pickFolder".equals(action)) {
                        folderPickerLauncher.launch(null);
                    } else if ("pickAudioFiles".equals(action)) {
                        audioFilesLauncher.launch(new String[]{"*/*"});
                    } else if ("rescanBookmarks".equals(action)) {
                        boolean silent = msg.optBoolean("silent", true);
                        rescanBookmarkedTrees(silent);
                    } else if ("removeBookmark".equals(action)) {
                        String key = msg.optString("key", "");
                        removeBookmarkedTree(key);
                    } else if ("scanMediaStore".equals(action)) {
                        startMediaStoreScanWithPermission();
                    } else if ("widgetSync".equals(action)) {
                        String wTitle = msg.optString("title", "");
                        String wArtist = msg.optString("artist", "");
                        String wAlbum = msg.optString("album", "");
                        String wQuality = msg.optString("qualityBadge", "LOSSLESS");
                        boolean wPlaying = msg.optBoolean("isPlaying", false);
                        double wElapsed = msg.optDouble("elapsed", 0.0);
                        double wDuration = msg.optDouble("duration", 0.0);
                        boolean wCoverChanged = msg.optBoolean("coverChanged", true);
                        String wCover = (!wCoverChanged || msg.isNull("cover")) ? null : msg.optString("cover", "");
                        syncBackgroundKeepAliveService(wPlaying, wTitle, wArtist, wAlbum, wElapsed, wDuration, wCoverChanged);
                        scheduleWidgetSync(wTitle, wArtist, wAlbum, wPlaying, wElapsed, wDuration, wCoverChanged, wCover, wQuality);
                    } else if ("webLogin".equals(action) || "clearWebLoginCookies".equals(action)) {
                        invokeOptionalAuthAction(action, msg.optString("provider", ""));
                    }
                    if (pendingOpenNowPlaying) {
                        flushPendingOpenNowPlaying();
                    }
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public boolean setSecret(String key, String value) {
            return saveEncryptedSecret(key, value);
        }

        @JavascriptInterface
        public String getSecret(String key) {
            return readEncryptedSecret(key);
        }

        @JavascriptInterface
        public boolean deleteSecret(String key) {
            return removeEncryptedSecret(key);
        }
    }

    private static final String SECRET_KEY_ALIAS = "feng_music_secret_aes_v1";
    private static final String SECRET_PREFS_NAME = "feng_secure_secrets_v1";

    private SecretKey getOrCreateSecretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(SECRET_KEY_ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(SECRET_KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(
            SECRET_KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return kg.generateKey();
    }

    private boolean saveEncryptedSecret(String key, String value) {
        if (key == null || key.isEmpty()) return false;
        try {
            SecretKey secretKey = getOrCreateSecretKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, secretKey);
            byte[] iv = cipher.getIV();
            byte[] ct = cipher.doFinal((value != null ? value : "").getBytes("UTF-8"));
            byte[] combined = new byte[1 + iv.length + ct.length];
            combined[0] = (byte) iv.length;
            System.arraycopy(iv, 0, combined, 1, iv.length);
            System.arraycopy(ct, 0, combined, 1 + iv.length, ct.length);
            String encoded = Base64.encodeToString(combined, Base64.NO_WRAP);
            getSharedPreferences(SECRET_PREFS_NAME, MODE_PRIVATE).edit().putString(key, encoded).apply();
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private String readEncryptedSecret(String key) {
        if (key == null || key.isEmpty()) return "";
        try {
            String encoded = getSharedPreferences(SECRET_PREFS_NAME, MODE_PRIVATE).getString(key, null);
            if (encoded == null || encoded.isEmpty()) return "";
            byte[] combined = Base64.decode(encoded, Base64.NO_WRAP);
            if (combined.length < 14) return "";
            int ivLen = combined[0] & 0xFF;
            if (ivLen <= 0 || combined.length <= 1 + ivLen) return "";
            byte[] iv = new byte[ivLen];
            byte[] ct = new byte[combined.length - 1 - ivLen];
            System.arraycopy(combined, 1, iv, 0, ivLen);
            System.arraycopy(combined, 1 + ivLen, ct, 0, ct.length);
            SecretKey secretKey = getOrCreateSecretKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(128, iv));
            return new String(cipher.doFinal(ct), "UTF-8");
        } catch (Exception ignored) {
            return "";
        }
    }

    private boolean removeEncryptedSecret(String key) {
        if (key == null || key.isEmpty()) return false;
        try {
            getSharedPreferences(SECRET_PREFS_NAME, MODE_PRIVATE).edit().remove(key).apply();
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    void dispatchJsonToWeb(String callbackName, JSONObject payload) {
        if (destroyedFlag || getBridge() == null) return;
        WebView wv = getBridge().getWebView();
        if (wv == null) return;
        final String js = "window." + callbackName + " && window." + callbackName + "(" + payload.toString() + ");";
        wv.post(() -> {
            if (!destroyedFlag) {
                wv.evaluateJavascript(js, null);
            }
        });
    }

    private void dispatchStringToWeb(String callbackName, String message) {
        if (destroyedFlag || getBridge() == null) return;
        WebView wv = getBridge().getWebView();
        if (wv == null) return;
        final String js = "window." + callbackName + " && window." + callbackName + "(" + JSONObject.quote(message) + ");";
        wv.post(() -> {
            if (!destroyedFlag) {
                wv.evaluateJavascript(js, null);
            }
        });
    }

    // MARK: - SAF Grants Persistence
    private JSONArray loadGrants() {
        SharedPreferences sp = getSharedPreferences(PREF_NAME, MODE_PRIVATE);
        String raw = sp.getString(KEY_GRANTS, "[]");
        try {
            return new JSONArray(raw);
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private void saveGrants(JSONArray arr) {
        getSharedPreferences(PREF_NAME, MODE_PRIVATE)
            .edit()
            .putString(KEY_GRANTS, arr.toString())
            .apply();
    }

    private Set<String> getPersistedReadUriStrings() {
        Set<String> active = new HashSet<>();
        try {
            List<UriPermission> perms = getContentResolver().getPersistedUriPermissions();
            for (UriPermission p : perms) {
                if (p.isReadPermission() && p.getUri() != null) {
                    active.add(p.getUri().toString());
                }
            }
        } catch (Exception ignored) {
        }
        return active;
    }

    private void pushBoundFolders() {
        JSONArray grants = loadGrants();
        Set<String> persisted = getPersistedReadUriStrings();
        JSONArray folders = new JSONArray();
        for (int i = 0; i < grants.length(); i++) {
            JSONObject item = grants.optJSONObject(i);
            if (item == null) continue;
            String treeUri = item.optString("treeUri", "");
            String name = item.optString("name", "已关联文件夹");
            if (treeUri.isEmpty()) continue;
            try {
                JSONObject f = new JSONObject();
                f.put("key", treeUri);
                f.put("name", name);
                f.put("active", persisted.contains(treeUri));
                folders.put(f);
            } catch (Exception ignored) {
            }
        }
        try {
            JSONObject payload = new JSONObject();
            payload.put("folders", folders);
            dispatchJsonToWeb("__fengBoundFolders", payload);
        } catch (Exception ignored) {
        }
    }

    private void onFolderPicked(Uri treeUri) {
        if (treeUri == null) {
            try {
                JSONObject cancelPayload = new JSONObject();
                cancelPayload.put("cancelled", true);
                dispatchJsonToWeb("__fengPickedFolderFiles", cancelPayload);
            } catch (Exception ignored) {
            }
            return;
        }
        try {
            getContentResolver().takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception e) {
            dispatchStringToWeb("__fengFolderPickerStatus", "持久化文件夹授权失败：" + e.getMessage());
        }

        DocumentFile rootDoc = DocumentFile.fromTreeUri(this, treeUri);
        String folderName = (rootDoc != null && rootDoc.getName() != null && !rootDoc.getName().isEmpty())
            ? rootDoc.getName()
            : "已关联文件夹";
        String treeStr = treeUri.toString();

        JSONArray grants = loadGrants();
        JSONArray next = new JSONArray();
        for (int i = 0; i < grants.length(); i++) {
            JSONObject existing = grants.optJSONObject(i);
            if (existing != null && !treeStr.equals(existing.optString("treeUri", ""))) {
                next.put(existing);
            }
        }
        try {
            JSONObject entry = new JSONObject();
            entry.put("treeUri", treeStr);
            entry.put("name", folderName);
            next.put(entry);
        } catch (Exception ignored) {
        }
        saveGrants(next);
        pushBoundFolders();

        try {
            JSONObject scanNotice = new JSONObject();
            scanNotice.put("folderName", folderName);
            dispatchJsonToWeb("__fengFolderScanning", scanNotice);
        } catch (Exception ignored) {
        }

        scanExecutor.execute(() -> enumerateSafTree(treeUri, folderName, false));
    }

    private void rescanBookmarkedTrees(boolean silent) {
        scanExecutor.execute(() -> {
            JSONArray grants = loadGrants();
            Set<String> persisted = getPersistedReadUriStrings();
            for (int i = 0; i < grants.length(); i++) {
                if (destroyedFlag) return;
                JSONObject item = grants.optJSONObject(i);
                if (item == null) continue;
                String treeStr = item.optString("treeUri", "");
                String name = item.optString("name", "已关联文件夹");
                if (treeStr.isEmpty() || !persisted.contains(treeStr)) continue;
                enumerateSafTree(Uri.parse(treeStr), name, silent);
            }
            pushBoundFolders();
        });
    }

    private void removeBookmarkedTree(String key) {
        if (key == null || key.isEmpty()) return;
        JSONArray grants = loadGrants();
        JSONArray next = new JSONArray();
        for (int i = 0; i < grants.length(); i++) {
            JSONObject item = grants.optJSONObject(i);
            if (item != null && !key.equals(item.optString("treeUri", ""))) {
                next.put(item);
            }
        }
        saveGrants(next);
        try {
            getContentResolver().releasePersistableUriPermission(Uri.parse(key), Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) {
        }
        pushBoundFolders();
    }

    private void enumerateSafTree(Uri treeUri, String folderName, boolean silent) {
        DocumentFile rootDoc = DocumentFile.fromTreeUri(this, treeUri);
        if (rootDoc == null || !rootDoc.canRead()) {
            try {
                JSONObject errPayload = new JSONObject();
                errPayload.put("cancelled", false);
                errPayload.put("silent", silent);
                errPayload.put("folderName", folderName);
                errPayload.put("error", "无法读取所选文件夹，请重新授权");
                errPayload.put("files", new JSONArray());
                dispatchJsonToWeb("__fengPickedFolderFiles", errPayload);
            } catch (Exception ignored) {
            }
            return;
        }

        List<AudioTarget> targets = new ArrayList<>();
        Map<String, String> globalLrcMap = new HashMap<>();
        walkDocumentDir(rootDoc, folderName, "", 0, targets, globalLrcMap);
        if (!globalLrcMap.isEmpty()) {
            for (int i = 0; i < targets.size(); i++) {
                AudioTarget t = targets.get(i);
                if (t.lrc.isEmpty()) {
                    String base = stripExt(t.name).trim().toLowerCase(Locale.ROOT);
                    String fallbackLrc = globalLrcMap.get(base);
                    if (fallbackLrc != null && !fallbackLrc.isEmpty()) {
                        targets.set(i, new AudioTarget(t.uri, t.relKey, t.name, fallbackLrc, t.title, t.artist, t.album, t.year));
                    }
                }
            }
        }

        JSONArray filesArr = new JSONArray();
        for (AudioTarget t : targets) {
            try {
                JSONObject f = new JSONObject();
                f.put("name", t.name);
                f.put("uri", t.uriStr);
                f.put("relKey", t.relKey);
                f.put("lrc", t.lrc);
                f.put("title", t.title);
                f.put("artist", t.artist);
                f.put("album", t.album);
                f.put("year", t.year);
                f.put("cover", "");
                filesArr.put(f);
            } catch (Exception ignored) {
            }
        }

        try {
            JSONObject payload = new JSONObject();
            payload.put("cancelled", false);
            payload.put("silent", silent);
            payload.put("folderName", folderName);
            payload.put("error", "");
            payload.put("files", filesArr);
            dispatchJsonToWeb("__fengPickedFolderFiles", payload);
        } catch (Exception ignored) {
        }

        if (!targets.isEmpty()) {
            coverExecutor.execute(() -> patchMetadataAndCovers(targets));
        }
    }

    private void walkDocumentDir(DocumentFile dir, String folderName, String relPrefix, int depth, List<AudioTarget> out, Map<String, String> globalLrcMap) {
        if (destroyedFlag || depth > MAX_DEPTH || dir == null) return;
        DocumentFile[] children;
        try {
            children = dir.listFiles();
        } catch (Exception e) {
            return;
        }
        if (children == null) return;

        Map<String, String> lrcMap = new HashMap<>();
        List<DocumentFile> audioFiles = new ArrayList<>();
        List<DocumentFile> subDirs = new ArrayList<>();

        for (DocumentFile child : children) {
            String name = child.getName();
            if (name == null || name.isEmpty() || name.startsWith(".")) continue;
            if (child.isDirectory()) {
                subDirs.add(child);
            } else if (child.isFile()) {
                String ext = getFileExt(name);
                if ("lrc".equals(ext)) {
                    String base = stripExt(name).trim().toLowerCase(Locale.ROOT);
                    String lrcText = readSmallTextUri(child.getUri(), MAX_LRC_BYTES);
                    if (!lrcText.isEmpty()) {
                        lrcMap.put(base, lrcText);
                        if (!globalLrcMap.containsKey(base)) globalLrcMap.put(base, lrcText);
                    }
                } else if (AUDIO_EXTS.contains(ext)) {
                    audioFiles.add(child);
                }
            }
        }

        for (DocumentFile af : audioFiles) {
            String name = af.getName();
            if (name == null) continue;
            String base = stripExt(name).trim().toLowerCase(Locale.ROOT);
            String relPath = relPrefix.isEmpty() ? name : (relPrefix + "/" + name);
            String relKey = folderName + "/" + relPath;
            String lrc = lrcMap.containsKey(base) ? lrcMap.get(base) : "";
            out.add(new AudioTarget(af.getUri(), relKey, name, lrc, "", "", "", ""));
        }

        for (DocumentFile sub : subDirs) {
            String subName = sub.getName();
            if (subName == null) continue;
            String nextPrefix = relPrefix.isEmpty() ? subName : (relPrefix + "/" + subName);
            walkDocumentDir(sub, folderName, nextPrefix, depth + 1, out, globalLrcMap);
        }
    }

    // MARK: - MediaStore Scan
    private void startMediaStoreScanWithPermission() {
        String perm = (Build.VERSION.SDK_INT >= 33)
            ? Manifest.permission.READ_MEDIA_AUDIO
            : Manifest.permission.READ_EXTERNAL_STORAGE;
        if (ContextCompat.checkSelfPermission(this, perm) == PackageManager.PERMISSION_GRANTED) {
            runMediaStoreScan();
        } else {
            mediaPermissionLauncher.launch(perm);
        }
    }

    private void runMediaStoreScan() {
        scanExecutor.execute(() -> {
            List<AudioTarget> targets = new ArrayList<>();
            Set<Long> seenIds = new HashSet<>();
            String[] projection = new String[]{
                MediaStore.Audio.Media._ID,
                MediaStore.Audio.Media.DISPLAY_NAME,
                MediaStore.Audio.Media.TITLE,
                MediaStore.Audio.Media.ARTIST,
                MediaStore.Audio.Media.ALBUM,
                MediaStore.Audio.Media.YEAR
            };
            String selection = MediaStore.Audio.Media.IS_MUSIC + " != 0";

            try (Cursor cursor = getContentResolver().query(
                MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                projection,
                selection,
                null,
                MediaStore.Audio.Media.DATE_ADDED + " DESC"
            )) {
                if (cursor != null) {
                    int idCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
                    int nameCol = cursor.getColumnIndex(MediaStore.Audio.Media.DISPLAY_NAME);
                    int titleCol = cursor.getColumnIndex(MediaStore.Audio.Media.TITLE);
                    int artistCol = cursor.getColumnIndex(MediaStore.Audio.Media.ARTIST);
                    int albumCol = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM);
                    int yearCol = cursor.getColumnIndex(MediaStore.Audio.Media.YEAR);

                    while (cursor.moveToNext()) {
                        if (destroyedFlag) return;
                        long id = cursor.getLong(idCol);
                        if (!seenIds.add(id)) continue;
                        String displayName = nameCol >= 0 ? cursor.getString(nameCol) : null;
                        String title = titleCol >= 0 ? cursor.getString(titleCol) : "";
                        String artist = artistCol >= 0 ? cursor.getString(artistCol) : "";
                        String album = albumCol >= 0 ? cursor.getString(albumCol) : "";
                        int yrInt = yearCol >= 0 ? cursor.getInt(yearCol) : 0;
                        String year = (yrInt >= 1900 && yrInt <= 2099) ? String.valueOf(yrInt) : "";

                        if (artist != null && "<unknown>".equalsIgnoreCase(artist.trim())) artist = "";
                        if (album != null && "<unknown>".equalsIgnoreCase(album.trim())) album = "";
                        String safeName = (displayName != null && !displayName.trim().isEmpty())
                            ? displayName.trim()
                            : ((title != null && !title.trim().isEmpty()) ? title.trim() + ".mp3" : ("audio_" + id + ".mp3"));

                        String ext = getFileExt(safeName);
                        if (!ext.isEmpty() && !AUDIO_EXTS.contains(ext)) continue;

                        Uri contentUri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id);
                        String relKey = "mediastore/" + id;
                        targets.add(new AudioTarget(contentUri, relKey, safeName, "", title, artist, album, year));
                    }
                }
            } catch (Exception e) {
                dispatchStringToWeb("__fengFolderPickerStatus", "扫描本机音乐库失败：" + e.getMessage());
                return;
            }

            JSONArray filesArr = new JSONArray();
            for (AudioTarget t : targets) {
                try {
                    JSONObject f = new JSONObject();
                    f.put("name", t.name);
                    f.put("uri", t.uriStr);
                    f.put("relKey", t.relKey);
                    f.put("lrc", "");
                    f.put("title", t.title);
                    f.put("artist", t.artist);
                    f.put("album", t.album);
                    f.put("year", t.year);
                    f.put("cover", "");
                    filesArr.put(f);
                } catch (Exception ignored) {
                }
            }

            try {
                JSONObject payload = new JSONObject();
                payload.put("cancelled", false);
                payload.put("silent", false);
                payload.put("folderName", "本机音乐库");
                payload.put("error", "");
                payload.put("files", filesArr);
                dispatchJsonToWeb("__fengPickedFolderFiles", payload);
            } catch (Exception ignored) {
            }

            if (!targets.isEmpty()) {
                coverExecutor.execute(() -> patchMetadataAndCovers(targets));
            }
        });
    }

    // MARK: - Batch File Import (Copy to Capacitor DOCUMENTS/Music)
    private void onAudioFilesPicked(List<Uri> uris) {
        if (uris == null || uris.isEmpty()) return;
        scanExecutor.execute(() -> {
            File docsBase = getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS);
            if (docsBase == null) {
                docsBase = new File(getFilesDir(), "Documents");
            }
            File musicDir = new File(docsBase, "Music");
            if (!musicDir.exists()) {
                musicDir.mkdirs();
            }

            int importedAudio = 0;
            String errMsg = "";
            for (Uri uri : uris) {
                if (destroyedFlag || uri == null) continue;
                String fileName = queryDisplayName(uri);
                if (fileName == null || fileName.trim().isEmpty()) continue;
                String safeName = fileName.replace("\\", "/");
                int lastSlash = safeName.lastIndexOf('/');
                if (lastSlash >= 0) safeName = safeName.substring(lastSlash + 1);
                safeName = safeName.replace("..", "").trim();
                while (safeName.startsWith(".")) safeName = safeName.substring(1).trim();
                if (safeName.isEmpty()) continue;
                String ext = getFileExt(safeName);
                if (!AUDIO_EXTS.contains(ext) && !"lrc".equals(ext)) continue;

                File dest = new File(musicDir, safeName);
                if (dest.exists()) {
                    int dotIdx = safeName.lastIndexOf('.');
                    String basePart = dotIdx > 0 ? safeName.substring(0, dotIdx) : safeName;
                    String extPart = dotIdx > 0 ? safeName.substring(dotIdx) : "";
                    int copyIdx = 2;
                    while (dest.exists() && copyIdx < 10000) {
                        dest = new File(musicDir, basePart + " (" + copyIdx + ")" + extPart);
                        copyIdx++;
                    }
                }
                try (InputStream in = getContentResolver().openInputStream(uri)) {
                    if (in == null) continue;
                    try (FileOutputStream out = new FileOutputStream(dest, false)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) > 0) {
                            out.write(buf, 0, n);
                        }
                        if (AUDIO_EXTS.contains(ext)) {
                            importedAudio++;
                        }
                    }
                } catch (Exception e) {
                    if (dest.exists() && dest.length() == 0) {
                        try { dest.delete(); } catch (Exception ignored) {}
                    }
                    if (errMsg.isEmpty()) errMsg = e.getMessage() != null ? e.getMessage() : "复制文件失败";
                }
            }

            try {
                JSONObject res = new JSONObject();
                res.put("count", importedAudio);
                res.put("skippedOgg", 0);
                res.put("error", importedAudio > 0 ? "" : errMsg);
                dispatchJsonToWeb("__fengImportedNativeFiles", res);
            } catch (Exception ignored) {
            }
        });
    }

    // MARK: - Async Metadata & Cover Patching (batches <= 6)
    private void patchMetadataAndCovers(List<AudioTarget> targets) {
        JSONArray batch = new JSONArray();
        for (AudioTarget t : targets) {
            if (destroyedFlag) return;
            MediaMetadataRetriever mmr = new MediaMetadataRetriever();
            try {
                mmr.setDataSource(this, t.uri);
                String title = safeMeta(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE));
                String artist = safeMeta(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST));
                String album = safeMeta(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM));
                String year = extractYear(safeMeta(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR)));
                if (year.isEmpty()) {
                    year = extractYear(safeMeta(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE)));
                }
                String coverDataUrl = "";
                byte[] pic = mmr.getEmbeddedPicture();
                if (pic != null && pic.length > 32) {
                    coverDataUrl = encodeResizedCover(pic);
                }
                String embeddedLrc = t.lrc.isEmpty() ? extractEmbeddedLyrics(t.uri) : "";

                if (!title.isEmpty() || !artist.isEmpty() || !album.isEmpty() || !year.isEmpty() || !coverDataUrl.isEmpty() || !embeddedLrc.isEmpty()) {
                    JSONObject item = new JSONObject();
                    item.put("relKey", t.relKey);
                    item.put("uri", t.uriStr);
                    item.put("title", title);
                    item.put("artist", artist);
                    item.put("album", album);
                    item.put("year", year);
                    item.put("cover", coverDataUrl);
                    item.put("lrc", embeddedLrc);
                    batch.put(item);
                }
            } catch (Exception ignored) {
            } finally {
                try {
                    mmr.release();
                } catch (Exception ignored) {
                }
            }

            if (batch.length() >= PATCH_BATCH_SIZE) {
                flushCoverBatch(batch);
                batch = new JSONArray();
            }
        }
        if (batch.length() > 0 && !destroyedFlag) {
            flushCoverBatch(batch);
        }
    }

    private String extractEmbeddedLyrics(Uri uri) {
        byte[] bytes = readHeadBytes(uri, 2 * 1024 * 1024);
        if (bytes == null || bytes.length < 16) return "";
        try {
            if (bytes[0] == 0x49 && bytes[1] == 0x44 && bytes[2] == 0x33) {
                return parseId3v2Lyrics(bytes);
            }
            if (bytes[0] == 0x66 && bytes[1] == 0x4C && bytes[2] == 0x61 && bytes[3] == 0x43) {
                return parseFlacLyrics(bytes);
            }
            if (bytes.length >= 12 && bytes[4] == 0x66 && bytes[5] == 0x74 && bytes[6] == 0x79 && bytes[7] == 0x70) {
                return parseMp4Lyrics(bytes, 0, bytes.length);
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private byte[] readHeadBytes(Uri uri, int maxBytes) {
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            if (in == null) return null;
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int total = 0;
            int n;
            while (total < maxBytes && (n = in.read(buf, 0, Math.min(buf.length, maxBytes - total))) > 0) {
                baos.write(buf, 0, n);
                total += n;
            }
            return baos.toByteArray();
        } catch (Exception e) {
            return null;
        }
    }

    private static String decodeTagStr(byte[] data, int off, int len, int enc) {
        if (data == null || len <= 0 || off < 0 || off + len > data.length) return "";
        try {
            String raw;
            if (enc == 1 || enc == 2) {
                boolean be = enc == 2 && !(len >= 2 && (data[off] & 0xFF) == 0xFF && (data[off + 1] & 0xFF) == 0xFE);
                raw = new String(data, off, len, be ? StandardCharsets.UTF_16BE : StandardCharsets.UTF_16);
            } else if (enc == 3) {
                raw = new String(data, off, len, StandardCharsets.UTF_8);
            } else {
                raw = new String(data, off, len, StandardCharsets.UTF_8);
                if (raw.indexOf(0xFFFD) >= 0) {
                    try {
                        raw = new String(data, off, len, Charset.forName("GB18030"));
                    } catch (Exception ignored) {
                        raw = new String(data, off, len, StandardCharsets.ISO_8859_1);
                    }
                }
            }
            return raw.replace(String.valueOf((char) 0), "").trim();
        } catch (Exception e) {
            return "";
        }
    }

    private static int findNullTerm(byte[] b, int start, int end, boolean utf16) {
        if (utf16) {
            for (int i = start; i + 1 < end; i += 2) {
                if (b[i] == 0 && b[i + 1] == 0) return i;
            }
            return end;
        }
        for (int i = start; i < end; i++) {
            if (b[i] == 0) return i;
        }
        return end;
    }

    private static String parseId3v2Lyrics(byte[] b) {
        int major = b[3] & 0xFF;
        if (major < 2 || major > 4) return "";
        int tagSize = ((b[6] & 0x7F) << 21) | ((b[7] & 0x7F) << 14) | ((b[8] & 0x7F) << 7) | (b[9] & 0x7F);
        int end = Math.min(b.length, 10 + tagSize);
        int pos = 10;
        int flags = b[5] & 0xFF;
        if ((flags & 0x40) != 0 && pos + 4 <= end) {
            int ext = ((b[pos] & 0xFF) << 24) | ((b[pos + 1] & 0xFF) << 16) | ((b[pos + 2] & 0xFF) << 8) | (b[pos + 3] & 0xFF);
            pos += (major == 3 ? 4 + ext : ext);
        }
        int hdrLen = major == 2 ? 6 : 10;
        String best = "";
        while (pos + hdrLen <= end && b[pos] != 0) {
            String id;
            int fSize;
            if (major == 2) {
                id = new String(b, pos, 3, StandardCharsets.ISO_8859_1);
                fSize = ((b[pos + 3] & 0xFF) << 16) | ((b[pos + 4] & 0xFF) << 8) | (b[pos + 5] & 0xFF);
            } else {
                id = new String(b, pos, 4, StandardCharsets.ISO_8859_1);
                int raw = ((b[pos + 4] & 0xFF) << 24) | ((b[pos + 5] & 0xFF) << 16) | ((b[pos + 6] & 0xFF) << 8) | (b[pos + 7] & 0xFF);
                int ss = ((b[pos + 4] & 0x7F) << 21) | ((b[pos + 5] & 0x7F) << 14) | ((b[pos + 6] & 0x7F) << 7) | (b[pos + 7] & 0x7F);
                fSize = (major == 4 && pos + hdrLen + ss <= end) ? ss : raw;
            }
            if (fSize <= 0 || pos + hdrLen + fSize > end) break;
            int fStart = pos + hdrLen;
            int fEnd = fStart + fSize;
            pos = fEnd;
            if ("USLT".equals(id) || "ULT".equals(id)) {
                if (fSize > 4) {
                    int enc = b[fStart] & 0xFF;
                    boolean u16 = enc == 1 || enc == 2;
                    int dEnd = findNullTerm(b, fStart + 4, fEnd, u16);
                    int tStart = dEnd + (u16 ? 2 : 1);
                    if (tStart < fEnd) {
                        String txt = decodeTagStr(b, tStart, fEnd - tStart, enc);
                        if (txt.length() > best.length()) best = txt;
                    }
                }
            } else if ("TXXX".equals(id) || "TXX".equals(id)) {
                if (fSize > 2) {
                    int enc = b[fStart] & 0xFF;
                    boolean u16 = enc == 1 || enc == 2;
                    int dEnd = findNullTerm(b, fStart + 1, fEnd, u16);
                    String desc = decodeTagStr(b, fStart + 1, dEnd - (fStart + 1), enc).toUpperCase(Locale.ROOT);
                    int vStart = dEnd + (u16 ? 2 : 1);
                    if (vStart < fEnd && (desc.contains("LYRIC") || "LRC".equals(desc))) {
                        String txt = decodeTagStr(b, vStart, fEnd - vStart, enc);
                        if (txt.length() > best.length()) best = txt;
                    }
                }
            }
        }
        return best;
    }

    private static int readU32LE(byte[] b, int o) {
        return (b[o] & 0xFF) | ((b[o + 1] & 0xFF) << 8) | ((b[o + 2] & 0xFF) << 16) | ((b[o + 3] & 0xFF) << 24);
    }

    private static int readU32BE(byte[] b, int o) {
        return ((b[o] & 0xFF) << 24) | ((b[o + 1] & 0xFF) << 16) | ((b[o + 2] & 0xFF) << 8) | (b[o + 3] & 0xFF);
    }

    private static String parseFlacLyrics(byte[] b) {
        int pos = 4;
        String best = "";
        while (pos + 4 <= b.length) {
            int hdr = b[pos] & 0xFF;
            boolean isLast = (hdr & 0x80) != 0;
            int type = hdr & 0x7F;
            int len = ((b[pos + 1] & 0xFF) << 16) | ((b[pos + 2] & 0xFF) << 8) | (b[pos + 3] & 0xFF);
            pos += 4;
            if (pos + len > b.length) break;
            if (type == 4 && len >= 8) {
                int vLen = readU32LE(b, pos);
                int cPos = pos + 4 + vLen;
                if (cPos + 4 <= pos + len) {
                    int count = readU32LE(b, cPos);
                    cPos += 4;
                    for (int i = 0; i < count && cPos + 4 <= pos + len; i++) {
                        int eLen = readU32LE(b, cPos);
                        cPos += 4;
                        if (eLen < 0 || cPos + eLen > pos + len) break;
                        String entry = new String(b, cPos, eLen, StandardCharsets.UTF_8);
                        cPos += eLen;
                        int eq = entry.indexOf('=');
                        if (eq > 0) {
                            String k = entry.substring(0, eq).toUpperCase(Locale.ROOT);
                            if ("LYRICS".equals(k) || "UNSYNCEDLYRICS".equals(k) || "SYNCEDLYRICS".equals(k) || "LRC".equals(k)) {
                                String v = entry.substring(eq + 1).trim();
                                if (v.length() > best.length()) best = v;
                            }
                        }
                    }
                }
            }
            pos += len;
            if (isLast) break;
        }
        return best;
    }

    private static String parseMp4Lyrics(byte[] b, int start, int end) {
        int pos = start;
        while (pos + 8 <= end) {
            int size = readU32BE(b, pos);
            if (size < 8 || pos + size > end) break;
            int t0 = b[pos + 4] & 0xFF;
            String type = new String(b, pos + 4, 4, StandardCharsets.ISO_8859_1);
            int bodyStart = pos + 8 + ("meta".equals(type) ? 4 : 0);
            int bodyEnd = pos + size;
            if ("moov".equals(type) || "udta".equals(type) || "meta".equals(type) || "ilst".equals(type)) {
                String found = parseMp4Lyrics(b, bodyStart, bodyEnd);
                if (!found.isEmpty()) return found;
            } else if (t0 == 0xA9 && b[pos + 5] == 'l' && b[pos + 6] == 'y' && b[pos + 7] == 'r') {
                int inner = bodyStart;
                while (inner + 16 <= bodyEnd) {
                    int dSize = readU32BE(b, inner);
                    String dType = new String(b, inner + 4, 4, StandardCharsets.ISO_8859_1);
                    if (dSize < 16 || inner + dSize > bodyEnd) break;
                    if ("data".equals(dType)) {
                        String txt = new String(b, inner + 16, dSize - 16, StandardCharsets.UTF_8).trim();
                        if (!txt.isEmpty()) return txt;
                    }
                    inner += dSize;
                }
            }
            pos += size;
        }
        return "";
    }

    private void flushCoverBatch(JSONArray batch) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("items", batch);
            dispatchJsonToWeb("__fengPatchTrackCovers", payload);
        } catch (Exception ignored) {
        }
    }

    private String encodeResizedCover(byte[] rawBytes) {
        try {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length, opts);
            int maxSide = Math.max(opts.outWidth, opts.outHeight);
            int sample = 1;
            while (maxSide / (sample * 2) >= 360) {
                sample *= 2;
            }
            BitmapFactory.Options decOpts = new BitmapFactory.Options();
            decOpts.inSampleSize = sample;
            Bitmap bmp = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length, decOpts);
            if (bmp == null) return "";
            int w = bmp.getWidth();
            int h = bmp.getHeight();
            if (w > 360 || h > 360) {
                float scale = Math.min(360f / w, 360f / h);
                Bitmap scaled = Bitmap.createScaledBitmap(bmp, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), true);
                if (scaled != bmp) bmp.recycle();
                bmp = scaled;
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 78, baos);
            bmp.recycle();
            return "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return "";
        }
    }

    private String readSmallTextUri(Uri uri, long maxBytes) {
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            if (in == null) return "";
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            long total = 0;
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > maxBytes) return "";
                baos.write(buf, 0, n);
            }
            byte[] raw = baos.toByteArray();
            if (raw.length >= 2 && (raw[0] & 0xFF) == 0xFF && (raw[1] & 0xFF) == 0xFE) {
                return new String(raw, StandardCharsets.UTF_16LE);
            }
            if (raw.length >= 2 && (raw[0] & 0xFF) == 0xFE && (raw[1] & 0xFF) == 0xFF) {
                return new String(raw, StandardCharsets.UTF_16BE);
            }
            String utf8 = new String(raw, StandardCharsets.UTF_8);
            if (utf8.indexOf(0xFFFD) >= 0) {
                try {
                    return new String(raw, Charset.forName("GB18030"));
                } catch (Exception ignored) {}
            }
            return utf8;
        } catch (Exception e) {
            return "";
        }
    }

    private String queryDisplayName(Uri uri) {
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String name = c.getString(0);
                if (name != null && !name.trim().isEmpty()) return name.trim();
            }
        } catch (Exception ignored) {
        }
        String seg = uri.getLastPathSegment();
        if (seg == null) return "";
        int slash = seg.lastIndexOf('/');
        return slash >= 0 ? seg.substring(slash + 1) : seg;
    }

    private static String getFileExt(String name) {
        int dot = name.lastIndexOf('.');
        if (dot < 0 || dot == name.length() - 1) return "";
        return name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    private static String stripExt(String name) {
        int dot = name.lastIndexOf('.');
        return dot > 0 ? name.substring(0, dot) : name;
    }

    private static String safeMeta(String s) {
        return s == null ? "" : s.trim();
    }

    private static String extractYear(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        Matcher m = YEAR_PATTERN.matcher(raw);
        return m.find() ? m.group(1) : "";
    }

    private Object optionalAuthHelper = null;
    private boolean optionalAuthChecked = false;

    private Object getOptionalAuthHelper() {
        if (!optionalAuthChecked) {
            optionalAuthChecked = true;
            try {
                Package pkg = MainActivity.class.getPackage();
                String pkgName = pkg != null ? pkg.getName() : getPackageName();
                Class<?> cls = Class.forName(pkgName + ".FengOptionalAuth");
                optionalAuthHelper = cls.getConstructor(MainActivity.class).newInstance(this);
            } catch (Throwable ignored) {
                optionalAuthHelper = null;
            }
        }
        return optionalAuthHelper;
    }

    private boolean invokeOptionalAuthReturnIntent(Intent intent) {
        Object h = getOptionalAuthHelper();
        if (h == null) return false;
        try {
            Object res = h.getClass().getMethod("handleReturnIntent", Intent.class).invoke(h, intent);
            return Boolean.TRUE.equals(res);
        } catch (Throwable ignored) {
            return false;
        }
    }

    private void invokeOptionalAuthAction(String action, String provider) {
        Object h = getOptionalAuthHelper();
        if (h == null) return;
        try {
            h.getClass().getMethod("handleAction", String.class, String.class).invoke(h, action, provider);
        } catch (Throwable ignored) {
        }
    }
}
