import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { 
  Tv, 
  Film, 
  Clapperboard, 
  Search, 
  RefreshCw, 
  Settings,
  Play, 
  Folder, 
  ChevronRight,
  ArrowLeft,
  Loader2,
  Clock,
  Star,
  X
} from 'lucide-react';
import { 
  getLiveCategories, 
  getVodCategories, 
  getSeriesCategories,
  getLiveStreams,
  getVodStreams,
  getSeriesStreams,
  getSeriesInfo,
  getVodInfo,
  normalizeMediaTracks,
  buildStreamUrl 
} from '../services/xtream';
import { getCachedData, setCachedData, clearProfileCache } from '../services/cache';
import { getFavorites, toggleFavoriteItem, isItemFavorite, getTotalFavoritesCount } from '../services/favorites';
import { getWatchHistory, addToWatchHistory, getPlaybackProgress, getLastWatchedEpisode } from '../services/history';
import { getMediaMetadata } from '../services/metadata';

function formatTime(seconds) {
  if (!seconds || isNaN(seconds)) return '00:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }
  return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

// Memoized individual Media Card to prevent re-rendering when typing in search or scrolling
const MediaCard = React.memo(function MediaCard({ item, index, isFav, activeTab, onPlay, onToggleFav, focusGroup, profileId }) {
  const id = item.stream_id || item.series_id;
  const name = item.name || item.title || 'Untitled';
  const icon = item.stream_icon || item.cover;
  const cardRef = useRef(null);
  const longPressRef = useRef(false);
  const longPressTimerRef = useRef(null);

  // Hover metadata state
  const [metadata, setMetadata] = useState(null);
  const [showTooltip, setShowTooltip] = useState(false);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [tooltipAlign, setTooltipAlign] = useState('center'); // 'left' | 'center' | 'right'
  const hoverTimerRef = useRef(null);

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const clearHoverTimer = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const handleMouseEnter = () => {
    // Only fetch/show hover metadata for Movies and Series (not live channels)
    const isLive = activeTab === 'live' || activeTab === 'fav_live' || item.itemType === 'live' || item.stream_type === 'live';
    if (isLive) return;

    clearHoverTimer();

    // Dynamically calculate horizontal alignment relative to the grid container
    // so left-edge cards don't spill under the Categories/Sidebar panels
    if (cardRef.current) {
      const rect = cardRef.current.getBoundingClientRect();
      const container = cardRef.current.closest('.media-grid-container, .home-card-row, .home-view');
      const containerRect = container ? container.getBoundingClientRect() : null;
      const leftBoundary = containerRect ? containerRect.left : 0;
      const rightBoundary = containerRect ? containerRect.right : window.innerWidth;

      const is4K = window.innerWidth >= 2500 || window.innerHeight >= 1400;
      const tooltipWidth = is4K ? 650 : 400;
      const extraHalf = (tooltipWidth - rect.width) / 2;
      const padding = 16;

      if (rect.left - extraHalf < leftBoundary + padding) {
        setTooltipAlign('left');
      } else if (rect.right + extraHalf > rightBoundary - padding) {
        setTooltipAlign('right');
      } else {
        setTooltipAlign('center');
      }
    }

    hoverTimerRef.current = setTimeout(async () => {
      setShowTooltip(true);
      if (!metadata) {
        setLoadingMeta(true);
        const isSeries = activeTab === 'series' || activeTab === 'fav_series' || item.itemType === 'series' || Boolean(item.series_id);
        const type = isSeries ? 'series' : 'movie';
        const data = await getMediaMetadata({ title: name, type, year: item.year });
        setMetadata(data);
        setLoadingMeta(false);
      }
    }, 350); // 350ms delay
  };

  const handleMouseLeave = () => {
    clearHoverTimer();
    setShowTooltip(false);
  };

  const handleSelectDown = (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    longPressRef.current = false;
    clearLongPress();
    longPressTimerRef.current = setTimeout(() => {
      longPressRef.current = true;
      onToggleFav({ stopPropagation: () => {} }, item);
    }, 700);
  };

  const handleSelectUp = (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    clearLongPress();
    if (!longPressRef.current) onPlay(item, index);
    event.preventDefault();
  };

  const progressRatio = useMemo(() => {
    if (item.currentTime && item.duration) {
      return Math.min(100, Math.round((item.currentTime / item.duration) * 100));
    }
    if (profileId && item.stream_id) {
      const p = getPlaybackProgress(profileId, `vod_${item.stream_id}`);
      if (p?.currentTime && p?.duration) {
        return Math.min(100, Math.round((p.currentTime / p.duration) * 100));
      }
    }
    return 0;
  }, [item, profileId]);

  return (
    <div
      ref={cardRef}
      className="media-card focusable"
      data-focus-group={focusGroup}
      tabIndex="0"
      onClick={() => onPlay(item, index)}
      onKeyDown={(e) => {
        handleSelectDown(e);
      }}
      onKeyUp={handleSelectUp}
      onBlur={() => {
        clearLongPress();
        handleMouseLeave();
      }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <div className="poster-wrapper">
        <button
          className={`star-fav-btn ${isFav ? 'active-fav' : ''}`}
          onClick={(e) => onToggleFav(e, item)}
          title={isFav ? 'Remove from favorites' : 'Add to favorites'}
        >
          <Star 
            size={18} 
            fill={isFav ? '#f59e0b' : 'rgba(0,0,0,0.5)'} 
            color={isFav ? '#f59e0b' : '#ffffff'} 
          />
        </button>

        {icon ? (
          <img
            src={icon}
            alt={name}
            loading="lazy"
            decoding="async"
            onError={(e) => {
              e.target.style.display = 'none';
            }}
          />
        ) : (
          <div className="poster-fallback">
            {activeTab === 'live' || activeTab === 'favorites' ? <Tv size={36} /> : <Film size={36} />}
          </div>
        )}
        <div className="play-overlay">
          <Play size={36} fill="#ffffff" />
        </div>
        {progressRatio > 0 && (
          <div className="card-progress-bar">
            <div className="card-progress-fill" style={{ width: `${progressRatio}%` }} />
          </div>
        )}
      </div>
      <div className="item-meta">
        <span className="item-name" title={name}>{name}</span>
        {item.rating && <span className="item-rating">★ {item.rating}</span>}
      </div>

      {/* Hover Info Card (IMDb & Rotten Tomatoes & Genre & Plot) */}
      {showTooltip && (
        <div 
          className={`media-hover-tooltip align-${tooltipAlign}`}
          onClick={(e) => {
            e.stopPropagation();
            onPlay(item, index);
          }}
        >
          {loadingMeta ? (
            <div className="tooltip-loading">
              <Loader2 size={18} className="spinner" />
              <span>Fetching IMDb & Rotten Tomatoes...</span>
            </div>
          ) : metadata ? (
            <div className="tooltip-content">
              <div className="tooltip-title">{metadata.title || name} {metadata.year ? `(${metadata.year})` : ''}</div>
              
              <div className="tooltip-ratings">
                {metadata.imdbRating && (
                  <span className="rating-badge imdb-badge">
                    <span className="rating-logo">IMDb</span> {metadata.imdbRating}
                  </span>
                )}
                {metadata.rottenTomatoes && (
                  <span className="rating-badge rt-badge">
                    <span className="rating-logo">🍅</span> {metadata.rottenTomatoes}
                  </span>
                )}
                {metadata.rated && <span className="rated-tag">{metadata.rated}</span>}
                {metadata.runtime && <span className="runtime-tag">{metadata.runtime}</span>}
              </div>

              {metadata.genre && (
                <div className="tooltip-genre">
                  <strong>Genre:</strong> {metadata.genre}
                </div>
              )}

              {metadata.plot && (
                <div className="tooltip-plot">
                  {metadata.plot}
                </div>
              )}
            </div>
          ) : (
            <div className="tooltip-content">
              <div className="tooltip-title">{name}</div>
              {item.rating && <div className="tooltip-ratings"><span className="rating-badge imdb-badge">IPTV Rating: {item.rating}</span></div>}
              <div className="tooltip-plot" style={{ fontStyle: 'italic', color: '#94a3b8' }}>
                No online IMDb/Rotten Tomatoes record found for this release title.
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

function HomeView({ profile, slides, liveFavorites, vodFavorites, seriesFavorites, historyLive = [], historyVod = [], historySeries = [], newMovies, newSeries, onPlay, onToggleFav, onBrowse }) {
  const [slideIndex, setSlideIndex] = useState(0);
  const activeSlide = slides[slideIndex] || slides[0];

  useEffect(() => {
    if (slides.length < 2) return undefined;
    const timer = setInterval(() => setSlideIndex((index) => (index + 1) % slides.length), 7000);
    return () => clearInterval(timer);
  }, [slides.length]);

  useEffect(() => {
    if (slideIndex >= slides.length) setSlideIndex(0);
  }, [slideIndex, slides.length]);

  const renderRow = (title, items, type, emptyText, showIfEmpty = true) => {
    if (!showIfEmpty && (!items || items.length === 0)) return null;
    return (
      <section className={`home-row ${type === 'live' ? 'home-favourites-row' : ''}`}>
        <div className="home-row-heading">
          <h2>{title}</h2>
          <button className="home-see-all focusable" onClick={() => onBrowse(type)}>
            See all <ChevronRight size={17} />
          </button>
        </div>
        {items.length > 0 ? (
          <div className="home-card-row">
            {items.slice(0, 10).map((item, index) => {
              const id = item.stream_id || item.series_id || item.id;
              return (
                <MediaCard
                  key={`${type}-${id}-${index}`}
                  item={item}
                  index={index}
                  isFav={isItemFavorite(
                    type === 'live' ? liveFavorites : type === 'vod' ? vodFavorites : seriesFavorites,
                    id
                  )}
                  activeTab={type}
                  focusGroup={type}
                  profileId={profile?.id}
                  onPlay={onPlay}
                  onToggleFav={onToggleFav}
                />
              );
            })}
          </div>
        ) : <p className="home-empty">{emptyText}</p>}
      </section>
    );
  };

  return (
    <div className="home-view">
      {activeSlide ? (
        <section
          className="hero-banner focusable"
          tabIndex="0"
          style={{ backgroundImage: `linear-gradient(90deg, rgba(7, 11, 20, .98) 0%, rgba(7, 11, 20, .75) 42%, rgba(7, 11, 20, .12) 100%), url(${activeSlide.stream_icon || activeSlide.cover || ''})` }}
          onClick={() => onPlay(activeSlide)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') onPlay(activeSlide);
          }}
        >
          <div className="hero-copy">
            <span className="hero-kicker">{activeSlide.itemType === 'live' ? 'LIVE NOW' : 'NEW RELEASE'}</span>
            <h1>{activeSlide.name || activeSlide.title || 'Featured entertainment'}</h1>
            <p>{activeSlide.plot || activeSlide.description || 'Watch now on Stream IPTV.'}</p>
            <span className="hero-play-hint"><Play size={16} fill="currentColor" /> Press OK to watch</span>
          </div>
          {slides.length > 1 && (
            <div className="hero-dots" aria-label="Featured slides">
              {slides.map((slide, index) => (
                <button
                  key={`${slide.stream_id || slide.series_id}-${index}`}
                  className={`hero-dot focusable ${index === slideIndex ? 'active' : ''}`}
                  aria-label={`Featured slide ${index + 1}`}
                  onClick={(event) => { event.stopPropagation(); setSlideIndex(index); }}
                />
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="home-welcome">
          <h1>Welcome back, {profile.name}</h1>
          <p>Choose a channel, movie, or series to start watching.</p>
        </section>
      )}

      {/* Recently Played Rows on Home */}
      {renderRow('Recently Played: Live TV', historyLive, 'live', '', false)}
      {renderRow('Recently Played: Movies', historyVod, 'vod', '', false)}
      {renderRow('Recently Played: Series', historySeries, 'series', '', false)}

      {renderRow('Your TV favourites', liveFavorites, 'live', 'Add live channels to favourites and they will appear here.')}
      {renderRow('New movies', newMovies, 'vod', 'New movie releases will appear here when your provider supplies them.')}
      {renderRow('New series', newSeries, 'series', 'New series releases will appear here when your provider supplies them.')}
    </div>
  );
}

export default function Dashboard({ 
  profile, 
  userInfo, 
  onOpenProfiles, 
  onPlayStream,
  isActive = true,
}) {
  const [activeTab, setActiveTab] = useState('home'); // 'home' | 'live' | 'vod' | 'series' | 'fav_live' | 'fav_vod' | 'fav_series'
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState(null);
  
  const [items, setItems] = useState([]);
  // Per-type favorites
  const [favLive,   setFavLive]   = useState([]);
  const [favVod,    setFavVod]    = useState([]);
  const [favSeries, setFavSeries] = useState([]);

  // Per-type watch history (last played)
  const [histLive,   setHistLive]   = useState([]);
  const [histVod,    setHistVod]    = useState([]);
  const [histSeries, setHistSeries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  
  // Debounced search query state for smooth responsiveness
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const searchDebounceRef = useRef(null);

  // Pagination / Chunk limit to keep webOS DOM ultra-responsive with 10k channels
  const [displayLimit, setDisplayLimit] = useState(60);

  // Series Detail Modal / View
  const [selectedSeries, setSelectedSeries] = useState(null);
  const [seriesDetails, setSeriesDetails] = useState(null);
  const [loadingSeries, setLoadingSeries] = useState(false);
  const [homeContent, setHomeContent] = useState({ live: [], vod: [], series: [] });
  const homeNavRef = useRef(null);
  const liveFavouriteNavRef = useRef(null);
  const refreshNavRef = useRef(null);
  const configNavRef = useRef(null);

  // Create a fast lookup Set for favorites O(1) checks — per active section type
  const activeFavType = activeTab.startsWith('fav_') ? activeTab.slice(4) : 
                        activeTab === 'live' ? 'live' : 
                        activeTab === 'vod'  ? 'vod'  : 'series';
  const activeFavList = activeFavType === 'live' ? favLive : activeFavType === 'vod' ? favVod : favSeries;
  const favoriteIdsSet = useMemo(() => {
    return new Set(activeFavList.map((f) => f.stream_id || f.series_id));
  }, [activeFavList]);

  // Load all favorites and watch history for current profile on mount / profile change
  useEffect(() => {
    if (profile?.id) {
      setFavLive(getFavorites(profile.id, 'live'));
      setFavVod(getFavorites(profile.id, 'vod'));
      setFavSeries(getFavorites(profile.id, 'series'));

      setHistLive(getWatchHistory(profile.id, 'live'));
      setHistVod(getWatchHistory(profile.id, 'vod'));
      setHistSeries(getWatchHistory(profile.id, 'series'));
    }
  }, [profile?.id]);

  // Debounce search input (150ms) to eliminate typing lag
  const handleSearchChange = (e) => {
    const val = e.target.value;
    setSearchInput(val);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      setSearchQuery(val);
      setDisplayLimit(60);
    }, 150);
  };

  // Reset pagination limit when category changes
  useEffect(() => {
    setDisplayLimit(60);
  }, [selectedCategory, activeTab]);

  const loadHome = useCallback(async () => {
    setLoading(true);
    try {
      const readList = async (type, fetcher) => {
        const key = `${profile.id}_home_${type}`;
        const cached = getCachedData(key);
        if (cached && !cached.isExpired) return Array.isArray(cached.data) ? cached.data : [];
        const data = await fetcher();
        const list = Array.isArray(data) ? data : [];
        setCachedData(key, list);
        return list;
      };
      const results = await Promise.allSettled([
        readList('live', () => getLiveStreams(profile.serverUrl, profile.username, profile.password)),
        readList('vod', () => getVodStreams(profile.serverUrl, profile.username, profile.password)),
        readList('series', () => getSeriesStreams(profile.serverUrl, profile.username, profile.password)),
      ]);
      const lists = results.map((result) => result.status === 'fulfilled' ? result.value : []);
      setHomeContent({ live: lists[0], vod: lists[1], series: lists[2] });
      setItems(lists[0]);
    } finally {
      setLoading(false);
    }
  }, [profile]);

  const loadFavoritesTab = useCallback((tab) => {
    setLoading(true);
    const type = tab.slice(4); // 'live' | 'vod' | 'series'
    const favs = getFavorites(profile.id, type);
    if (type === 'live')   setFavLive(favs);
    if (type === 'vod')    setFavVod(favs);
    if (type === 'series') setFavSeries(favs);
    setCategories([
      { category_id: 'fav_all', category_name: `All Favorites (${favs.length})` }
    ]);
    setSelectedCategory('fav_all');
    setItems(favs);
    setLoading(false);
  }, [profile.id]);

  const loadHistoryTab = useCallback((tab) => {
    setLoading(true);
    const type = tab.slice(5); // 'live' | 'vod' | 'series'
    const hist = getWatchHistory(profile.id, type);
    if (type === 'live')   setHistLive(hist);
    if (type === 'vod')    setHistVod(hist);
    if (type === 'series') setHistSeries(hist);
    setCategories([
      { category_id: 'hist_all', category_name: `Recently Played (${hist.length})` }
    ]);
    setSelectedCategory('hist_all');
    setItems(hist);
    setLoading(false);
  }, [profile.id]);

  const loadCategories = useCallback(async (tab, forceRefresh = false) => {
    setLoading(true);
    setCategories([]);
    setSelectedCategory(null);
    setItems([]);
    setSelectedSeries(null);

    const cacheKey = `${profile.id}_${tab}_categories`;
    const cached = getCachedData(cacheKey);

    // If cache is valid (not forced and not expired)
    if (!forceRefresh && cached && !cached.isExpired) {
      setCategories(cached.data);
      setSelectedCategory('all');
      setLastUpdated(new Date(cached.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      loadStreams(tab, 'all', false);
      setLoading(false);
      return;
    }

    try {
      let cats = [];
      if (tab === 'live') {
        cats = await getLiveCategories(profile.serverUrl, profile.username, profile.password);
      } else if (tab === 'vod') {
        cats = await getVodCategories(profile.serverUrl, profile.username, profile.password);
      } else if (tab === 'series') {
        cats = await getSeriesCategories(profile.serverUrl, profile.username, profile.password);
      }

      const allCat = { category_id: 'all', category_name: 'All Channels / Items' };
      const fullList = [allCat, ...(Array.isArray(cats) ? cats : [])];
      setCategories(fullList);
      setCachedData(cacheKey, fullList);
      setLastUpdated(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      
      setSelectedCategory('all');
      loadStreams(tab, 'all', forceRefresh);
    } catch (err) {
      console.error('Failed to load categories:', err);
    } finally {
      setLoading(false);
    }
  }, [profile]);

  const loadStreams = useCallback(async (tab, categoryId, forceRefresh = false) => {
    if (tab.startsWith('fav_')) {
      const type = tab.slice(4);
      const favs = getFavorites(profile.id, type);
      setItems(favs);
      return;
    }
    if (tab.startsWith('hist_')) {
      const type = tab.slice(5);
      const hist = getWatchHistory(profile.id, type);
      setItems(hist);
      return;
    }

    setLoading(true);
    const catParam = categoryId === 'all' ? '' : categoryId;
    const cacheKey = `${profile.id}_${tab}_streams_${categoryId}`;
    const cached = getCachedData(cacheKey);

    if (!forceRefresh && cached && !cached.isExpired) {
      setItems(cached.data);
      setLoading(false);
      return;
    }

    try {
      let data = [];
      if (tab === 'live') {
        data = await getLiveStreams(profile.serverUrl, profile.username, profile.password, catParam);
      } else if (tab === 'vod') {
        data = await getVodStreams(profile.serverUrl, profile.username, profile.password, catParam);
      } else if (tab === 'series') {
        data = await getSeriesStreams(profile.serverUrl, profile.username, profile.password, catParam);
      }
      const streamList = Array.isArray(data) ? data : [];
      setItems(streamList);
      setCachedData(cacheKey, streamList);
    } catch (err) {
      console.error('Failed to fetch streams:', err);
    } finally {
      setLoading(false);
    }
  }, [profile]);

  // Load categories and initial stream list when active tab or profile changes.
  // Declared AFTER all loader callbacks so every function it calls can be listed
  // in the dependency array (no stale closures, no TDZ issues).
  useEffect(() => {
    if (activeTab === 'home') {
      loadHome();
    } else if (activeTab.startsWith('fav_')) {
      loadFavoritesTab(activeTab);
    } else if (activeTab.startsWith('hist_')) {
      loadHistoryTab(activeTab);
    } else {
      loadCategories(activeTab, false);
    }
  }, [activeTab, profile.id, loadHome, loadFavoritesTab, loadHistoryTab, loadCategories]);

  // Manual Refresh Button Handler
  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    clearProfileCache(profile.id);
    if (activeTab === 'home') {
      await loadHome();
    } else if (activeTab.startsWith('fav_')) {
      loadFavoritesTab(activeTab);
    } else if (activeTab.startsWith('hist_')) {
      loadHistoryTab(activeTab);
    } else {
      await loadCategories(activeTab, true);
    }
    setIsRefreshing(false);
  };

  const handleCategoryClick = (catId) => {
    setSelectedCategory(catId);
    setSelectedSeries(null);
    loadStreams(activeTab, catId, false);
  };

  const handleToggleFavorite = useCallback((e, item) => {
    e.stopPropagation();
    // Determine type from current tab or item properties
    const type = activeTab === 'home' ? (item.itemType || 'live')
               : activeTab === 'vod' || activeTab === 'fav_vod' ? 'vod'
               : activeTab === 'series' || activeTab === 'fav_series' ? 'series'
               : 'live';
    const updated = toggleFavoriteItem(profile.id, item, type);
    if (type === 'live')   setFavLive(updated);
    if (type === 'vod')    setFavVod(updated);
    if (type === 'series') setFavSeries(updated);
    // Refresh items if we are on the matching fav tab
    if (activeTab === `fav_${type}`) {
      setItems(updated);
      setCategories([{ category_id: 'fav_all', category_name: `All Favorites (${updated.length})` }]);
    }
  }, [profile.id, activeTab]);

  // Memoize filtered items list
  const filteredItems = useMemo(() => {
    if (!searchQuery.trim()) return items;
    const query = searchQuery.toLowerCase();
    return items.filter((item) => {
      const name = item.name || item.title || '';
      return name.toLowerCase().includes(query);
    });
  }, [items, searchQuery]);

  // Lazy chunk of items to render in DOM
  const visibleItems = useMemo(() => {
    return filteredItems.slice(0, displayLimit);
  }, [filteredItems, displayLimit]);

  // Handle scroll down in grid to dynamically load more cards
  const handleGridScroll = (e) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    if (scrollHeight - scrollTop - clientHeight < 400) {
      if (displayLimit < filteredItems.length) {
        setDisplayLimit((prev) => Math.min(prev + 60, filteredItems.length));
      }
    }
  };

  const handleItemClick = useCallback(async (item, index = -1) => {
    const itemType = item.itemType || (item.stream_id ? 'live' : 'series');
    const isLiveType = activeTab === 'live' || activeTab === 'fav_live' || (activeTab === 'home' && itemType === 'live') ||
      (activeTab === 'favorites' && (item.itemType === 'live' || !item.container_extension));
    const isVodType  = activeTab === 'vod'  || activeTab === 'fav_vod' || (activeTab === 'home' && itemType === 'vod') ||
      (activeTab === 'favorites' && item.itemType === 'vod');
    const isSeriesType = activeTab === 'series' || activeTab === 'fav_series' || (activeTab === 'home' && itemType === 'series') ||
      (activeTab === 'favorites' && item.itemType === 'series');
    
    // Build lightweight playlist of surrounding items for Live TV channel changing
    const liveItems = activeTab === 'home' && itemType === 'live'
      ? favLive
      : filteredItems;
    const channelPlaylist = liveItems.map((c) => ({
      stream_id: c.stream_id,
      name: c.name || c.title || 'Live Channel',
      title: c.name || c.title || 'Live Channel',
      url: buildStreamUrl(
        profile.serverUrl,
        profile.username,
        profile.password,
        c.stream_id,
        'live'
      ),
      isLive: true,
    }));

    const clickedIndex = index >= 0 && liveItems === filteredItems ? index : liveItems.findIndex(
      (f) => (f.stream_id || f.series_id) === (item.stream_id || item.series_id)
    );

    if (isLiveType && item.stream_id) {
      const url = buildStreamUrl(profile.serverUrl, profile.username, profile.password, item.stream_id, 'live');
      addToWatchHistory(profile.id, 'live', {
        ...item,
        id: item.stream_id,
        stream_id: item.stream_id,
        name: item.name || item.title || 'Live Channel',
        stream_icon: item.stream_icon || item.cover,
        itemType: 'live',
      });
      setHistLive(getWatchHistory(profile.id, 'live'));
      onPlayStream({ url, title: item.name || 'Live Channel', isLive: true, channelPlaylist, initialIndex: clickedIndex >= 0 ? clickedIndex : 0, activeTab });
    } else if (isVodType || activeTab === 'vod' || activeTab === 'hist_vod' || activeTab === 'fav_vod') {
      const ext = item.container_extension || 'mp4';
      const url = buildStreamUrl(profile.serverUrl, profile.username, profile.password, item.stream_id, 'movie', ext);
      const vodProgress = getPlaybackProgress(profile.id, `vod_${item.stream_id}`);
      const resumeTime = (vodProgress && vodProgress.currentTime > 10 && (!vodProgress.duration || vodProgress.currentTime < vodProgress.duration * 0.95))
        ? vodProgress.currentTime
        : 0;

      addToWatchHistory(profile.id, 'vod', {
        ...item,
        id: item.stream_id,
        stream_id: item.stream_id,
        name: item.name || item.title || 'Movie',
        stream_icon: item.stream_icon || item.cover,
        container_extension: ext,
        year: item.year,
        currentTime: resumeTime,
        itemType: 'vod',
      });
      setHistVod(getWatchHistory(profile.id, 'vod'));
      let mediaTracks = normalizeMediaTracks(item);
      try {
        const details = await getVodInfo(profile.serverUrl, profile.username, profile.password, item.stream_id);
        mediaTracks = normalizeMediaTracks(details || item);
      } catch (e) {
        console.warn('Unable to load movie track metadata:', e);
      }
      onPlayStream({
        url,
        title: item.name || 'Movie',
        isLive: false,
        resumeTime,
        mediaTracks,
        mediaItem: {
          id: item.stream_id,
          title: item.name || 'Movie',
          type: 'movie',
          year: item.year,
          resumeTime,
        },
      });
    } else if (isSeriesType || activeTab === 'series' || activeTab === 'hist_series' || activeTab === 'fav_series') {
      setSelectedSeries(item);
      setLoadingSeries(true);
      try {
        const details = await getSeriesInfo(profile.serverUrl, profile.username, profile.password, item.series_id);
        setSeriesDetails(details);
      } catch (e) {
        console.error('Error fetching series info:', e);
      } finally {
        setLoadingSeries(false);
      }
    }
  }, [activeTab, filteredItems, favLive, profile, onPlayStream]);

  // webOS remotes send directional keys; move focus to the nearest visible control/card.
  useEffect(() => {
    if (!isActive) return;
    const handleDirectionalKeys = (event) => {
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const current = document.activeElement;
      if (!current || !current.matches('button, input, .focusable')) return;
      const candidates = [...document.querySelectorAll('button:not([disabled]), input, .focusable')]
        .filter((element) => element !== current && element.getClientRects().length > 0);
      const currentRect = current.getBoundingClientRect();
      const direction = {
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
      }[event.key];

      if (current.closest('.sidebar') && event.key === 'ArrowRight') {
        const firstContentItem = activeTab === 'home'
          ? document.querySelector('[data-focus-group="live"]')
          : document.querySelector('.media-grid-container .focusable');
        if (firstContentItem) {
          event.preventDefault();
          firstContentItem.focus();
          firstContentItem.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          return;
        }
      }

      if (current.dataset.navId === 'fav-series' && event.key === 'ArrowDown') {
        event.preventDefault();
        refreshNavRef.current?.focus();
        return;
      }

      if (current === refreshNavRef.current && event.key === 'ArrowDown') {
        event.preventDefault();
        configNavRef.current?.focus();
        return;
      }

      let best = null;
      let bestScore = Infinity;
      candidates.forEach((element) => {
        const rect = element.getBoundingClientRect();
        const dx = rect.left + rect.width / 2 - (currentRect.left + currentRect.width / 2);
        const dy = rect.top + rect.height / 2 - (currentRect.top + currentRect.height / 2);
        const primary = dx * direction[0] + dy * direction[1];
        if (primary <= 4) return;
        const secondary = Math.abs(dx * direction[1] - dy * direction[0]);
        const score = primary + secondary * 1.8;
        if (score < bestScore) { bestScore = score; best = element; }
      });
      if (best) {
        event.preventDefault();
        best.focus({ preventScroll: true });
        best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    };
    window.addEventListener('keydown', handleDirectionalKeys);
    return () => window.removeEventListener('keydown', handleDirectionalKeys);
  }, [isActive, activeTab]);

  // webOS Back button / Escape handling for series detail overlay in Dashboard
  useEffect(() => {
    if (!isActive) return;
    const handleBackKey = (event) => {
      const isBackKey =
        event.keyCode === 461 ||
        event.key === 'Escape' ||
        event.key === 'XF86Back' ||
        event.key === 'GoBack' ||
        event.key === 'BrowserBack' ||
        event.keyCode === 27 ||
        (
          (event.keyCode === 8 || event.key === 'Backspace') &&
          !['INPUT', 'TEXTAREA'].includes(event.target?.tagName)
        );
      if (!isBackKey) return;

      if (selectedSeries) {
        event.preventDefault();
        event.stopPropagation();
        setSelectedSeries(null);
      }
    };
    window.addEventListener('keydown', handleBackKey, true);
    return () => window.removeEventListener('keydown', handleBackKey, true);
  }, [isActive, selectedSeries]);

  // Refresh history items when returning to the dashboard from the player
  useEffect(() => {
    if (isActive && activeTab.startsWith('hist_')) {
      loadHistoryTab(activeTab);
    }
  }, [isActive, activeTab, loadHistoryTab]);

  // Give the LG remote a deterministic starting point when the dashboard opens.
  useEffect(() => {
    if (activeTab === 'home' && homeNavRef.current) {
      homeNavRef.current.focus();
    }
  }, [activeTab]);

  const playEpisode = async (episode, explicitResumeTime = null) => {
    const ext = episode.container_extension || 'mp4';
    const seriesId = selectedSeries?.series_id || selectedSeries?.id;
    const url = buildStreamUrl(
      profile.serverUrl,
      profile.username,
      profile.password,
      episode.id,
      'series',
      ext
    );

    let resumeTime = explicitResumeTime;
    if (resumeTime === null || resumeTime === undefined) {
      const epProg = getPlaybackProgress(profile.id, `series_${seriesId}_S${episode.season}E${episode.episode_num}`);
      resumeTime = (epProg && epProg.currentTime > 10 && (!epProg.duration || epProg.currentTime < epProg.duration * 0.95))
        ? epProg.currentTime
        : 0;
    }

    let mediaTracks = normalizeMediaTracks(episode);
    let allSeriesEpisodes = [];

    try {
      const details = await getSeriesInfo(
        profile.serverUrl,
        profile.username,
        profile.password,
        seriesId
      );
      if (details?.episodes) {
        allSeriesEpisodes = Object.values(details.episodes).flat();
      } else if (seriesDetails?.episodes) {
        allSeriesEpisodes = Object.values(seriesDetails.episodes).flat();
      }
      const episodeDetails = allSeriesEpisodes.find(
        (candidate) => String(candidate?.id) === String(episode.id)
      );
      mediaTracks = normalizeMediaTracks(episodeDetails || episode);
    } catch (e) {
      console.warn('Unable to load episode track metadata:', e);
      if (seriesDetails?.episodes) {
        allSeriesEpisodes = Object.values(seriesDetails.episodes).flat();
      }
    }

    // Sort all series episodes sequentially across seasons
    allSeriesEpisodes.sort((a, b) => {
      const sA = Number(a.season ?? 1);
      const sB = Number(b.season ?? 1);
      if (sA !== sB) return sA - sB;
      return Number(a.episode_num ?? 1) - Number(b.episode_num ?? 1);
    });

    const episodePlaylist = allSeriesEpisodes.map((ep) => {
      const epExt = ep.container_extension || ext || 'mp4';
      const epUrl = buildStreamUrl(profile.serverUrl, profile.username, profile.password, ep.id, 'series', epExt);
      return {
        id: ep.id,
        stream_id: ep.id,
        episodeId: ep.id,
        seriesId,
        seriesName: selectedSeries?.name || 'Series',
        season: ep.season,
        episode_num: ep.episode_num,
        episodeTitle: ep.title,
        title: `${selectedSeries?.name || 'Series'} - S${ep.season}E${ep.episode_num}${ep.title ? ': ' + ep.title : ''}`,
        url: epUrl,
        cover: ep.info?.movie_image || selectedSeries?.cover || selectedSeries?.stream_icon,
        container_extension: epExt,
        isEpisode: true,
      };
    });

    const currentIdx = episodePlaylist.findIndex((ep) => String(ep.id) === String(episode.id));
    const initialIndex = currentIdx >= 0 ? currentIdx : 0;

    addToWatchHistory(profile.id, 'series', {
      ...selectedSeries,
      id: seriesId,
      series_id: seriesId,
      seriesId,
      name: selectedSeries?.name || selectedSeries?.title || 'Series',
      cover: selectedSeries?.cover || selectedSeries?.stream_icon,
      stream_icon: selectedSeries?.cover || selectedSeries?.stream_icon,
      season: episode.season,
      episode: episode.episode_num,
      episodeId: episode.id,
      episodeTitle: episode.title,
      currentTime: resumeTime,
      itemType: 'series',
    });
    setHistSeries(getWatchHistory(profile.id, 'series'));

    onPlayStream({
      url,
      title: `${selectedSeries?.name || 'Series'} - S${episode.season}E${episode.episode_num}${episode.title ? ': ' + episode.title : ''}`,
      isLive: false,
      resumeTime,
      mediaTracks,
      channelPlaylist: episodePlaylist,
      initialIndex,
      mediaItem: {
        id: episode.id,
        seriesId,
        title: selectedSeries?.name || 'Series',
        type: 'series',
        season: episode.season,
        episode: episode.episode_num,
        episodeId: episode.id,
        episodeTitle: episode.title,
        resumeTime,
      },
    });
  };

  const newMovies = useMemo(() => (
    [...homeContent.vod]
      .sort((a, b) => String(b.releaseDate || b.added || b.year || '').localeCompare(String(a.releaseDate || a.added || a.year || '')))
      .slice(0, 10)
      .map((item) => ({ ...item, itemType: 'vod' }))
  ), [homeContent.vod]);
  const newSeries = useMemo(() => (
    [...homeContent.series]
      .sort((a, b) => String(b.releaseDate || b.added || b.year || '').localeCompare(String(a.releaseDate || a.added || a.year || '')))
      .slice(0, 10)
      .map((item) => ({ ...item, itemType: 'series' }))
  ), [homeContent.series]);
  const homeLive = useMemo(() => (
    homeContent.live.map((item) => ({ ...item, itemType: 'live' }))
  ), [homeContent.live]);
  const featuredSlides = useMemo(() => (
    [...newMovies.slice(0, 3), ...newSeries.slice(0, 2), ...homeLive.slice(0, 1)]
  ), [newMovies, newSeries, homeLive]);

  const seriesLastWatched = useMemo(() => {
    if (!selectedSeries || !profile?.id) return null;
    const seriesId = selectedSeries.series_id || selectedSeries.id;
    return getLastWatchedEpisode(profile.id, seriesId);
  }, [selectedSeries, profile?.id]);

  return (
    <div className="dashboard-layout">
      {/* Sidebar Navigation */}
      <aside className="sidebar">
        <div className="brand">
          <img src="/icon.png" alt="Stream IPTV" style={{ width: 28, height: 28, borderRadius: 6, marginRight: 10, objectFit: 'contain' }} />
          <span className="brand-name">Stream IPTV</span>
        </div>

        <nav className="nav-tabs">
          <button
            ref={homeNavRef}
            data-nav-id="home"
            className={`nav-tab-btn ${activeTab === 'home' ? 'active' : ''}`}
            onClick={() => setActiveTab('home')}
          >
            <Play size={22} />
            <span>Home</span>
          </button>

          <button
            className={`nav-tab-btn ${activeTab === 'live' ? 'active' : ''}`}
            onClick={() => setActiveTab('live')}
          >
            <Tv size={22} />
            <span>Live TV</span>
          </button>

          <button
            ref={liveFavouriteNavRef}
            data-nav-id="fav-live"
            className={`nav-tab-btn favorites-tab-btn ${activeTab === 'fav_live' ? 'active' : ''}`}
            onClick={() => setActiveTab('fav_live')}
          >
            <Star size={18} fill={activeTab === 'fav_live' ? '#f59e0b' : 'none'} color="#f59e0b" />
            <span>Favourites ({favLive.length})</span>
          </button>

          <button
            data-nav-id="hist-live"
            className={`nav-tab-btn favorites-tab-btn ${activeTab === 'hist_live' ? 'active' : ''}`}
            onClick={() => setActiveTab('hist_live')}
          >
            <Clock size={17} color="#38bdf8" />
            <span>Last Played ({histLive.length})</span>
          </button>

          <button
            className={`nav-tab-btn ${activeTab === 'vod' ? 'active' : ''}`}
            onClick={() => setActiveTab('vod')}
          >
            <Film size={22} />
            <span>Movies</span>
          </button>

          <button
            data-nav-id="fav-vod"
            className={`nav-tab-btn favorites-tab-btn ${activeTab === 'fav_vod' ? 'active' : ''}`}
            onClick={() => setActiveTab('fav_vod')}
          >
            <Star size={18} fill={activeTab === 'fav_vod' ? '#f59e0b' : 'none'} color="#f59e0b" />
            <span>Favourites ({favVod.length})</span>
          </button>

          <button
            data-nav-id="hist-vod"
            className={`nav-tab-btn favorites-tab-btn ${activeTab === 'hist_vod' ? 'active' : ''}`}
            onClick={() => setActiveTab('hist_vod')}
          >
            <Clock size={17} color="#38bdf8" />
            <span>Last Played ({histVod.length})</span>
          </button>

          <button
            className={`nav-tab-btn ${activeTab === 'series' ? 'active' : ''}`}
            onClick={() => setActiveTab('series')}
          >
            <Clapperboard size={22} />
            <span>Series</span>
          </button>

          <button
            data-nav-id="fav-series"
            className={`nav-tab-btn favorites-tab-btn ${activeTab === 'fav_series' ? 'active' : ''}`}
            onClick={() => setActiveTab('fav_series')}
          >
            <Star size={18} fill={activeTab === 'fav_series' ? '#f59e0b' : 'none'} color="#f59e0b" />
            <span>Favourites ({favSeries.length})</span>
          </button>

          <button
            data-nav-id="hist-series"
            className={`nav-tab-btn favorites-tab-btn ${activeTab === 'hist_series' ? 'active' : ''}`}
            onClick={() => setActiveTab('hist_series')}
          >
            <Clock size={17} color="#38bdf8" />
            <span>Last Played ({histSeries.length})</span>
          </button>
        </nav>

        {/* Profile & Refresh Action Bar */}
        <div className="user-profile-section">
          <div className="user-badge">
            <span className="username">{profile.name}</span>
            <span className="exp-date">User: {profile.username}</span>
            {lastUpdated && !activeTab.startsWith('fav_') && (
              <span className="cache-indicator">
                <Clock size={11} /> Cached {lastUpdated}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <button 
              ref={refreshNavRef}
              data-nav-id="refresh"
              className="refresh-btn focusable" 
              onClick={handleManualRefresh} 
              disabled={isRefreshing || loading}
              title="Refresh IPTV data from server"
            >
              <RefreshCw size={16} className={isRefreshing ? 'spinner' : ''} />
              <span>{isRefreshing ? 'Refreshing...' : 'Refresh Streams'}</span>
            </button>

            <button ref={configNavRef} data-nav-id="config" className="profiles-switch-btn focusable" onClick={onOpenProfiles} title="Config">
              <Settings size={16} />
              <span>Config</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="main-content">
        {/* Top Header bar with search and quick refresh */}
        <header className="top-bar">
          <div className="search-bar">
            <Search size={20} className="search-icon" />
            <input
              type="text"
              placeholder={`Search in ${activeTab === 'home' ? 'Home' : activeTab === 'fav_live' || activeTab === 'fav_vod' || activeTab === 'fav_series' ? 'Favourites' : activeTab === 'live' ? 'Live Channels' : activeTab === 'vod' ? 'Movies' : 'Series'}...`}
              value={searchInput}
              onChange={handleSearchChange}
            />
            {searchInput && (
              <button
                type="button"
                className="search-clear-btn"
                onClick={() => {
                  if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
                  setSearchInput('');
                  setSearchQuery('');
                  setDisplayLimit(60);
                }}
                title="Clear all text"
              >
                <X size={16} />
                <span className="clear-text-label">Clear all</span>
              </button>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <button
              className="top-refresh-btn focusable"
              onClick={handleManualRefresh}
              disabled={isRefreshing || loading}
              title="Refresh IPTV content from server"
            >
              <RefreshCw size={17} className={isRefreshing ? 'spinner' : ''} />
              <span>Refresh</span>
            </button>
            <div className="tab-indicator">
              {activeTab.toUpperCase()} ({filteredItems.length} items)
            </div>
          </div>
        </header>

        {/* Content Split: Categories Sidebar & Grid of Media */}
        {activeTab === 'home' ? (
          <HomeView
            profile={profile}
            slides={featuredSlides}
            liveFavorites={favLive}
            vodFavorites={favVod}
            seriesFavorites={favSeries}
            historyLive={histLive}
            historyVod={histVod}
            historySeries={histSeries}
            newMovies={newMovies}
            newSeries={newSeries}
            onPlay={handleItemClick}
            onToggleFav={handleToggleFavorite}
            onBrowse={setActiveTab}
          />
        ) : <div className="content-body">
          {/* Categories Sub-nav */}
          <div className="categories-panel">
            <h3 className="section-title">
              <Folder size={18} /> {activeTab === 'favorites' ? 'Favorites' : 'Categories'}
            </h3>
            <div className="categories-list">
              {categories.map((cat) => (
                <button
                  key={cat.category_id}
                  className={`category-item-btn ${selectedCategory === cat.category_id ? 'active' : ''}`}
                  onClick={() => handleCategoryClick(cat.category_id)}
                >
                  <span className="cat-name">{cat.category_name}</span>
                  <ChevronRight size={16} className="chevron" />
                </button>
              ))}
            </div>
          </div>

          {/* Grid View with Scroll Virtualization Chunking */}
          <div className="media-grid-container" onScroll={handleGridScroll}>
            {loading ? (
              <div className="loading-state">
                <Loader2 size={48} className="spinner" />
                <p>Loading channels & items...</p>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="empty-state">
                {activeTab.startsWith('hist_') ? (
                  <>
                    <Clock size={44} color="#38bdf8" />
                    <p style={{ marginTop: '12px' }}>No playback history yet.</p>
                    <span style={{ fontSize: '13px', color: '#94a3b8' }}>
                      Streams you play will automatically appear here.
                    </span>
                  </>
                ) : activeTab === 'fav_live' || activeTab === 'fav_vod' || activeTab === 'fav_series' ? (
                  <>
                    <Star size={44} color="#f59e0b" />
                    <p style={{ marginTop: '12px' }}>No favourites saved yet.</p>
                    <span style={{ fontSize: '13px', color: '#94a3b8' }}>
                      Click the ★ on any {activeTab === 'fav_live' ? 'live channel' : activeTab === 'fav_vod' ? 'movie' : 'series'} to add it here.
                    </span>
                  </>
                ) : (
                  <>
                    <p>No streams found for this category or search term.</p>
                    <button className="top-refresh-btn" style={{ marginTop: '12px' }} onClick={handleManualRefresh}>
                      <RefreshCw size={16} /> Click to Refresh Data
                    </button>
                  </>
                )}
              </div>
            ) : (
              <>
                <div className="media-grid">
                  {visibleItems.map((item, idx) => {
                    const id = item.stream_id || item.series_id;
                    const isFav = favoriteIdsSet.has(id);

                    return (
                      <MediaCard
                        key={`${id}-${idx}`}
                        item={item}
                        index={idx}
                        isFav={isFav}
                        activeTab={activeTab}
                        focusGroup={activeTab}
                        profileId={profile?.id}
                        onPlay={handleItemClick}
                        onToggleFav={handleToggleFavorite}
                      />
                    );
                  })}
                </div>

                {/* Show indicator if more items are available on scroll */}
                {visibleItems.length < filteredItems.length && (
                  <div style={{ textAlign: 'center', padding: '24px 0', color: '#94a3b8', fontSize: '13px' }}>
                    Showing {visibleItems.length} of {filteredItems.length} items. Scroll down to view more.
                  </div>
                )}
              </>
            )}
          </div>
        </div>}
      </main>

      {/* Series Detail Overlay / Modal */}
      {selectedSeries && (
        <div className="series-modal-overlay">
          <div className="series-modal-content">
            <button className="modal-close-btn" onClick={() => setSelectedSeries(null)}>
              <ArrowLeft size={20} /> Back
            </button>
            
            <div className="series-header">
              <div className="series-poster">
                {selectedSeries.cover && <img src={selectedSeries.cover} alt={selectedSeries.name} />}
              </div>
              <div className="series-info">
                <h2>{selectedSeries.name}</h2>
                <p className="plot">{seriesDetails?.info?.plot || selectedSeries.plot || 'No synopsis available.'}</p>
                <div className="series-genres">
                  {seriesDetails?.info?.genre && <span>Genre: {seriesDetails.info.genre}</span>}
                  {seriesDetails?.info?.releaseDate && <span>Released: {seriesDetails.info.releaseDate}</span>}
                </div>
                {seriesLastWatched && (
                  <button 
                    className="series-resume-btn focusable"
                    tabIndex="0"
                    onClick={() => {
                      const seriesEpisodes = Object.values(seriesDetails?.episodes || {}).flat();
                      const found = seriesEpisodes.find(
                        (cand) => (cand.id && String(cand.id) === String(seriesLastWatched.episodeId)) ||
                                  (String(cand.season) === String(seriesLastWatched.season) && String(cand.episode_num) === String(seriesLastWatched.episode))
                      ) || {
                        id: seriesLastWatched.episodeId,
                        season: seriesLastWatched.season,
                        episode_num: seriesLastWatched.episode,
                        title: seriesLastWatched.episodeTitle,
                      };
                      playEpisode(found, seriesLastWatched.currentTime);
                    }}
                  >
                    <Play size={18} fill="#ffffff" />
                    <span>
                      Resume Season {seriesLastWatched.season} Episode {seriesLastWatched.episode}
                      {seriesLastWatched.currentTime > 0 ? ` (${formatTime(seriesLastWatched.currentTime)})` : ''}
                    </span>
                  </button>
                )}
              </div>
            </div>

            <div className="series-episodes-section">
              <h3>Episodes & Seasons</h3>
              {loadingSeries ? (
                <div className="loading-state">
                  <Loader2 size={32} className="spinner" />
                  <p>Loading seasons & episodes...</p>
                </div>
              ) : seriesDetails?.episodes ? (
                <div className="seasons-container">
                  {Object.keys(seriesDetails.episodes).map((seasonKey) => (
                    <div key={seasonKey} className="season-block">
                      <h4>Season {seasonKey}</h4>
                      <div className="episodes-list">
                        {seriesDetails.episodes[seasonKey].map((ep) => {
                          const isLastWatched = seriesLastWatched && (
                            (seriesLastWatched.episodeId && String(ep.id) === String(seriesLastWatched.episodeId)) ||
                            (String(ep.season) === String(seriesLastWatched.season) && String(ep.episode_num) === String(seriesLastWatched.episode))
                          );
                          const seriesId = selectedSeries.series_id || selectedSeries.id;
                          const epProg = getPlaybackProgress(profile?.id, `series_${seriesId}_S${ep.season}E${ep.episode_num}`);
                          const hasProgress = epProg && epProg.currentTime > 10 && epProg.duration > 0;
                          const progressPercent = hasProgress ? Math.min(100, Math.round((epProg.currentTime / epProg.duration) * 100)) : 0;
                          const resumeTimeForEp = epProg?.currentTime || (isLastWatched ? seriesLastWatched?.currentTime : 0);

                          return (
                            <div
                              key={ep.id}
                              className={`episode-item focusable ${isLastWatched ? 'last-watched' : ''}`}
                              tabIndex="0"
                              onClick={() => playEpisode(ep, resumeTimeForEp)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') playEpisode(ep, resumeTimeForEp);
                              }}
                            >
                              <div className="ep-left">
                                <Play size={18} />
                                <span className="ep-num">E{ep.episode_num}</span>
                                <span className="ep-title">{ep.title || `Episode ${ep.episode_num}`}</span>
                              </div>
                              <div className="ep-right">
                                {isLastWatched && <span className="last-watched-pill">Last Watched</span>}
                                {hasProgress && (
                                  <span className="ep-time-pill">{formatTime(epProg.currentTime)} / {formatTime(epProg.duration)}</span>
                                )}
                              </div>
                              {hasProgress && (
                                <div className="ep-progress-bar">
                                  <div className="ep-progress-fill" style={{ width: `${progressPercent}%` }} />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p>No episodes found for this series.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
