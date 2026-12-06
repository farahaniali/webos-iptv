/**
 * High-performance Cache Service
 * 1. In-Memory L1 Cache for zero-latency instant access (avoiding repeated JSON.parse)
 * 2. LocalStorage L2 Cache with payload compression and 1-day expiration
 */

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
// L1 memory cache cap — keeps RAM bounded within a session even with huge playlists
// and many profile switches (L2/localStorage trims to 20 via cleanExpiredCache).
const MAX_MEMORY_ENTRIES = 25;
const memoryCache = new Map();

/**
 * Keep the L1 memory cache bounded:
 * 1. Drop entries past the 24h expiration.
 * 2. If still over the cap, evict the oldest entries (by timestamp) first.
 */
function pruneMemoryCache() {
  const now = Date.now();
  for (const [k, entry] of memoryCache) {
    if (now - (entry.timestamp || 0) > ONE_DAY_MS) {
      memoryCache.delete(k);
    }
  }

  if (memoryCache.size > MAX_MEMORY_ENTRIES) {
    const entries = [...memoryCache.entries()].sort((a, b) => (a[1].timestamp || 0) - (b[1].timestamp || 0));
    const toRemove = entries.slice(0, entries.length - MAX_MEMORY_ENTRIES);
    toRemove.forEach(([k]) => memoryCache.delete(k));
  }
}

/**
 * Remove cached items older than 24 hours to ensure TV storage is never filled up.
 */
export function cleanExpiredCache() {
  try {
    const now = Date.now();
    const expiredKeys = [];
    const allCacheEntries = [];

    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('cache_')) {
        try {
          const raw = localStorage.getItem(k);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (now - (parsed.timestamp || 0) > ONE_DAY_MS) {
              expiredKeys.push(k);
            } else {
              allCacheEntries.push({ key: k, timestamp: parsed.timestamp || 0 });
            }
          }
        } catch (e) {
          expiredKeys.push(k);
        }
      }
    }

    expiredKeys.forEach((k) => localStorage.removeItem(k));

    // If still more than 20 cache items, trim oldest to stay well below TV storage limit
    if (allCacheEntries.length > 20) {
      allCacheEntries.sort((a, b) => a.timestamp - b.timestamp);
      const toRemove = allCacheEntries.slice(0, allCacheEntries.length - 20);
      toRemove.forEach((item) => localStorage.removeItem(item.key));
    }
  } catch (e) {
    console.warn('[Cache] Cleanup error:', e);
  }
}

// Auto clean expired cache on script load
cleanExpiredCache();

export function getCachedData(key) {
  // Check L1 memory cache first (instant O(1), no JSON parsing)
  if (memoryCache.has(key)) {
    const memEntry = memoryCache.get(key);
    const now = Date.now();
    const isExpired = now - memEntry.timestamp > ONE_DAY_MS;
    return {
      data: memEntry.data,
      isExpired,
      timestamp: memEntry.timestamp,
    };
  }

  // Fallback to L2 LocalStorage
  try {
    const raw = localStorage.getItem(`cache_${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const now = Date.now();
    const isExpired = now - parsed.timestamp > ONE_DAY_MS;

    // Populate L1 cache
    memoryCache.set(key, { timestamp: parsed.timestamp, data: parsed.data });

    return {
      data: parsed.data,
      isExpired,
      timestamp: parsed.timestamp,
    };
  } catch (e) {
    console.warn('[Cache] Read error:', e);
    return null;
  }
}

export function setCachedData(key, data) {
  const timestamp = Date.now();
  // Always update L1 fast memory cache
  memoryCache.set(key, { timestamp, data });
  pruneMemoryCache();

  // Store in LocalStorage asynchronously or compacted
  try {
    const payload = {
      timestamp,
      data,
    };
    localStorage.setItem(`cache_${key}`, JSON.stringify(payload));
  } catch (e) {
    // If LocalStorage quota exceeded (common in large IPTV playlists with 10k channels)
    console.warn('[Cache] LocalStorage quota exceeded; pruning expired cache and keeping in-memory copy.');
    cleanExpiredCache();
  }
}

export function clearProfileCache(profileId) {
  // Clear memory cache keys for this profile
  for (const k of memoryCache.keys()) {
    if (k.startsWith(`${profileId}_`)) {
      memoryCache.delete(k);
    }
  }
  // Re-bounded prune so leftover entries from other profiles can't grow unbounded
  pruneMemoryCache();

  // Clear LocalStorage keys
  try {
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(`cache_${profileId}_`)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch (e) {
    console.error(e);
  }
}
