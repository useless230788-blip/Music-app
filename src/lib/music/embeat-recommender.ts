import type { Song } from "@/lib/music/types";
import { detectSongGenre, fetchGenreAutoPlaylist } from "@/lib/music/genre-detector";

/**
 * YouTube Music watch-playlist recommendation engine.
 *
 * PRIMARY: Uses YouTube Music's native "Up Next" / radio feature via
 * `/api/watch-playlist/:videoId` — this is the same recommendation engine
 * YouTube Music itself uses when you press play on a song. It's powered
 * by Google's ML, trained on billions of listening sessions, and returns
 * a properly sequenced queue of related tracks.
 *
 * FALLBACK: For JioSaavn-sourced songs (which have no YouTube videoId),
 * uses the multi-channel recall approach (JioSaavn recommendations +
 * same-genre + same-artist + taste profile) as a secondary strategy.
 *
 * The personal taste profile (likes, history, skips, replays) is still
 * maintained and used to bias the fallback ranking, but for YouTube-sourced
 * songs the primary recommendation comes directly from YouTube Music.
 */

// ----------------------------------------------------------- types ----

type ChannelName = "similar" | "popular" | "sameArtist" | "relatedArtist" | "relatedTrack";

interface ChannelCandidate {
  song: Song;
  sources: ChannelName[];
  score: number;
}

interface SongStat {
  plays: number;
  completes: number;
  skips: number;
  replays: number;
  liked: boolean;
  lastPlayed: number;
}

interface TasteProfile {
  v: 1;
  artists: Record<string, number>;
  artistNames: Record<string, string>;
  genres: Record<string, number>;
  genreInfo: Record<string, { name: string; keywords: string }>;
  languages: Record<string, number>;
  eras: Record<string, number>;
  songs: Record<string, SongStat>;
  exploreIds: Record<string, number>;
  explore: { tried: number; hits: number };
  events: number;
  seeded: boolean;
  updatedAt: number;
}

// ----------------------------------------------------------- constants ----

const STORAGE_KEY = "elitemusic_taste_v1";
const SESSION_KEY = "elitemusic_session_v1";
const MAX_SONG_STATS = 600;

/**
 * Per-channel weights [top_of_channel, bottom_of_channel]. Candidates at
 * position 0 get the first value, candidates at the last position get the
 * second, and everything in between is linearly interpolated. These are
 * the same default weights Embeat uses in its `search_entry` constructor.
 */
const RECALL_WEIGHTS: Record<ChannelName, [number, number]> = {
  similar: [1.7, 1.0],
  popular: [1.0, 0.8],
  sameArtist: [1.9, 1.0],
  relatedArtist: [1.8, 1.0],
  relatedTrack: [2.0, 1.5],
};

/**
 * Diversity constraints — same as Embeat's defaults:
 * - sameArtistRatio: 15~20% of the final result can be by the same artist
 * - popularRatio: 10% of the final result can be "popular picks"
 */
const SAME_ARTIST_RATIO_RANGE: [number, number] = [0.15, 0.20];
const POPULAR_RATIO = 0.10;

// ----------------------------------------------------- taste profile ----

function emptyProfile(): TasteProfile {
  return {
    v: 1,
    artists: {},
    artistNames: {},
    genres: {},
    genreInfo: {},
    languages: {},
    eras: {},
    songs: {},
    exploreIds: {},
    explore: { tried: 0, hits: 0 },
    events: 0,
    seeded: false,
    updatedAt: Date.now(),
  };
}

let profileCache: TasteProfile | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function getProfile(): TasteProfile {
  if (profileCache) return profileCache;
  if (typeof window === "undefined") {
    profileCache = emptyProfile();
    return profileCache;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as TasteProfile;
      if (parsed && parsed.v === 1) {
        profileCache = parsed;
        return parsed;
      }
    }
  } catch {
    /* ignore */
  }
  profileCache = emptyProfile();
  return profileCache;
}

function saveNow() {
  if (typeof window === "undefined") return;
  const p = profileCache;
  if (!p) return;
  p.updatedAt = Date.now();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    /* quota — trim */
    const keys = Object.keys(p.songs);
    if (keys.length > MAX_SONG_STATS) {
      keys
        .sort((a, b) => (p.songs[a].lastPlayed || 0) - (p.songs[b].lastPlayed || 0))
        .slice(0, keys.length - MAX_SONG_STATS)
        .forEach((k) => delete p.songs[k]);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
      } catch {
        /* give up */
      }
    }
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveNow();
  }, 1500);
}

// Don't lose the last moments of listening data when the tab is hidden, the
// app is swiped away on mobile, or the page is closed before the debounce fires.
if (typeof window !== "undefined" && typeof document !== "undefined") {
  const flushTaste = () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    saveNow();
  };
  window.addEventListener("pagehide", flushTaste);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushTaste();
  });
}

// ----------------------------------------------------- feature helpers ----

function normKey(s: string): string {
  return s.toLowerCase().trim().replace(/\s+/g, " ");
}

function splitArtists(song: Song): { keys: string[]; names: string[] } {
  const raw = song.primary_artists || song.singers || song.subtitle || "";
  const parts = raw.split(/[,/&]|\s+feat\.?\s+|\s+ft\.?\s+/i).map((x) => x.trim()).filter(Boolean);
  const keys = new Set<string>();
  const names: string[] = [];
  for (const p of parts) {
    const k = normKey(p);
    if (k && !keys.has(k)) {
      keys.add(k);
      names.push(p);
    }
  }
  return { keys: [...keys], names };
}

// ----------------------------------------------------- recording API ----

export function recordPlayStart(song: Song): void {
  const p = getProfile();
  applySignal(p, song, 0.15);
  pushSession(song);
  scheduleSave();
}

export function recordComplete(song: Song): void {
  const p = getProfile();
  applySignal(p, song, 1.0);
  setSessionRatio(song.id, 1.0);
  scheduleSave();
}

export function recordSkip(
  song: Song,
  pos: number,
  duration: number,
  kind: "next" | "back" | "switch",
): void {
  if (kind === "back") return;
  const p = getProfile();
  const ratio = duration > 0 ? pos / duration : 0;
  const weight = ratio < 0.3 ? -1.2 : ratio < 0.7 ? -0.4 : 0;
  if (weight !== 0) applySignal(p, song, weight);
  setSessionRatio(song.id, ratio);
  scheduleSave();
}

export function recordReplay(song: Song): void {
  const p = getProfile();
  applySignal(p, song, 1.5);
  scheduleSave();
}

export function recordLike(song: Song, liked: boolean): void {
  const p = getProfile();
  applySignal(p, song, liked ? 3.0 : -2.5);
  scheduleSave();
}

export function seedFromLibrary(liked: Song[], history: Song[]): void {
  const p = getProfile();
  if (p.seeded) return;
  for (const s of liked) applySignal(p, s, 2.5);
  for (const s of history.slice(0, 30)) applySignal(p, s, 0.5);
  p.seeded = true;
  scheduleSave();
}

export function hasTasteData(): boolean {
  const p = getProfile();
  return p.events >= 3;
}

function applySignal(p: TasteProfile, song: Song, weight: number) {
  const { keys, names } = splitArtists(song);
  for (let i = 0; i < keys.length; i++) {
    p.artists[keys[i]] = (p.artists[keys[i]] || 0) + weight;
    p.artistNames[keys[i]] = names[i];
  }
  const genre = detectSongGenre(song);
  if (genre) {
    p.genres[genre.genreKey] = (p.genres[genre.genreKey] || 0) + weight;
    p.genreInfo[genre.genreKey] = { name: genre.name, keywords: genre.tag };
  }
  if (song.language) {
    p.languages[song.language] = (p.languages[song.language] || 0) + weight;
  }
  const year = song.year ? parseInt(song.year, 10) : 0;
  if (year > 1900) {
    const era = Math.floor(year / 5) * 5;
    p.eras[String(era)] = (p.eras[String(era)] || 0) + weight;
  }
  const stat = p.songs[song.id] || {
    plays: 0, completes: 0, skips: 0, replays: 0, liked: false, lastPlayed: 0,
  };
  stat.plays += 1;
  if (weight >= 1.0) stat.completes += 1;
  if (weight < -0.3) stat.skips += 1;
  if (weight >= 1.5) stat.replays += 1;
  if (weight >= 3.0) stat.liked = true;
  if (weight <= -2.5) stat.liked = false;
  stat.lastPlayed = Date.now();
  p.songs[song.id] = stat;
  p.events += 1;
}

// ----------------------------------------------------- session tracking ----

interface SessionEntry {
  id: string;
  artists: string[];
  genre: string;
  lang: string;
  ratio: number | null;
  at: number;
}

function getSession(): SessionEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as SessionEntry[]) : [];
  } catch {
    return [];
  }
}

function persistSession(s: SessionEntry[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

function pushSession(song: Song) {
  const s = getSession();
  const { keys } = splitArtists(song);
  const genre = detectSongGenre(song);
  s.unshift({
    id: song.id,
    artists: keys,
    genre: genre?.genreKey || "",
    lang: song.language || "",
    ratio: null,
    at: Date.now(),
  });
  persistSession(s.slice(0, 12));
}

function setSessionRatio(id: string, ratio: number) {
  const s = getSession();
  const entry = s.find((e) => e.id === id);
  if (entry) {
    entry.ratio = ratio;
    persistSession(s);
  }
}

// ----------------------------------------------------- candidate fetching ----

const fetchCache = new Map<string, { at: number; songs: Song[] }>();
const CACHE_TTL = 5 * 60 * 1000;

async function cachedJson(url: string, timeoutMs = 7000): Promise<Song[]> {
  const hit = fetchCache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.songs;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return [];
    const data = await res.json();
    const list = data?.results || data?.songs || [];
    const songs: Song[] = Array.isArray(list)
      ? list.filter(
          (x: Song) => x && x.id && x.title && (!x.type || x.type === "song"),
        )
      : [];
    fetchCache.set(url, { at: Date.now(), songs });
    return songs;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const recoUrl = (id: string) => `/api/recommendations/${encodeURIComponent(id)}`;
const searchUrl = (q: string, limit = 20) =>
  `/api/search?type=songs&limit=${limit}&q=${encodeURIComponent(q)}`;

function pickRandom<T>(arr: T[], n: number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
}

function topKeys(map: Record<string, number>, n: number, min = 0.5): string[] {
  return Object.entries(map)
    .filter(([, v]) => v >= min)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => k);
}

// ----------------------------------------------------- 5-channel recall ----

/**
 * Gathers candidates from all 5 Embeat recall channels in parallel.
 * Each channel returns up to `topK` songs. The channels are:
 *
 * 1. SIMILAR       — JioSaavn's /api/recommendations/:id (acoustic similarity)
 * 2. POPULAR       — same-genre popular songs via genre detector + search
 * 3. SAME_ARTIST   — other songs by the seed's artist
 * 4. RELATED_ARTIST — songs by artists the listener likes (proxy for similar artists)
 * 5. RELATED_TRACK  — recommendations from the listener's favourite songs (co-occurrence)
 */
async function gatherChannels(
  seed: Song | null,
  excludeIds: string[],
  topK: number,
): Promise<Record<ChannelName, Song[]>> {
  const p = getProfile();
  const exclude = new Set(excludeIds);
  const isAltId = (id: string) => String(id).startsWith("alt_");

  const filterExcluded = (songs: Song[]) =>
    songs.filter((s) => s && s.id && !exclude.has(s.id));

  // Channel 1: SIMILAR — acoustic similarity from JioSaavn
  const similarPromise: Promise<Song[]> = (async () => {
    if (!seed || isAltId(seed.id)) return [];
    return filterExcluded(await cachedJson(recoUrl(seed.id)));
  })();

  // Channel 2: POPULAR — same-genre popular songs
  const popularPromise: Promise<Song[]> = (async () => {
    if (!seed) return [];
    try {
      const genreSongs = await fetchGenreAutoPlaylist(seed, excludeIds);
      return filterExcluded(genreSongs).slice(0, topK);
    } catch {
      return [];
    }
  })();

  // Channel 3: SAME_ARTIST — other songs by the seed's artist
  const sameArtistPromise: Promise<Song[]> = (async () => {
    if (!seed) return [];
    const { names } = splitArtists(seed);
    if (!names[0]) return [];
    const songs = await cachedJson(searchUrl(`${names[0]} songs`, topK));
    return filterExcluded(songs).slice(0, topK);
  })();

  // Channel 4: RELATED_ARTIST — songs by the listener's favourite artists
  // (proxy for "similar artists" — Embeat uses Spotify's related artist graph,
  //  we use the listener's top artists as a proxy)
  const relatedArtistPromise: Promise<Song[]> = (async () => {
    const topArtists = topKeys(p.artists, 6, 1)
      .filter((k) => p.artistNames[k])
      .sort(() => Math.random() - 0.5)
      .slice(0, 2);
    const results: Song[] = [];
    await Promise.allSettled(
      topArtists.map(async (k) => {
        const songs = await cachedJson(searchUrl(`${p.artistNames[k]} songs`, topK));
        results.push(...filterExcluded(songs));
      }),
    );
    return pickRandom(results, topK);
  })();

  // Channel 5: RELATED_TRACK — co-occurrence from favourite songs
  // Embeat uses Track2Vec for this; we use JioSaavn's recommendations for
  // the listener's most-played/liked songs as a co-occurrence signal.
  const relatedTrackPromise: Promise<Song[]> = (async () => {
    const favSongs = Object.entries(p.songs)
      .filter(([id, s]) => !isAltId(id) && (s.liked || s.replays > 0 || s.completes >= 2))
      .map(([id]) => id)
      .filter((id) => id !== seed?.id);
    const seeds = pickRandom(favSongs, 2);
    const results: Song[] = [];
    await Promise.allSettled(
      seeds.map(async (id) => {
        const songs = await cachedJson(recoUrl(id));
        results.push(...filterExcluded(songs));
      }),
    );
    return pickRandom(results, topK);
  })();

  const [similar, popular, sameArtist, relatedArtist, relatedTrack] = await Promise.all([
    similarPromise,
    popularPromise,
    sameArtistPromise,
    relatedArtistPromise,
    relatedTrackPromise,
  ]);

  return { similar, popular, sameArtist, relatedArtist, relatedTrack };
}

// ----------------------------------------------------- merge by score ----

/**
 * Port of Embeat's `merge_result_by_score`. Assigns each candidate a
 * position-interpolated score within its channel, sums scores across
 * channels, then applies diversity constraints (same-artist ratio cap,
 * popular ratio cap) before returning the top-K.
 */
function mergeResultByScore(
  seed: Song | null,
  channels: Record<ChannelName, Song[]>,
  topK: number,
): Song[] {
  const excludeId = seed?.id || "";
  const seedArtistKeys = seed ? splitArtists(seed).keys : [];
  const seedArtistName = seed ? (splitArtists(seed).names[0] || "").toLowerCase() : "";

  // Step 1: Build a score map — sum scores across channels.
  const scoreMap = new Map<string, { song: Song; score: number; sources: ChannelName[] }>();

  const remap = (
    index: number,
    total: number,
    [start, end]: [number, number],
  ): number => {
    if (total <= 1) return start;
    const ratio = index / (total - 1);
    const value = start + ratio * (end - start);
    return Math.round(Math.max(Math.min(start, end), Math.min(value, Math.max(start, end))) * 1000) / 1000;
  };

  (Object.keys(channels) as ChannelName[]).forEach((channel) => {
    const items = channels[channel];
    const weights = RECALL_WEIGHTS[channel];
    items.forEach((song, index) => {
      if (!song || !song.id || song.id === excludeId) return;
      const score = remap(index, items.length, weights);
      const existing = scoreMap.get(song.id);
      if (existing) {
        existing.score += score;
        if (!existing.sources.includes(channel)) existing.sources.push(channel);
      } else {
        scoreMap.set(song.id, { song, score, sources: [channel] });
      }
    });
  });

  // Step 2: Sort by blended score (descending).
  const sorted = [...scoreMap.values()].sort((a, b) => b.score - a.score);

  // Step 3: Apply diversity constraints.
  // - Cap same-artist ratio (so one artist doesn't dominate)
  // - Cap "popular" channel picks
  const maxSameArtist = Math.max(1, Math.round(topK * randomInRange(SAME_ARTIST_RATIO_RANGE)));
  const maxPayloadArtist = Math.max(1, Math.round(topK * SAME_ARTIST_RATIO_RANGE[0]));
  const popularLen = Math.max(0, Math.min(Math.round(topK * POPULAR_RATIO), channels.popular.length));
  let popularCount = 0;
  let sameArtistCount = 0;
  const artistCounts = new Map<string, number>();
  const seenTrackNames = new Set<string>();
  const result: Song[] = [];

  for (const candidate of sorted) {
    if (result.length >= topK) break;
    const song = candidate.song;
    const trackName = song.title.toLowerCase().split(" (")[0].split(" - ")[0].trim();
    if (seenTrackNames.has(trackName) || trackName === seedArtistName) continue;

    const artistKeys = splitArtists(song).keys;
    const isSeedArtist = artistKeys.some((k) => seedArtistKeys.includes(k));

    if (isSeedArtist) {
      if (sameArtistCount >= maxSameArtist) continue;
      sameArtistCount++;
    } else {
      const firstArtist = artistKeys[0] || "";
      const count = artistCounts.get(firstArtist) || 0;
      if (count >= maxPayloadArtist) continue;
      artistCounts.set(firstArtist, count + 1);
    }

    if (candidate.sources.includes("popular")) {
      if (popularCount >= popularLen) continue;
      popularCount++;
    }

    seenTrackNames.add(trackName);
    result.push(song);
  }

  return result;
}

function randomInRange([min, max]: [number, number]): number {
  return min + Math.random() * (max - min);
}

// ----------------------------------------------------- final adjacent separation ----

function separateAdjacent(list: Song[], seedArtists: string[]): Song[] {
  const out = [...list];
  const clashes = () => {
    let n = 0;
    for (let i = 0; i < out.length; i++) {
      const prev = i === 0 ? seedArtists : splitArtists(out[i - 1]).keys;
      if (splitArtists(out[i]).keys.some((x) => prev.includes(x))) n++;
    }
    return n;
  };
  let current = clashes();
  for (let pass = 0; pass < 20 && current > 0; pass++) {
    let improved = false;
    for (let i = 0; i < out.length && !improved; i++) {
      for (let j = i + 1; j < out.length && !improved; j++) {
        [out[i], out[j]] = [out[j], out[i]];
        const c = clashes();
        if (c < current) {
          current = c;
          improved = true;
        } else {
          [out[i], out[j]] = [out[j], out[i]];
        }
      }
    }
    if (!improved) break;
  }
  return out;
}

// ----------------------------------------------------- public API ----

/**
 * YouTube Music watch-playlist autoplay: the next `n` songs to play after
 * `seed`.
 *
 * PRIMARY: If the seed is a YouTube-sourced song (has altId), fetch
 * YouTube Music's native "Up Next" radio playlist via
 * `/api/watch-playlist/:videoId`. This is Google's own recommendation
 * — the same queue YouTube Music itself builds when you press play.
 *
 * FALLBACK: For JioSaavn-sourced songs (no altId), or if YouTube Music
 * returns nothing, use the multi-channel recall + weighted merge approach
 * as a secondary strategy.
 *
 * Returns [] when nothing useful could be found.
 */
export async function getAutoplaySongs(
  seed: Song | null,
  excludeIds: string[] = [],
  n = 10,
): Promise<Song[]> {
  if (!seed) return [];
  const exclude = new Set(excludeIds);

  // --- PRIMARY: YouTube Music watch playlist ---
  // For YouTube-sourced songs, use YouTube Music's own recommendation
  // engine. This returns the "Up Next" queue — exactly what YouTube Music
  // itself would play after this song.
  if (seed.altId) {
    try {
      const res = await fetch(
        `/api/watch-playlist/${encodeURIComponent(seed.altId)}?limit=50`,
      );
      if (res.ok) {
        const data = await res.json();
        const tracks: Song[] = Array.isArray(data.tracks) ? data.tracks : [];
        // Filter out the seed itself + any excluded ids, then take n.
        const filtered = tracks.filter(
          (s) => s && s.id && s.id !== seed.id && !exclude.has(s.id),
        );
        if (filtered.length >= Math.min(n, 3)) {
          // YouTube Music already sequences these optimally — just take
          // them in order, with a light adjacent-artist separation pass.
          const seedArtists = splitArtists(seed).keys;
          return separateAdjacent(filtered.slice(0, n), seedArtists);
        }
      }
    } catch (err) {
      console.warn("YouTube Music watch playlist failed, falling back:", err);
    }
  }

  // --- FALLBACK: multi-channel recall + weighted merge ---
  // Used for JioSaavn-sourced songs (no YouTube videoId) or when
  // YouTube Music returns nothing.
  try {
    const channels = await gatherChannels(seed, excludeIds, Math.max(n * 2, 20));
    const merged = mergeResultByScore(seed, channels, n);
    const seedArtists = splitArtists(seed).keys;
    return separateAdjacent(merged, seedArtists);
  } catch (err) {
    console.warn("Fallback autoplay failed:", err);
    return [];
  }
}

/**
 * Re-rank an existing list of songs by Embeat's weighted scoring.
 * Used for the genre auto-playlist re-ranking (same use case as before).
 */
export function rankSongsForUser(songs: Song[], seed: Song | null): Song[] {
  if (!songs.length) return songs;
  try {
    // Treat the input list as the "similar" channel with high weight,
    // and re-rank by position-interpolated score.
    const channels: Record<ChannelName, Song[]> = {
      similar: songs,
      popular: [],
      sameArtist: [],
      relatedArtist: [],
      relatedTrack: [],
    };
    const merged = mergeResultByScore(seed, channels, songs.length);
    // keep anything the selector dropped (e.g. seed id) at the end
    const ids = new Set(merged.map((s) => s.id));
    return [...merged, ...songs.filter((s) => !ids.has(s.id))];
  } catch {
    return songs;
  }
}

// ----------------------------------------------------- home feed (optional) ----

export interface FeedSection {
  id: string;
  title: string;
  subtitle: string;
  kind: "picks" | "artist" | "language" | "genre" | "discover" | "repeat";
  songs: Song[];
}

/**
 * Personalised home feed. Uses YouTube Music's watch playlist for the
 * "Made for You" section (when the seed is YouTube-sourced), and falls
 * back to the multi-channel approach for JioSaavn-sourced seeds.
 */
export async function buildHomeFeed(liked: Song[], history: Song[]): Promise<FeedSection[]> {
  seedFromLibrary(liked, history);
  const p = getProfile();
  if (p.events < 3 && !liked.length && !history.length) return [];

  const seed = history[0] || liked[0] || null;
  if (!seed) return [];

  // --- PRIMARY: YouTube Music watch playlist ---
  let picks: Song[] = [];
  let channels: Record<ChannelName, Song[]> | null = null;

  if (seed.altId) {
    try {
      const res = await fetch(
        `/api/watch-playlist/${encodeURIComponent(seed.altId)}?limit=50`,
      );
      if (res.ok) {
        const data = await res.json();
        const tracks: Song[] = Array.isArray(data.tracks) ? data.tracks : [];
        picks = tracks.filter((s) => s && s.id && s.id !== seed.id).slice(0, 12);
      }
    } catch {
      /* fall through to multi-channel */
    }
  }

  // --- FALLBACK: multi-channel recall ---
  if (picks.length < 4) {
    channels = await gatherChannels(seed, [], 24);
    picks = mergeResultByScore(seed, channels, 12);
  }
  if (picks.length < 4) return [];

  const sections: FeedSection[] = [];
  const used = new Set<string>();
  picks.forEach((s) => used.add(s.id));

  sections.push({
    id: "made-for-you",
    kind: "picks",
    title: "Made for You",
    subtitle: seed.altId
      ? "YouTube Music radio • based on what you just played"
      : "Multi-channel recall • picked from what you play, like and replay",
    songs: picks,
  });

  // Because you listen to <artist>
  const topArtist = topKeys(p.artists, 1, 1)[0];
  if (topArtist && p.artistNames[topArtist]) {
    const pool = channels
      ? channels.sameArtist.filter((s) => !used.has(s.id))
      : picks.filter((s) => splitArtists(s).keys.includes(topArtist));
    if (pool.length >= 4) {
      const artistSongs = pool.slice(0, 8);
      artistSongs.forEach((s) => used.add(s.id));
      sections.push({
        id: "because-artist",
        kind: "artist",
        title: `More from ${p.artistNames[topArtist]}`,
        subtitle: "Same-artist recall channel",
        songs: artistSongs,
      });
    }
  }

  // Top genre mix
  const topGenre = topKeys(p.genres, 1, 1.5)[0];
  if (topGenre && p.genreInfo[topGenre] && channels) {
    const pool = channels.popular.filter((s) => !used.has(s.id));
    if (pool.length >= 4) {
      const genreSongs = pool.slice(0, 8);
      genreSongs.forEach((s) => used.add(s.id));
      sections.push({
        id: "top-genre",
        kind: "genre",
        title: `${p.genreInfo[topGenre].name} Mix`,
        subtitle: "Same-genre popular recall channel",
        songs: genreSongs,
      });
    }
  }

  return sections;
}
