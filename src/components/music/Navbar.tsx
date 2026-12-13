import React, { useState, useEffect, useRef } from "react";
import {
  Search,
  Compass,
  TrendingUp,
  Library,
  X,
  Play,
  Music,
  Disc,
  Users,
  Sliders,
  ChevronDown,
  Youtube,
} from "lucide-react";
import { ActiveTab, QualitySetting, Song } from "@/lib/music/types";
import { usePlayer } from "@/context/player-context";
import { Marquee } from "./Marquee";

interface NavbarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  onSearchSubmit: (query: string) => void;
  onSelectAlbum: (albumId: string) => void;
  onSelectPlaylist: (playlistId: string) => void;
  onSelectArtist: (artistId: string) => void;
  /** Opens the global "Import from YouTube" modal. */
  onOpenImport?: (mode: "song" | "playlist") => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  onSearchSubmit,
  onSelectAlbum,
  onSelectPlaylist,
  onSelectArtist,
  onOpenImport,
}) => {
  const { quality, setQuality, playSong, likedSongs } = usePlayer();
  const [searchQuery, setSearchQuery] = useState("");
  const [suggestions, setSuggestions] = useState<{
    topquery: unknown[];
    songs: Song[];
    albums: { id: string; title: string; image?: string; primary_artists?: string; subtitle?: string }[];
    playlists: unknown[];
    artists: { id: string; name: string; image?: string }[];
  }>({
    topquery: [],
    songs: [],
    albums: [],
    playlists: [],
    artists: [],
  });
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [importMenuOpen, setImportMenuOpen] = useState(false);

  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const importContainerRef = useRef<HTMLDivElement | null>(null);
  const qualityContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setSuggestions({ topquery: [], songs: [], albums: [], playlists: [], artists: [] });
      setShowSuggestions(false);
      return;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/suggest?q=${encodeURIComponent(searchQuery.trim())}`, {
          signal: ctrl.signal,
        });
        if (res.ok) {
          const data = await res.json();
          if (ctrl.signal.aborted) return;
          // Never trust the response shape: a malformed body must not blank the whole app.
          const list = (v: unknown) => (Array.isArray(v) ? v : []);
          setSuggestions({
            topquery: list(data?.topquery),
            songs: list(data?.songs),
            albums: list(data?.albums),
            playlists: list(data?.playlists),
            artists: list(data?.artists),
          });
          setShowSuggestions(true);
        }
      } catch (err) {
        if (!ctrl.signal.aborted) console.error("Suggest error:", err);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      ctrl.abort(); // a slow earlier response must never overwrite newer suggestions
    };
  }, [searchQuery]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      // Only close a dropdown if the click was OUTSIDE its own container.
      // This prevents the race where mousedown unmounts a menu item before
      // its click event can fire.
      if (searchContainerRef.current && !searchContainerRef.current.contains(target)) {
        setShowSuggestions(false);
      }
      if (qualityContainerRef.current && !qualityContainerRef.current.contains(target)) {
        setShowQualityMenu(false);
      }
      if (importContainerRef.current && !importContainerRef.current.contains(target)) {
        setImportMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && searchQuery.trim()) {
      setShowSuggestions(false);
      onSearchSubmit(searchQuery.trim());
    }
  };

  const navBtn = (id: ActiveTab, label: string, Icon: typeof Compass) => (
    <button
      id={`nav-${id}`}
      onClick={() => setActiveTab(id)}
      className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-10 ${
        activeTab === id ? "bg-fg/10 text-accent" : "text-muted hover:text-fg"
      }`}
    >
      <Icon className="w-3.5 h-3.5" />
      {label}
      {id === "library" && likedSongs.length > 0 && (
        <span className="ml-0.5 px-1.5 text-[10px] rounded-full bg-bg text-accent tabular">
          {likedSongs.length}
        </span>
      )}
    </button>
  );

  return (
    <header className="sticky top-0 z-40 w-full bg-bg/90 backdrop-blur-xl border-b border-border">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-5 shrink-0">
          <button
            id="brand-logo"
            className="flex items-center gap-2.5 select-none"
            onClick={() => setActiveTab("home")}
          >
            <span className="w-8 h-8 rounded-lg bg-accent text-accent-fg flex items-center justify-center">
              <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
              </svg>
            </span>
            <span className="flex flex-col items-start leading-none">
              <span className="font-display text-[17px] text-fg tracking-tight">Elite</span>
              <span className="text-[10px] uppercase tracking-[0.18em] text-muted mt-0.5">Music</span>
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-0.5 p-1 rounded-xl bg-surface border border-border">
            {navBtn("home", "Home", Compass)}
            {navBtn("search", "Search", Search)}
            {navBtn("charts", "Charts", TrendingUp)}
            {navBtn("library", "Library", Library)}
          </nav>
        </div>

        <div ref={searchContainerRef} className="relative flex-1 max-w-md">
          <div className="relative flex items-center">
            <Search className="absolute left-3.5 w-4 h-4 text-muted pointer-events-none" />
            <input
              id="main-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              onFocus={() => {
                if (searchQuery.trim()) setShowSuggestions(true);
              }}
              placeholder="Search the full catalog…"
              className="w-full bg-surface border border-border rounded-full pl-9 pr-9 py-2.5 text-xs text-fg placeholder:text-muted focus:outline-none focus:border-accent/40"
            />
            {searchQuery && (
              <button
                onClick={() => {
                  setSearchQuery("");
                  setShowSuggestions(false);
                }}
                className="absolute right-3 text-muted hover:text-fg min-h-8 min-w-8 flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {showSuggestions && (
            <div className="absolute top-12 left-0 right-0 z-50 max-h-[70vh] overflow-y-auto bg-surface border border-border rounded-2xl shadow-2xl p-2 space-y-3 custom-scrollbar">
              <button
                className="w-full p-2.5 rounded-xl hover:bg-fg/5 flex items-center justify-between text-xs text-muted"
                onClick={() => {
                  setShowSuggestions(false);
                  onSearchSubmit(searchQuery.trim());
                }}
              >
                <span className="flex items-center gap-2">
                  <Search className="w-3.5 h-3.5 text-accent" />
                  Search for <strong className="text-fg">“{searchQuery}”</strong>
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded border border-border">Enter</span>
              </button>

              {suggestions.songs.length > 0 && (
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-muted px-2 py-1 flex items-center gap-1.5">
                    <Music className="w-3 h-3 text-accent" /> Songs
                  </div>
                  {suggestions.songs.slice(0, 5).map((s) => (
                    <button
                      key={`sug-song-${s.id}`}
                      className="group w-full flex items-center justify-between p-2 rounded-xl hover:bg-fg/5"
                      onClick={() => {
                        playSong(s, suggestions.songs);
                        setShowSuggestions(false);
                      }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={s.image || ""}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="w-8 h-8 rounded-lg object-cover shrink-0 bg-bg"
                        />
                        <div className="truncate text-left">
                          <p className="text-xs font-semibold text-fg truncate"><Marquee>{s.title}</Marquee></p>
                          <p className="text-[10px] text-muted truncate">
                            <Marquee>{s.singers || s.primary_artists || s.subtitle}</Marquee>
                          </p>
                        </div>
                      </div>
                      <span className="w-6 h-6 rounded-full bg-accent text-accent-fg flex items-center justify-center opacity-0 group-hover:opacity-100">
                        <Play className="w-3 h-3 fill-current ml-0.5" />
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {suggestions.albums.length > 0 && (
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-muted px-2 py-1 flex items-center gap-1.5">
                    <Disc className="w-3 h-3 text-accent" /> Albums
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {suggestions.albums.slice(0, 4).map((al) => (
                      <button
                        key={`sug-album-${al.id}`}
                        className="flex items-center gap-2 p-1.5 rounded-xl hover:bg-fg/5 text-left"
                        onClick={() => {
                          onSelectAlbum(al.id);
                          setShowSuggestions(false);
                        }}
                      >
                        <img
                          src={al.image || ""}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="w-8 h-8 rounded-lg object-cover shrink-0 bg-bg"
                        />
                        <div className="truncate">
                          <p className="text-xs font-medium text-fg truncate"><Marquee>{al.title}</Marquee></p>
                          <p className="text-[10px] text-muted truncate">
                            <Marquee>{al.primary_artists || al.subtitle || "Album"}</Marquee>
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {suggestions.artists.length > 0 && (
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-muted px-2 py-1 flex items-center gap-1.5">
                    <Users className="w-3 h-3 text-accent" /> Artists
                  </div>
                  <div className="flex gap-2 overflow-x-auto pb-1 custom-scrollbar">
                    {suggestions.artists.slice(0, 5).map((art) => (
                      <button
                        key={`sug-art-${art.id}`}
                        className="flex items-center gap-2 p-1.5 pr-3 rounded-full bg-bg hover:bg-fg/5 shrink-0 border border-border"
                        onClick={() => {
                          onSelectArtist(art.id);
                          setShowSuggestions(false);
                        }}
                      >
                        <img
                          src={art.image || ""}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="w-6 h-6 rounded-full object-cover shrink-0"
                        />
                        <span className="text-xs font-medium text-fg">{art.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Import from YouTube — opens the global ImportModal. Always
              visible so the user can import a single song or a whole
              playlist from any page. */}
          {onOpenImport && (
            <div className="relative" ref={importContainerRef}>
              <button
                id="nav-import-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setImportMenuOpen(!importMenuOpen);
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-surface border border-border text-xs font-semibold text-muted hover:text-fg min-h-10 transition-colors"
                title="Import a song or playlist from a YouTube link"
              >
                <Youtube className="w-3.5 h-3.5 text-red-500" />
                <span className="hidden sm:inline">Import</span>
                <ChevronDown className="w-3 h-3" />
              </button>
              {importMenuOpen && (
                <div
                  className="absolute right-0 top-12 z-50 w-56 p-2 bg-surface border border-border rounded-2xl shadow-2xl space-y-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-muted">
                    Import from YouTube
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setImportMenuOpen(false);
                      onOpenImport("song");
                    }}
                    className="w-full px-3 py-2.5 rounded-xl text-xs font-medium text-left flex items-center gap-2.5 text-muted hover:bg-fg/5 hover:text-fg min-h-10"
                  >
                    <Music className="w-4 h-4 text-accent shrink-0" />
                    <div className="flex flex-col">
                      <span className="text-fg font-semibold">Single song</span>
                      <span className="text-[10px] text-muted">Paste a video link, play it now</span>
                    </div>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setImportMenuOpen(false);
                      onOpenImport("playlist");
                    }}
                    className="w-full px-3 py-2.5 rounded-xl text-xs font-medium text-left flex items-center gap-2.5 text-muted hover:bg-fg/5 hover:text-fg min-h-10"
                  >
                    <Library className="w-4 h-4 text-accent shrink-0" />
                    <div className="flex flex-col">
                      <span className="text-fg font-semibold">Whole playlist</span>
                      <span className="text-[10px] text-muted">Public, unlisted, or radio mix</span>
                    </div>
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="relative hidden sm:block" ref={qualityContainerRef}>
            <button
              id="quality-selector-btn"
              onClick={() => setShowQualityMenu(!showQualityMenu)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-surface border border-border text-xs font-semibold text-muted hover:text-fg min-h-10"
            >
              <Sliders className="w-3.5 h-3.5 text-accent" />
              <span className="font-mono text-accent text-xs">{quality}</span>
              <ChevronDown className="w-3 h-3" />
            </button>

            {showQualityMenu && (
              <div className="absolute right-0 top-12 z-50 w-48 p-2 bg-surface border border-border rounded-2xl shadow-2xl space-y-1">
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-muted">
                  Audio quality
                </div>
                {(["320kbps", "160kbps", "96kbps"] as QualitySetting[]).map((q) => (
                  <button
                    key={q}
                    onClick={() => {
                      setQuality(q);
                      setShowQualityMenu(false);
                    }}
                    className={`w-full px-3 py-2 rounded-xl text-xs font-medium text-left flex items-center justify-between min-h-10 ${
                      quality === q ? "bg-accent/15 text-accent" : "text-muted hover:bg-fg/5"
                    }`}
                  >
                    <span>
                      {q === "320kbps" ? "320 kbps HD" : q === "160kbps" ? "160 kbps" : "96 kbps"}
                    </span>
                    {quality === q && <span className="w-1.5 h-1.5 rounded-full bg-accent" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
