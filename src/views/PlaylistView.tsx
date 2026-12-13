import React, { useState, useEffect } from 'react';
import {
  Play,
  Shuffle,
  ListPlus,
  Loader2,
  Users,
  Music2,
  Radio,
  ArrowLeft,
} from 'lucide-react';
import { Playlist, Song } from '@/lib/music/types';
import { SongRow } from '@/components/music/SongRow';
import { usePlayer } from '@/context/player-context';

interface PlaylistViewProps {
  playlistId: string;
  onBack: () => void;
  onSelectAlbum: (albumId: string) => void;
  onSelectArtist: (artistId: string) => void;
  onAddToPlaylist: (song: Song) => void;
}

export const PlaylistView: React.FC<PlaylistViewProps> = ({
  playlistId,
  onBack,
  onSelectAlbum,
  onSelectArtist,
  onAddToPlaylist,
}) => {
  const { playSong, addToQueue } = usePlayer();
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setError(null);

    fetch(`/api/playlist/${playlistId}`)
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load playlist details');
        return res.json();
      })
      .then((data) => {
        if (isMounted) {
          setPlaylist(data);
        }
      })
      .catch((err) => {
        if (isMounted) setError(err.message);
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [playlistId]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] gap-3 text-gray-400">
        <Loader2 className="w-8 h-8 animate-spin text-accent" />
        <p className="text-xs">Loading playlist tracks...</p>
      </div>
    );
  }

  if (error || !playlist) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[40vh] gap-3 text-center">
        <Radio className="w-10 h-10 text-rose-500" />
        <p className="text-sm text-gray-200">Could not find playlist.</p>
        <button
          onClick={onBack}
          className="px-4 py-1.5 rounded-full bg-white/10 text-xs text-white hover:bg-white/15"
        >
          Back
        </button>
      </div>
    );
  }

  const songs = playlist.songs || [];

  const handlePlayAll = () => {
    if (songs.length > 0) {
      playSong(songs[0], songs);
    }
  };

  const handleShuffleAll = () => {
    if (songs.length > 0) {
      const shuffled = [...songs].sort(() => Math.random() - 0.5);
      playSong(shuffled[0], shuffled);
    }
  };

  const handleAddAllToQueue = () => {
    songs.forEach((s) => addToQueue(s));
  };

  return (
    <div className="space-y-8 pb-16 animate-in fade-in duration-300">
      {/* Back Button */}
      <button
        onClick={onBack}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-gray-300 hover:text-white transition-colors min-h-9"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back
      </button>

      {/* Playlist Hero Header */}
      <div className="relative flex flex-col md:flex-row items-center md:items-end gap-6 sm:gap-8 p-6 sm:p-8 rounded-3xl bg-surface border border-white/10 backdrop-blur-xl overflow-hidden shadow-2xl">
        {/* Glow */}
        <div
          className="absolute -right-10 -top-10 w-80 h-80 bg-accent/10 rounded-full blur-3xl pointer-events-none"
        />

        <div className="relative w-48 h-48 sm:w-56 sm:h-56 rounded-2xl overflow-hidden shadow-2xl shrink-0 bg-white/5 border border-white/10">
          <img
            src={playlist.image}
            alt={playlist.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>

        <div className="flex flex-col items-center md:items-start text-center md:text-left flex-1 min-w-0">
          <span className="text-xs uppercase font-bold tracking-wider text-accent mb-1">
            Curated Playlist
          </span>
          <h1 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
            {playlist.title}
          </h1>

          <p className="text-sm text-gray-300 mt-2 line-clamp-2">
            {playlist.subtitle || playlist.description || playlist.firstname || 'Official Selection'}
          </p>

          <div className="flex items-center gap-3 text-xs text-gray-400 mt-3 font-medium">
            <span className="flex items-center gap-1">
              <Music2 className="w-3.5 h-3.5" /> {songs.length} Tracks
            </span>
            {playlist.follower_count && (
              <>
                <span>•</span>
                <span className="flex items-center gap-1">
                  <Users className="w-3.5 h-3.5" /> {Number(playlist.follower_count).toLocaleString()} Followers
                </span>
              </>
            )}
          </div>

          {/* Action buttons */}
          <div className="flex flex-wrap items-center gap-3 mt-6">
            <button
              onClick={handlePlayAll}
              disabled={songs.length === 0}
              className="flex items-center gap-2 px-6 py-3 rounded-full bg-accent hover:bg-accent/90 text-black text-xs sm:text-sm font-bold shadow-lg shadow-accent/25 transition-all hover:scale-105 active:scale-95"
            >
              <Play className="w-4 h-4 fill-current ml-0.5" />
              Play All
            </button>

            <button
              onClick={handleShuffleAll}
              disabled={songs.length === 0}
              className="flex items-center gap-2 px-4 py-3 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              <Shuffle className="w-4 h-4" />
              Shuffle
            </button>

            <button
              onClick={handleAddAllToQueue}
              disabled={songs.length === 0}
              title="Add all to queue"
              className="p-3 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 hover:text-white transition-colors"
            >
              <ListPlus className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Track List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-3 py-2 text-xs font-bold uppercase tracking-wider text-gray-400 border-b border-white/10">
          <div className="flex items-center gap-4">
            <span className="w-7 text-center">#</span>
            <span>Title</span>
          </div>
          <span className="w-10 text-right">Time</span>
        </div>

        <div className="space-y-1">
          {songs.map((song, idx) => (
            <SongRow
              key={`playlist-song-${song.id}-${idx}`}
              song={song}
              index={idx}
              queueContext={songs}
              onAlbumClick={onSelectAlbum}
              onArtistClick={(artistName) => onSelectArtist(artistName)}
              onAddToPlaylist={onAddToPlaylist}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
