/**
 * Secondary catalog client.
 *
 * Talks to a public, unauthenticated "InnerTube" style search/browse endpoint the
 * same way the reference open-source client (ytmusicapi) does: a signed-out
 * WEB_REMIX client context, no cookies, no OAuth. This only reads public catalog
 * data (search results) - the same kind of request a browser makes when the site
 * is opened while signed out.
 *
 * Everything returned from here is normalized into this app's own Song/Album/
 * Artist/Playlist shape (see ./types) before it ever reaches a component, and the
 * name of the upstream service is intentionally never surfaced in the UI.
 */

const API_DOMAIN = "https://music.youtube.com";
const BASE_API = `${API_DOMAIN}/youtubei/v1/`;
const API_KEY = "AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:88.0) Gecko/20100101 Firefox/88.0";

// Fixed, well-known "songs only" search filter param (equivalent to
// filter="songs" in the reference client's search params builder).
const SONGS_FILTER_PARAM = "EgWKAQIIAWoMEA4QChADEAQQCRAF";

function buildContext() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return {
    context: {
      client: {
        clientName: "WEB_REMIX",
        clientVersion: `1.${y}${m}${d}.01.00`,
        hl: "en",
      },
      user: {},
    },
  };
}

type VisitorCache = { id: string; at: number };
let visitorCache: VisitorCache | null = null;
const VISITOR_TTL_MS = 6 * 60 * 60 * 1000;

async function getVisitorId(): Promise<string> {
  if (visitorCache && Date.now() - visitorCache.at < VISITOR_TTL_MS) {
    return visitorCache.id;
  }
  try {
    const res = await fetch(API_DOMAIN, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
    });
    const html = await res.text();
    const match = html.match(/ytcfg\.set\s*\(\s*({.+?})\s*\)\s*;/);
    let id = "";
    if (match) {
      const cfg = JSON.parse(match[1]);
      id = cfg.VISITOR_DATA || "";
    }
    visitorCache = { id, at: Date.now() };
    return id;
  } catch {
    return "";
  }
}

async function altFetch(endpoint: string, body: Record<string, unknown>): Promise<any> {
  return altFetchWithClient(endpoint, body, "WEB_REMIX");
}

/**
 * Same as altFetch but lets the caller pick the InnerTube client context.
 * - "WEB_REMIX"  → YT Music (music.youtube.com). Used for all searches and
 *                  most browse/next calls. Default for backward compat.
 * - "WEB"        → regular YouTube (www.youtube.com). Needed as a fallback
 *                  for /next on radio mixes in some deployment environments
 *                  where YT Music returns an empty panel.
 *
 * The API key, visitor id, and origin change with the client. We keep using
 * the YT Music API key for both because InnerTube accepts it for both
 * client contexts (it's a generic public key, not a per-app secret).
 */
async function altFetchWithClient(
  endpoint: string,
  body: Record<string, unknown>,
  clientName: "WEB_REMIX" | "WEB",
  extraQuery = "",
): Promise<any> {
  const visitorId = await getVisitorId();
  const origin = clientName === "WEB" ? "https://www.youtube.com" : API_DOMAIN;
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: "*/*",
    "Content-Type": "application/json",
    Origin: origin,
  };
  if (visitorId) headers["X-Goog-Visitor-Id"] = visitorId;

  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const clientVersion =
    clientName === "WEB" ? `2.${y}${m}${d}.01.00` : `1.${y}${m}${d}.01.00`;
  const ctx = {
    context: {
      client: { clientName, clientVersion, hl: "en", gl: "US" },
      user: {},
    },
  };

  const res = await fetch(`${BASE_API}${endpoint}?alt=json&key=${API_KEY}${extraQuery}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...body, ...ctx }),
    // Only used server-side; behaves like a signed-out browser session.
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Catalog request failed: HTTP ${res.status}`);
  }
  return res.json();
}

// --- Minimal JSON navigation helpers (mirrors the reference client's `nav`) ---

function nav(root: any, path: (string | number)[], noThrow = true): any {
  let cur = root;
  for (const key of path) {
    if (cur == null) return noThrow ? null : undefined;
    cur = cur[key as any];
  }
  return cur === undefined ? null : cur;
}

function getFlexColumn(item: any, index: number): any | null {
  const col = item?.flexColumns?.[index]?.musicResponsiveListItemFlexColumnRenderer;
  if (!col || !col.text || !Array.isArray(col.text.runs)) return null;
  return col;
}

function parseDurationToSeconds(text: string | null | undefined): number {
  if (!text) return 0;
  const parts = text.trim().split(":");
  if (parts.some((p) => !/^\d+$/.test(p))) return 0;
  const multipliers = [1, 60, 3600];
  let seconds = 0;
  const rev = [...parts].reverse();
  for (let i = 0; i < rev.length; i++) {
    seconds += Number(rev[i]) * (multipliers[i] || 0);
  }
  return seconds;
}

interface ParsedRun {
  artists: { name: string; id: string | null }[];
  album: { name: string; id: string | null } | null;
  duration: string | null;
  durationSeconds: number;
}

function parseSongRuns(runs: any[]): ParsedRun {
  const result: ParsedRun = { artists: [], album: null, duration: null, durationSeconds: 0 };
  if (!Array.isArray(runs)) return result;

  // Drop a leading unlinked "type" run (e.g. "Song") followed by " • ".
  if (
    runs.length > 2 &&
    !runs[0]?.navigationEndpoint &&
    runs[1]?.text === " • " &&
    typeof runs[0]?.text === "string" &&
    !/^\d+:\d+/.test(runs[0].text)
  ) {
    runs = runs.slice(2);
  }

  for (let i = 0; i < runs.length; i += 2) {
    const run = runs[i];
    if (!run) continue;
    const text = run.text ?? "";
    const browseId = nav(run, ["navigationEndpoint", "browseEndpoint", "browseId"]);

    if (browseId) {
      if (String(browseId).startsWith("MPRE") || String(browseId).includes("release_detail")) {
        result.album = { name: text, id: browseId };
      } else {
        result.artists.push({ name: text, id: browseId });
      }
    } else if (/^(\d+:)*\d+:\d+$/.test(text)) {
      result.duration = text;
      result.durationSeconds = parseDurationToSeconds(text);
    } else if (/^\d{4}$/.test(text)) {
      // release year - ignored for song rows
    } else if (text) {
      result.artists.push({ name: text, id: null });
    }
  }

  return result;
}

export interface AltSong {
  externalId: string;
  title: string;
  artists: string;
  album: string;
  albumId: string;
  durationSeconds: number;
  thumbnail: string;
  explicit: boolean;
}

function bestThumbnail(item: any): string {
  const thumbs =
    nav(item, ["thumbnail", "musicThumbnailRenderer", "thumbnail", "thumbnails"]) ||
    nav(item, ["thumbnailRenderer", "musicThumbnailRenderer", "thumbnail", "thumbnails"]);
  if (!Array.isArray(thumbs) || thumbs.length === 0) return "";
  const largest = thumbs[thumbs.length - 1];
  return largest?.url || "";
}

function isExplicit(item: any): boolean {
  const label = nav(item, [
    "badges",
    0,
    "musicInlineBadgeRenderer",
    "accessibilityData",
    "accessibilityData",
    "label",
  ]);
  return typeof label === "string" && /explicit/i.test(label);
}

function parseSongItem(item: any): AltSong | null {
  const col0 = getFlexColumn(item, 0);
  const title = col0?.text?.runs?.[0]?.text;
  if (!title) return null;

  const videoId = nav(item, [
    "overlay",
    "musicItemThumbnailOverlayRenderer",
    "content",
    "musicPlayButtonRenderer",
    "playNavigationEndpoint",
    "watchEndpoint",
    "videoId",
  ]);
  if (!videoId) return null;

  const col1 = getFlexColumn(item, 1);
  const col2 = getFlexColumn(item, 2);
  let runs: any[] = col1?.text?.runs ? [...col1.text.runs] : [];
  if (col2?.text?.runs) {
    runs = [...runs, { text: "" }, ...col2.text.runs];
  }
  const info = parseSongRuns(runs);

  return {
    externalId: videoId,
    title,
    artists: info.artists.map((a) => a.name).join(", "),
    album: info.album?.name || "",
    albumId: info.album?.id || "",
    durationSeconds: info.durationSeconds,
    thumbnail: bestThumbnail(item),
    explicit: isExplicit(item),
  };
}

function walkShelvesForSongs(root: any): AltSong[] {
  const out: AltSong[] = [];
  let sections: any[] = [];

  const contents = root?.contents;
  if (contents?.tabbedSearchResultsRenderer) {
    const tabs = contents.tabbedSearchResultsRenderer.tabs;
    sections =
      nav(tabs, [0, "tabRenderer", "content", "sectionListRenderer", "contents"]) || [];
  } else if (contents?.sectionListRenderer) {
    sections = contents.sectionListRenderer.contents || [];
  }

  for (const section of sections) {
    const shelfItems =
      section?.musicShelfRenderer?.contents || section?.itemSectionRenderer?.contents;
    if (!Array.isArray(shelfItems)) continue;
    for (const wrapper of shelfItems) {
      const item = wrapper?.musicResponsiveListItemRenderer;
      if (!item) continue;
      const parsed = parseSongItem(item);
      if (parsed) out.push(parsed);
    }
  }

  return out;
}

/**
 * Search the secondary catalog for songs matching a query.
 * Returns a plain list of normalized song records - never throws, resolves to
 * [] on any upstream failure so callers can treat it as "no extra results".
 */
export async function altSearchSongs(query: string, limit = 20): Promise<AltSong[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  try {
    const data = await altFetch("search", { query: trimmed, params: SONGS_FILTER_PARAM });
    const songs = walkShelvesForSongs(data);
    return songs.slice(0, limit);
  } catch (err) {
    console.error("Secondary catalog search error:", err);
    return [];
  }
}

/**
 * Normalizes a secondary-catalog song into this app's own Song shape.
 * `media_url`/`stream_qualities` get a non-fetchable sentinel so the player
 * layer knows to route playback through the alternate engine instead of the
 * regular `<audio>` element, and so the client never tries to re-resolve it
 * through `/api/song/:id` (which only knows the primary catalog).
 */
export function toAppSong(song: AltSong) {
  const sentinel = `alt:${song.externalId}`;
  return {
    id: `alt_${song.externalId}`,
    title: song.title || "Unknown track",
    subtitle: song.artists,
    type: "song" as const,
    image: song.thumbnail,
    album: song.album,
    album_id: song.albumId,
    duration: song.durationSeconds,
    year: "",
    language: "",
    label: "",
    singers: song.artists,
    primary_artists: song.artists,
    featured_artists: "",
    music_directors: "",
    // Lyrics for secondary-catalog songs are resolved lazily through the
    // song's own id (see altGetLyrics) rather than a separate lyrics_id.
    has_lyrics: true,
    media_url: sentinel,
    stream_qualities: [{ quality: "320kbps", bitrate: 320, url: sentinel }],
    explicit: song.explicit,
    altId: song.externalId,
  };
}

/**
 * Resolves a single secondary-catalog song by its external (video) id. Used
 * to open a shared song link in a fresh tab, where there's no prior search
 * result to pull the metadata from.
 */
export async function altGetSongById(videoId: string): Promise<AltSong | null> {
  if (!videoId) return null;
  try {
    const data = await altFetch("player", { videoId });
    const details = data?.videoDetails;
    if (!details || details.videoId !== videoId) return null;

    const thumbs = details?.thumbnail?.thumbnails;
    const thumbnail = Array.isArray(thumbs) && thumbs.length ? thumbs[thumbs.length - 1]?.url || "" : "";

    return {
      externalId: videoId,
      title: details.title || "Unknown track",
      artists: details.author || "",
      album: "",
      albumId: "",
      durationSeconds: Number(details.lengthSeconds) || 0,
      thumbnail,
      explicit: false,
    };
  } catch (err) {
    console.error("Secondary catalog song lookup error:", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Albums — powers the "Albums" section on the search page from the same
// catalog as songs, instead of the primary (JioSaavn) source.
// ---------------------------------------------------------------------------

export interface AltAlbum {
  browseId: string;
  title: string;
  artists: string;
  year: string;
  thumbnail: string;
}

function parseAlbumItem(item: any): AltAlbum | null {
  const title = nav(item, ["title", "runs", 0, "text"]);
  const browseId =
    nav(item, ["navigationEndpoint", "browseEndpoint", "browseId"]) ||
    nav(item, [
      "overlay",
      "musicItemThumbnailOverlayRenderer",
      "content",
      "musicPlayButtonRenderer",
      "playNavigationEndpoint",
      "watchPlaylistEndpoint",
      "playlistId",
    ]);
  if (!title || !browseId) return null;

  const subtitleRuns: any[] = nav(item, ["subtitle", "runs"]) || [];
  const parts = subtitleRuns
    .map((r: any) => (typeof r?.text === "string" ? r.text.trim() : ""))
    .filter((t: string) => t && t !== "•");
  const filtered = parts.filter((t: string) => !/^(album|single|ep)$/i.test(t));
  const year = filtered.find((t: string) => /^\d{4}$/.test(t)) || "";
  const artists = filtered.filter((t: string) => !/^\d{4}$/.test(t)).join(", ");

  return {
    browseId: String(browseId),
    title,
    artists,
    year,
    thumbnail: bestThumbnail(item),
  };
}

function walkShelvesForAlbums(root: any): AltAlbum[] {
  const out: AltAlbum[] = [];
  let sections: any[] = [];

  const contents = root?.contents;
  if (contents?.tabbedSearchResultsRenderer) {
    const tabs = contents.tabbedSearchResultsRenderer.tabs;
    sections =
      nav(tabs, [0, "tabRenderer", "content", "sectionListRenderer", "contents"]) || [];
  } else if (contents?.sectionListRenderer) {
    sections = contents.sectionListRenderer.contents || [];
  }

  for (const section of sections) {
    const shelf = section?.musicShelfRenderer || section?.musicCardShelfRenderer;
    const shelfTitle = String(
      nav(shelf, ["title", "runs", 0, "text"]) || nav(shelf, ["header", "musicCardShelfHeaderBasicRenderer", "title", "runs", 0, "text"]) || "",
    ).trim();
    if (!/^albums?$/i.test(shelfTitle)) continue;
    const items = shelf?.contents || [];
    for (const wrapper of items) {
      const item = wrapper?.musicTwoRowItemRenderer || wrapper?.musicResponsiveListItemRenderer;
      if (!item) continue;
      const parsed = parseAlbumItem(item);
      if (parsed) out.push(parsed);
    }
  }

  return out;
}

/**
 * Search the secondary catalog for albums matching a query. Best-effort:
 * an unfiltered search only surfaces an "Albums" shelf when the catalog has
 * strong album matches, so this can legitimately return [].
 */
export async function altSearchAlbums(query: string, limit = 12): Promise<AltAlbum[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  try {
    const data = await altFetch("search", { query: trimmed });
    const albums = walkShelvesForAlbums(data);
    return albums.slice(0, limit);
  } catch (err) {
    console.error("Secondary catalog album search error:", err);
    return [];
  }
}

export function toAppAlbum(album: AltAlbum) {
  return {
    id: `alt_${album.browseId}`,
    title: album.title || "Unknown album",
    subtitle: album.artists,
    type: "album" as const,
    image: album.thumbnail,
    language: "",
    year: album.year,
    play_count: 0,
    explicit: false,
    primary_artists: album.artists,
    song_count: 0,
    perma_url: "",
    songs: [] as ReturnType<typeof toAppSong>[],
  };
}

/**
 * Fetches full album details (tracklist included) for an album that was
 * sourced from the secondary catalog.
 */
export async function altGetAlbum(browseId: string) {
  try {
    const data = await altFetch("browse", { browseId });
    const header =
      nav(data, [
        "contents",
        "twoColumnBrowseResultsRenderer",
        "tabs",
        0,
        "tabRenderer",
        "content",
        "sectionListRenderer",
        "contents",
        0,
        "musicResponsiveHeaderRenderer",
      ]) ||
      nav(data, [
        "contents",
        "twoColumnBrowseResultsRenderer",
        "tabs",
        0,
        "tabRenderer",
        "content",
        "sectionListRenderer",
        "contents",
        0,
        "musicDetailHeaderRenderer",
      ]);

    const title = nav(header, ["title", "runs", 0, "text"]) || "";
    const straplineRuns: any[] = nav(header, ["straplineTextOne", "runs"]) || [];
    const subtitleRuns: any[] = nav(header, ["subtitle", "runs"]) || [];
    const artists = (straplineRuns.length ? straplineRuns : subtitleRuns)
      .map((r: any) => r?.text)
      .filter((t: string) => t && t !== " • " && !/^album$/i.test(String(t).trim()))
      .join(", ");
    const yearMatch = subtitleRuns.map((r: any) => r?.text || "").find((t: string) => /^\d{4}$/.test(t.trim()));
    const thumbs =
      nav(header, ["thumbnail", "musicThumbnailRenderer", "thumbnail", "thumbnails"]) ||
      nav(header, ["thumbnail", "croppedSquareThumbnailRenderer", "thumbnail", "thumbnails"]) ||
      [];
    const image = Array.isArray(thumbs) && thumbs.length ? thumbs[thumbs.length - 1]?.url || "" : "";

    const trackSections =
      nav(data, [
        "contents",
        "twoColumnBrowseResultsRenderer",
        "secondaryContents",
        "sectionListRenderer",
        "contents",
      ]) || [];
    const shelfItems =
      trackSections.flatMap((s: any) => s?.musicShelfRenderer?.contents || s?.musicPlaylistShelfRenderer?.contents || []) || [];

    const songs = shelfItems
      .map((wrapper: any) => {
        const item = wrapper?.musicResponsiveListItemRenderer;
        if (!item) return null;
        const parsed = parseSongItem(item);
        if (!parsed) return null;
        if (!parsed.album) parsed.album = title;
        if (!parsed.thumbnail) parsed.thumbnail = image;
        return toAppSong(parsed);
      })
      .filter(Boolean);

    if (!title && songs.length === 0) return null;

    return {
      id: `alt_${browseId}`,
      title: title || "Unknown album",
      subtitle: artists,
      type: "album" as const,
      image,
      language: "",
      year: yearMatch || "",
      play_count: 0,
      explicit: false,
      primary_artists: artists,
      song_count: songs.length,
      perma_url: "",
      songs,
    };
  } catch (err) {
    console.error("Secondary catalog album fetch error:", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Search-box suggestions — gives the search box's dropdown a YT-Music-first
// query completion list, separate from the topic-matched song/album results.
// ---------------------------------------------------------------------------

export async function altSuggestQueries(query: string, limit = 6): Promise<string[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  try {
    const data = await altFetch("music/get_search_suggestions", { input: trimmed });
    const sections = data?.contents || [];
    const out: string[] = [];
    for (const section of sections) {
      const items = section?.searchSuggestionsSectionRenderer?.contents || [];
      for (const wrapper of items) {
        const runs = nav(wrapper, ["searchSuggestionRenderer", "suggestion", "runs"]);
        if (!Array.isArray(runs)) continue;
        const text = runs.map((r: any) => r?.text || "").join("");
        if (text) out.push(text);
      }
    }
    return out.slice(0, limit);
  } catch (err) {
    console.error("Secondary catalog suggest error:", err);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Lyrics — resolves lyrics for a secondary-catalog (YT Music sourced) song
// via the same two-step lookup the reference client uses: `next` to find the
// lyrics browse id for a video, then `browse` to fetch the lyrics text.
// ---------------------------------------------------------------------------

export interface TimedLyricLine {
  text: string;
  startMs: number;
  endMs: number;
}

/**
 * Best-effort deep search for a timed-lyrics cue list anywhere in a browse
 * response. YT Music only exposes real per-line timestamps for a subset of
 * tracks, and the exact nesting has moved around over time, so rather than
 * hardcode one brittle path this walks the tree looking for an array whose
 * entries all carry a `cueRange` with start/end millisecond fields — the
 * one part of the shape that's stayed stable. Returns null (not an error)
 * when a track simply has no timed lyrics, which callers fall back on.
 */
function deepFindTimedLyrics(node: any, depth = 0): TimedLyricLine[] | null {
  if (!node || typeof node !== "object" || depth > 14) return null;

  if (Array.isArray(node)) {
    if (node.length > 1 && node.every((entry) => entry && typeof entry === "object" && entry.cueRange)) {
      const lines: TimedLyricLine[] = [];
      for (const entry of node) {
        const startMs = Number(entry.cueRange?.startTimeMilliseconds);
        const endMs = Number(entry.cueRange?.endTimeMilliseconds);
        const runs = nav(entry, ["lyricLine", "runs"]);
        const text = Array.isArray(runs)
          ? runs.map((r: any) => r?.text || "").join("")
          : typeof entry.lyricLine === "string"
            ? entry.lyricLine
            : "";
        if (!Number.isNaN(startMs) && text.trim()) {
          lines.push({ text: text.trim(), startMs, endMs: Number.isNaN(endMs) ? startMs + 4000 : endMs });
        }
      }
      if (lines.length > 1) return lines;
    }
    for (const item of node) {
      const found = deepFindTimedLyrics(item, depth + 1);
      if (found) return found;
    }
    return null;
  }

  for (const key of Object.keys(node)) {
    const found = deepFindTimedLyrics(node[key], depth + 1);
    if (found) return found;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Playlists — fetches any YouTube / YT Music playlist by its `list=` id via
// the public InnerTube `browse` endpoint (browseId = "VL" + listId). Works
// for public AND unlisted ("personal") playlists: anyone who has the link
// can read them through the same signed-out context a browser uses. Private
// playlists (which need OAuth) are not reachable here — callers should
// surface a clean error in that case.
// ---------------------------------------------------------------------------

export interface AltPlaylist {
  listId: string;
  title: string;
  author: string;
  description: string;
  thumbnail: string;
  songCount: number;
  songs: AltSong[];
}

function parsePlaylistVideoItem(item: any): AltSong | null {
  // Standard YouTube playlist shape: `playlistVideoRenderer`.
  const r = item?.playlistVideoRenderer;
  if (r) {
    const videoId = r.videoId;
    const title = nav(r, ["title", "runs", 0, "text"]) || nav(r, ["title", "simpleText"]);
    if (!videoId || !title) return null;

    const bylineRuns: any[] = nav(r, ["shortBylineText", "runs"]) || [];
    const artists = bylineRuns.map((x: any) => x?.text || "").filter(Boolean).join("");

    const lengthText = nav(r, ["lengthText", "simpleText"]) || nav(r, ["lengthText", "runs", 0, "text"]);
    const durationSeconds = parseDurationToSeconds(lengthText);

    const thumbs = nav(r, ["thumbnail", "thumbnails"]) ||
      nav(r, ["thumbnails"]) || [];
    const thumbnail = Array.isArray(thumbs) && thumbs.length
      ? (thumbs[thumbs.length - 1]?.url || "")
      : "";

    return {
      externalId: videoId,
      title,
      artists,
      album: "",
      albumId: "",
      durationSeconds,
      thumbnail,
      explicit: false,
    };
  }

  // YT Music / radio playlist shape: `musicResponsiveListItemRenderer`
  // (same as search results — reuse parseSongItem).
  const musicItem = item?.musicResponsiveListItemRenderer;
  if (musicItem) {
    return parseSongItem(musicItem);
  }

  return null;
}

function walkPlaylistTracks(root: any): AltSong[] {
  const out: AltSong[] = [];

  // Standard YouTube layout: twoColumnBrowseResultsRenderer > tabs[0] >
  // tabRenderer.content.sectionListRenderer.contents[0].playlistVideoListRenderer
  const trackContainer =
    nav(root, [
      "contents",
      "twoColumnBrowseResultsRenderer",
      "tabs",
      0,
      "tabRenderer",
      "content",
      "sectionListRenderer",
      "contents",
      0,
      "playlistVideoListRenderer",
      "contents",
    ]) ||
    nav(root, [
      "contents",
      "singleColumnBrowseResultsRenderer",
      "tabs",
      0,
      "tabRenderer",
      "content",
      "sectionListRenderer",
      "contents",
      0,
      "playlistVideoListRenderer",
      "contents",
    ]) ||
    nav(root, [
      "contents",
      "twoColumnBrowseResultsRenderer",
      "secondaryContents",
      "sectionListRenderer",
      "contents",
      0,
      "musicPlaylistShelfRenderer",
      "contents",
    ]) ||
    nav(root, [
      "contents",
      "singleColumnBrowseResultsRenderer",
      "tabs",
      0,
      "tabRenderer",
      "content",
      "sectionListRenderer",
      "contents",
      0,
      "musicPlaylistShelfRenderer",
      "contents",
    ]);

  if (!Array.isArray(trackContainer)) return out;

  for (const wrapper of trackContainer) {
    // Various playlist item wrappers — `playlistVideoRenderer` (YT),
    // `musicResponsiveListItemRenderer` (YT Music), plus occasionally a
    // continuation token we can ignore.
    if (!wrapper || typeof wrapper !== "object") continue;
    const parsed = parsePlaylistVideoItem(wrapper);
    if (parsed) out.push(parsed);
  }

  return out;
}

function readPlaylistMetadata(root: any): { title: string; author: string; description: string; thumbnail: string } {
  // YT Music layout: the header is INSIDE the tab content (not under
  // `data.header` like albums/songs are). Two known spots depending on
  // playlist size / age.
  const musicHeader =
    nav(root, [
      "contents",
      "twoColumnBrowseResultsRenderer",
      "tabs",
      0,
      "tabRenderer",
      "content",
      "sectionListRenderer",
      "contents",
      0,
      "musicResponsiveHeaderRenderer",
    ]) ||
    nav(root, [
      "contents",
      "singleColumnBrowseResultsRenderer",
      "tabs",
      0,
      "tabRenderer",
      "content",
      "sectionListRenderer",
      "contents",
      0,
      "musicResponsiveHeaderRenderer",
    ]) ||
    nav(root, [
      "contents",
      "twoColumnBrowseResultsRenderer",
      "tabs",
      0,
      "tabRenderer",
      "content",
      "sectionListRenderer",
      "contents",
      0,
      "musicDetailHeaderRenderer",
    ]) ||
    // Fallback to the older "header" location used by some InnerTube versions.
    nav(root, ["header", "musicDetailHeaderRenderer"]) ||
    nav(root, ["header", "musicResponsiveHeaderRenderer"]);

  // Standard YouTube layout (regular YouTube, not YT Music)
  const ytHeader =
    nav(root, ["header", "playlistHeaderRenderer"]) ||
    nav(root, ["metadata", "playlistMetadataRenderer"]);

  const title =
    nav(musicHeader, ["title", "runs", 0, "text"]) ||
    nav(musicHeader, ["title", "simpleText"]) ||
    nav(ytHeader, ["title", "simpleText"]) ||
    nav(ytHeader, ["title", "runs", 0, "text"]) ||
    nav(ytHeader, ["title"]) ||
    "";

  // Author / curator. YT Music usually exposes this through `subtitle`'s
  // second/third run, `straplineTextOne`, or `secondSubtitle`. Try all of
  // them and pick the first non-"Playlist" / non-year run.
  const subtitleRuns: any[] =
    nav(musicHeader, ["subtitle", "runs"]) ||
    nav(ytHeader, ["subtitle", "runs"]) ||
    [];
  const straplineRuns: any[] = nav(musicHeader, ["straplineTextOne", "runs"]) || [];
  const secondSubtitleRuns: any[] = nav(musicHeader, ["secondSubtitle", "runs"]) || [];
  const ytOwner =
    nav(ytHeader, ["ownerText", "runs", 0, "text"]) ||
    nav(ytHeader, ["videoOwnerText", "runs", 0, "text"]) ||
    "";

  const candidateAuthors: string[] = [];
  for (const r of [...straplineRuns, ...subtitleRuns, ...secondSubtitleRuns]) {
    const t = typeof r?.text === "string" ? r.text.trim() : "";
    if (!t) continue;
    // Skip pure separators / labels YT Music mixes in.
    if (t === "•" || /^(playlist|album|single|ep|artist)$/i.test(t)) continue;
    if (/^\d{4}$/.test(t)) continue; // year
    candidateAuthors.push(t);
  }
  if (ytOwner) candidateAuthors.push(ytOwner);
  const author = candidateAuthors[0] || "";

  const descriptionRuns: any[] =
    nav(musicHeader, ["description", "runs"]) ||
    nav(ytHeader, ["descriptionText", "runs"]) ||
    [];
  const description = descriptionRuns.map((r: any) => r?.text || "").join("").trim();

  const thumbs =
    nav(musicHeader, ["thumbnail", "musicThumbnailRenderer", "thumbnail", "thumbnails"]) ||
    nav(musicHeader, ["thumbnail", "croppedSquareThumbnailRenderer", "thumbnail", "thumbnails"]) ||
    nav(musicHeader, ["thumbnail", "thumbnails"]) ||
    nav(ytHeader, ["playlistHeaderBanner", "heroPlaylistThumbnailRenderer", "thumbnail", "thumbnails"]) ||
    nav(ytHeader, ["thumbnails", 0, "thumbnails"]) ||
    [];
  const thumbnail = Array.isArray(thumbs) && thumbs.length
    ? (thumbs[thumbs.length - 1]?.url || "")
    : "";

  return { title, author, description, thumbnail };
}

/**
 * Fetch a YouTube / YT Music playlist by its `list=` id. Works for public
 * and unlisted playlists — the same access a signed-out browser has when
 * someone opens the link. Returns null when the playlist is private or
 * the catalog responds with an error.
 *
 * Two strategies are tried in order:
 *  1. `/browse` with `browseId=VL<listId>` — works for normal user-created
 *     playlists, channel playlists, YT Music curated playlists (RDCLAK5uy_*).
 *  2. `/next` with `playlistId=<listId>` (and a `videoId` derived from the
 *     listId when the playlist is a "RD<videoId>" auto-radio) — required for
 *     YouTube auto-generated radio / mix playlists which return
 *     "This playlist type is unviewable" via /browse.
 *
 * Note: very large playlists (>100 tracks) may be paginated by InnerTube
 * via a continuation token. For the import use case (typical user
 * playlists) we return the first page (up to ~100 tracks) which covers
 * virtually all real-world cases.
 */
export async function altGetPlaylist(listId: string): Promise<AltPlaylist | null> {
  const trimmed = (listId || "").trim();
  if (!trimmed) return null;

  // --- Strategy 1: /browse (works for normal playlists) -----------------
  try {
    const data = await altFetch("browse", { browseId: `VL${trimmed}` });

    // InnerTube signals hard errors (private / unviewable playlist) with
    // `alerts` AND no `contents`. INFO-level alerts ("1 unavailable video
    // is hidden") come WITH `contents` and are fine to ignore.
    if (data?.alerts && !data?.contents) {
      const message = nav(data, ["alerts", 0, "alertWithButtonRenderer", "message", "simpleText"]) ||
        nav(data, ["alerts", 0, "alertRenderer", "text", "simpleText"]) ||
        nav(data, ["alerts", 0, "alertRenderer", "text", "runs", 0, "text"]);
      // If this is a radio/mix playlist ("playlist type is unviewable"),
      // fall through to the /next strategy instead of giving up.
      const isUnviewable = typeof message === "string" && /unviewable|does not exist/i.test(message);
      if (!isUnviewable) {
        console.warn("Playlist not accessible via /browse:", message || "private or unavailable");
        return null;
      }
    } else if (data?.contents) {
      const meta = readPlaylistMetadata(data);
      const songs = walkPlaylistTracks(data);
      if (songs.length > 0 || meta.title) {
        return {
          listId: trimmed,
          title: meta.title || "Imported Playlist",
          author: meta.author,
          description: meta.description,
          thumbnail: meta.thumbnail || (songs[0]?.thumbnail ?? ""),
          songCount: songs.length,
          songs,
        };
      }
    }
  } catch (err) {
    console.warn("Playlist /browse failed, will try /next:", err);
  }

  // --- Strategy 2: /next (radio / mix / "unviewable" playlists) ---------
  // YouTube auto-generated radio playlists have list ids that start with
  // `RD` followed by a video id (e.g. `RDzHm8GFK0m-E`). The /next endpoint
  // needs a videoId to anchor the queue — for RD<videoId> we use that
  // videoId; otherwise we try the listId alone (which works for some mix
  // types like RDMM / RDCM / RDEM).
  //
  // We try TWO InnerTube client contexts in order:
  //   1. WEB_REMIX (YT Music) — usually works, returns ~50 related tracks
  //   2. WEB (regular YouTube) — fallback if YT Music returns an empty
  //      panel (some deployment environments / IPs see different shapes)
  // This double attempt is what makes RD playlists reliably importable
  // even when one of the InnerTube endpoints returns no tracks.
  let anchorVideoId: string | undefined;
  if (
    /^RD[A-Za-z0-9_-]{8,}$/.test(trimmed) &&
    !trimmed.startsWith("RDCLAK") &&
    !trimmed.startsWith("RDMM") &&
    !trimmed.startsWith("RDCM") &&
    !trimmed.startsWith("RDEM")
  ) {
    anchorVideoId = trimmed.slice(2);
  }

  const nextParams: Record<string, unknown> = { playlistId: trimmed };
  if (anchorVideoId) nextParams.videoId = anchorVideoId;

  let lastErr: unknown = null;
  for (const clientName of ["WEB_REMIX", "WEB"] as const) {
    try {
      const data = await altFetchWithClient("next", nextParams, clientName);
      const songs = walkNextPanelTracks(data);
      if (songs.length === 0) {
        // Empty panel from this client — try the next one.
        continue;
      }

      // Build a friendly title. For RD<videoId> radio mixes, the first
      // panel item IS the seed song — use its title to name the mix.
      const seed = songs[0];
      const title = `Radio: ${seed.title}`;
      return {
        listId: trimmed,
        title,
        author: seed.artists,
        description: anchorVideoId
          ? `Auto-generated radio mix based on a YouTube video.`
          : "",
        thumbnail: seed.thumbnail,
        songCount: songs.length,
        songs,
      };
    } catch (err) {
      lastErr = err;
      // Try the next client.
    }
  }

  console.error(
    "Secondary catalog playlist fetch (/next fallback) failed for both clients:",
    lastErr,
  );
  return null;
}

/**
 * Walks the `playlistPanelRenderer` returned by the /next endpoint to
 * extract the queue of songs. This is the only way to read YouTube
 * auto-generated radio / mix playlists ("RD<videoId>").
 */
function walkNextPanelTracks(root: any): AltSong[] {
  const out: AltSong[] = [];
  const tabs = nav(root, [
    "contents",
    "singleColumnMusicWatchNextResultsRenderer",
    "tabbedRenderer",
    "watchNextTabbedResultsRenderer",
    "tabs",
  ]);
  if (!Array.isArray(tabs)) return out;

  for (const tab of tabs) {
    const ppr = nav(tab, ["tabRenderer", "content", "musicQueueRenderer", "content", "playlistPanelRenderer"]);
    if (!ppr || !Array.isArray(ppr.contents)) continue;
    for (const wrapper of ppr.contents) {
      const r = wrapper?.playlistPanelVideoRenderer;
      if (!r) continue;

      const videoId = r.videoId;
      const title = nav(r, ["title", "runs", 0, "text"]) || nav(r, ["title", "simpleText"]);
      if (!videoId || !title) continue;

      // longBylineText runs look like: ["Mc Menor Do Alvorada", ", ", "h6itam", ...]
      // The artist names are interspersed with separators and metadata
      // (view count, like count). Pull only the linked artist runs (those
      // with a navigationEndpoint) plus any plain text before the first
      // " • " separator.
      const bylineRuns: any[] = r.longBylineText?.runs || r.shortBylineText?.runs || [];
      const artistParts: string[] = [];
      let hitSeparator = false;
      for (const run of bylineRuns) {
        const text = typeof run?.text === "string" ? run.text : "";
        if (!text) continue;
        if (text === " • " || text.startsWith(" • ")) { hitSeparator = true; break; }
        if (!hitSeparator) artistParts.push(text);
      }
      const artists = artistParts.join("").trim();

      const lengthText = nav(r, ["lengthText", "simpleText"]) || nav(r, ["lengthText", "runs", 0, "text"]);
      const durationSeconds = parseDurationToSeconds(lengthText);

      const thumbs = r.thumbnail?.thumbnails || [];
      const thumbnail = Array.isArray(thumbs) && thumbs.length ? (thumbs[thumbs.length - 1]?.url || "") : "";

      out.push({
        externalId: videoId,
        title,
        artists,
        album: "",
        albumId: "",
        durationSeconds,
        thumbnail,
        explicit: false,
      });
    }
    if (out.length > 0) break; // only the first tab with tracks matters
  }
  return out;
}

/**
 * Reliable single-video lookup. Uses the /next endpoint (NOT /player, which
 * often returns "Sign in to confirm you're not a bot" for unsigned requests).
 * Returns the song's title, artists, duration and thumbnail, or null on
 * failure. Used by the "import single song by URL" feature.
 *
 * Tries both WEB_REMIX and WEB InnerTube clients (same fallback chain as
 * altGetPlaylist) so the lookup works on deployments where one of them
 * returns an empty panel.
 */
export async function altGetSongByNext(videoId: string): Promise<AltSong | null> {
  if (!videoId) return null;
  let lastErr: unknown = null;
  for (const clientName of ["WEB_REMIX", "WEB"] as const) {
    try {
      const data = await altFetchWithClient("next", { videoId }, clientName);
      const songs = walkNextPanelTracks(data);
      // The first panel item is always the song currently being played —
      // which is the one we asked about.
      const match = songs.find((s) => s.externalId === videoId);
      if (match) return match;
      // Some responses don't echo the videoId in the panel; trust the
      // first item if there's only one and it has a title.
      if (songs.length > 0) return songs[0];
      // Empty panel from this client — try the next one.
    } catch (err) {
      lastErr = err;
    }
  }
  console.error("Secondary catalog single-song lookup failed for both clients:", lastErr);
  return null;
}

// ---------------------------------------------------------------------------
// Watch playlist — port of ytmusicapi's `get_watch_playlist`. This is
// YouTube Music's native "Up Next" / radio feature: given a videoId, it
// returns the queue of songs YouTube Music itself recommends playing
// next. Far more accurate than any custom algorithm because it uses
// Google's own recommendation engine trained on billions of sessions.
//
// The request body mirrors what ytmusicapi sends:
//   {
//     "enablePersistentPlaylistPanel": true,
//     "isAudioOnly": true,
//     "tunerSettingValue": "AUTOMIX_SETTING_NORMAL",
//     "videoId": "<videoId>",
//     "playlistId": "RDAMVM<videoId>",   // YouTube Music's radio playlist id
//     "watchEndpointMusicSupportedConfigs": {
//       "watchEndpointMusicConfig": {
//         "hasPersistentPlaylistPanel": true,
//         "musicVideoType": "MUSIC_VIDEO_TYPE_ATV"
//       }
//     }
//   }
// ---------------------------------------------------------------------------

export interface WatchTrack {
  videoId: string;
  title: string;
  artists: string;
  album: string;
  albumId: string;
  durationSeconds: number;
  thumbnail: string;
  explicit: boolean;
}

/**
 * Get YouTube Music's "Up Next" watch playlist for a given video.
 * Returns the seed track plus up to `limit` related tracks that YouTube
 * Music's own recommendation engine suggests playing next.
 *
 * This is the same data YouTube Music shows when you press play on a
 * song — it's Google's recommendation, not a custom algorithm.
 */
export async function getWatchPlaylist(
  videoId: string,
  limit = 50,
): Promise<{ tracks: WatchTrack[]; playlistId: string | null; lyricsId: string | null }> {
  const trimmed = (videoId || "").trim();
  if (!trimmed) return { tracks: [], playlistId: null, lyricsId: null };

  // Build the request body exactly like ytmusicapi's `get_watch_playlist(radio=True)`.
  const playlistId = `RDAMVM${trimmed}`;
  const baseBody: Record<string, unknown> = {
    enablePersistentPlaylistPanel: true,
    isAudioOnly: true,
    tunerSettingValue: "AUTOMIX_SETTING_NORMAL",
    videoId: trimmed,
    playlistId,
    watchEndpointMusicSupportedConfigs: {
      watchEndpointMusicConfig: {
        hasPersistentPlaylistPanel: true,
        musicVideoType: "MUSIC_VIDEO_TYPE_ATV",
      },
    },
  };

  // Attempts, in order. ytmusicapi sends `params: "wAEB"` for radio; we try
  // that first and fall back to the plain body / the regular YouTube client
  // in case an environment gets an empty panel back.
  const attempts: { client: "WEB_REMIX" | "WEB"; params?: string }[] = [
    { client: "WEB_REMIX", params: "wAEB" },
    { client: "WEB_REMIX" },
    { client: "WEB", params: "wAEB" },
    { client: "WEB" },
  ];

  let lastErr: unknown = null;
  let best: { tracks: WatchTrack[]; playlistId: string | null; lyricsId: string | null } | null = null;

  for (const attempt of attempts) {
    try {
      const body = attempt.params ? { ...baseBody, params: attempt.params } : baseBody;
      const data = await altFetchWithClient("next", body, attempt.client);
      const watchNextRenderer = nav(data, [
        "contents",
        "singleColumnMusicWatchNextResultsRenderer",
        "tabbedRenderer",
        "watchNextTabbedResultsRenderer",
      ]);
      if (!watchNextRenderer) continue;

      // Lyrics browse id (same as ytmusicapi's get_tab_browse_ids).
      let lyricsId: string | null = null;
      const tabs = watchNextRenderer.tabs;
      if (Array.isArray(tabs)) {
        for (const tab of tabs) {
          const browseEndpoint = nav(tab, ["tabRenderer", "endpoint", "browseEndpoint"], true);
          if (browseEndpoint) {
            const pageType = nav(browseEndpoint, [
              "browseEndpointContextSupportedConfigs",
              "browseEndpointContextMusicConfig",
              "pageType",
            ]);
            if (pageType === "MUSIC_PAGE_TYPE_TRACK_LYRICS") {
              lyricsId = browseEndpoint.browseId || null;
            }
          }
        }
      }

      const panel = nav(watchNextRenderer, [
        "tabs",
        0,
        "tabRenderer",
        "content",
        "musicQueueRenderer",
        "content",
        "playlistPanelRenderer",
      ]);
      if (!panel || !Array.isArray(panel.contents)) continue;

      const tracks: WatchTrack[] = [];
      const seen = new Set<string>();
      const pushFrom = (contents: any[]) => {
        for (const wrapper of contents) {
          const parsed = parseWatchTrack(wrapper);
          if (parsed && !seen.has(parsed.videoId)) {
            seen.add(parsed.videoId);
            tracks.push(parsed);
          }
          if (tracks.length >= limit) break;
        }
      };
      pushFrom(panel.contents);

      // The first page only carries ~25 tracks. Follow the radio
      // continuation tokens (like ytmusicapi does) until we have `limit`.
      let token: string | null = readContinuationToken(panel);
      let guard = 0;
      while (token && tracks.length < limit && guard < 6) {
        guard++;
        try {
          const more = await altFetchWithClient(
            "next",
            body,
            attempt.client,
            `&ctoken=${encodeURIComponent(token)}&continuation=${encodeURIComponent(token)}`,
          );
          const cont = nav(more, ["continuationContents", "playlistPanelContinuation"], true);
          if (!cont || !Array.isArray(cont.contents)) break;
          const before = tracks.length;
          pushFrom(cont.contents);
          if (tracks.length === before) break;
          token = readContinuationToken(cont);
        } catch (err) {
          lastErr = err;
          break;
        }
      }

      // Actual playlist id of the panel (may differ from RDAMVM<videoId>).
      let actualPlaylistId: string | null = playlistId;
      for (const item of panel.contents) {
        const pid = nav(
          item,
          ["playlistPanelVideoRenderer", "navigationEndpoint", "watchPlaylistEndpoint", "playlistId"],
          true,
        );
        if (pid) {
          actualPlaylistId = pid;
          break;
        }
      }

      if (tracks.length > 0) {
        const result = { tracks, playlistId: actualPlaylistId, lyricsId };
        if (tracks.length >= Math.min(limit, 30)) return result;
        // Short list: remember it but keep trying the other attempts.
        if (!best || tracks.length > best.tracks.length) best = result;
      }
    } catch (err) {
      lastErr = err;
    }
  }

  if (best) return best;
  console.warn("getWatchPlaylist failed for all attempts:", lastErr);
  return { tracks: [], playlistId: null, lyricsId: null };
}

/** Reads the next radio/continuation token off a playlist panel object. */
function readContinuationToken(panel: any): string | null {
  const conts = panel?.continuations;
  if (!Array.isArray(conts) || conts.length === 0) return null;
  const c = conts[0];
  return (
    c?.nextRadioContinuationData?.continuation ||
    c?.nextContinuationData?.continuation ||
    null
  );
}

/**
 * Resolve a YouTube Music video id for a song that doesn't carry one (for
 * example a track from the primary catalog), so we can still ask YouTube
 * Music for its recommendations. Returns the best search match.
 */
export async function altResolveVideoId(title: string, artist: string): Promise<string | null> {
  const query = `${title} ${artist}`.replace(/\s+/g, " ").trim();
  if (!query) return null;
  const results = await altSearchSongs(query, 5);
  if (!results.length) return null;
  const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const t = norm(title);
  const exact = results.find((r) => norm(r.title) === t);
  return (exact || results[0]).externalId || null;
}

/**
 * Parses a single track from the watch playlist panel. Handles both the
 * plain `playlistPanelVideoRenderer` and the wrapped
 * `playlistPanelVideoWrapperRenderer` (which contains a primary + a
 * counterpart video, e.g. the music video version of a song).
 */
function parseWatchTrack(wrapper: any): WatchTrack | null {
  let data = wrapper?.playlistPanelVideoRenderer;
  if (!data) {
    // Wrapped form: playlistPanelVideoWrapperRenderer
    const wrapped = wrapper?.playlistPanelVideoWrapperRenderer;
    if (wrapped) {
      data = wrapped.primaryRenderer?.playlistPanelVideoRenderer;
    }
  }
  if (!data) return null;

  // Skip unplayable tracks.
  if (data.unplayableText) return null;

  const videoId = data.videoId;
  const title = nav(data, ["title", "runs", 0, "text"]) || nav(data, ["title", "simpleText"]);
  if (!videoId || !title) return null;

  // Parse artist + album from longBylineText runs (same as ytmusicapi's
  // parse_song_runs).
  const bylineRuns: any[] = nav(data, ["longBylineText", "runs"]) || nav(data, ["shortBylineText", "runs"]) || [];
  const artistParts: string[] = [];
  let album = "";
  let albumId = "";
  let hitSeparator = false;
  for (const run of bylineRuns) {
    const text = typeof run?.text === "string" ? run.text : "";
    if (!text) continue;
    if (text === " • " || text.startsWith(" • ")) { hitSeparator = true; continue; }
    if (!hitSeparator) artistParts.push(text);
    // Album is usually the first item after a separator that has a browse endpoint
    if (hitSeparator && !album) {
      const browseId = nav(run, ["navigationEndpoint", "browseEndpoint", "browseId"]);
      if (browseId && String(browseId).startsWith("MPRE")) {
        album = text;
        albumId = browseId;
      }
    }
  }
  const artists = artistParts.join("").trim();

  const lengthText = nav(data, ["lengthText", "simpleText"]) || nav(data, ["lengthText", "runs", 0, "text"]);
  const durationSeconds = parseDurationToSeconds(lengthText);

  const thumbs = data.thumbnail?.thumbnails || [];
  const thumbnail = Array.isArray(thumbs) && thumbs.length ? (thumbs[thumbs.length - 1]?.url || "") : "";

  return {
    videoId,
    title,
    artists,
    album,
    albumId,
    durationSeconds,
    thumbnail,
    explicit: false,
  };
}

export async function altGetLyrics(
  videoId: string,
): Promise<{ lyrics: string; copyright?: string; lines?: TimedLyricLine[]; synced: boolean } | null> {
  if (!videoId) return null;
  try {
    const nextData = await altFetch("next", { videoId });
    const tabs = nav(nextData, [
      "contents",
      "singleColumnMusicWatchNextResultsRenderer",
      "tabbedRenderer",
      "watchNextTabbedResultsRenderer",
      "tabs",
    ]);
    if (!Array.isArray(tabs)) return null;

    let browseId: string | null = null;
    for (const tab of tabs) {
      const title = nav(tab, ["tabRenderer", "title"]);
      if (typeof title === "string" && /lyrics/i.test(title)) {
        browseId = nav(tab, ["tabRenderer", "endpoint", "browseEndpoint", "browseId"]);
        break;
      }
    }
    if (!browseId) return null;

    const lyricsData = await altFetch("browse", { browseId });
    const shelf =
      nav(lyricsData, ["contents", "sectionListRenderer", "contents", 0, "musicDescriptionShelfRenderer"]) ||
      nav(lyricsData, [
        "contents",
        "sectionListRenderer",
        "contents",
        0,
        "musicSelectableTextRenderer",
      ]);
    const descRuns = nav(shelf, ["description", "runs"]);
    const lyrics = Array.isArray(descRuns)
      ? descRuns.map((r: any) => r?.text || "").join("")
      : "";

    const timedLines = deepFindTimedLyrics(lyricsData);
    const plainFromTimed = timedLines?.map((l) => l.text).join("\n") || "";
    const finalLyrics = (lyrics || plainFromTimed).trim();
    if (!finalLyrics) return null;

    const footerRuns = nav(shelf, ["footer", "runs"]);
    const copyright = Array.isArray(footerRuns)
      ? footerRuns.map((r: any) => r?.text || "").join("")
      : "";

    return {
      lyrics: finalLyrics,
      copyright: copyright || undefined,
      lines: timedLines || undefined,
      synced: !!timedLines,
    };
  } catch (err) {
    console.error("Secondary catalog lyrics error:", err);
    return null;
  }
}
