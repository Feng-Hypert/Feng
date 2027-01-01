import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;

import com.feng.usbaudio.FengUsbNative;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.nio.ByteBuffer;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Android 6.0+ User-Space USB Exclusive Audio Engine (UAC 1.0 / UAC 2.0).
 * Drives USB DACs directly via UsbManager + libfeng_usb_audio.so (usbdevfs ISO URBs),
 * bypassing Android AudioFlinger mixer and system media volume completely.
 */
final class FengUsbAudio {
    private static final String PREFS_NAME = "feng_usb_audio_v1";
    private static final String ACTION_USB_PERMISSION_SUFFIX = ".USB_AUDIO_PERMISSION";
    private static final String EXTRA_PERM_NONCE = "feng_usb_perm_nonce";
    private static final int MAX_DIAG_LOGS = 80;

    interface StatePublisher {
        void publish(JSONObject info);
    }

    interface PlaybackCallbacks {
        void onPrepared(double durationSec, JSONObject audioSpec);
        void onCompleted();
        void onFallbackToSystem(String reason, double resumeSec);
        void onProgress(double positionSec, double durationSec, boolean playing);
        void onUsbVolumeControlChanged(boolean active, int step300);
        void onNeedPauseSystem();
    }

    private final Context context;
    private final UsbManager usbManager;
    private final Handler mainHandler;
    private final SharedPreferences prefs;
    private final StatePublisher publishState;
    private final PlaybackCallbacks callbacks;
    private final String permissionAction;

    // Persistent settings
    private boolean enabled;
    private int outputSampleRate; // 0 = adaptive
    private int volumeStep; // 0..300 (0.2 dB/step)
    private String volumeMode; // "auto" | "hardware" | "digital"
    private boolean smoothVolumeHandover;
    private int fgBufferMs;
    private int bgBufferMs;
    private boolean bitDepthCompat;
    private boolean channelCompat;
    private boolean tpdfDither;
    private boolean delayLinkSetup;
    private boolean usbAttachEntry;
    private float balanceDb; // -6.0 .. +6.0 dB (negative = shift left / attenuate right)
    private boolean safeVolGuard;
    private int safeVolMaxStep; // 60..300 (default 150 = 50% / -30 dB)
    private volatile boolean safeVolTriggered;
    private volatile boolean dacProfileMatched;

    // Live device & descriptor state
    private volatile boolean closed;
    private volatile boolean appForeground = true;
    private volatile UsbDevice usbDevice;
    private UsbDeviceConnection usbConnection;
    private UsbDevice openedForDevice;
    private UsbInterface claimedAcInterface;
    private UsbInterface claimedAsInterface;
    private int activeAsAltSetting = -1;
    private volatile FengUsbDescriptorParser.ParsedDevice parsedDevice;
    private volatile int[] probedUac2Rates = new int[0];
    private boolean hardwareGainInUse;
    private volatile float appliedDspGain;
    private volatile boolean streamReady;
    private volatile boolean hwVolSupported;
    private double hwVolMinDb = -60.0;
    private double hwVolMaxDb = 0.0;
    private double hwVolResDb = 0.5;
    private volatile String hwVolState = "播放开始后检测";

    // Native engine & decode session
    private volatile long nativeHandle;
    private final Object nativeLifecycleLock = new Object();
    private final Object usbConnLock = new Object();
    private final Object pauseLock = new Object();
    private final ExecutorService usbCtrlExecutor = Executors.newSingleThreadExecutor();
    private final AtomicInteger hwVolSeq = new AtomicInteger(0);
    private final AtomicInteger connGen = new AtomicInteger(0);
    private int activeNativeUsers = 0;
    private boolean destroyDeferred = false;
    private final SecureRandom permRng = new SecureRandom();
    private volatile String pendingPermNonce = null;
    private volatile Thread decodeThread;
    private volatile boolean stopDecodeRequested;
    private volatile boolean sessionActive;
    private volatile boolean sessionPlaying;
    private volatile boolean sessionPaused;
    private volatile long pendingSeekUs = -1L;
    private volatile double pendingSeekTargetSec = -1.0;
    private volatile double sessionDurationSec;
    private volatile double sessionBaseSec;
    private volatile int sessionOutRate = 48000;
    private volatile int sessionOutBits = 24;
    private volatile int sessionOutCh = 2;
    private volatile int sessionSrcRate = 0;
    private volatile int sessionSrcBits = 0;
    private volatile int sessionSrcCh = 0;
    private volatile String sessionSrcCodec = "";
    private volatile String sessionEndpointLabel = "";
    private volatile String sessionSyncLabel = "";
    private volatile int sessionGeneration;
    private volatile String activeSourceSummary = "";
    private volatile String activeStreamSummary = "";
    private volatile String activeDacEndpointSummary = "";
    private volatile String negotiatedFormatSummary = "待协商";
    private volatile String negotiatedDepthSummary = "待协商";
    private volatile String fallbackReason = "";
    private volatile String currentActualOutput = "AudioTrack";
    private volatile boolean systemPlaybackActive = false;

    // Telemetry snapshot & cached metadata
    private final long[] telemetryBuf = new long[8];
    private volatile int cachedDacProfileCount = -1;
    private FengUsbDescriptorParser.ParsedDevice cachedRatesDevice = null;
    private int[] cachedRatesProbed = null;
    private List<Integer> cachedSupportedRates = new ArrayList<>();
    private volatile long telBufferMs;
    private volatile long telMinBufferMs = -1;
    private volatile long telIsoPackets;
    private volatile long telXruns;
    private volatile long telFeedbackRate;
    private volatile long telLastErrno;

    // Diagnostic log ring
    private final ArrayDeque<String> diagLogs = new ArrayDeque<>();
    private final SimpleDateFormat logFmt = new SimpleDateFormat("HH:mm:ss.SSS", Locale.US);
    private boolean receiverRegistered;

    private final Runnable telemetryTicker = new Runnable() {
        @Override public void run() {
            if (closed) return;
            if (!sessionActive || nativeHandle == 0L || sessionPaused || !sessionPlaying) return;
            pollTelemetryLocked();
            callbacks.onProgress(getPositionSec(), sessionDurationSec, true);
            if (appForeground) {
                publishSnapshot(false);
                mainHandler.postDelayed(this, 450L);
            } else {
                // Background: keep service/widget progress alive at 1Hz without pushing 2KB UI JSON to WebView
                mainHandler.postDelayed(this, 1000L);
            }
        }
    };

    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context ctx, Intent intent) {
            if (closed || intent == null) return;
            String action = intent.getAction();
            if (UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(action)) {
                UsbDevice dev = extractUsbDevice(intent);
                logDiag("USB 设备接入: " + describeDevice(dev));
                refreshDevices(enabled);
            } else if (UsbManager.ACTION_USB_DEVICE_DETACHED.equals(action)) {
                UsbDevice dev = extractUsbDevice(intent);
                logDiag("USB 设备拔出: " + describeDevice(dev));
                if (usbDevice != null && (dev == null || dev.getDeviceId() == usbDevice.getDeviceId())) {
                    handleDeviceDetached();
                } else {
                    refreshDevices(false);
                }
            } else if (permissionAction.equals(action)) {
                String expectedNonce = pendingPermNonce;
                String gotNonce = intent.getStringExtra(EXTRA_PERM_NONCE);
                if (expectedNonce == null || !expectedNonce.equals(gotNonce)) {
                    logDiag("已忽略无效来源的 USB 授权广播");
                    return;
                }
                pendingPermNonce = null;
                UsbDevice dev = extractUsbDevice(intent);
                UsbDevice targetDev = (dev != null && isUsbAudioDevice(dev)) ? dev : usbDevice;
                boolean granted = (usbManager != null && targetDev != null && usbManager.hasPermission(targetDev));
                logDiag("USB 授权回调: granted=" + granted + " " + describeDevice(targetDev));
                if (granted) {
                    if (dev != null && isUsbAudioDevice(dev)) {
                        if (usbDevice == null || usbDevice.getDeviceId() != dev.getDeviceId()) {
                            leaveUsbPaused("USB DAC 已更换");
                            usbDevice = dev;
                            parsedDevice = null;
                            probedUac2Rates = new int[0];
                        }
                    }
                    fallbackReason = "";
                    if (usbDevice != null) {
                        scheduleInspectDeviceAsync();
                    } else {
                        refreshDevices(false);
                        return;
                    }
                } else if (usbDevice == null || usbManager == null || !usbManager.hasPermission(usbDevice)) {
                    fallbackReason = "用户未授予 USB 设备访问权限";
                }
                publishSnapshot(false);
            }
        }
    };

    FengUsbAudio(Context context, Handler mainHandler, StatePublisher publishState, PlaybackCallbacks callbacks) {
        this.context = context.getApplicationContext();
        this.usbManager = (UsbManager) this.context.getSystemService(Context.USB_SERVICE);
        this.mainHandler = mainHandler;
        this.prefs = this.context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        this.publishState = publishState;
        this.callbacks = callbacks;
        this.permissionAction = this.context.getPackageName() + ACTION_USB_PERMISSION_SUFFIX;

        loadSettings();
        if (FengUsbNative.isLoaded()) {
            try {
                long initH = FengUsbNative.nativeCreate();
                nativeHandle = initH;
                FengUsbNative.nativeSetTargetBufferMs(initH, activeTargetBufferMs());
                FengUsbNative.nativeSetTpdfDither(initH, tpdfDither);
                applyBalanceToDsp();
            } catch (Throwable t) {
                logDiag("JNI 初始化失败: " + t.getMessage());
                nativeHandle = 0L;
            }
        } else {
            logDiag("未加载 libfeng_usb_audio.so: " + FengUsbNative.getLoadError());
        }

        registerUsbReceiver();
        applyUsbAttachAlias(usbAttachEntry);
        refreshDevices(false);
    }

    private void loadSettings() {
        enabled = prefs.getBoolean("enabled", false);
        outputSampleRate = prefs.getInt("outputSampleRate", 0);
        volumeStep = Math.max(0, Math.min(FengUsbDescriptorParser.MAX_VOLUME_STEP, prefs.getInt("volumeStep", 150)));
        volumeMode = prefs.getString("volumeMode", "auto");
        if (!"auto".equals(volumeMode) && !"hardware".equals(volumeMode) && !"digital".equals(volumeMode)) {
            volumeMode = "auto";
        }
        smoothVolumeHandover = prefs.getBoolean("smoothVolumeHandover", true);
        fgBufferMs = clampInt(prefs.getInt("fgBufferMs", 200), 50, 500);
        bgBufferMs = clampInt(prefs.getInt("bgBufferMs", 1500), 300, 3000);
        bitDepthCompat = prefs.getBoolean("bitDepthCompat", true);
        channelCompat = prefs.getBoolean("channelCompat", true);
        tpdfDither = prefs.getBoolean("tpdfDither", false);
        delayLinkSetup = prefs.getBoolean("delayLinkSetup", false);
        usbAttachEntry = prefs.getBoolean("usbAttachEntry", false);
        balanceDb = Math.max(-6.0f, Math.min(6.0f, prefs.getFloat("balanceDb", 0.0f)));
        safeVolGuard = prefs.getBoolean("safeVolGuard", true);
        safeVolMaxStep = clampInt(prefs.getInt("safeVolMaxStep", 150), 60, FengUsbDescriptorParser.MAX_VOLUME_STEP);
    }

    private void saveSettings() {
        prefs.edit()
            .putBoolean("enabled", enabled)
            .putInt("outputSampleRate", outputSampleRate)
            .putInt("volumeStep", volumeStep)
            .putString("volumeMode", volumeMode)
            .putBoolean("smoothVolumeHandover", smoothVolumeHandover)
            .putInt("fgBufferMs", fgBufferMs)
            .putInt("bgBufferMs", bgBufferMs)
            .putBoolean("bitDepthCompat", bitDepthCompat)
            .putBoolean("channelCompat", channelCompat)
            .putBoolean("tpdfDither", tpdfDither)
            .putBoolean("delayLinkSetup", delayLinkSetup)
            .putBoolean("usbAttachEntry", usbAttachEntry)
            .putFloat("balanceDb", balanceDb)
            .putBoolean("safeVolGuard", safeVolGuard)
            .putInt("safeVolMaxStep", safeVolMaxStep)
            .apply();
        saveCurrentDacProfile();
    }

    private String currentDacProfileKey() {
        if (usbDevice == null) return "";
        return String.format(Locale.US, "dac_profile_%04X_%04X", usbDevice.getVendorId(), usbDevice.getProductId());
    }

    private void saveCurrentDacProfile() {
        String key = currentDacProfileKey();
        if (key.isEmpty()) return;
        try {
            JSONObject p = new JSONObject();
            p.put("name", safeProductName(usbDevice));
            p.put("volumeStep", volumeStep);
            p.put("outputSampleRate", outputSampleRate);
            p.put("volumeMode", volumeMode);
            p.put("balanceDb", Math.round(balanceDb * 10.0) / 10.0);
            p.put("delayLinkSetup", delayLinkSetup);
            prefs.edit().putString(key, p.toString()).apply();
            cachedDacProfileCount = -1;
            dacProfileMatched = true;
        } catch (Throwable ignored) {}
    }

    private void restoreOrGuardDacProfile(UsbDevice dev) {
        dacProfileMatched = false;
        safeVolTriggered = false;
        if (dev == null) return;
        String key = String.format(Locale.US, "dac_profile_%04X_%04X", dev.getVendorId(), dev.getProductId());
        String raw = prefs.getString(key, null);
        if (raw != null && !raw.isEmpty()) {
            try {
                JSONObject p = new JSONObject(raw);
                volumeStep = clampInt(p.optInt("volumeStep", volumeStep), 0, FengUsbDescriptorParser.MAX_VOLUME_STEP);
                outputSampleRate = Math.max(0, p.optInt("outputSampleRate", outputSampleRate));
                String vm = p.optString("volumeMode", volumeMode);
                if ("auto".equals(vm) || "hardware".equals(vm) || "digital".equals(vm)) volumeMode = vm;
                balanceDb = Math.max(-6.0f, Math.min(6.0f, (float) p.optDouble("balanceDb", balanceDb)));
                delayLinkSetup = p.optBoolean("delayLinkSetup", delayLinkSetup);
                dacProfileMatched = true;
                logDiag("已恢复 DAC 专属记忆档案: " + describeDevice(dev) + " (音量 " + Math.round(volumeStep * 100.0 / 300.0) + "%)");
            } catch (Throwable ignored) {}
        }
        if (safeVolGuard && volumeStep > safeVolMaxStep) {
            volumeStep = safeVolMaxStep;
            safeVolTriggered = true;
            logDiag("已触发接入安全音量保护，自动限幅至 " + Math.round(safeVolMaxStep * 100.0 / 300.0) + "%");
        }
        applyBalanceToDsp();
    }

    private int countSavedDacProfiles() {
        int cached = cachedDacProfileCount;
        if (cached >= 0) return cached;
        int count = 0;
        try {
            for (String k : prefs.getAll().keySet()) {
                if (k != null && k.startsWith("dac_profile_")) count++;
            }
        } catch (Throwable ignored) {}
        cachedDacProfileCount = count;
        return count;
    }

    private long acquireNativeHandle(boolean allowWhenClosing) {
        synchronized (nativeLifecycleLock) {
            if (destroyDeferred || nativeHandle == 0L) return 0L;
            if (!allowWhenClosing && closed) return 0L;
            activeNativeUsers++;
            return nativeHandle;
        }
    }

    private void releaseNativeHandle() {
        long toDestroy;
        synchronized (nativeLifecycleLock) {
            activeNativeUsers = Math.max(0, activeNativeUsers - 1);
            toDestroy = takeNativeHandleForDestroyLocked();
        }
        if (toDestroy != 0L) {
            try { FengUsbNative.nativeDestroy(toDestroy); } catch (Throwable ignored) {}
        }
    }

    private long takeNativeHandleForDestroyLocked() {
        if (destroyDeferred && activeNativeUsers == 0 && nativeHandle != 0L) {
            long h = nativeHandle;
            nativeHandle = 0L;
            destroyDeferred = false;
            return h;
        }
        return 0L;
    }

    private void applyBalanceToDsp() {
        long h = acquireNativeHandle(false);
        if (h == 0L) return;
        try {
            float leftGain = 1.0f;
            float rightGain = 1.0f;
            if (balanceDb < -0.05f) {
                rightGain = (float) Math.pow(10.0, balanceDb / 20.0);
            } else if (balanceDb > 0.05f) {
                leftGain = (float) Math.pow(10.0, -balanceDb / 20.0);
            }
            FengUsbNative.nativeSetBalance(h, leftGain, rightGain);
        } finally {
            releaseNativeHandle();
        }
    }

    private void registerUsbReceiver() {
        if (receiverRegistered) return;
        try {
            IntentFilter filter = new IntentFilter();
            filter.addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED);
            filter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
            filter.addAction(permissionAction);
            if (Build.VERSION.SDK_INT >= 33) {
                context.registerReceiver(usbReceiver, filter, Context.RECEIVER_EXPORTED);
            } else {
                context.registerReceiver(usbReceiver, filter);
            }
            receiverRegistered = true;
        } catch (Throwable t) {
            logDiag("注册 USB 广播失败: " + t.getMessage());
        }
    }

    private static UsbDevice extractUsbDevice(Intent intent) {
        if (intent == null) return null;
        if (Build.VERSION.SDK_INT >= 33) {
            return intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice.class);
        }
        @SuppressWarnings("deprecation")
        UsbDevice dev = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
        return dev;
    }

    private static int clampInt(int v, int lo, int hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private synchronized void logDiag(String msg) {
        String line = "[" + logFmt.format(new Date()) + "] " + msg;
        diagLogs.addLast(line);
        while (diagLogs.size() > MAX_DIAG_LOGS) diagLogs.removeFirst();
    }

    private static String describeDevice(UsbDevice dev) {
        if (dev == null) return "(null)";
        return String.format(Locale.US, "%s [%04X:%04X]",
            safeProductName(dev), dev.getVendorId(), dev.getProductId());
    }

    private static String safeProductName(UsbDevice dev) {
        if (dev == null) return "";
        try {
            String p = dev.getProductName();
            if (p != null && !p.trim().isEmpty()) return p.trim();
        } catch (Throwable ignored) {}
        try {
            String m = dev.getManufacturerName();
            if (m != null && !m.trim().isEmpty()) return m.trim() + " USB DAC";
        } catch (Throwable ignored) {}
        return String.format(Locale.US, "USB Audio (%04X:%04X)", dev.getVendorId(), dev.getProductId());
    }

    private static String formatUsbId(UsbDevice dev) {
        if (dev == null) return "等待连接";
        return String.format(Locale.US, "%04X:%04X", dev.getVendorId(), dev.getProductId());
    }

    private static boolean isUsbAudioDevice(UsbDevice dev) {
        if (dev == null) return false;
        if (dev.getDeviceClass() == UsbConstants.USB_CLASS_AUDIO) return true;
        int count = dev.getInterfaceCount();
        for (int i = 0; i < count; i++) {
            UsbInterface iface = dev.getInterface(i);
            if (iface != null && iface.getInterfaceClass() == UsbConstants.USB_CLASS_AUDIO) return true;
        }
        return false;
    }

    private int activeTargetBufferMs() {
        return appForeground ? fgBufferMs : bgBufferMs;
    }

    boolean isEnabled() { return enabled; }

    boolean isSessionActive() { return sessionActive; }

    boolean isSessionPlaying() { return sessionActive && sessionPlaying && !sessionPaused; }

    boolean isUsbConnected() { return usbDevice != null; }

    boolean shouldTakePlayback() {
        return enabled && usbDevice != null && nativeHandle != 0L && usbManager != null && usbManager.hasPermission(usbDevice);
    }

    boolean shouldInterceptVolumeKey() {
        return enabled && sessionActive && streamReady && !closed;
    }

    int getVolumeStep() { return volumeStep; }

    double getPositionSec() {
        if (!sessionActive) return 0.0;
        double pendingSec = pendingSeekTargetSec;
        if (pendingSeekUs >= 0 && pendingSec >= 0.0) {
            return sessionDurationSec > 0.0 ? Math.min(sessionDurationSec, pendingSec) : pendingSec;
        }
        if (!streamReady) return sessionBaseSec;
        long h = acquireNativeHandle(false);
        if (h != 0L && sessionOutRate > 0) {
            try {
                long[] tel = new long[8];
                FengUsbNative.nativeGetTelemetry(h, tel);
                double played = tel[4] / (double) sessionOutRate;
                double pos = sessionBaseSec + Math.max(0.0, played);
                if (sessionDurationSec > 0.0) pos = Math.min(sessionDurationSec, pos);
                return pos;
            } finally {
                releaseNativeHandle();
            }
        } else if (h != 0L) {
            releaseNativeHandle();
        }
        return sessionBaseSec;
    }

    double getDurationSec() { return sessionDurationSec; }

    void setAppForeground(boolean fg) {
        appForeground = fg;
        long h = acquireNativeHandle(false);
        if (h != 0L) {
            try {
                FengUsbNative.nativeSetTargetBufferMs(h, activeTargetBufferMs());
            } finally {
                releaseNativeHandle();
            }
        }
        if (fg) {
            // Re-check USB permission/device right when Activity resumes (e.g., right after system USB permission dialog closes)
            refreshDevices(false);
            if (sessionActive && sessionPlaying && !sessionPaused) {
                mainHandler.removeCallbacks(telemetryTicker);
                mainHandler.postDelayed(telemetryTicker, 120L);
            }
        } else if (sessionActive) {
            publishSnapshot(false);
        }
    }

    void setSystemPlaybackState(boolean playing, String outputLabel) {
        systemPlaybackActive = playing;
        if (!sessionActive) {
            currentActualOutput = (outputLabel != null && !outputLabel.isEmpty()) ? outputLabel : "AudioTrack";
        }
        publishSnapshot(false);
    }

    void onUsbIntentReceived(UsbDevice dev) {
        if (dev != null && isUsbAudioDevice(dev)) {
            logDiag("通过授权入口收到 USB 设备: " + describeDevice(dev));
            refreshDevices(enabled);
        }
    }

    void refreshDevices(boolean requestPermissionIfMissing) {
        if (closed) return;
        UsbDevice found = null;
        if (usbManager != null) {
            try {
                HashMap<String, UsbDevice> map = usbManager.getDeviceList();
                if (map != null) {
                    for (UsbDevice d : map.values()) {
                        if (isUsbAudioDevice(d)) {
                            found = d;
                            break;
                        }
                    }
                }
            } catch (Throwable t) {
                logDiag("枚举 USB 设备失败: " + t.getMessage());
            }
        }
        if (found == null) {
            if (usbDevice != null) {
                handleDeviceDetached();
                return;
            }
            parsedDevice = null;
            probedUac2Rates = new int[0];
            hwVolSupported = false;
            hwVolState = "播放开始后检测";
            negotiatedFormatSummary = "待协商";
            negotiatedDepthSummary = "待协商";
            callbacks.onUsbVolumeControlChanged(false, volumeStep);
            publishSnapshot(false);
            return;
        }

        boolean changed = (usbDevice == null || usbDevice.getDeviceId() != found.getDeviceId());
        if (changed) {
            leaveUsbPaused("USB DAC 已更换");
            parsedDevice = null;
            probedUac2Rates = new int[0];
            usbDevice = found;
            fallbackReason = "";
            logDiag("检测到 USB DAC: " + describeDevice(found));
            restoreOrGuardDacProfile(found);
        }

        boolean hasPerm = usbManager != null && usbManager.hasPermission(usbDevice);
        if (hasPerm) {
            if (fallbackReason.contains("授权")) fallbackReason = "";
            if (parsedDevice == null || (usbConnection == null && canPreclaim())) {
                scheduleInspectDeviceAsync();
            }
        } else if (requestPermissionIfMissing) {
            requestPermission(usbDevice);
        }
        publishSnapshot(false);
    }

    private void scheduleInspectDeviceAsync() {
        final UsbDevice targetDev = usbDevice;
        if (closed || targetDev == null) return;
        Runnable task = () -> {
            if (closed || usbDevice != targetDev) return;
            openAndInspectDevice(false);
            mainHandler.post(() -> {
                if (!closed) publishSnapshot(false);
            });
        };
        if (Looper.myLooper() != Looper.getMainLooper() || usbCtrlExecutor.isShutdown()) {
            task.run();
        } else {
            try { usbCtrlExecutor.execute(task); }
            catch (Throwable ignored) {}
        }
    }

    void requestPermission(UsbDevice dev) {
        if (usbManager == null || dev == null) return;
        try {
            byte[] nb = new byte[16];
            permRng.nextBytes(nb);
            StringBuilder sb = new StringBuilder(32);
            for (byte b : nb) sb.append(String.format(Locale.US, "%02x", b & 0xFF));
            String nonce = sb.toString();
            pendingPermNonce = nonce;
            Intent permIntent = new Intent(permissionAction);
            permIntent.setPackage(context.getPackageName());
            permIntent.putExtra(EXTRA_PERM_NONCE, nonce);
            int flags = Build.VERSION.SDK_INT >= 31
                ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE)
                : PendingIntent.FLAG_UPDATE_CURRENT;
            PendingIntent pi = PendingIntent.getBroadcast(context, dev.getDeviceId(), permIntent, flags);
            usbManager.requestPermission(dev, pi);
            logDiag("已向系统发起 USB 访问授权弹窗: " + describeDevice(dev));
        } catch (Throwable t) {
            logDiag("请求 USB 权限失败: " + t.getMessage());
            fallbackReason = "请求 USB 授权失败：" + t.getMessage();
            publishSnapshot(false);
        }
    }

    // Foreground refresh must not detach MediaPlayer's USB driver after fallback.
    // An explicit track start can still retry.
    private boolean canPreclaim() {
        return enabled && !delayLinkSetup && !systemPlaybackActive && fallbackReason.isEmpty();
    }

    private boolean openAndInspectDevice(boolean forPlayback) {
        synchronized (usbConnLock) {
            UsbDevice dev = usbDevice;
            if (closed || usbManager == null || dev == null || !usbManager.hasPermission(dev)) return false;
            boolean claim = forPlayback || canPreclaim();
            boolean openedTemporarily = false;
            if (usbConnection != null && openedForDevice != null && openedForDevice.getDeviceId() != dev.getDeviceId()) {
                releaseStreamingInterface();
                if (claimedAcInterface != null) {
                    try { usbConnection.releaseInterface(claimedAcInterface); } catch (Throwable ignored) {}
                    claimedAcInterface = null;
                }
                try { usbConnection.close(); } catch (Throwable ignored) {}
                usbConnection = null;
                openedForDevice = null;
            }
            if (usbConnection == null) {
                try {
                    usbConnection = usbManager.openDevice(dev);
                    openedForDevice = usbConnection != null ? dev : null;
                    openedTemporarily = !claim;
                } catch (Throwable t) {
                    logDiag("openDevice 失败: " + t.getMessage());
                    usbConnection = null;
                    openedForDevice = null;
                }
            }
            if (usbConnection == null) {
                fallbackReason = "无法打开 USB 设备连接";
                return false;
            }

            if (parsedDevice == null) {
                byte[] raw = usbConnection.getRawDescriptors();
                parsedDevice = FengUsbDescriptorParser.parse(raw);
                logDiag("解析描述符: " + parsedDevice.uacLabel() + ", AC=" + parsedDevice.acInterfaceNumber +
                    ", alt=" + parsedDevice.playbackAlts.size() + ", FU=" + (parsedDevice.playbackFeatureUnit != null ? parsedDevice.playbackFeatureUnit.unitId : -1));
                for (FengUsbDescriptorParser.AltSetting alt : parsedDevice.playbackAlts) {
                    logDiag(String.format(Locale.US, "  Alt if=%d/%d ep=0x%02X mps=%d ch=%d %d-bit/%dB sync=%s fb=0x%02X rates=%s",
                        alt.interfaceNumber, alt.altSetting, alt.outEpAddr, alt.outMaxPacketSize,
                        alt.channels, alt.bitDepth, alt.subslotBytes, alt.syncLabel(), alt.feedbackEpAddr,
                        alt.discreteRates.toString()));
                }
            }

            // Only detach kernel snd-usb-audio (claimInterface force=true) when USB Exclusive is enabled or starting playback!
            if (claim) {
                claimAudioControlInterface();
                if (parsedDevice.isUac2() && probedUac2Rates.length == 0) {
                    probeUac2ClockRates();
                }
                probeHardwareVolume();
            } else if (openedTemporarily) {
                // Descriptor inspection never needs to retain a handle on the system route.
                try { usbConnection.close(); } catch (Throwable ignored) {}
                usbConnection = null;
                openedForDevice = null;
            }
            return true;
        }
    }

    private void claimAudioControlInterface() {
        if (usbDevice == null || usbConnection == null || parsedDevice == null) return;
        if (claimedAcInterface != null) return;
        int acNum = parsedDevice.acInterfaceNumber;
        for (int i = 0; i < usbDevice.getInterfaceCount(); i++) {
            UsbInterface iface = usbDevice.getInterface(i);
            if (iface.getId() == acNum && iface.getAlternateSetting() == 0) {
                if (usbConnection.claimInterface(iface, true)) {
                    claimedAcInterface = iface;
                    logDiag("已接管 AudioControl 接口 #" + acNum);
                }
                break;
            }
        }
    }

    private void probeUac2ClockRates() {
        if (usbConnection == null || parsedDevice == null || !parsedDevice.isUac2()) return;
        int clockId = parsedDevice.resolveClockId(parsedDevice.playbackAlts.isEmpty() ? null : parsedDevice.playbackAlts.get(0));
        if (clockId <= 0 || parsedDevice.acInterfaceNumber < 0) return;
        byte[] buf = new byte[256];
        int wValue = 0x0100; // CS_SAM_FREQ_CONTROL
        int wIndex = ((clockId & 0xFF) << 8) | (parsedDevice.acInterfaceNumber & 0xFF);
        int len = usbConnection.controlTransfer(0xA1, 0x02, wValue, wIndex, buf, buf.length, 400);
        if (len >= 14) {
            byte[] slice = new byte[len];
            System.arraycopy(buf, 0, slice, 0, len);
            probedUac2Rates = FengUsbDescriptorParser.parseUac2ClockRanges(slice);
            logDiag("UAC2 时钟源(" + clockId + ") 支持采样率: " + java.util.Arrays.toString(probedUac2Rates));
        } else {
            // Fallback probe standard rates if DAC returns empty RANGE
            probedUac2Rates = new int[] { 44100, 48000, 88200, 96000, 176400, 192000, 384000 };
            logDiag("UAC2 时钟 RANGE 查询返回 " + len + "，使用标准采样率探测表");
        }
    }

    private void probeHardwareVolume() {
        hwVolSupported = false;
        if (usbConnection == null || parsedDevice == null || parsedDevice.playbackFeatureUnit == null) {
            hwVolState = "当前 DAC 未声明硬件音量单元";
            return;
        }
        FengUsbDescriptorParser.FeatureUnit fu = parsedDevice.playbackFeatureUnit;
        int ch = fu.hasMasterVolume ? 0 : 1;
        int wValue = 0x0200 | (ch & 0xFF); // FU_VOLUME_CONTROL
        int wIndex = ((fu.unitId & 0xFF) << 8) | (fu.acInterfaceNumber & 0xFF);
        if (parsedDevice.isUac2()) {
            byte[] buf = new byte[64];
            int len = usbConnection.controlTransfer(0xA1, 0x02, wValue, wIndex, buf, buf.length, 300); // RANGE
            if (len >= 8) {
                int minRaw = (short) ((buf[2] & 0xFF) | ((buf[3] & 0xFF) << 8));
                int maxRaw = (short) ((buf[4] & 0xFF) | ((buf[5] & 0xFF) << 8));
                int resRaw = (buf[6] & 0xFF) | ((buf[7] & 0xFF) << 8);
                if (maxRaw > minRaw) {
                    hwVolSupported = true;
                    hwVolMinDb = FengUsbDescriptorParser.q88ToDb(minRaw);
                    hwVolMaxDb = FengUsbDescriptorParser.q88ToDb(maxRaw);
                    hwVolResDb = Math.max(0.05, resRaw / 256.0);
                    hwVolState = String.format(Locale.US, "已支持 (%.1f ~ %.1f dB, 步进 %.2f dB)", hwVolMinDb, hwVolMaxDb, hwVolResDb);
                    logDiag("UAC2 硬件音量探测成功: " + hwVolState);
                    return;
                }
            }
        } else {
            byte[] bMin = new byte[2], bMax = new byte[2], bRes = new byte[2];
            int lMin = usbConnection.controlTransfer(0xA1, 0x82, wValue, wIndex, bMin, 2, 300); // GET_MIN
            int lMax = usbConnection.controlTransfer(0xA1, 0x83, wValue, wIndex, bMax, 2, 300); // GET_MAX
            int lRes = usbConnection.controlTransfer(0xA1, 0x84, wValue, wIndex, bRes, 2, 300); // GET_RES
            if (lMin == 2 && lMax == 2) {
                int minRaw = (short) ((bMin[0] & 0xFF) | ((bMin[1] & 0xFF) << 8));
                int maxRaw = (short) ((bMax[0] & 0xFF) | ((bMax[1] & 0xFF) << 8));
                int resRaw = lRes == 2 ? ((bRes[0] & 0xFF) | ((bRes[1] & 0xFF) << 8)) : 128;
                if (maxRaw > minRaw) {
                    hwVolSupported = true;
                    hwVolMinDb = FengUsbDescriptorParser.q88ToDb(minRaw);
                    hwVolMaxDb = FengUsbDescriptorParser.q88ToDb(maxRaw);
                    hwVolResDb = Math.max(0.05, resRaw / 256.0);
                    hwVolState = String.format(Locale.US, "已支持 (%.1f ~ %.1f dB, 步进 %.2f dB)", hwVolMinDb, hwVolMaxDb, hwVolResDb);
                    logDiag("UAC1 硬件音量探测成功: " + hwVolState);
                    return;
                }
            }
        }
        hwVolState = "DAC 未响应硬件音量查询，使用数字音量";
    }

    private void setDspGain(float gain) {
        long h = acquireNativeHandle(false);
        if (h == 0L) return;
        try {
            FengUsbNative.nativeSetVolume(h, gain);
            appliedDspGain = gain;
        }
        finally { releaseNativeHandle(); }
    }

    private boolean writeControl(UsbDeviceConnection conn, int seq, int index, int selector,
                                 boolean master, int channels, byte[] data) {
        if (!master && (channels < 1 || channels > 32)) return false;
        for (int ch = master ? 0 : 1; ch <= (master ? 0 : channels); ch++) {
            if (closed || seq != hwVolSeq.get() ||
                    conn.controlTransfer(0x21, 0x01, selector | ch, index, data, data.length, 150) != data.length) {
                return false;
            }
        }
        return true;
    }

    private boolean writeVolume(UsbDeviceConnection conn, int seq, FengUsbDescriptorParser.FeatureUnit fu,
                                FengUsbDescriptorParser.VolumeSplit split) {
        int index = ((fu.unitId & 255) << 8) | (fu.acInterfaceNumber & 255);
        int q = split.hwQ88;
        // Set attenuation on ALL channels before attempting to unmute.
        if (!writeControl(conn, seq, index, 0x0200, fu.hasMasterVolume, fu.channelCount,
                new byte[] { (byte) q, (byte) (q >> 8) })) return false;
        return !(fu.hasMasterMute || fu.hasChannelMute) ||
                writeControl(conn, seq, index, 0x0100, fu.hasMasterMute, fu.channelCount,
                        new byte[] { (byte) (split.hwMute ? 1 : 0) });
    }

    private synchronized void applyVolumeToHardwareAndDsp() {
        if (closed || !sessionActive) return;
        final int seq = hwVolSeq.incrementAndGet();
        final UsbDeviceConnection conn = usbConnection;
        final FengUsbDescriptorParser.FeatureUnit fu = hwVolSupported && parsedDevice != null
                ? parsedDevice.playbackFeatureUnit : null;
        final FengUsbDescriptorParser.VolumeSplit split = FengUsbDescriptorParser.computeVolumeSplit(
            volumeStep, volumeMode, smoothVolumeHandover, hwVolSupported, hwVolMinDb, hwVolMaxDb, hwVolResDb);
        // A successful RANGE query says nothing about SET_CUR. Budget for possible positive DAC gain.
        float guard = volumeStep == 0 ? 0f : FengUsbDescriptorParser.dbToLinear(
                split.targetDb - Math.max(0.0, hwVolMaxDb));
        setDspGain(guard);
        if (fu == null || conn == null) return;
        final boolean digital = "digital".equals(split.effectiveMode);
        final boolean drain = digital && hardwareGainInUse;
        if (!digital) hardwareGainInUse = true;
        usbCtrlExecutor.execute(() -> {
            if (closed || seq != hwVolSeq.get()) return;
            boolean ok = false;
            try {
                boolean ready = !drain;
                if (drain) {
                    long h = acquireNativeHandle(false);
                    if (h == 0L) return;
                    try { ready = FengUsbNative.nativeAwaitVolumeDrain(h); }
                    finally { releaseNativeHandle(); }
                }
                synchronized (usbConnLock) {
                    if (closed || seq != hwVolSeq.get() || conn != usbConnection) return;
                    ok = ready && writeVolume(conn, seq, fu, split);
                }
            } catch (RuntimeException ex) {
                logDiag("硬件音量写入异常: " + ex.getMessage());
            }
            final boolean confirmed = ok;
            mainHandler.post(() -> {
                synchronized (FengUsbAudio.this) {
                    if (closed || !sessionActive || seq != hwVolSeq.get() || conn != usbConnection) return;
                    if (confirmed) {
                        hardwareGainInUse = !digital;
                        setDspGain(split.digitalLinear);
                    } else {
                        hwVolSupported = false;
                        hwVolState = "DAC 未确认音量写入，已保留数字衰减";
                        logDiag(hwVolState);
                    }
                }
                publishSnapshot(false);
            });
        });
    }

    private boolean configureUsbSampleRate(FengUsbDescriptorParser.AltSetting alt, int sampleRate) {
        if (usbConnection == null || parsedDevice == null || alt == null) return false;
        boolean uac2 = parsedDevice.isUac2();
        int index = alt.outEpAddr & 255;
        if (uac2) {
            int clock = parsedDevice.resolveClockId(alt);
            if (clock <= 0 || parsedDevice.acInterfaceNumber < 0) return false;
            index = ((clock & 255) << 8) | (parsedDevice.acInterfaceNumber & 255);
        } else if (!alt.uac1SamplingFreqCtrl && alt.discreteRates.size() == 1) {
            return alt.discreteRates.get(0) == sampleRate;
        }
        int size = uac2 ? 4 : 3;
        byte[] payload = new byte[size];
        for (int i = 0; i < size; i++) payload[i] = (byte) (sampleRate >> (8 * i));
        int type = uac2 ? 0x21 : 0x22;
        int written = usbConnection.controlTransfer(type, 1, 0x0100, index, payload, size, 400);
        logDiag("USB 设置采样率 " + sampleRate + " Hz -> " + written + "/" + size);
        if (written == size) return true;
        // Fixed/read-only clocks may stall SET_CUR. Require a complete, matching GET_CUR.
        byte[] current = new byte[size];
        return usbConnection.controlTransfer(type | 0x80, uac2 ? 1 : 0x81, 0x0100, index,
                current, size, 400) == size && java.util.Arrays.equals(current, payload);
    }

    private boolean claimAndSelectStreamingAlt(FengUsbDescriptorParser.AltSetting alt) {
        if (usbDevice == null || usbConnection == null || alt == null) return false;
        UsbInterface target = null;
        for (int i = 0; i < usbDevice.getInterfaceCount(); i++) {
            UsbInterface iface = usbDevice.getInterface(i);
            if (iface.getId() == alt.interfaceNumber && iface.getAlternateSetting() == alt.altSetting) {
                target = iface;
                break;
            }
        }
        if (target == null) return false;
        if (claimedAsInterface != null && claimedAsInterface.getId() != target.getId()) {
            releaseStreamingInterface();
        }
        if (claimedAsInterface == null) {
            if (!usbConnection.claimInterface(target, true)) {
                logDiag("claimInterface(AS #" + alt.interfaceNumber + ") 失败");
                return false;
            }
            claimedAsInterface = target;
        }
        if (activeAsAltSetting != alt.altSetting) {
            if (!usbConnection.setInterface(target)) {
                logDiag("setInterface(AS #" + alt.interfaceNumber + " alt=" + alt.altSetting + ") 失败");
                return false;
            }
            activeAsAltSetting = alt.altSetting;
            logDiag("已切换 AudioStreaming 接口 #" + alt.interfaceNumber + " Alt=" + alt.altSetting);
        }
        return true;
    }

    private void releaseStreamingInterface() {
        if (usbConnection != null && usbDevice != null && claimedAsInterface != null) {
            // Switch back to zero-bandwidth AltSetting 0 to save DAC power and avoid screen lockup
            try {
                for (int i = 0; i < usbDevice.getInterfaceCount(); i++) {
                    UsbInterface iface = usbDevice.getInterface(i);
                    if (iface.getId() == claimedAsInterface.getId() && iface.getAlternateSetting() == 0) {
                        usbConnection.setInterface(iface);
                        break;
                    }
                }
            } catch (Throwable ignored) {}
            try { usbConnection.releaseInterface(claimedAsInterface); } catch (Throwable ignored) {}
        }
        claimedAsInterface = null;
        activeAsAltSetting = -1;
    }

    private void closeDeviceConnection() {
        closeDeviceConnection(false);
    }

    private void closeDeviceConnection(boolean syncWait) {
        final int myCloseGen = connGen.incrementAndGet();
        final UsbDevice closingDev = usbDevice;
        stopPlaybackInternal(true, syncWait);
        Runnable closeConn = () -> {
            synchronized (usbConnLock) {
                if (!syncWait && connGen.get() != myCloseGen &&
                    (openedForDevice == null || closingDev == null || openedForDevice.getDeviceId() != closingDev.getDeviceId())) {
                    return;
                }
                if (!syncWait && connGen.get() != myCloseGen && usbDevice != null && closingDev != null &&
                    usbDevice.getDeviceId() == closingDev.getDeviceId() && sessionActive) {
                    return;
                }
                releaseStreamingInterface();
                if (usbConnection != null && claimedAcInterface != null) {
                    try { usbConnection.releaseInterface(claimedAcInterface); } catch (Throwable ignored) {}
                }
                claimedAcInterface = null;
                if (usbConnection != null) {
                    try { usbConnection.close(); } catch (Throwable ignored) {}
                }
                usbConnection = null;
                openedForDevice = null;
                hwVolSupported = false;
                hwVolMaxDb = 0.0;
                hwVolState = "播放开始后检测";
            }
        };
        if (syncWait || Looper.myLooper() != Looper.getMainLooper() || usbCtrlExecutor.isShutdown()) {
            closeConn.run();
        } else {
            try { usbCtrlExecutor.execute(closeConn); }
            catch (Throwable ignored) { closeConn.run(); }
        }
    }

    private void leaveUsbPaused(String reason) {
        boolean active = sessionActive;
        double position = getPositionSec();
        if (active) callbacks.onNeedPauseSystem();
        closeDeviceConnection();
        if (active) {
            currentActualOutput = "MediaPlayer";
            callbacks.onFallbackToSystem(reason, position);
        }
    }

    private void handleDeviceDetached() {
        boolean wasActive = sessionActive;
        leaveUsbPaused("USB DAC 已拔出");
        usbDevice = null;
        parsedDevice = null;
        probedUac2Rates = new int[0];
        hwVolSupported = false;
        hwVolState = "播放开始后检测";
        negotiatedFormatSummary = "待协商";
        negotiatedDepthSummary = "待协商";
        activeSourceSummary = "";
        activeStreamSummary = "";
        activeDacEndpointSummary = "";
        sessionSrcRate = 0;
        sessionSrcBits = 0;
        sessionSrcCh = 0;
        sessionSrcCodec = "";
        sessionEndpointLabel = "";
        sessionSyncLabel = "";
        dacProfileMatched = false;
        safeVolTriggered = false;
        fallbackReason = wasActive ? "USB DAC 已拔出，播放已安全暂停" : "";
        callbacks.onUsbVolumeControlChanged(false, volumeStep);
        publishSnapshot(false);
    }

    void updateConfig(JSONObject msg) {
        if (closed || msg == null) return;
        boolean needRestartHint = false;
        boolean volumeChanged = false;

        if (msg.has("enabled")) {
            boolean next = msg.optBoolean("enabled", enabled);
            if (next != enabled) {
                enabled = next;
                fallbackReason = "";
                logDiag("USB 独占总开关 -> " + (enabled ? "开启" : "关闭"));
                if (!enabled) {
                    leaveUsbPaused("USB 独占已关闭");
                } else {
                    callbacks.onNeedPauseSystem();
                    refreshDevices(true);
                }
            }
        }
        if (msg.has("outputSampleRate")) {
            int sr = Math.max(0, msg.optInt("outputSampleRate", 0));
            if (sr != outputSampleRate) {
                outputSampleRate = sr;
                needRestartHint = true;
                logDiag("输出采样率偏好 -> " + (sr == 0 ? "自适应" : sr + " Hz"));
            }
        }
        if (msg.has("volumeStep")) {
            int step = clampInt(msg.optInt("volumeStep", volumeStep), 0, FengUsbDescriptorParser.MAX_VOLUME_STEP);
            if (step != volumeStep) {
                volumeStep = step;
                volumeChanged = true;
            }
        }
        if (msg.has("volumeMode")) {
            String m = msg.optString("volumeMode", volumeMode);
            if ("auto".equals(m) || "hardware".equals(m) || "digital".equals(m)) {
                if (!m.equals(volumeMode)) {
                    volumeMode = m;
                    volumeChanged = true;
                    logDiag("音量控制模式 -> " + m);
                }
            }
        }
        if (msg.has("smoothVolumeHandover")) {
            boolean sm = msg.optBoolean("smoothVolumeHandover", smoothVolumeHandover);
            if (sm != smoothVolumeHandover) {
                smoothVolumeHandover = sm;
                volumeChanged = true;
            }
        }
        if (msg.has("fgBufferMs")) {
            fgBufferMs = clampInt(msg.optInt("fgBufferMs", fgBufferMs), 50, 500);
            long h = acquireNativeHandle(false);
            if (h != 0L) {
                try { FengUsbNative.nativeSetTargetBufferMs(h, activeTargetBufferMs()); }
                finally { releaseNativeHandle(); }
            }
        }
        if (msg.has("bgBufferMs")) {
            bgBufferMs = clampInt(msg.optInt("bgBufferMs", bgBufferMs), 300, 3000);
            long h = acquireNativeHandle(false);
            if (h != 0L) {
                try { FengUsbNative.nativeSetTargetBufferMs(h, activeTargetBufferMs()); }
                finally { releaseNativeHandle(); }
            }
        }
        if (msg.has("bitDepthCompat")) {
            bitDepthCompat = msg.optBoolean("bitDepthCompat", bitDepthCompat);
        }
        if (msg.has("channelCompat")) {
            channelCompat = msg.optBoolean("channelCompat", channelCompat);
        }
        if (msg.has("tpdfDither")) {
            tpdfDither = msg.optBoolean("tpdfDither", tpdfDither);
            long h = acquireNativeHandle(false);
            if (h != 0L) {
                try { FengUsbNative.nativeSetTpdfDither(h, tpdfDither); }
                finally { releaseNativeHandle(); }
            }
        }
        if (msg.has("delayLinkSetup")) {
            delayLinkSetup = msg.optBoolean("delayLinkSetup", delayLinkSetup);
            if (delayLinkSetup && !sessionActive) {
                releaseStreamingInterface();
            }
        }
        if (msg.has("usbAttachEntry")) {
            boolean nextEntry = msg.optBoolean("usbAttachEntry", usbAttachEntry);
            if (nextEntry != usbAttachEntry) {
                usbAttachEntry = nextEntry;
                applyUsbAttachAlias(usbAttachEntry);
            }
        }
        if (msg.has("balanceDb")) {
            float b = Math.max(-6.0f, Math.min(6.0f, (float) msg.optDouble("balanceDb", balanceDb)));
            b = Math.round(b * 2.0f) / 2.0f;
            if (Math.abs(b - balanceDb) >= 0.01f) {
                balanceDb = b;
                applyBalanceToDsp();
                logDiag("声道平衡 -> " + String.format(Locale.US, "%+.1f dB", balanceDb));
            }
        }
        if (msg.has("safeVolGuard")) {
            safeVolGuard = msg.optBoolean("safeVolGuard", safeVolGuard);
            if (!safeVolGuard) safeVolTriggered = false;
        }
        if (msg.has("safeVolMaxStep")) {
            safeVolMaxStep = clampInt(msg.optInt("safeVolMaxStep", safeVolMaxStep), 60, FengUsbDescriptorParser.MAX_VOLUME_STEP);
        }
        if (msg.optBoolean("forgetDacProfile", false)) {
            String key = currentDacProfileKey();
            if (!key.isEmpty()) {
                prefs.edit().remove(key).apply();
                dacProfileMatched = false;
                logDiag("已清除当前 DAC 记忆档案");
            }
            publishSnapshot(false);
            return;
        }

        if (volumeChanged) safeVolTriggered = false;
        saveSettings();
        if (volumeChanged) {
            applyVolumeToHardwareAndDsp();
            if (shouldInterceptVolumeKey()) callbacks.onUsbVolumeControlChanged(true, volumeStep);
        }
        if (needRestartHint && sessionActive) {
            logDiag("输出采样率变更将在下一曲或重新播放时生效");
        }
        publishSnapshot(false);
    }

    void adjustVolumeStep(int delta) {
        int next = clampInt(volumeStep + delta, 0, FengUsbDescriptorParser.MAX_VOLUME_STEP);
        if (next == volumeStep) return;
        volumeStep = next;
        saveSettings();
        applyVolumeToHardwareAndDsp();
        if (shouldInterceptVolumeKey()) callbacks.onUsbVolumeControlChanged(true, volumeStep);
        publishSnapshot(false);
    }

    void setVolumeStepAbsolute(int step) {
        int next = clampInt(step, 0, FengUsbDescriptorParser.MAX_VOLUME_STEP);
        if (next == volumeStep) return;
        volumeStep = next;
        saveSettings();
        applyVolumeToHardwareAndDsp();
        publishSnapshot(false);
    }

    private void applyUsbAttachAlias(boolean enableAlias) {
        try {
            ComponentName cn = new ComponentName(context.getPackageName(), context.getPackageName() + ".UsbAttachAlias");
            int state = enableAlias
                ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
            context.getPackageManager().setComponentEnabledSetting(cn, state, PackageManager.DONT_KILL_APP);
            logDiag("未打开时 USB 授权入口 -> " + (enableAlias ? "已启用" : "已禁用"));
        } catch (Throwable t) {
            logDiag("切换 USB 授权入口组件失败: " + t.getMessage());
        }
    }

    /**
     * Start playing a track through the user-space USB exclusive pipeline.
     * Returns true if USB pipeline accepted ownership; false if caller should fall back to MediaPlayer.
     */
    boolean startTrack(String effectiveUrl, Map<String, String> headers, long resumeMs, boolean autoPlay) {
        if (!enabled) {
            stopPlaybackInternal(false, false);
            return false;
        }
        if (nativeHandle == 0L) {
            stopPlaybackInternal(false, false);
            fallbackReason = "原生 USB 等时引擎未加载";
            publishSnapshot(false);
            return false;
        }
        if (usbDevice == null) {
            stopPlaybackInternal(false, false);
            fallbackReason = "未检测到 USB DAC";
            publishSnapshot(false);
            return false;
        }
        if (usbManager == null || !usbManager.hasPermission(usbDevice)) {
            stopPlaybackInternal(false, false);
            fallbackReason = "等待 USB 设备访问授权";
            requestPermission(usbDevice);
            publishSnapshot(false);
            return false;
        }

        // Detach prior session synchronously without blocking the UI thread on join/nativeStop/USB controlTransfer.
        connGen.incrementAndGet();
        final Thread prevWorker = detachActiveSessionForRestart();
        final int myGen;
        synchronized (this) {
            myGen = ++sessionGeneration;
            stopDecodeRequested = false;
            pendingSeekUs = -1L;
            pendingSeekTargetSec = -1.0;
            sessionBaseSec = Math.max(0.0, resumeMs / 1000.0);
            sessionPlaying = autoPlay;
            sessionPaused = !autoPlay;
            sessionActive = true;
            systemPlaybackActive = false;
            fallbackReason = "";
            currentActualOutput = "USB 独占";
            telBufferMs = 0;
            telMinBufferMs = -1;
            telIsoPackets = 0;
            telXruns = 0;
            telLastErrno = 0;
        }

        final long decodeHandle = acquireNativeHandle(false);
        if (decodeHandle == 0L) {
            closeDeviceConnection(false);
            return false;
        }
        Thread worker = new Thread(() -> runDecodeAndStream(myGen, decodeHandle, prevWorker, effectiveUrl, headers, resumeMs), "FengUsbDecode");
        decodeThread = worker;
        try {
            worker.start();
        } catch (Throwable t) {
            releaseNativeHandle();
            decodeThread = null;
            closeDeviceConnection(false);
            return false;
        }
        mainHandler.removeCallbacks(telemetryTicker);
        mainHandler.postDelayed(telemetryTicker, 300L);
        publishSnapshot(false);
        return true;
    }

    private Thread detachActiveSessionForRestart() {
        boolean ownedVolume = streamReady;
        synchronized (this) {
            streamReady = false;
            sessionActive = false;
            sessionGeneration++;
            hwVolSeq.incrementAndGet();
            hardwareGainInUse = false;
        }
        if (ownedVolume) callbacks.onUsbVolumeControlChanged(false, volumeStep);
        stopDecodeRequested = true;
        pendingSeekUs = -1L;
        pendingSeekTargetSec = -1.0;
        sessionPlaying = false;
        sessionPaused = false;
        wakeDecodeThread();
        mainHandler.removeCallbacks(telemetryTicker);
        Thread prev = decodeThread;
        decodeThread = null;
        if (prev != null && prev != Thread.currentThread()) {
            prev.interrupt();
        }
        return prev;
    }

    private void runDecodeAndStream(int myGen, long decodeHandle, Thread prevWorker, String effectiveUrl, Map<String, String> headers, long resumeMs) {
        MediaExtractor extractor = null;
        MediaCodec codec = null;
        try {
            try {
                Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO);
            } catch (Throwable ignored) {}
            if (prevWorker != null && prevWorker != Thread.currentThread()) {
                try { prevWorker.join(450L); } catch (InterruptedException ignored) {}
            }
            if (stopDecodeRequested || myGen != sessionGeneration) return;
            if (!openAndInspectDevice(true)) {
                failOrFallback(myGen, fallbackReason.isEmpty() ? "无法打开 USB 设备连接" : fallbackReason);
                return;
            }
            if (stopDecodeRequested || myGen != sessionGeneration) return;
            extractor = new MediaExtractor();
            if (effectiveUrl.startsWith("content://")) {
                extractor.setDataSource(context, Uri.parse(effectiveUrl), null);
            } else if (effectiveUrl.startsWith("file://")) {
                String path = Uri.parse(effectiveUrl).getPath();
                extractor.setDataSource(path != null ? path : effectiveUrl);
            } else if (effectiveUrl.startsWith("http://") || effectiveUrl.startsWith("https://")) {
                extractor.setDataSource(effectiveUrl, headers != null ? headers : new HashMap<>());
            } else if (new File(effectiveUrl).exists()) {
                extractor.setDataSource(effectiveUrl);
            } else {
                extractor.setDataSource(context, Uri.parse(effectiveUrl), headers);
            }

            int trackIdx = -1;
            MediaFormat trackFmt = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat f = extractor.getTrackFormat(i);
                String mime = f.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    trackIdx = i;
                    trackFmt = f;
                    break;
                }
            }
            if (trackIdx < 0 || trackFmt == null) {
                failOrFallback(myGen, "未找到可解码的音频轨道");
                return;
            }
            extractor.selectTrack(trackIdx);
            if (resumeMs > 0) {
                extractor.seekTo(resumeMs * 1000L, MediaExtractor.SEEK_TO_CLOSEST_SYNC);
                long actualUs = extractor.getSampleTime();
                if (actualUs >= 0) sessionBaseSec = actualUs / 1_000_000.0;
            }

            String mime = trackFmt.getString(MediaFormat.KEY_MIME);
            int srcRate = trackFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE) ? trackFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) : 48000;
            int srcCh = trackFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT) ? trackFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : 2;
            int srcEnc = (Build.VERSION.SDK_INT >= 24 && trackFmt.containsKey(MediaFormat.KEY_PCM_ENCODING))
                ? trackFmt.getInteger(MediaFormat.KEY_PCM_ENCODING)
                : AudioFormat.ENCODING_PCM_16BIT;
            long durUs = trackFmt.containsKey(MediaFormat.KEY_DURATION) ? trackFmt.getLong(MediaFormat.KEY_DURATION) : 0L;
            sessionDurationSec = durUs > 0 ? durUs / 1_000_000.0 : 0.0;

            boolean isRawPcm = "audio/raw".equalsIgnoreCase(mime);
            byte[] initialDecodedChunk = null;
            int initialDecodedLen = 0;
            boolean initialOutputEos = false;
            boolean initialInputEos = false;

            if (!isRawPcm) {
                // Probe MediaCodec's real decoded PCM format (e.g. 24-bit/32-bit FLAC) BEFORE negotiating the USB DAC stream
                codec = MediaCodec.createDecoderByType(mime);
                codec.configure(trackFmt, null, null, 0);
                codec.start();
                MediaCodec.BufferInfo probeInfo = new MediaCodec.BufferInfo();
                boolean gotFormat = false;
                for (int probeStep = 0; probeStep < 24 && !stopDecodeRequested && myGen == sessionGeneration; probeStep++) {
                    if (!initialInputEos) {
                        int inIdx = codec.dequeueInputBuffer(8000L);
                        if (inIdx >= 0) {
                            ByteBuffer inBuf = codec.getInputBuffer(inIdx);
                            if (inBuf != null) {
                                int sampleSize = extractor.readSampleData(inBuf, 0);
                                if (sampleSize < 0) {
                                    codec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                                    initialInputEos = true;
                                } else {
                                    long pts = extractor.getSampleTime();
                                    codec.queueInputBuffer(inIdx, 0, sampleSize, pts, 0);
                                    extractor.advance();
                                }
                            }
                        }
                    }
                    int outIdx = codec.dequeueOutputBuffer(probeInfo, 8000L);
                    if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        MediaFormat of = codec.getOutputFormat();
                        if (of.containsKey(MediaFormat.KEY_SAMPLE_RATE)) srcRate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                        if (of.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) srcCh = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                        if (Build.VERSION.SDK_INT >= 24 && of.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                            srcEnc = of.getInteger(MediaFormat.KEY_PCM_ENCODING);
                        }
                        gotFormat = true;
                        break;
                    } else if (outIdx >= 0) {
                        MediaFormat of = codec.getOutputFormat();
                        if (of.containsKey(MediaFormat.KEY_SAMPLE_RATE)) srcRate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                        if (of.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) srcCh = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                        if (Build.VERSION.SDK_INT >= 24 && of.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                            srcEnc = of.getInteger(MediaFormat.KEY_PCM_ENCODING);
                        }
                        if ((probeInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                            initialOutputEos = true;
                        }
                        if (probeInfo.size > 0) {
                            ByteBuffer outBuf = codec.getOutputBuffer(outIdx);
                            if (outBuf != null) {
                                initialDecodedChunk = new byte[probeInfo.size];
                                outBuf.position(probeInfo.offset);
                                outBuf.limit(probeInfo.offset + probeInfo.size);
                                outBuf.get(initialDecodedChunk, 0, probeInfo.size);
                                initialDecodedLen = probeInfo.size;
                            }
                        }
                        codec.releaseOutputBuffer(outIdx, false);
                        gotFormat = true;
                        break;
                    }
                }
                if (!gotFormat) {
                    try {
                        MediaFormat of = codec.getOutputFormat();
                        if (of.containsKey(MediaFormat.KEY_SAMPLE_RATE)) srcRate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                        if (of.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) srcCh = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                        if (Build.VERSION.SDK_INT >= 24 && of.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                            srcEnc = of.getInteger(MediaFormat.KEY_PCM_ENCODING);
                        }
                    } catch (Throwable ignored) {}
                }
            }
            if (stopDecodeRequested || myGen != sessionGeneration) return;

            int srcBits = encodingToBits(srcEnc);
            FengUsbDescriptorParser.NegotiatedFormat neg = FengUsbDescriptorParser.negotiate(
                parsedDevice, srcRate, srcBits, srcCh, outputSampleRate, bitDepthCompat, channelCompat, probedUac2Rates);
            if (!neg.ok || neg.alt == null) {
                failOrFallback(myGen, neg.reason);
                return;
            }
            if (stopDecodeRequested || myGen != sessionGeneration) return;

            int fd;
            synchronized (usbConnLock) {
                if (myGen != sessionGeneration) return;
                if (!claimAndSelectStreamingAlt(neg.alt)) {
                    failOrFallback(myGen, "无法切换 USB DAC 音频接口配置");
                    return;
                }
                if (!configureUsbSampleRate(neg.alt, neg.sampleRate)) {
                    failOrFallback(myGen, "DAC 未确认采样率 " + neg.sampleRate + " Hz");
                    return;
                }
                fd = usbConnection != null ? usbConnection.getFileDescriptor() : -1;
            }
            if (fd < 0) {
                failOrFallback(myGen, "USB 文件描述符无效");
                return;
            }

            // Serialize ownership with stopPlaybackInternal. A late exiting worker
            // must never stop or start the next generation's shared native engine.
            long h = decodeHandle;
            synchronized (this) {
                if (myGen != sessionGeneration || !sessionActive) return;
                sessionOutRate = neg.sampleRate;
                sessionOutBits = neg.bitDepth;
                sessionOutCh = neg.channels;
                sessionSrcRate = srcRate;
                sessionSrcBits = srcBits;
                sessionSrcCh = srcCh;
                sessionSrcCodec = mime != null && mime.startsWith("audio/") ? mime.substring(6).toUpperCase(Locale.US) : "PCM";
                sessionEndpointLabel = String.format(Locale.US, "EP 0x%02X", neg.alt.outEpAddr);
                sessionSyncLabel = neg.alt.syncLabel();
                if (h == 0L) {
                    failOrFallback(myGen, "原生 USB 等时引擎未就绪");
                    return;
                }
                FengUsbNative.nativeSetTargetBufferMs(h, activeTargetBufferMs());
                FengUsbNative.nativeSetTpdfDither(h, tpdfDither);
                applyBalanceToDsp();
                applyVolumeToHardwareAndDsp();
                FengUsbNative.nativeSetPaused(h, sessionPaused);

                if (!FengUsbNative.nativeStart(
                        h, fd, neg.alt.outEpAddr, neg.alt.outMaxPacketSize,
                        neg.sampleRate, neg.channels, neg.bitDepth, neg.subslotBytes,
                        neg.packetPeriodUs, neg.alt.feedbackEpAddr, neg.alt.feedbackMaxPacketSize, neg.highSpeed)) {
                    failOrFallback(myGen, "启动用户态等时传输线程失败");
                    return;
                }
            }

            negotiatedFormatSummary = FengUsbDescriptorParser.formatRateLabel(neg.sampleRate) + " / " + neg.channels + "ch";
            negotiatedDepthSummary = neg.bitDepth + "-bit" + (neg.subslotBytes == 3 ? " (24P)" : neg.subslotBytes == 4 ? " (32C)" : "");
            activeSourceSummary = FengUsbDescriptorParser.formatRateLabel(srcRate) + " / " + srcBits + "-bit / " + srcCh + "ch";
            activeStreamSummary = FengUsbDescriptorParser.formatRateLabel(neg.sampleRate) + " / " + neg.bitDepth + "-bit / " + neg.channels + "ch";
            activeDacEndpointSummary = String.format(Locale.US, "EP 0x%02X · %s · %s",
                neg.alt.outEpAddr, parsedDevice.uacLabel(), neg.alt.syncLabel());

            JSONObject specJson = new JSONObject();
            specJson.put("sampleRate", srcRate);
            specJson.put("channels", srcCh);
            specJson.put("bitDepth", srcBits);
            specJson.put("pcmEncoding", srcEnc);
            specJson.put("codec", mime != null ? mime : "");
            specJson.put("usbExclusive", true);

            mainHandler.post(() -> {
                if (myGen == sessionGeneration && sessionActive) {
                    streamReady = true;
                    callbacks.onUsbVolumeControlChanged(shouldInterceptVolumeKey(), volumeStep);
                    callbacks.onPrepared(sessionDurationSec, specJson);
                    publishSnapshot(false);
                }
            });

            long[] decodeTel = new long[8];
            if (initialDecodedChunk != null && initialDecodedLen > 0) {
                if (!pushPcmBlocking(myGen, decodeHandle, initialDecodedChunk, initialDecodedLen, srcRate, srcCh, srcEnc, decodeTel)) {
                    return;
                }
            }

            // Streaming + EOS drain loop: supports seeking backwards even while draining near EOF
            boolean firstPass = true;
            while (!stopDecodeRequested && myGen == sessionGeneration) {
                if (isRawPcm) {
                    streamRawPcm(myGen, decodeHandle, extractor, srcRate, srcCh, srcEnc, decodeTel);
                } else {
                    boolean startOutEos = firstPass && initialOutputEos;
                    boolean startInEos = firstPass && initialInputEos;
                    if (!startOutEos) {
                        streamDecodedPcm(myGen, decodeHandle, extractor, codec, srcRate, srcCh, srcEnc, startInEos, decodeTel);
                    }
                }
                firstPass = false;
                if (stopDecodeRequested || myGen != sessionGeneration) return;

                // Signal EOS and wait until ring buffer drains cleanly to the DAC (interruptible by seek)
                FengUsbNative.nativeMarkEos(h);
                boolean soughtDuringDrain = false;
                while (!stopDecodeRequested && myGen == sessionGeneration) {
                    if (pendingSeekUs >= 0) {
                        handlePendingSeek(decodeHandle, extractor, codec);
                        soughtDuringDrain = true;
                        break;
                    }
                    FengUsbNative.nativeGetTelemetry(h, decodeTel);
                    if (decodeTel[5] != 0) {
                        failOrFallback(myGen, "USB 等时传输中断 (errno=" + decodeTel[6] + ")");
                        return;
                    }
                    if (sessionPaused) {
                        waitWhilePaused(myGen);
                        continue;
                    }
                    if (!sessionPaused && decodeTel[0] <= 10) break;
                    Thread.sleep(20L);
                }
                if (soughtDuringDrain) continue;
                break;
            }
            if (!stopDecodeRequested && myGen == sessionGeneration) {
                mainHandler.post(() -> {
                    if (myGen == sessionGeneration && sessionActive) {
                        sessionPlaying = false;
                        callbacks.onCompleted();
                    }
                });
            }
        } catch (Throwable t) {
            if (!stopDecodeRequested && myGen == sessionGeneration) {
                logDiag("USB 解码/传输异常: " + t.getMessage());
                failOrFallback(myGen, "USB 独占解码异常：" + (t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName()));
            }
        } finally {
            if (codec != null) {
                try { codec.stop(); } catch (Throwable ignored) {}
                try { codec.release(); } catch (Throwable ignored) {}
            }
            if (extractor != null) {
                try { extractor.release(); } catch (Throwable ignored) {}
            }
            releaseNativeHandle();
        }
    }

    private static int encodingToSampleBytes(int enc) {
        if (enc == AudioFormat.ENCODING_PCM_FLOAT) return 4;
        if (Build.VERSION.SDK_INT >= 31 && enc == AudioFormat.ENCODING_PCM_24BIT_PACKED) return 3;
        if (Build.VERSION.SDK_INT >= 31 && enc == AudioFormat.ENCODING_PCM_32BIT) return 4;
        return 2;
    }

    private void waitWhilePaused(int myGen) throws InterruptedException {
        synchronized (pauseLock) {
            while (sessionPaused && !stopDecodeRequested && myGen == sessionGeneration && pendingSeekUs < 0) {
                pauseLock.wait(250L);
            }
        }
    }

    private void wakeDecodeThread() {
        synchronized (pauseLock) {
            pauseLock.notifyAll();
        }
    }

    private void streamRawPcm(int myGen, long decodeHandle, MediaExtractor extractor, int rate, int ch, int enc, long[] decodeTel) throws InterruptedException {
        int srcFrameBytes = Math.max(1, Math.max(1, ch) * encodingToSampleBytes(enc));
        int chunkCap = Math.max(srcFrameBytes, (32768 / srcFrameBytes) * srcFrameBytes);
        ByteBuffer directBuf = ByteBuffer.allocateDirect(chunkCap + srcFrameBytes * 4);
        byte[] carryTmp = new byte[srcFrameBytes];
        int carry = 0;
        while (!stopDecodeRequested && myGen == sessionGeneration) {
            if (handlePendingSeek(decodeHandle, extractor, null)) {
                carry = 0;
            }
            if (sessionPaused) {
                waitWhilePaused(myGen);
                continue;
            }
            directBuf.clear();
            if (carry > 0) {
                directBuf.put(carryTmp, 0, carry);
            }
            int read = extractor.readSampleData(directBuf, carry);
            if (read < 0) break;
            if (read == 0) {
                extractor.advance();
                continue;
            }
            int total = carry + read;
            if (total > directBuf.capacity()) {
                ByteBuffer grown = ByteBuffer.allocateDirect(total + srcFrameBytes * 4);
                if (carry > 0) grown.put(carryTmp, 0, carry);
                directBuf = grown;
                read = extractor.readSampleData(directBuf, carry);
                if (read < 0) break;
                total = carry + read;
            }
            int aligned = (total / srcFrameBytes) * srcFrameBytes;
            if (aligned > 0) {
                if (!pushPcmDirectBlocking(myGen, decodeHandle, directBuf, 0, aligned, rate, ch, enc, decodeTel)) return;
            }
            carry = total - aligned;
            if (carry > 0) {
                directBuf.position(aligned);
                directBuf.get(carryTmp, 0, carry);
            }
            extractor.advance();
        }
    }

    private void streamDecodedPcm(int myGen, long decodeHandle, MediaExtractor extractor, MediaCodec codec, int initRate, int initCh, int initEnc, boolean initInputEos, long[] decodeTel) throws InterruptedException {
        int curRate = initRate;
        int curCh = initCh;
        int curEnc = initEnc;
        boolean inputEos = initInputEos;
        boolean outputEos = false;
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        ByteBuffer directFallback = null;

        while (!stopDecodeRequested && myGen == sessionGeneration && !outputEos) {
            if (handlePendingSeek(decodeHandle, extractor, codec)) {
                inputEos = false;
            }
            if (sessionPaused) {
                waitWhilePaused(myGen);
                continue;
            }
            if (!inputEos) {
                int inIdx = codec.dequeueInputBuffer(8000L);
                if (inIdx >= 0) {
                    ByteBuffer inBuf = codec.getInputBuffer(inIdx);
                    if (inBuf != null) {
                        int sampleSize = extractor.readSampleData(inBuf, 0);
                        if (sampleSize < 0) {
                            codec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputEos = true;
                        } else {
                            long pts = extractor.getSampleTime();
                            codec.queueInputBuffer(inIdx, 0, sampleSize, pts, 0);
                            extractor.advance();
                        }
                    }
                }
            }

            int outIdx = codec.dequeueOutputBuffer(info, 8000L);
            if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                MediaFormat of = codec.getOutputFormat();
                if (of.containsKey(MediaFormat.KEY_SAMPLE_RATE)) curRate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                if (of.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) curCh = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                if (Build.VERSION.SDK_INT >= 24 && of.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                    curEnc = of.getInteger(MediaFormat.KEY_PCM_ENCODING);
                }
            } else if (outIdx >= 0) {
                if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                    outputEos = true;
                }
                if (info.size > 0) {
                    ByteBuffer outBuf = codec.getOutputBuffer(outIdx);
                    if (outBuf != null) {
                        boolean ok;
                        if (outBuf.isDirect()) {
                            // Zero-copy path: pass MediaCodec's native DirectByteBuffer straight into JNI GetDirectBufferAddress
                            ok = pushPcmDirectBlocking(myGen, decodeHandle, outBuf, info.offset, info.size, curRate, curCh, curEnc, decodeTel);
                        } else {
                            if (directFallback == null || directFallback.capacity() < info.size) {
                                directFallback = ByteBuffer.allocateDirect(Math.max(65536, info.size));
                            }
                            directFallback.clear();
                            outBuf.position(info.offset);
                            outBuf.limit(info.offset + info.size);
                            directFallback.put(outBuf);
                            ok = pushPcmDirectBlocking(myGen, decodeHandle, directFallback, 0, info.size, curRate, curCh, curEnc, decodeTel);
                        }
                        if (!ok) {
                            codec.releaseOutputBuffer(outIdx, false);
                            return;
                        }
                    }
                }
                codec.releaseOutputBuffer(outIdx, false);
            }
        }
    }

    private boolean handlePendingSeek(long decodeHandle, MediaExtractor extractor, MediaCodec codec) {
        long seekUs = pendingSeekUs;
        if (seekUs < 0) return false;
        pendingSeekUs = -1L;
        extractor.seekTo(seekUs, MediaExtractor.SEEK_TO_CLOSEST_SYNC);
        long actualUs = extractor.getSampleTime();
        if (codec != null) {
            try { codec.flush(); } catch (Throwable ignored) {}
        }
        if (decodeHandle != 0L) FengUsbNative.nativeFlush(decodeHandle);
        sessionBaseSec = Math.max(0.0, (actualUs >= 0 ? actualUs : seekUs) / 1_000_000.0);
        pendingSeekTargetSec = -1.0;
        return true;
    }

    private boolean pushPcmDirectBlocking(int myGen, long decodeHandle, ByteBuffer directBuf, int baseOffset, int len, int rate, int ch, int enc, long[] decodeTel) throws InterruptedException {
        int srcFrameBytes = Math.max(1, Math.max(1, ch) * encodingToSampleBytes(enc));
        int alignedLen = (len / srcFrameBytes) * srcFrameBytes;
        int off = 0;
        while (off < alignedLen && !stopDecodeRequested && myGen == sessionGeneration) {
            if (pendingSeekUs >= 0) return true;
            if (sessionPaused) {
                waitWhilePaused(myGen);
                continue;
            }
            if (decodeHandle == 0L) return false;
            int consumed = FengUsbNative.nativeWritePcmDirect(decodeHandle, directBuf, baseOffset + off, alignedLen - off, rate, ch, enc);
            if (consumed > 0) {
                off += consumed;
            } else if (consumed == 0) {
                Thread.sleep(6L);
            } else {
                FengUsbNative.nativeGetTelemetry(decodeHandle, decodeTel);
                failOrFallback(myGen, "USB 等时传输写入异常 (code=" + consumed + ", errno=" + decodeTel[6] + ")");
                return false;
            }
        }
        return !stopDecodeRequested && myGen == sessionGeneration;
    }

    private boolean pushPcmBlocking(int myGen, long decodeHandle, byte[] data, int len, int rate, int ch, int enc, long[] decodeTel) throws InterruptedException {
        int srcFrameBytes = Math.max(1, Math.max(1, ch) * encodingToSampleBytes(enc));
        int alignedLen = (len / srcFrameBytes) * srcFrameBytes;
        int off = 0;
        while (off < alignedLen && !stopDecodeRequested && myGen == sessionGeneration) {
            if (pendingSeekUs >= 0) return true;
            if (sessionPaused) {
                waitWhilePaused(myGen);
                continue;
            }
            if (decodeHandle == 0L) return false;
            int consumed = FengUsbNative.nativeWritePcm(decodeHandle, data, off, alignedLen - off, rate, ch, enc);
            if (consumed > 0) {
                off += consumed;
            } else if (consumed == 0) {
                Thread.sleep(6L);
            } else {
                FengUsbNative.nativeGetTelemetry(decodeHandle, decodeTel);
                failOrFallback(myGen, "USB 等时传输写入异常 (code=" + consumed + ", errno=" + decodeTel[6] + ")");
                return false;
            }
        }
        return !stopDecodeRequested && myGen == sessionGeneration;
    }

    private void failOrFallback(int myGen, String reason) {
        logDiag("USB 独占回退: " + reason);
        mainHandler.post(() -> {
            if (myGen != sessionGeneration) return;
            double resumeSec = getPositionSec();
            closeDeviceConnection();
            fallbackReason = reason;
            currentActualOutput = "MediaPlayer";
            publishSnapshot(false);
            callbacks.onFallbackToSystem(reason, resumeSec);
        });
    }

    void pausePlayback() {
        if (!sessionActive) return;
        sessionPaused = true;
        sessionPlaying = false;
        mainHandler.removeCallbacks(telemetryTicker);
        long h = acquireNativeHandle(false);
        if (h != 0L) {
            try { FengUsbNative.nativeSetPaused(h, true); }
            finally { releaseNativeHandle(); }
        }
        publishSnapshot(false);
    }

    void resumePlayback() {
        if (!sessionActive) return;
        sessionPaused = false;
        sessionPlaying = true;
        wakeDecodeThread();
        long h = acquireNativeHandle(false);
        if (h != 0L) {
            try { FengUsbNative.nativeSetPaused(h, false); }
            finally { releaseNativeHandle(); }
        }
        mainHandler.removeCallbacks(telemetryTicker);
        mainHandler.postDelayed(telemetryTicker, 250L);
        publishSnapshot(false);
    }

    void seekPlayback(double seconds) {
        if (!sessionActive || !Double.isFinite(seconds)) return;
        double clamped = Math.max(0.0, seconds);
        if (sessionDurationSec > 0.0) clamped = Math.min(sessionDurationSec, clamped);
        pendingSeekTargetSec = clamped;
        pendingSeekUs = Math.round(clamped * 1_000_000.0);
        wakeDecodeThread();
    }

    void stopPlayback() {
        stopPlaybackInternal(false, false);
        publishSnapshot(false);
    }

    private void stopPlaybackInternal(boolean releaseAltIfDelayed) {
        stopPlaybackInternal(releaseAltIfDelayed, false);
    }

    private void stopPlaybackInternal(boolean releaseAltIfDelayed, boolean syncWait) {
        boolean ownedVolume = streamReady;
        final int stoppedGen;
        synchronized (this) {
            streamReady = false;
            sessionActive = false;
            stoppedGen = ++sessionGeneration;
            hwVolSeq.incrementAndGet();
            hardwareGainInUse = false;
        }
        if (ownedVolume) callbacks.onUsbVolumeControlChanged(false, volumeStep);
        stopDecodeRequested = true;
        pendingSeekUs = -1L;
        pendingSeekTargetSec = -1.0;
        sessionPlaying = false;
        sessionPaused = false;
        wakeDecodeThread();
        mainHandler.removeCallbacks(telemetryTicker);
        final Thread t = decodeThread;
        decodeThread = null;
        if (t != null && t != Thread.currentThread()) {
            t.interrupt();
        }
        telBufferMs = 0;
        telMinBufferMs = -1;
        final boolean shouldReleaseAlt = releaseAltIfDelayed || delayLinkSetup;
        Runnable teardown = () -> {
            if (sessionGeneration == stoppedGen) {
                long h = acquireNativeHandle(true);
                if (h != 0L) {
                    try { FengUsbNative.nativeStop(h); }
                    finally { releaseNativeHandle(); }
                }
            }
            if (t != null && t != Thread.currentThread()) {
                try { t.join(400L); } catch (InterruptedException ignored) {}
            }
            if (shouldReleaseAlt && sessionGeneration == stoppedGen) {
                synchronized (usbConnLock) { releaseStreamingInterface(); }
            }
        };
        if (syncWait || Looper.myLooper() != Looper.getMainLooper() || usbCtrlExecutor.isShutdown()) {
            teardown.run();
        } else {
            try { usbCtrlExecutor.execute(teardown); }
            catch (Throwable ignored) { teardown.run(); }
        }
    }

    private static int encodingToBits(int enc) {
        if (enc == AudioFormat.ENCODING_PCM_FLOAT) return 32;
        if (Build.VERSION.SDK_INT >= 31 && enc == AudioFormat.ENCODING_PCM_24BIT_PACKED) return 24;
        if (Build.VERSION.SDK_INT >= 31 && enc == AudioFormat.ENCODING_PCM_32BIT) return 32;
        return 16;
    }

    private void pollTelemetryLocked() {
        long h = acquireNativeHandle(false);
        if (h == 0L) return;
        try {
            synchronized (telemetryBuf) {
                FengUsbNative.nativeGetTelemetry(h, telemetryBuf);
                telBufferMs = telemetryBuf[0];
                telMinBufferMs = telemetryBuf[1];
                telIsoPackets = telemetryBuf[2];
                telXruns = telemetryBuf[3];
                telLastErrno = telemetryBuf[6];
                telFeedbackRate = telemetryBuf[7];
            }
        } finally {
            releaseNativeHandle();
        }
    }

    void publishSnapshot(boolean includeDiagnostics) {
        if (closed) return;
        if (sessionActive && nativeHandle != 0L) pollTelemetryLocked();
        try {
            JSONObject obj = buildStatusJson(includeDiagnostics);
            publishState.publish(obj);
        } catch (Throwable ignored) {}
    }

    JSONObject buildStatusJson(boolean includeDiagnostics) throws org.json.JSONException {
        boolean connected = usbDevice != null;
        boolean authorized = connected && usbManager != null && usbManager.hasPermission(usbDevice);
        boolean active = sessionActive;
        boolean playing = sessionActive && sessionPlaying && !sessionPaused;

        FengUsbDescriptorParser.VolumeSplit vSplit = FengUsbDescriptorParser.computeVolumeSplit(
            volumeStep, volumeMode, smoothVolumeHandover, hwVolSupported, hwVolMinDb, hwVolMaxDb, hwVolResDb);

        String badgeStatus;
        String linkState;
        if (!connected) {
            badgeStatus = "等待连接";
            linkState = "未接管";
        } else if (!authorized) {
            badgeStatus = "待授权";
            linkState = "等待系统 USB 授权";
        } else if (!enabled) {
            badgeStatus = "已关闭";
            linkState = "已就绪（未开启）";
        } else if (active && playing) {
            badgeStatus = "独占输出";
            linkState = (parsedDevice != null ? parsedDevice.uacLabel() : "USB Audio") + " 用户态等时链路";
        } else if (active && sessionPaused) {
            badgeStatus = "已暂停";
            linkState = "USB 链路保持中";
        } else if (!fallbackReason.isEmpty()) {
            badgeStatus = "已回退";
            linkState = "已回退普通输出";
        } else {
            badgeStatus = "已连接";
            linkState = delayLinkSetup ? "延迟建链（播放时接管）" : "DAC 已就绪";
        }

        String transferState = !active ? "待机" : (sessionPaused ? "已暂停" : (telBufferMs < 40 ? "缓冲中" : "传输中"));
        boolean showWarningBanner = !active && (systemPlaybackActive || !fallbackReason.isEmpty());
        String warningText = !fallbackReason.isEmpty()
            ? ("当前播放未使用 USB 独占模式，实际输出为 " + currentActualOutput + "（" + fallbackReason + "）")
            : ("当前播放未使用 USB 独占模式，实际输出为 " + currentActualOutput);

        JSONArray ratesArr = new JSONArray();
        if (parsedDevice != null) {
            if (parsedDevice != cachedRatesDevice || probedUac2Rates != cachedRatesProbed) {
                List<Integer> rates = parsedDevice.allSupportedRates(probedUac2Rates);
                cachedSupportedRates = rates != null ? rates : new ArrayList<>();
                cachedRatesDevice = parsedDevice;
                cachedRatesProbed = probedUac2Rates;
            }
            for (Integer r : cachedSupportedRates) {
                if (r != null) ratesArr.put(r.intValue());
            }
        } else {
            cachedRatesDevice = null;
            cachedRatesProbed = null;
            cachedSupportedRates = new ArrayList<>();
        }

        JSONObject obj = new JSONObject();
        obj.put("available", connected && FengUsbNative.isLoaded());
        obj.put("nativeLoaded", FengUsbNative.isLoaded());
        obj.put("connected", connected);
        obj.put("authorized", authorized);
        obj.put("enabled", enabled);
        obj.put("active", active);
        obj.put("playing", playing);
        obj.put("status", badgeStatus);
        obj.put("device", connected ? safeProductName(usbDevice) : "");
        obj.put("deviceSubtitle", connected
            ? ((parsedDevice != null ? parsedDevice.uacLabel() : "USB Audio") + (authorized ? " · 已授权" : " · 点击授权访问"))
            : "连接 DAC 后显示设备信息");
        obj.put("usbId", formatUsbId(usbDevice));
        obj.put("deviceId", connected ? usbDevice.getDeviceId() : -1);
        obj.put("linkState", linkState);
        obj.put("formatSummary", negotiatedFormatSummary);
        obj.put("depthSummary", negotiatedDepthSummary);
        obj.put("supportedRates", ratesArr);
        obj.put("sourceSummary", activeSourceSummary);
        obj.put("streamSummary", activeStreamSummary);
        obj.put("dacEndpointSummary", activeDacEndpointSummary);

        obj.put("transferState", transferState);
        obj.put("bufferMs", telBufferMs);
        obj.put("minBufferMs", telMinBufferMs);
        obj.put("targetBufferMs", activeTargetBufferMs());
        obj.put("isoPackets", telIsoPackets);
        obj.put("xruns", telXruns);
        obj.put("feedbackRateHz", telFeedbackRate);
        obj.put("lastErrno", telLastErrno);

        obj.put("showWarningBanner", showWarningBanner);
        obj.put("warningText", warningText);
        obj.put("actualOutput", active ? "USB 独占" : currentActualOutput);
        obj.put("fallbackReason", fallbackReason);

        obj.put("outputSampleRate", outputSampleRate);
        obj.put("volumeStep", vSplit.step);
        obj.put("volumePercent", vSplit.percent);
        obj.put("volumeDb", Math.round(vSplit.targetDb * 10.0) / 10.0);
        obj.put("volumeMode", volumeMode);
        obj.put("effectiveVolumeMode", vSplit.effectiveMode);
        obj.put("hwVolSupported", hwVolSupported);
        obj.put("hwVolState", hwVolState);
        obj.put("smoothVolumeHandover", smoothVolumeHandover);

        obj.put("fgBufferMs", fgBufferMs);
        obj.put("bgBufferMs", bgBufferMs);
        obj.put("bitDepthCompat", bitDepthCompat);
        obj.put("channelCompat", channelCompat);
        obj.put("tpdfDither", tpdfDither);
        obj.put("delayLinkSetup", delayLinkSetup);
        obj.put("usbAttachEntry", usbAttachEntry);
        obj.put("balanceDb", Math.round(balanceDb * 10.0) / 10.0);
        obj.put("safeVolGuard", safeVolGuard);
        obj.put("safeVolMaxStep", safeVolMaxStep);
        obj.put("safeVolTriggered", safeVolTriggered);
        obj.put("dacProfileMatched", dacProfileMatched);
        obj.put("dacProfileCount", countSavedDacProfiles());
        boolean isBitPerfect = streamReady && active && sessionSrcRate > 0 && sessionSrcRate == sessionOutRate
            && sessionSrcBits <= sessionOutBits && sessionSrcCh == sessionOutCh
            && Math.abs(balanceDb) < 0.05f && Math.abs(appliedDspGain - 1.0f) < 1e-4f;
        String bpReason;
        if (!active || !streamReady) {
            bpReason = "待机";
        } else if (isBitPerfect) {
            bpReason = "源码直通 · 零重采样零增益";
        } else if (sessionSrcRate != sessionOutRate) {
            bpReason = "已重采样至 " + FengUsbDescriptorParser.formatRateLabel(sessionOutRate);
        } else if (Math.abs(balanceDb) >= 0.05f) {
            bpReason = "声道平衡 DSP 介入";
        } else if (Math.abs(appliedDspGain - 1.0f) >= 1e-4f) {
            bpReason = "高精度数字音量介入";
        } else {
            bpReason = "位深/声道兼容转换";
        }
        obj.put("bitPerfect", isBitPerfect);
        obj.put("bitPerfectReason", bpReason);
        obj.put("uacLabel", parsedDevice != null ? parsedDevice.uacLabel() : "");
        obj.put("srcCodec", sessionSrcCodec);
        obj.put("endpointLabel", sessionEndpointLabel);
        obj.put("syncLabel", sessionSyncLabel);
        obj.put("detail", connected ? (safeProductName(usbDevice) + " · " + linkState) : "Android 6.0+ 用户态 USB 等时输出");

        if (includeDiagnostics) {
            obj.put("diagnostics", buildDiagnosticsJson());
        }
        return obj;
    }

    private JSONObject buildDiagnosticsJson() throws org.json.JSONException {
        JSONObject d = new JSONObject();
        boolean hasUsbHost = context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_USB_HOST);
        d.put("androidApi", Build.VERSION.SDK_INT);
        d.put("androidRelease", Build.VERSION.RELEASE);
        d.put("deviceModel", Build.MANUFACTURER + " " + Build.MODEL);
        d.put("usbHostSupported", hasUsbHost);
        d.put("jniLoaded", FengUsbNative.isLoaded());
        d.put("jniError", FengUsbNative.getLoadError());
        d.put("uacVersion", parsedDevice != null ? parsedDevice.uacLabel() : "未解析");
        d.put("acInterface", parsedDevice != null ? parsedDevice.acInterfaceNumber : -1);
        d.put("featureUnitId", (parsedDevice != null && parsedDevice.playbackFeatureUnit != null) ? parsedDevice.playbackFeatureUnit.unitId : -1);

        JSONArray altsArr = new JSONArray();
        if (parsedDevice != null) {
            for (FengUsbDescriptorParser.AltSetting alt : parsedDevice.playbackAlts) {
                JSONObject a = new JSONObject();
                a.put("ifNum", alt.interfaceNumber);
                a.put("alt", alt.altSetting);
                a.put("ep", String.format(Locale.US, "0x%02X", alt.outEpAddr));
                a.put("mps", alt.outMaxPacketSize);
                a.put("ch", alt.channels);
                a.put("bits", alt.bitDepth);
                a.put("subslot", alt.subslotBytes);
                a.put("sync", alt.syncLabel());
                a.put("fbEp", alt.feedbackEpAddr > 0 ? String.format(Locale.US, "0x%02X", alt.feedbackEpAddr) : "-");
                a.put("rates", alt.collectRates(probedUac2Rates).toString());
                altsArr.put(a);
            }
        }
        d.put("altSettings", altsArr);

        JSONArray logsArr = new JSONArray();
        synchronized (this) {
            for (String line : diagLogs) logsArr.put(line);
        }
        d.put("logs", logsArr);
        return d;
    }

    void close() {
        closed = true;
        closeDeviceConnection(true);
        usbCtrlExecutor.shutdownNow();
        long toDestroy;
        synchronized (nativeLifecycleLock) {
            destroyDeferred = true;
            toDestroy = takeNativeHandleForDestroyLocked();
        }
        if (toDestroy != 0L) {
            try { FengUsbNative.nativeDestroy(toDestroy); } catch (Throwable ignored) {}
        }
        if (receiverRegistered) {
            try { context.unregisterReceiver(usbReceiver); } catch (Throwable ignored) {}
            receiverRegistered = false;
        }
        callbacks.onUsbVolumeControlChanged(false, volumeStep);
    }
}
