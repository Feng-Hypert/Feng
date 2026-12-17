
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import java.io.File;

public class FengMediaKeepAliveService extends Service {
    public static final String ACTION_START_OR_UPDATE = "FENG_MEDIA_KEEPALIVE_UPDATE";
    private static final String CHANNEL_ID = "feng_music_playback";
    private static final int NOTIF_ID = 7001;

    private static volatile FengMediaKeepAliveService activeInstance = null;
    private PowerManager.WakeLock wakeLock;
    private MediaSession mediaSession;

    public static boolean isRunning() {
        return activeInstance != null;
    }

    public static void updatePlaybackPosition(boolean playing, long elapsedMs, long durationMs, float rate) {
        FengMediaKeepAliveService inst = activeInstance;
        if (inst == null || inst.mediaSession == null) return;
        inst.applyPlaybackState(playing, elapsedMs, rate);
    }

    public static void updateNowPlaying(Context ctx, boolean playing, String title, String artist, String album, long elapsedMs, long durationMs, float rate) {
        FengMediaKeepAliveService inst = activeInstance;
        if (inst == null) return;
        inst.applyMediaMetadata(title, artist, album, durationMs);
        inst.applyPlaybackState(playing, elapsedMs, rate);
        if (playing) inst.acquireWakeLock();
        else inst.releaseWakeLock();
        NotificationManager nm = (NotificationManager) inst.getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) {
            try {
                nm.notify(NOTIF_ID, inst.buildNotification(playing, title, artist));
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        ensureMediaSession();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureMediaSession() {
        if (mediaSession != null) return;
        try {
            mediaSession = new MediaSession(this, "FengMusicSession");
            mediaSession.setCallback(new MediaSession.Callback() {
                @Override public void onPlay() { MainActivity.dispatchWidgetCommand("play"); }
                @Override public void onPause() { MainActivity.dispatchWidgetCommand("pause"); }
                @Override public void onSkipToNext() { MainActivity.dispatchWidgetCommand("next"); }
                @Override public void onSkipToPrevious() { MainActivity.dispatchWidgetCommand("prev"); }
                @Override public void onSeekTo(long pos) { MainActivity.dispatchWidgetCommand("seek:" + pos); }
            });
            mediaSession.setActive(true);
        } catch (Exception ignored) {}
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
            File coverFile = new File(getFilesDir(), MainActivity.WIDGET_COVER_FILE);
            if (coverFile.exists() && coverFile.length() > 0) {
                Bitmap art = BitmapFactory.decodeFile(coverFile.getAbsolutePath());
                if (art != null) mb.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
            }
            mediaSession.setMetadata(mb.build());
        } catch (Exception ignored) {}
    }

    private void applyPlaybackState(boolean playing, long elapsedMs, float rate) {
        if (mediaSession == null) return;
        try {
            long actions = PlaybackState.ACTION_PLAY
                | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_SKIP_TO_NEXT
                | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                | PlaybackState.ACTION_SEEK_TO;
            PlaybackState ps = new PlaybackState.Builder()
                .setActions(actions)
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
        activeInstance = this;
        ensureMediaSession();
        boolean playing = intent == null || intent.getBooleanExtra("playing", true);
        String title = intent != null ? intent.getStringExtra("title") : null;
        String artist = intent != null ? intent.getStringExtra("artist") : null;
        String album = intent != null ? intent.getStringExtra("album") : null;
        long elapsedMs = intent != null ? intent.getLongExtra("elapsedMs", 0L) : 0L;
        long durationMs = intent != null ? intent.getLongExtra("durationMs", 0L) : 0L;
        float rate = intent != null ? intent.getFloatExtra("rate", 1.0f) : 1.0f;
        if (title == null || title.isEmpty()) title = "FENG MUSIC";
        if (artist == null) artist = "";
        if (album == null) album = "";

        ensureChannel();
        applyMediaMetadata(title, artist, album, durationMs);
        applyPlaybackState(playing, elapsedMs, rate);
        Notification notif = buildNotification(playing, title, artist);
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIF_ID, notif);
            }
        } catch (Exception ignored) {
            try {
                startForeground(NOTIF_ID, notif);
            } catch (Exception ignored2) {}
        }
        if (playing) acquireWakeLock();
        else releaseWakeLock();
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        releaseWakeLock();
        stopForeground(true);
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        activeInstance = null;
        releaseWakeLock();
        if (mediaSession != null) {
            try { mediaSession.setActive(false); mediaSession.release(); } catch (Exception ignored) {}
            mediaSession = null;
        }
        stopForeground(true);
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
            .addAction(new Notification.Action.Builder(R.drawable.ic_widget_next, "下一首", nextPi).build());

        if (mediaSession != null) {
            Notification.MediaStyle style = new Notification.MediaStyle()
                .setMediaSession(mediaSession.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2);
            builder.setStyle(style);
        }
        File coverFile = new File(getFilesDir(), MainActivity.WIDGET_COVER_FILE);
        if (coverFile.exists() && coverFile.length() > 0) {
            try {
                Bitmap art = BitmapFactory.decodeFile(coverFile.getAbsolutePath());
                if (art != null) builder.setLargeIcon(art);
            } catch (Exception ignored) {}
        }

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
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(4 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {}
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {}
    }
}
