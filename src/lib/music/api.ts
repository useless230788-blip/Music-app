import {
  ALL_CATALOG_LANGUAGES,
  BROWSER_HEADERS,
  SEARCH_PAGE_SIZE,
  cleanText,
  dedupeById,
  expandSearchQueries,
  extractList,
  extractTotal,
  fetchSaavn,
  formatAlbum,
  formatArtist,
  formatPlaylist,
  formatSong,
} from "./saavn";
import {
  altGetAlbum,
  altGetLyrics,
  altGetPlaylist,
  altGetSongById,
  altGetSongByNext,
  altResolveVideoId,
  altSearchAlbums,
  altSearchSongs,
  altSuggestQueries,
  getWatchPlaylist,
  toAppAlbum,
  toAppSong,
} from "./altsource";
import { searchLrclib } from "./lrclib";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Range, Authorization",
  "Access-Control-Expose-Headers":
    "Content-Range, Accept-Ranges, Content-Length, Content-Type, Content-Disposition",
};

function safeDownloadName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || "track";
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": status === 200 ? "public, max-age=20" : "no-store",
    },
  });
}

function text(body: string, status = 400): Response {
  return new Response(body, {
    status,
    headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" },
  });
}

export function corsPreflight(): Response {
  return new Response(null, { status: 204, headers: CORS });
}

type HomeCache = { key: string; at: number; data: unknown };
let homeCache: HomeCache | null = null;
const HOME_TTL_MS = 90_000;

async function handleHome(languages: string) {
  const cacheKey = languages || "default";
  if (homeCache && homeCache.key === cacheKey && Date.now() - homeCache.at < HOME_TTL_MS) {
    return json(homeCache.data);
  }

  const [launchData, chartsData, featuredData] = await Promise.all([
    fetchSaavn(
      {
        __call: "webapi.getLaunchData",
        languages,
      },
      { languages },
    ).catch(() => ({})),
    fetchSaavn(
      {
        __call: "content.getCharts",
      },
      { languages },
    ).catch(() => []),
    fetchSaavn(
      {
        __call: "content.getFeaturedPlaylists",
      },
      { languages },
    ).catch(() => ({ data: [] })),
  ]);

  const new_trending = Array.isArray(launchData.new_trending)
    ? launchData.new_trending
        .map((item: any) => {
          if (item.type === "album") return formatAlbum(item);
          if (item.type === "playlist") return formatPlaylist(item);
          return formatSong(item);
        })
        .filter(Boolean)
    : [];

  const top_playlists = Array.isArray(launchData.top_playlists)
    ? launchData.top_playlists.map(formatPlaylist).filter(Boolean)
    : Array.isArray(featuredData.data)
      ? featuredData.data.map(formatPlaylist).filter(Boolean)
      : [];

  const new_albums = Array.isArray(launchData.new_albums)
    ? launchData.new_albums.map(formatAlbum).filter(Boolean)
    : [];

  const charts = Array.isArray(chartsData)
    ? chartsData.map(formatPlaylist).filter(Boolean)
    : Array.isArray(launchData.charts)
      ? launchData.charts.map(formatPlaylist).filter(Boolean)
      : [];

  const artist_recos = Array.isArray(launchData.artist_recos)
    ? launchData.artist_recos.map(formatArtist).filter(Boolean)
    : [];

  const radio = Array.isArray(launchData.radio)
    ? launchData.radio.map(formatPlaylist).filter(Boolean)
    : [];

  let trending = new_trending;
  if (trending.length === 0 && new_albums.length === 0) {
    const fallback = await fetchSaavn({
      __call: "search.getResults",
      q: "top hits",
      p: "1",
      n: "24",
    }).catch(() => null);
    trending = extractList(fallback).map(formatSong).filter(Boolean);
  }

  if (
    trending.length === 0 &&
    charts.length === 0 &&
    top_playlists.length === 0 &&
    new_albums.length === 0
  ) {
    return json(
      { error: "Music catalog is temporarily unavailable. Please try again in a moment." },
      502,
    );
  }

  const data = {
    trending,
    charts,
    playlists: top_playlists,
    albums: new_albums,
    artists: artist_recos,
    radio,
    modules: launchData.modules || {},
  };
  homeCache = { key: cacheKey, at: Date.now(), data };
  return json(data);
}

/**
 * The /stream endpoint is a media proxy, so it must never be usable to reach
 * internal services (SSRF) or act as a general-purpose open proxy for
 * non-http traffic. Public CDN hostnames (what the catalogs really use) pass;
 * loopback / private / link-local / metadata targets, IPv6 literals,
 * credentials-in-URL and unusual ports are refused.
 */
function isAllowedProxyTarget(u: URL): boolean {
  if (!/^https?:$/.test(u.protocol)) return false;
  if (u.username || u.password) return false;
  if (u.port && u.port !== "80" && u.port !== "443") return false;

  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host.includes(":") || host.startsWith("[")) return false; // IPv6 literals
  if (!host.includes(".")) return false; // single-label names (localhost, metadata, intranet hosts)
  if (/\.(localhost|local|internal|lan|home\.arpa|intranet|corp)$/.test(host)) return false;

  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false; // link-local + cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  }
  return true;
}

async function fetchProxyTarget(start: URL, headers: Record<string, string>): Promise<Response> {
  // Redirects are followed manually so every hop is validated.
  let current = start;
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(current.toString(), { headers, redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return res;
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new Error("bad redirect");
      }
      if (!isAllowedProxyTarget(next)) throw new Error("blocked redirect target");
      current = next;
      continue;
    }
    return res;
  }
  throw new Error("too many redirects");
}

async function handleStream(request: Request, audioUrl: string): Promise<Response> {
  if (!audioUrl) return text("URL required", 400);
  let parsed: URL;
  try {
    parsed = new URL(audioUrl);
  } catch {
    return text("Invalid URL", 400);
  }
  if (!isAllowedProxyTarget(parsed)) return text("URL not allowed", 400);

  const headers: Record<string, string> = {
    ...BROWSER_HEADERS,
    Accept: "*/*",
  };
  const range = request.headers.get("range");
  if (range) headers.Range = range;

  let upstream: Response;
  try {
    upstream = await fetchProxyTarget(parsed, headers);
  } catch {
    return text("Could not reach the audio source", 502);
  }

  const out = new Headers(CORS);
  for (const key of ["content-type", "content-length", "content-range", "accept-ranges"]) {
    const value = upstream.headers.get(key);
    if (value) out.set(key, value);
  }
  if (!out.has("content-type")) out.set("Content-Type", "audio/mpeg");
  if (!out.has("accept-ranges")) out.set("Accept-Ranges", "bytes");
  out.set("Cache-Control", "public, max-age=3600");

  return new Response(upstream.body, {
    status: upstream.status,
    headers: out,
  });
}

async function resolveSongById(id: string) {
  const data = await fetchSaavn({ __call: "song.getDetails", pids: id });
  const songRaw =
    data[id] || (Array.isArray(data.songs) ? data.songs[0] : data[Object.keys(data)[0]]);
  if (!songRaw) return null;
  return formatSong(songRaw);
}

async function handleDownload(id: string, filename: string): Promise<Response> {
  if (!id) return text("Song id required", 400);
  if (id.startsWith("alt_")) {
    return text("Download is not available for this track", 404);
  }
  const song = await resolveSongById(id);
  if (!song) return text("Song not found", 404);
  const audioUrl =
    song.stream_qualities?.find((q) => q.bitrate === 320)?.url ||
    song.stream_qualities?.find((q) => q.bitrate === 160)?.url ||
    song.media_url;
  if (!audioUrl) return text("No audio available for this track", 404);

  const headers: Record<string, string> = {
    ...BROWSER_HEADERS,
    Accept: "*/*",
  };
  const upstream = await fetch(audioUrl, { headers });
  if (!upstream.ok || !upstream.body) {
    return text("Could not fetch audio", 502);
  }

  const safe = safeDownloadName(filename || song.title);
  const out = new Headers(CORS);
  out.set("Content-Type", "audio/mpeg");
  out.set("Content-Disposition", `attachment; filename="${safe}.mp3"`);
  const length = upstream.headers.get("content-length");
  if (length) out.set("Content-Length", length);
  out.set("Cache-Control", "private, max-age=120");

  return new Response(upstream.body, {
    status: 200,
    headers: out,
  });
}

async function searchSongPages(query: string, startPage: number, pageCount: number, n = SEARCH_PAGE_SIZE) {
  const requests = Array.from({ length: pageCount }, (_, i) =>
    fetchSaavn({
      __call: "search.getResults",
      q: query,
      p: String(startPage + i),
      n: String(n),
    }).catch(() => null),
  );
  const pages = await Promise.all(requests);
  const songs = [];
  let total = 0;
  for (const page of pages) {
    if (!page) continue;
    total = Math.max(total, extractTotal(page, 0));
    songs.push(...extractList(page).map(formatSong).filter(Boolean));
  }
  return { songs: dedupeById(songs), total };
}

async function handleSearch(query: string, type: string, pageStr: string, limitStr: string) {
  const page = Math.max(1, Number(pageStr) || 1);
  const limit = Math.min(50, Math.max(10, Number(limitStr) || SEARCH_PAGE_SIZE));
  const queries = expandSearchQueries(query);
  const original = queries[0];
  const preferred = queries[1] || queries[0];
  const correctedQuery = preferred !== original ? preferred : null;

  if (type === "songs") {
    if (page === 1) {
      const [packs, altSongs] = await Promise.all([
        Promise.all(queries.slice(0, 3).map((q) => searchSongPages(q, 1, 2, limit))),
        altSearchSongs(preferred, 20),
      ]);
      const preferredPack = packs[correctedQuery ? 1 : 0] || packs[0];
      // YT Music results get first priority in the list.
      const songs = dedupeById([...altSongs.map(toAppSong), ...packs.flatMap((p) => p.songs)]);
      const total =
        Math.max(preferredPack?.total || 0, ...packs.map((p) => p.total), songs.length) +
        altSongs.length;
      return json({
        total,
        start: 0,
        results: songs,
        songs,
        nextPage: 3,
        hasMore: songs.length < total,
        queries,
        correctedQuery,
      });
    }
    const pack = await searchSongPages(preferred, page, 1, limit);
    return json({
      total: pack.total,
      start: (page - 1) * SEARCH_PAGE_SIZE,
      results: pack.songs,
      songs: pack.songs,
      nextPage: page + 1,
      hasMore: page * SEARCH_PAGE_SIZE < pack.total,
      queries,
      correctedQuery,
    });
  }

  if (type === "albums") {
    const [data, altAlbums] = await Promise.all([
      fetchSaavn({
        __call: "search.getAlbumResults",
        q: preferred,
        p: String(page),
        n: String(limit),
      }),
      page === 1 ? altSearchAlbums(preferred, 18) : Promise.resolve([]),
    ]);
    const saavnAlbums = extractList(data).map(formatAlbum).filter(Boolean);
    // YT Music album data takes priority on the search page.
    const albums = dedupeById([...altAlbums.map(toAppAlbum), ...saavnAlbums]);
    const total = extractTotal(data, saavnAlbums.length) + altAlbums.length;
    return json({
      total,
      start: Number(data.start || 0),
      results: albums,
      nextPage: page + 1,
      hasMore: page * limit < extractTotal(data, saavnAlbums.length),
    });
  }
  if (type === "playlists") {
    const data = await fetchSaavn({
      __call: "search.getPlaylistResults",
      q: preferred,
      p: String(page),
      n: String(limit),
    });
    const playlists = extractList(data).map(formatPlaylist).filter(Boolean);
    return json({
      total: extractTotal(data, playlists.length),
      start: Number(data.start || 0),
      results: playlists,
      nextPage: page + 1,
      hasMore: page * limit < extractTotal(data, playlists.length),
    });
  }
  if (type === "artists") {
    const data = await fetchSaavn({
      __call: "search.getArtistResults",
      q: preferred,
      p: String(page),
      n: String(limit),
    });
    const artists = extractList(data).map(formatArtist).filter(Boolean);
    return json({
      total: extractTotal(data, artists.length),
      start: Number(data.start || 0),
      results: artists,
      nextPage: page + 1,
      hasMore: page * limit < extractTotal(data, artists.length),
    });
  }

  const extraQueries = queries.slice(0, 3);
  const [autoData, songPacks, albumData, playlistData, artistData, altSongs, altAlbums] = await Promise.all([
    fetchSaavn({ __call: "autocomplete.get", query: preferred }).catch(() => null),
    Promise.all(extraQueries.map((q) => searchSongPages(q, 1, 2, SEARCH_PAGE_SIZE))),
    fetchSaavn({
      __call: "search.getAlbumResults",
      q: preferred,
      p: "1",
      n: "30",
    }).catch(() => null),
    fetchSaavn({
      __call: "search.getPlaylistResults",
      q: preferred,
      p: "1",
      n: "30",
    }).catch(() => null),
    fetchSaavn({
      __call: "search.getArtistResults",
      q: preferred,
      p: "1",
      n: "24",
    }).catch(() => null),
    altSearchSongs(preferred, 20),
    altSearchAlbums(preferred, 18),
  ]);

  const autoSongs = extractList(autoData?.songs?.data || autoData?.songs)
    .map(formatSong)
    .filter(Boolean);
  // YT Music songs and albums get first priority in their result lists.
  const songs = dedupeById([
    ...altSongs.map(toAppSong),
    ...songPacks.flatMap((p) => p.songs),
    ...autoSongs,
  ]);
  const albums = dedupeById([
    ...altAlbums.map(toAppAlbum),
    ...extractList(albumData).map(formatAlbum).filter(Boolean),
    ...(Array.isArray(autoData?.albums?.data)
      ? autoData.albums.data.map(formatAlbum).filter(Boolean)
      : []),
  ]);
  const playlists = dedupeById([
    ...extractList(playlistData).map(formatPlaylist).filter(Boolean),
    ...(Array.isArray(autoData?.playlists?.data)
      ? autoData.playlists.data.map(formatPlaylist).filter(Boolean)
      : []),
  ]);
  const artists = dedupeById([
    ...extractList(artistData).map(formatArtist).filter(Boolean),
    ...(Array.isArray(autoData?.artists?.data)
      ? autoData.artists.data.map(formatArtist).filter(Boolean)
      : []),
  ]);

  const totalSongs = Math.max(
    ...songPacks.map((p) => p.total),
    songs.length,
  ) + altSongs.length;

  return json({
    topQuery: autoData?.topquery?.data ? autoData.topquery.data : null,
    songs,
    albums,
    playlists,
    artists,
    total: totalSongs,
    totalSongs,
    totalAlbums: extractTotal(albumData, albums.length),
    totalPlaylists: extractTotal(playlistData, playlists.length),
    totalArtists: extractTotal(artistData, artists.length),
    nextPage: 3,
    hasMore: songs.length < totalSongs,
    queries,
    correctedQuery,
  });
}

/**
 * Path-preserving music API. Works as a TanStack Start server route and as a
 * Vercel catch-all — Express is not used, so `/api/home` is never rewritten away.
 */
export async function handleMusicApi(request: Request): Promise<Response> {
  const url = new URL(request.url);
  let pathname = url.pathname;
  if (pathname.startsWith("/api")) pathname = pathname.slice(4) || "/";
  if (!pathname.startsWith("/")) pathname = `/${pathname}`;
  if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);

  const q = url.searchParams;

  try {
    if (pathname === "/health") {
      return json({ status: "ok", api: "Elite Music Gateway" });
    }

    if (pathname === "/home") {
      const languages = q.get("languages") || ALL_CATALOG_LANGUAGES;
      return await handleHome(languages);
    }

    if (pathname === "/suggest") {
      const query = (q.get("q") || "").trim();
      if (!query) return json({ topquery: [], songs: [], albums: [], playlists: [], artists: [] });
      const preferred = expandSearchQueries(query)[0] || query;
      const [data, altSongs, altAlbums, altQueries] = await Promise.all([
        fetchSaavn({ __call: "autocomplete.get", query: preferred }),
        altSearchSongs(preferred, 8),
        altSearchAlbums(preferred, 6),
        altSuggestQueries(preferred, 6),
      ]);
      const saavnSongs = Array.isArray(data?.songs?.data)
        ? data.songs.data.map(formatSong).filter(Boolean)
        : [];
      const saavnAlbums = Array.isArray(data?.albums?.data)
        ? data.albums.data.map(formatAlbum).filter(Boolean)
        : [];
      // YT Music results are given first priority in the search box dropdown.
      return json({
        topquery: altQueries.length
          ? altQueries.map((suggestion) => ({ title: suggestion }))
          : data?.topquery?.data || [],
        songs: dedupeById([...altSongs.map(toAppSong), ...saavnSongs]),
        albums: dedupeById([...altAlbums.map(toAppAlbum), ...saavnAlbums]),
        playlists: Array.isArray(data?.playlists?.data)
          ? data.playlists.data.map(formatPlaylist).filter(Boolean)
          : [],
        artists: Array.isArray(data?.artists?.data)
          ? data.artists.data.map(formatArtist).filter(Boolean)
          : [],
      });
    }

    if (pathname === "/search") {
      const query = (q.get("q") || "").trim();
      const type = q.get("type") || "all";
      const page = q.get("page") || "1";
      const limit = q.get("limit") || String(SEARCH_PAGE_SIZE);
      if (!query) {
        return json({
          results: [],
          songs: [],
          albums: [],
          playlists: [],
          artists: [],
          total: 0,
          hasMore: false,
        });
      }
      return await handleSearch(query, type, page, limit);
    }

    const songMatch = pathname.match(/^\/song\/([^/]+)$/);
    if (songMatch) {
      const id = decodeURIComponent(songMatch[1]);
      if (id.startsWith("alt_")) {
        // Resolves a bare video id into full song metadata — used when a
        // shared song link is opened without any prior search context.
        const altSong = await altGetSongById(id.slice(4));
        if (!altSong) return json({ error: "Song not found" }, 404);
        return json(toAppSong(altSong));
      }
      const song = await resolveSongById(id);
      if (!song) return json({ error: "Song not found" }, 404);
      return json(song);
    }

    const albumMatch = pathname.match(/^\/album\/([^/]+)$/);
    if (albumMatch) {
      const id = decodeURIComponent(albumMatch[1]);
      if (id.startsWith("alt_")) {
        const album = await altGetAlbum(id.slice(4));
        if (!album) return json({ error: "Album not found" }, 404);
        return json(album);
      }
      const data = await fetchSaavn({ __call: "content.getAlbumDetails", albumid: id });
      if (!data || data.error) return json({ error: "Album not found" }, 404);
      return json(formatAlbum(data));
    }

    const playlistMatch = pathname.match(/^\/playlist\/([^/]+)$/);
    if (playlistMatch) {
      const id = decodeURIComponent(playlistMatch[1]);
      const data = await fetchSaavn({ __call: "playlist.getDetails", listid: id });
      if (!data || data.error) return json({ error: "Playlist not found" }, 404);
      return json(formatPlaylist(data));
    }

    // Import any YouTube / YT Music playlist by its `list=` id (public or
    // unlisted/"personal" — anything reachable from a signed-out browser).
    // Returns a normalized playlist object whose songs carry the alt_
    // sentinel so the existing alt playback engine can stream them.
    const ytPlaylistMatch = pathname.match(/^\/yt-playlist\/([^/]+)$/);
    if (ytPlaylistMatch) {
      const listId = decodeURIComponent(ytPlaylistMatch[1]);
      const alt = await altGetPlaylist(listId);
      if (!alt) {
        return json(
          {
            error:
              "Couldn't open this playlist. Make sure it's public or unlisted (private playlists need a sign-in).",
          },
          404,
        );
      }
      const songs = alt.songs.map(toAppSong);
      return json({
        id: `yt_${alt.listId}`,
        title: alt.title,
        subtitle: alt.author || "",
        header_desc: alt.description || "",
        type: "playlist" as const,
        image: alt.thumbnail,
        language: "",
        play_count: 0,
        explicit: false,
        fan_count: 0,
        follower_count: 0,
        song_count: songs.length,
        firstname: alt.author || "",
        perma_url: `https://www.youtube.com/playlist?list=${alt.listId}`,
        songs,
      });
    }

    // Resolve a single YouTube video by its id (the ?v= part of a watch
    // URL). Used by the "import single song by URL" feature — accepts any
    // YouTube video link and returns the normalized Song object so the
    // existing alt playback engine can stream it. Tries the existing
    // altGetSongById first (uses /player), then falls back to altGetSongByNext
    // (uses /next, which is more reliable for unsigned requests).
    const ytSongMatch = pathname.match(/^\/yt-song\/([^/]+)$/);
    if (ytSongMatch) {
      const videoId = decodeURIComponent(ytSongMatch[1]);
      let altSong = await altGetSongById(videoId).catch(() => null);
      if (!altSong) {
        altSong = await altGetSongByNext(videoId).catch(() => null);
      }
      if (!altSong) {
        return json(
          { error: "Couldn't open this video. Make sure the link is correct and the video is public." },
          404,
        );
      }
      return json(toAppSong(altSong));
    }

    // YouTube Music "Up Next" / radio watch playlist. Given a videoId,
    // returns YouTube Music's own recommendation for what to play next —
    // the same data YouTube Music shows when you press play on a song.
    // This is the primary recommendation engine for the app's autoplay.
    const watchPlaylistMatch = pathname.match(/^\/watch-playlist\/([^/]+)$/);
    if (watchPlaylistMatch) {
      const videoId = decodeURIComponent(watchPlaylistMatch[1]);
      const limit = Math.min(100, Math.max(5, Number(q.get("limit")) || 50));
      const result = await getWatchPlaylist(videoId, limit);
      if (result.tracks.length === 0) {
        return json({ error: "No watch playlist available for this video." }, 404);
      }
      // Convert WatchTrack[] to Song[] using the same shape as toAppSong.
      const songs = result.tracks.map((t) =>
        toAppSong({
          externalId: t.videoId,
          title: t.title,
          artists: t.artists,
          album: t.album,
          albumId: t.albumId,
          durationSeconds: t.durationSeconds,
          thumbnail: t.thumbnail,
          explicit: t.explicit,
        }),
      );
      return json({
        tracks: songs,
        playlistId: result.playlistId,
        lyricsId: result.lyricsId,
      });
    }

    // Auto-generated radio for the song that is playing. This is the ONE
    // recommendation source the player uses: YouTube Music's own "Up Next"
    // radio (ytmusicapi `get_watch_playlist(radio=True)`), up to 50 songs.
    //   /radio?videoId=<id>            -> radio for a YT Music video id
    //   /radio?title=..&artist=..      -> resolves the song on YT Music first
    // Falls back to an artist search when YT Music returns nothing.
    if (pathname === "/radio") {
      const limit = Math.min(100, Math.max(5, Number(q.get("limit")) || 50));
      const title = (q.get("title") || "").trim();
      const artist = (q.get("artist") || "").trim();
      let videoId = (q.get("videoId") || "").trim();
      if (!videoId) videoId = (await altResolveVideoId(title, artist).catch(() => null)) || "";

      const toSongs = (tracks: { videoId: string; title: string; artists: string; album: string; albumId: string; durationSeconds: number; thumbnail: string; explicit: boolean }[]) =>
        tracks.map((t) =>
          toAppSong({
            externalId: t.videoId,
            title: t.title,
            artists: t.artists,
            album: t.album,
            albumId: t.albumId,
            durationSeconds: t.durationSeconds,
            thumbnail: t.thumbnail,
            explicit: t.explicit,
          }),
        );

      if (videoId) {
        const result = await getWatchPlaylist(videoId, limit);
        if (result.tracks.length > 0) {
          return json({
            source: "ytmusic-radio",
            seedVideoId: videoId,
            playlistId: result.playlistId,
            tracks: toSongs(result.tracks),
          });
        }
      }

      // Fallback ("alt source"): songs by the same artist from the catalog.
      const fallbackQuery = (artist || title).trim();
      if (fallbackQuery) {
        const alt = await altSearchSongs(fallbackQuery, Math.min(limit, 40)).catch(() => []);
        if (alt.length > 0) {
          return json({
            source: "ytmusic-search",
            seedVideoId: videoId || null,
            playlistId: null,
            tracks: alt.map(toAppSong),
          });
        }
      }
      return json({ error: "No recommendations available for this song." }, 404);
    }

    const artistMatch = pathname.match(/^\/artist\/([^/]+)$/);
    if (artistMatch) {
      const id = decodeURIComponent(artistMatch[1]);
      const page = q.get("page") || "0";
      const limit = q.get("limit") || "20";
      const data = await fetchSaavn({
        __call: "artist.getArtistPageDetails",
        artistId: id,
        p: page,
        n_song: limit,
        n_album: limit,
        subreq: "",
        category: "",
        sort_order: "",
      });
      if (!data || data.error) return json({ error: "Artist not found" }, 404);
      return json({
        artist: formatArtist(data),
        topSongs: Array.isArray(data.topSongs) ? data.topSongs.map(formatSong).filter(Boolean) : [],
        topAlbums: Array.isArray(data.topAlbums) ? data.topAlbums.map(formatAlbum).filter(Boolean) : [],
        playlists: Array.isArray(data.dedicated_artist_playlist)
          ? data.dedicated_artist_playlist.map(formatPlaylist).filter(Boolean)
          : [],
        similarArtists: Array.isArray(data.similarArtists)
          ? data.similarArtists.map(formatArtist).filter(Boolean)
          : [],
        bio: cleanText(data.bio || ""),
        fan_count: data.fan_count || 0,
      });
    }

    const lyricsMatch = pathname.match(/^\/lyrics\/([^/]+)$/);
    if (lyricsMatch) {
      const id = decodeURIComponent(lyricsMatch[1]);

      // --- Helper: try to fetch lyrics from the primary (JioSaavn) catalog
      // by searching for a song by title+artist and then resolving its
      // lyrics_id. Used as a fallback when the secondary (YT Music) catalog
      // has no lyrics for a given video. -----------------------------------
      const title = q.get("title") || "";
      const artist = q.get("artist") || "";
      const album = q.get("album") || "";
      const durationSec = Number(q.get("duration")) || 0;
      async function fetchSaavnLyricsBySearch(): Promise<{
        lyrics: string;
        copyright: string;
        snippet: string;
      } | null> {
        if (!title) return null;
        const searchQuery = artist ? `${title} ${artist}` : title;
        try {
          const searchData = await fetchSaavn({
            __call: "search.getResults",
            q: searchQuery,
            p: "1",
            n: "8",
          });
          const songs = extractList(searchData).map(formatSong).filter(Boolean);
          if (songs.length === 0) return null;
          // Try each candidate song in order — the has_lyrics flag isn't
          // always set in search results, so we attempt lyrics fetch for
          // the first few songs and return the first that works.
          for (const song of songs.slice(0, 5)) {
            if (!song) continue;
            const lid = song.lyrics_id || song.id;
            if (!lid) continue;
            try {
              const lyricsData = await fetchSaavn({
                __call: "lyrics.getLyrics",
                lyrics_id: lid,
              });
              if (!lyricsData || !lyricsData.lyrics) continue;
              const cleanLyrics = String(lyricsData.lyrics)
                .replace(/<br\s*\/?>/gi, "\n")
                .replace(/"/g, '"')
                .replace(/&/g, "&")
                .replace(/&#039;/g, "'")
                .trim();
              if (!cleanLyrics || cleanLyrics.length < 10) continue;
              return {
                lyrics: cleanLyrics,
                snippet: cleanText(lyricsData.snippet || ""),
                copyright: cleanText(
                  lyricsData.lyrics_copyright ||
                    lyricsData.copyright ||
                    "Powered by Elite Music",
                ),
              };
            } catch {
              // Try the next candidate
            }
          }
          return null;
        } catch {
          return null;
        }
      }

      // --- LRCLIB: try the public LRCLIB service FIRST because it often
      // returns word-synced lyrics (LRC format) which gives the best
      // karaoke-style experience. Falls through to YT Music / JioSaavn
      // if LRCLIB has no match. ---------------------------------------------
      if (title) {
        const lrclibResult = await searchLrclib(
          title,
          artist || undefined,
          album || undefined,
          durationSec || undefined,
        ).catch(() => null);
        if (lrclibResult) {
          return json({
            lyrics: lrclibResult.syncedLyrics || lrclibResult.plainLyrics || "",
            snippet: "",
            copyright: "Lyrics from LRCLIB",
            synced: !!lrclibResult.syncedLyrics && lrclibResult.lines.length > 1,
            lines: lrclibResult.lines,
          });
        }
      }

      if (id.startsWith("alt_")) {
        const altLyrics = await altGetLyrics(id.slice(4));
        if (altLyrics) {
          return json({
            lyrics: altLyrics.lyrics,
            snippet: "",
            copyright: altLyrics.copyright || "Powered by Elite Music",
            synced: altLyrics.synced,
            lines: altLyrics.lines,
          });
        }
        // Fallback: search the primary catalog (JioSaavn) for a song
        // matching this video's title+artist and use its lyrics. This
        // dramatically increases lyrics coverage for YouTube-sourced
        // songs that don't have YT Music lyrics.
        const saavnLyrics = await fetchSaavnLyricsBySearch();
        if (saavnLyrics) {
          return json({
            lyrics: saavnLyrics.lyrics,
            snippet: saavnLyrics.snippet,
            copyright: saavnLyrics.copyright,
            synced: false,
          });
        }
        return json({ error: "Lyrics not found for this song" }, 404);
      }

      const data = await fetchSaavn({ __call: "lyrics.getLyrics", lyrics_id: id });
      if (!data || !data.lyrics) {
        // Even for primary-catalog songs, the lyrics_id might be stale.
        // Try searching by title+artist as a last resort.
        const saavnLyrics = await fetchSaavnLyricsBySearch();
        if (saavnLyrics) {
          return json({
            lyrics: saavnLyrics.lyrics,
            snippet: saavnLyrics.snippet,
            copyright: saavnLyrics.copyright,
            synced: false,
          });
        }
        return json({ error: "Lyrics not found for this song" }, 404);
      }
      const cleanLyrics = String(data.lyrics)
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/"/g, '"')
        .replace(/&/g, "&")
        .replace(/&#039;/g, "'")
        .trim();
      return json({
        lyrics: cleanLyrics,
        snippet: cleanText(data.snippet || ""),
        copyright: cleanText(data.lyrics_copyright || data.copyright || "Powered by Elite Music"),
      });
    }

    const recoMatch = pathname.match(/^\/recommendations\/([^/]+)$/);
    if (recoMatch) {
      const id = decodeURIComponent(recoMatch[1]);
      if (id.startsWith("alt_")) {
        return json({ results: [] });
      }
      const data = await fetchSaavn({ __call: "reco.getreco", pid: id });
      const recommendations = Array.isArray(data) ? data.map(formatSong).filter(Boolean) : [];
      return json({ results: recommendations });
    }

    if (pathname === "/trending") {
      const lang = q.get("language") || "hindi";
      const query = lang ? `${lang} top trending hits` : "top trending hits";
      const data = await fetchSaavn({ __call: "search.getResults", q: query, p: "1", n: "30" });
      const songs = extractList(data).map(formatSong).filter(Boolean);
      return json({ results: songs, language: lang });
    }

    if (pathname === "/stream") {
      return await handleStream(request, q.get("url") || "");
    }

    if (pathname === "/download") {
      return await handleDownload(q.get("id") || "", q.get("filename") || "track");
    }

    return json({ error: `Unknown endpoint ${pathname}` }, 404);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Music API error";
    console.error("Music API error:", pathname, message);
    return json({ error: message }, 500);
  }
}
