import React, { useState, useEffect, useRef } from "react";
import {
  Search,
  Music,
  Disc,
  Radio,
  Users,
  Loader2,
  Sparkles,
  TrendingUp,
  ChevronDown,
  ArrowLeft,
} from "lucide-react";
import { SearchResults, Song } from "@/lib/music/types";
import { SongRow } from "@/components/music/SongRow";
import { notify } from "@/lib/music/notify";
import { AlbumCard, PlaylistCard, ArtistCard } from "@/components/music/Cards";

interface SearchViewProps {
  initialQuery?: string;
  onSelectAlbum: (albumId: string) => void;
  onSelectPlaylist: (playlistId: string) => void;
  onSelectArtist: (artistId: string) => void;
  onAddToPlaylist: (song: Song) => void;
  onBack?: () => void;
}

type SearchCategory = "all" | "songs" | "albums" | "playlists" | "artists";

const POPULAR_SEARCHES = [
  "Arijit Singh",
  "Brazilian phonk",
  "Shreya Ghoshal",
  "AP Dhillon",
  "Sidhu Moosewala",
  "Anirudh Ravichander",
  "Taylor Swift",
  "The Weeknd",
  "K-pop",
  "Lofi beats",
  "AR Rahman",
  "Diljit Dosanjh",
];

const GENRES = [
  { name: "Bollywood", query: "Bollywood hits" },
  { name: "Punjabi", query: "Punjabi top hits" },
  { name: "Phonk", query: "brazilian phonk" },
  { name: "Brazilian Funk", query: "brazilian funk" },
  { name: "Romantic", query: "Romantic Hindi love songs" },
  { name: "Lofi", query: "Hindi lofi chill beats" },
  { name: "Party", query: "Party dance hits" },
  { name: "Indie", query: "Indian indie pop songs" },
  { name: "Tamil", query: "Tamil top hits" },
  { name: "Telugu", query: "Telugu top hits" },
  { name: "K-Pop", query: "kpop hits" },
  { name: "Global Pop", query: "english pop hits" },
];

export const SearchView: React.FC<SearchViewProps> = ({
  initialQuery = "",
  onSelectAlbum,
  onSelectPlaylist,
  onSelectArtist,
  onAddToPlaylist,
  onBack,
}) => {
  const [query, setQuery] = useState(initialQuery);
  const [activeCategory, setActiveCategory] = useState<SearchCategory>("all");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [nextPage, setNextPage] = useState(2);
  const [hasMore, setHasMore] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  // Only the most recent search may update the screen; older in-flight requests are cancelled.
  const searchSeq = useRef(0);
  const searchAbort = useRef<AbortController | null>(null);
  const moreAbort = useRef<AbortController | null>(null);

  const applyPayload = (data: any, category: SearchCategory, append = false) => {
    const incomingSongs = data.songs || data.results || [];
    const incomingAlbums = data.albums || (category === "albums" ? data.results || [] : []);
    const incomingPlaylists = data.playlists || (category === "playlists" ? data.results || [] : []);
    const incomingArtists = data.artists || (category === "artists" ? data.results || [] : []);

    setResults((prev) => {
      if (!append || !prev) {
        return {
          songs: category === "albums" || category === "playlists" || category === "artists" ? [] : incomingSongs,
          albums: category === "songs" || category === "playlists" || category === "artists" ? [] : (incomingAlbums as SearchResults["albums"]),
          playlists:
            category === "songs" || category === "albums" || category === "artists"
              ? []
              : (incomingPlaylists as SearchResults["playlists"]),
          artists:
            category === "songs" || category === "albums" || category === "playlists"
              ? []
              : (incomingArtists as SearchResults["artists"]),
          total: data.total || data.totalSongs,
          totalSongs: data.totalSongs || data.total,
          totalAlbums: data.totalAlbums,
          totalPlaylists: data.totalPlaylists,
          totalArtists: data.totalArtists,
          nextPage: data.nextPage,
          hasMore: data.hasMore,
          queries: data.queries,
          correctedQuery: data.correctedQuery,
          topQuery: data.topQuery,
        };
      }
      const seen = new Set(prev.songs.map((s) => s.id));
      const extraSongs = incomingSongs.filter((s: Song) => s?.id && !seen.has(s.id));
      return {
        ...prev,
        songs: [...prev.songs, ...extraSongs],
        nextPage: data.nextPage,
        hasMore: data.hasMore,
        total: data.total || prev.total,
        totalSongs: data.totalSongs || data.total || prev.totalSongs,
      };
    });
    setNextPage(data.nextPage || 2);
    setHasMore(Boolean(data.hasMore));
  };

  const friendlyError = () =>
    typeof navigator !== "undefined" && navigator.onLine === false
      ? "You're offline. Check your connection and try again."
      : "Search is temporarily unavailable. Please try again in a moment.";

  const executeSearch = async (searchTerm: string, category: SearchCategory = "all") => {
    const q = searchTerm.trim();
    if (!q) return;

    searchAbort.current?.abort();
    moreAbort.current?.abort();
    const ctrl = new AbortController();
    searchAbort.current = ctrl;
    const seq = ++searchSeq.current;

    setLoading(true);
    setLoadingMore(false);
    setSearchedQuery(q);
    setHasMore(false);
    setSearchError(null);

    try {
      const url =
        category === "all"
          ? `/api/search?q=${encodeURIComponent(q)}&type=all&limit=40`
          : `/api/search?q=${encodeURIComponent(q)}&type=${category}&page=1&limit=40`;
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`Search failed (${res.status})`);
      const data = await res.json();
      if (seq !== searchSeq.current) return; // a newer search took over
      applyPayload(data, category);
    } catch (err) {
      if (ctrl.signal.aborted || seq !== searchSeq.current) return;
      console.error("Search failed:", err);
      setResults(null);
      setSearchError(friendlyError());
    } finally {
      if (seq === searchSeq.current) setLoading(false);
    }
  };

  const loadMore = async () => {
    if (!searchedQuery || loadingMore || loading || !hasMore) return;
    moreAbort.current?.abort();
    const ctrl = new AbortController();
    moreAbort.current = ctrl;
    const seq = searchSeq.current;
    setLoadingMore(true);
    try {
      const type = activeCategory === "all" ? "songs" : activeCategory;
      const res = await fetch(
        `/api/search?q=${encodeURIComponent(searchedQuery)}&type=${type}&page=${nextPage}&limit=40`,
        { signal: ctrl.signal },
      );
      if (!res.ok) throw new Error(`Load more failed (${res.status})`);
      const data = await res.json();
      if (seq !== searchSeq.current) return;
      applyPayload(data, type === "songs" ? "songs" : activeCategory, true);
    } catch (err) {
      if (ctrl.signal.aborted) return;
      console.error("Load more failed:", err);
      notify("Couldn't load more results. Please try again.", "error");
    } finally {
      if (moreAbort.current === ctrl) setLoadingMore(false);
    }
  };

  useEffect(
    () => () => {
      searchAbort.current?.abort();
      moreAbort.current?.abort();
    },
    [],
  );

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery);
      executeSearch(initialQuery, activeCategory);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  const handleCategoryChange = (category: SearchCategory) => {
    setActiveCategory(category);
    if (searchedQuery) {
      executeSearch(searchedQuery, category);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    executeSearch(query, activeCategory);
  };

  const hasAnyResults =
    results &&
    (results.songs.length > 0 ||
      results.albums.length > 0 ||
      results.playlists.length > 0 ||
      results.artists.length > 0);

  const songTotal = results?.totalSongs || results?.total || results?.songs.length || 0;

  return (
    <div className="space-y-8 pb-8">
      <div className="space-y-4">
        {onBack && (
          <button
            onClick={onBack}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-gray-300 hover:text-white transition-colors min-h-9 w-fit"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back
          </button>
        )}
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted">Catalog</p>
          <h1 className="font-display text-3xl text-fg mt-1">Search the full library</h1>
        </div>
        <form onSubmit={handleSearchSubmit} className="relative flex items-center max-w-2xl">
          <Search className="absolute left-4 w-4 h-4 text-muted pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Songs, artists, albums, phonk, playlists…"
            className="w-full bg-surface border border-border focus:border-accent/50 rounded-xl pl-11 pr-28 py-3.5 text-sm text-fg placeholder:text-muted outline-none transition-colors"
          />
          <button
            type="submit"
            className="absolute right-2 px-4 py-2 rounded-lg bg-accent text-accent-fg font-semibold text-xs transition-transform active:scale-95 min-h-10"
          >
            Search
          </button>
        </form>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
          {(
            [
              { id: "all", label: "All" },
              { id: "songs", label: "Songs" },
              { id: "albums", label: "Albums" },
              { id: "playlists", label: "Playlists" },
              { id: "artists", label: "Artists" },
            ] as const
          ).map((cat) => (
            <button
              key={cat.id}
              onClick={() => handleCategoryChange(cat.id)}
              className={`px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-colors min-h-10 ${
                activeCategory === cat.id
                  ? "bg-accent text-accent-fg"
                  : "bg-surface text-muted border border-border hover:text-fg"
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {loading && (
        <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted">
          <Loader2 className="w-8 h-8 animate-spin text-accent" />
          <p className="text-xs">Searching the full catalog for “{searchedQuery}”…</p>
        </div>
      )}

      {!loading && results && hasAnyResults && (
        <div className="space-y-10">
          {results.correctedQuery && (
            <p className="text-xs text-muted">
              Also included matches for{" "}
              <span className="text-fg font-medium">“{results.correctedQuery}”</span>
              {songTotal ? (
                <span className="tabular"> · {songTotal.toLocaleString()} songs in catalog</span>
              ) : null}
            </p>
          )}

          {results.songs.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-lg font-display text-fg flex items-center gap-2">
                  <Music className="w-4 h-4 text-accent" /> Songs
                </h3>
                <span className="text-xs text-muted tabular">
                  Showing {results.songs.length}
                  {songTotal > results.songs.length ? ` of ${songTotal.toLocaleString()}` : ""} tracks
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                {results.songs.map((song, idx) => (
                  <SongRow
                    key={`search-song-${song.id}-${idx}`}
                    song={song}
                    index={idx}
                    queueContext={results.songs}
                    onAlbumClick={onSelectAlbum}
                    onArtistClick={onSelectArtist}
                    onAddToPlaylist={onAddToPlaylist}
                  />
                ))}
              </div>
              {hasMore && (activeCategory === "all" || activeCategory === "songs") && (
                <div className="flex justify-center pt-2">
                  <button
                    onClick={loadMore}
                    disabled={loadingMore}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-surface border border-border text-xs font-semibold text-fg hover:border-accent/40 min-h-11"
                  >
                    {loadingMore ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                    Load more songs
                  </button>
                </div>
              )}
            </section>
          )}

          {results.albums.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-lg font-display text-fg flex items-center gap-2">
                <Disc className="w-4 h-4 text-accent" /> Albums
                {results.totalAlbums ? (
                  <span className="text-xs text-muted font-sans font-medium tabular">
                    {results.totalAlbums.toLocaleString()}
                  </span>
                ) : null}
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
                {results.albums.map((album) => (
                  <AlbumCard
                    key={`search-album-${album.id}`}
                    album={album}
                    onClick={() => onSelectAlbum(album.id)}
                  />
                ))}
              </div>
            </section>
          )}

          {results.playlists.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-lg font-display text-fg flex items-center gap-2">
                <Radio className="w-4 h-4 text-accent" /> Playlists
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
                {results.playlists.map((pl) => (
                  <PlaylistCard
                    key={`search-pl-${pl.id}`}
                    playlist={pl}
                    onClick={() => onSelectPlaylist(pl.id)}
                  />
                ))}
              </div>
            </section>
          )}

          {results.artists.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-lg font-display text-fg flex items-center gap-2">
                <Users className="w-4 h-4 text-accent" /> Artists
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
                {results.artists.map((artist) => (
                  <ArtistCard
                    key={`search-art-${artist.id}`}
                    artist={artist}
                    onClick={() => onSelectArtist(artist.id || artist.name)}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {!loading && searchedQuery && searchError && (
        <div role="alert" className="flex flex-col items-center justify-center py-20 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-surface border border-border flex items-center justify-center text-muted">
            <Search className="w-6 h-6" />
          </div>
          <h3 className="text-base font-display text-fg">Couldn&apos;t load results</h3>
          <p className="text-xs text-muted max-w-sm">{searchError}</p>
          <button
            onClick={() => executeSearch(searchedQuery, activeCategory)}
            className="mt-1 px-5 h-10 rounded-full bg-accent text-black text-xs font-bold active:scale-95"
          >
            Try again
          </button>
        </div>
      )}

      {!loading && searchedQuery && !searchError && !hasAnyResults && (
        <div className="flex flex-col items-center justify-center py-20 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-surface border border-border flex items-center justify-center text-muted">
            <Search className="w-6 h-6" />
          </div>
          <h3 className="text-base font-display text-fg">No results for “{searchedQuery}”</h3>
          <p className="text-xs text-muted max-w-sm">
            Try a different spelling, an artist name, or a genre like Brazilian phonk.
          </p>
        </div>
      )}

      {!searchedQuery && (
        <div className="space-y-10">
          <div className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-accent" /> Popular searches
            </h3>
            <div className="flex flex-wrap gap-2">
              {POPULAR_SEARCHES.map((term) => (
                <button
                  key={term}
                  onClick={() => {
                    setQuery(term);
                    executeSearch(term, activeCategory);
                  }}
                  className="px-3.5 py-2 rounded-full bg-surface border border-border text-xs font-medium text-muted hover:text-fg min-h-10"
                >
                  {term}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-accent" /> Browse moods
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {GENRES.map((genre) => (
                <button
                  key={genre.name}
                  onClick={() => {
                    setQuery(genre.query);
                    setActiveCategory("songs");
                    executeSearch(genre.query, "songs");
                  }}
                  className="group relative p-5 rounded-2xl bg-surface border border-border text-left hover:border-accent/30 transition-colors min-h-24"
                >
                  <h4 className="text-sm font-semibold text-fg">{genre.name}</h4>
                  <span className="text-[11px] text-muted mt-2 block">Open catalog</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
