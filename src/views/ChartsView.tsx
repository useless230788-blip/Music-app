import React, { useState, useEffect } from 'react';
import { TrendingUp, Flame, Radio, Loader2, Sparkles, Music } from 'lucide-react';
import { Playlist } from '@/lib/music/types';
import { PlaylistCard } from '@/components/music/Cards';

interface ChartsViewProps {
  onSelectPlaylist: (playlistId: string) => void;
}

export const ChartsView: React.FC<ChartsViewProps> = ({
  onSelectPlaylist,
}) => {
  const [charts, setCharts] = useState<Playlist[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setError(null);

    fetch(`/api/home`)
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load charts');
        return res.json();
      })
      .then((data) => {
        if (isMounted) {
          setCharts(data.charts || []);
          setPlaylists(data.playlists || []);
        }
      })
      .catch((err) => {
        console.error('Charts load error:', err);
        if (isMounted) setError("Couldn't load the charts right now. Please try again in a moment.");
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [attempt]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] gap-3 text-gray-400">
        <Loader2 className="w-8 h-8 animate-spin text-accent" />
        <p className="text-xs">Loading official top charts and rankings...</p>
      </div>
    );
  }

  if (error && charts.length === 0 && playlists.length === 0) {
    return (
      <div role="alert" className="flex flex-col items-center justify-center min-h-[40vh] gap-3 text-center">
        <TrendingUp className="w-10 h-10 text-rose-500" />
        <p className="text-sm text-gray-300 max-w-sm">{error}</p>
        <button
          onClick={() => setAttempt((n) => n + 1)}
          className="px-5 h-10 rounded-full bg-accent text-black text-xs font-bold active:scale-95"
        >
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-10 pb-16 animate-in fade-in duration-300">
      {/* Header */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white flex items-center gap-2.5">
          <TrendingUp className="w-7 h-7 text-accent" /> Top Charts & Viral Rankings
        </h1>
        <p className="text-xs sm:text-sm text-gray-400 mt-1">
          The most streamed and trending tracks across India and the globe, updated daily.
        </p>
      </div>

      {/* Official Top 50 Charts */}
      {charts.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <Flame className="w-5 h-5 text-accent fill-accent" />
            <h2 className="text-lg font-bold text-white">Top 50 Countdown</h2>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
            {charts.map((chart) => (
              <PlaylistCard
                key={`chart-grid-${chart.id}`}
                playlist={chart}
                onClick={() => onSelectPlaylist(chart.id)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Curated Editorial Rankings */}
      {playlists.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <Radio className="w-5 h-5 text-accent" />
            <h2 className="text-lg font-bold text-white">Trending Playlists & Moods</h2>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
            {playlists.map((pl) => (
              <PlaylistCard
                key={`pl-grid-${pl.id}`}
                playlist={pl}
                onClick={() => onSelectPlaylist(pl.id)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
