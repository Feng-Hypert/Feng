
import android.Manifest;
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
import android.media.MediaMetadataRetriever;
import android.view.View;
import android.view.WindowManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Process;
import android.os.SystemClock;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.security.KeyStore;
import java.security.MessageDigest;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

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
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.atomic.AtomicInteger;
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
    volatile boolean destroyedFlag = false;

    private ActivityResultLauncher<String> backupLauncher;
    private String pendingBackup;
    private ActivityResultLauncher<Uri> folderPickerLauncher;
    private ActivityResultLauncher<String[]> audioFilesLauncher;
    private ActivityResultLauncher<String> mediaPermissionLauncher;
    private ActivityResultLauncher<String> notifPermissionLauncher;
    private volatile boolean notifPermissionRequested = false;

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
    public static final String EXTRA_WIDGET_CMD = "widget_cmd";
    private volatile boolean pendingOpenNowPlaying = false;
    private volatile String pendingWidgetCmd = null;

    private volatile FengPlaybackEngine playback;
    private boolean playbackBound;
    private volatile android.hardware.usb.UsbDevice pendingUsbAttachedDevice = null;
    private final List<JSONObject> pendingAudio = new ArrayList<>();
    private final android.content.ServiceConnection playbackConnection = new android.content.ServiceConnection() {
        @Override public void onServiceConnected(android.content.ComponentName name, android.os.IBinder binder) {
            if (destroyedFlag) return;
            playback = ((FengMediaKeepAliveService.LocalBinder) binder).engine();
            playback.attach(MainActivity.this);
            playback.setAppForeground(true);
            android.hardware.usb.UsbDevice attached = pendingUsbAttachedDevice;
            pendingUsbAttachedDevice = null;
            if (attached != null) playback.onUsbDeviceAttached(attached);
            for (JSONObject msg : pendingAudio) playback.receive(MainActivity.this, msg);
            pendingAudio.clear();
        }
        @Override public void onServiceDisconnected(android.content.ComponentName name) {
            playback = null;
        }
    };

    private void sendToPlayback(JSONObject msg) {
        if (destroyedFlag) return;
        if (playback != null) playback.receive(this, msg);
        else if (playbackBound) pendingAudio.add(msg);
    }

    void evaluatePlaybackScript(String script) {
        if (destroyedFlag || getBridge() == null) return;
        WebView view = getBridge().getWebView();
        if (view != null) view.evaluateJavascript(script, null);
    }

    void requestNotifPermissionIfNeeded() {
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

    private void handleWidgetIntent(Intent intent) {
        if (intent == null) return;
        if ("nowplaying".equals(intent.getStringExtra(EXTRA_WIDGET_OPEN))) {
            pendingOpenNowPlaying = true;
            intent.removeExtra(EXTRA_WIDGET_OPEN);
            flushPendingOpenNowPlaying();
        }
        String widgetCmd = intent.getStringExtra(EXTRA_WIDGET_CMD);
        if (widgetCmd != null && !widgetCmd.isEmpty()) {
            pendingWidgetCmd = widgetCmd;
            intent.removeExtra(EXTRA_WIDGET_CMD);
            if (playback != null && playback.isWebReady()) {
                flushPendingWidgetCmd();
            }
        }
        Uri data = intent.getData();
        if (data != null && getString(R.string.feng_url_scheme).equalsIgnoreCase(data.getScheme())) {
            String host = data.getHost() != null ? data.getHost().toLowerCase(Locale.ROOT) : "";
            if (host.isEmpty() || "nowplaying".equals(host)) {
                pendingOpenNowPlaying = true;
                flushPendingOpenNowPlaying();
            }
        }
    }

    void onPlaybackWebReady() {
        if (pendingOpenNowPlaying) flushPendingOpenNowPlaying();
        if (pendingWidgetCmd != null) flushPendingWidgetCmd();
    }

    private void flushPendingWidgetCmd() {
        final String cmd = pendingWidgetCmd;
        if (cmd == null || cmd.isEmpty() || destroyedFlag || getBridge() == null) return;
        WebView wv = getBridge().getWebView();
        if (wv == null) return;
        pendingWidgetCmd = null;
        wv.post(() -> {
            if (destroyedFlag) return;
            wv.evaluateJavascript(
                "window.__fengWidgetCommand && window.__fengWidgetCommand(" + JSONObject.quote(cmd) + ");",
                null
            );
        });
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
        playbackBound = bindService(new Intent(this, FengMediaKeepAliveService.class),
            playbackConnection, Context.BIND_AUTO_CREATE);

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

        backupLauncher = registerForActivityResult(
            new ActivityResultContracts.CreateDocument("application/json"),
            uri -> {
                final String content = pendingBackup;
                pendingBackup = null;
                if (uri == null || content == null) {
                    dispatchStringToWeb("__fengExportResult", uri == null ? "cancelled" : "error");
                    return;
                }
                scanExecutor.execute(() -> {
                    try (java.io.OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                        if (out == null) throw new java.io.IOException("Document unavailable");
                        out.write(content.getBytes(StandardCharsets.UTF_8));
                    } catch (Exception error) {
                        dispatchStringToWeb("__fengExportResult", "error");
                        return;
                    }
                    dispatchStringToWeb("__fengExportResult", "saved");
                });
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
                            if (destroyedFlag || isFinishing() || isDestroyed()) {
                                return;
                            }
                            if ("true".equals(value)) {
                                return;
                            }
                            if (FengMediaKeepAliveService.isPlaybackRunning()) {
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
                if (FengMediaKeepAliveService.isPlaybackRunning()) {
                    moveTaskToBack(true);
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView wv = getBridge().getWebView();
            wv.setBackgroundColor(Color.parseColor("#090b10"));
            wv.addJavascriptInterface(new FengFolderJsBridge(), "FengAndroidBridge");
            wv.setVerticalScrollBarEnabled(false);
            android.webkit.WebSettings ws = wv.getSettings();
            if (ws != null) {
                ws.setSupportZoom(false);
                ws.setBuiltInZoomControls(false);
                ws.setDisplayZoomControls(false);
            }
        }
        handleWidgetIntent(getIntent());
        handleUsbAttachIntent(getIntent());
        invokeOptionalAuthReturnIntent(getIntent());
    }

    private void handleUsbAttachIntent(Intent intent) {
        if (intent == null) return;
        if (!android.hardware.usb.UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(intent.getAction())) return;
        android.hardware.usb.UsbDevice dev = Build.VERSION.SDK_INT >= 33
            ? intent.getParcelableExtra(android.hardware.usb.UsbManager.EXTRA_DEVICE, android.hardware.usb.UsbDevice.class)
            : intent.getParcelableExtra(android.hardware.usb.UsbManager.EXTRA_DEVICE);
        if (dev == null) return;
        if (playback != null) playback.onUsbDeviceAttached(dev);
        else pendingUsbAttachedDevice = dev;
    }

    @Override
    public boolean dispatchKeyEvent(android.view.KeyEvent event) {
        if (event != null) {
            int code = event.getKeyCode();
            if (code == android.view.KeyEvent.KEYCODE_VOLUME_UP || code == android.view.KeyEvent.KEYCODE_VOLUME_DOWN) {
                FengPlaybackEngine eng = playback;
                if (eng != null && eng.shouldInterceptUsbVolumeKey()) {
                    if (event.getAction() == android.view.KeyEvent.ACTION_DOWN) {
                        eng.adjustUsbVolumeStep(code == android.view.KeyEvent.KEYCODE_VOLUME_UP ? 5 : -5);
                    }
                    return true;
                }
            }
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (invokeOptionalAuthReturnIntent(intent)) return;
        handleUsbAttachIntent(intent);
        handleWidgetIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        if (playback != null) {
            playback.setAppForeground(true);
            playback.checkOverlayPermission();
        }
        pushSystemInsetsToWeb();
        getWindow().getDecorView().postDelayed(this::pushSystemInsetsToWeb, 500);
        getWindow().getDecorView().postDelayed(this::pushSystemInsetsToWeb, 1200);
        if (getBridge() != null && getBridge().getWebView() != null && !destroyedFlag) {
            final WebView wv = getBridge().getWebView();
            wv.post(() -> {
                if (!destroyedFlag && wv.isAttachedToWindow()) {
                    isTrustedWebViewOriginOnUiThread();
                    wv.evaluateJavascript("window.__fengAppForegroundResume && window.__fengAppForegroundResume()", null);
                }
            });
        }
    }

    @Override
    public void onPause() {
        super.onPause();
        if (playback != null) playback.setAppForeground(false);
        if (playback != null && playback.webOnlyPlaying() && getBridge() != null && getBridge().getWebView() != null) {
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
        destroyedFlag = true;
        invokeOptionalAuthDestroy();
        if (playback != null) playback.detach(this);
        if (playbackBound) unbindService(playbackConnection);
        playback = null;
        pendingAudio.clear();
        scanExecutor.shutdownNow();
        coverExecutor.shutdownNow();
        super.onDestroy();
    }

    static boolean isTrustedOriginUrl(String urlStr, String expectedLocalUrl) {
        if (urlStr == null || urlStr.isEmpty()) return false;
        Uri u;
        try {
            u = Uri.parse(urlStr);
        } catch (Throwable ignored) {
            return false;
        }
        String scheme = u.getScheme() != null ? u.getScheme().toLowerCase(Locale.ROOT) : "";
        String host = u.getHost() != null ? u.getHost().toLowerCase(Locale.ROOT) : "";
        if (scheme.isEmpty() || host.isEmpty()) return false;
        int port = u.getPort();
        if (port < 0) {
            if ("https".equals(scheme)) port = 443;
            else if ("http".equals(scheme)) port = 80;
        }
        if (expectedLocalUrl != null && !expectedLocalUrl.isEmpty()) {
            try {
                Uri expected = Uri.parse(expectedLocalUrl);
                String eScheme = expected.getScheme() != null ? expected.getScheme().toLowerCase(Locale.ROOT) : "";
                String eHost = expected.getHost() != null ? expected.getHost().toLowerCase(Locale.ROOT) : "";
                int ePort = expected.getPort();
                if (ePort < 0) {
                    if ("https".equals(eScheme)) ePort = 443;
                    else if ("http".equals(eScheme)) ePort = 80;
                }
                if (!eScheme.isEmpty() && !eHost.isEmpty()) {
                    return scheme.equals(eScheme) && host.equals(eHost) && port == ePort;
                }
            } catch (Throwable ignored) {}
        }
        boolean allowedScheme = "https".equals(scheme) || "http".equals(scheme)
            || "capacitor".equals(scheme) || "ionic".equals(scheme) || "app".equals(scheme);
        return allowedScheme && "localhost".equals(host) && (port == 443 || port == 80 || port < 0);
    }

    private static final long TRUSTED_ORIGIN_CACHE_TTL_MS = 3000L;
    private volatile Boolean cachedTrustedOrigin = null;
    private volatile long cachedTrustedOriginAtMs = 0L;

    private boolean isTrustedWebViewOriginOnUiThread() {
        if (destroyedFlag || isDestroyed() || getBridge() == null) {
            cachedTrustedOrigin = Boolean.FALSE;
            cachedTrustedOriginAtMs = SystemClock.uptimeMillis();
            return false;
        }
        WebView wv = getBridge().getWebView();
        if (wv == null) {
            cachedTrustedOrigin = Boolean.FALSE;
            cachedTrustedOriginAtMs = SystemClock.uptimeMillis();
            return false;
        }
        boolean ok = isTrustedOriginUrl(wv.getUrl(), getBridge().getLocalUrl());
        cachedTrustedOrigin = ok ? Boolean.TRUE : Boolean.FALSE;
        cachedTrustedOriginAtMs = SystemClock.uptimeMillis();
        return ok;
    }

    private boolean isTrustedBridgeCaller() {
        if (destroyedFlag || isDestroyed()) return false;
        if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) {
            return isTrustedWebViewOriginOnUiThread();
        }
        // Fast non-blocking cached origin check avoids 1.5s UI-thread CountDownLatch stall on every bridge call (A-2.25/A-2.27)
        Boolean cached = cachedTrustedOrigin;
        long ageMs = SystemClock.uptimeMillis() - cachedTrustedOriginAtMs;
        if (cached != null && ageMs >= 0L && ageMs < TRUSTED_ORIGIN_CACHE_TTL_MS) {
            return cached.booleanValue();
        }
        if (cached != null && cached.booleanValue() && ageMs >= TRUSTED_ORIGIN_CACHE_TTL_MS) {
            // Re-verify synchronously if stale so navigated-away untrusted origins are always rejected
        }
        final java.util.concurrent.atomic.AtomicBoolean trusted = new java.util.concurrent.atomic.AtomicBoolean(false);
        final java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(1);
        runOnUiThread(() -> {
            try {
                trusted.set(isTrustedWebViewOriginOnUiThread());
            } catch (Throwable ignored) {
                trusted.set(false);
            } finally {
                latch.countDown();
            }
        });
        try {
            return latch.await(1500L, java.util.concurrent.TimeUnit.MILLISECONDS) && trusted.get();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private class FengFolderJsBridge {
        @JavascriptInterface
        public void exportBackup(String name, String content) {
            runOnUiThread(() -> {
                if (!isTrustedWebViewOriginOnUiThread()) return;
                if (pendingBackup != null || destroyedFlag) return;
                pendingBackup = content;
                try {
                    backupLauncher.launch(new java.io.File(name).getName());
                } catch (Exception error) {
                    pendingBackup = null;
                    dispatchStringToWeb("__fengExportResult", "error");
                }
            });
        }

        @JavascriptInterface
        public void performHaptic(String kind) {
            runOnUiThread(() -> {
                if (!isTrustedWebViewOriginOnUiThread()) return;
                if (isFinishing() || isDestroyed() || getBridge() == null) return;
                WebView view = getBridge().getWebView();
                if (view == null || !view.isShown() || !view.hasWindowFocus()) return;
                int effect;
                if ("selection".equals(kind)) {
                    effect = android.view.HapticFeedbackConstants.CLOCK_TICK;
                } else if ("heavy".equals(kind)) {
                    effect = android.view.HapticFeedbackConstants.LONG_PRESS;
                } else if ("impact".equals(kind) || "medium".equals(kind)) {
                    effect = android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M
                            ? android.view.HapticFeedbackConstants.CONTEXT_CLICK
                            : android.view.HapticFeedbackConstants.LONG_PRESS;
                } else if ("success".equals(kind) && android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                    effect = android.view.HapticFeedbackConstants.CONFIRM;
                } else if ("warning".equals(kind) && android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                    effect = android.view.HapticFeedbackConstants.REJECT;
                } else {
                    effect = android.view.HapticFeedbackConstants.KEYBOARD_TAP;
                }
                view.performHapticFeedback(effect);
            });
        }

        @JavascriptInterface
        public void setOrientationMode(String mode) {
            runOnUiThread(() -> {
                if (!isTrustedWebViewOriginOnUiThread()) return;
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
                if (!isTrustedWebViewOriginOnUiThread()) return;
                if (isFinishing() || isDestroyed() || getBridge() == null) return;
                WebView view = getBridge().getWebView();
                if (view == null || !view.isAttachedToWindow()) return;
                view.postVisualStateCallback(sequence, new WebView.VisualStateCallback() {
                    @Override
                    public void onComplete(long requestId) {
                        view.postOnAnimation(() -> {
                            if (!isDestroyed() && view.isAttachedToWindow() && isTrustedWebViewOriginOnUiThread()) {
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
                if (!isTrustedWebViewOriginOnUiThread()) return;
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
        public void setAppearanceTheme(String theme) {
            runOnUiThread(() -> {
                if (!isTrustedWebViewOriginOnUiThread()) return;
                try {
                    boolean isLight = "light".equals(theme);
                    WindowInsetsControllerCompat ic =
                        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
                    if (ic != null) {
                        ic.setAppearanceLightStatusBars(isLight);
                        ic.setAppearanceLightNavigationBars(isLight);
                    }
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public String getPlaybackSnapshot() {
            if (!isTrustedBridgeCaller()) return "{}";
            return FengMediaKeepAliveService.snapshot(getApplicationContext());
        }

        @JavascriptInterface
        public boolean keepPlayingAfterSwipe() {
            if (!isTrustedBridgeCaller()) return false;
            return FengMediaKeepAliveService.keepPlayingAfterSwipe(getApplicationContext());
        }

        @JavascriptInterface
        public void setKeepPlayingAfterSwipe(boolean enabled) {
            if (!isTrustedBridgeCaller()) return;
            FengMediaKeepAliveService.setKeepPlayingAfterSwipe(getApplicationContext(), enabled);
        }

        @JavascriptInterface
        public void postAudioMessage(String jsonStr) {
            if (jsonStr == null || jsonStr.isEmpty() || destroyedFlag) return;
            // Parse queue payloads on the JS bridge thread, not the Android main looper.
            final JSONObject msg;
            try { msg = new JSONObject(jsonStr); } catch (Exception ignored) { return; }
            runOnUiThread(() -> {
                if (!isTrustedWebViewOriginOnUiThread()) return;
                if (destroyedFlag) return;
                if ("openAudioRoutePicker".equals(msg.optString("action"))) {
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
                } else {
                    sendToPlayback(msg);
                }
            });
        }

        @JavascriptInterface
        public void postFolderMessage(String jsonStr) {
            if (jsonStr == null || jsonStr.isEmpty()) return;
            runOnUiThread(() -> {
                if (!isTrustedWebViewOriginOnUiThread()) return;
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
                        sendToPlayback(msg);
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
            if (!isTrustedBridgeCaller()) return false;
            return saveEncryptedSecret(key, value);
        }

        @JavascriptInterface
        public String getSecret(String key) {
            if (!isTrustedBridgeCaller()) return "";
            return readEncryptedSecret(key);
        }

        @JavascriptInterface
        public boolean deleteSecret(String key) {
            if (!isTrustedBridgeCaller()) return false;
            return removeEncryptedSecret(key);
        }
    }

    private static final String SECRET_KEY_ALIAS = "feng_music_secret_aes_v1";
    private static final String SECRET_PREFS_NAME = "feng_secure_secrets_v1";
    private final Object secretKeyLock = new Object();
    private volatile SecretKey cachedSecretKey = null;

    private SecretKey getOrCreateSecretKeyLocked(boolean forceRegenerate) throws Exception {
        if (!forceRegenerate && cachedSecretKey != null) {
            return cachedSecretKey;
        }
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (forceRegenerate) {
            cachedSecretKey = null;
            if (ks.containsAlias(SECRET_KEY_ALIAS)) {
                ks.deleteEntry(SECRET_KEY_ALIAS);
            }
        }
        if (!forceRegenerate && ks.containsAlias(SECRET_KEY_ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(SECRET_KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                SecretKey existing = ((KeyStore.SecretKeyEntry) entry).getSecretKey();
                if (existing != null) {
                    cachedSecretKey = existing;
                    return existing;
                }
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
        SecretKey created = kg.generateKey();
        cachedSecretKey = created;
        return created;
    }

    private byte[] encryptSecretWithKeyLocked(String key, String value, SecretKey secretKey) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, secretKey);
        cipher.updateAAD(key.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        if (iv == null || iv.length != 12) {
            throw new IllegalStateException("Unexpected GCM IV length");
        }
        byte[] ct = cipher.doFinal((value != null ? value : "").getBytes(StandardCharsets.UTF_8));
        byte[] combined = new byte[1 + iv.length + ct.length];
        combined[0] = (byte) iv.length;
        System.arraycopy(iv, 0, combined, 1, iv.length);
        System.arraycopy(ct, 0, combined, 1 + iv.length, ct.length);
        return combined;
    }

    private boolean saveEncryptedSecret(String key, String value) {
        if (key == null || key.isEmpty()) return false;
        synchronized (secretKeyLock) {
            try {
                byte[] combined;
                try {
                    combined = encryptSecretWithKeyLocked(key, value, getOrCreateSecretKeyLocked(false));
                } catch (Exception firstErr) {
                    // Auto-recover if the AndroidKeyStore alias was invalidated/corrupted
                    combined = encryptSecretWithKeyLocked(key, value, getOrCreateSecretKeyLocked(true));
                }
                String encoded = Base64.encodeToString(combined, Base64.NO_WRAP);
                getSharedPreferences(SECRET_PREFS_NAME, MODE_PRIVATE).edit().putString(key, encoded).apply();
                return true;
            } catch (Throwable ignored) {
                return false;
            }
        }
    }

    private String readEncryptedSecret(String key) {
        if (key == null || key.isEmpty()) return "";
        synchronized (secretKeyLock) {
            try {
                String encoded = getSharedPreferences(SECRET_PREFS_NAME, MODE_PRIVATE).getString(key, null);
                if (encoded == null || encoded.isEmpty()) return "";
                byte[] combined = Base64.decode(encoded, Base64.NO_WRAP);
                if (combined == null || combined.length < 29) return "";
                int ivLen = combined[0] & 0xFF;
                if (ivLen != 12 || combined.length < 1 + ivLen + 16) return "";
                byte[] iv = new byte[ivLen];
                byte[] ct = new byte[combined.length - 1 - ivLen];
                System.arraycopy(combined, 1, iv, 0, ivLen);
                System.arraycopy(combined, 1 + ivLen, ct, 0, ct.length);
                SecretKey secretKey = getOrCreateSecretKeyLocked(false);
                try {
                    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                    cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(128, iv));
                    cipher.updateAAD(key.getBytes(StandardCharsets.UTF_8));
                    return new String(cipher.doFinal(ct), StandardCharsets.UTF_8);
                } catch (javax.crypto.AEADBadTagException legacyCheck) {
                    // Backward-compatible read & transparent upgrade for pre-AAD secrets
                    Cipher legacyCipher = Cipher.getInstance("AES/GCM/NoPadding");
                    legacyCipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(128, iv));
                    String plain = new String(legacyCipher.doFinal(ct), StandardCharsets.UTF_8);
                    try {
                        byte[] upgraded = encryptSecretWithKeyLocked(key, plain, secretKey);
                        getSharedPreferences(SECRET_PREFS_NAME, MODE_PRIVATE)
                            .edit()
                            .putString(key, Base64.encodeToString(upgraded, Base64.NO_WRAP))
                            .apply();
                    } catch (Throwable ignored) {}
                    return plain;
                }
            } catch (Throwable ignored) {
                return "";
            }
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

    private static final int SCAN_DISPATCH_BATCH_SIZE = 200;
    private final AtomicInteger folderScanGeneration = new AtomicInteger(0);
    private final ConcurrentHashMap<String, String> scannedFileSignatureCache = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, String> coverHashCache = new ConcurrentHashMap<>();

    private void dispatchScannedTargetsBatched(List<AudioTarget> targets, String folderName, boolean silent, int scanGen) {
        int total = targets.size();
        if (total == 0) {
            try {
                JSONObject payload = new JSONObject();
                payload.put("cancelled", false);
                payload.put("silent", silent);
                payload.put("folderName", folderName);
                payload.put("error", "");
                payload.put("files", new JSONArray());
                dispatchJsonToWeb("__fengPickedFolderFiles", payload);
            } catch (Exception ignored) {
            }
            return;
        }
        for (int start = 0; start < total; start += SCAN_DISPATCH_BATCH_SIZE) {
            if (destroyedFlag || scanGen != folderScanGeneration.get()) return;
            int end = Math.min(total, start + SCAN_DISPATCH_BATCH_SIZE);
            JSONArray filesArr = new JSONArray();
            for (int i = start; i < end; i++) {
                AudioTarget t = targets.get(i);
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
                payload.put("silent", silent || start > 0);
                payload.put("folderName", folderName);
                payload.put("error", "");
                payload.put("files", filesArr);
                dispatchJsonToWeb("__fengPickedFolderFiles", payload);
            } catch (Exception ignored) {
            }
        }
    }

    private void enumerateSafTree(Uri treeUri, String folderName, boolean silent) {
        final int myScanGen = folderScanGeneration.incrementAndGet();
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
        List<AudioTarget> changedTargets = new ArrayList<>();
        Map<String, String> globalLrcMap = new HashMap<>();
        boolean walkedFast = false;
        try {
            String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
            if (rootDocId != null && !rootDocId.isEmpty()) {
                walkedFast = walkDocumentTreeFast(treeUri, rootDocId, folderName, "", 0, myScanGen, targets, changedTargets, globalLrcMap);
            }
        } catch (Throwable ignored) {
            walkedFast = false;
        }
        if (!walkedFast) {
            targets.clear();
            changedTargets.clear();
            walkDocumentDir(rootDoc, folderName, "", 0, targets, globalLrcMap);
            changedTargets.addAll(targets);
        }
        if (destroyedFlag || myScanGen != folderScanGeneration.get()) return;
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

        dispatchScannedTargetsBatched(targets, folderName, silent, myScanGen);

        List<AudioTarget> toPatch = changedTargets.isEmpty() ? targets : changedTargets;
        if (!toPatch.isEmpty() && myScanGen == folderScanGeneration.get()) {
            final List<AudioTarget> patchList = new ArrayList<>(toPatch);
            coverExecutor.execute(() -> patchMetadataAndCovers(patchList, myScanGen));
        }
    }

    // Single-IPC-per-directory DocumentsContract query (replaces N+1 DocumentFile Binder roundtrips; A-2.26)
    private boolean walkDocumentTreeFast(
        Uri treeUri,
        String parentDocId,
        String folderName,
        String relPrefix,
        int depth,
        int scanGen,
        List<AudioTarget> out,
        List<AudioTarget> changedOut,
        Map<String, String> globalLrcMap
    ) {
        if (destroyedFlag || depth > MAX_DEPTH || scanGen != folderScanGeneration.get()) return true;
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        String[] projection = new String[]{
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED
        };
        Map<String, String> lrcMap = new HashMap<>();
        List<String[]> audioEntries = new ArrayList<>(); // [docId, name, sig]
        List<String[]> subDirEntries = new ArrayList<>(); // [docId, name]

        try (Cursor c = getContentResolver().query(childrenUri, projection, null, null, null)) {
            if (c == null) return false;
            while (c.moveToNext()) {
                if (destroyedFlag || scanGen != folderScanGeneration.get()) return true;
                String docId = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                long size = c.isNull(3) ? -1L : c.getLong(3);
                long mtime = c.isNull(4) ? -1L : c.getLong(4);
                if (docId == null || name == null || name.isEmpty() || name.startsWith(".")) continue;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    subDirEntries.add(new String[]{docId, name});
                } else {
                    String ext = getFileExt(name);
                    if ("lrc".equals(ext)) {
                        String base = stripExt(name).trim().toLowerCase(Locale.ROOT);
                        Uri lrcUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                        String lrcText = readSmallTextUri(lrcUri, MAX_LRC_BYTES);
                        if (!lrcText.isEmpty()) {
                            lrcMap.put(base, lrcText);
                            if (!globalLrcMap.containsKey(base)) globalLrcMap.put(base, lrcText);
                        }
                    } else if (AUDIO_EXTS.contains(ext)) {
                        audioEntries.add(new String[]{docId, name, size + ":" + mtime});
                    }
                }
            }
        } catch (Throwable t) {
            return false;
        }

        for (String[] entry : audioEntries) {
            String docId = entry[0];
            String name = entry[1];
            String sig = entry[2];
            Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
            String base = stripExt(name).trim().toLowerCase(Locale.ROOT);
            String relPath = relPrefix.isEmpty() ? name : (relPrefix + "/" + name);
            String relKey = folderName + "/" + relPath;
            String lrc = lrcMap.containsKey(base) ? lrcMap.get(base) : "";
            AudioTarget target = new AudioTarget(docUri, relKey, name, lrc, "", "", "", "");
            out.add(target);
            String prevSig = scannedFileSignatureCache.put(target.uriStr, sig);
            if (prevSig == null || !prevSig.equals(sig)) {
                changedOut.add(target);
            }
        }

        for (String[] sub : subDirEntries) {
            String nextPrefix = relPrefix.isEmpty() ? sub[1] : (relPrefix + "/" + sub[1]);
            walkDocumentTreeFast(treeUri, sub[0], folderName, nextPrefix, depth + 1, scanGen, out, changedOut, globalLrcMap);
        }
        return true;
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

    // MARK: - Async Metadata & Cover Patching (batches <= 6, background priority, generation-cancellable & cover-hash deduped)
    private void patchMetadataAndCovers(List<AudioTarget> targets) {
        patchMetadataAndCovers(targets, folderScanGeneration.get());
    }

    private void patchMetadataAndCovers(List<AudioTarget> targets, int scanGen) {
        try { Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND); } catch (Throwable ignored) {}
        JSONArray batch = new JSONArray();
        for (AudioTarget t : targets) {
            if (destroyedFlag || scanGen != folderScanGeneration.get()) return;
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
                    String picKey = computeCoverHashKey(pic);
                    String cachedCover = picKey != null ? coverHashCache.get(picKey) : null;
                    if (cachedCover != null) {
                        coverDataUrl = cachedCover;
                    } else {
                        coverDataUrl = encodeResizedCover(pic);
                        if (picKey != null && !coverDataUrl.isEmpty()) {
                            if (coverHashCache.size() > 160) coverHashCache.clear();
                            coverHashCache.put(picKey, coverDataUrl);
                        }
                    }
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
        if (batch.length() > 0 && !destroyedFlag && scanGen == folderScanGeneration.get()) {
            flushCoverBatch(batch);
        }
    }

    private static String computeCoverHashKey(byte[] bytes) {
        if (bytes == null || bytes.length == 0) return null;
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            md.update(bytes, 0, Math.min(bytes.length, 65536));
            byte[] dig = md.digest();
            return bytes.length + ":" + Base64.encodeToString(dig, Base64.NO_WRAP);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private String extractEmbeddedLyrics(Uri uri) {
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            if (in == null) return "";
            byte[] head = new byte[16];
            int headRead = readStreamExact(in, head, 0, head.length);
            if (headRead < 12) return "";

            // 1. ID3v2 ("ID3"): read exact 10 + synchsafe tagSize (capped at 2 MB) instead of fixed 2 MB
            if (head[0] == 0x49 && head[1] == 0x44 && head[2] == 0x33) {
                int major = head[3] & 0xFF;
                if (major < 2 || major > 4) return "";
                int tagSize = ((head[6] & 0x7F) << 21) | ((head[7] & 0x7F) << 14) | ((head[8] & 0x7F) << 7) | (head[9] & 0x7F);
                if (tagSize <= 0) return "";
                int want = Math.min(2 * 1024 * 1024, Math.max(headRead, 10 + tagSize));
                byte[] bytes = readRemainderWithPrefix(in, head, headRead, want);
                return parseId3v2Lyrics(bytes);
            }

            // 2. FLAC ("fLaC"): stream metadata blocks and skip huge PICTURE blocks without buffering them
            if (head[0] == 0x66 && head[1] == 0x4C && head[2] == 0x61 && head[3] == 0x43) {
                return streamFlacLyrics(in, head, headRead);
            }

            // 3. MP4/M4A ("....ftyp"): read bounded head window up to 2 MB
            if (head[4] == 0x66 && head[5] == 0x74 && head[6] == 0x79 && head[7] == 0x70) {
                byte[] bytes = readRemainderWithPrefix(in, head, headRead, 2 * 1024 * 1024);
                return parseMp4Lyrics(bytes, 0, bytes.length, 0);
            }

            // 4. Other containers (WAV/OGG/OPUS/etc.): avoid unnecessary 2 MB disk I/O
            return "";
        } catch (Exception | StackOverflowError ignored) {
            return "";
        }
    }

    private static int readStreamExact(InputStream in, byte[] dst, int off, int len) throws Exception {
        int total = 0;
        while (total < len) {
            int n = in.read(dst, off + total, len - total);
            if (n <= 0) break;
            total += n;
        }
        return total;
    }

    private static boolean skipStreamExact(InputStream in, long len) throws Exception {
        long remaining = len;
        byte[] discard = null;
        while (remaining > 0) {
            long skipped = in.skip(remaining);
            if (skipped > 0) {
                remaining -= skipped;
                continue;
            }
            if (discard == null) discard = new byte[8192];
            int n = in.read(discard, 0, (int) Math.min(discard.length, remaining));
            if (n <= 0) return false;
            remaining -= n;
        }
        return true;
    }

    private static byte[] readRemainderWithPrefix(InputStream in, byte[] prefix, int prefixLen, int maxBytes) throws Exception {
        int cap = Math.max(prefixLen, maxBytes);
        ByteArrayOutputStream baos = new ByteArrayOutputStream(Math.min(cap, 65536));
        baos.write(prefix, 0, prefixLen);
        int total = prefixLen;
        byte[] buf = new byte[16384];
        int n;
        while (total < cap && (n = in.read(buf, 0, Math.min(buf.length, cap - total))) > 0) {
            baos.write(buf, 0, n);
            total += n;
        }
        return baos.toByteArray();
    }

    private static String streamFlacLyrics(InputStream in, byte[] head, int headRead) throws Exception {
        java.io.SequenceInputStream seq = new java.io.SequenceInputStream(
            new java.io.ByteArrayInputStream(head, 4, headRead - 4),
            in
        );
        byte[] bh = new byte[4];
        long totalSkipped = 0;
        String best = "";
        for (int blk = 0; blk < 64; blk++) {
            if (readStreamExact(seq, bh, 0, 4) < 4) break;
            int hdr = bh[0] & 0xFF;
            boolean isLast = (hdr & 0x80) != 0;
            int type = hdr & 0x7F;
            int len = ((bh[1] & 0xFF) << 16) | ((bh[2] & 0xFF) << 8) | (bh[3] & 0xFF);
            if (type == 4 && len >= 8 && len <= 1024 * 1024) {
                byte[] synthetic = new byte[8 + len];
                synthetic[0] = 0x66;
                synthetic[1] = 0x4C;
                synthetic[2] = 0x61;
                synthetic[3] = 0x43;
                synthetic[4] = (byte) (hdr | 0x80);
                synthetic[5] = bh[1];
                synthetic[6] = bh[2];
                synthetic[7] = bh[3];
                int got = readStreamExact(seq, synthetic, 8, len);
                if (got == len) {
                    String txt = parseFlacLyrics(synthetic);
                    if (txt.length() > best.length()) best = txt;
                }
            } else if (len > 0) {
                totalSkipped += len;
                if (totalSkipped > 16L * 1024L * 1024L) break;
                if (!skipStreamExact(seq, len)) break;
            }
            if (isLast) break;
        }
        return best;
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
            if (fSize <= 0 || fSize > end - pos - hdrLen) break;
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
            if (len < 0 || len > b.length - pos) break;
            if (type == 4 && len >= 8) {
                int vLen = readU32LE(b, pos);
                if (vLen < 0 || vLen > len - 4) {
                    pos += len;
                    if (isLast) break;
                    continue;
                }
                int cPos = pos + 4 + vLen;
                if (cPos <= pos + len - 4) {
                    int count = readU32LE(b, cPos);
                    cPos += 4;
                    for (int i = 0; i < count && cPos <= pos + len - 4; i++) {
                        int eLen = readU32LE(b, cPos);
                        cPos += 4;
                        if (eLen < 0 || eLen > (pos + len) - cPos) break;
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

    private static String parseMp4Lyrics(byte[] b, int start, int end, int depth) {
        if (depth > 16 || start < 0 || end > b.length || start >= end) return "";
        int pos = start;
        while (pos <= end - 8) {
            int size = readU32BE(b, pos);
            if (size < 8 || size > end - pos) break;
            int t0 = b[pos + 4] & 0xFF;
            String type = new String(b, pos + 4, 4, StandardCharsets.ISO_8859_1);
            int bodyStart = pos + 8 + ("meta".equals(type) ? 4 : 0);
            int bodyEnd = pos + size;
            if ("moov".equals(type) || "udta".equals(type) || "meta".equals(type) || "ilst".equals(type)) {
                if (bodyStart < bodyEnd) {
                    String found = parseMp4Lyrics(b, bodyStart, bodyEnd, depth + 1);
                    if (!found.isEmpty()) return found;
                }
            } else if (t0 == 0xA9 && b[pos + 5] == 'l' && b[pos + 6] == 'y' && b[pos + 7] == 'r') {
                int inner = bodyStart;
                while (inner <= bodyEnd - 16) {
                    int dSize = readU32BE(b, inner);
                    String dType = new String(b, inner + 4, 4, StandardCharsets.ISO_8859_1);
                    if (dSize < 16 || dSize > bodyEnd - inner) break;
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
            decOpts.inPreferredConfig = Bitmap.Config.RGB_565;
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

    private void invokeOptionalAuthDestroy() {
        Object h = optionalAuthHelper;
        optionalAuthHelper = null;
        if (h == null) return;
        try {
            h.getClass().getMethod("destroy").invoke(h);
        } catch (Throwable ignored) {
        }
    }
}
