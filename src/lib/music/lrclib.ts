/**
 * LRCLIB client — fetches synced (LRC) and plain lyrics from the public
 * LRCLIB service (https://lrclib.net). No API key required.
 *
 * LRCLIB returns lyrics in LRC format:
 *   [mm:ss.xx] line text
 * where mm = minutes, ss = seconds, xx = centiseconds. We parse this into
 * the same TimedLyricLineInput shape the rest of the app already uses so
 * the existing lyrics-sync code can highlight lines word-by-word.
 */

const LRCLIB_BASE = "https://lrclib.net/api";

export interface LrclibTimedLine {
  text: string;
  startMs: number;
  endMs: number;
}

export interface LrclibLyrics {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  plainLyrics: string;
  syncedLyrics: string | null;
  hasWordSync: boolean;
  lines: LrclibTimedLine[];
}

const LRCLIB_HEADERS: Record<string, string> = {
  "User-Agent": "EliteMusic/1.0 (https://github.com/elite-music)",
  Accept: "application/json",
};

/**
 * Parses an LRC string into timed lines. Supports the standard
 * `[mm:ss.xx]` and `[mm:ss]` timestamp formats. Multiple timestamps on
 * the same line (rare but valid LRC) each produce their own line entry.
 * Lines with no timestamp are attached to the previous timed line as a
 * continuation (or skipped if there's no previous line).
 */
export function parseLrc(lrc: string): LrclibTimedLine[] {
  if (!lrc) return [];
  const rawLines = lrc.split("\n");
  const out: LrclibTimedLine[] = [];

  for (const raw of rawLines) {
    const line = raw.trim();
    if (!line) continue;

    // Extract all leading [mm:ss.xx] timestamps.
    const tsRegex = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
    const timestamps: number[] = [];
    let m: RegExpExecArray | null;
    let lastIndex = 0;
    while ((m = tsRegex.exec(line)) !== null) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const fracStr = m[3] || "0";
      // Normalise fractional part to milliseconds.
      let frac: number;
      if (fracStr.length === 1) frac = parseInt(fracStr, 10) * 100;
      else if (fracStr.length === 2) frac = parseInt(fracStr, 10) * 10;
      else frac = parseInt(fracStr, 10);
      timestamps.push(min * 60_000 + sec * 1000 + frac);
      lastIndex = tsRegex.lastIndex;
    }

    const text = lastIndex > 0 ? line.slice(lastIndex).trim() : line;

    if (timestamps.length === 0) {
      // No timestamp — if there's text, append it to the previous line.
      if (text && out.length > 0) {
        out[out.length - 1].text += " " + text;
      }
      continue;
    }

    for (const ts of timestamps) {
      out.push({ text, startMs: ts, endMs: ts });
    }
  }

  // Sort by start time and fill in end times (each line ends when the next
  // one starts; the last line gets a generous 5-second tail).
  out.sort((a, b) => a.startMs - b.startMs);
  for (let i = 0; i < out.length; i++) {
    if (i < out.length - 1) {
      out[i].endMs = out[i + 1].startMs;
    } else {
      out[i].endMs = out[i].startMs + 5000;
    }
  }

  return out;
}

/**
 * Search LRCLIB for lyrics matching a track name + artist name.
 * Returns the best match (preferring entries with synced lyrics), or null.
 */
export async function searchLrclib(
  trackName: string,
  artistName?: string,
  albumName?: string,
  duration?: number,
): Promise<LrclibLyrics | null> {
  const params = new URLSearchParams();
  params.set("track_name", trackName);
  if (artistName) params.set("artist_name", artistName);
  if (albumName) params.set("album_name", albumName);

  try {
    const url = `${LRCLIB_BASE}/search?${params.toString()}`;
    const res = await fetch(url, { headers: LRCLIB_HEADERS });
    if (!res.ok) return null;
    const data = (await res.json()) as any[];
    if (!Array.isArray(data) || data.length === 0) return null;

    // Pick the best match:
    // 1. Prefer entries with syncedLyrics
    // 2. If duration is known, prefer entries whose duration is close
    // 3. Fall back to the first result
    const withSync = data.filter((d) => d.syncedLyrics);
    const pool = withSync.length > 0 ? withSync : data;

    if (duration && duration > 0) {
      const durationMs = duration * 1000;
      const close = pool
        .filter((d) => typeof d.duration === "number")
        .sort(
          (a, b) =>
            Math.abs(a.duration * 1000 - durationMs) -
            Math.abs(b.duration * 1000 - durationMs),
        );
      if (close.length > 0) {
        return normalizeLrclibEntry(close[0]);
      }
    }

    return normalizeLrclibEntry(pool[0]);
  } catch (err) {
    console.error("LRCLIB search error:", err);
    return null;
  }
}

/**
 * Get lyrics by LRCLIB's numeric ID. Used when we already know the ID
 * (e.g. cached from a previous search). Returns null if not found.
 */
export async function getLrclibById(id: number): Promise<LrclibLyrics | null> {
  try {
    const res = await fetch(`${LRCLIB_BASE}/get/${id}`, { headers: LRCLIB_HEADERS });
    if (!res.ok) return null;
    const data = await res.json();
    return normalizeLrclibEntry(data);
  } catch (err) {
    console.error("LRCLIB get-by-id error:", err);
    return null;
  }
}

function normalizeLrclibEntry(entry: any): LrclibLyrics | null {
  if (!entry || typeof entry !== "object") return null;
  const syncedLyrics = typeof entry.syncedLyrics === "string" ? entry.syncedLyrics : null;
  const plainLyrics = typeof entry.plainLyrics === "string" ? entry.plainLyrics : "";
  const lines = syncedLyrics ? parseLrc(syncedLyrics) : [];
  return {
    id: Number(entry.id) || 0,
    trackName: entry.trackName || "",
    artistName: entry.artistName || "",
    albumName: entry.albumName || "",
    duration: Number(entry.duration) || 0,
    plainLyrics,
    syncedLyrics,
    hasWordSync: Boolean(entry.hasWordSync),
    lines,
  };
}
