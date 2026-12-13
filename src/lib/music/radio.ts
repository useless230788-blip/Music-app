import type { Song } from "@/lib/music/types";

/** How many recommended songs the auto-generated playlist holds. */
export const RADIO_SIZE = 50;

const norm = (v: string | undefined) =>
  (v || "")
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Same song, different upload (e.g. "Song" vs "Song (Official Audio)"). */
function sameSong(a: Song, b: Song): boolean {
  if (a.id === b.id) return true;
  if (a.altId && b.altId && a.altId === b.altId) return true;
  const ta = norm(a.title);
  const tb = norm(b.title);
  if (!ta || ta !== tb) return false;
  const aa = norm(a.primary_artists || a.singers || a.subtitle);
  const ab = norm(b.primary_artists || b.singers || b.subtitle);
  if (!aa || !ab) return true;
  return aa.includes(ab) || ab.includes(aa) || aa.split(" ")[0] === ab.split(" ")[0];
}

export interface RadioResult {
  tracks: Song[];
  source: string;
}

/**
 * Ask YouTube Music for the radio ("Up Next") of `seed`: the same list the
 * YT Music app builds when you press play on a song. Songs that don't have a
 * YouTube id yet are resolved by title + artist on the server.
 *
 * `exclude` lets callers drop songs that are already in the list (used when
 * topping the list up near its end). The seed itself is always removed.
 */
export async function fetchRadio(
  seed: Song,
  opts: { limit?: number; exclude?: Song[]; signal?: AbortSignal } = {},
): Promise<RadioResult> {
  const limit = opts.limit ?? RADIO_SIZE;
  const params = new URLSearchParams();
  // Ask for a few extra so de-duplication still leaves us with `limit`.
  params.set("limit", String(Math.min(100, limit + 10)));
  if (seed.altId) {
    params.set("videoId", seed.altId);
  }
  params.set("title", seed.title || "");
  params.set("artist", seed.primary_artists || seed.singers || seed.subtitle || "");

  const res = await fetch(`/api/radio?${params.toString()}`, { signal: opts.signal });
  if (!res.ok) throw new Error(`Radio request failed (${res.status})`);
  const data = await res.json();
  const raw: Song[] = Array.isArray(data.tracks) ? data.tracks : [];

  const blocked: Song[] = [seed, ...(opts.exclude || [])];
  const out: Song[] = [];
  for (const t of raw) {
    if (!t || !t.id) continue;
    if (blocked.some((b) => sameSong(b, t))) continue;
    if (out.some((o) => sameSong(o, t))) continue;
    out.push(t);
    if (out.length >= limit) break;
  }
  return { tracks: out, source: String(data.source || "ytmusic-radio") };
}
