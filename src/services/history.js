/**
 * Watch History Service
 * Tracks recently played items per profile, separated by category (live, vod, series).
 * Stored in localStorage keyed by profileId.
 */

const MAX_HISTORY_ITEMS = 20; // Keep last 20 per category
const STORAGE_KEY_PREFIX = 'watch_history_';

function getStorageKey(profileId, category) {
  return `${STORAGE_KEY_PREFIX}${profileId}_${category}`;
}

/**
 * Get watch history for a profile and category.
 * @param {string} profileId
 * @param {'live'|'vod'|'series'} category
 * @returns {Array} Array of history entries, newest first
 */
export function getWatchHistory(profileId, category) {
  try {
    const raw = localStorage.getItem(getStorageKey(profileId, category));
    if (!raw) return [];
    const list = JSON.parse(raw);
    if (category === 'series' && Array.isArray(list)) {
      const seen = new Set();
      return list.filter((item) => {
        const key = String(item.seriesId || item.series_id || item.id);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    return list;
  } catch (e) {
    console.warn('[History] Read error:', e);
    return [];
  }
}

/**
 * Add an item to watch history.
 * Deduplicates by unique ID and pushes to front (most recent).
 * For series: deduplicates by seriesId so there is only ONE entry per series.
 * @param {string} profileId
 * @param {'live'|'vod'|'series'} category
 * @param {object} entry - Must have at least { id, name }. Additional fields preserved.
 *   Expected shape:
 *   {
 *     id: string|number,        // stream_id or series_id
 *     name: string,             // display title
 *     icon: string|null,        // thumbnail URL
 *     streamUrl: string|null,   // direct stream URL (for instant replay)
 *     isLive: boolean,
 *     container_extension: string|null,
 *     // For series episodes:
 *     seriesId: number|null,
 *     seriesName: string|null,
 *     season: number|null,
 *     episode: number|null,
 *     episodeTitle: string|null,
 *   }
 */
export function addToWatchHistory(profileId, category, entry) {
  if (!profileId || !category || !entry?.id) return;

  try {
    const history = getWatchHistory(profileId, category);

    // Remove existing duplicate:
    // For series: deduplicate by seriesId so there is only ONE entry per series
    const uniqueKey = category === 'series'
      ? String(entry.seriesId || entry.series_id || entry.id)
      : String(entry.id);

    const filtered = history.filter((h) => {
      const hKey = category === 'series'
        ? String(h.seriesId || h.series_id || h.id)
        : String(h.id);
      return hKey !== uniqueKey;
    });

    // Add to front with timestamp
    filtered.unshift({
      ...entry,
      watchedAt: Date.now(),
    });

    // Trim to max
    const trimmed = filtered.slice(0, MAX_HISTORY_ITEMS);

    localStorage.setItem(getStorageKey(profileId, category), JSON.stringify(trimmed));
  } catch (e) {
    console.warn('[History] Write error:', e);
  }
}

/**
 * Clear all watch history for a profile (all categories).
 * @param {string} profileId
 */
export function clearWatchHistory(profileId) {
  try {
    ['live', 'vod', 'series'].forEach((cat) => {
      localStorage.removeItem(getStorageKey(profileId, cat));
    });
    localStorage.removeItem(getProgressStorageKey(profileId));
  } catch (e) {
    console.warn('[History] Clear error:', e);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Playback Progress & Resume Service (Time in movie & episode left off)
// ─────────────────────────────────────────────────────────────────────────────

const PROGRESS_STORAGE_KEY_PREFIX = 'watch_progress_';
const MAX_PROGRESS_ITEMS = 100;

function getProgressStorageKey(profileId) {
  return `${PROGRESS_STORAGE_KEY_PREFIX}${profileId}`;
}

/**
 * Get all progress records for a profile
 */
export function getAllPlaybackProgress(profileId) {
  if (!profileId) return {};
  try {
    const raw = localStorage.getItem(getProgressStorageKey(profileId));
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

/**
 * Get playback progress for a specific key (e.g. "vod_1234" or "series_567_S1E2")
 */
export function getPlaybackProgress(profileId, key) {
  if (!profileId || !key) return null;
  const all = getAllPlaybackProgress(profileId);
  return all[key] || null;
}

/**
 * Get the last watched episode and timestamp for a series
 */
export function getLastWatchedEpisode(profileId, seriesId) {
  if (!profileId || !seriesId) return null;
  const all = getAllPlaybackProgress(profileId);
  const last = all[`series_last_${seriesId}`];
  if (last) return last;

  // Fallback to checking watch_history for this series
  const seriesHistory = getWatchHistory(profileId, 'series');
  const found = seriesHistory.find(
    (item) => String(item.id) === String(seriesId) || String(item.series_id) === String(seriesId)
  );
  if (found) {
    return {
      seriesId: found.id || found.series_id,
      season: found.season,
      episode: found.episode,
      episodeId: found.episodeId,
      currentTime: found.currentTime || 0,
      duration: found.duration || 0,
      episodeTitle: found.episodeTitle,
      watchedAt: found.watchedAt,
    };
  }
  return null;
}

/**
 * Save current playback time & duration for a movie or episode
 */
export function savePlaybackProgress(profileId, {
  mediaType, // 'vod' | 'series' | 'movie'
  mediaId,
  seriesId,
  season,
  episode,
  episodeId,
  title,
  currentTime,
  duration,
}) {
  if (!profileId || (!mediaId && !seriesId)) return;
  const isSeries = mediaType === 'series' || Boolean(season);
  const progressKey = isSeries
    ? `series_${seriesId || mediaId}_S${season}E${episode}`
    : `vod_${mediaId}`;

  try {
    const all = getAllPlaybackProgress(profileId);
    const now = Date.now();
    const isCompleted = duration > 0 && currentTime >= duration * 0.95;

    all[progressKey] = {
      mediaType: isSeries ? 'series' : 'vod',
      mediaId,
      seriesId: seriesId || mediaId,
      season,
      episode,
      episodeId,
      title,
      currentTime: Math.floor(currentTime),
      duration: Math.floor(duration),
      completed: isCompleted,
      updatedAt: now,
    };

    if (isSeries && (seriesId || mediaId)) {
      all[`series_last_${seriesId || mediaId}`] = {
        seriesId: seriesId || mediaId,
        season,
        episode,
        episodeId,
        currentTime: Math.floor(currentTime),
        duration: Math.floor(duration),
        completed: isCompleted,
        episodeTitle: title,
        updatedAt: now,
      };
    }

    // Prune entries to keep storage small (< 50KB)
    const keys = Object.keys(all);
    if (keys.length > MAX_PROGRESS_ITEMS) {
      const sortedKeys = keys
        .filter((k) => !k.startsWith('series_last_'))
        .sort((a, b) => (all[a]?.updatedAt || 0) - (all[b]?.updatedAt || 0));
      while (sortedKeys.length > MAX_PROGRESS_ITEMS) {
        const oldestKey = sortedKeys.shift();
        delete all[oldestKey];
      }
    }

    localStorage.setItem(getProgressStorageKey(profileId), JSON.stringify(all));

    // Also update current item in Watch History so history tab displays the latest progress
    const category = isSeries ? 'series' : 'vod';
    const history = getWatchHistory(profileId, category);
    const targetKey = isSeries
      ? `${seriesId || mediaId}-S${season || 0}E${episode || 0}`
      : String(mediaId);

    const matchIndex = history.findIndex((h) => {
      const hKey = isSeries
        ? `${h.id}-S${h.season || 0}E${h.episode || 0}`
        : String(h.id);
      return hKey === targetKey;
    });

    if (matchIndex >= 0) {
      history[matchIndex].currentTime = Math.floor(currentTime);
      history[matchIndex].duration = Math.floor(duration);
      history[matchIndex].completed = isCompleted;
      history[matchIndex].watchedAt = now;
      localStorage.setItem(getStorageKey(profileId, category), JSON.stringify(history));
    }
  } catch (e) {
    console.warn('[History] Save progress error:', e);
  }
}
