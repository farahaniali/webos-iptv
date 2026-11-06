/**
 * Service for fetching IMDb, Rotten Tomatoes ratings, genre, and plot metadata from OMDb
 */
import { cleanMediaTitle } from './subtitles.js';

const OMDB_API_KEY = 'b9a5e69d';
const OMDB_BASE = 'https://www.omdbapi.com/';
const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000; // Keep icons/posters & ratings cached for 1 week
const META_PREFIX = 'meta_';

// In-memory cache to prevent repetitive requests
const metadataCache = new Map();

/**
 * Clean up movie/series metadata and poster cache older than 1 week
 */
export function cleanExpiredMetadata() {
  try {
    const now = Date.now();
    const expiredKeys = [];
    const validEntries = [];

    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(META_PREFIX)) {
        try {
          const raw = localStorage.getItem(k);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (now - (parsed.timestamp || 0) > ONE_WEEK_MS) {
              expiredKeys.push(k);
            } else {
              validEntries.push({ key: k, timestamp: parsed.timestamp || 0 });
            }
          }
        } catch (e) {
          expiredKeys.push(k);
        }
      }
    }

    expiredKeys.forEach((k) => localStorage.removeItem(k));

    // Cap to at most 150 items so TV storage never grows
    if (validEntries.length > 150) {
      validEntries.sort((a, b) => a.timestamp - b.timestamp);
      const toRemove = validEntries.slice(0, validEntries.length - 150);
      toRemove.forEach((item) => localStorage.removeItem(item.key));
    }
  } catch (e) {
    console.warn('[Metadata] Cleanup error:', e);
  }
}

// Auto clean expired metadata on script load
cleanExpiredMetadata();

/**
 * Universal fetch that routes via api-proxy on localhost / dev
 */
async function fetchWithProxy(targetUrl) {
  const isBrowserLocalhost =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';

  const requestUrl = isBrowserLocalhost
    ? `/api-proxy?target=${encodeURIComponent(targetUrl)}`
    : targetUrl;

  return fetch(requestUrl);
}

/**
 * Extract clean title and 4-digit year from string like "Hitman 2024" or "Inception (2010)"
 */
export function extractTitleAndYear(rawTitle, defaultYear = null) {
  if (!rawTitle) return { title: '', year: defaultYear };
  let title = String(rawTitle);

  // Look for 4-digit year (19xx or 20xx)
  const yearMatch = title.match(/\b(19\d{2}|20\d{2})\b/);
  const detectedYear = yearMatch ? yearMatch[1] : defaultYear;

  // Remove the detected year from title query so search term is clean
  if (yearMatch) {
    title = title.replace(yearMatch[0], ' ');
  }

  const cleanedTitle = cleanMediaTitle(title);
  return { title: cleanedTitle, year: detectedYear };
}

/**
 * Format raw OMDb JSON data into normalized metadata object
 */
function formatOMDbData(data) {
  let imdbRating = data.imdbRating && data.imdbRating !== 'N/A' ? `${data.imdbRating}/10` : null;
  let rottenTomatoes = null;

  if (Array.isArray(data.Ratings)) {
    data.Ratings.forEach((r) => {
      if (r.Source === 'Internet Movie Database' && !imdbRating) {
        imdbRating = r.Value;
      } else if (r.Source === 'Rotten Tomatoes') {
        rottenTomatoes = r.Value;
      }
    });
  }

  return {
    title: data.Title,
    year: data.Year,
    rated: data.Rated !== 'N/A' ? data.Rated : null,
    runtime: data.Runtime !== 'N/A' ? data.Runtime : null,
    genre: data.Genre !== 'N/A' ? data.Genre : null,
    plot: data.Plot !== 'N/A' ? data.Plot : null,
    imdbRating,
    rottenTomatoes,
    actors: data.Actors !== 'N/A' ? data.Actors : null,
    poster: data.Poster !== 'N/A' ? data.Poster : null,
  };
}

/**
 * Fetch ratings and metadata for a movie or TV series
 * Handles titles like "Hitman 2024" by searching for the title first and matching the year in results!
 * @param {Object} params
 * @param {string} params.title - Title of movie or series
 * @param {string} [params.type] - 'movie' or 'series'
 * @param {string|number} [params.year] - optional release year
 */
export async function getMediaMetadata({ title, type, year }) {
  const { title: cleaned, year: targetYear } = extractTitleAndYear(title, year);
  if (!cleaned) return null;

  const cacheKey = `${cleaned.toLowerCase()}_${type || 'any'}_${targetYear || ''}`;
  if (metadataCache.has(cacheKey)) {
    return metadataCache.get(cacheKey);
  }

  // Check 1-week persisted cache in localStorage
  try {
    const stored = localStorage.getItem(`${META_PREFIX}${cacheKey}`);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Date.now() - (parsed.timestamp || 0) < ONE_WEEK_MS) {
        metadataCache.set(cacheKey, parsed.data);
        return parsed.data;
      }
    }
  } catch (e) {
    // Ignore read errors
  }

  const saveToLocal = (data) => {
    metadataCache.set(cacheKey, data);
    try {
      localStorage.setItem(`${META_PREFIX}${cacheKey}`, JSON.stringify({
        timestamp: Date.now(),
        data,
      }));
    } catch (e) {
      cleanExpiredMetadata();
    }
  };

  try {
    // Strategy 1: Direct title lookup with year
    const directParams = new URLSearchParams({
      t: cleaned,
      apikey: OMDB_API_KEY,
    });
    if (type === 'movie' || type === 'series') directParams.append('type', type);
    if (targetYear) directParams.append('y', String(targetYear));

    const directRes = await fetchWithProxy(`${OMDB_BASE}?${directParams.toString()}`);
    if (directRes.ok) {
      const data = await directRes.json();
      if (data.Response !== 'False') {
        const result = formatOMDbData(data);
        saveToLocal(result);
        return result;
      }
    }

    // Strategy 2: If direct lookup failed (e.g. "Hit Man" vs "Hitman" or exact title mismatch),
    // search for the title list and match the year inside results!
    const searchParams = new URLSearchParams({
      s: cleaned,
      apikey: OMDB_API_KEY,
    });
    if (type === 'movie' || type === 'series') searchParams.append('type', type);

    const searchRes = await fetchWithProxy(`${OMDB_BASE}?${searchParams.toString()}`);
    if (searchRes.ok) {
      const searchData = await searchRes.json();
      if (Array.isArray(searchData.Search) && searchData.Search.length > 0) {
        // If year is specified, look for match in results!
        let bestMatch = null;
        if (targetYear) {
          bestMatch = searchData.Search.find((item) => String(item.Year).includes(String(targetYear)));
        }
        // Fallback to first result
        if (!bestMatch) {
          bestMatch = searchData.Search[0];
        }

        if (bestMatch?.imdbID) {
          // Fetch full movie details by imdbID
          const idRes = await fetchWithProxy(`${OMDB_BASE}?i=${bestMatch.imdbID}&apikey=${OMDB_API_KEY}`);
          if (idRes.ok) {
            const detailData = await idRes.json();
            if (detailData.Response !== 'False') {
              const result = formatOMDbData(detailData);
              saveToLocal(result);
              return result;
            }
          }
        }
      }
    }

    saveToLocal(null);
    return null;
  } catch (err) {
    console.warn('[Metadata] OMDb fetch failed for', title, err);
    return null;
  }
}
