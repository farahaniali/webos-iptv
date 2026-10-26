import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { 
  ArrowLeft, Play, Pause, Volume2, VolumeX, Maximize, AlertCircle, 
  MessageSquare, Music, RotateCcw, RotateCw, Check,
  ChevronUp, ChevronDown, List, Star, Loader2
} from 'lucide-react';
import { closeStreamSession } from '../services/xtream';
import config from '../config';

const EMPTY_TRACKS = [];
const EMPTY_MEDIA_TRACKS = { audio: EMPTY_TRACKS, subtitles: EMPTY_TRACKS };

export default function Player({ 
  streamUrl: initialStreamUrl, 
  title: initialTitle, 
  mediaTracks = EMPTY_MEDIA_TRACKS,
  isLive = false, 
  channelPlaylist = [], 
  initialIndex = 0,
  profile,
  profileId,
  isFavorite = false,
  onToggleFavorite,
  channelSwitchArrows,
  streamStartMode,
  onBack 
}) {
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [error, setError] = useState(null);
  const [showControls, setShowControls] = useState(true);
  const hideTimeoutRef = useRef(null);

  // Channel playlist navigation (Live TV & Favorites)
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [isSwitching, setIsSwitching] = useState(false);
  const switchTimerRef = useRef(null);
  const currentChannel = channelPlaylist.length > 0 ? channelPlaylist[currentIndex] : null;
  const activeStreamUrl = currentChannel?.url || initialStreamUrl;
  const activeTitle = currentChannel?.title || initialTitle;

  // On-screen Quick Channel Banner notification
  const [channelBanner, setChannelBanner] = useState(null);
  const bannerTimeoutRef = useRef(null);

  // Quick Channel List drawer / overlay
  const [showChannelDrawer, setShowChannelDrawer] = useState(false);

  // Time & progress state
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);

  // Audio & Subtitle tracks
  const [audioTracks, setAudioTracks] = useState([]);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState(0);
  const [subtitleTracks, setSubtitleTracks] = useState([]);
  const [selectedSubtitleTrack, setSelectedSubtitleTrack] = useState(-1);

  // Popups for tracks
  const [showAudioMenu, setShowAudioMenu] = useState(false);
  const [showSubMenu, setShowSubMenu] = useState(false);

  const externalSubtitleTracks = mediaTracks?.subtitles ?? EMPTY_TRACKS;
  const resolveTrackUrl = (src) => {
    if (!src || /^https?:\/\//i.test(src)) return src;
    try {
      return new URL(src, `${profile?.serverUrl || window.location.origin}/`).toString();
    } catch (e) {
      return src;
    }
  };

  // Auto-retry & reconnection state
  const [retryCount, setRetryCount] = useState(0);
  const [isRetrying, setIsRetrying] = useState(false);
  const retryTimeoutRef = useRef(null);
  const retryDebounceRef = useRef(null);

  const resetControlsTimeout = () => {
    setShowControls(true);
    if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current);
    hideTimeoutRef.current = setTimeout(() => {
      if (!showAudioMenu && !showSubMenu && !showChannelDrawer) {
        setShowControls(false);
      }
    }, config.controlsHideDelay);
  };

  const triggerChannelBanner = (channelObj, indexNum) => {
    setChannelBanner({
      title: channelObj?.title || channelObj?.name || activeTitle,
      index: indexNum + 1,
      total: channelPlaylist.length,
    });
    if (bannerTimeoutRef.current) clearTimeout(bannerTimeoutRef.current);
    bannerTimeoutRef.current = setTimeout(() => {
      setChannelBanner(null);
    }, 3500);
  };

  // Hard terminate currently playing stream before switching channel
  const closeCurrentStream = () => {
    const video = videoRef.current;
    if (retryDebounceRef.current) clearTimeout(retryDebounceRef.current);
    if (retryTimeoutRef.current) clearTimeout(retryTimeoutRef.current);

    // 1. Explicitly notify server via close/stop_stream API endpoint
    if (profile && currentChannel?.stream_id) {
      closeStreamSession(profile.serverUrl, profile.username, profile.password, currentChannel.stream_id);
    }

    // 2. Teardown HLS engine
    if (hlsRef.current) {
      try {
        hlsRef.current.stopLoad();
        hlsRef.current.detachMedia();
        hlsRef.current.destroy();
      } catch (e) {
        console.warn('[Player] HLS teardown:', e);
      }
      hlsRef.current = null;
    }

    // 3. Teardown HTML5 video element and drop TCP socket
    if (video) {
      try {
        video.pause();
        video.removeAttribute('src');
        video.load(); // Forces socket teardown with server
      } catch (e) {
        console.warn('[Player] Video teardown:', e);
      }
    }
  };

  // Switch to channel: 1) immediately close playing stream, 2) wait short grace period for socket disconnect, 3) load next
  const changeChannelWithTeardown = (targetIdx) => {
    closeCurrentStream();
    setIsSwitching(true);
    triggerChannelBanner(channelPlaylist[targetIdx], targetIdx);
    resetControlsTimeout();

    if (switchTimerRef.current) clearTimeout(switchTimerRef.current);
    switchTimerRef.current = setTimeout(() => {
      setCurrentIndex(targetIdx);
      setIsSwitching(false);
    }, 250); // 250ms guarantees IPTV server registers old socket closure
  };

  // Switch to next channel (Channel Up)
  const nextChannel = () => {
    if (!channelPlaylist || channelPlaylist.length <= 1) return;
    const nextIdx = (currentIndex + 1) % channelPlaylist.length;
    changeChannelWithTeardown(nextIdx);
  };

  // Switch to previous channel (Channel Down)
  const prevChannel = () => {
    if (!channelPlaylist || channelPlaylist.length <= 1) return;
    const prevIdx = (currentIndex - 1 + channelPlaylist.length) % channelPlaylist.length;
    changeChannelWithTeardown(prevIdx);
  };

  const selectChannelFromDrawer = (index) => {
    setShowChannelDrawer(false);
    changeChannelWithTeardown(index);
  };

  useEffect(() => {
    resetControlsTimeout();
    const handleActivity = () => resetControlsTimeout();
    window.addEventListener('mousemove', handleActivity);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('mousemove', handleActivity);
      window.removeEventListener('keydown', handleKeyDown);
      if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current);
    };
  }, [isPlaying, showAudioMenu, showSubMenu, showChannelDrawer, currentIndex, channelPlaylist.length]);

  // Separate cleanup for banner timeout — only on unmount so channel switches don't cancel it
  useEffect(() => {
    return () => {
      if (bannerTimeoutRef.current) clearTimeout(bannerTimeoutRef.current);
    };
  }, []);

  // Video time updates
  const handleTimeUpdate = () => {
    if (!videoRef.current || isSeeking) return;
    setCurrentTime(videoRef.current.currentTime);
  };

  // Inspect HTML5 Native Audio & Subtitle Tracks — only used when HLS.js is NOT available (native playback)
  const inspectNativeTracks = () => {
    if (!videoRef.current) return;
    // Skip if HLS.js is managing tracks — it handles its own events
    if (hlsRef.current) return;
    const video = videoRef.current;

    if (video.audioTracks && video.audioTracks.length > 0) {
      const nativeAudios = [];
      let activeIndex = 0;
      for (let i = 0; i < video.audioTracks.length; i++) {
        const track = video.audioTracks[i];
        nativeAudios.push({ id: i, name: track.label || track.language || `Audio ${i + 1}`, lang: track.language || '' });
        if (track.enabled) activeIndex = i;
      }
      setAudioTracks(nativeAudios);
      setSelectedAudioTrack(activeIndex);
    }

    if (video.textTracks && video.textTracks.length > 0) {
      const nativeSubs = [];
      let activeSubIndex = -1;
      for (let i = 0; i < video.textTracks.length; i++) {
        const track = video.textTracks[i];
        const wasShowing = track.mode === 'showing';
        track.mode = 'hidden';
        nativeSubs.push({ id: i, name: track.label || track.language || `Subtitle ${i + 1}`, lang: track.language || '' });
        if (wasShowing) activeSubIndex = i;
      }
      setSubtitleTracks((current) => {
        const external = current.filter((track) => track.src);
        return [...external, ...nativeSubs.map((track) => ({ ...track, id: `native-${track.id}`, nativeId: track.id }))];
      });
      setSelectedSubtitleTrack(activeSubIndex >= 0 ? `native-${activeSubIndex}` : -1);
    }
  };

  const handleLoadedMetadata = () => {
    if (!videoRef.current) return;
    setDuration(videoRef.current.duration || 0);
    inspectNativeTracks();
  };

  // Remote controls & keyboard navigation
  const handleKeyDown = (e) => {
    resetControlsTimeout();
    // Use prop if provided, otherwise fall back to config.js default
    const arrows = channelSwitchArrows || config.channelSwitchArrows;
    switch (e.keyCode) {
      case 13: // Enter / OK
      case 32: // Space
        if (!showChannelDrawer && !showAudioMenu && !showSubMenu) {
          togglePlay();
        }
        break;
      case 461: // webOS Back button
      case 27: // Escape / PC Back
      case 8: // Backspace
        e.preventDefault();
        if (showChannelDrawer) {
          setShowChannelDrawer(false);
        } else if (showAudioMenu || showSubMenu) {
          setShowAudioMenu(false);
          setShowSubMenu(false);
        } else {
          onBack();
        }
        break;
      case 38: // Up arrow
        if (isLive && channelPlaylist.length > 1 &&
            (arrows === 'vertical' || arrows === 'both')) {
          e.preventDefault();
          nextChannel();
        }
        break;
      case 40: // Down arrow
        if (isLive && channelPlaylist.length > 1 &&
            (arrows === 'vertical' || arrows === 'both')) {
          e.preventDefault();
          prevChannel();
        }
        break;
      case 33: // Channel Up / Page Up (remote CH+ button)
        if (isLive) {
          e.preventDefault();
          nextChannel();
        }
        break;
      case 34: // Channel Down / Page Down (remote CH- button)
        if (isLive) {
          e.preventDefault();
          prevChannel();
        }
        break;
      case 37: // Left arrow
        if (isLive && channelPlaylist.length > 1 &&
            (arrows === 'horizontal' || arrows === 'both')) {
          e.preventDefault();
          prevChannel();
        } else if (!isLive) {
          seekRelative(-config.seekSeconds);
        }
        break;
      case 39: // Right arrow
        if (isLive && channelPlaylist.length > 1 &&
            (arrows === 'horizontal' || arrows === 'both')) {
          e.preventDefault();
          nextChannel();
        } else if (!isLive) {
          seekRelative(config.seekSeconds);
        }
        break;
      case 415: // Media Play
        videoRef.current?.play();
        setIsPlaying(true);
        break;
      case 19: // Media Pause
        videoRef.current?.pause();
        setIsPlaying(false);
        break;
      case 413: // Media Stop
        onBack();
        break;
      default:
        break;
    }
  };

  const seekRelative = (seconds) => {
    if (!videoRef.current || isLive) return;
    const newTime = Math.max(0, Math.min(duration || 0, videoRef.current.currentTime + seconds));
    videoRef.current.currentTime = newTime;
    setCurrentTime(newTime);
  };

  const handleSeekChange = (e) => {
    const val = parseFloat(e.target.value);
    setCurrentTime(val);
    if (videoRef.current) {
      videoRef.current.currentTime = val;
    }
  };

  // Playback stream loading
  useEffect(() => {
    if (!activeStreamUrl || !videoRef.current) return;

    const video = videoRef.current;

    // 1. HARD STOP previous stream immediately so IPTV server closes previous connection
    try {
      video.pause();
      if (hlsRef.current) {
        hlsRef.current.stopLoad();
        hlsRef.current.detachMedia();
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.removeAttribute('src');
      video.load(); // Forces browser/TV to abort any open HTTP/TCP stream sockets
    } catch (e) {
      console.warn('[Player] Error resetting previous stream media:', e);
    }

    if (retryTimeoutRef.current) {
      clearTimeout(retryTimeoutRef.current);
      retryTimeoutRef.current = null;
    }

    setError(null);
    setIsRetrying(false);
    setRetryCount(0);
    setCurrentTime(0);
    setDuration(0);
    setAudioTracks([]);
    setSubtitleTracks([]);
    setSelectedAudioTrack(0);
    setSelectedSubtitleTrack(-1);
    setAudioTracks(mediaTracks?.audio || []);
    setSubtitleTracks(externalSubtitleTracks);

    // Native track listeners — only wired for non-HLS (native) playback paths

    if (activeStreamUrl.includes('.m3u8') || isLive) {
      if (Hls.isSupported()) {
        const mode = streamStartMode || config.streamStartMode || 'fast';
        const isFast = mode === 'fast';

        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          // Fast mode: small buffers so playback begins on first segment (~1-3s).
          // Smooth mode: larger buffers for uninterrupted playback on slow servers.
          backBufferLength:           isFast ? 10  : 30,
          maxBufferLength:            isFast ? 8   : 30,
          maxMaxBufferLength:         isFast ? 20  : 60,
          maxBufferSize:              isFast ? 20 * 1000 * 1000 : 60 * 1000 * 1000,
          // Start playing as soon as the first fragment is buffered
          startFragPrefetch:          true,
          // Auto quality selection on startup
          startLevel:                 -1,
          abrEwmaDefaultEstimate:     isFast ? 2_000_000 : 500_000, // optimistic bandwidth seed
          // Live sync — how far behind live edge to sit
          liveSyncDurationCount:      isFast ? 2 : 3,
          liveMaxLatencyDurationCount: isFast ? 6 : 10,
          // Loading timeouts & retries
          manifestLoadingTimeOut:     isFast ? 8000  : 15000,
          manifestLoadingMaxRetry:    Infinity,
          manifestLoadingRetryDelay:  isFast ? 1000  : 1500,
          levelLoadingTimeOut:        isFast ? 8000  : 15000,
          levelLoadingMaxRetry:       Infinity,
          levelLoadingRetryDelay:     isFast ? 1000  : 1500,
          fragLoadingTimeOut:         isFast ? 10000 : 20000,
          fragLoadingMaxRetry:        Infinity,
          fragLoadingRetryDelay:      isFast ? 1000  : 1500,
          renderTextTracksNatively: false, // must be false for manual subtitle control to work
        });
        hlsRef.current = hls;

        hls.loadSource(activeStreamUrl);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (retryDebounceRef.current) clearTimeout(retryDebounceRef.current);
          setIsRetrying(false);
          setRetryCount(0);
          setError(null);
          video.play().catch(() => setIsPlaying(false));
          syncHlsTracks(hls);
        });

        hls.on(Hls.Events.FRAG_LOADED, () => {
          if (retryDebounceRef.current) clearTimeout(retryDebounceRef.current);
          setIsRetrying(false);
          setError(null);
        });

        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => syncHlsTracks(hls));
        hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_, data) => setSelectedAudioTrack(data.id));
        hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => syncHlsTracks(hls));
        hls.on(Hls.Events.SUBTITLE_TRACK_SWITCH, (_, data) => setSelectedSubtitleTrack(data.id));

        hls.on(Hls.Events.ERROR, (event, data) => {
          if (data.fatal) {
            switch (data.type) {
              case Hls.ErrorTypes.NETWORK_ERROR:
                // Only flash UI if it takes longer than 2 seconds to load next fragment
                if (!retryDebounceRef.current) {
                  retryDebounceRef.current = setTimeout(() => {
                    setIsRetrying(true);
                    setRetryCount((prev) => prev + 1);
                  }, 2000);
                }
                console.warn('[Player] Transient network error, recovering...', data.details);
                if (retryTimeoutRef.current) clearTimeout(retryTimeoutRef.current);
                retryTimeoutRef.current = setTimeout(() => {
                  if (hlsRef.current) {
                    hlsRef.current.startLoad();
                  }
                }, 1000);
                break;
              case Hls.ErrorTypes.MEDIA_ERROR:
                console.warn('[Player] Media error, attempting recovery...', data.details);
                hls.recoverMediaError();
                break;
              default:
                if (!retryDebounceRef.current) {
                  retryDebounceRef.current = setTimeout(() => {
                    setIsRetrying(true);
                    setRetryCount((prev) => prev + 1);
                  }, 2000);
                }
                if (retryTimeoutRef.current) clearTimeout(retryTimeoutRef.current);
                retryTimeoutRef.current = setTimeout(() => {
                  if (hlsRef.current) {
                    hlsRef.current.startLoad();
                  }
                }, 1500);
                break;
            }
          }
        });
      } else {
        // HLS not supported — use native player, wire up native track detection
        video.src = activeStreamUrl;
        if (video.textTracks) { video.textTracks.onaddtrack = inspectNativeTracks; video.textTracks.onchange = inspectNativeTracks; }
        if (video.audioTracks) { video.audioTracks.onaddtrack = inspectNativeTracks; video.audioTracks.onchange = inspectNativeTracks; }
        video.play().catch(() => setIsPlaying(false));
      }
    } else {
      // Non-HLS stream (MP4 etc.) — native player
      video.src = activeStreamUrl;
      if (video.textTracks) { video.textTracks.onaddtrack = inspectNativeTracks; video.textTracks.onchange = inspectNativeTracks; }
      if (video.audioTracks) { video.audioTracks.onaddtrack = inspectNativeTracks; video.audioTracks.onchange = inspectNativeTracks; }
      video.play().catch(() => setIsPlaying(false));
    }

    return () => {
      if (profile && currentChannel?.stream_id) {
        closeStreamSession(profile.serverUrl, profile.username, profile.password, currentChannel.stream_id);
      }
      if (switchTimerRef.current) {
        clearTimeout(switchTimerRef.current);
        switchTimerRef.current = null;
      }
      if (retryDebounceRef.current) {
        clearTimeout(retryDebounceRef.current);
        retryDebounceRef.current = null;
      }
      if (retryTimeoutRef.current) {
        clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }
      if (hlsRef.current) {
        try {
          hlsRef.current.stopLoad();
          hlsRef.current.detachMedia();
          hlsRef.current.destroy();
        } catch (e) {
          console.warn(e);
        }
        hlsRef.current = null;
      }
      if (video) {
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch (e) {
          console.warn(e);
        }
      }
    };
  }, [activeStreamUrl, isLive, externalSubtitleTracks]);

  const syncHlsTracks = (hls) => {
    // ── Audio tracks ──────────────────────────────────────────────────────────
    if (hls.audioTracks && hls.audioTracks.length > 0) {
      setAudioTracks(hls.audioTracks.map((t, i) => ({
        id: i,
        name: t.name || t.lang || `Audio ${i + 1}`,
        lang: t.lang || '',
      })));
      setSelectedAudioTrack(hls.audioTrack >= 0 ? hls.audioTrack : 0);
    }

    // ── Subtitle tracks ───────────────────────────────────────────────────────
    if (hls.subtitleTracks && hls.subtitleTracks.length > 0) {
      const hlsSubtitles = hls.subtitleTracks.map((t, i) => ({
        id: i,
        name: t.name || t.lang || `Subtitle ${i + 1}`,
        lang: t.lang || '',
      }));
      setSubtitleTracks([...externalSubtitleTracks, ...hlsSubtitles]);
      // Default off — user enables via menu
      hls.subtitleDisplay = false;
      hls.subtitleTrack = -1;
      setSelectedSubtitleTrack(-1);
    } else {
      setSubtitleTracks(externalSubtitleTracks);
      setSelectedSubtitleTrack(-1);
    }
  };

  const selectAudio = (id) => {
    if (hlsRef.current && hlsRef.current.audioTracks?.length > 0) {
      // HLS.js: set the audio track — triggers AUDIO_TRACK_SWITCHED event
      hlsRef.current.audioTrack = id;
    } else if (videoRef.current?.audioTracks?.length > 0) {
      // Native HTML5 fallback (WebOS native decoder)
      for (let i = 0; i < videoRef.current.audioTracks.length; i++) {
        videoRef.current.audioTracks[i].enabled = (i === id);
      }
    }
    setSelectedAudioTrack(id);
    setShowAudioMenu(false);
  };

  const selectSubtitle = (id) => {
    const selectedTrack = subtitleTracks.find((track) => track.id === id);
    const hlsId = typeof id === 'number' ? id : -1;
    if (hlsRef.current && hlsId >= 0) {
      if (id < 0) {
        // Turn off subtitles
        hlsRef.current.subtitleDisplay = false;
        hlsRef.current.subtitleTrack = -1;
      } else {
        hlsRef.current.subtitleTrack = hlsId;
        hlsRef.current.subtitleDisplay = true;
      }
    }
    // Native text tracks fallback
    if (videoRef.current?.textTracks?.length > 0) {
      for (let i = 0; i < videoRef.current.textTracks.length; i++) {
        const trackId = selectedTrack?.nativeId ?? subtitleTracks.indexOf(selectedTrack);
        videoRef.current.textTracks[i].mode = (trackId === i && id !== -1) ? 'showing' : 'hidden';
      }
    }
    setSelectedSubtitleTrack(id);
    setShowSubMenu(false);
  };

  const togglePlay = () => {
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play();
      setIsPlaying(true);
    } else {
      videoRef.current.pause();
      setIsPlaying(false);
    }
  };

  const toggleMute = () => {
    if (!videoRef.current) return;
    videoRef.current.muted = !videoRef.current.muted;
    setIsMuted(videoRef.current.muted);
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  };

  const formatTime = (seconds) => {
    if (!seconds || isNaN(seconds)) return '00:00';
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hrs > 0) {
      return `${hrs}:${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
    }
    return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  return (
    <div className="player-container">
      <video
        ref={videoRef}
        className="video-element"
        autoPlay
        playsInline
        crossOrigin="anonymous"
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleLoadedMetadata}
        onError={() => setError('Failed to play stream or media container.')}
      >
        {externalSubtitleTracks.map((track) => (
          <track
            key={track.id}
            kind={track.kind || 'subtitles'}
            src={resolveTrackUrl(track.src)}
            srcLang={track.lang || undefined}
            label={track.name}
          />
        ))}
      </video>

      {/* Reconnecting HUD overlay (auto-retrying indefinitely without terminating playback) */}
      {isRetrying && (
        <div className="stream-reconnecting-overlay">
          <Loader2 size={44} className="spinner" color="#38bdf8" />
          <div className="reconnecting-text">
            <h3>Stream Connection Interrupted</h3>
            <p>Reconnecting automatically{retryCount > 0 ? ` (Attempt #${retryCount})` : ''}...</p>
          </div>
        </div>
      )}

      {/* Fatal Error Fallback (only shown if not actively retrying) */}
      {error && !isRetrying && (
        <div className="player-error-overlay">
          <AlertCircle size={48} color="#ef4444" />
          <p className="error-text">{error}</p>
          <div style={{ display: 'flex', gap: '12px' }}>
            <button className="back-btn" onClick={() => {
              setIsRetrying(true);
              setError(null);
              if (hlsRef.current) hlsRef.current.startLoad();
            }}>
              Retry Connection
            </button>
            <button className="back-btn" style={{ background: '#334155' }} onClick={onBack}>
              Return to Catalog
            </button>
          </div>
        </div>
      )}

      {/* Quick Channel Up/Down Banner Overlay */}
      {channelBanner && (
        <div className="channel-switch-banner">
          <div className="banner-index">Channel {channelBanner.index} / {channelBanner.total}</div>
          <div className="banner-title">{channelBanner.title}</div>
        </div>
      )}

      {/* Quick Channel Drawer */}
      {showChannelDrawer && (
        <div className="track-select-modal" onClick={() => setShowChannelDrawer(false)}>
          <div className="track-menu-content channel-drawer-content" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ margin: 0 }}>Channels ({channelPlaylist.length})</h3>
              <span style={{ fontSize: '12px', color: '#94a3b8' }}>
                Press {(channelSwitchArrows || config.channelSwitchArrows) === 'horizontal' ? 'Left/Right' : (channelSwitchArrows || config.channelSwitchArrows) === 'both' ? 'Arrow keys' : 'Up/Down'} to switch
              </span>
            </div>
            <div className="tracks-list channel-drawer-list">
              {channelPlaylist.map((ch, idx) => (
                <button
                  key={ch.stream_id || idx}
                  className={`track-item-btn channel-drawer-item ${currentIndex === idx ? 'active' : ''}`}
                  onClick={() => selectChannelFromDrawer(idx)}
                >
                  <span className="ch-num">{idx + 1}</span>
                  <span className="ch-title">{ch.title || ch.name}</span>
                  {currentIndex === idx && <Check size={16} />}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Track Selector Popups (Audio & Subtitle) */}
      {showAudioMenu && (
        <div className="track-select-modal" onClick={() => setShowAudioMenu(false)}>
          <div className="track-menu-content" onClick={(e) => e.stopPropagation()}>
            <h3>Audio Tracks / Dubbing</h3>
            {audioTracks.length === 0 ? (
              <div className="no-tracks-info">
                <p>Default Audio Track (Active)</p>
                <span>This stream provides a single embedded audio track.</span>
              </div>
            ) : (
              <div className="tracks-list">
                {audioTracks.map((t) => (
                  <button
                    key={t.id}
                    className={`track-item-btn ${selectedAudioTrack === t.id ? 'active' : ''}`}
                    onClick={() => selectAudio(t.id)}
                  >
                    <span>{t.name}</span>
                    {selectedAudioTrack === t.id && <Check size={16} />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {showSubMenu && (
        <div className="track-select-modal" onClick={() => setShowSubMenu(false)}>
          <div className="track-menu-content" onClick={(e) => e.stopPropagation()}>
            <h3>Subtitles</h3>
            <div className="tracks-list">
              <button
                className={`track-item-btn ${selectedSubtitleTrack === -1 ? 'active' : ''}`}
                onClick={() => selectSubtitle(-1)}
              >
                <span>Off</span>
                {selectedSubtitleTrack === -1 && <Check size={16} />}
              </button>
              {subtitleTracks.length === 0 ? (
                <p className="no-tracks" style={{ padding: '8px 0', fontSize: '13px' }}>
                  No extra embedded subtitle tracks in this stream.
                </p>
              ) : (
                subtitleTracks.map((t) => (
                  <button
                    key={t.id}
                    className={`track-item-btn ${selectedSubtitleTrack === t.id ? 'active' : ''}`}
                    onClick={() => selectSubtitle(t.id)}
                  >
                    <span>{t.name}</span>
                    {selectedSubtitleTrack === t.id && <Check size={16} />}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Controls Overlay */}
      <div className={`player-controls-overlay ${showControls ? 'visible' : 'hidden'}`}>
        {/* Top Header */}
        <div className="player-header">
          <button className="control-btn" onClick={onBack} title="Back">
            <ArrowLeft size={28} />
          </button>
          <div className="header-info">
            <h2 className="title">{activeTitle}</h2>
            {isLive && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className="badge-live">LIVE</span>
                {channelPlaylist.length > 0 && (
                  <span className="badge-channel-count">
                    {currentIndex + 1} / {channelPlaylist.length}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Section */}
        <div className="player-bottom-group">
          {/* Progress / Seek Bar */}
          {!isLive && duration > 0 && (
            <div className="progress-section">
              <span className="time-display">{formatTime(currentTime)}</span>
              <div className="progress-slider-wrapper">
                <input
                  type="range"
                  min="0"
                  max={duration}
                  step="1"
                  value={currentTime}
                  onChange={handleSeekChange}
                  className="progress-slider"
                />
              </div>
              <span className="time-display">{formatTime(duration)}</span>
            </div>
          )}

          {/* Controls Footer */}
          <div className="player-footer">
            <div className="control-actions">
              <button className="control-btn" onClick={togglePlay}>
                {isPlaying ? <Pause size={28} /> : <Play size={28} />}
              </button>

              {/* Channel Up / Down controls for Live & Favorites */}
              {isLive && channelPlaylist.length > 1 && (
                <>
                  <button className="control-btn" onClick={prevChannel} title="Previous Channel (Down arrow / Ch -)">
                    <ChevronDown size={26} />
                  </button>
                  <button className="control-btn" onClick={nextChannel} title="Next Channel (Up arrow / Ch +)">
                    <ChevronUp size={26} />
                  </button>
                  <button 
                    className="control-btn" 
                    onClick={() => setShowChannelDrawer(true)} 
                    title="Channel Quick List"
                  >
                    <List size={22} />
                  </button>
                </>
              )}

              {!isLive && (
                <>
                  <button className="control-btn" onClick={() => seekRelative(-10)} title="Rewind 10s">
                    <RotateCcw size={22} />
                  </button>
                  <button className="control-btn" onClick={() => seekRelative(10)} title="Forward 10s">
                    <RotateCw size={22} />
                  </button>
                </>
              )}

              <button className="control-btn" onClick={toggleMute}>
                {isMuted ? <VolumeX size={26} /> : <Volume2 size={26} />}
              </button>

              {/* Audio Channels / Dubbing */}
              <button
                className={`control-btn ${audioTracks.length > 1 ? 'highlight-btn' : ''}`}
                onClick={() => setShowAudioMenu(!showAudioMenu)}
                title="Select Audio Track / Language"
              >
                <Music size={22} />
              </button>

              {/* Subtitles */}
              <button
                className={`control-btn ${subtitleTracks.length > 0 && selectedSubtitleTrack !== -1 ? 'highlight-btn' : ''}`}
                onClick={() => setShowSubMenu(!showSubMenu)}
                title="Subtitles"
              >
                <MessageSquare size={22} />
              </button>

              <button className="control-btn" onClick={toggleFullscreen} title="Fullscreen">
                <Maximize size={22} />
              </button>
            </div>

            <div className="tv-hint">
              {isLive ? (
                <span>Remote: <strong>▲ / ▼</strong> Change Channel | <strong>OK</strong> Play/Pause | <strong>Back</strong> Exit</span>
              ) : (
                <span>Remote: <strong>◄ / ►</strong> Seek | <strong>OK</strong> Play/Pause | <strong>Back</strong> Exit</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
