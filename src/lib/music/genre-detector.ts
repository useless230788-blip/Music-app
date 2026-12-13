import { Song } from '@/lib/music/types';

export interface GenreInfo {
  genreKey: string;
  name: string;
  tag: string;
  keywords: string;
  color: string;
}

/**
 * Intelligently detects the genre, mood, and musical style of a song
 * based on its artists, language, album, title, and metadata.
 */
export function detectSongGenre(song: Song | null): GenreInfo {
  if (!song) {
    return {
      genreKey: 'trending',
      name: 'Trending Hits Radio',
      tag: 'Trending Hits',
      keywords: 'top hits trending',
      color: 'from-teal-500/30 to-emerald-900/40',
    };
  }

  const text = `${song.title || ''} ${song.singers || ''} ${song.primary_artists || ''} ${song.album || ''} ${song.subtitle || ''} ${song.header_desc || ''} ${song.language || ''}`.toLowerCase();
  const lang = (song.language || '').toLowerCase();

  // 1. Punjabi / Bhangra / Urban
  if (
    lang === 'punjabi' ||
    text.includes('punjabi') ||
    text.includes('ap dhillon') ||
    text.includes('diljit') ||
    text.includes('sidhu moose') ||
    text.includes('karan aujla') ||
    text.includes('shubh') ||
    text.includes('gurinder gill') ||
    text.includes('b praak') ||
    text.includes('jaani') ||
    text.includes('harrdy sandhu') ||
    text.includes('ammy virk')
  ) {
    return {
      genreKey: 'punjabi',
      name: 'Punjabi Wave & Beats Radio',
      tag: 'Punjabi Wave',
      keywords: 'punjabi top hits latest',
      color: 'from-amber-500/30 to-orange-950/40',
    };
  }

  // 2. Desi Hip-Hop & Rap
  if (
    text.includes('hip hop') ||
    text.includes('hiphop') ||
    text.includes('rap') ||
    text.includes('badshah') ||
    text.includes('divine') ||
    text.includes('krsna') ||
    text.includes('raftaar') ||
    text.includes('emiway') ||
    text.includes('yo yo honey singh') ||
    text.includes('mc stan') ||
    text.includes('ikka') ||
    text.includes('seedhe maut') ||
    text.includes('king') && text.includes('maan meri')
  ) {
    return {
      genreKey: 'hiphop',
      name: 'Desi Hip-Hop & Rap Radio',
      tag: 'Hip-Hop / Rap',
      keywords: 'desi hip hop rap hits',
      color: 'from-purple-500/30 to-indigo-950/40',
    };
  }

  // 3. Sufi, Qawwali & Devotional
  if (
    text.includes('sufi') ||
    text.includes('qawwali') ||
    text.includes('nusrat') ||
    text.includes('rahat fateh') ||
    text.includes('kailash kher') ||
    text.includes('abida parveen') ||
    text.includes('bhajan') ||
    text.includes('aarti') ||
    text.includes('krishna') ||
    text.includes('shiv') ||
    text.includes('hanuman')
  ) {
    return {
      genreKey: 'sufi',
      name: 'Sufi Soul & Spiritual Radio',
      tag: 'Sufi & Soul',
      keywords: 'sufi soul peaceful hits',
      color: 'from-emerald-500/30 to-teal-950/40',
    };
  }

  // 4. Lo-Fi & Chill & Acoustic
  if (
    text.includes('lofi') ||
    text.includes('lo-fi') ||
    text.includes('chill') ||
    text.includes('acoustic') ||
    text.includes('unplugged') ||
    text.includes('slowed') ||
    text.includes('reverb') ||
    text.includes('prateek kuhad') ||
    text.includes('anuv jain') ||
    text.includes('jasleen royal') ||
    text.includes('zaeden') ||
    text.includes('twin strings')
  ) {
    return {
      genreKey: 'lofi',
      name: 'Lo-Fi Chill & Acoustic Radio',
      tag: 'Chill & Lo-Fi',
      keywords: 'lofi chill hindi acoustic',
      color: 'from-blue-500/30 to-cyan-950/40',
    };
  }

  // 5. EDM, Club & Dance
  if (
    text.includes('remix') ||
    text.includes('club mix') ||
    text.includes('edm') ||
    text.includes('dance') ||
    text.includes('party') ||
    text.includes('nucleya') ||
    text.includes('dj snake') ||
    text.includes('alan walker') ||
    text.includes('marshmello') ||
    text.includes('david guetta') ||
    text.includes('chainsmokers') ||
    text.includes('electro')
  ) {
    return {
      genreKey: 'edm',
      name: 'EDM & Dance Party Radio',
      tag: 'Dance & EDM',
      keywords: 'dance edm party hits remix',
      color: 'from-pink-500/30 to-rose-950/40',
    };
  }

  // 6. South Indian (Tamil, Telugu, Malayalam, Kannada)
  if (
    lang === 'tamil' ||
    lang === 'telugu' ||
    lang === 'malayalam' ||
    lang === 'kannada' ||
    text.includes('anirudh') ||
    text.includes('a.r. rahman') ||
    text.includes('sid sriram') ||
    text.includes('thaman') ||
    text.includes('devi sri prasad') ||
    text.includes('santhosh narayanan')
  ) {
    const langLabel = lang ? lang.toUpperCase() : 'South';
    return {
      genreKey: 'south',
      name: `${langLabel} Blockbusters Radio`,
      tag: `${langLabel} Hits`,
      keywords: `${lang || 'tamil telugu'} top trending songs`,
      color: 'from-red-500/30 to-stone-950/40',
    };
  }

  // 7. English / Global Pop & International
  if (
    lang === 'english' ||
    text.includes('taylor swift') ||
    text.includes('ed sheeran') ||
    text.includes('ariana') ||
    text.includes('billie eilish') ||
    text.includes('the weeknd') ||
    text.includes('dua lipa') ||
    text.includes('justin bieber') ||
    text.includes('post malone') ||
    text.includes('coldplay') ||
    text.includes('maroon 5')
  ) {
    return {
      genreKey: 'global_pop',
      name: 'Global Pop & Billboard Radio',
      tag: 'Global Pop',
      keywords: 'english global billboard pop hits',
      color: 'from-violet-500/30 to-fuchsia-950/40',
    };
  }

  // 8. 90s & 2000s Nostalgia / Retro
  const releaseYear = Number(song.year);
  if (
    (releaseYear && releaseYear < 2010) ||
    text.includes('kumar sanu') ||
    text.includes('alka yagnik') ||
    text.includes('udit narayan') ||
    text.includes('sonu nigam') ||
    text.includes('shaan') ||
    text.includes('lata mangeshkar') ||
    text.includes('mohammed rafi') ||
    text.includes('kishore kumar') ||
    text.includes('rd burman') ||
    text.includes('90s') ||
    text.includes('retro')
  ) {
    return {
      genreKey: 'retro',
      name: 'Golden Retro & 90s Classics Radio',
      tag: 'Retro & 90s',
      keywords: '90s 2000s evergreen classic hindi songs',
      color: 'from-yellow-500/30 to-amber-950/40',
    };
  }

  // 9. Bollywood Romantic & Melodies (Arijit, Pritam, Shreya, Atif, Jubin, Vishal-Shekhar, etc.)
  if (
    text.includes('arijit') ||
    text.includes('pritam') ||
    text.includes('shreya ghoshal') ||
    text.includes('atif aslam') ||
    text.includes('jubin nautiyal') ||
    text.includes('darshan raval') ||
    text.includes('vishal') ||
    text.includes('shekhar') ||
    text.includes('neha kakkar') ||
    text.includes('sachet') ||
    text.includes('parampara') ||
    text.includes('kk') ||
    text.includes('mohit chauhan') ||
    text.includes('romantic') ||
    text.includes('love') ||
    lang === 'hindi'
  ) {
    return {
      genreKey: 'bollywood_romance',
      name: 'Bollywood Melodies & Romance Radio',
      tag: 'Bollywood Melodies',
      keywords: 'bollywood romantic melodious hits',
      color: 'from-accent/30 to-teal-950/40',
    };
  }

  // Default fallback: Artist or Title Radio
  const artistName = song.primary_artists || song.singers || 'Top Hits';
  return {
    genreKey: 'smart_mix',
    name: `${artistName} & Similar Vibes Radio`,
    tag: 'Smart Auto-Mix',
    keywords: `${artistName} best songs`,
    color: 'from-accent/30 to-slate-950/40',
  };
}

/**
 * Fetches automatic genre/vibe playlist tracks for the currently playing song.
 */
export async function fetchGenreAutoPlaylist(
  song: Song,
  existingIds: string[] = []
): Promise<Song[]> {
  if (!song) return [];

  const genre = detectSongGenre(song);
  const collectedSongs: Song[] = [];
  const seenIds = new Set<string>([song.id, ...existingIds]);

  // 1. Try recommendations endpoint first
  try {
    const recoRes = await fetch(`/api/recommendations/${song.id}`);
    if (recoRes.ok) {
      const data = await recoRes.json();
      if (Array.isArray(data.results)) {
        for (const item of data.results) {
          if (item && item.id && !seenIds.has(item.id)) {
            seenIds.add(item.id);
            collectedSongs.push(item);
          }
        }
      }
    }
  } catch (err) {
    console.warn('Genre reco fetch error:', err);
  }

  // 2. Fetch genre search results to build a rich auto playlist
  if (collectedSongs.length < 15) {
    try {
      const searchRes = await fetch(
        `/api/search?type=songs&limit=25&q=${encodeURIComponent(genre.keywords)}`
      );
      if (searchRes.ok) {
        const data = await searchRes.json();
        const results = data.results || data.songs || [];
        if (Array.isArray(results)) {
          for (const item of results) {
            if (item && item.id && !seenIds.has(item.id)) {
              seenIds.add(item.id);
              collectedSongs.push(item);
            }
          }
        }
      }
    } catch (err) {
      console.warn('Genre search fetch error:', err);
    }
  }

  // 3. Fallback: Search by artist if still needed
  if (collectedSongs.length < 10 && (song.primary_artists || song.singers)) {
    const artist = (song.primary_artists || song.singers || '').split(',')[0].trim();
    try {
      const artistRes = await fetch(
        `/api/search?type=songs&limit=20&q=${encodeURIComponent(artist + ' songs')}`
      );
      if (artistRes.ok) {
        const data = await artistRes.json();
        const results = data.results || data.songs || [];
        if (Array.isArray(results)) {
          for (const item of results) {
            if (item && item.id && !seenIds.has(item.id)) {
              seenIds.add(item.id);
              collectedSongs.push(item);
            }
          }
        }
      }
    } catch (err) {
      console.warn('Artist reco fetch error:', err);
    }
  }

  return collectedSongs;
}
