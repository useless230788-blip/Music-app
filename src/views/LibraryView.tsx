import React, { useState } from 'react';
import {
  Heart,
  ListMusic,
  History,
  Play,
  Trash2,
  Plus,
  Music2,
  Clock,
  Youtube,
} from 'lucide-react';
import { usePlayer } from '@/context/player-context';
import { SongRow } from '@/components/music/SongRow';
import { Marquee } from '@/components/music/Marquee';
import { Song, UserPlaylist } from '@/lib/music/types';

interface LibraryViewProps {
  onSelectAlbum: (albumId: string) => void;
  onSelectArtist: (artistId: string) => void;
  onAddToPlaylist: (song: Song) => void;
  /** Opens the global Import modal. Library's "Import song" / "Import from
   *  URL" buttons just call up to the global modal so there's one import
   *  UI for the whole app. */
  onOpenImport?: (mode: 'song' | 'playlist') => void;
}

type LibraryTab = 'liked' | 'playlists' | 'history';

export const LibraryView: React.FC<LibraryViewProps> = ({
  onSelectAlbum,
  onSelectArtist,
  onAddToPlaylist,
  onOpenImport,
}) => {
  const {
    likedSongs,
    userPlaylists,
    history,
    playSong,
    createUserPlaylist,
    deleteUserPlaylist,
    removeSongFromUserPlaylist,
  } = usePlayer();

  const [activeTab, setActiveTab] = useState<LibraryTab>('liked');
  const [selectedUserPlaylist, setSelectedUserPlaylist] = useState<UserPlaylist | null>(null);
  const [isCreatingPlaylist, setIsCreatingPlaylist] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const handleCreatePlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const pl = createUserPlaylist(newTitle.trim(), newDesc.trim());
    setNewTitle('');
    setNewDesc('');
    setIsCreatingPlaylist(false);
    setSelectedUserPlaylist(pl);
  };

  const handlePlayLikedAll = () => {
    if (likedSongs.length > 0) {
      playSong(likedSongs[0], likedSongs);
    }
  };

  const handlePlayPlaylistAll = (pl: UserPlaylist) => {
    if (pl.songs.length > 0) {
      playSong(pl.songs[0], pl.songs);
    }
  };

  return (
    <div className="space-y-8 pb-16 animate-in fade-in duration-300">
      {/* Library Tabs Header */}
      <div className="flex items-center justify-between border-b border-white/10 pb-4">
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setActiveTab('liked');
              setSelectedUserPlaylist(null);
            }}
            className={`flex items-center gap-2 px-4 py-2 rounded-2xl text-xs sm:text-sm font-semibold transition-all ${
              activeTab === 'liked' && !selectedUserPlaylist
                ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                : 'text-gray-400 hover:text-white hover:bg-white/5'
            }`}
          >
            <Heart className="w-4 h-4 fill-current text-rose-500" />
            Liked Songs ({likedSongs.length})
          </button>

          <button
            onClick={() => {
              setActiveTab('playlists');
              setSelectedUserPlaylist(null);
            }}
            className={`flex items-center gap-2 px-4 py-2 rounded-2xl text-xs sm:text-sm font-semibold transition-all ${
              activeTab === 'playlists' && !selectedUserPlaylist
                ? 'bg-accent/20 text-accent border border-accent/30'
                : 'text-gray-400 hover:text-white hover:bg-white/5'
            }`}
          >
            <ListMusic className="w-4 h-4 text-accent" />
            Custom Playlists ({userPlaylists.length})
          </button>

          <button
            onClick={() => {
              setActiveTab('history');
              setSelectedUserPlaylist(null);
            }}
            className={`flex items-center gap-2 px-4 py-2 rounded-2xl text-xs sm:text-sm font-semibold transition-all ${
              activeTab === 'history' && !selectedUserPlaylist
                ? 'bg-accent/20 text-accent border border-accent/30'
                : 'text-gray-400 hover:text-white hover:bg-white/5'
            }`}
          >
            <History className="w-4 h-4 text-accent" />
            Listening History ({history.length})
          </button>
        </div>
      </div>

      {/* Selected Custom Playlist Detail View */}
      {selectedUserPlaylist ? (
        <div className="space-y-6">
          <button
            onClick={() => setSelectedUserPlaylist(null)}
            className="text-xs font-semibold text-gray-400 hover:text-white"
          >
            ← Back to all playlists
          </button>

          <div className="flex flex-col sm:flex-row items-center sm:items-end gap-6 p-6 rounded-3xl bg-surface border border-white/10 shadow-2xl">
            <div className="w-36 h-36 rounded-2xl bg-accent/10 border border-accent/20 flex items-center justify-center text-accent shrink-0 shadow-lg">
              <ListMusic className="w-16 h-16" />
            </div>

            <div className="flex-1 text-center sm:text-left min-w-0">
              <span className="text-xs uppercase font-bold text-accent">Custom Playlist</span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white truncate">
                <Marquee>{selectedUserPlaylist.title}</Marquee>
              </h2>
              {selectedUserPlaylist.description && (
                <p className="text-xs text-gray-400 mt-1">{selectedUserPlaylist.description}</p>
              )}
              <p className="text-xs text-gray-500 mt-2">
                {selectedUserPlaylist.songs.length} Tracks • Created on {new Date(selectedUserPlaylist.createdAt).toLocaleDateString()}
              </p>

              <div className="flex items-center gap-3 mt-4 justify-center sm:justify-start">
                <button
                  onClick={() => handlePlayPlaylistAll(selectedUserPlaylist)}
                  disabled={selectedUserPlaylist.songs.length === 0}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-accent hover:bg-accent/90 text-black text-xs font-bold shadow-md shadow-accent/20"
                >
                  <Play className="w-4 h-4 fill-current ml-0.5" /> Play Playlist
                </button>
                <button
                  onClick={() => {
                    deleteUserPlaylist(selectedUserPlaylist.id);
                    setSelectedUserPlaylist(null);
                  }}
                  className="p-2.5 rounded-full bg-white/5 hover:bg-rose-500/20 text-gray-400 hover:text-rose-400 transition-colors border border-white/5"
                  title="Delete playlist"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-1">
            {selectedUserPlaylist.songs.length === 0 ? (
              <p className="text-xs text-gray-500 text-center py-12">
                This playlist has no songs yet. Browse music and click "Add to playlist"!
              </p>
            ) : (
              selectedUserPlaylist.songs.map((song, idx) => (
                <div key={`pl-s-${song.id}-${idx}`} className="relative group">
                  <SongRow
                    song={song}
                    index={idx}
                    queueContext={selectedUserPlaylist.songs}
                    onAlbumClick={onSelectAlbum}
                    onArtistClick={onSelectArtist}
                    onAddToPlaylist={onAddToPlaylist}
                  />
                  <button
                    onClick={() => removeSongFromUserPlaylist(selectedUserPlaylist.id, song.id)}
                    className="absolute right-20 top-1/2 -translate-y-1/2 p-1 text-gray-500 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Remove from this playlist"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      ) : activeTab === 'liked' ? (
        /* Tab 1: Liked Songs */
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Heart className="w-5 h-5 fill-rose-500 text-rose-500" />
                Your Favorite Tracks
              </h2>
              <p className="text-xs text-gray-400">All songs you've marked with a heart</p>
            </div>
            {likedSongs.length > 0 && (
              <button
                onClick={handlePlayLikedAll}
                className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-accent hover:bg-accent/90 text-black text-xs font-bold shadow-md shadow-accent/20 hover:scale-105 transition-transform"
              >
                <Play className="w-4 h-4 fill-current ml-0.5" /> Play All
              </button>
            )}
          </div>

          {likedSongs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center space-y-3">
              <div className="w-16 h-16 rounded-full bg-rose-500/10 flex items-center justify-center text-rose-400 border border-rose-500/20">
                <Heart className="w-8 h-8" />
              </div>
              <h3 className="text-base font-bold text-white">No liked songs yet</h3>
              <p className="text-xs text-gray-400 max-w-sm">
                Tap the heart icon on any song you love to save it here for instant listening.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {likedSongs.map((song, idx) => (
                <SongRow
                  key={`liked-${song.id}-${idx}`}
                  song={song}
                  index={idx}
                  queueContext={likedSongs}
                  onAlbumClick={onSelectAlbum}
                  onArtistClick={onSelectArtist}
                  onAddToPlaylist={onAddToPlaylist}
                />
              ))}
            </div>
          )}
        </div>
      ) : activeTab === 'playlists' ? (
        /* Tab 2: Custom Playlists */
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-white">Your Custom Playlists</h2>
              <p className="text-xs text-gray-400">Organize and save your favorite music sets</p>
            </div>
            <div className="flex items-center gap-2">
              {onOpenImport && (
                <>
                  <button
                    onClick={() => onOpenImport('song')}
                    className="flex items-center gap-2 px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-white text-xs font-bold transition-colors"
                    title="Play a single YouTube / YT Music video right now"
                  >
                    <Music2 className="w-4 h-4 text-accent" /> Import song
                  </button>
                  <button
                    onClick={() => onOpenImport('playlist')}
                    className="flex items-center gap-2 px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-white text-xs font-bold transition-colors"
                    title="Import a playlist from a YouTube / YT Music link"
                  >
                    <Youtube className="w-4 h-4 text-red-500" /> Import from URL
                  </button>
                </>
              )}
              <button
                onClick={() => setIsCreatingPlaylist(true)}
                className="flex items-center gap-2 px-4 py-2 rounded-full bg-accent hover:bg-accent/90 text-black text-xs font-bold shadow-md shadow-accent/20 transition-transform hover:scale-105"
              >
                <Plus className="w-4 h-4" /> New Playlist
              </button>
            </div>
          </div>

          {isCreatingPlaylist && (
            <form
              onSubmit={handleCreatePlaylist}
              className="p-5 rounded-3xl bg-surface border border-white/10 space-y-3 max-w-md shadow-2xl"
            >
              <h4 className="text-sm font-bold text-white">Create New Playlist</h4>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Playlist name..."
                required
                className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-gray-500 outline-none focus:border-accent"
              />
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Optional description..."
                className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-gray-500 outline-none focus:border-accent"
              />
              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setIsCreatingPlaylist(false)}
                  className="px-4 py-1.5 rounded-xl bg-white/5 text-xs font-semibold text-gray-300 hover:bg-white/10"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-xl bg-accent text-xs font-bold text-black hover:bg-accent/90"
                >
                  Create
                </button>
              </div>
            </form>
          )}

          {userPlaylists.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center space-y-3">
              <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-accent">
                <ListMusic className="w-8 h-8" />
              </div>
              <h3 className="text-base font-bold text-white">Create your first playlist</h3>
              <p className="text-xs text-gray-400 max-w-sm">
                Gather your favorite road trip tunes, party jams, and chill melodies into personalized playlists.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {userPlaylists.map((pl) => (
                <div
                  key={pl.id}
                  onClick={() => setSelectedUserPlaylist(pl)}
                  className="group p-4 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/5 hover:border-white/10 cursor-pointer transition-all shadow-md"
                >
                  <div className="w-full aspect-square rounded-xl bg-surface border border-white/10 flex items-center justify-center text-accent mb-3 group-hover:scale-105 transition-transform shadow-inner">
                    <ListMusic className="w-12 h-12" />
                  </div>
                  <h4 className="text-sm font-bold text-white truncate"><Marquee>{pl.title}</Marquee></h4>
                  <p className="text-xs text-gray-400 mt-0.5">{pl.songs.length} Tracks</p>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Tab 3: History */
        <div className="space-y-6">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <History className="w-5 h-5 text-accent" /> Recently Played
            </h2>
            <p className="text-xs text-gray-400">Your latest stream history</p>
          </div>

          {history.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center space-y-3">
              <Clock className="w-12 h-12 text-gray-600" />
              <h3 className="text-base font-bold text-white">No history yet</h3>
              <p className="text-xs text-gray-400">Songs you play will appear here.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {history.map((song, idx) => (
                <SongRow
                  key={`hist-${song.id}-${idx}`}
                  song={song}
                  index={idx}
                  queueContext={history}
                  onAlbumClick={onSelectAlbum}
                  onArtistClick={onSelectArtist}
                  onAddToPlaylist={onAddToPlaylist}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
