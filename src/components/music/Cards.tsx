import React from 'react';
import { Play, Pause, Music, Disc, Radio, Users } from 'lucide-react';
import { Song, Album, Playlist, Artist } from '@/lib/music/types';
import { usePlayer } from '@/context/player-context';
import { Marquee } from './Marquee';

interface SongCardProps {
  song: Song;
  queueContext?: Song[];
  onClick?: () => void;
}

export const SongCard: React.FC<SongCardProps> = ({ song, queueContext, onClick }) => {
  const { currentSong, isPlaying, playSong, togglePlay } = usePlayer();
  const isCurrent = currentSong?.id === song.id;
  const isPlayingThis = isCurrent && isPlaying;

  const handlePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isCurrent) {
      togglePlay();
    } else {
      playSong(song, queueContext);
    }
  };

  return (
    <div
      id={`song-card-${song.id}`}
      className="group relative flex flex-col p-3 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/5 hover:border-white/10 transition-all duration-300 cursor-pointer shadow-sm hover:shadow-xl"
      onClick={onClick || handlePlay}
    >
      {/* Artwork container */}
      <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-white/5 mb-3 shadow-inner">
        {song.image ? (
          <img
            src={song.image}
            alt={song.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-gray-400">
            <Music className="w-10 h-10" />
          </div>
        )}

        {/* Play overlay button */}
        <div
          className={`absolute inset-0 bg-black/40 flex items-center justify-center transition-opacity duration-300 ${
            isPlayingThis ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          <button
            id={`card-play-btn-${song.id}`}
            onClick={handlePlay}
            aria-label={isPlayingThis ? 'Pause' : 'Play'}
            className="w-12 h-12 rounded-full bg-accent text-black flex items-center justify-center shadow-lg shadow-accent/30 transform group-hover:scale-110 active:scale-95 transition-all"
          >
            {isPlayingThis ? (
              <Pause className="w-5 h-5 fill-current" />
            ) : (
              <Play className="w-5 h-5 fill-current ml-0.5" />
            )}
          </button>
        </div>

        {song.explicit && (
          <span className="absolute top-2 right-2 bg-black/80 text-gray-300 text-[10px] font-bold px-1.5 py-0.5 rounded border border-white/10">
            18+
          </span>
        )}
      </div>

      {/* Info */}
      <div className="flex flex-col flex-1 min-w-0">
        <h4
          className={`text-sm font-semibold truncate ${
            isCurrent ? 'text-accent' : 'text-gray-100 group-hover:text-white'
          }`}
        >
          <Marquee>{song.title}</Marquee>
        </h4>
        <p className="text-xs text-gray-400 truncate mt-1">
          <Marquee>{song.singers || song.primary_artists || song.subtitle || 'Artist'}</Marquee>
        </p>
      </div>
    </div>
  );
};

interface AlbumCardProps {
  album: Album;
  onClick: () => void;
}

export const AlbumCard: React.FC<AlbumCardProps> = ({ album, onClick }) => {
  return (
    <div
      id={`album-card-${album.id}`}
      className="group relative flex flex-col p-3 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/5 hover:border-white/10 transition-all duration-300 cursor-pointer shadow-sm hover:shadow-xl"
      onClick={onClick}
    >
      <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-white/5 mb-3 shadow-inner">
        {album.image ? (
          <img
            src={album.image}
            alt={album.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-gray-400">
            <Disc className="w-10 h-10" />
          </div>
        )}
        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity duration-300">
          <div className="w-12 h-12 rounded-full bg-accent text-black flex items-center justify-center shadow-lg shadow-accent/30 transform group-hover:scale-110 active:scale-95 transition-all">
            <Play className="w-5 h-5 fill-current ml-0.5" />
          </div>
        </div>
        <span className="absolute bottom-2 left-2 bg-black/80 backdrop-blur-md text-gray-300 text-[10px] font-medium px-2 py-0.5 rounded-full border border-white/10">
          Album
        </span>
      </div>

      <div className="flex flex-col flex-1 min-w-0">
        <h4 className="text-sm font-semibold text-gray-100 group-hover:text-white truncate">
          <Marquee>{album.title}</Marquee>
        </h4>
        <p className="text-xs text-gray-400 truncate mt-1">
          <Marquee>{album.primary_artists || album.subtitle || (album.year ? `Released ${album.year}` : 'Album')}</Marquee>
        </p>
      </div>
    </div>
  );
};

interface PlaylistCardProps {
  playlist: Playlist;
  onClick: () => void;
}

export const PlaylistCard: React.FC<PlaylistCardProps> = ({ playlist, onClick }) => {
  return (
    <div
      id={`playlist-card-${playlist.id}`}
      className="group relative flex flex-col p-3 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/5 hover:border-white/10 transition-all duration-300 cursor-pointer shadow-sm hover:shadow-xl"
      onClick={onClick}
    >
      <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-white/5 mb-3 shadow-inner">
        {playlist.image ? (
          <img
            src={playlist.image}
            alt={playlist.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-gray-400">
            <Radio className="w-10 h-10" />
          </div>
        )}
        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity duration-300">
          <div className="w-12 h-12 rounded-full bg-accent text-black flex items-center justify-center shadow-lg shadow-accent/30 transform group-hover:scale-110 active:scale-95 transition-all">
            <Play className="w-5 h-5 fill-current ml-0.5" />
          </div>
        </div>
        {playlist.song_count > 0 && (
          <span className="absolute bottom-2 left-2 bg-black/80 backdrop-blur-md text-gray-300 text-[10px] font-medium px-2 py-0.5 rounded-full border border-white/10">
            {playlist.song_count} Tracks
          </span>
        )}
      </div>

      <div className="flex flex-col flex-1 min-w-0">
        <h4 className="text-sm font-semibold text-gray-100 group-hover:text-white truncate">
          <Marquee>{playlist.title}</Marquee>
        </h4>
        <p className="text-xs text-gray-400 truncate mt-1">
          <Marquee>{playlist.subtitle || playlist.firstname || 'Curated Playlist'}</Marquee>
        </p>
      </div>
    </div>
  );
};

interface ArtistCardProps {
  artist: Artist;
  onClick: () => void;
}

export const ArtistCard: React.FC<ArtistCardProps> = ({ artist, onClick }) => {
  return (
    <div
      id={`artist-card-${artist.id}`}
      className="group relative flex flex-col items-center text-center p-3.5 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/5 hover:border-white/10 transition-all duration-300 cursor-pointer shadow-sm hover:shadow-xl"
      onClick={onClick}
    >
      <div className="relative w-28 h-28 sm:w-32 sm:h-32 rounded-full overflow-hidden bg-white/5 mb-3.5 shadow-md ring-2 ring-white/10 group-hover:ring-accent/60 transition-all">
        {artist.image ? (
          <img
            src={artist.image}
            alt={artist.name}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-gray-400">
            <Users className="w-10 h-10" />
          </div>
        )}
        <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity duration-300">
          <div className="w-10 h-10 rounded-full bg-accent text-black flex items-center justify-center shadow-lg shadow-accent/30 transform group-hover:scale-110 active:scale-95 transition-all">
            <Play className="w-4 h-4 fill-current ml-0.5" />
          </div>
        </div>
      </div>

      <h4 className="text-sm font-semibold text-gray-100 group-hover:text-white truncate w-full">
        <Marquee>{artist.name}</Marquee>
      </h4>
      <p className="text-xs text-gray-400 truncate mt-0.5 w-full">
        <Marquee>{artist.subtitle || artist.role || 'Artist'}</Marquee>
      </p>
    </div>
  );
};
