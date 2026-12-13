/**
 * Turns a lyrics API response into a line-by-line timeline that the player
 * can highlight/auto-scroll in sync with playback.
 *
 * Real per-line timestamps only come back for a subset of tracks (see
 * `altGetLyrics`'s `synced` flag). When they're not available this falls
 * back to spreading the lines evenly across the song's duration, which is
 * an approximation but still gives a karaoke-style highlight instead of a
 * flat wall of text.
 */

export interface TimedLyricLineInput {
  text: string;
  startMs: number;
  endMs: number;
}

export interface LyricsApiResponse {
  lyrics?: string;
  copyright?: string;
  synced?: boolean;
  lines?: TimedLyricLineInput[];
}

export interface SyncedLyricWord {
  text: string;
  start: number; // seconds
  end: number;   // seconds
}

export interface SyncedLyricLine {
  text: string;
  start: number; // seconds
  end: number;   // seconds
  words: SyncedLyricWord[];
}

const MIN_LINE_SECONDS = 1.5;

/**
 * Splits a line of text into words and distributes timing evenly across
 * the line's [start, end] range. Each word gets a proportional slice based
 * on its character count (longer words get slightly more time).
 */
function splitIntoWords(text: string, start: number, end: number): SyncedLyricWord[] {
  const parts = text.split(/(\s+)/); // keep whitespace as separate tokens
  const words = parts.filter((p) => p.length > 0);
  if (words.length === 0) return [];

  const lineDuration = Math.max(0.1, end - start);
  // Weight each word by its length (minimum 1 so single-char words still
  // get a visible slot). Whitespace tokens get a tiny weight.
  const weights = words.map((w) => (/^\s+$/.test(w) ? 0.3 : Math.max(1, w.length)));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  let cursor = start;
  return words.map((w, i) => {
    const wordDuration = (weights[i] / totalWeight) * lineDuration;
    const wordStart = cursor;
    const wordEnd = cursor + wordDuration;
    cursor = wordEnd;
    return { text: w, start: wordStart, end: wordEnd };
  });
}

/**
 * Parses an LRC-formatted string (from LRCLIB) into timed lines. Supports
 * the standard [mm:ss.xx] timestamp format. Returns null if the string
 * doesn't look like LRC (no timestamps found).
 */
function parseLrcString(lrc: string): TimedLyricLineInput[] | null {
  if (!lrc || !/\[\d{1,2}:\d{1,2}/.test(lrc)) return null;
  const out: TimedLyricLineInput[] = [];
  const lines = lrc.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const tsRegex = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
    const timestamps: number[] = [];
    let m: RegExpExecArray | null;
    let lastIndex = 0;
    while ((m = tsRegex.exec(trimmed)) !== null) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const fracStr = m[3] || "0";
      let frac: number;
      if (fracStr.length === 1) frac = parseInt(fracStr, 10) * 100;
      else if (fracStr.length === 2) frac = parseInt(fracStr, 10) * 10;
      else frac = parseInt(fracStr, 10);
      timestamps.push(min * 60000 + sec * 1000 + frac);
      lastIndex = tsRegex.lastIndex;
    }
    const text = lastIndex > 0 ? trimmed.slice(lastIndex).trim() : "";
    if (timestamps.length === 0) continue;
    for (const ts of timestamps) {
      out.push({ text, startMs: ts, endMs: ts });
    }
  }
  // Fill end times
  out.sort((a, b) => a.startMs - b.startMs);
  for (let i = 0; i < out.length; i++) {
    if (i < out.length - 1) out[i].endMs = out[i + 1].startMs;
    else out[i].endMs = out[i].startMs + 5000;
  }
  return out.length > 1 ? out : null;
}

/**
 * Builds the list of timed lines to render. Prefers real timestamps from
 * the API; otherwise estimates even spacing across `duration`.
 *
 * Each line is further split into words with sub-timing so the UI can do
 * karaoke-style progressive word highlighting within the active line.
 */
export function buildSyncedLyricLines(data: LyricsApiResponse | null, duration: number): {
  lines: SyncedLyricLine[];
  synced: boolean;
} {
  if (!data) return { lines: [], synced: false };

  // Path 1: pre-parsed timed lines from the API (YT Music alt-lyrics or
  // LRCLIB parsed on the server).
  if (data.synced && Array.isArray(data.lines) && data.lines.length > 1) {
    const rawLines = data.lines
      .filter((l) => l.text && l.text.trim())
      .map((l) => ({
        text: l.text.trim(),
        start: Math.max(0, l.startMs / 1000),
        end: Math.max(l.startMs / 1000, l.endMs / 1000),
      }));
    if (rawLines.length > 1) {
      const lines: SyncedLyricLine[] = rawLines.map((l) => ({
        ...l,
        words: splitIntoWords(l.text, l.start, l.end),
      }));
      return { lines, synced: true };
    }
  }

  // Path 2: the `lyrics` field is an LRC string (from LRCLIB) — parse it.
  if (data.lyrics && /\[\d{1,2}:\d{1,2}/.test(data.lyrics)) {
    const parsed = parseLrcString(data.lyrics);
    if (parsed && parsed.length > 1) {
      const rawLines = parsed
        .filter((l) => l.text && l.text.trim())
        .map((l) => ({
          text: l.text.trim(),
          start: Math.max(0, l.startMs / 1000),
          end: Math.max(l.startMs / 1000, l.endMs / 1000),
        }));
      if (rawLines.length > 1) {
        const lines: SyncedLyricLine[] = rawLines.map((l) => ({
          ...l,
          words: splitIntoWords(l.text, l.start, l.end),
        }));
        return { lines, synced: true };
      }
    }
  }

  const textLines = (data.lyrics || "")
    .split("\n")
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  if (textLines.length === 0) return { lines: [], synced: false };

  // Without real durations to work with, fall back to a fixed per-line
  // pace rather than dividing a zero/unknown duration by the line count.
  const totalSpan = duration && duration > 0 ? duration : textLines.length * 3;
  const perLine = Math.max(MIN_LINE_SECONDS, totalSpan / textLines.length);

  const lines: SyncedLyricLine[] = textLines.map((text, i) => {
    const start = i * perLine;
    const end = (i + 1) * perLine;
    return { text, start, end, words: splitIntoWords(text, start, end) };
  });

  return { lines, synced: false };
}

/**
 * Returns the index of the line active at `time`, or -1 before the first
 * line starts. Callers should clamp to the last line once playback passes
 * the final cue.
 */
export function findActiveLyricLineIndex(lines: SyncedLyricLine[], time: number): number {
  if (lines.length === 0) return -1;
  if (time < lines[0].start) return -1;

  // Linear scan is fine here — lyric line counts are small (tens, not
  // thousands) and this runs once per progress tick.
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if (time >= lines[i].start) active = i;
    else break;
  }
  return active;
}

/**
 * Returns the number of words in the given line that should be "active"
 * (bolded/highlighted) at the given time. Uses a smooth threshold: a word
 * becomes active when playback crosses its start time.
 */
export function getActiveWordCount(line: SyncedLyricLine, time: number): number {
  if (!line.words || line.words.length === 0) return 0;
  let count = 0;
  for (const word of line.words) {
    if (time >= word.start) count++;
    else break;
  }
  return count;
}
