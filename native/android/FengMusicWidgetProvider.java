
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.os.Build;
import android.os.PowerManager;
import android.view.View;
import android.widget.RemoteViews;

import java.io.File;

public class FengWidgetProvider extends AppWidgetProvider {

    private static final String SUFFIX_PREV = ".WIDGET_PREV";
    private static final String SUFFIX_TOGGLE = ".WIDGET_TOGGLE";
    private static final String SUFFIX_NEXT = ".WIDGET_NEXT";
    static final Object COVER_FILE_LOCK = new Object();
    private static volatile Bitmap cachedVinylBitmap = null;
    private static volatile String cachedVinylKey = "";
    private static volatile boolean hasFullRender = false;
    private static volatile boolean skippedWhileScreenOff = false;
    private static volatile int cachedWidgetCount = -1;

    public static void invalidateCoverCache() {
        cachedVinylKey = "";
    }

    public static boolean hasInstalledWidgets() {
        return cachedWidgetCount != 0;
    }

    private static boolean isScreenInteractive(Context context) {
        try {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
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

    public static void refreshAll(Context context) {
        if (context == null) return;
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        ComponentName cn = new ComponentName(context, FengWidgetProvider.class);
        int[] ids = mgr.getAppWidgetIds(cn);
        cachedWidgetCount = (ids != null) ? ids.length : 0;
        if (cachedWidgetCount == 0) return;
        RemoteViews views = buildViews(context);
        hasFullRender = true;
        skippedWhileScreenOff = false;
        for (int id : ids) {
            mgr.updateAppWidget(id, views);
        }
    }

    /**
     * Ultra-lightweight (<1 KB Binder IPC) 1-second progress & elapsed time partial update.
     * Avoids re-sending the cover bitmap and skips IPC entirely while the screen is off or no widget is placed.
     */
    public static void refreshProgressOnly(Context context, double elapsedSec, double durationSec) {
        if (context == null || durationSec <= 1.0) return;
        if (cachedWidgetCount == 0) return;
        if (!isScreenInteractive(context)) {
            skippedWhileScreenOff = true;
            return;
        }
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        ComponentName cn = new ComponentName(context, FengWidgetProvider.class);
        int[] ids = mgr.getAppWidgetIds(cn);
        cachedWidgetCount = (ids != null) ? ids.length : 0;
        if (cachedWidgetCount == 0) return;
        if (!hasFullRender || skippedWhileScreenOff) {
            refreshAll(context);
            return;
        }
        float safeElapsed = (float) Math.max(0.0, Math.min(durationSec, elapsedSec));
        float safeDuration = (float) durationSec;
        int pct = Math.max(0, Math.min(1000, Math.round((safeElapsed / safeDuration) * 1000f)));
        int eSec = Math.max(0, (int) Math.floor(safeElapsed));
        int dSec = Math.max(0, Math.round(safeDuration));
        RemoteViews partial = new RemoteViews(context.getPackageName(), R.layout.feng_widget);
        partial.setProgressBar(R.id.widget_progress, 1000, pct, false);
        partial.setTextViewText(R.id.widget_time_elapsed, String.format(java.util.Locale.US, "%d:%02d", eSec / 60, eSec % 60));
        partial.setTextViewText(R.id.widget_time_total, String.format(java.util.Locale.US, "%d:%02d", dSec / 60, dSec % 60));
        partial.setViewVisibility(R.id.widget_progress_row, View.VISIBLE);
        partial.setViewVisibility(R.id.widget_idle_line, View.GONE);
        mgr.partiallyUpdateAppWidget(ids, partial);
    }

    @Override
    public void onEnabled(Context context) {
        super.onEnabled(context);
        cachedWidgetCount = -1;
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        super.onDeleted(context, appWidgetIds);
        cachedWidgetCount = -1;
    }

    @Override
    public void onDisabled(Context context) {
        super.onDisabled(context);
        cachedWidgetCount = 0;
        hasFullRender = false;
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        cachedWidgetCount = (appWidgetIds != null) ? appWidgetIds.length : 0;
        if (cachedWidgetCount == 0) return;
        RemoteViews views = buildViews(context);
        hasFullRender = true;
        skippedWhileScreenOff = false;
        for (int appWidgetId : appWidgetIds) {
            appWidgetManager.updateAppWidget(appWidgetId, views);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (context == null || intent == null || intent.getAction() == null) return;
        String pkg = context.getPackageName();
        String act = intent.getAction();
        String cmd = null;
        if ((pkg + SUFFIX_PREV).equals(act)) {
            cmd = "prev";
        } else if ((pkg + SUFFIX_TOGGLE).equals(act)) {
            cmd = "toggle";
        } else if ((pkg + SUFFIX_NEXT).equals(act)) {
            cmd = "next";
        }
        if ((pkg + ".WIDGET_STOP").equals(act)) {
            FengMediaKeepAliveService.dispatchWidgetCommand("stop");
            return;
        }
        if (cmd != null) {
            boolean delivered = FengMediaKeepAliveService.dispatchWidgetCommand(cmd);
            if (!delivered) {
                Intent launch = new Intent(context, MainActivity.class);
                launch.putExtra(MainActivity.EXTRA_WIDGET_CMD, cmd);
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                context.startActivity(launch);
            }
        }
    }

    private static RemoteViews buildViews(Context context) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.feng_widget);
        SharedPreferences sp = context.getSharedPreferences(MainActivity.WIDGET_PREF_NAME, Context.MODE_PRIVATE);
        boolean hasData = sp.getBoolean("w_has_data", false);
        String title = sp.getString("w_title", "");
        String artist = sp.getString("w_artist", "");
        String album = sp.getString("w_album", "");
        String quality = sp.getString("w_quality", "LOSSLESS");
        if (quality == null || quality.isEmpty()) quality = "LOSSLESS";
        boolean isPlaying = sp.getBoolean("w_playing", false) && FengMediaKeepAliveService.isPlaybackRunning();
        float elapsed = sp.getFloat("w_elapsed", 0f);
        float duration = sp.getFloat("w_duration", 0f);

        boolean hasLive = hasData && title != null && !title.isEmpty() && !"FENG MUSIC".equals(title);

        if (hasLive) {
            views.setViewVisibility(R.id.widget_live_meta, View.VISIBLE);
            views.setViewVisibility(R.id.widget_idle_quote, View.GONE);
            views.setTextViewText(R.id.widget_status, isPlaying ? ("● " + quality) : "● PAUSED");
            views.setTextColor(R.id.widget_status, isPlaying ? Color.parseColor("#E642E6D9") : Color.parseColor("#B3FFFFFF"));
            views.setTextViewText(R.id.widget_title, title);
            String sub = artist == null ? "" : artist;
            if (album != null && !album.isEmpty() && !"未知专辑".equals(album)) {
                sub = sub.isEmpty() ? album : (sub + " · " + album);
            }
            views.setTextViewText(R.id.widget_artist, sub.isEmpty() ? "FENG MUSIC" : sub);
        } else {
            views.setViewVisibility(R.id.widget_live_meta, View.GONE);
            views.setViewVisibility(R.id.widget_idle_quote, View.VISIBLE);
        }

        if (hasLive && duration > 1f) {
            int pct = Math.max(0, Math.min(1000, Math.round((elapsed / duration) * 1000f)));
            views.setProgressBar(R.id.widget_progress, 1000, pct, false);
            int eSec = Math.max(0, (int) Math.floor(elapsed));
            int dSec = Math.max(0, Math.round(duration));
            views.setTextViewText(R.id.widget_time_elapsed, String.format(java.util.Locale.US, "%d:%02d", eSec / 60, eSec % 60));
            views.setTextViewText(R.id.widget_time_total, String.format(java.util.Locale.US, "%d:%02d", dSec / 60, dSec % 60));
            views.setViewVisibility(R.id.widget_progress_row, View.VISIBLE);
            views.setViewVisibility(R.id.widget_idle_line, View.GONE);
        } else {
            views.setViewVisibility(R.id.widget_progress_row, View.GONE);
            views.setViewVisibility(R.id.widget_idle_line, View.VISIBLE);
        }

        views.setImageViewResource(
            R.id.widget_btn_toggle,
            isPlaying ? R.drawable.ic_widget_pause_dark : R.drawable.ic_widget_play_dark
        );

        // Lightweight XML glass backdrop (eliminates 979KB per-update Binder IPC bitmap!)
        views.setImageViewResource(R.id.widget_bg_image, R.drawable.feng_widget_glass_bg);

        File f = new File(context.getFilesDir(), MainActivity.WIDGET_COVER_FILE);
        String coverSig = (f.exists() ? (f.length() + ":" + f.lastModified()) : "none") + "|" + (isPlaying ? "1" : "0");
        Bitmap vinylStage = cachedVinylBitmap;
        if (vinylStage == null || vinylStage.isRecycled() || !coverSig.equals(cachedVinylKey)) {
            Bitmap rawCover = loadRawCoverBitmap(context);
            vinylStage = renderCoverWithPeekingVinyl(context, rawCover, isPlaying);
            boolean decodedExpected = rawCover != null || !f.exists() || f.length() == 0;
            if (rawCover != null && !rawCover.isRecycled()) rawCover.recycle();
            if (vinylStage != null) {
                cachedVinylBitmap = vinylStage;
                cachedVinylKey = decodedExpected ? coverSig : "";
            }
        }
        if (vinylStage != null && !vinylStage.isRecycled()) {
            views.setImageViewBitmap(R.id.widget_cover_stage, vinylStage);
        }

        String pkg = context.getPackageName();
        views.setOnClickPendingIntent(R.id.widget_btn_prev, buildCmdPendingIntent(context, pkg + SUFFIX_PREV, 101));
        views.setOnClickPendingIntent(R.id.widget_btn_toggle, buildCmdPendingIntent(context, pkg + SUFFIX_TOGGLE, 102));
        views.setOnClickPendingIntent(R.id.widget_btn_next, buildCmdPendingIntent(context, pkg + SUFFIX_NEXT, 103));

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.putExtra(MainActivity.EXTRA_WIDGET_OPEN, "nowplaying");
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(
            context,
            100,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_root, openPi);
        return views;
    }

    private static PendingIntent buildCmdPendingIntent(Context context, String action, int requestCode) {
        Intent intent = new Intent(context, FengWidgetProvider.class);
        intent.setAction(action);
        return PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    static Bitmap loadRawCoverBitmap(Context context) {
        synchronized (COVER_FILE_LOCK) {
            try {
                File f = new File(context.getFilesDir(), MainActivity.WIDGET_COVER_FILE);
                if (f.exists() && f.length() > 0) {
                    BitmapFactory.Options opts = new BitmapFactory.Options();
                    opts.inJustDecodeBounds = true;
                    BitmapFactory.decodeFile(f.getAbsolutePath(), opts);
                    int maxDim = Math.max(opts.outWidth, opts.outHeight);
                    if (maxDim > 0) {
                        int sample = 1;
                        while (maxDim / sample > 240) sample *= 2;
                        BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
                        decodeOpts.inSampleSize = sample;
                        Bitmap b = BitmapFactory.decodeFile(f.getAbsolutePath(), decodeOpts);
                        if (b != null) return b;
                    }
                }
            } catch (Exception ignored) {}
        }
        try {
            Bitmap b = BitmapFactory.decodeResource(context.getResources(), R.mipmap.ic_launcher);
            if (b != null) return b;
            android.graphics.drawable.Drawable d = androidx.core.content.ContextCompat.getDrawable(context, R.mipmap.ic_launcher);
            if (d != null) {
                Bitmap out = Bitmap.createBitmap(206, 206, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(out);
                d.setBounds(0, 0, out.getWidth(), out.getHeight());
                d.draw(canvas);
                return out;
            }
            return null;
        } catch (Exception ignored) {
            return null;
        }
    }

    private static Bitmap renderCoverWithPeekingVinyl(Context context, Bitmap rawCover, boolean isPlaying) {
        try {
            // Compact 260x218 (~226KB) stays safely well under Android's 1MB Binder IPC cap
            int w = 260;
            int h = 218;
            int coverSize = 206;
            int topY = (h - coverSize) / 2;
            float cornerR = 46f;

            Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(out);
            Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);

            float vinylR = 88f;
            float vinylCx = isPlaying ? 168f : 148f;
            float vinylCy = h * 0.5f;

            p.setShader(new RadialGradient(
                vinylCx, vinylCy, vinylR,
                new int[]{Color.argb(235, 36, 44, 56), Color.argb(242, 18, 22, 30), Color.argb(245, 10, 12, 18)},
                new float[]{0.15f, 0.65f, 1.0f},
                Shader.TileMode.CLAMP
            ));
            canvas.drawCircle(vinylCx, vinylCy, vinylR, p);
            p.setShader(null);

            Paint groove = new Paint(Paint.ANTI_ALIAS_FLAG);
            groove.setStyle(Paint.Style.STROKE);
            groove.setStrokeWidth(1.2f);
            groove.setColor(Color.argb(34, 255, 255, 255));
            for (float r = 45f; r <= 82f; r += 8f) {
                canvas.drawCircle(vinylCx, vinylCy, r, groove);
            }

            Paint hub = new Paint(Paint.ANTI_ALIAS_FLAG);
            hub.setColor(isPlaying ? Color.parseColor("#42E6D9") : Color.parseColor("#47C7FF"));
            canvas.drawCircle(vinylCx, vinylCy, 20f, hub);
            hub.setColor(Color.parseColor("#0B0E16"));
            canvas.drawCircle(vinylCx, vinylCy, 7f, hub);

            groove.setStrokeWidth(1.6f);
            groove.setColor(Color.argb(58, 255, 255, 255));
            canvas.drawCircle(vinylCx, vinylCy, vinylR - 1f, groove);

            RectF coverRect = new RectF(3f, topY, 3f + coverSize, topY + coverSize);
            if (rawCover != null) {
                int sw = rawCover.getWidth();
                int sh = rawCover.getHeight();
                int side = Math.min(sw, sh);
                Bitmap sq = Bitmap.createBitmap(rawCover, (sw - side) / 2, (sh - side) / 2, side, side);
                Bitmap scaled = Bitmap.createScaledBitmap(sq, coverSize, coverSize, true);
                if (sq != rawCover) sq.recycle();

                Paint coverPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
                BitmapShader shader = new BitmapShader(scaled, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
                android.graphics.Matrix mat = new android.graphics.Matrix();
                mat.setTranslate(coverRect.left, coverRect.top);
                shader.setLocalMatrix(mat);
                coverPaint.setShader(shader);
                canvas.drawRoundRect(coverRect, cornerR, cornerR, coverPaint);
                scaled.recycle();
            } else {
                Paint fallback = new Paint(Paint.ANTI_ALIAS_FLAG);
                fallback.setColor(Color.parseColor("#182235"));
                canvas.drawRoundRect(coverRect, cornerR, cornerR, fallback);
            }

            Paint rim = new Paint(Paint.ANTI_ALIAS_FLAG);
            rim.setStyle(Paint.Style.STROKE);
            rim.setStrokeWidth(2.0f);
            rim.setShader(new LinearGradient(
                coverRect.left, coverRect.top, coverRect.right, coverRect.bottom,
                new int[]{Color.argb(195, 255, 255, 255), Color.argb(65, 255, 255, 255), Color.argb(125, 255, 255, 255)},
                new float[]{0f, 0.5f, 1f},
                Shader.TileMode.CLAMP
            ));
            canvas.drawRoundRect(coverRect, cornerR, cornerR, rim);
            return out;
        } catch (Exception ignored) {
            return null;
        }
    }
}
