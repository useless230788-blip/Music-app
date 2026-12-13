import React, { useState } from 'react';
import { X, Plus, Check, ListMusic } from 'lucide-react';
import { Song } from '@/lib/music/types';
import { usePlayer } from '@/context/player-context';
import { Marquee } from './Marquee';

interface AddToPlaylistModalProps {
  song: Song | null;
  onClose: () => void;
}

export const AddToPlaylistModal: React.FC<AddToPlaylistModalProps> = ({ song, onClose }) => {
  const { userPlaylists, createUserPlaylist, addSongToUserPlaylist } = usePlayer();
  const [newTitle, setNewTitle] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [addedPlaylists, setAddedPlaylists] = useState<string[]>([]);

  if (!song) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const newPl = createUserPlaylist(newTitle.trim());
    addSongToUserPlaylist(newPl.id, song);
    setAddedPlaylists((prev) => [...prev, newPl.id]);
    setNewTitle('');
    setIsCreating(false);
  };

  const handleToggleAdd = (playlistId: string) => {
    addSongToUserPlaylist(playlistId, song);
    setAddedPlaylists((prev) => [...prev, playlistId]);
  };

  return (
    <div
      id="add-playlist-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-surface border border-white/10 rounded-3xl p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <ListMusic className="w-5 h-5 text-accent" />
            Add to Playlist
          </h3>
          <button
            onClick={onClose}
            className="p-1 rounded-xl text-gray-400 hover:text-white hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Song preview */}
        <div className="flex items-center gap-3 p-2.5 rounded-2xl bg-white/5 border border-white/10">
          <img
            src={song.image}
            alt={song.title}
            referrerPolicy="no-referrer"
            className="w-10 h-10 rounded-xl object-cover"
          />
          <div className="truncate">
            <p className="text-xs font-semibold text-white truncate"><Marquee>{song.title}</Marquee></p>
            <p className="text-[10px] text-gray-400 truncate">
              <Marquee>{song.singers || song.primary_artists || song.subtitle}</Marquee>
            </p>
          </div>
        </div>

        {/* Existing Playlists */}
        <div className="space-y-1.5 max-h-48 overflow-y-auto custom-scrollbar">
          {userPlaylists.length === 0 ? (
            <p className="text-xs text-gray-400 text-center py-3">
              No custom playlists created yet.
            </p>
          ) : (
            userPlaylists.map((pl) => {
              const alreadyHas = pl.songs.some((s) => s.id === song.id) || addedPlaylists.includes(pl.id);
              return (
                <button
                  key={pl.id}
                  onClick={() => handleToggleAdd(pl.id)}
                  disabled={alreadyHas}
                  className={`w-full flex items-center justify-between p-3 rounded-xl text-left transition-all ${
                    alreadyHas
                      ? 'bg-accent/10 text-accent border border-accent/20 cursor-default'
                      : 'bg-white/5 hover:bg-white/10 text-gray-200 border border-white/5'
                  }`}
                >
                  <div className="truncate">
                    <p className="text-xs font-semibold truncate"><Marquee>{pl.title}</Marquee></p>
                    <p className="text-[10px] text-gray-400">{pl.songs.length} songs</p>
                  </div>
                  {alreadyHas ? (
                    <Check className="w-4 h-4 text-accent shrink-0" />
                  ) : (
                    <Plus className="w-4 h-4 text-gray-400 shrink-0" />
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Create New Playlist Option */}
        {isCreating ? (
          <form onSubmit={handleCreate} className="space-y-2 pt-2 border-t border-white/10">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Playlist name..."
              autoFocus
              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-gray-500 outline-none focus:border-accent"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsCreating(false)}
                className="flex-1 py-1.5 rounded-xl bg-white/5 text-xs font-semibold text-gray-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 py-1.5 rounded-xl bg-accent text-xs font-semibold text-black hover:bg-accent/90 shadow-md shadow-accent/20"
              >
                Create & Add
              </button>
            </div>
          </form>
        ) : (
          <button
            onClick={() => setIsCreating(true)}
            className="w-full py-2.5 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-accent flex items-center justify-center gap-1.5 transition-colors"
          >
            <Plus className="w-4 h-4" />
            Create New Playlist
          </button>
        )}
      </div>
    </div>
  );
};
