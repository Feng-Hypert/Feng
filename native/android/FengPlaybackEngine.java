
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.media.audiofx.DynamicsProcessing;
import android.media.audiofx.Equalizer;
import android.media.audiofx.PresetReverb;
import android.view.View;
import android.view.WindowManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Base64;
import android.view.Gravity;
import android.view.MotionEvent;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// One instance per playback service. All player operations run on the main looper.
// The WebView is an optional client and must never own the player or its callbacks.
final class FengPlaybackEngine extends android.content.ContextWrapper {
    private final FengMediaKeepAliveService service;
    private final FengPlaybackQueue queue;
    private WeakReference<MainActivity> client = new WeakReference<>(null);
    private boolean webReady;
    private volatile long sleepTimerEnd;
    private final Runnable sleepDeadline = this::onSleepDeadline;
    private int pendingSeekMs = -1;
    private int pendingSeekSeq = 0;
    private long pendingSeekSetNs = 0L;
    private int detachedErrorRetries = 0;
    private volatile boolean destroyedFlag;
    private final ExecutorService coverExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService gaplessExecutor = Executors.newSingleThreadExecutor();
    // Serial lifecycle executor keeps MediaPlayer stop/release/setDataSource off UI thread & audioLock (A-2.27)
    private final ExecutorService playerLifecycleExecutor = Executors.newSingleThreadExecutor();
    private volatile boolean nextArmPending = false;
    private static final double NEXT_PREARM_WINDOW_SEC = 22.0;
    // Native Android MediaPlayer + 5-Band Hardware Equalizer + PresetReverb + Overlapping Crossfade / Gapless + AudioFocus
    private final Object audioLock = new Object();
    private volatile MediaPlayer activePlayer = null;
    private MediaPlayer nextGaplessPlayer = null;
    private MediaPlayer fadingOutPlayer = null;
    private Equalizer hwEqualizer = null;
    private DynamicsProcessing hwDynamicsEq = null;
    private volatile String activeAndroidEqBackend = "";
    private PresetReverb hwReverb = null;
    private AudioManager audioManager = null;
    private FengUsbAudio usbAudio;
    private volatile int usbTrackGeneration = -1;
    private volatile JSONObject usbFallbackPayload = null;
    private volatile boolean usbFallbackIsAutoAdvance = false;
    private volatile String usbCurrentCoverStr = "";
    private JSONObject currentSpec = new JSONObject();
    private AudioFocusRequest audioFocusRequest = null;
    private final Handler audioTimerHandler = new Handler(Looper.getMainLooper());
    private Runnable prepareTimeout;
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
    private static final class PeqBandSpec {
        final String type;
        final double freq;
        final double gain;
        final double q;
        PeqBandSpec(String type, double freq, double gain, double q) {
            this.type = type;
            this.freq = freq;
            this.gain = gain;
            this.q = q;
        }
    }
    private volatile List<PeqBandSpec> fxPeqBands = Collections.emptyList();
    private volatile float fxEqPreampGain = 1.0f;
    private static final float[] ISO_31_CENTERS_HZ = new float[]{
        20f, 25f, 31.5f, 40f, 50f, 63f, 80f, 100f, 125f, 160f,
        200f, 250f, 315f, 400f, 500f, 630f, 800f, 1000f, 1250f, 1600f,
        2000f, 2500f, 3150f, 4000f, 5000f, 6300f, 8000f, 10000f, 12500f, 16000f, 20000f
    };
    private static final float[] ISO_31_CUTOFFS_HZ = new float[]{
        22.4f, 28.1f, 35.5f, 44.7f, 56.2f, 70.8f, 89.1f, 112f, 141f, 178f,
        224f, 282f, 355f, 447f, 562f, 708f, 891f, 1122f, 1413f, 1778f,
        2239f, 2818f, 3548f, 4467f, 5623f, 7079f, 8913f, 11220f, 14125f, 17783f, 20000f
    };
    private volatile String fxReverbPreset = "off";
    private volatile String fxTransitionMode = "gapless";
    private volatile boolean fxSmartBeatMatchEnabled = true;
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
    private volatile String lastTransitionFromTrackId = "";
    private volatile String lastTransitionReason = "";
    private volatile double lastTransitionPlayedSec = 0.0;
    private volatile JSONObject nextUpSpec = null;
    private volatile boolean nextGaplessArmed = false;
    private volatile boolean nextCrossfadeReady = false;
    private volatile boolean crossfadeInProgress = false;
    private volatile int audioLoadGeneration = 0;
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

    // All playback commands and focus callbacks run on the main thread.
    private boolean focusHeld = false;
    private int resumeOnGainGeneration = -1;
    private int nextArmGeneration = 0;
    private float focusVolume = 1f;
    private final android.content.BroadcastReceiver noisyReceiver = new android.content.BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (destroyedFlag || !AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) return;
            if (nativeAudioActive) {
                pauseNativeAudioInternal(true);
            } else if (webIsPlaying) {
                dispatchStringToWeb("__fengWidgetCommand", "pause");
            }
        }
    };

    private final AudioManager.OnAudioFocusChangeListener focusChangeListener = change -> {
        if (destroyedFlag || !nativeAudioActive) return;
        if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            if (!focusHeld && !nativeAudioAutoPlay) return;
            boolean resume = (nativeAudioPlaying || !nativeAudioPrepared) && nativeAudioAutoPlay;
            focusHeld = false;
            pauseNativeAudioInternal(true, true);
            resumeOnGainGeneration = resume ? audioLoadGeneration : -1;
        } else if (change == AudioManager.AUDIOFOCUS_LOSS) {
            pauseNativeAudioInternal(true);
        } else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK && focusHeld) {
            if (usbConfigured()) {
                pauseNativeAudioInternal(true, true);
                resumeOnGainGeneration = audioLoadGeneration;
                return;
            }
            focusVolume = 0.25f;
            applyEffectiveVolume(currentAppliedVol);
        } else if (change == AudioManager.AUDIOFOCUS_GAIN) {
            if (resumeOnGainGeneration == audioLoadGeneration) {
                resumeOnGainGeneration = -1;
                focusHeld = true;
                resumeNativeAudioInternal(true);
            } else if (focusHeld) {
                focusVolume = 1f;
                applyEffectiveVolume(currentAppliedVol);
            }
        }
    };

    private final Handler widgetSyncHandler = new Handler(Looper.getMainLooper());
    private Runnable pendingWidgetSyncRunnable = null;
    private volatile boolean webIsPlaying = false;

    FengPlaybackEngine(FengMediaKeepAliveService owner) {
        super(owner);
        service = owner;
        queue = new FengPlaybackQueue(owner);
        ContextCompat.registerReceiver(owner, noisyReceiver,
            new android.content.IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            ContextCompat.RECEIVER_NOT_EXPORTED);
        ensureUsbAudio();
    }

    private void setSleepDeadline(long deadline) {
        audioTimerHandler.removeCallbacks(sleepDeadline);
        sleepTimerEnd = deadline;
        if (deadline > 0) audioTimerHandler.postDelayed(sleepDeadline, Math.max(0, deadline - System.currentTimeMillis()));
    }

    private void onSleepDeadline() {
        if (destroyedFlag || sleepTimerEnd == 0) return;
        if (sleepTimerEnd > System.currentTimeMillis()) {
            setSleepDeadline(sleepTimerEnd);
            return;
        }
        sleepTimerEnd = 0;
        fxFadeFactor = 1.0f;
        if (nativeAudioActive) {
            pauseNativeAudioInternal(true);
            applyEffectiveVolume(Math.max(0f, Math.min(1.0f, fxLoudnessGain * fxFadeFactor)));
        }
    }

    void attach(MainActivity host) {
        client = new WeakReference<>(host);
        webReady = false;
        checkOverlayPermission();
    }

    void detach(MainActivity host) {
        if (client.get() != host) return;
        client.clear();
        webReady = false;
        if (webOnlyPlaying()) {
            webIsPlaying = false;
            service.endSession();
        }
        prepareDetachedNext();
    }

    void checkOverlayPermission() {
        if (pendingOverlayAfterGrant && androidOverlayLyricsEnabled) {
            setAndroidOverlayLyricsEnabled(true, false);
        }
    }

    private void runOnUiThread(Runnable action) {
        if (Looper.myLooper() == Looper.getMainLooper()) action.run();
        else audioTimerHandler.post(action);
    }

    boolean playing() {
        return !destroyedFlag && (nativeAudioActive ? nativeAudioPlaying : webIsPlaying);
    }

    boolean isWebReady() {
        return webReady;
    }

    boolean webOnlyPlaying() {
        return !nativeAudioActive && webIsPlaying;
    }

    private boolean hasSession() {
        return !destroyedFlag && nativeAudioActive && (nativeAudioPrepared || activePlayer != null || usbConfigured());
    }

    boolean canContinueDetached() {
        return hasSession() && (nativeAudioPlaying || nativeAudioAutoPlay || resumeOnGainGeneration == audioLoadGeneration);
    }

    // Called on the JS bridge thread. Do not wait on the UI thread or call MediaPlayer here.
    String snapshot() {
        int generation = audioLoadGeneration;
        JSONObject state = queue.snapshot();
        if (generation != audioLoadGeneration) state = queue.snapshot();
        if (state.length() == 0) return FengPlaybackQueue.restore(this).toString();
        String id = nativeCurrentTrackId;
        if (hasSession() && !id.isEmpty()) {
            try {
                if (!id.equals(state.optString("trackId"))) {
                    // A transition finished while the queue array was copied.
                    state.put("trackId", id);
                    state.put("currentTime", 0);
                    state.put("duration", nativeCurrentDurationSec);
                }
                state.put("live", true);
                state.put("sleepTimerEnd", sleepTimerEnd);
                state.put("playing", nativeAudioPlaying);
                state.put("title", nativeCurrentTitle);
                state.put("artist", nativeCurrentArtist);
                state.put("album", nativeCurrentAlbum);
                String trFrom = lastTransitionFromTrackId;
                String trReason = lastTransitionReason;
                if (trFrom != null && !trFrom.isEmpty() && trReason != null && !trReason.isEmpty()) {
                    state.put("lastTransitionFromTrackId", trFrom);
                    state.put("lastTransitionReason", trReason);
                    state.put("lastTransitionPlayedSec", lastTransitionPlayedSec);
                }
            } catch (Exception ignored) {}
        }
        return state.toString();
    }

    private double position() {
        if (pendingSeekMs >= 0) {
            if (pendingSeekSetNs > 0L && (System.nanoTime() - pendingSeekSetNs) > 1_500_000_000L) {
                pendingSeekMs = -1;
                pendingSeekSetNs = 0L;
            } else {
                return pendingSeekMs / 1000.0;
            }
        }
        if (usbConfigured()) {
            return usbPositionSec();
        }
        if (nativeAudioPrepared && activePlayer != null) {
            try { return Math.max(0, activePlayer.getCurrentPosition()) / 1000.0; } catch (Exception ignored) {}
        }
        return nativePendingResumeMs / 1000.0;
    }

    private void seekPlayer(MediaPlayer player, int ms) {
        final int seq = ++pendingSeekSeq;
        pendingSeekMs = ms;
        pendingSeekSetNs = System.nanoTime();
        try {
            player.setOnSeekCompleteListener(completed -> {
                if (completed == activePlayer && pendingSeekSeq == seq) {
                    pendingSeekMs = -1;
                    pendingSeekSetNs = 0L;
                }
            });
            player.seekTo(ms);
        } catch (Exception ignored) {
            pendingSeekMs = -1;
            pendingSeekSetNs = 0L;
        }
    }

    void saveProgress() {
        saveProgress(false);
    }

    void saveProgress(boolean sync) {
        if (hasSession()) queue.checkpoint(nativeCurrentTrackId, position(), nativeCurrentDurationSec, nativePlaybackRate);
        if (sync) queue.flushSync();
        else queue.flush();
    }

    void stopFromSystem() {
        setSleepDeadline(0);
        fxFadeFactor = 1.0f;
        if (nativeAudioActive) {
            pauseNativeAudioInternal(true);
            saveProgress();
        } else if (webIsPlaying) {
            dispatchStringToWeb("__fengWidgetCommand", "pause");
        }
        webIsPlaying = false;
        removeAndroidOverlayLyrics();
        service.endSession();
    }

    void taskRemoved(boolean keepPlaying) {
        webReady = false;
        saveProgress(true);
        if (keepPlaying && canContinueDetached()) {
            client.clear();
            prepareDetachedNext();
            return;
        }
        stopFromSystem();
        client.clear();
    }

    void close() {
        if (destroyedFlag) return;
        saveProgress(true);
        destroyedFlag = true;
        audioLoadGeneration++;
        client.clear();
        try { service.unregisterReceiver(noisyReceiver); } catch (Exception ignored) {}
        removeAndroidOverlayLyrics();
        releaseNextGaplessPlayer();
        releaseActivePlayerOnly();
        if (usbAudio != null) usbAudio.close();
        abandonAudioFocus();
        widgetSyncHandler.removeCallbacksAndMessages(null);
        audioTimerHandler.removeCallbacksAndMessages(null);
        coverExecutor.shutdownNow();
        gaplessExecutor.shutdownNow();
        playerLifecycleExecutor.shutdownNow();
        getSharedPreferences(MainActivity.WIDGET_PREF_NAME, MODE_PRIVATE)
            .edit().putBoolean("w_playing", false).apply();
        FengWidgetProvider.refreshAll(getApplicationContext());
    }

    private void dispatchStringToWeb(String callback, String value) {
        MainActivity host = client.get();
        if (host != null) host.evaluatePlaybackScript("window." + callback + " && window."
            + callback + "(" + JSONObject.quote(value) + ");");
    }

    boolean dispatch(String cmd) {
        if (destroyedFlag || cmd == null) return false;
        if (hasSession()) {
            if ("pause".equals(cmd) || ("toggle".equals(cmd) && (nativeAudioPlaying || nativeAudioAutoPlay))) {
                pauseNativeAudioInternal(true);
                return true;
            }
            if ("play".equals(cmd) || "toggle".equals(cmd)) {
                if (!nativeAudioPlaying) resumeNativeAudioInternal(true);
                return true;
            }
            if (cmd.startsWith("seek:")) {
                try { seekNativeAudioInternal(Long.parseLong(cmd.substring(5)) / 1000.0, true); }
                catch (NumberFormatException e) { return false; }
                return true;
            }
            // With an attached page its queue also handles online resolution and listening history.
            if ((!webReady || client.get() == null) && ("next".equals(cmd) || "prev".equals(cmd))) {
                boolean forward = "next".equals(cmd);
                if (!forward && position() > 4) {
                    seekNativeAudioInternal(0, true);
                    return true;
                }
                JSONObject spec = forward && !queue.repeatOne() ? nextUpSpec : null;
                if (spec == null) spec = queue.adjacent(nativeCurrentTrackId, forward, false);
                if (spec == null) return false;
                recordTransition(nativeCurrentTrackId, forward ? "manual_next" : "manual_prev", position());
                detachedErrorRetries = 0;
                loadNativeAudioFromPayload(spec, true);
                return true;
            }
        } else if (nativeAudioActive && (!webReady || client.get() == null) && !nativeCurrentTrackId.isEmpty()
                && ("next".equals(cmd) || "prev".equals(cmd))) {
            boolean forward = "next".equals(cmd);
            JSONObject spec = queue.adjacent(nativeCurrentTrackId, forward, false);
            if (spec == null) return false;
            recordTransition(nativeCurrentTrackId, forward ? "manual_next" : "manual_prev", 0.0);
            detachedErrorRetries = 0;
            loadNativeAudioFromPayload(spec, true);
            return true;
        }
        if (!webReady || client.get() == null) return false;
        dispatchStringToWeb("__fengWidgetCommand", cmd);
        return true;
    }

    private void recordTransition(String fromTrackId, String reason, double playedSec) {
        lastTransitionFromTrackId = fromTrackId != null ? fromTrackId : "";
        lastTransitionReason = reason != null ? reason : "";
        lastTransitionPlayedSec = playedSec > 0 && Double.isFinite(playedSec) ? playedSec : 0.0;
    }

    private void prepareDetachedNext() {
        if (webReady || nextUpSpec != null || !nativeAudioActive || !nativeAudioAutoPlay) return;
        nextUpSpec = queue.adjacent(nativeCurrentTrackId, true, true);
        if (nextUpSpec != null) armNextGaplessIfPossible();
    }

    private void publishPlayback(boolean playing, String title, String artist, String album,
            double elapsedSec, double durationSec, boolean forceMeta) {
        if (destroyedFlag) return;
        if (hasSession()) {
            queue.checkpoint(nativeCurrentTrackId, elapsedSec, durationSec, nativePlaybackRate);
            if (!playing) queue.flush();
        }
        webIsPlaying = playing;
        MainActivity host = client.get();
        if (playing && host != null) host.requestNotifPermissionIfNeeded();
        if (playing && androidOverlayLyricsEnabled && overlayLyricView == null) {
            setAndroidOverlayLyricsEnabled(true, false);
        }
        service.publish(playing, title, artist, album, elapsedSec, durationSec, usbConfigured() ? 1.0f : nativePlaybackRate, forceMeta);
    }

    private boolean requestAudioFocus() {
        if (focusHeld) return true;
        if (destroyedFlag) return false;
        try {
            if (audioManager == null) {
                audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            }
            if (audioManager == null) return false;
            final int result;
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
                result = audioManager.requestAudioFocus(audioFocusRequest);
            } else {
                result = audioManager.requestAudioFocus(focusChangeListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
            }
            focusHeld = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        } catch (Exception ignored) { focusHeld = false; }
        return focusHeld;
    }

    private void applyPlaybackSpeed(MediaPlayer player) {
        applyPlaybackSpeed(player, nativePlaybackRate);
    }

    private void applyPlaybackSpeed(MediaPlayer player, float targetSpeed) {
        // A nonzero PlaybackParams speed can start a paused MediaPlayer.
        if (player == null || !focusHeld || !nativeAudioAutoPlay || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        float clamped = Math.max(0.25f, Math.min(2.0f, targetSpeed));
        try {
            PlaybackParams params = player.getPlaybackParams();
            if (Math.abs(params.getSpeed() - clamped) > 0.001f || Math.abs(params.getPitch() - 1.0f) > 0.001f) {
                // Explicit pitch=1.0f enforces pitch-preserving time-stretch on Android MediaPlayer
                player.setPlaybackParams(params.setPitch(1.0f).setSpeed(clamped));
            }
        } catch (Exception ignored) {}
    }

    private void abandonAudioFocus() {
        resumeOnGainGeneration = -1;
        focusHeld = false;
        focusVolume = 1f;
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
        if (destroyedFlag) return;
        final int generation = audioLoadGeneration;
        final String json = extra != null ? extra.toString() : "{}";
        runOnUiThread(() -> {
            MainActivity host = client.get();
            if (host != null && !destroyedFlag && generation == audioLoadGeneration) {
                host.evaluatePlaybackScript("window.__fengNativeAudioEvent && window.__fengNativeAudioEvent("
                    + JSONObject.quote(type) + "," + json + ");");
            }
        });
    }

    private List<PeqBandSpec> parsePeqBandsArray(JSONArray arr) {
        if (arr == null || arr.length() == 0) return Collections.emptyList();
        int n = Math.min(15, arr.length());
        List<PeqBandSpec> out = new ArrayList<>(n);
        for (int i = 0; i < n; i++) {
            JSONObject item = arr.optJSONObject(i);
            if (item == null) continue;
            String rawType = item.optString("type", "PK").toUpperCase(Locale.US);
            String type = "LS".equals(rawType) ? "LS" : ("HS".equals(rawType) ? "HS" : "PK");
            double freq = item.optDouble("freq", 1000.0);
            double gain = item.optDouble("gain", 0.0);
            double q = item.optDouble("q", 1.0);
            if (!Double.isFinite(freq) || !Double.isFinite(gain)) continue;
            out.add(new PeqBandSpec(
                type,
                Math.max(20.0, Math.min(20000.0, freq)),
                Math.max(-24.0, Math.min(12.0, gain)),
                Math.max(0.1, Math.min(20.0, Double.isFinite(q) && q > 0 ? q : 1.0))
            ));
        }
        return out;
    }

    private static double evalSingleBiquadDb(String type, double fc, double gainDb, double q, double evalFreq, double sampleRate) {
        if (Math.abs(gainDb) < 1e-4) return 0.0;
        double safeFc = Math.max(20.0, Math.min(sampleRate * 0.45, fc));
        double A = Math.pow(10.0, gainDb / 40.0);
        double w0 = 2.0 * Math.PI * safeFc / sampleRate;
        double cosW0 = Math.cos(w0);
        double sinW0 = Math.sin(w0);
        double safeQ = Math.max(0.1, Math.min(20.0, q));
        double b0, b1, b2, a0, a1, a2;
        if ("LS".equals(type)) {
            double alpha = sinW0 / 2.0 * Math.sqrt((A + 1.0 / A) * (1.0 / Math.max(0.25, safeQ) - 1.0) + 2.0);
            double twoSqrtAAlpha = 2.0 * Math.sqrt(A) * alpha;
            b0 = A * ((A + 1.0) - (A - 1.0) * cosW0 + twoSqrtAAlpha);
            b1 = 2.0 * A * ((A - 1.0) - (A + 1.0) * cosW0);
            b2 = A * ((A + 1.0) - (A - 1.0) * cosW0 - twoSqrtAAlpha);
            a0 = (A + 1.0) + (A - 1.0) * cosW0 + twoSqrtAAlpha;
            a1 = -2.0 * ((A - 1.0) + (A + 1.0) * cosW0);
            a2 = (A + 1.0) + (A - 1.0) * cosW0 - twoSqrtAAlpha;
        } else if ("HS".equals(type)) {
            double alpha = sinW0 / 2.0 * Math.sqrt((A + 1.0 / A) * (1.0 / Math.max(0.25, safeQ) - 1.0) + 2.0);
            double twoSqrtAAlpha = 2.0 * Math.sqrt(A) * alpha;
            b0 = A * ((A + 1.0) + (A - 1.0) * cosW0 + twoSqrtAAlpha);
            b1 = -2.0 * A * ((A - 1.0) + (A + 1.0) * cosW0);
            b2 = A * ((A + 1.0) + (A - 1.0) * cosW0 - twoSqrtAAlpha);
            a0 = (A + 1.0) - (A - 1.0) * cosW0 + twoSqrtAAlpha;
            a1 = 2.0 * ((A - 1.0) - (A + 1.0) * cosW0);
            a2 = (A + 1.0) - (A - 1.0) * cosW0 - twoSqrtAAlpha;
        } else {
            double alpha = sinW0 / (2.0 * safeQ);
            b0 = 1.0 + alpha * A;
            b1 = -2.0 * cosW0;
            b2 = 1.0 - alpha * A;
            a0 = 1.0 + alpha / A;
            a1 = -2.0 * cosW0;
            a2 = 1.0 - alpha / A;
        }
        double w = 2.0 * Math.PI * Math.max(10.0, Math.min(sampleRate * 0.49, evalFreq)) / sampleRate;
        double cw = Math.cos(w);
        double sw = Math.sin(w);
        double c2w = Math.cos(2.0 * w);
        double s2w = Math.sin(2.0 * w);
        double numR = b0 + b1 * cw + b2 * c2w;
        double numI = -(b1 * sw + b2 * s2w);
        double denR = a0 + a1 * cw + a2 * c2w;
        double denI = -(a1 * sw + a2 * s2w);
        double mag2 = (numR * numR + numI * numI) / Math.max(1e-18, denR * denR + denI * denI);
        return 10.0 * Math.log10(Math.max(1e-12, mag2));
    }

    private double evalAndroidEqCascadeDbAtFreq(double evalFreq, double sampleRate) {
        double total = 0.0;
        String[] toneTypes = new String[]{"LS", "PK", "PK", "PK", "HS"};
        double[] toneFreqs = new double[]{60.0, 230.0, 910.0, 3600.0, 14000.0};
        for (int i = 0; i < 5; i++) {
            total += evalSingleBiquadDb(toneTypes[i], toneFreqs[i], fxEqGains[i], 1.0, evalFreq, sampleRate);
        }
        List<PeqBandSpec> peqs = fxPeqBands;
        if (peqs != null) {
            for (int i = 0; i < peqs.size(); i++) {
                PeqBandSpec b = peqs.get(i);
                total += evalSingleBiquadDb(b.type, b.freq, b.gain, b.q, evalFreq, sampleRate);
            }
        }
        return total;
    }

    private void emitAndroidEqBackend(String backend) {
        if (backend == null) backend = "";
        if (backend.equals(activeAndroidEqBackend)) return;
        activeAndroidEqBackend = backend;
        try {
            JSONObject ev = new JSONObject();
            ev.put("androidEqBackend", backend);
            emitNativeAudioEvent("eqBackend", ev);
        } catch (Exception ignored) {}
    }

    private void releaseHwEqualizer() {
        if (hwDynamicsEq != null) {
            try { hwDynamicsEq.release(); } catch (Throwable ignored) {}
            hwDynamicsEq = null;
        }
        if (hwEqualizer != null) {
            try { hwEqualizer.release(); } catch (Exception ignored) {}
            hwEqualizer = null;
        }
    }

    private void attachAndApplyHwEqualizer(MediaPlayer mp) {
        releaseHwEqualizer();
        if (usbConfigured()) {
            emitAndroidEqBackend("usbBypass");
            return;
        }
        if (mp == null || !fxEqEnabled) return;
        try {
            int sessionId = mp.getAudioSessionId();
            if (sessionId == 0) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                try {
                    DynamicsProcessing.Config cfg = new DynamicsProcessing.Config.Builder(
                        DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION,
                        2,
                        true, ISO_31_CUTOFFS_HZ.length,
                        false, 0,
                        false, 0,
                        true
                    ).build();
                    DynamicsProcessing dp = new DynamicsProcessing(0, sessionId, cfg);
                    hwDynamicsEq = dp;
                    applyHwEqualizerGains();
                    emitAndroidEqBackend("dynamicsProcessing31");
                    return;
                } catch (Throwable ignored) {
                    if (hwDynamicsEq != null) {
                        try { hwDynamicsEq.release(); } catch (Throwable ignored2) {}
                        hwDynamicsEq = null;
                    }
                }
            }
            Equalizer eq = new Equalizer(0, sessionId);
            hwEqualizer = eq;
            applyHwEqualizerGains();
            emitAndroidEqBackend("legacyEqualizer5");
        } catch (Exception ignored) {}
    }

    private void applyHwEqualizerGains() {
        if (usbConfigured()) {
            releaseHwEqualizer();
            emitAndroidEqBackend("usbBypass");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && hwDynamicsEq != null) {
            try {
                DynamicsProcessing dp = hwDynamicsEq;
                dp.setEnabled(fxEqEnabled);
                if (!fxEqEnabled) return;
                DynamicsProcessing.Eq preEq = new DynamicsProcessing.Eq(true, true, ISO_31_CUTOFFS_HZ.length);
                for (int i = 0; i < ISO_31_CUTOFFS_HZ.length; i++) {
                    double db = evalAndroidEqCascadeDbAtFreq(ISO_31_CENTERS_HZ[i], 48000.0);
                    float clampedDb = (float) Math.max(-24.0, Math.min(12.0, db));
                    preEq.setBand(i, new DynamicsProcessing.EqBand(true, ISO_31_CUTOFFS_HZ[i], clampedDb));
                }
                dp.setPreEqAllChannelsTo(preEq);
                float preampDb = fxEqPreampGain < 0.999f
                    ? (float) Math.max(-24.0, Math.min(0.0, 20.0 * Math.log10(Math.max(0.06, (double) fxEqPreampGain))))
                    : 0.0f;
                dp.setInputGainAllChannelsTo(preampDb);
                DynamicsProcessing.Limiter limiter = new DynamicsProcessing.Limiter(true, true, 0, 1.0f, 50.0f, 10.0f, -0.5f, 0.0f);
                dp.setLimiterAllChannelsTo(limiter);
                return;
            } catch (Throwable ignored) {}
        }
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
        String p = fxReverbPreset != null ? fxReverbPreset : "off";
        if ("off".equals(p)) {
            try { mp.setAuxEffectSendLevel(0f); } catch (Throwable ignored) {}
            return;
        }
        try {
            // PresetReverb is an auxiliary effect and must be bound to global session 0,
            // then attached to MediaPlayer with a nonzero aux send level.
            PresetReverb rev = new PresetReverb(0, 0);
            hwReverb = rev;
            mp.attachAuxEffect(rev.getId());
            applyHwReverbPreset();
        } catch (Throwable ignored) {
            releaseHwReverb();
        }
    }

    private void applyHwReverbPreset() {
        PresetReverb rev = hwReverb;
        String p = fxReverbPreset != null ? fxReverbPreset : "off";
        float sendLevel = 0f;
        try {
            if ("hall".equals(p)) {
                if (rev != null) { rev.setPreset(PresetReverb.PRESET_LARGEHALL); rev.setEnabled(true); }
                sendLevel = 0.55f;
            } else if ("livehouse".equals(p)) {
                if (rev != null) { rev.setPreset(PresetReverb.PRESET_MEDIUMHALL); rev.setEnabled(true); }
                sendLevel = 0.45f;
            } else if ("vinyl_room".equals(p)) {
                if (rev != null) { rev.setPreset(PresetReverb.PRESET_SMALLROOM); rev.setEnabled(true); }
                sendLevel = 0.38f;
            } else if ("midnight".equals(p)) {
                if (rev != null) { rev.setPreset(PresetReverb.PRESET_PLATE); rev.setEnabled(true); }
                sendLevel = 0.48f;
            } else {
                if (rev != null) { rev.setPreset(PresetReverb.PRESET_NONE); rev.setEnabled(false); }
                sendLevel = 0f;
            }
            synchronized (audioLock) {
                if (activePlayer != null) {
                    if (rev != null && sendLevel > 0f) {
                        activePlayer.attachAuxEffect(rev.getId());
                    }
                    activePlayer.setAuxEffectSendLevel(sendLevel);
                }
            }
        } catch (Throwable ignored) {}
    }

    private void stopFadingOutPlayer() {
        stopFadingOutPlayer(true);
    }

    private void stopFadingOutPlayer(boolean cancelled) {
        boolean wasCrossfading = crossfadeInProgress;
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
        if (wasCrossfading) {
            applyEffectiveVolume(Math.max(0f, Math.min(1.0f, fxLoudnessGain * fxFadeFactor)));
            synchronized (audioLock) {
                if (activePlayer != null && nativeAudioPrepared && nativeAudioPlaying) {
                    applyPlaybackSpeed(activePlayer, nativePlaybackRate);
                }
            }
            if (cancelled) {
                emitNativeAudioEvent("transitionCancelled", new JSONObject());
            }
        }
    }

    private void beginNativeCrossfade(double fadeDurSec) {
        if (destroyedFlag || crossfadeInProgress || !nativeAudioAutoPlay || !focusHeld || usbConfigured()) return;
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
            currentSpec = new JSONObject();
        }
        crossfadeInProgress = true;
        try { outgoing.setOnCompletionListener(null); } catch (Exception ignored) {}
        try { outgoing.setOnErrorListener(null); } catch (Exception ignored) {}
        final String prevTid = nativeCurrentTrackId;
        final double prevDur = nativeCurrentDurationSec;
        final String nextTid = next.optString("trackId", "");
        recordTransition(prevTid, "auto_ended", prevDur);
        nextUpSpec = null;
        pendingSeekMs = -1;
        pendingSeekSetNs = 0L;
        detachedErrorRetries = 0;
        if (sleepTimerEnd == 0) fxFadeFactor = 1.0f;
        fxLoudnessGain = (float) Math.max(0.25, Math.min(2.0, next.optDouble("loudnessGain", 1.0)));
        nativeCurrentTrackId = nextTid;
        service.clearArtwork();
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
        final int trimMs = (int) Math.round(Math.max(0.0, Math.min(4.0, next.optDouble("smartHeadTrimSec", 0.0))) * 1000.0);
        final double rawRatio = next.optDouble("smartStartTempoRatio", 1.0);
        final boolean useTempoGlide = "smart".equals(fxTransitionMode) && fxSmartBeatMatchEnabled
            && Double.isFinite(rawRatio) && rawRatio >= 0.92 && rawRatio <= 1.08 && Math.abs(rawRatio - 1.0) > 0.002;
        final float startTempoRatio = useTempoGlide ? (float) rawRatio : 1.0f;
        try {
            inRef.setVolume(0f, 0f);
            applyPlaybackSpeed(inRef, nativePlaybackRate * startTempoRatio);
            if (trimMs > 50 && dMs > 0 && trimMs < dMs - 1000) {
                try { inRef.seekTo(trimMs); } catch (Exception ignored) {}
            }
            inRef.start();
        } catch (Exception e) {
            stopFadingOutPlayer();
            handleNativeAudioError(nextGen, e.getMessage());
            return;
        }
        publishPlayback(true, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, 0, nativeCurrentDurationSec, true);
        String nextCover = next.optString("cover", "");
        scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, true, 0, nativeCurrentDurationSec, true, nextCover, nativeCurrentQuality);
        try {
            JSONObject ev = new JSONObject();
            ev.put("trackId", nextTid);
            ev.put("duration", nativeCurrentDurationSec);
            ev.put("crossfade", true);
            ev.put("transitionDuration", Math.max(0.35, fadeDurSec));
            ev.put("transitionMode", "smart".equals(fxTransitionMode) ? "smart" : "fixed");
            if (useTempoGlide) ev.put("beatMatched", true);
            long trToken = next.optLong("transitionToken", 0L);
            long qRev = next.optLong("queueRevision", 0L);
            if (trToken > 0L) ev.put("transitionToken", trToken);
            if (qRev > 0L) ev.put("queueRevision", qRev);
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
                float outV = (float) Math.cos(t * Math.PI * 0.5) * baseVol * focusVolume;
                float inV = (float) Math.sin(t * Math.PI * 0.5) * baseVol * focusVolume;
                synchronized (audioLock) {
                    if (fadingOutPlayer == outRef) {
                        try { outRef.setVolume(outV, outV); } catch (Exception ignored) {}
                    }
                    if (activePlayer == inRef) {
                        try { inRef.setVolume(inV, inV); } catch (Exception ignored) {}
                        // Smooth pitch-preserving tempo glide back to nativePlaybackRate (~10Hz update)
                        if (useTempoGlide && (step[0] % 4 == 0 || step[0] >= totalSteps)) {
                            double s = t * t * (3.0 - 2.0 * t);
                            float curRatio = (float) (startTempoRatio + (1.0 - startTempoRatio) * s);
                            applyPlaybackSpeed(inRef, nativePlaybackRate * curRatio);
                        }
                    }
                }
                if (step[0] < totalSteps) {
                    audioTimerHandler.postDelayed(this, 25L);
                } else {
                    currentAppliedVol = baseVol;
                    stopFadingOutPlayer(false);
                }
            }
        };
        audioTimerHandler.post(crossfadeTimerTask);
        startAudioTimeTicker();
        prepareDetachedNext();
    }

    private void applyEffectiveVolume(float vol) {
        float clamped = Math.max(0f, Math.min(1.0f, vol));
        currentAppliedVol = clamped;
        clamped *= focusVolume;
        JSONObject nextSpec = nextUpSpec;
        float nextClamped = clamped;
        if (nextSpec != null) {
            float nextGain = (float) Math.max(0.25, Math.min(2.0, nextSpec.optDouble("loudnessGain", 1.0)));
            nextClamped = Math.max(0f, Math.min(1.0f, nextGain * fxFadeFactor)) * focusVolume;
        }
        synchronized (audioLock) {
            if (activePlayer != null) {
                try { activePlayer.setVolume(clamped, clamped); } catch (Exception ignored) {}
                if (nextGaplessArmed && nextGaplessPlayer != null) {
                    try { nextGaplessPlayer.setVolume(nextClamped, nextClamped); } catch (Exception ignored) {}
                }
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

    private int widgetPositionBucket = -1;
    private int widgetSecondBucket = -1;
    private volatile boolean appInForeground = false;

    private boolean isScreenInteractive() {
        try {
            android.os.PowerManager pm = (android.os.PowerManager) getApplicationContext().getSystemService(Context.POWER_SERVICE);
            if (pm == null) return true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) {
                return pm.isInteractive();
            }
            @SuppressWarnings("deprecation")
            boolean on = pm.isScreenOn();
            return on;
        } catch (Throwable ignored) {
            return true;
        }
    }

    private void syncWidgetProgressTick(double curSec, double durSec) {
        if (durSec <= 1.0) return;
        int secBucket = Math.max(0, (int) Math.floor(curSec));
        if (secBucket != widgetSecondBucket) {
            widgetSecondBucket = secBucket;
            boolean hasWidgets = FengWidgetProvider.hasInstalledWidgets();
            // Persist elapsed every 30s (only when widgets exist) so launcher onUpdate stays fresh without flash churn
            if (hasWidgets && secBucket % 30 == 0) {
                getSharedPreferences(MainActivity.WIDGET_PREF_NAME, MODE_PRIVATE)
                    .edit()
                    .putFloat("w_elapsed", (float) Math.max(0.0, curSec))
                    .putFloat("w_duration", (float) Math.max(0.0, durSec))
                    .apply();
            }
            // Skip home-screen widget Binder IPC while app is foregrounded or no widget is installed
            if (!appInForeground && FengWidgetProvider.hasInstalledWidgets()) {
                FengWidgetProvider.refreshProgressOnly(getApplicationContext(), curSec, durSec);
            }
        }
    }

    private void startAudioTimeTicker() {
        widgetPositionBucket = -1;
        widgetSecondBucket = -1;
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
                            curSec = position();
                            if (durSec <= 0.0) {
                                int dMs = activePlayer.getDuration();
                                if (dMs > 0) {
                                    durSec = dMs / 1000.0;
                                    nativeCurrentDurationSec = durSec;
                                }
                            }
                        } catch (Exception ignored) {}
                    }
                }
                boolean hasClient = (client.get() != null);
                boolean screenOn = isScreenInteractive();
                if (playingNow) {
                    if (nextArmPending && !nextGaplessArmed && !nextCrossfadeReady && nextUpSpec != null
                        && durSec > 0.0 && (durSec - curSec) <= NEXT_PREARM_WINDOW_SEC) {
                        nextArmPending = false;
                        armNextGaplessIfPossible();
                    }
                    if (!crossfadeInProgress && fxFadeEnabled && fxFadeSecs >= 0.5 && nextCrossfadeReady && nextGaplessPlayer != null && nextUpSpec != null
                        && durSec > fxFadeSecs * 2.0 + 1.5 && (durSec - curSec) <= fxFadeSecs && (durSec - curSec) > 0.12) {
                        beginNativeCrossfade(Math.max(0.35, Math.min(fxFadeSecs, durSec - curSec)));
                        return;
                    }
                    queue.checkpoint(nativeCurrentTrackId, curSec, durSec, nativePlaybackRate);
                    int bucket = (int) (curSec / 10);
                    if (widgetPositionBucket >= 0 && bucket != widgetPositionBucket) {
                        service.publish(true, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum,
                            curSec, durSec, nativePlaybackRate, false);
                    }
                    widgetPositionBucket = bucket;
                    syncWidgetProgressTick(curSec, durSec);
                    if (screenOn) {
                        updateAndroidNativeLyricsForTime(curSec, false);
                    }
                    // Only push 4Hz JS timeupdate while app is actively foregrounded
                    if (hasClient && appInForeground) {
                        try {
                            JSONObject extra = new JSONObject();
                            extra.put("currentTime", curSec);
                            extra.put("duration", durSec);
                            emitNativeAudioEvent("timeupdate", extra);
                        } catch (Exception ignored) {}
                    }
                }
                // A transient buffering interval must not permanently stop the ticker.
                // Slow down in background / screen-off (outside crossfade window) to save battery.
                long delayMs = 250L;
                if (!appInForeground) {
                    boolean nearCrossfade = !crossfadeInProgress && fxFadeEnabled && fxFadeSecs >= 0.5
                        && nextCrossfadeReady && nextGaplessPlayer != null && nextUpSpec != null
                        && durSec > 0 && (durSec - curSec) <= (fxFadeSecs + 3.0);
                    if (!nearCrossfade) {
                        if (!screenOn) {
                            delayMs = 1500L;
                        } else if (!androidOverlayLyricsEnabled) {
                            delayMs = 1000L;
                        }
                    }
                }
                if (nativeAudioPlaying && audioTimeTicker == this) audioTimerHandler.postDelayed(this, delayMs);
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

    private void releasePlayerAsync(MediaPlayer mp, boolean callStop) {
        if (mp == null) return;
        try {
            playerLifecycleExecutor.execute(() -> {
                if (callStop) {
                    try { mp.stop(); } catch (Exception ignored) {}
                }
                try { mp.release(); } catch (Exception ignored) {}
            });
        } catch (Throwable ignored) {
            if (callStop) {
                try { mp.stop(); } catch (Exception e2) {}
            }
            try { mp.release(); } catch (Exception e2) {}
        }
    }

    private void releaseNextGaplessPlayer() {
        nextArmGeneration++;
        nextArmPending = false;
        MediaPlayer toRelease = null;
        synchronized (audioLock) {
            if (nextGaplessPlayer != null) {
                try {
                    if (activePlayer != null) activePlayer.setNextMediaPlayer(null);
                } catch (Exception ignored) {}
                toRelease = nextGaplessPlayer;
                nextGaplessPlayer = null;
                nextGaplessArmed = false;
                nextCrossfadeReady = false;
            }
        }
        releasePlayerAsync(toRelease, false);
    }

    private void cancelPrepareTimeout() {
        if (prepareTimeout != null) audioTimerHandler.removeCallbacks(prepareTimeout);
        prepareTimeout = null;
    }

    private void releaseActivePlayerOnly() {
        cancelPrepareTimeout();
        releaseUsbOutput();
        currentSpec = new JSONObject();
        stopAudioTimeTicker();
        stopFadingOutPlayer();
        if (audioVolumeRampTask != null) {
            audioTimerHandler.removeCallbacks(audioVolumeRampTask);
            audioVolumeRampTask = null;
        }
        releaseHwEqualizer();
        releaseHwReverb();
        MediaPlayer toRelease = null;
        synchronized (audioLock) {
            if (activePlayer != null) {
                try { activePlayer.setNextMediaPlayer(null); } catch (Exception ignored) {}
                toRelease = activePlayer;
                activePlayer = null;
            }
        }
        releasePlayerAsync(toRelease, true);
        nativeAudioPrepared = false;
        nativeAudioPlaying = false;
        pendingSeekMs = -1;
        pendingSeekSetNs = 0L;
    }

    private Map<String, String> buildHttpHeaders(String urlStr) {
        Map<String, String> headers = new HashMap<>();
        headers.put("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36");
        if (urlStr.contains("qqmusic") || urlStr.contains("qq.com")) {
            headers.put("Referer", "https://y.qq.com/");
        } else if (urlStr.contains("126.net") || urlStr.contains("163.com")) {
            headers.put("Referer", "https://music.163.com/");
        }
        return headers;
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
            mp.setDataSource(getApplicationContext(), Uri.parse(urlStr), buildHttpHeaders(urlStr));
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
                        spec.put("pcmEncoding", enc);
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
        // USB exclusive owns the DAC clock directly; gapless MediaPlayer preload is disabled while USB exclusive is on.
        if (usbAudio != null && usbAudio.isEnabled()) return;
        final boolean wantCrossfade = fxFadeEnabled && fxFadeSecs >= 0.5;
        if ((!gaplessEnabled && !wantCrossfade) || !nativeAudioActive || !nativeAudioPrepared || nextUpSpec == null) return;
        if (!focusHeld || !nativeAudioPlaying || !nativeAudioAutoPlay) return;
        final int armGeneration = nextArmGeneration;
        final JSONObject spec = nextUpSpec;
        final String nextUrl = spec.optString("url", "");
        final String forTid = spec.optString("forTrackId", "");
        final String nextTid = spec.optString("trackId", "");
        if (nextUrl.isEmpty() || nextTid.isEmpty()) return;
        if (!forTid.isEmpty() && !nativeCurrentTrackId.isEmpty() && !forTid.equals(nativeCurrentTrackId)) return;
        // Gapless / Crossfade pre-arm works on local files
        if (nextUrl.startsWith("http://") || nextUrl.startsWith("https://")) return;
        // Defer preparing second MediaPlayer until within ~22s of track end to avoid holding double mediaserver buffers (A-2.27)
        double curPos = 0.0;
        double durSec = nativeCurrentDurationSec;
        synchronized (audioLock) {
            if (activePlayer != null && nativeAudioPrepared) {
                curPos = position();
            }
        }
        if (durSec > NEXT_PREARM_WINDOW_SEC + 2.0 && (durSec - curPos) > NEXT_PREARM_WINDOW_SEC) {
            nextArmPending = true;
            return;
        }
        nextArmPending = false;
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
                        if (destroyedFlag || myGen != audioLoadGeneration || activePlayer == null || !nativeAudioPrepared
                                || armGeneration != nextArmGeneration || !nativeAudioAutoPlay || !focusHeld) {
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
                                float nextGain = (float) Math.max(0.25, Math.min(2.0, spec.optDouble("loudnessGain", 1.0)));
                                float vol = Math.max(0f, Math.min(1.0f, nextGain * fxFadeFactor));
                                np.setVolume(vol * focusVolume, vol * focusVolume);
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
        if (!nativeAudioAutoPlay || !focusHeld) {
            releaseNextGaplessPlayer();
            return;
        }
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
                currentSpec = new JSONObject();
            }
        }
        if (promoted != null && next != null) {
            final String prevTid = nativeCurrentTrackId;
            final double prevDur = nativeCurrentDurationSec;
            final String nextTid = next.optString("trackId", "");
            recordTransition(prevTid, "auto_ended", prevDur);
            nextUpSpec = null;
            pendingSeekMs = -1;
            pendingSeekSetNs = 0L;
            detachedErrorRetries = 0;
            if (sleepTimerEnd == 0) fxFadeFactor = 1.0f;
            fxLoudnessGain = (float) Math.max(0.25, Math.min(2.0, next.optDouble("loudnessGain", 1.0)));
            applyEffectiveVolume(fxLoudnessGain * fxFadeFactor);
            nativeCurrentTrackId = nextTid;
            service.clearArtwork();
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
            applyPlaybackSpeed(promoted);
            startAudioTimeTicker();
            publishPlayback(true, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, 0, nativeCurrentDurationSec, true);
            String nextCover = next.optString("cover", "");
            scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, true, 0, nativeCurrentDurationSec, true, nextCover, nativeCurrentQuality);
            try {
                JSONObject ev = new JSONObject();
                ev.put("trackId", nextTid);
                ev.put("duration", nativeCurrentDurationSec);
                ev.put("gapless", true);
                long trToken = next.optLong("transitionToken", 0L);
                long qRev = next.optLong("queueRevision", 0L);
                if (trToken > 0L) ev.put("transitionToken", trToken);
                if (qRev > 0L) ev.put("queueRevision", qRev);
                emitNativeAudioEvent("autoAdvanced", ev);
            } catch (Exception ignored) {}
            prepareDetachedNext();
            return;
        }
        // Fallback: if nextUpSpec is set (e.g. online stream), or detached/background queue has a local next track, load it natively
        if (next == null && (!webReady || client.get() == null)) {
            next = queue.adjacent(nativeCurrentTrackId, true, true);
        }
        if (next != null && !next.optString("url", "").isEmpty()) {
            String forTid = next.optString("forTrackId", "");
            if (forTid.isEmpty() || nativeCurrentTrackId.isEmpty() || forTid.equals(nativeCurrentTrackId)) {
                recordTransition(nativeCurrentTrackId, "auto_ended", nativeCurrentDurationSec);
                loadNativeAudioFromPayload(next, true);
                return;
            }
        }
        nativeAudioPlaying = false;
        nativeAudioAutoPlay = false;
        releaseUsbOutput();
        abandonAudioFocus();
        stopAudioTimeTicker();
        publishPlayback(false, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, nativeCurrentDurationSec, nativeCurrentDurationSec, true);
        scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, false,
            nativeCurrentDurationSec, nativeCurrentDurationSec, false, null, nativeCurrentQuality);
        queue.consumeStopAfterTrack();
        emitNativeAudioEvent("ended", new JSONObject());
    }

    private void handleNativeAudioError(int gen, String msg) {
        if (destroyedFlag || gen != audioLoadGeneration) return;
        final String failedTid = nativeCurrentTrackId;
        final boolean wasDetached = (!webReady || client.get() == null);
        final boolean wasAutoOrPlaying = nativeAudioAutoPlay || nativeAudioPlaying || nativeLoadingAutoAdvance;
        final boolean wasAutoAdv = nativeLoadingAutoAdvance;
        audioLoadGeneration++;
        nativeAudioPlaying = false;
        nativeAudioAutoPlay = false;
        nativeLoadingAutoAdvance = false;
        if (!failedTid.isEmpty()) queue.evict(failedTid);
        releaseNextGaplessPlayer();
        releaseActivePlayerOnly();
        abandonAudioFocus();
        stopAudioTimeTicker();
        if (wasDetached && wasAutoOrPlaying && detachedErrorRetries < 5 && !failedTid.isEmpty()) {
            JSONObject fallback = queue.adjacent(failedTid, true, true);
            if (fallback != null && !failedTid.equals(fallback.optString("trackId", ""))) {
                recordTransition(failedTid, "error_skip", 0.0);
                detachedErrorRetries++;
                loadNativeAudioFromPayload(fallback, true);
                return;
            }
        }
        if (wasDetached) {
            detachedErrorRetries = 0;
            scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, false, 0, nativeCurrentDurationSec, false, null, nativeCurrentQuality);
            service.endSession();
            return;
        }
        publishPlayback(false, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, 0, nativeCurrentDurationSec, true);
        scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, false, 0, nativeCurrentDurationSec, false, null, nativeCurrentQuality);
        try {
            JSONObject ev = new JSONObject();
            ev.put("trackId", failedTid);
            ev.put("isAutoAdvance", wasAutoAdv);
            ev.put("message", msg != null ? msg : "音频播放失败");
            emitNativeAudioEvent("error", ev);
        } catch (Exception ignored) {}
    }

    private void loadNativeAudioFromPayload(JSONObject body, boolean isAutoAdvance) {
        final String rawUrl = body.optString("url", "");
        if (rawUrl.isEmpty()) return;
        nextUpSpec = null;
        if (!isAutoAdvance) detachedErrorRetries = 0;
        queue.remember(body);
        final int myGen = ++audioLoadGeneration;
        releaseNextGaplessPlayer();
        releaseActivePlayerOnly();

        nativeAudioActive = true;
        webIsPlaying = false;
        nativeLoadingAutoAdvance = isAutoAdvance;
        nativeCurrentTrackId = body.optString("trackId", "");
        service.clearArtwork();
        nativeCurrentTitle = body.optString("title", "FENG MUSIC");
        nativeCurrentArtist = body.optString("artist", "");
        nativeCurrentAlbum = body.optString("album", "");
        nativeCurrentQuality = body.optString("qualityBadge", "LOSSLESS");
        setAndroidNativeLyrics(body.optJSONArray("lyrics"), body.optDouble("lyricOffset", 0.0));
        nativePlaybackRate = (float) Math.max(0.25, Math.min(2.0, isAutoAdvance ? nativePlaybackRate : body.optDouble("rate", 1.0)));
        nativePendingResumeMs = isAutoAdvance ? 0 : (int) Math.max(0, Math.round(body.optDouble("resumeTime", 0.0) * 1000.0));
        nativeAudioAutoPlay = isAutoAdvance || body.optBoolean("autoPlay", false);
        if (!nativeAudioAutoPlay || resumeOnGainGeneration != -1) abandonAudioFocus();
        nativeCurrentDurationSec = Math.max(0.0, body.optDouble("duration", 0.0));
        if (body.has("eqEnabled")) fxEqEnabled = body.optBoolean("eqEnabled", false);
        JSONArray eqArr = body.optJSONArray("eqGains");
        if (eqArr != null && eqArr.length() == 5) {
            for (int i = 0; i < 5; i++) {
                fxEqGains[i] = (float) Math.max(-12.0, Math.min(12.0, eqArr.optDouble(i, 0.0)));
            }
        }
        if (body.has("peqBands")) fxPeqBands = parsePeqBandsArray(body.optJSONArray("peqBands"));
        if (body.has("eqPreampGain")) fxEqPreampGain = (float) Math.max(0.06, Math.min(1.0, body.optDouble("eqPreampGain", 1.0)));
        if (body.has("loudnessGain")) fxLoudnessGain = (float) Math.max(0.25, Math.min(2.0, body.optDouble("loudnessGain", 1.0)));
        fxFadeFactor = body.has("fadeFactor")
            ? (float) Math.max(0.0, Math.min(1.0, body.optDouble("fadeFactor", 1.0)))
            : 1.0f;
        if (body.has("gaplessEnabled")) gaplessEnabled = body.optBoolean("gaplessEnabled", true);
        if (body.has("reverbPreset")) fxReverbPreset = body.optString("reverbPreset", "off");
        if (body.has("transitionMode")) fxTransitionMode = body.optString("transitionMode", "gapless");
        if (body.has("smartBeatMatchEnabled")) fxSmartBeatMatchEnabled = body.optBoolean("smartBeatMatchEnabled", true);
        if (body.has("fadeEnabled")) fxFadeEnabled = body.optBoolean("fadeEnabled", false);
        if (body.has("fadeSecs")) fxFadeSecs = Math.max(0.0, Math.min(8.0, body.optDouble("fadeSecs", 0.0)));

        if (nativeAudioAutoPlay && !service.beginSession(nativeCurrentTitle, nativeCurrentArtist)) {
            nativeAudioAutoPlay = false;
            emitNativeAudioEvent("pause", new JSONObject());
        }
        service.publish(false, nativeAudioAutoPlay, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum,
            nativePendingResumeMs / 1000.0, nativeCurrentDurationSec, nativePlaybackRate, true);
        final String effectiveUrl = rawUrl;
        final String coverStr = body.optString("cover", "");

        ensureUsbAudio();
        if (usbAudio != null && usbAudio.shouldTakePlayback()) {
            usbTrackGeneration = myGen;
            usbFallbackPayload = body;
            usbFallbackIsAutoAdvance = isAutoAdvance;
            usbCurrentCoverStr = coverStr;
            if (nativeAudioAutoPlay && !requestAudioFocus()) {
                nativeAudioAutoPlay = false;
                emitNativeAudioEvent("pause", new JSONObject());
            }
            Map<String, String> usbHeaders = (effectiveUrl.startsWith("http://") || effectiveUrl.startsWith("https://"))
                ? buildHttpHeaders(effectiveUrl)
                : null;
            if (usbAudio.startTrack(effectiveUrl, usbHeaders, nativePendingResumeMs, nativeAudioAutoPlay)) {
                queue.checkpoint(nativeCurrentTrackId, nativePendingResumeMs / 1000.0, nativeCurrentDurationSec, 1.0f);
                cancelPrepareTimeout();
                prepareTimeout = () -> {
                    if (!destroyedFlag && myGen == audioLoadGeneration && !nativeAudioPrepared) {
                        releaseUsbOutput();
                        handleNativeAudioError(myGen, "USB 独占音频加载超时");
                    }
                };
                audioTimerHandler.postDelayed(prepareTimeout, 60_000L);
                return;
            }
        }
        loadMediaPlayerFromPayload(effectiveUrl, coverStr, myGen, isAutoAdvance);
    }

    private void loadMediaPlayerFromPayload(String effectiveUrl, String coverStr, int myGen, boolean isAutoAdvance) {
        if (destroyedFlag || myGen != audioLoadGeneration) return;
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
                cancelPrepareTimeout();
                detachedErrorRetries = 0;
                nativeAudioPrepared = true;
                int dMs = 0;
                try { dMs = player.getDuration(); } catch (Exception ignored) {}
                if (dMs > 0) nativeCurrentDurationSec = dMs / 1000.0;
                double initialPosSec = 0.0;
                if (nativePendingResumeMs > 0 && dMs > 1000 && nativePendingResumeMs < dMs - 800) {
                    initialPosSec = nativePendingResumeMs / 1000.0;
                    seekPlayer(player, nativePendingResumeMs);
                }
                nativePendingResumeMs = 0;
                attachAndApplyHwEqualizer(player);
                attachAndApplyHwReverb(player);
                applyEffectiveVolume(Math.max(0f, Math.min(1.0f, fxLoudnessGain * fxFadeFactor)));
                if (nativeAudioAutoPlay && !service.beginSession(nativeCurrentTitle, nativeCurrentArtist)) {
                    nativeAudioAutoPlay = false;
                    emitNativeAudioEvent("pause", new JSONObject());
                }
                if (nativeAudioAutoPlay && !requestAudioFocus()) {
                    nativeAudioAutoPlay = false;
                    emitNativeAudioEvent("pause", new JSONObject());
                }
                if (nativeAudioAutoPlay) {
                    try {
                        applyPlaybackSpeed(player);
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
                notifyUsbSystemPlayback(nativeAudioPlaying, "MediaPlayer");
                probeTrackSpec(player, effectiveUrl, myGen, false);
                publishPlayback(nativeAudioPlaying, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, initialPosSec, nativeCurrentDurationSec, true);
                scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, nativeAudioPlaying, initialPosSec, nativeCurrentDurationSec, true, coverStr, nativeCurrentQuality);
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
                if (nextUpSpec == null) prepareDetachedNext();
                else armNextGaplessIfPossible();
            }));
            mp.setOnCompletionListener(player -> runOnUiThread(() -> handleNativeTrackCompleted(myGen)));
            mp.setOnErrorListener((player, what, extra) -> {
                runOnUiThread(() -> handleNativeAudioError(myGen, "音频播放失败 (" + what + "/" + extra + ")"));
                return true;
            });
            queue.checkpoint(nativeCurrentTrackId, nativePendingResumeMs / 1000.0, nativeCurrentDurationSec, nativePlaybackRate);
            prepareTimeout = () -> {
                if (!destroyedFlag && myGen == audioLoadGeneration && !nativeAudioPrepared) {
                    handleNativeAudioError(myGen, "音频加载超时");
                }
            };
            audioTimerHandler.postDelayed(prepareTimeout, 60_000L);
            playerLifecycleExecutor.execute(() -> {
                if (destroyedFlag || myGen != audioLoadGeneration) {
                    try { mp.release(); } catch (Exception ignored) {}
                    return;
                }
                try {
                    setMediaPlayerDataSource(mp, effectiveUrl);
                    boolean attached = false;
                    synchronized (audioLock) {
                        if (!destroyedFlag && myGen == audioLoadGeneration) {
                            activePlayer = mp;
                            attached = true;
                        }
                    }
                    if (!attached) {
                        try { mp.release(); } catch (Exception ignored) {}
                        return;
                    }
                    mp.prepareAsync();
                } catch (Exception e) {
                    try { mp.release(); } catch (Exception ignored) {}
                    runOnUiThread(() -> {
                        if (!destroyedFlag && myGen == audioLoadGeneration) {
                            handleNativeAudioError(myGen, e.getMessage());
                        }
                    });
                }
            });
        } catch (Exception e) {
            releasePlayerAsync(mp, false);
            handleNativeAudioError(myGen, e.getMessage());
        }
    }

    private void probeTrackSpec(MediaPlayer player, String url, int generation, boolean beforePrepare) {
        (beforePrepare ? gaplessExecutor : coverExecutor).execute(() -> {
            JSONObject spec = extractAudioSpec(url);
            runOnUiThread(() -> {
                if (destroyedFlag || generation != audioLoadGeneration || player != activePlayer) return;
                currentSpec = spec;
                if (spec.length() > 0) {
                    try {
                        spec.put("trackId", nativeCurrentTrackId);
                        emitNativeAudioEvent("audiospec", spec);
                    } catch (Exception ignored) {}
                }
                if (beforePrepare) {
                    try { player.prepareAsync(); }
                    catch (RuntimeException e) { handleNativeAudioError(generation, e.getMessage()); }
                }
            });
        });
    }

    private FengUsbAudio ensureUsbAudio() {
        if (usbAudio != null || destroyedFlag) return usbAudio;
        try {
            usbAudio = new FengUsbAudio(getApplicationContext(), audioTimerHandler,
                info -> emitNativeAudioEvent("usbOutput", info),
                new FengUsbAudio.PlaybackCallbacks() {
                    @Override public void onPrepared(double durationSec, JSONObject audioSpec) {
                        if (destroyedFlag || usbTrackGeneration != audioLoadGeneration) return;
                        cancelPrepareTimeout();
                        detachedErrorRetries = 0;
                        nativeAudioPrepared = true;
                        if (durationSec > 0) nativeCurrentDurationSec = durationSec;
                        double initialPosSec = nativePendingResumeMs / 1000.0;
                        nativePendingResumeMs = 0;
                        nativeAudioPlaying = nativeAudioAutoPlay;
                        currentSpec = audioSpec != null ? audioSpec : new JSONObject();
                        if (currentSpec.length() > 0) {
                            try {
                                currentSpec.put("trackId", nativeCurrentTrackId);
                                emitNativeAudioEvent("audiospec", currentSpec);
                            } catch (Exception ignored) {}
                        }
                        publishPlayback(nativeAudioPlaying, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum,
                            initialPosSec, nativeCurrentDurationSec, true);
                        scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, nativeAudioPlaying,
                            initialPosSec, nativeCurrentDurationSec, true, usbCurrentCoverStr, nativeCurrentQuality);
                        try {
                            nativeLoadingAutoAdvance = false;
                            JSONObject metaEv = new JSONObject();
                            metaEv.put("duration", nativeCurrentDurationSec);
                            if (usbFallbackIsAutoAdvance) {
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
                        if (nextUpSpec == null) prepareDetachedNext();
                    }

                    @Override public void onCompleted() {
                        if (destroyedFlag || usbTrackGeneration != audioLoadGeneration) return;
                        handleNativeTrackCompleted(usbTrackGeneration);
                    }

                    @Override public void onFallbackToSystem(String reason, double resumeSec) {
                        if (destroyedFlag || usbTrackGeneration != audioLoadGeneration) return;
                        JSONObject fb = usbFallbackPayload;
                        int gen = usbTrackGeneration;
                        boolean wasAuto = usbFallbackIsAutoAdvance;
                        String cov = usbCurrentCoverStr;
                        usbTrackGeneration = -1;
                        usbFallbackPayload = null;
                        nativeAudioPrepared = false;
                        nativeAudioPlaying = false;
                        if (Double.isFinite(resumeSec) && resumeSec > 0.0) {
                            nativePendingResumeMs = (int) Math.min(Integer.MAX_VALUE, Math.round(resumeSec * 1000.0));
                        }
                        if (fb != null) {
                            String url = fb.optString("url", "");
                            if (!url.isEmpty()) {
                                loadMediaPlayerFromPayload(url, cov, gen, wasAuto);
                                return;
                            }
                        }
                        handleNativeAudioError(gen, reason);
                    }

                    @Override public void onProgress(double posSec, double durSec, boolean playing) {
                        if (destroyedFlag || !nativeAudioActive || usbTrackGeneration != audioLoadGeneration) return;
                        if (durSec > 0) nativeCurrentDurationSec = durSec;
                        nativeAudioPlaying = playing;
                        if (!playing) return;
                        queue.checkpoint(nativeCurrentTrackId, posSec, nativeCurrentDurationSec, nativePlaybackRate);
                        int bucket = (int) (posSec / 10);
                        if (widgetPositionBucket >= 0 && bucket != widgetPositionBucket) {
                            service.publish(true, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum,
                                posSec, nativeCurrentDurationSec, nativePlaybackRate, false);
                        }
                        widgetPositionBucket = bucket;
                        syncWidgetProgressTick(posSec, nativeCurrentDurationSec);
                        if (isScreenInteractive()) {
                            updateAndroidNativeLyricsForTime(posSec, false);
                        }
                        if (client.get() != null && appInForeground) {
                            try {
                                JSONObject extra = new JSONObject();
                                extra.put("currentTime", posSec);
                                extra.put("duration", nativeCurrentDurationSec);
                                emitNativeAudioEvent("timeupdate", extra);
                            } catch (Exception ignored) {}
                        }
                    }

                    @Override public void onUsbVolumeControlChanged(boolean active, int step300) {
                        service.setUsbRemoteVolume(active, step300, step -> {
                            if (usbAudio != null && usbAudio.shouldInterceptVolumeKey()) usbAudio.setVolumeStepAbsolute(step);
                        });
                    }

                    @Override public void onNeedPauseSystem() {
                        if (nativeAudioAutoPlay || nativeAudioPlaying || resumeOnGainGeneration == audioLoadGeneration) {
                            pauseNativeAudioInternal(true);
                        } else if (webOnlyPlaying()) {
                            dispatchStringToWeb("__fengWidgetCommand", "pause");
                        }
                    }
                });
        } catch (Throwable ignored) {}
        return usbAudio;
    }

    void setAppForeground(boolean fg) {
        boolean wasFg = appInForeground;
        appInForeground = fg;
        if (usbAudio != null) usbAudio.setAppForeground(fg);
        if (fg && nativeAudioActive) {
            if (!wasFg && client.get() != null) {
                try {
                    JSONObject extra = new JSONObject();
                    extra.put("currentTime", position());
                    extra.put("duration", nativeCurrentDurationSec);
                    emitNativeAudioEvent("timeupdate", extra);
                } catch (Exception ignored) {}
            }
            if (nativeAudioPlaying && !usbConfigured()) {
                // Snap ticker immediately back to 250ms responsiveness when returning to foreground
                startAudioTimeTicker();
            }
        } else if (wasFg && !fg && nativeAudioActive && nativeAudioPlaying && nativeCurrentDurationSec > 1.0 && FengWidgetProvider.hasInstalledWidgets()) {
            FengWidgetProvider.refreshProgressOnly(getApplicationContext(), position(), nativeCurrentDurationSec);
        }
    }

    void onUsbDeviceAttached(android.hardware.usb.UsbDevice dev) {
        FengUsbAudio usb = ensureUsbAudio();
        if (usb != null) usb.onUsbIntentReceived(dev);
    }

    boolean shouldInterceptUsbVolumeKey() {
        return usbAudio != null && usbAudio.shouldInterceptVolumeKey();
    }

    void adjustUsbVolumeStep(int delta) {
        if (usbAudio != null) usbAudio.adjustVolumeStep(delta);
    }

    private void usbCommand(JSONObject msg) throws org.json.JSONException {
        FengUsbAudio usb = ensureUsbAudio();
        if (usb == null) {
            emitNativeAudioEvent("usbOutput", new JSONObject().put("status", "不支持").put("detail", "USB 独占引擎初始化失败"));
            return;
        }
        String act = msg.optString("action", "");
        if ("setUsbConfig".equals(act) || "setUsbExclusive".equals(act)) {
            usb.updateConfig(msg);
        } else if ("refreshUsbDevices".equals(act)) {
            usb.refreshDevices(msg.optBoolean("requestPermission", true));
        } else if ("queryUsbDiagnostics".equals(act)) {
            usb.refreshDevices(false);
            usb.publishSnapshot(true);
        } else {
            usb.refreshDevices(false);
            usb.publishSnapshot(false);
        }
    }

    private boolean usbConfigured() { return usbAudio != null && usbAudio.isSessionActive(); }
    private double usbPositionSec() { return usbAudio != null ? usbAudio.getPositionSec() : 0.0; }
    private void usbPause() { if (usbAudio != null) usbAudio.pausePlayback(); }
    private boolean usbResume() {
        if (usbAudio != null && usbAudio.isSessionActive()) {
            usbAudio.resumePlayback();
            return true;
        }
        return false;
    }
    private void releaseUsbOutput() {
        usbTrackGeneration = -1;
        usbFallbackPayload = null;
        if (usbAudio != null) usbAudio.stopPlayback();
    }
    private void notifyUsbSystemPlayback(boolean playing, String outputLabel) {
        if (usbAudio != null) usbAudio.setSystemPlaybackState(playing, outputLabel);
    }

    private void pauseNativeAudioInternal(boolean emitToWeb) {
        pauseNativeAudioInternal(emitToWeb, false);
    }

    private void pauseNativeAudioInternal(boolean emitToWeb, boolean transientLoss) {
        nativeAudioAutoPlay = false;
        resumeOnGainGeneration = -1;
        releaseNextGaplessPlayer();
        stopFadingOutPlayer();
        double curSec = nativePendingResumeMs / 1000.0;
        if (usbConfigured()) {
            curSec = position();
            usbPause();
        } else {
            synchronized (audioLock) {
                if (activePlayer != null && nativeAudioPrepared) {
                    try {
                        if (nativeAudioPlaying || activePlayer.isPlaying()) activePlayer.pause();
                        curSec = position();
                    } catch (Exception ignored) {}
                }
            }
            notifyUsbSystemPlayback(false, "MediaPlayer");
        }
        nativeAudioPlaying = false;
        if (!transientLoss) abandonAudioFocus();
        focusVolume = 1f;
        stopAudioTimeTicker();
        publishPlayback(false, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, curSec, nativeCurrentDurationSec, true);
        scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, false, curSec, nativeCurrentDurationSec, false, null, nativeCurrentQuality);
        if (emitToWeb) emitNativeAudioEvent("pause", new JSONObject());
    }

    private void resumeNativeAudioInternal(boolean emitToWeb) {
        if (!hasSession()) return;
        resumeOnGainGeneration = -1;
        detachedErrorRetries = 0;
        if (sleepTimerEnd == 0) fxFadeFactor = 1.0f;
        nativeAudioAutoPlay = true;
        if (!service.beginSession(nativeCurrentTitle, nativeCurrentArtist)) {
            pauseNativeAudioInternal(true);
            return;
        }
        if (!nativeAudioPrepared) return;
        if (!requestAudioFocus()) {
            pauseNativeAudioInternal(true);
            return;
        }
        double curSec = 0;
        boolean started = false;
        if (usbConfigured()) {
            started = usbResume();
            curSec = position();
        } else {
            applyEffectiveVolume(Math.max(0f, Math.min(1f, fxLoudnessGain * fxFadeFactor)));
            synchronized (audioLock) {
                if (activePlayer != null && nativeAudioPrepared) {
                    try {
                        applyPlaybackSpeed(activePlayer);
                        activePlayer.start();
                        started = true;
                        curSec = position();
                    } catch (Exception ignored) {}
                }
            }
            if (started) notifyUsbSystemPlayback(true, "MediaPlayer");
        }
        if (!started) {
            pauseNativeAudioInternal(true);
            return;
        }
        nativeAudioPlaying = true;
        if (nextUpSpec == null) prepareDetachedNext();
        else armNextGaplessIfPossible();
        if (!usbConfigured()) startAudioTimeTicker();
        publishPlayback(true, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, curSec, nativeCurrentDurationSec, true);
        scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, true, curSec, nativeCurrentDurationSec, false, null, nativeCurrentQuality);
        if (emitToWeb) emitNativeAudioEvent("play", new JSONObject());
    }

    private void seekNativeAudioInternal(double targetSec, boolean emitToWeb) {
        if (!nativeAudioActive || !Double.isFinite(targetSec)) return;
        stopFadingOutPlayer();
        targetSec = Math.max(0, nativeCurrentDurationSec > 0 ? Math.min(targetSec, nativeCurrentDurationSec) : targetSec);
        int ms = (int) Math.min(Integer.MAX_VALUE, Math.round(targetSec * 1000.0));
        if (usbConfigured() && usbAudio != null) {
            usbAudio.seekPlayback(targetSec);
        } else {
            synchronized (audioLock) {
                if (activePlayer != null && nativeAudioPrepared) {
                    seekPlayer(activePlayer, ms);
                } else {
                    nativePendingResumeMs = ms;
                }
            }
        }
        publishPlayback(nativeAudioPlaying, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, targetSec, nativeCurrentDurationSec, false);
        scheduleWidgetSync(nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, nativeAudioPlaying,
            targetSec, nativeCurrentDurationSec, false, null, nativeCurrentQuality);
        queue.flush();
        if (emitToWeb) {
            try {
                JSONObject ev = new JSONObject();
                ev.put("currentTime", targetSec);
                ev.put("duration", nativeCurrentDurationSec);
                emitNativeAudioEvent("timeupdate", ev);
            } catch (Exception ignored) {}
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
            int n = nativeLyricsList.size();
            if (n == 0) return;
            double eff = curSec + nativeLyricOffsetSec;
            int idx = -1;
            // O(1) incremental fast path for steady forward playback, O(log N) binary search on seek/jump
            int cur = activeNativeLyricIdx;
            if (cur >= 0 && cur < n && eff >= nativeLyricsList.get(cur).t) {
                if (cur + 1 >= n || eff < nativeLyricsList.get(cur + 1).t) {
                    idx = cur;
                } else if (cur + 2 >= n || eff < nativeLyricsList.get(cur + 2).t) {
                    idx = cur + 1;
                }
            }
            if (idx < 0) {
                int lo = 0, hi = n - 1;
                while (lo <= hi) {
                    int mid = (lo + hi) >>> 1;
                    if (eff >= nativeLyricsList.get(mid).t) {
                        idx = mid;
                        lo = mid + 1;
                    } else {
                        hi = mid - 1;
                    }
                }
            }
            int target = Math.max(0, idx);
            if (!force && target == activeNativeLyricIdx) return;
            activeNativeLyricIdx = target;
            mainLine = nativeLyricsList.get(target).text;
            subLine = (target + 1 < n) ? nativeLyricsList.get(target + 1).text : nativeCurrentTitle;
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
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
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
                            try {
                                JSONObject payload = new JSONObject();
                                payload.put("enabled", false);
                                emitNativeAudioEvent("androidOverlayLyricsChanged", payload);
                            } catch (Exception ignored) {}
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

    private volatile String lastWidgetCoverDigest = "";
    private volatile int widgetRevision = 0;
    private boolean widgetCoverPending = false;
    private String pendingWidgetCover = null;

    private void scheduleWidgetSync(String title, String artist, String album, boolean isPlaying, double elapsed, double duration, boolean newCover, String newCoverData, String qualityBadge) {
        widgetSecondBucket = -1;
        final int revision = ++widgetRevision;
        final int generation = audioLoadGeneration;
        if (newCover) {
            widgetCoverPending = true;
            pendingWidgetCover = newCoverData;
        }
        final boolean coverChanged = widgetCoverPending;
        final String coverDataUrl = pendingWidgetCover;
        if (pendingWidgetSyncRunnable != null) {
            widgetSyncHandler.removeCallbacks(pendingWidgetSyncRunnable);
        }
        final String qBadge = (qualityBadge != null && !qualityBadge.isEmpty()) ? qualityBadge : "LOSSLESS";
        pendingWidgetSyncRunnable = () -> {
            if (destroyedFlag) return;
            widgetCoverPending = false;
            pendingWidgetCover = null;
            coverExecutor.execute(() -> {
                try {
                    File coverFile = new File(getFilesDir(), MainActivity.WIDGET_COVER_FILE);
                    boolean hasWidgets = FengWidgetProvider.hasInstalledWidgets();
                    android.graphics.Bitmap decodedArtwork = null;
                    boolean decodedInMemory = false;
                    if (coverChanged) {
                        if (coverDataUrl != null && coverDataUrl.startsWith("data:image/")) {
                            String b64 = coverDataUrl;
                            int comma = b64.indexOf(',');
                            if (comma >= 0) b64 = b64.substring(comma + 1);
                            byte[] decoded = null;
                            try {
                                decoded = Base64.decode(b64, Base64.DEFAULT);
                            } catch (IllegalArgumentException ignored) {
                                decoded = null;
                            }
                            if (decoded != null && decoded.length > 0) {
                                String digest = decoded.length + ":" + java.util.Arrays.hashCode(decoded);
                                // Decode once directly in memory for MediaSession/notification (avoids write->read disk roundtrip)
                                try {
                                    android.graphics.BitmapFactory.Options bounds = new android.graphics.BitmapFactory.Options();
                                    bounds.inJustDecodeBounds = true;
                                    android.graphics.BitmapFactory.decodeByteArray(decoded, 0, decoded.length, bounds);
                                    int sample = 1;
                                    while ((bounds.outWidth / sample) > 768 || (bounds.outHeight / sample) > 768) sample *= 2;
                                    android.graphics.BitmapFactory.Options opts = new android.graphics.BitmapFactory.Options();
                                    opts.inSampleSize = sample;
                                    decodedArtwork = android.graphics.BitmapFactory.decodeByteArray(decoded, 0, decoded.length, opts);
                                    decodedInMemory = true;
                                } catch (Throwable ignored) {}
                                if (hasWidgets && (!coverFile.exists() || !digest.equals(lastWidgetCoverDigest))) {
                                    File tmpFile = new File(getFilesDir(), MainActivity.WIDGET_COVER_FILE + ".tmp");
                                    try (FileOutputStream fos = new FileOutputStream(tmpFile, false)) {
                                        fos.write(decoded);
                                        fos.flush();
                                    }
                                    synchronized (FengWidgetProvider.COVER_FILE_LOCK) {
                                        if (!tmpFile.renameTo(coverFile)) {
                                            if (coverFile.exists()) coverFile.delete();
                                            if (!tmpFile.renameTo(coverFile)) {
                                                tmpFile.delete();
                                            }
                                        }
                                    }
                                    lastWidgetCoverDigest = digest;
                                    FengWidgetProvider.invalidateCoverCache();
                                } else if (!hasWidgets) {
                                    lastWidgetCoverDigest = "";
                                }
                            } else {
                                synchronized (FengWidgetProvider.COVER_FILE_LOCK) {
                                    if (coverFile.exists()) coverFile.delete();
                                }
                                lastWidgetCoverDigest = "";
                                FengWidgetProvider.invalidateCoverCache();
                            }
                        } else {
                            synchronized (FengWidgetProvider.COVER_FILE_LOCK) {
                                if (coverFile.exists()) coverFile.delete();
                            }
                            lastWidgetCoverDigest = "";
                            FengWidgetProvider.invalidateCoverCache();
                        }
                    }
                    if (coverChanged && !destroyedFlag && generation == audioLoadGeneration) {
                        android.graphics.Bitmap artwork = decodedInMemory
                            ? decodedArtwork
                            : (coverFile.exists() ? FengWidgetProvider.loadRawCoverBitmap(this) : null);
                        widgetSyncHandler.post(() -> {
                            if (!destroyedFlag && generation == audioLoadGeneration) service.setArtwork(artwork);
                        });
                    }
                    if (destroyedFlag || revision != widgetRevision) return;
                    SharedPreferences sp = getSharedPreferences(MainActivity.WIDGET_PREF_NAME, MODE_PRIVATE);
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

    void receive(MainActivity source, JSONObject msg) {
        if (destroyedFlag || client.get() != source) return;
        String action = msg.optString("action", "");
        String target = msg.optString("forTrackId", "");
        if (!target.isEmpty() && !nativeCurrentTrackId.equals(target)) return;
        try {
            if ("queryUsbOutput".equals(action) || "setUsbExclusive".equals(action) ||
                    "setUsbConfig".equals(action) || "refreshUsbDevices".equals(action) ||
                    "queryUsbDiagnostics".equals(action)) {
                usbCommand(msg);
            } else if ("setSleepDeadline".equals(action)) {
                setSleepDeadline(msg.optLong("deadline", 0L));
            } else if ("webDetached".equals(action)) {
                webReady = false;
                prepareDetachedNext();
            } else if ("webReady".equals(action)) {
                boolean reconnecting = !webReady;
                webReady = true;
                source.onPlaybackWebReady();
                if (reconnecting && hasSession() && !nativeCurrentTrackId.equals(msg.optString("trackId", ""))) {
                    source.evaluatePlaybackScript("window.__fengAppForegroundResume && window.__fengAppForegroundResume()");
                }
            } else if ("setQueue".equals(action)) {
                if (nativeAudioActive && !nativeCurrentTrackId.equals(msg.optString("trackId", ""))) return;
                boolean changed = queue.update(msg);
                if (changed || queue.shouldStopAfterTrack() || msg.optBoolean("resetSources", false)) {
                    nextUpSpec = null;
                    releaseNextGaplessPlayer();
                }
            } else if ("appendQueueItems".equals(action)) {
                queue.appendSources(msg);
            } else if ("widgetSync".equals(action)) {
                if (nativeAudioActive && !nativeCurrentTrackId.equals(msg.optString("trackId", ""))) return;
                String wTitle = msg.optString("title", "");
                String wArtist = msg.optString("artist", "");
                String wAlbum = msg.optString("album", "");
                String wQuality = msg.optString("qualityBadge", "LOSSLESS");
                boolean wPlaying = msg.optBoolean("isPlaying", false);
                if (!nativeAudioActive && usbAudio != null) {
                    notifyUsbSystemPlayback(wPlaying, "WebAudio");
                }
                double wElapsed = msg.optDouble("elapsed", 0.0);
                double wDuration = msg.optDouble("duration", 0.0);
                boolean progressOnly = msg.optBoolean("progressOnly", false);
                if (progressOnly) {
                    // When native playback is active, native's own 1s ticker drives partial progress updates directly.
                    if (!nativeAudioActive) {
                        syncWidgetProgressTick(wElapsed, wDuration);
                    }
                    return;
                }
                if (nativeAudioActive) {
                    if (!hasSession()) return;
                    if (!wTitle.isEmpty()) nativeCurrentTitle = wTitle;
                    nativeCurrentArtist = wArtist;
                    nativeCurrentAlbum = wAlbum;
                    if (!wQuality.isEmpty()) nativeCurrentQuality = wQuality;
                    // WebView state is optimistic until the focus request and prepare complete.
                    wPlaying = nativeAudioPlaying;
                    wElapsed = position();
                    if (nativeCurrentDurationSec > 0) wDuration = nativeCurrentDurationSec;
                }
                boolean wCoverChanged = msg.optBoolean("coverChanged", true);
                String wCover = (!wCoverChanged || msg.isNull("cover")) ? null : msg.optString("cover", "");
                publishPlayback(wPlaying, wTitle, wArtist, wAlbum, wElapsed, wDuration, wCoverChanged);
                scheduleWidgetSync(wTitle, wArtist, wAlbum, wPlaying, wElapsed, wDuration, wCoverChanged, wCover, wQuality);
            } else if ("load".equals(action)) {
                // The service can switch tracks while WebView is reading its saved library.
                if (msg.optBoolean("restoreOnly", false) && hasSession()) {
                    source.evaluatePlaybackScript("window.__fengAdoptLivePlayback && window.__fengAdoptLivePlayback()");
                    return;
                }
                loadNativeAudioFromPayload(msg, false);
            } else if ("play".equals(action)) {
                resumeNativeAudioInternal(false);
            } else if ("pause".equals(action)) {
                pauseNativeAudioInternal(false);
            } else if ("seek".equals(action)) {
                seekNativeAudioInternal(msg.optDouble("time", 0.0), false);
            } else if ("rate".equals(action)) {
                nativePlaybackRate = (float) Math.max(0.25, Math.min(2.0, msg.optDouble("rate", 1.0)));
                boolean sessionLive = false;
                synchronized (audioLock) {
                    sessionLive = hasSession();
                    if (sessionLive && !usbConfigured() && nativeAudioPrepared && nativeAudioPlaying) {
                        applyPlaybackSpeed(activePlayer);
                    }
                }
                if (sessionLive) {
                    publishPlayback(nativeAudioPlaying, nativeCurrentTitle, nativeCurrentArtist,
                        nativeCurrentAlbum, position(), nativeCurrentDurationSec, false);
                }
            } else if ("setAudioFx".equals(action)) {
                if (msg.has("eqEnabled")) fxEqEnabled = msg.optBoolean("eqEnabled", false);
                JSONArray arr = msg.optJSONArray("eqGains");
                if (arr != null && arr.length() == 5) {
                    for (int i = 0; i < 5; i++) {
                        fxEqGains[i] = (float) Math.max(-12.0, Math.min(12.0, arr.optDouble(i, 0.0)));
                    }
                }
                if (msg.has("peqBands")) fxPeqBands = parsePeqBandsArray(msg.optJSONArray("peqBands"));
                if (msg.has("eqPreampGain")) fxEqPreampGain = (float) Math.max(0.06, Math.min(1.0, msg.optDouble("eqPreampGain", 1.0)));
                if (msg.has("loudnessGain")) fxLoudnessGain = (float) Math.max(0.25, Math.min(2.0, msg.optDouble("loudnessGain", 1.0)));
                if (msg.has("fadeFactor")) fxFadeFactor = (float) Math.max(0.0, Math.min(1.0, msg.optDouble("fadeFactor", 1.0)));
                if (msg.has("reverbPreset")) fxReverbPreset = msg.optString("reverbPreset", "off");
                boolean prevFadeOn = fxFadeEnabled;
                double prevFadeSecs = fxFadeSecs;
                boolean prevGapless = gaplessEnabled;
                String prevTxMode = fxTransitionMode;
                if (msg.has("transitionMode")) fxTransitionMode = msg.optString("transitionMode", fxTransitionMode);
                if (msg.has("smartBeatMatchEnabled")) fxSmartBeatMatchEnabled = msg.optBoolean("smartBeatMatchEnabled", true);
                if (msg.has("fadeEnabled")) fxFadeEnabled = msg.optBoolean("fadeEnabled", false);
                if (msg.has("fadeSecs")) fxFadeSecs = Math.max(0.0, Math.min(8.0, msg.optDouble("fadeSecs", 0.0)));
                if (msg.has("gaplessEnabled")) gaplessEnabled = msg.optBoolean("gaplessEnabled", true);
                double rampSec = msg.optDouble("rampSec", 0.08);
                if (fxEqEnabled) {
                    if (hwDynamicsEq == null && hwEqualizer == null && activePlayer != null && nativeAudioPrepared) {
                        attachAndApplyHwEqualizer(activePlayer);
                    } else {
                        applyHwEqualizerGains();
                    }
                } else {
                    releaseHwEqualizer();
                }
                if (!"off".equals(fxReverbPreset)) {
                    if (hwReverb == null && activePlayer != null && nativeAudioPrepared) {
                        attachAndApplyHwReverb(activePlayer);
                    } else {
                        applyHwReverbPreset();
                    }
                } else {
                    applyHwReverbPreset();
                    releaseHwReverb();
                }
                rampNativeVolume(Math.max(0f, Math.min(1.0f, fxLoudnessGain * fxFadeFactor)), rampSec);
                if (nextUpSpec != null && (prevFadeOn != fxFadeEnabled || Math.abs(prevFadeSecs - fxFadeSecs) > 0.05 || prevGapless != gaplessEnabled || !prevTxMode.equals(fxTransitionMode))) {
                    armNextGaplessIfPossible();
                }
            } else if ("setNextUp".equals(action)) {
                String tid = msg.optString("trackId", "");
                String u = msg.optString("url", "");
                if (!tid.isEmpty() && !u.isEmpty()) {
                    if (queue.shouldStopAfterTrack()) return;
                    queue.remember(msg);
                    nextUpSpec = msg;
                    armNextGaplessIfPossible();
                } else {
                    nextUpSpec = null;
                    releaseNextGaplessPlayer();
                }
            } else if ("stop".equals(action)) {
                setSleepDeadline(0);
                fxFadeFactor = 1.0f;
                audioLoadGeneration++;
                nativeAudioAutoPlay = false;
                nextUpSpec = null;
                releaseNextGaplessPlayer();
                releaseActivePlayerOnly();
                nativeAudioActive = false;
                service.clearArtwork();
                queue.clear();
                abandonAudioFocus();
                removeAndroidOverlayLyrics();
                publishPlayback(false, nativeCurrentTitle, nativeCurrentArtist, nativeCurrentAlbum, 0, 0, true);
                scheduleWidgetSync("", "", "", false, 0, 0, true, null, "");
                service.endSession();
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
    }
}
