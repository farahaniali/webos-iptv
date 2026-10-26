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
 * Authenticates user credentials with Xtream Codes API
 */
export async function authenticate(serverUrl, username, password) {
  const base = normalizeUrl(serverUrl);
  const target = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`;
  
  const data = await fetchWithCorsHandling(target);
  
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
  const base = normalizeUrl(serverUrl);
  const url = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=get_live_categories`;
  return await fetchWithCorsHandling(url);
}

export async function getVodCategories(serverUrl, username, password) {
  const base = normalizeUrl(serverUrl);
  const url = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=get_vod_categories`;
  return await fetchWithCorsHandling(url);
}

export async function getSeriesCategories(serverUrl, username, password) {
  const base = normalizeUrl(serverUrl);
  const url = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=get_series_categories`;
  return await fetchWithCorsHandling(url);
}

/**
 * Fetch Streams / Items by Category
 */
export async function getLiveStreams(serverUrl, username, password, categoryId = '') {
  const base = normalizeUrl(serverUrl);
  let url = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=get_live_streams`;
  if (categoryId) url += `&category_id=${categoryId}`;
  return await fetchWithCorsHandling(url);
}

export async function getVodStreams(serverUrl, username, password, categoryId = '') {
  const base = normalizeUrl(serverUrl);
  let url = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=get_vod_streams`;
  if (categoryId) url += `&category_id=${categoryId}`;
  return await fetchWithCorsHandling(url);
}

export async function getSeriesStreams(serverUrl, username, password, categoryId = '') {
  const base = normalizeUrl(serverUrl);
  let url = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=get_series`;
  if (categoryId) url += `&category_id=${categoryId}`;
  return await fetchWithCorsHandling(url);
}

export async function getVodInfo(serverUrl, username, password, vodId) {
  const base = normalizeUrl(serverUrl);
  const url = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=get_vod_info&vod_id=${vodId}`;
  try {
    return await fetchWithCorsHandling(url);
  } catch (e) {
    console.warn('Failed to get vod info:', e);
    return null;
  }
}

export async function getEpisodeInfo(serverUrl, username, password, episodeId) {
  const base = normalizeUrl(serverUrl);
  const params = new URLSearchParams({
    username,
    password,
    action: 'get_vod_info',
    id: String(episodeId),
  });
  const url = `${base}/player_api.php?${params.toString()}`;
  try {
    return await fetchWithCorsHandling(url);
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
  const sources = [
    data?.episode_data,
    data?.movie_data,
    data?.info,
    data,
  ].filter(Boolean);
  const candidates = [];
  sources.forEach((source) => {
    ['tracks', 'subtitles', 'subtitle_tracks', 'audio_tracks'].forEach((key) => {
      if (Array.isArray(source[key])) candidates.push(...source[key]);
    });
    if (source.subtitle) candidates.push({ subtitle: source.subtitle, language: source.subtitle_language });
    if (source.subtitle_url) candidates.push({ subtitle_url: source.subtitle_url, language: source.subtitle_language });
  });

  const subtitles = [];
  const audio = [];
  candidates.forEach((rawTrack, index) => {
    const track = typeof rawTrack === 'string' ? { subtitle: rawTrack } : rawTrack;
    const type = String(track?.type || track?.kind || '').toLowerCase();
    const subtitleUrl = track?.src || track?.url || track?.file || track?.subtitle_url || track?.subtitleUrl || track?.subtitle;
    const name = track?.label || track?.name || track?.title || track?.language || track?.lang;
    if (subtitleUrl && (type.includes('sub') || type.includes('caption') || track?.subtitle_url || track?.subtitleUrl || track?.subtitle)) {
      subtitles.push({
        id: 'external-subtitle-' + index,
        name: name || 'Subtitle ' + (subtitles.length + 1),
        lang: track?.language || track?.lang || '',
        src: subtitleUrl,
        kind: 'subtitles',
      });
    } else if (name && (type.includes('audio') || type.includes('dub'))) {
      audio.push({
        id: 'external-audio-' + index,
        name,
        lang: track?.language || track?.lang || '',
        src: track?.src || track?.url || track?.file || track?.audio_url || track?.audioUrl,
      });
    }
  });

  return { subtitles, audio };
}

export async function getSeriesInfo(serverUrl, username, password, seriesId) {
  const base = normalizeUrl(serverUrl);
  const url = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=get_series_info&series_id=${seriesId}`;
  return await fetchWithCorsHandling(url);
}

/**
 * Notify Xtream server to immediately close active stream session
 */
export async function closeStreamSession(serverUrl, username, password, streamId) {
  if (!serverUrl || !username || !password) return;
  const base = normalizeUrl(serverUrl);

  // Send non-blocking close signals across standard Xtream API endpoints
  const endpoints = [
    `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=stop_stream&stream_id=${encodeURIComponent(streamId || '')}`,
    `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=close_stream&stream_id=${encodeURIComponent(streamId || '')}`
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
 * Generate stream playback URL
 */
export function buildStreamUrl(serverUrl, username, password, streamId, type = 'live', extension = 'mp4') {
  const base = normalizeUrl(serverUrl);
  if (type === 'live') {
    return `${base}/live/${username}/${password}/${streamId}.m3u8`;
  } else if (type === 'movie') {
    // Return primary media container
    return `${base}/movie/${username}/${password}/${streamId}.${extension || 'mp4'}`;
  } else if (type === 'series') {
    return `${base}/series/${username}/${password}/${streamId}.${extension || 'mp4'}`;
  }
  return '';
}
