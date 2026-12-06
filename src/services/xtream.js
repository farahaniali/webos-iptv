/**
 * Xtream Codes API Client & Helper
 */

// Normalize base URL
export function normalizeUrl(url) {
  if (!url) return '';
  let trimmed = url.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    trimmed = 'http://' + trimmed;
  }
  return trimmed.replace(/\/+$/, '');
}

/**
 * Universal fetch wrapper:
 * - On LG webOS TV: direct fetch
 * - On PC browser (localhost): routes through Vite dev proxy
 */
async function fetchWithCorsHandling(targetUrl) {
  const isBrowserLocalhost = 
    window.location.hostname === 'localhost' || 
    window.location.hostname === '127.0.0.1';

  const requestUrl = isBrowserLocalhost
    ? `/api-proxy?target=${encodeURIComponent(targetUrl)}`
    : targetUrl;

  console.log(`[Xtream API Request]: ${requestUrl}`);
  
  try {
    const res = await fetch(requestUrl);
    if (!res.ok) {
      throw new Error(`Server returned HTTP ${res.status} (${res.statusText})`);
    }
    return await res.json();
  } catch (err) {
    console.error(`[Xtream API Error] for ${targetUrl}:`, err);

    if (err.name === 'TypeError' && err.message.includes('fetch')) {
      throw new Error(
        `Unable to reach IPTV server (${targetUrl}). Please check server URL, port, and your internet connection.`
      );
    }
    throw err;
  }
}

/**
 * Build a player_api.php URL for the given action params.
 * Single source of truth for URL assembly — all API calls go through apiCall().
 */
function buildApiUrl(serverUrl, username, password, params = {}) {
  const base = normalizeUrl(serverUrl);
  const query = new URLSearchParams({ username, password, ...params });
  return `${base}/player_api.php?${query.toString()}`;
}

/**
 * Perform an authenticated Xtream player_api call and return parsed JSON.
 */
async function apiCall(serverUrl, username, password, params = {}) {
  return fetchWithCorsHandling(buildApiUrl(serverUrl, username, password, params));
}

/**
 * Derive a display filename from a subtitle URL (e.g. "Movie.2024.1080p.eng.srt").
 * Returns '' when the URL carries no usable filename so callers can fall back.
 */
export function subtitleNameFromUrl(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    const clean = url.split('?')[0].split('#')[0];
    const segments = clean.split('/').filter(Boolean);
    const last = segments[segments.length - 1] || '';
    let name = '';
    try {
      name = decodeURIComponent(last);
    } catch {
      name = last;
    }
    // Only accept something that looks like a real filename (has an extension)
    if (!name || !/\.[a-z0-9]{2,5}$/i.test(name)) return '';
    return name;
  } catch {
    return '';
  }
}

/**
 * Authenticates user credentials with Xtream Codes API
 */
export async function authenticate(serverUrl, username, password) {
  const data = await apiCall(serverUrl, username, password);

  if (data?.user_info && (data.user_info.auth === 1 || data.user_info.status === 'Active')) {
    return data;
  } else {
    const message = data?.user_info?.message || 'Authentication failed: Invalid username/password or account expired.';
    throw new Error(message);
  }
}

/**
 * Fetch Categories
 */
export async function getLiveCategories(serverUrl, username, password) {
  return apiCall(serverUrl, username, password, { action: 'get_live_categories' });
}

export async function getVodCategories(serverUrl, username, password) {
  return apiCall(serverUrl, username, password, { action: 'get_vod_categories' });
}

export async function getSeriesCategories(serverUrl, username, password) {
  return apiCall(serverUrl, username, password, { action: 'get_series_categories' });
}

/**
 * Fetch Streams / Items by Category
 */
export async function getLiveStreams(serverUrl, username, password, categoryId = '') {
  const params = { action: 'get_live_streams' };
  if (categoryId) params.category_id = categoryId;
  return apiCall(serverUrl, username, password, params);
}

export async function getVodStreams(serverUrl, username, password, categoryId = '') {
  const params = { action: 'get_vod_streams' };
  if (categoryId) params.category_id = categoryId;
  return apiCall(serverUrl, username, password, params);
}

export async function getSeriesStreams(serverUrl, username, password, categoryId = '') {
  const params = { action: 'get_series' };
  if (categoryId) params.category_id = categoryId;
  return apiCall(serverUrl, username, password, params);
}

export async function getVodInfo(serverUrl, username, password, vodId) {
  try {
    return await apiCall(serverUrl, username, password, { action: 'get_vod_info', vod_id: String(vodId) });
  } catch (e) {
    console.warn('Failed to get vod info:', e);
    return null;
  }
}

export async function getEpisodeInfo(serverUrl, username, password, episodeId) {
  // Xtream panels expect the episode's stream id under `vod_id` (episodes are VOD entries).
  // `id` is kept as well for non-standard panels that only read that parameter.
  try {
    return await apiCall(serverUrl, username, password, {
      action: 'get_vod_info',
      vod_id: String(episodeId),
      id: String(episodeId),
    });
  } catch (e) {
    console.warn('Failed to get episode info:', e);
    return null;
  }
}

/**
 * Normalize the track metadata returned by different Xtream providers.
 * Providers use several names for external subtitle/audio fields.
 */
export function normalizeMediaTracks(data) {
  if (!data) return { subtitles: [], audio: [] };

  const subtitles = [];
  const audio = [];
  const seenSub = new Set();
  const seenAudio = new Set();

  const addSub = (sub) => {
    const key = (sub.src || '') + '_' + (sub.lang || '') + '_' + (sub.name || '');
    if (!seenSub.has(key)) {
      seenSub.add(key);
      subtitles.push(sub);
    }
  };

  const addAudio = (aud) => {
    const key = (aud.src || '') + '_' + (aud.lang || '') + '_' + (aud.name || '');
    if (!seenAudio.has(key)) {
      seenAudio.add(key);
      audio.push(aud);
    }
  };

  const sources = [
    data?.episode_data,
    data?.movie_data,
    data?.info,
    data,
  ].filter(Boolean);

  sources.forEach((source) => {
    // 1. Audio from object/array (ffprobe format from Xtream)
    const audSrc = source.audio || source.audio_streams || source.audio_tracks;
    if (audSrc) {
      let list;
      if (Array.isArray(audSrc)) {
        // Already an array of track objects
        list = audSrc;
      } else if (audSrc && typeof audSrc === 'object') {
        // Single ffprobe audio object (has codec_name/codec_type) vs a keyed map of track objects.
        // Xtream often returns: { "index":1, "codec_name":"eac3", "codec_type":"audio", ... }
        // Object.values() on that would produce ["eac3","audio","48000",...] — wrong!
        if (audSrc.codec_name || audSrc.codec_type === 'audio' || audSrc.codec_long_name) {
          list = [audSrc]; // Single ffprobe audio track — wrap in array
        } else {
          list = Object.values(audSrc); // Keyed map: { "0": {...}, "1": {...} }
        }
      } else {
        list = [];
      }
      list.forEach((a, idx) => {
        if (!a || typeof a !== 'object') return; // Skip primitive values
        const lang = (a.tags?.language || a.language || a.lang || '').toLowerCase().slice(0, 3);
        const codec = (a.codec_name || a.codec || '').toLowerCase();
        const channels = a.channels ? `${a.channels}ch` : (a.channel_layout ? a.channel_layout.replace(/\(.*\)/, '') : '');
        const codecLabel = codec === 'eac3' ? 'Dolby Digital Plus (EAC3)' : codec === 'ac3' ? 'Dolby Digital (AC3)' : codec ? codec.toUpperCase() : '';
        const name = a.tags?.title || a.title || a.name || a.label || (
          lang ? `${lang.toUpperCase()} Audio${codecLabel ? ` - ${codecLabel}${channels ? ` (${channels})` : ''}` : ''}` : `Audio Track ${idx + 1}`
        );
        addAudio({
          id: `audio-${idx}`,
          name,
          lang: lang || 'und',
          codec,
          channels: a.channels,
          src: a.src || a.url || a.file || '',
          kind: 'audio',
        });
      });
    }

    // 2. Subtitles from object/array/strings
    const subSrc = source.subtitles || source.subtitle_tracks || source.tracks;
    if (subSrc) {
      const list = Array.isArray(subSrc) ? subSrc : Object.values(subSrc);
      list.forEach((s, idx) => {
        if (!s) return;
        if (typeof s === 'string') {
          if (/^https?:|\.srt|\.vtt/i.test(s)) {
            addSub({ id: `sub-url-${idx}`, name: subtitleNameFromUrl(s) || `Subtitle ${idx + 1}`, lang: 'und', src: s, kind: 'subtitles' });
          } else {
            addSub({ id: `sub-lang-${idx}`, name: `${s.toUpperCase()} Subtitle`, lang: s.toLowerCase().slice(0, 3), kind: 'subtitles' });
          }
        } else if (typeof s === 'object') {
          const subUrl = s.src || s.url || s.file || s.subtitle_url || s.subtitleUrl || s.subtitle;
          const lang = (s.tags?.language || s.language || s.lang || '').toLowerCase().slice(0, 3);
          // Prefer a real title, then the filename from the subtitle URL, then language as last resort
          const name = s.tags?.title || s.label || s.name || s.title || subtitleNameFromUrl(subUrl) || (lang ? `${lang.toUpperCase()} Subtitle` : `Subtitle ${idx + 1}`);
          addSub({
            id: `sub-${idx}`,
            name,
            lang: lang || 'und',
            src: subUrl || '',
            kind: 'subtitles',
          });
        }
      });
    }

    // 3. Direct subtitle fields (subtitle_url, external_subtitle)
    if (source.subtitle_url || source.external_subtitle || source.suburl || source.subtitle) {
      const url = source.subtitle_url || source.external_subtitle || source.suburl || source.subtitle;
      if (typeof url === 'string') {
        const lang = (source.subtitle_language || source.language || 'und').toLowerCase().slice(0, 3);
        addSub({
          id: 'sub-direct-0',
          name: source.subtitle_name || subtitleNameFromUrl(url) || (lang ? `${lang.toUpperCase()} Subtitle` : 'Subtitle'),
          lang,
          src: url,
          kind: 'subtitles',
        });
      }
    }
  });

  return { subtitles, audio };
}

export async function getSeriesInfo(serverUrl, username, password, seriesId) {
  return apiCall(serverUrl, username, password, { action: 'get_series_info', series_id: String(seriesId) });
}

/**
 * Notify Xtream server to immediately close active stream session
 */
export async function closeStreamSession(serverUrl, username, password, streamId) {
  if (!serverUrl || !username || !password) return;

  // Send non-blocking close signals across standard Xtream API endpoints
  const endpoints = [
    buildApiUrl(serverUrl, username, password, { action: 'stop_stream', stream_id: streamId || '' }),
    buildApiUrl(serverUrl, username, password, { action: 'close_stream', stream_id: streamId || '' })
  ];

  for (const target of endpoints) {
    try {
      if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
        navigator.sendBeacon(target);
      } else {
        fetch(target, { method: 'GET', keepalive: true, mode: 'no-cors' }).catch(() => {});
      }
    } catch (e) {
      // Fire-and-forget
    }
  }
}

/**
 * Generate stream playback URL with optional audio language parameter
 */
export function buildStreamUrl(serverUrl, username, password, streamId, type = 'live', extension = 'mp4') {
  const base = normalizeUrl(serverUrl);
  if (type === 'live') {
    return `${base}/live/${username}/${password}/${streamId}.m3u8`;
  } else if (type === 'movie') {
    return `${base}/movie/${username}/${password}/${streamId}.${extension || 'mp4'}`;
  } else if (type === 'series') {
    return `${base}/series/${username}/${password}/${streamId}.${extension || 'mp4'}`;
  }
  return '';
}

/**
 * Generate stream playback URL with audio language override.
 * Many Xtream servers support passing &audio_language=XXX to select which 
 * built-in audio track / dubbing channel to serve from the same MKV/MP4 file.
 * Also supports external subtitle URL injection via &subtitle_url= parameter.
 */
export function buildStreamUrlWithAudioLanguage(streamUrl, serverUrl, username, password, streamId, audioLang) {
  if (!audioLang || !streamUrl) return null;

  const baseUrl = serverUrl.replace(/\/+$/, '');
  let url;

  // Build the base movie/series URL with audio language parameter
  switch (true) {
    case /\/movie\//.test(streamUrl): {
      const extMatch = streamUrl.match(/\.([a-z]+)$/);
      const ext = extMatch ? extMatch[1] : 'mkv';
      const id = streamId;
      url = `${baseUrl}/movie/${username}/${password}/${id}.${ext}?audio_language=${encodeURIComponent(audioLang)}`;
      break;
    }
    case /\/series\//.test(streamUrl): {
      const extMatch = streamUrl.match(/\.([a-z]+)$/);
      const ext = extMatch ? extMatch[1] : 'mp4';
      url = `${baseUrl}/series/${username}/${password}/${streamId}.${ext}?audio_language=${encodeURIComponent(audioLang)}`;
      break;
    }
    default:
      // Fallback: append query param to any URL
      const separator = streamUrl.includes('?') ? '&' : '?';
      url = `${streamUrl}${separator}audio_language=${encodeURIComponent(audioLang)}`;
  }

  return url;
}

/**
 * Resolve audio language from an audio track object.
 * Audio tracks from Xtream API come with a 'lang' field (e.g., 'eng', 'per', 'rus').
 */
export function resolveAudioTrackUrl(audioTrack, currentStreamUrl, serverUrl, username, password, streamId) {
  if (!audioTrack?.id || !audioTrack?.src && !audioTrack?.lang) return null;

  // If track has a direct URL (external audio file), use it
  if (audioTrack.src && /^https?:\/\//.test(audioTrack.src)) {
    return audioTrack.src;
  }

  // Otherwise build a language-specific stream URL
  const lang = (audioTrack.lang || 'eng').toLowerCase().slice(0, 3);
  return buildStreamUrlWithAudioLanguage(currentStreamUrl, serverUrl, username, password, streamId, lang);
}
