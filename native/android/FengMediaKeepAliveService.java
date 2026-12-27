
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

public class FengMediaKeepAliveService extends Service {
    public static final String ACTION_START_OR_UPDATE = "FENG_MEDIA_KEEPALIVE_UPDATE";
    private static final String CHANNEL_ID = "feng_music_playback";
    private static final int NOTIF_ID = 7001;

    private static volatile FengMediaKeepAliveService activeInstance = null;
    private PowerManager.WakeLock wakeLock;
    private long wakeLockAcquiredAtMs = 0L;
    private MediaSession mediaSession;

    private FengPlaybackEngine player;
    private final LocalBinder binder = new LocalBinder();
    private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable expirePause = () -> {
        if (!isPlaybackRunning() && !player.canContinueDetached()) endSession();
    };
    private boolean foreground;
    private boolean fgsStartRequested;
    private String title = "FENG MUSIC", artist = "", album = "";
    private long durationMs;
    private Bitmap artwork;
    interface UsbVolumeListener {
        void onVolumeStep(int step);
    }

    private boolean lastPlaying;
    private boolean usbRemoteVolumeActive;
    private int usbRemoteVolumeStep = 150;
    private UsbVolumeListener usbRemoteVolumeSetter;
    private android.media.VolumeProvider usbVolumeProvider;

    final class LocalBinder extends android.os.Binder {
        FengPlaybackEngine engine() { return player; }
    }

    static boolean keepPlayingAfterSwipe(Context context) {
        return context.getSharedPreferences("feng_playback_settings", MODE_PRIVATE)
            .getBoolean("continue_on_task_removed", false);
    }

    static void setKeepPlayingAfterSwipe(Context context, boolean enabled) {
        context.getSharedPreferences("feng_playback_settings", MODE_PRIVATE)
            .edit().putBoolean("continue_on_task_removed", enabled).apply();
    }

    static String snapshot(Context context) {
        FengMediaKeepAliveService owner = activeInstance;
        return owner != null ? owner.player.snapshot() : FengPlaybackQueue.restore(context).toString();
    }

    static boolean isPlaybackRunning() {
        FengMediaKeepAliveService owner = activeInstance;
        return owner != null && owner.player.playing();
    }

    static boolean dispatchWidgetCommand(String command) {
        FengMediaKeepAliveService owner = activeInstance;
        if (owner == null) return false;
        if ("stop".equals(command)) {
            owner.player.stopFromSystem();
            return true;
        }
        return owner.player.dispatch(command);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        player = new FengPlaybackEngine(this);
        activeInstance = this;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return binder;
    }

    // Start while the user action is still foreground. A bind alone would lose
    // the service when the last Activity goes away, including during prepare.
    boolean beginSession(String newTitle, String newArtist) {
        if (foreground) return true;
        title = (newTitle == null || newTitle.isEmpty()) ? "FENG MUSIC" : newTitle;
        artist = newArtist == null ? "" : newArtist;
        ensureChannel();
        ensureMediaSession();
        Notification notification = buildNotification(false, title, artist);
        boolean startedFgs = false;
        try {
            Intent request = new Intent(this, FengMediaKeepAliveService.class);
            request.setAction(ACTION_START_OR_UPDATE);
            androidx.core.content.ContextCompat.startForegroundService(this, request);
            startedFgs = true;
            fgsStartRequested = true;
            promote(notification);
            return true;
        } catch (RuntimeException denied) {
            android.util.Log.w("FengPlayback", "Unable to start foreground playback", denied);
            if (!startedFgs) fgsStartRequested = false;
            endSession();
            return false;
        }
    }

    private void promote(Notification notification) {
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIF_ID, notification);
        }
        foreground = true;
    }

    void publish(boolean playing, String newTitle, String newArtist, String newAlbum,
            double position, double duration, float rate, boolean metadataChanged) {
        publish(playing, playing, newTitle, newArtist, newAlbum, position, duration, rate, metadataChanged);
    }

    void publish(boolean playing, boolean keepAwake, String newTitle, String newArtist, String newAlbum,
            double position, double duration, float rate, boolean metadataChanged) {
        if (newTitle == null || newTitle.isEmpty()) newTitle = "FENG MUSIC";
        if (newArtist == null) newArtist = "";
        if (newAlbum == null) newAlbum = "";
        if ((playing || keepAwake) && !beginSession(newTitle, newArtist)) return;
        if (!foreground) return;
        long nextDurationMs = (long) (Math.max(0, duration) * 1000);
        boolean durationChanged = (durationMs <= 0 && nextDurationMs > 0) || Math.abs(durationMs - nextDurationMs) >= 1000L;
        metadataChanged |= lastPlaying != playing || !title.equals(newTitle)
            || !artist.equals(newArtist) || !album.equals(newAlbum) || durationChanged;
        lastPlaying = playing;
        title = newTitle;
        artist = newArtist;
        album = newAlbum;
        durationMs = nextDurationMs;
        applyPlaybackState(playing, (long) (Math.max(0, position) * 1000), rate);
        if (metadataChanged) refreshMetadata();
        handler.removeCallbacks(expirePause);
        if (playing || keepAwake) {
            acquireWakeLock();
        } else {
            releaseWakeLock();
            handler.postDelayed(expirePause, 5 * 60 * 1000L);
        }
    }

    void clearArtwork() {
        artwork = null;
    }

    void setArtwork(Bitmap bitmap) {
        artwork = bitmap;
        refreshMetadata();
    }

    private void refreshMetadata() {
        if (!foreground) return;
        applyMediaMetadata(title, artist, album, durationMs);
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) {
            try { nm.notify(NOTIF_ID, buildNotification(player.playing(), title, artist)); }
            catch (RuntimeException ignored) {}
        }
    }

    void endSession() {
        handler.removeCallbacks(expirePause);
        releaseWakeLock();
        if (mediaSession != null) {
            try { mediaSession.setActive(false); mediaSession.release(); } catch (Exception ignored) {}
            mediaSession = null;
        }
        if (foreground) stopForeground(true);
        foreground = false;
        stopSelf();
    }

    private void ensureMediaSession() {
        if (mediaSession != null) return;
        try {
            mediaSession = new MediaSession(this, "FengMusicSession");
            mediaSession.setCallback(new MediaSession.Callback() {
                @Override public void onStop() { player.stopFromSystem(); }
                @Override public void onCustomAction(String action, android.os.Bundle extras) {
                    if ("stop".equals(action)) player.stopFromSystem();
                }
                @Override public void onPlay() { player.dispatch("play"); }
                @Override public void onPause() { player.dispatch("pause"); }
                @Override public void onSkipToNext() { player.dispatch("next"); }
                @Override public void onSkipToPrevious() { player.dispatch("prev"); }
                @Override public void onSeekTo(long pos) { player.dispatch("seek:" + pos); }
            });
            applyMediaSessionVolumeRouting();
            mediaSession.setActive(true);
        } catch (Exception ignored) {}
    }

    void setUsbRemoteVolume(boolean active, int step300, UsbVolumeListener onSetStep) {
        usbRemoteVolumeActive = active;
        usbRemoteVolumeStep = Math.max(0, Math.min(300, step300));
        usbRemoteVolumeSetter = onSetStep;
        if (mediaSession == null) return;
        if (active && usbVolumeProvider != null) {
            try {
                usbVolumeProvider.setCurrentVolume(usbRemoteVolumeStep);
            } catch (Throwable ignored) {}
        }
        applyMediaSessionVolumeRouting();
    }

    private void applyMediaSessionVolumeRouting() {
        if (mediaSession == null) return;
        try {
            if (usbRemoteVolumeActive && usbRemoteVolumeSetter != null) {
                if (usbVolumeProvider == null) {
                    usbVolumeProvider = new android.media.VolumeProvider(
                            android.media.VolumeProvider.VOLUME_CONTROL_ABSOLUTE, 300, usbRemoteVolumeStep) {
                        @Override public void onSetVolumeTo(int volume) {
                            int clamped = Math.max(0, Math.min(300, volume));
                            usbRemoteVolumeStep = clamped;
                            setCurrentVolume(clamped);
                            UsbVolumeListener cb = usbRemoteVolumeSetter;
                            if (cb != null) handler.post(() -> cb.onVolumeStep(clamped));
                        }
                        @Override public void onAdjustVolume(int direction) {
                            int delta = direction > 0 ? 5 : (direction < 0 ? -5 : 0);
                            if (delta == 0) return;
                            int next = Math.max(0, Math.min(300, usbRemoteVolumeStep + delta));
                            usbRemoteVolumeStep = next;
                            setCurrentVolume(next);
                            UsbVolumeListener cb = usbRemoteVolumeSetter;
                            if (cb != null) handler.post(() -> cb.onVolumeStep(next));
                        }
                    };
                } else {
                    usbVolumeProvider.setCurrentVolume(usbRemoteVolumeStep);
                }
                mediaSession.setPlaybackToRemote(usbVolumeProvider);
            } else {
                usbVolumeProvider = null;
                mediaSession.setPlaybackToLocal(new android.media.AudioAttributes.Builder()
                    .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build());
            }
        } catch (Throwable ignored) {}
    }

    private void applyMediaMetadata(String title, String artist, String album, long durationMs) {
        if (mediaSession == null) return;
        try {
            MediaMetadata.Builder mb = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title == null || title.isEmpty() ? "FENG MUSIC" : title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, artist == null ? "" : artist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, album == null ? "" : album);
            if (durationMs > 0) {
                mb.putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
            }
            if (artwork != null) mb.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, artwork);
            mediaSession.setMetadata(mb.build());
        } catch (Exception ignored) {}
    }

    private void applyPlaybackState(boolean playing, long elapsedMs, float rate) {
        if (mediaSession == null) return;
        try {
            long actions = PlaybackState.ACTION_PLAY
                | PlaybackState.ACTION_STOP
                | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_SKIP_TO_NEXT
                | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                | PlaybackState.ACTION_SEEK_TO;
            PlaybackState ps = new PlaybackState.Builder()
                .setActions(actions)
                .addCustomAction("stop", "停止", android.R.drawable.ic_menu_close_clear_cancel)
                .setState(
                    playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                    Math.max(0L, elapsedMs),
                    playing ? Math.max(0.25f, rate) : 0f
                )
                .build();
            mediaSession.setPlaybackState(ps);
        } catch (Exception ignored) {}
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // A late start intent must never replay stale metadata, reacquire focus or resume.
        boolean fromFgs = fgsStartRequested || (intent != null && ACTION_START_OR_UPDATE.equals(intent.getAction()));
        fgsStartRequested = false;
        if (!foreground) {
            if (fromFgs) {
                ensureChannel();
                try {
                    promote(buildNotification(false, title, artist));
                    stopForeground(true);
                } catch (RuntimeException ignored) {}
                foreground = false;
            }
            stopSelf(startId);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        player.taskRemoved(keepPlayingAfterSwipe(this));
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        if (activeInstance == this) activeInstance = null;
        player.close();
        endSession();
        super.onDestroy();
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "音乐后台播放",
                    NotificationManager.IMPORTANCE_LOW
                );
                ch.setDescription("保持 FENG MUSIC 在后台与锁屏时持续播放");
                ch.setShowBadge(false);
                ch.setSound(null, null);
                nm.createNotificationChannel(ch);
            }
        }
    }

    private Notification buildNotification(boolean playing, String title, String artist) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.putExtra(MainActivity.EXTRA_WIDGET_OPEN, "nowplaying");
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(
            this, 200, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String pkg = getPackageName();
        PendingIntent prevPi = buildBroadcastAction(pkg + ".WIDGET_PREV", 201);
        PendingIntent togglePi = buildBroadcastAction(pkg + ".WIDGET_TOGGLE", 202);
        PendingIntent nextPi = buildBroadcastAction(pkg + ".WIDGET_NEXT", 203);
        PendingIntent stopPi = buildBroadcastAction(pkg + ".WIDGET_STOP", 204);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);

        int toggleIcon = playing ? R.drawable.ic_widget_pause : R.drawable.ic_widget_play;
        String toggleLabel = playing ? "暂停" : "播放";

        builder
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(artist.isEmpty() ? (playing ? "正在后台播放" : "已暂停") : artist)
            .setContentIntent(contentPi)
            .setOngoing(playing)
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(new Notification.Action.Builder(R.drawable.ic_widget_prev, "上一首", prevPi).build())
            .addAction(new Notification.Action.Builder(toggleIcon, toggleLabel, togglePi).build())
            .addAction(new Notification.Action.Builder(R.drawable.ic_widget_next, "下一首", nextPi).build())
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel, "停止", stopPi).build());

        if (mediaSession != null) {
            Notification.MediaStyle style = new Notification.MediaStyle()
                .setMediaSession(mediaSession.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2);
            builder.setStyle(style);
        }
        if (artwork != null) builder.setLargeIcon(artwork);
        return builder.build();
    }

    private PendingIntent buildBroadcastAction(String action, int reqCode) {
        Intent i = new Intent(this, FengWidgetProvider.class);
        i.setAction(action);
        return PendingIntent.getBroadcast(
            this, reqCode, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, getPackageName() + ":FengPlaybackWakeLock");
                    wakeLock.setReferenceCounted(false);
                }
            }
            long nowMs = android.os.SystemClock.elapsedRealtime();
            if (wakeLock != null && (!wakeLock.isHeld() || wakeLockAcquiredAtMs <= 0L || (nowMs - wakeLockAcquiredAtMs) >= 3L * 60L * 60L * 1000L)) {
                wakeLock.acquire(4L * 60L * 60L * 1000L);
                wakeLockAcquiredAtMs = nowMs;
            }
        } catch (Exception ignored) {}
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {} finally {
            wakeLockAcquiredAtMs = 0L;
        }
    }
}
