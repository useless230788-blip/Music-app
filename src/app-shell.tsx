import React, { useEffect, useState } from "react";
import { PlayerProvider, usePlayer } from "@/context/player-context";
import { Navbar } from "@/components/music/Navbar";
import { BottomNav } from "@/components/music/BottomNav";
import { PlayerBar } from "@/components/music/PlayerBar";
import { PopupPlayer } from "@/components/music/PopupPlayer";
import { Toaster } from "@/components/music/Toaster";
import { LyricsModal } from "@/components/music/LyricsModal";
import { AddToPlaylistModal } from "@/components/music/AddToPlaylistModal";
import { ImportModal } from "@/components/music/ImportModal";
import { SONG_SHARE_PARAM } from "@/lib/music/share";

import { HomeView } from "@/views/HomeView";
import { SearchView } from "@/views/SearchView";
import { ChartsView } from "@/views/ChartsView";
import { LibraryView } from "@/views/LibraryView";
import { AlbumView } from "@/views/AlbumView";
import { PlaylistView } from "@/views/PlaylistView";
import { ArtistView } from "@/views/ArtistView";
import { ActiveTab, Song } from "@/lib/music/types";

const MainLayout: React.FC = () => {
  const { currentSong, playSong } = usePlayer();
  const [activeTab, setActiveTab] = useState<ActiveTab>("home");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [selectedArtistId, setSelectedArtistId] = useState<string | null>(null);
  const [playlistModalSong, setPlaylistModalSong] = useState<Song | null>(null);

  // Global "Import from YouTube" modal — opened from the Navbar's Import
  // button (or the Library tab's buttons) and accessible from any page.
  // Supports both single-song and whole-playlist imports.
  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);
  const [importModalMode, setImportModalMode] = useState<"song" | "playlist">("song");

  const openImportModal = (mode: "song" | "playlist" = "song") => {
    setImportModalMode(mode);
    setImportModalOpen(true);
  };

  // Deep link support: a shared song URL looks like `<origin>/?song=<id>`
  // (see buildSongShareUrl). On first load, resolve that id and start
  // playing it instead of dropping the visitor on a bare homepage.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sharedSongId = params.get(SONG_SHARE_PARAM);
    if (!sharedSongId) return;

    let cancelled = false;
    fetch(`/api/song/${encodeURIComponent(sharedSongId)}`)
      .then((res) => {
        if (!res.ok) throw new Error("Song not found");
        return res.json();
      })
      .then((song: Song) => {
        if (!cancelled) playSong(song);
      })
      .catch((err) => {
        console.error("Failed to open shared song link:", err);
      })
      .finally(() => {
        // Strip the param either way so refreshing/navigating doesn't
        // keep re-triggering this, and so it doesn't linger once played.
        const url = new URL(window.location.href);
        url.searchParams.delete(SONG_SHARE_PARAM);
        window.history.replaceState({}, "", url.toString());
      });

    return () => {
      cancelled = true;
    };
    // Intentionally only runs once on mount — this is a one-time deep-link
    // check, not something that should re-fire as playSong identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSearchSubmit = (query: string) => {
    setSearchQuery(query);
    setActiveTab("search");
  };

  const handleSelectAlbum = (albumId: string) => {
    setSelectedAlbumId(albumId);
    setActiveTab("album");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSelectPlaylist = (playlistId: string) => {
    setSelectedPlaylistId(playlistId);
    setActiveTab("playlist");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSelectArtist = (artistIdOrName: string) => {
    setSelectedArtistId(artistIdOrName);
    setActiveTab("artist");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Missing / broken artwork: swap any <img> that fails to load for a neutral
  // placeholder (once per element) so layouts never show a broken-image icon.
  // The full-screen player has its own larger-artwork fallback and is skipped.
  useEffect(() => {
    const PLACEHOLDER =
      "data:image/svg+xml;utf8," +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#12151c"/><circle cx="32" cy="32" r="14" fill="none" stroke="#3a4152" stroke-width="3"/><circle cx="32" cy="32" r="3" fill="#3a4152"/></svg>',
      );
    const onImgError = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLImageElement)) return;
      if (el.dataset.fallbackApplied === "1" || el.closest(".ep-art")) return;
      el.dataset.fallbackApplied = "1";
      el.src = PLACEHOLDER;
    };
    document.addEventListener("error", onImgError, true);
    return () => document.removeEventListener("error", onImgError, true);
  }, []);

  const handleBackToBrowse = () => {
    setActiveTab("home");
  };

  const goTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    if (tab !== "search") setSearchQuery("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const padClass = currentSong
    ? "pb-[calc(11.5rem+env(safe-area-inset-bottom))] md:pb-28"
    : "pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-12";

  return (
    <div className="min-h-dvh bg-bg text-fg flex flex-col font-sans selection:bg-accent selection:text-accent-fg">
      <Navbar
        activeTab={activeTab}
        setActiveTab={goTab}
        onSearchSubmit={handleSearchSubmit}
        onSelectAlbum={handleSelectAlbum}
        onSelectPlaylist={handleSelectPlaylist}
        onSelectArtist={handleSelectArtist}
        onOpenImport={openImportModal}
      />

      <main className={`flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-6 ${padClass}`}>
        {activeTab === "home" && (
          <HomeView
            onSelectAlbum={handleSelectAlbum}
            onSelectPlaylist={handleSelectPlaylist}
            onSelectArtist={handleSelectArtist}
            onAddToPlaylist={(song) => setPlaylistModalSong(song)}
          />
        )}

        {activeTab === "search" && (
          <SearchView
            initialQuery={searchQuery}
            onSelectAlbum={handleSelectAlbum}
            onSelectPlaylist={handleSelectPlaylist}
            onSelectArtist={handleSelectArtist}
            onAddToPlaylist={(song) => setPlaylistModalSong(song)}
            onBack={handleBackToBrowse}
          />
        )}

        {activeTab === "charts" && (
          <ChartsView
            onSelectPlaylist={handleSelectPlaylist}
          />
        )}

        {activeTab === "library" && (
          <LibraryView
            onSelectAlbum={handleSelectAlbum}
            onSelectArtist={handleSelectArtist}
            onAddToPlaylist={(song) => setPlaylistModalSong(song)}
            onOpenImport={openImportModal}
          />
        )}

        {activeTab === "album" && selectedAlbumId && (
          <AlbumView
            albumId={selectedAlbumId}
            onBack={handleBackToBrowse}
            onSelectArtist={handleSelectArtist}
            onAddToPlaylist={(song) => setPlaylistModalSong(song)}
          />
        )}

        {activeTab === "playlist" && selectedPlaylistId && (
          <PlaylistView
            playlistId={selectedPlaylistId}
            onBack={handleBackToBrowse}
            onSelectAlbum={handleSelectAlbum}
            onSelectArtist={handleSelectArtist}
            onAddToPlaylist={(song) => setPlaylistModalSong(song)}
          />
        )}

        {activeTab === "artist" && selectedArtistId && (
          <ArtistView
            artistIdOrName={selectedArtistId}
            onBack={handleBackToBrowse}
            onSelectAlbum={handleSelectAlbum}
            onSelectPlaylist={handleSelectPlaylist}
            onSelectArtist={handleSelectArtist}
            onAddToPlaylist={(song) => setPlaylistModalSong(song)}
          />
        )}
      </main>

      <PlayerBar onOpenAlbum={handleSelectAlbum} onOpenArtist={handleSelectArtist} />
      <BottomNav activeTab={activeTab} onChange={goTab} />

      <PopupPlayer onNavigateToAlbum={handleSelectAlbum} onNavigateToArtist={handleSelectArtist} />
      <Toaster />
      <LyricsModal />
      <AddToPlaylistModal song={playlistModalSong} onClose={() => setPlaylistModalSong(null)} />

      {/* Global "Import from YouTube" modal — accessible from any page via
          the Navbar's Import button. Handles both single-song and
          whole-playlist imports. */}
      <ImportModal
        open={importModalOpen}
        initialMode={importModalMode}
        onClose={() => setImportModalOpen(false)}
        onPlaylistImported={() => {
          // After a successful playlist import, jump to the Library tab so
          // the user immediately sees the freshly-imported playlist.
          goTab("library");
        }}
      />
    </div>
  );
};

export function App() {
  return (
    <PlayerProvider>
      <MainLayout />
    </PlayerProvider>
  );
}

export default App;
