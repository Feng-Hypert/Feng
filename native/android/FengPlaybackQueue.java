import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.UnsupportedEncodingException;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/** Service-owned queue. Resolved media sources live only as long as the playback session. */
final class FengPlaybackQueue {
    // Keep the large queue out of the preferences file rewritten at each position checkpoint.
    private static final String QUEUE_PREFS = "feng_playback_queue_v1";
    private static final String POSITION_PREFS = "feng_playback_position_v1";
    private static final long INTERVAL_MS = 30_000L;
    private static final int MAX_SAVED_CHARS = 500_000;
    private static final Pattern SAFE_ID = Pattern.compile("[\\p{L}\\p{M}\\p{N} _.:+()\\[\\]~!*,'&@#《》【】「」『』（）〈〉、·，。！？—-]{1,512}");
    private static final String[] SOURCE_FIELDS = {
        "trackId", "url", "title", "artist", "album", "qualityBadge", "duration", "loudnessGain"
    };

    private final SharedPreferences savedQueue;
    private final SharedPreferences savedPosition;
    private final Map<String, JSONObject> sources = new HashMap<>();
    // Lists are replaced, never mutated after publication to the WebView bridge thread.
    private List<String> ids = Collections.emptyList();
    private Set<String> idSet = Collections.emptySet();
    private List<String> order = Collections.emptyList();
    private String version = "";
    private String mode = "loop";
    private boolean stopAfterTrack;
    private boolean noWrap;
    private boolean windowed;

    private String trackId = "";
    private double position, duration;
    private float rate = 1f;
    private long updatedAt, lastWrite;

    FengPlaybackQueue(Context context) {
        savedQueue = context.getSharedPreferences(QUEUE_PREFS, Context.MODE_PRIVATE);
        savedPosition = context.getSharedPreferences(POSITION_PREFS, Context.MODE_PRIVATE);
    }

    private static String modeOf(String value) {
        return "shuffle".equals(value) || "one".equals(value) ? value : "loop";
    }

    private static boolean safeId(String id) {
        if (id.length() > 2048) return false;
        // JSON catalogs use encodeURIComponent for each part of js:source:catalog:id.
        // Validate decoded characters but retain the exact original key for IndexedDB.
        if (id.startsWith("js:") && id.indexOf('%') >= 0) {
            try {
                id = URLDecoder.decode(id, "UTF-8");
            } catch (IllegalArgumentException | UnsupportedEncodingException e) {
                return false;
            }
        }
        return SAFE_ID.matcher(id).matches();
    }

    private static Set<String> readIds(JSONArray array) {
        Set<String> result = new LinkedHashSet<>();
        if (array != null) {
            for (int i = 0; i < array.length(); i++) {
                Object value = array.opt(i);
                if (value instanceof String && !((String) value).isEmpty()) result.add((String) value);
            }
        }
        return result;
    }

    boolean update(JSONObject msg) {
        String current = msg.optString("trackId", "");
        String nextMode = modeOf(msg.optString("mode", ""));
        Set<String> members = readIds(msg.optJSONArray("queue"));
        List<String> nextIds = new ArrayList<>(members);
        List<String> nextOrder = Collections.emptyList();
        if ("shuffle".equals(nextMode)) {
            Set<String> shuffled = readIds(msg.optJSONArray("order"));
            shuffled.retainAll(members);
            shuffled.addAll(members);
            nextOrder = new ArrayList<>(shuffled);
        }

        boolean changed;
        boolean modeChanged;
        boolean saveSettings;
        String nextVersion = version;
        synchronized (this) {
            // A recreated page may know the current track ID but not its resolved stream URL.
            JSONObject active = sources.get(current);
            sources.clear();
            if (active != null && members.contains(current) && !msg.optBoolean("resetSources", false)) {
                sources.put(current, active);
            }
            JSONArray items = msg.optJSONArray("items");
            if (items != null) {
                for (int i = 0; i < items.length(); i++) {
                    JSONObject item = items.optJSONObject(i);
                    if (item != null && members.contains(item.optString("trackId", ""))) rememberLocked(item);
                }
            }
            changed = !nextIds.equals(ids) || !nextOrder.equals(order);
            modeChanged = !mode.equals(nextMode);
            saveSettings = (changed || modeChanged) && current.equals(trackId);
            stopAfterTrack = msg.optBoolean("stopAfterTrack", false);
            noWrap = msg.optBoolean("noWrap", false);
            windowed = msg.optBoolean("windowed", false);
            mode = nextMode;
            ids = nextIds;
            idSet = Collections.unmodifiableSet(new LinkedHashSet<>(nextIds));
            order = nextOrder;
            if (changed) {
                nextVersion = UUID.randomUUID().toString();
                version = nextVersion;
            }
            if (saveSettings) updatedAt = System.currentTimeMillis();
        }
        if (changed) {
            savedQueue.edit().putString("version", nextVersion)
                .putString("queue", encode(nextIds)).putString("order", encode(nextOrder)).apply();
        }
        if (saveSettings) flush();
        return changed || modeChanged;
    }

    // Keep resolved URLs in memory, without the artwork, lyrics or stale effect settings.
    synchronized void remember(JSONObject spec) {
        rememberLocked(spec);
    }

    private void rememberLocked(JSONObject spec) {
        String id = spec.optString("trackId", "");
        String url = spec.optString("url", "");
        if (id.isEmpty() || !(url.startsWith("file://") || url.startsWith("content://")
                || url.startsWith("/") || url.startsWith("https://") || url.startsWith("http://"))) return;
        try {
            sources.put(id, new JSONObject(spec, SOURCE_FIELDS));
        } catch (JSONException ignored) {}
    }

    // Merge additional source chunks for mega-queues (>1000 tracks) without resetting active state.
    synchronized void appendSources(JSONObject msg) {
        if (msg == null || ids.isEmpty()) return;
        Set<String> members = idSet.isEmpty() ? new LinkedHashSet<>(ids) : idSet;
        JSONArray items = msg.optJSONArray("items");
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item != null && members.contains(item.optString("trackId", ""))) rememberLocked(item);
            }
        }
        if (msg.optBoolean("complete", false)) {
            windowed = false;
        }
    }

    synchronized void evict(String id) {
        if (id != null && !id.isEmpty()) sources.remove(id);
    }

    synchronized boolean shouldStopAfterTrack() { return stopAfterTrack; }

    synchronized void consumeStopAfterTrack() { stopAfterTrack = false; }

    synchronized boolean repeatOne() { return "one".equals(mode); }

    synchronized JSONObject adjacent(String currentId, boolean forward, boolean automatic) {
        if (automatic && stopAfterTrack) return null;
        List<String> sequence = order.isEmpty() ? ids : order;
        int index = sequence.indexOf(currentId);
        if (index < 0) return null;
        boolean blockWrap = automatic && noWrap && !repeatOne();
        if (blockWrap && (sequence.size() <= 1 || (forward && index >= sequence.size() - 1))) {
            return null;
        }
        boolean repeat = (automatic && repeatOne()) || sequence.size() == 1;
        int attempts = repeat ? 1 : sequence.size() - 1;
        for (int i = 0; i < attempts; i++) {
            if (!repeat) {
                int next = index + (forward ? 1 : -1);
                // When noWrap is active (e.g., radio), never cross past the tail/head even while skipping unresolved streams.
                if (blockWrap && (next < 0 || next >= sequence.size())) return null;
                index = (next + sequence.size()) % sequence.size();
            }
            JSONObject source = sources.get(sequence.get(index));
            if (source == null) {
                // While a mega-queue is still partially windowed, never leap hundreds of tracks back to the other end of the cache.
                if (windowed) return null;
                continue; // Unresolved streams require the WebView provider.
            }
            try {
                return new JSONObject(source, SOURCE_FIELDS)
                    .put("action", "load").put("forTrackId", currentId)
                    .put("autoPlay", true).put("resumeTime", 0).put("rate", rate);
            } catch (JSONException ignored) {}
        }
        return null;
    }

    void checkpoint(String id, double seconds, double length, float speed) {
        if (id == null || id.isEmpty()) return;
        boolean changed = !trackId.equals(id) || rate != speed;
        synchronized (this) {
            trackId = id;
            duration = length > 0 && length < Double.POSITIVE_INFINITY ? length : 0;
            position = seconds > 0 && seconds < Double.POSITIVE_INFINITY ? seconds : 0;
            if (duration > 0) position = Math.min(duration, position);
            rate = speed >= 0.25f && speed <= 2f ? speed : 1f;
            updatedAt = System.currentTimeMillis();
        }
        if (changed || SystemClock.elapsedRealtime() - lastWrite >= INTERVAL_MS) flush();
    }

    void flush() {
        flush(false);
    }

    void flushSync() {
        flush(true);
    }

    private void flush(boolean sync) {
        String id, ver, currentMode;
        long ts, posMs, durMs;
        float speed;
        synchronized (this) {
            if (trackId.isEmpty()) return;
            lastWrite = SystemClock.elapsedRealtime();
            id = trackId;
            ver = version;
            currentMode = mode;
            ts = updatedAt;
            posMs = Math.round(position * 1000);
            durMs = Math.round(duration * 1000);
            speed = rate;
        }
        if (!safeId(id)) {
            SharedPreferences.Editor clearEd = savedPosition.edit().clear();
            if (sync) clearEd.commit();
            else clearEd.apply();
            return;
        }
        SharedPreferences.Editor ed = savedPosition.edit().putString("trackId", id).putString("version", ver)
            .putString("mode", currentMode).putLong("updatedAt", ts)
            .putLong("positionMs", posMs)
            .putLong("durationMs", durMs).putFloat("rate", speed);
        if (sync) ed.commit();
        else ed.apply();
    }

    void clear() {
        synchronized (this) {
            sources.clear();
            ids = order = Collections.emptyList();
        idSet = Collections.emptySet();
            version = trackId = "";
            stopAfterTrack = false;
            noWrap = false;
            windowed = false;
            mode = "loop";
            position = duration = updatedAt = lastWrite = 0;
            rate = 1f;
        }
        savedPosition.edit().clear().apply();
        savedQueue.edit().clear().apply();
    }

    private static String encode(List<String> list) {
        // Never persist URLs, query strings or source payloads, even in place of an ID.
        StringBuilder result = new StringBuilder();
        for (String id : list) {
            if (!safeId(id)) continue;
            if (result.length() + id.length() + 1 > MAX_SAVED_CHARS) return "";
            if (result.length() > 0) result.append('\n');
            result.append(id);
        }
        return result.toString();
    }

    private static List<String> decode(String encoded) {
        if (encoded.isEmpty() || encoded.length() > MAX_SAVED_CHARS) return Collections.emptyList();
        return Arrays.asList(encoded.split("\n"));
    }

    private static JSONObject state(String id, double seconds, double length, float rate,
            String mode, long updatedAt, boolean stopAfterTrack) throws JSONException {
        return new JSONObject().put("trackId", id).put("currentTime", seconds).put("duration", length)
            .put("rate", rate).put("mode", mode).put("updatedAt", updatedAt)
            .put("live", false).put("playing", false).put("stopAfterTrack", stopAfterTrack);
    }

    JSONObject snapshot() {
        try {
            List<String> queue, shuffled;
            JSONObject result;
            synchronized (this) {
                if (trackId.isEmpty()) return new JSONObject();
                result = state(trackId, position, duration, rate, mode, updatedAt, stopAfterTrack);
                queue = ids;
                shuffled = order;
            }
            return result.put("queue", new JSONArray(queue)).put("order", new JSONArray(shuffled));
        } catch (JSONException ignored) {
            return new JSONObject();
        }
    }

    static JSONObject restore(Context context) {
        SharedPreferences progress = context.getSharedPreferences(POSITION_PREFS, Context.MODE_PRIVATE);
        SharedPreferences queue = context.getSharedPreferences(QUEUE_PREFS, Context.MODE_PRIVATE);
        try {
            String id = progress.getString("trackId", "");
            if (!safeId(id)) return new JSONObject();
            String version = progress.getString("version", "");
            // A process kill between the two preference writes must not attach an old playlist.
            boolean matches = !version.isEmpty() && version.equals(queue.getString("version", ""));
            List<String> ids = matches ? decode(queue.getString("queue", "")) : Collections.emptyList();
            if (!ids.contains(id)) ids = Collections.emptyList();
            return state(id, progress.getLong("positionMs", 0) / 1000.0,
                progress.getLong("durationMs", 0) / 1000.0, progress.getFloat("rate", 1f),
                modeOf(progress.getString("mode", "")), progress.getLong("updatedAt", 0), false)
                .put("queue", new JSONArray(ids))
                .put("order", ids.isEmpty() ? new JSONArray() : new JSONArray(decode(queue.getString("order", ""))));
        } catch (ClassCastException | JSONException ignored) {
            return new JSONObject();
        }
    }
}
