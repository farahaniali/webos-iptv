/**
 * Favorites service using localStorage keyed by profile ID + type.
 * Types: 'live' | 'vod' | 'series'
 */

function storageKey(profileId, type) {
  return `favorites_${profileId}_${type}`;
}

export function getFavorites(profileId, type = 'live') {
  try {
    // Legacy migration: if no typed key exists, read old unified key once
    const typedRaw = localStorage.getItem(storageKey(profileId, type));
    if (typedRaw !== null) return JSON.parse(typedRaw);

    if (type === 'live') {
      const legacyRaw = localStorage.getItem(`favorites_${profileId}`);
      if (legacyRaw) {
        const legacyData = JSON.parse(legacyRaw);
        // Migrate to new typed key
        localStorage.setItem(storageKey(profileId, 'live'), JSON.stringify(legacyData));
        return legacyData;
      }
    }
    return [];
  } catch (e) {
    console.error('Failed to read favorites', e);
    return [];
  }
}

export function saveFavorites(profileId, type = 'live', favoritesList) {
  try {
    localStorage.setItem(storageKey(profileId, type), JSON.stringify(favoritesList));
  } catch (e) {
    console.error('Failed to save favorites', e);
  }
}

export function toggleFavoriteItem(profileId, item, type = 'live') {
  const current = getFavorites(profileId, type);
  const itemId = item.stream_id || item.series_id;
  const exists = current.some((f) => (f.stream_id || f.series_id) === itemId);

  let updated;
  if (exists) {
    updated = current.filter((f) => (f.stream_id || f.series_id) !== itemId);
  } else {
    const entry = {
      stream_id: item.stream_id,
      series_id: item.series_id,
      name: item.name || item.title,
      stream_icon: item.stream_icon || item.cover,
      cover: item.cover,
      container_extension: item.container_extension,
      category_id: item.category_id,
      rating: item.rating,
      itemType: type,
      addedAt: Date.now(),
    };
    updated = [entry, ...current];
  }

  saveFavorites(profileId, type, updated);
  return updated;
}

export function isItemFavorite(favoritesList, itemId) {
  if (!favoritesList || !itemId) return false;
  return favoritesList.some((f) => (f.stream_id || f.series_id) === itemId);
}

/** Total count across all types for badge display */
export function getTotalFavoritesCount(profileId) {
  return (
    getFavorites(profileId, 'live').length +
    getFavorites(profileId, 'vod').length +
    getFavorites(profileId, 'series').length
  );
}

