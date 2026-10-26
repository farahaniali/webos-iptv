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
  Star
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
  getEpisodeInfo,
  normalizeMediaTracks,
  buildStreamUrl 
} from '../services/xtream';
import { getCachedData, setCachedData, clearProfileCache } from '../services/cache';
import { getFavorites, toggleFavoriteItem, isItemFavorite, getTotalFavoritesCount } from '../services/favorites';

// Memoized individual Media Card to prevent re-rendering when typing in search or scrolling
const MediaCard = React.memo(function MediaCard({ item, index, isFav, activeTab, onPlay, onToggleFav }) {
  const id = item.stream_id || item.series_id;
  const name = item.name || item.title || 'Untitled';
  const icon = item.stream_icon || item.cover;

  return (
    <div
      className="media-card focusable"
      tabIndex="0"
      onClick={() => onPlay(item, index)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onPlay(item, index);
      }}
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
      </div>
      <div className="item-meta">
        <span className="item-name" title={name}>{name}</span>
        {item.rating && <span className="item-rating">★ {item.rating}</span>}
      </div>
    </div>
  );
});

export default function Dashboard({ 
  profile, 
  userInfo, 
  onOpenProfiles, 
  onPlayStream 
}) {
  const [activeTab, setActiveTab] = useState('live'); // 'live' | 'vod' | 'series' | 'fav_live' | 'fav_vod' | 'fav_series'
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState(null);
  
  const [items, setItems] = useState([]);
  // Per-type favorites
  const [favLive,   setFavLive]   = useState([]);
  const [favVod,    setFavVod]    = useState([]);
  const [favSeries, setFavSeries] = useState([]);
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

  // Create a fast lookup Set for favorites O(1) checks — per active section type
  const activeFavType = activeTab.startsWith('fav_') ? activeTab.slice(4) : 
                        activeTab === 'live' ? 'live' : 
                        activeTab === 'vod'  ? 'vod'  : 'series';
  const activeFavList = activeFavType === 'live' ? favLive : activeFavType === 'vod' ? favVod : favSeries;
  const favoriteIdsSet = useMemo(() => {
    return new Set(activeFavList.map((f) => f.stream_id || f.series_id));
  }, [activeFavList]);

  // Load all favorites for current profile on mount / profile change
  useEffect(() => {
    if (profile?.id) {
      setFavLive(getFavorites(profile.id, 'live'));
      setFavVod(getFavorites(profile.id, 'vod'));
      setFavSeries(getFavorites(profile.id, 'series'));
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

  // Load categories and initial stream list when active tab or profile changes
  useEffect(() => {
    if (activeTab.startsWith('fav_')) {
      loadFavoritesTab(activeTab);
    } else {
      loadCategories(activeTab, false);
    }
  }, [activeTab, profile.id]);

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

  // Manual Refresh Button Handler
  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    clearProfileCache(profile.id);
    if (activeTab.startsWith('fav_')) {
      loadFavoritesTab(activeTab);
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
    const type = activeTab === 'vod' || activeTab === 'fav_vod' ? 'vod'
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
    const isLiveType = activeTab === 'live' || activeTab === 'fav_live' ||
      (activeTab === 'favorites' && (item.itemType === 'live' || !item.container_extension));
    const isVodType  = activeTab === 'vod'  || activeTab === 'fav_vod'  ||
      (activeTab === 'favorites' && item.itemType === 'vod');
    const isSeriesType = activeTab === 'series' || activeTab === 'fav_series' ||
      (activeTab === 'favorites' && item.itemType === 'series');
    
    // Build lightweight playlist of surrounding items for Live TV channel changing
    const channelPlaylist = filteredItems.map((c) => ({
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

    const clickedIndex = index >= 0 ? index : filteredItems.findIndex(
      (f) => (f.stream_id || f.series_id) === (item.stream_id || item.series_id)
    );

    if (isLiveType && item.stream_id) {
      const url = buildStreamUrl(profile.serverUrl, profile.username, profile.password, item.stream_id, 'live');
      onPlayStream({ url, title: item.name || 'Live Channel', isLive: true, channelPlaylist, initialIndex: clickedIndex >= 0 ? clickedIndex : 0, activeTab });
    } else if (isVodType || activeTab === 'vod') {
      const ext = item.container_extension || 'mp4';
      const url = buildStreamUrl(profile.serverUrl, profile.username, profile.password, item.stream_id, 'movie', ext);
      let mediaTracks = normalizeMediaTracks(item);
      try {
        const details = await getVodInfo(profile.serverUrl, profile.username, profile.password, item.stream_id);
        mediaTracks = normalizeMediaTracks(details || item);
      } catch (e) {
        console.warn('Unable to load movie track metadata:', e);
      }
      onPlayStream({ url, title: item.name || 'Movie', isLive: false, mediaTracks });
    } else if (isSeriesType || activeTab === 'series') {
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
  }, [activeTab, filteredItems, profile, onPlayStream]);

  const playEpisode = async (episode) => {
    const ext = episode.container_extension || 'mp4';
    const url = buildStreamUrl(
      profile.serverUrl,
      profile.username,
      profile.password,
      episode.id,
      'series',
      ext
    );
    let mediaTracks = normalizeMediaTracks(episode);
    try {
      const details = await getEpisodeInfo(profile.serverUrl, profile.username, profile.password, episode.id)
        || await getVodInfo(profile.serverUrl, profile.username, profile.password, episode.id);
      mediaTracks = normalizeMediaTracks(details || episode);
    } catch (e) {
      console.warn('Unable to load episode track metadata:', e);
    }
    onPlayStream({
      url,
      title: `${selectedSeries.name} - S${episode.season}E${episode.episode_num}: ${episode.title || ''}`,
      isLive: false,
      mediaTracks
    });
  };

  return (
    <div className="dashboard-layout">
      {/* Sidebar Navigation */}
      <aside className="sidebar">
        <div className="brand">
          <Tv className="brand-icon" size={28} />
          <span className="brand-name">Stream IPTV</span>
        </div>

        <nav className="nav-tabs">
          <button
            className={`nav-tab-btn ${activeTab === 'live' ? 'active' : ''}`}
            onClick={() => setActiveTab('live')}
          >
            <Tv size={22} />
            <span>Live TV</span>
          </button>

          <button
            className={`nav-tab-btn favorites-tab-btn ${activeTab === 'fav_live' ? 'active' : ''}`}
            onClick={() => setActiveTab('fav_live')}
            style={{ paddingLeft: '32px', fontSize: '14px' }}
          >
            <Star size={18} fill={activeTab === 'fav_live' ? '#f59e0b' : 'none'} color="#f59e0b" />
            <span>Favourites ({favLive.length})</span>
          </button>

          <button
            className={`nav-tab-btn ${activeTab === 'vod' ? 'active' : ''}`}
            onClick={() => setActiveTab('vod')}
          >
            <Film size={22} />
            <span>Movies</span>
          </button>

          <button
            className={`nav-tab-btn favorites-tab-btn ${activeTab === 'fav_vod' ? 'active' : ''}`}
            onClick={() => setActiveTab('fav_vod')}
            style={{ paddingLeft: '32px', fontSize: '14px' }}
          >
            <Star size={18} fill={activeTab === 'fav_vod' ? '#f59e0b' : 'none'} color="#f59e0b" />
            <span>Favourites ({favVod.length})</span>
          </button>

          <button
            className={`nav-tab-btn ${activeTab === 'series' ? 'active' : ''}`}
            onClick={() => setActiveTab('series')}
          >
            <Clapperboard size={22} />
            <span>Series</span>
          </button>

          <button
            className={`nav-tab-btn favorites-tab-btn ${activeTab === 'fav_series' ? 'active' : ''}`}
            onClick={() => setActiveTab('fav_series')}
            style={{ paddingLeft: '32px', fontSize: '14px' }}
          >
            <Star size={18} fill={activeTab === 'fav_series' ? '#f59e0b' : 'none'} color="#f59e0b" />
            <span>Favourites ({favSeries.length})</span>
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
              className="refresh-btn focusable" 
              onClick={handleManualRefresh} 
              disabled={isRefreshing || loading}
              title="Refresh IPTV data from server"
            >
              <RefreshCw size={16} className={isRefreshing ? 'spinner' : ''} />
              <span>{isRefreshing ? 'Refreshing...' : 'Refresh Streams'}</span>
            </button>

            <button className="profiles-switch-btn focusable" onClick={onOpenProfiles} title="Config">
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
              placeholder={`Search in ${activeTab === 'fav_live' || activeTab === 'fav_vod' || activeTab === 'fav_series' ? 'Favourites' : activeTab === 'live' ? 'Live Channels' : activeTab === 'vod' ? 'Movies' : 'Series'}...`}
              value={searchInput}
              onChange={handleSearchChange}
            />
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
        <div className="content-body">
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
                {activeTab === 'fav_live' || activeTab === 'fav_vod' || activeTab === 'fav_series' ? (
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
                        key={id}
                        item={item}
                        index={idx}
                        isFav={isFav}
                        activeTab={activeTab}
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
        </div>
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
                        {seriesDetails.episodes[seasonKey].map((ep) => (
                          <div
                            key={ep.id}
                            className="episode-item focusable"
                            tabIndex="0"
                            onClick={() => playEpisode(ep)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') playEpisode(ep);
                            }}
                          >
                            <Play size={18} />
                            <span className="ep-num">E{ep.episode_num}</span>
                            <span className="ep-title">{ep.title || `Episode ${ep.episode_num}`}</span>
                          </div>
                        ))}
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
