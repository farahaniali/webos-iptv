import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { 
  ArrowLeft, Play, Pause, Volume2, VolumeX, Maximize, AlertCircle, 
  MessageSquare, Music, RotateCcw, RotateCw, Check,
  ChevronUp, ChevronDown, List, Star, Loader2, Globe, Search,
  SkipBack, SkipForward, X
} from 'lucide-react';
import { closeStreamSession, resolveAudioTrackUrl } from '../services/xtream';
import { searchSubtitles, downloadAndConvertSubtitle, cleanMediaTitle } from '../services/subtitles';
import { probeMkvEmbeddedTracks, extractAttachmentSubtitle } from '../services/mkvTrackExtractor';
import { savePlaybackProgress } from '../services/history';
import config from '../config';

const EMPTY_TRACKS = [];
const EMPTY_MEDIA_TRACKS = { audio: EMPTY_TRACKS, subtitles: EMPTY_TRACKS };

// Subtitle settings persistence across all movies and series
const SUBTITLE_CONFIG_STORAGE_KEY = 'iptv_subtitle_config';

const DEFAULT_SUBTITLE_CONFIG = {
  fontSize: 26,
  font: 'default',
  style: 'boxed',
  languageFilter: 'all',
};

function getSavedSubtitleConfig() {
  try {
    const raw = localStorage.getItem(SUBTITLE_CONFIG_STORAGE_KEY);
    return raw ? { ...DEFAULT_SUBTITLE_CONFIG, ...JSON.parse(raw) } : DEFAULT_SUBTITLE_CONFIG;
  } catch (e) {
    return DEFAULT_SUBTITLE_CONFIG;
  }
}

function saveSubtitleConfig(updates) {
  try {
    const current = getSavedSubtitleConfig();
    const next = { ...current, ...updates };
    localStorage.setItem(SUBTITLE_CONFIG_STORAGE_KEY, JSON.stringify(next));
  } catch (e) {
    console.warn('Failed to save subtitle config:', e);
  }
}

function normalizeSubLang(code) {
  if (!code) return 'eng';
  const c = code.toLowerCase().trim();
  const map = {
    fa: 'per', fas: 'per', farsi: 'per',
    en: 'eng',
    es: 'spa',
    ar: 'ara',
    pt: 'por',
    fr: 'fre', fra: 'fre',
    de: 'ger', deu: 'ger',
    it: 'ita',
    ru: 'rus',
    tr: 'tur',
  };
  return map[c] || c.slice(0, 3);
}

export default function Player({ 
  streamUrl: initialStreamUrl, 
  title: initialTitle, 
  mediaTracks = EMPTY_MEDIA_TRACKS,
  mediaItem = null,
  resumeTime = 0,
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
  const mediaRef = useRef(null); // Alias to video element for src manipulation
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
  const [streamUrlOverride, setStreamUrlOverride] = useState(null);
  const extensionFallbackAttemptedRef = useRef(false);
  const currentChannel = channelPlaylist.length > 0 ? channelPlaylist[currentIndex] : null;
  const activeStreamUrl = streamUrlOverride || currentChannel?.url || initialStreamUrl;
  const activeTitle = currentChannel?.title || initialTitle;

  // On-screen Quick Channel Banner notification
  const [channelBanner, setChannelBanner] = useState(null);
  const bannerTimeoutRef = useRef(null);

  // Quick Channel List drawer / overlay
  const [showChannelDrawer, setShowChannelDrawer] = useState(false);
  const probedStreamUrlRef = useRef(null);
  const probedSubtitleTracksRef = useRef({ url: null, tracks: [] });

  // Time & progress state
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);

  // Audio & Subtitle tracks
  const [audioTracks, setAudioTracks] = useState([]);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState(0);
  const [subtitleTracks, setSubtitleTracks] = useState([]);
  const [selectedSubtitleTrack, setSelectedSubtitleTrack] = useState(-1);
  const subtitleTracksRef = useRef([]);
  const subtitleStreamUrlRef = useRef(null);

  useEffect(() => {
    subtitleTracksRef.current = subtitleTracks;
  }, [subtitleTracks]);

  // Popups for tracks
  const [showAudioMenu, setShowAudioMenu] = useState(false);
  const [showSubMenu, setShowSubMenu] = useState(false);
  const [nextEpisodeDismissed, setNextEpisodeDismissed] = useState(false);

  // Load persisted subtitle configuration (font size, font family, style, language filter)
  const initialSubConfig = useRef(getSavedSubtitleConfig()).current;

  // Online Subtitles State (Persian & English from OpenSubtitles)
  const [onlineSubs, setOnlineSubs] = useState([]);
  const [searchingOnlineSubs, setSearchingOnlineSubs] = useState(false);
  const [downloadingSubId, setDownloadingSubId] = useState(null);
  const [extractingSubId, setExtractingSubId] = useState(null);
  const [selectedLanguageFilter, setSelectedLanguageFilter] = useState(initialSubConfig.languageFilter || 'all');
  const [searchTitleInput, setSearchTitleInput] = useState('');
  const [showCustomSearch, setShowCustomSearch] = useState(false);
  const [downloadedOnlineTracks, setDownloadedOnlineTracks] = useState([]);
  const downloadedOnlineTracksRef = useRef([]);

  useEffect(() => {
    downloadedOnlineTracksRef.current = downloadedOnlineTracks;
  }, [downloadedOnlineTracks]);

  // Cleanup downloaded SRT blob URLs when unmounting/exiting player
  useEffect(() => {
    const nextEpItem = hasNextEpisode ? channelPlaylist[currentIndex + 1] : null;
  const remainingSeconds = duration > 0 ? Math.max(0, Math.ceil(duration - currentTime)) : 0;
  const showNextEpisodePopup = Boolean(
    hasNextEpisode &&
    duration > 60 &&
    currentTime > 0 &&
    remainingSeconds <= 30 &&
    remainingSeconds > 0 &&
    !nextEpisodeDismissed
  );

  return () => {
      downloadedOnlineTracksRef.current.forEach((track) => {
        if (track.src && track.src.startsWith('blob:')) {
          try {
            URL.revokeObjectURL(track.src);
          } catch (e) {}
        }
      });
      activeCuesRef.current = [];
    };
  }, []);

  // Watch progress & resume state
  const hasResumedRef = useRef(false);
  const [showResumeToast, setShowResumeToast] = useState(false);
  const [resumedFromTime, setResumedFromTime] = useState(0);
  const resumeToastTimeoutRef = useRef(null);
  const lastProgressSaveRef = useRef(0);

  // Active cues for direct DOM subtitle renderer (guarantees subtitles show on all Smart TVs / browsers)
  // Use a ref so handleTimeUpdate (registered as a persistent event listener) always reads the latest cues
  // without needing to be re-registered — avoids the stale closure trap.
  const [activeCues, setActiveCues] = useState([]);
  const activeCuesRef = useRef([]);
  const [currentSubtitleText, setCurrentSubtitleText] = useState('');

  // Subtitle font size state (px). Persisted in a ref for instant access in event handlers.
  const [subtitleFontSize, setSubtitleFontSize] = useState(initialSubConfig.fontSize || 26);
  const SUBTITLE_FONT_SIZES = [18, 22, 26, 32, 38, 46];

  // Subtitle font family
  const [subtitleFont, setSubtitleFont] = useState(initialSubConfig.font || 'default');
  const SUBTITLE_FONTS = [
    { id: 'default', label: 'Default', family: 'system-ui, sans-serif' },
    { id: 'vazirmatn', label: 'Vazirmatn (فارسی)', family: "'Vazirmatn', sans-serif" },
    { id: 'nunito', label: 'Nunito', family: "'Nunito', sans-serif" },
    { id: 'lora', label: 'Lora (Serif)', family: "'Lora', serif" },
  ];

  // Subtitle display style
  const [subtitleStyle, setSubtitleStyle] = useState(initialSubConfig.style || 'boxed');
  const SUBTITLE_STYLES = [
    { id: 'boxed', label: 'Boxed' },
    { id: 'outline', label: 'Outline' },
    { id: 'shadow', label: 'Drop Shadow' },
  ];

  const handleSubtitleFontSizeChange = (size) => {
    setSubtitleFontSize(size);
    saveSubtitleConfig({ fontSize: size });
  };

  const handleSubtitleFontChange = (fId) => {
    setSubtitleFont(fId);
    saveSubtitleConfig({ font: fId });
  };

  const handleSubtitleStyleChange = (sId) => {
    setSubtitleStyle(sId);
    saveSubtitleConfig({ style: sId });
  };

  const handleLanguageFilterChange = (lang) => {
    setSelectedLanguageFilter(lang);
    saveSubtitleConfig({ languageFilter: lang });
  };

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

  const flushPlaybackProgress = () => {
    const activeProfileId = profileId || profile?.id;
    if (!isLive && activeProfileId && videoRef.current) {
      const cur = videoRef.current.currentTime || 0;
      const dur = videoRef.current.duration || duration || 0;
      if (cur > 5) {
        savePlaybackProgress(activeProfileId, {
          mediaType: mediaItem?.type || (mediaItem?.season ? 'series' : 'vod'),
          mediaId: mediaItem?.id || activeTitle,
          seriesId: mediaItem?.seriesId || mediaItem?.id,
          season: mediaItem?.season,
          episode: mediaItem?.episode,
          episodeId: mediaItem?.episodeId,
          title: activeTitle,
          currentTime: cur,
          duration: dur,
        });
      }
    }
  };

  const performResumeSeek = () => {
    const targetResume = resumeTime || mediaItem?.resumeTime || 0;
    if (!isLive && targetResume > 10 && !hasResumedRef.current && videoRef.current) {
      hasResumedRef.current = true;
      try {
        videoRef.current.currentTime = targetResume;
        setCurrentTime(targetResume);
        setResumedFromTime(targetResume);
        setShowResumeToast(true);
        if (resumeToastTimeoutRef.current) clearTimeout(resumeToastTimeoutRef.current);
        resumeToastTimeoutRef.current = setTimeout(() => setShowResumeToast(false), 5500);
      } catch (e) {
        console.warn('Resume seek error:', e);
      }
    }
  };

  // ──────────────────────────────────────────────────────────────
  // Modify channel switching: keep series streams alive (side command pattern)
  // ──────────────────────────────────────────────────────────────
  
  const closeCurrentStream = () => {
    flushPlaybackProgress();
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
    setStreamUrlOverride(null);
    extensionFallbackAttemptedRef.current = false;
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

  // ──────────────────────────────────────────────────────────────
  // SERIES EPISODE NAVIGATION (side-effect-free streaming)
  // ──────────────────────────────────────────────────────────────
  
  const hasPrevEpisode = isSeries && channelPlaylist.length > 1 && currentIndex > 0;
  const hasNextEpisode = isSeries && channelPlaylist.length > 1 && currentIndex < channelPlaylist.length - 1;

  const nextEpisode = () => {
    if (!hasNextEpisode) return;
    changeChannelWithTeardown(currentIndex + 1);
  };

  const prevEpisode = () => {
    if (!hasPrevEpisode) return;
    changeChannelWithTeardown(currentIndex - 1);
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

    const nextEpItem = hasNextEpisode ? channelPlaylist[currentIndex + 1] : null;
  const remainingSeconds = duration > 0 ? Math.max(0, Math.ceil(duration - currentTime)) : 0;
  const showNextEpisodePopup = Boolean(
    hasNextEpisode &&
    duration > 60 &&
    currentTime > 0 &&
    remainingSeconds <= 30 &&
    remainingSeconds > 0 &&
    !nextEpisodeDismissed
  );

  return () => {
      window.removeEventListener('mousemove', handleActivity);
      window.removeEventListener('keydown', handleKeyDown);
      if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current);
    };
  }, [isPlaying, showAudioMenu, showSubMenu, showChannelDrawer, currentIndex, channelPlaylist.length]);

  // Separate cleanup for banner timeout — only on unmount so channel switches don't cancel it
  useEffect(() => {
    const nextEpItem = hasNextEpisode ? channelPlaylist[currentIndex + 1] : null;
  const remainingSeconds = duration > 0 ? Math.max(0, Math.ceil(duration - currentTime)) : 0;
  const showNextEpisodePopup = Boolean(
    hasNextEpisode &&
    duration > 60 &&
    currentTime > 0 &&
    remainingSeconds <= 30 &&
    remainingSeconds > 0 &&
    !nextEpisodeDismissed
  );

  return () => {
      if (bannerTimeoutRef.current) clearTimeout(bannerTimeoutRef.current);
    };
  }, []);

  // Keep activeCuesRef in sync so event handlers always see the latest value
  useEffect(() => {
    activeCuesRef.current = activeCues;
  }, [activeCues]);

  // Auto-search OpenSubtitles when subtitle menu opens (VOD/series only, non-blocking)
  useEffect(() => {
    if (showSubMenu && !isLive && onlineSubs.length === 0 && !searchingOnlineSubs) {
      handleSearchOnlineSubtitles();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSubMenu]);

  // Video time updates & direct DOM subtitle cue synchronization
  const handleTimeUpdate = () => {
    if (!videoRef.current || isSeeking) return;
    const now = videoRef.current.currentTime;
    setCurrentTime(now);

    // Read from the ref (never stale) instead of state closure
    const cues = activeCuesRef.current;
    if (cues && cues.length > 0) {
      const match = cues.find((c) => now >= c.start && now <= c.end);
      setCurrentSubtitleText(match ? match.text : '');
    } else {
      setCurrentSubtitleText('');
    }

    // Periodically save watch progress for movies & series (every 3 seconds)
    const activeProfileId = profileId || profile?.id;
    if (!isLive && activeProfileId && now > 5) {
      const nowMs = Date.now();
      if (nowMs - lastProgressSaveRef.current > 3000) {
        lastProgressSaveRef.current = nowMs;
        const dur = videoRef.current.duration || duration || 0;
        savePlaybackProgress(activeProfileId, {
          mediaType: mediaItem?.type || (mediaItem?.season ? 'series' : 'vod'),
          mediaId: mediaItem?.id || activeTitle,
          seriesId: mediaItem?.seriesId || mediaItem?.id,
          season: mediaItem?.season,
          episode: mediaItem?.episode,
          episodeId: mediaItem?.episodeId,
          title: activeTitle,
          currentTime: now,
          duration: dur,
        });
      }
    }
  };

  // Inspect HTML5 Native Subtitle Text Tracks (NOT audioTracks).
  // On Chromium/Edge playing MKV, video.audioTracks contains ALL non-video streams (audio + subtitle streams
  // mixed together). We intentionally NEVER read video.audioTracks here — the Xtream API ffprobe result
  // (mediaTracks.audio) is set before playback and is authoritative for the audio track list.
  // MKV probing is also intentionally disabled: IPTV accounts with max_connections=1 get HTTP 509
  // the moment a second Range request hits the server while video is streaming.
  const inspectNativeTracks = () => {
    if (!videoRef.current) return;
    if (hlsRef.current) return; // HLS.js manages its own tracks
    const video = videoRef.current;

    // Only handle real WebVTT/text tracks (rarely populated by Chromium for MKV)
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
        const nativeMapped = nativeSubs.map((track) => ({ ...track, id: `native-${track.id}`, nativeId: track.id }));
        const existingIds = new Set(current.map(t => t.id));
        const newNative = nativeMapped.filter(t => !existingIds.has(t.id));
        return newNative.length > 0 ? [...current, ...newNative] : current;
      });
      if (activeSubIndex >= 0) {
        setSelectedSubtitleTrack(`native-${activeSubIndex}`);
      }
    }
  };

  const handleLoadedMetadata = () => {
    if (!videoRef.current) return;
    setDuration(videoRef.current.duration || 0);
    inspectNativeTracks();
    performResumeSeek();
  };

  // Remote controls & keyboard navigation
  const handleKeyDown = (e) => {
    resetControlsTimeout();
    // Use prop if provided, otherwise fall back to config.js default
    const arrows = channelSwitchArrows || config.channelSwitchArrows;
    switch (e.keyCode) {
      case 13: // Enter / OK
      case 32: // Space
        if (e.keyCode === 13 && showNextEpisodePopup && !showChannelDrawer && !showAudioMenu && !showSubMenu) {
          e.preventDefault();
          nextEpisode();
          break;
        }
        if (!showChannelDrawer && !showAudioMenu && !showSubMenu) {
          togglePlay();
        }
        break;
      case 461: // webOS Back button
      case 27: // Escape / PC Back
      case 8: // Backspace
        // When user is typing inside an input field (like subtitle search input), Backspace (8) should delete text, NOT close the modal!
        if (e.keyCode === 8) {
          const activeTag = document.activeElement?.tagName;
          if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || document.activeElement?.isContentEditable) {
            return; // Let standard character deletion take place
          }
        }
        e.preventDefault();
        // TV Remote OK button handler: Pause on short press, Replay on long-press (series only)
        if (showChannelDrawer || showAudioMenu || showSubMenu) {
          setShowChannelDrawer(false);
          setShowAudioMenu(false);
          setShowSubMenu(false);
        } else if (!isLive && mediaItem?.type === 'series' && lastEnterPressRef.current) {
          // Long press - replay from start
          const elapsed = Date.now() - lastEnterPressRef.current;
          if (elapsed > 800) {
            videoRef.current?.currentTime(0);
            setIsPlaying(true);
            lastEnterPressRef.current = null;
          } else {
            // Short press - pause/play
            togglePlay();
          }
        } else if (!isLive || mediaItem?.type === 'series') {
          // Pause/play for non-series or general playback
          togglePlay();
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
        } else if (isSeries && hasNextEpisode) {
          e.preventDefault();
          nextEpisode();
        }
        break;
      case 34: // Channel Down / Page Down (remote CH- button)
        if (isLive) {
          e.preventDefault();
          prevChannel();
        } else if (isSeries && hasPrevEpisode) {
          e.preventDefault();
          prevEpisode();
        }
        break;
      case 425: // Remote Next Track (⏭)
      case 176: // Browser MediaNextTrack
      case 78:  // 'N' / 'n' key
        if (isSeries && hasNextEpisode) {
          e.preventDefault();
          nextEpisode();
        }
        break;
      case 424: // Remote Prev Track (⏮)
      case 177: // Browser MediaPreviousTrack
      case 80:  // 'P' / 'p' key
        if (isSeries && hasPrevEpisode) {
          e.preventDefault();
          prevEpisode();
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
    const sameSubtitleStream = subtitleStreamUrlRef.current === activeStreamUrl;
    subtitleStreamUrlRef.current = activeStreamUrl;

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
    setNextEpisodeDismissed(false);
    setAudioTracks([]);
    const cachedMkvTracks = probedSubtitleTracksRef.current.url === activeStreamUrl
      ? probedSubtitleTracksRef.current.tracks
      : [];
    const preservedTracks = sameSubtitleStream
      ? subtitleTracksRef.current
      : [...externalSubtitleTracks, ...cachedMkvTracks];
    setSubtitleTracks(preservedTracks);
    setSelectedAudioTrack(0);
    if (!sameSubtitleStream) setSelectedSubtitleTrack(-1);
    setAudioTracks(mediaTracks?.audio || []);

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
          // Let HLS.js expose subtitle cues through the WebOS text-track renderer.
          // Manual selection still controls subtitleTrack/subtitleDisplay below.
          renderTextTracksNatively: true,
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
          performResumeSeek();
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
        mediaRef.current?.setAttribute('data-current-src', activeStreamUrl);
        // Only listen to textTracks (WebVTT). audioTracks on Chromium MKV contains subtitle streams — handled in handleLoadedMetadata via MKV probe.
        if (video.textTracks) { video.textTracks.onaddtrack = inspectNativeTracks; video.textTracks.onchange = inspectNativeTracks; }
        video.play().catch(() => setIsPlaying(false));
      }
    } else {
      // Non-HLS stream (MP4/MKV etc.) — native player.
      // Avoid a second Range request before playback; some IPTV accounts allow only one
      // connection per stream and return HTTP 509 when the probe and player overlap.
      video.volume = 1.0;
      video.muted = false;
      mediaRef.current?.setAttribute('data-current-src', activeStreamUrl);
      if (video.textTracks) { video.textTracks.onaddtrack = inspectNativeTracks; video.textTracks.onchange = inspectNativeTracks; }

      const startPlayback = () => {
        video.src = activeStreamUrl;
        video.play().catch(() => setIsPlaying(false));
      };

      if (!isLive && !activeStreamUrl.includes('.m3u8') && probedStreamUrlRef.current !== activeStreamUrl) {
        probedStreamUrlRef.current = activeStreamUrl;
        probeMkvEmbeddedTracks(activeStreamUrl).then(async (result) => {
          if (result) {
            const mappedSubs = [];
            for (const attachment of result.attachments || []) {
              if (!/\.(srt|ass|ssa|vtt)$/i.test(attachment.name || '') && !/text\//i.test(attachment.mime || '')) continue;
              const extracted = extractAttachmentSubtitle(attachment);
              if (extracted) {
                mappedSubs.push({
                  id: `mkv-attach-${attachment.uid || attachment.name}`,
                  name: attachment.name,
                  lang: 'und',
                  src: extracted.blobUrl,
                  type: 'blob',
                  cues: extracted.cues,
                  kind: 'subtitles',
                });
              }
            }
            const LANG_FULL_NAMES = {
              prt: 'Portuguese', por: 'Portuguese', ger: 'German', deu: 'German', spa: 'Spanish',
              pol: 'Polish', fre: 'French', fra: 'French', rum: 'Romanian', ron: 'Romanian',
              hrv: 'Croatian', dut: 'Dutch', nld: 'Dutch', ara: 'Arabic', tur: 'Turkish',
              eng: 'English', ita: 'Italian', rus: 'Russian', per: 'Persian', fas: 'Persian',
              und: 'Original',
            };
            for (const track of result.tracks || []) {
              if (track.kind !== 'subtitles') continue;
              const isTextSub = /^S_TEXT\/(UTF8|ASCII|ASS|SSA)$/.test(track.codecId || '');
              const code = (track.language || 'und').toLowerCase().slice(0, 3);
              const fullLang = LANG_FULL_NAMES[code] || (code !== 'und' ? code.toUpperCase() : 'Subtitle');
              mappedSubs.push({
                id: `mkv-sub-${track.trackNumber}`,
                name: track.name || `${fullLang} Subtitle`,
                lang: track.language || 'und',
                trackNumber: track.trackNumber,
                codecId: track.codecId,
                source: 'mkv-embedded',
                cues: track.cues || null,
                src: track.blobUrl || null,
                type: track.blobUrl ? 'blob' : undefined,
                kind: 'subtitles',
                isTextSub,
                unavailable: !isTextSub,
              });
            }
            if (mappedSubs.length > 0) {
              probedSubtitleTracksRef.current = {
                url: activeStreamUrl,
                tracks: mappedSubs,
              };
              setSubtitleTracks((current) => {
                const existing = new Set(current.map((track) => track.id));
                return [...current, ...mappedSubs.filter((track) => !existing.has(track.id))];
              });
            }
          }
          // Allow the Range response to close before the media request starts.
          await new Promise((resolve) => setTimeout(resolve, 250));
        }).catch((e) => {
          console.warn('[Player] Pre-play MKV probe failed (non-critical):', e.message);
        }).finally(startPlayback);
      } else {
        startPlayback();
      }
    }

    const nextEpItem = hasNextEpisode ? channelPlaylist[currentIndex + 1] : null;
  const remainingSeconds = duration > 0 ? Math.max(0, Math.ceil(duration - currentTime)) : 0;
  const showNextEpisodePopup = Boolean(
    hasNextEpisode &&
    duration > 60 &&
    currentTime > 0 &&
    remainingSeconds <= 30 &&
    remainingSeconds > 0 &&
    !nextEpisodeDismissed
  );

  return () => {
      flushPlaybackProgress();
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
        source: 'hls',
      })));
      setSelectedAudioTrack(hls.audioTrack >= 0 ? hls.audioTrack : 0);
    }

    // ── Subtitle tracks ───────────────────────────────────────────────────────
    if (hls.subtitleTracks && hls.subtitleTracks.length > 0) {
      const hlsSubtitles = hls.subtitleTracks.map((t, i) => ({
        id: i,
        name: t.name || t.lang || `Subtitle ${i + 1}`,
        lang: t.lang || '',
        source: 'hls',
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
    } else if (videoRef.current?.audioTracks && videoRef.current.audioTracks.length > 0) {
      // Native HTML5 AudioTrackList (hardware multi-track audio switching on LG webOS Smart TVs)
      for (let i = 0; i < videoRef.current.audioTracks.length; i++) {
        videoRef.current.audioTracks[i].enabled = (i === id || videoRef.current.audioTracks[i].id === id);
      }
    } else if (profile?.serverUrl && !/\.(mkv|mp4|avi)$/i.test(activeStreamUrl)) {
      // Non-HLS live transcode fallback ONLY (static files are never transcoded via URL swap)
      const track = audioTracks.find(t => t.id === id) || mediaTracks?.audio?.find(t => t.id === id);
      if (track?.src && /^https?:\/\//.test(track.src)) {
        const video = videoRef.current;
        const savedTime = video?.currentTime || 0;
        if (video && !video.paused) video.pause();
        if (savedTime > 0) {
          videoRef.current?.addEventListener('loadedmetadata', () => {
            if (videoRef.current) {
              videoRef.current.currentTime = savedTime;
              videoRef.current.play().catch(() => {});
            }
          }, { once: true });
        }
        mediaRef.current?.setAttribute('src', track.src);
        mediaRef.current?.setAttribute('data-current-src', track.src);
        mediaRef.current?.load();
        setSelectedAudioTrack(id);
        setShowAudioMenu(false);
        setIsPlaying(true);
        return;
      }
    }
    setSelectedAudioTrack(id);
    setShowAudioMenu(false);
  };

  const selectSubtitle = async (id) => {
    setSelectedSubtitleTrack(id);

    const selectedTrack = subtitleTracks.find((track) => track.id === id);
    const hlsId = typeof id === 'number' ? id : -1;
    const isHlsSubtitle = selectedTrack?.source === 'hls';
    const isExternalSubtitle = Boolean(selectedTrack?.src);

    if (hlsRef.current) {
      if (isHlsSubtitle) {
        hlsRef.current.subtitleTrack = hlsId;
        hlsRef.current.subtitleDisplay = true;
      } else {
        // HLS subtitle rendering and native <track> rendering are mutually exclusive.
        hlsRef.current.subtitleDisplay = false;
        hlsRef.current.subtitleTrack = -1;
      }
    }

    // Native text tracks fallback
    if (videoRef.current?.textTracks?.length > 0) {
      for (let i = 0; i < videoRef.current.textTracks.length; i++) {
        const trackId = selectedTrack?.nativeId ?? (
          isExternalSubtitle ? subtitleTracks
            .filter((track) => track.src)
            .indexOf(selectedTrack) : -1
        );
        videoRef.current.textTracks[i].mode = (
          trackId === i && isExternalSubtitle
        ) ? 'showing' : 'hidden';
      }
    }

    // If an online/parsed track is chosen, load its cues for DOM rendering
    if (selectedTrack?.cues && Array.isArray(selectedTrack.cues) && selectedTrack.cues.length > 0) {
      setActiveCues(selectedTrack.cues);
      activeCuesRef.current = selectedTrack.cues;
    } else if (selectedTrack?.src && !selectedTrack.src.startsWith('blob:')) {
      try {
        const { blobUrl, cues } = await downloadAndConvertSubtitle(selectedTrack.src);
        if (!cues || cues.length === 0) {
          throw new Error('Subtitle file contains no readable cues');
        }
        setSubtitleTracks((current) => current.map((track) => (
          track.id === selectedTrack.id
            ? { ...track, src: blobUrl, cues, type: 'blob' }
            : track
        )));
        setActiveCues(cues);
        activeCuesRef.current = cues;
      } catch (err) {
        console.error('[Player] Failed to load subtitle track:', err);
        setActiveCues([]);
        activeCuesRef.current = [];
        setCurrentSubtitleText('');
        alert(`Could not load subtitle: ${err.message}`);
      }
    } else if (selectedTrack && (selectedTrack.source === 'mkv-embedded' || !selectedTrack.cues)) {
      const lang3 = normalizeSubLang(selectedTrack.lang || 'eng');
      console.log(`[Player] Subtitle track "${selectedTrack.name}" (${lang3}) selected. Searching OpenSubtitles for complete match...`);
      setShowSubMenu(true);
      const results = await handleSearchOnlineSubtitles(null, `${lang3},eng,per`);
      if (results && results.length > 0) {
        const match = results.find((r) => r.langCode === lang3) || results[0];
        if (match) {
          console.log(`[Player] Auto-loading matching subtitle: ${match.fileName} (${match.language})`);
          await handleSelectOnlineSubtitle(match, selectedTrack);
        }
      }
    } else if (id === -1) {
      // User explicitly chose "Off"
      setActiveCues([]);
      activeCuesRef.current = [];
      setCurrentSubtitleText('');
    }
  };

  // Search online subtitles for this movie/series from OpenSubtitles
  const handleSearchOnlineSubtitles = async (overrideTitle = null, targetLang = null) => {
    const queryTitle = overrideTitle || searchTitleInput || mediaItem?.title || activeTitle;
    const season = mediaItem?.season;
    const episode = mediaItem?.episode;
    const langToSearch = targetLang || (selectedLanguageFilter !== 'all' ? selectedLanguageFilter : 'eng,per');

    setSearchingOnlineSubs(true);
    try {
      const results = await searchSubtitles({
        title: queryTitle,
        season,
        episode,
        lang: langToSearch,
      });
      setOnlineSubs(results);
      return results;
    } catch (err) {
      console.error('Failed to search online subtitles:', err);
      return [];
    } finally {
      setSearchingOnlineSubs(false);
    }
  };

  // Download selected subtitle and attach it to the video player
  const handleSelectOnlineSubtitle = async (sub, replaceTrack = null) => {
    setDownloadingSubId(sub.id);
    try {
      const { blobUrl, cues } = await downloadAndConvertSubtitle(sub.downloadUrl);
      const newTrackId = replaceTrack?.id || `online-${sub.id}`;
      const newTrack = {
        id: newTrackId,
        name: replaceTrack?.name || `[${sub.language === 'Persian' ? 'FA' : 'EN'}] ${sub.fileName || sub.language}`,
        src: blobUrl,
        cues,
        lang: sub.langCode === 'per' ? 'fa' : 'en',
        source: replaceTrack ? 'mkv-embedded' : 'online',
        isTextSub: true,
      };

      setDownloadedOnlineTracks((prev) => [...prev.filter((t) => t.id !== newTrackId), newTrack]);

      // Activate immediately — set cues directly (no setTimeout/selectSubtitle which suffers
      // from stale closure reading old subtitleTracks state and wiping cues back to [])
      setActiveCues(cues);
      activeCuesRef.current = cues; // Ensure handleTimeUpdate sees it immediately
      setSelectedSubtitleTrack(newTrackId);

      // Disable HLS native subtitles so our DOM overlay is the only renderer
      if (hlsRef.current) {
        hlsRef.current.subtitleDisplay = false;
        hlsRef.current.subtitleTrack = -1;
      }

      // Hide native text tracks
      if (videoRef.current?.textTracks?.length > 0) {
        for (let i = 0; i < videoRef.current.textTracks.length; i++) {
          videoRef.current.textTracks[i].mode = 'hidden';
        }
      }
    } catch (err) {
      alert(`Could not download subtitle: ${err.message}`);
    } finally {
      setDownloadingSubId(null);
    }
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

  const isTvEnvironment = /web0s|smarttv|lg/i.test(navigator.userAgent);
  const isBrowserDolbySupported = Boolean(
    document.createElement('video').canPlayType('video/mp4; codecs="ec-3"') ||
    document.createElement('audio').canPlayType('audio/mp4; codecs="ec-3"')
  );
  const detectedAudioCodec = (
    audioTracks.find(t => t.codec)?.codec ||
    mediaTracks?.audio?.[0]?.codec ||
    mediaItem?.audioCodec ||
    ''
  ).toLowerCase();
  const hasDolbyTrack = detectedAudioCodec.includes('eac3') ||
    detectedAudioCodec.includes('ec-3') ||
    detectedAudioCodec.includes('ac3') ||
    detectedAudioCodec.includes('dts');
  const audioCodecLabel = (detectedAudioCodec.includes('eac3') || detectedAudioCodec.includes('ec-3'))
    ? 'E-AC-3 (Dolby Digital Plus 5.1)'
    : detectedAudioCodec.includes('ac3')
    ? 'AC-3 (Dolby Digital)'
    : detectedAudioCodec.includes('dts')
    ? 'DTS'
    : 'Surround';

  const nextEpItem = hasNextEpisode ? channelPlaylist[currentIndex + 1] : null;
  const remainingSeconds = duration > 0 ? Math.max(0, Math.ceil(duration - currentTime)) : 0;
  const showNextEpisodePopup = Boolean(
    hasNextEpisode &&
    duration > 60 &&
    currentTime > 0 &&
    remainingSeconds <= 30 &&
    remainingSeconds > 0 &&
    !nextEpisodeDismissed
  );

  return (
    <div className="player-container">
      <video
        ref={(el) => { videoRef.current = el; mediaRef.current = el; }}
        className="video-element"
        autoPlay
        playsInline
        crossOrigin="anonymous"
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleLoadedMetadata}
        onError={() => {
          const video = videoRef.current;
          if (!video || !video.getAttribute('src')) return;
          console.warn('[Player] Video element error on URL:', activeStreamUrl, video?.error);

          // Container extension fallback: If .mkv fails with 400 or media error, attempt .mp4 (or vice versa)
          if (
            activeStreamUrl &&
            !extensionFallbackAttemptedRef.current &&
            (activeStreamUrl.endsWith('.mkv') || activeStreamUrl.endsWith('.mp4'))
          ) {
            extensionFallbackAttemptedRef.current = true;
            const fallbackUrl = activeStreamUrl.endsWith('.mkv')
              ? activeStreamUrl.replace(/\.mkv$/, '.mp4')
              : activeStreamUrl.replace(/\.mp4$/, '.mkv');
            console.log(`[Player] Attempting fallback container format: ${fallbackUrl}`);
            setStreamUrlOverride(fallbackUrl);
            return;
          }

          setError('Failed to play stream or media file (Stream offline or server returned error).');
        }}
        onEnded={() => {
          if (isSeries && hasNextEpisode) {
            nextEpisode();
          } else {
            flushPlaybackProgress();
          }
        }}
      >
        {[...externalSubtitleTracks, ...downloadedOnlineTracks].map((track) => (
          <track
            key={track.id}
            kind={track.kind || 'subtitles'}
            src={resolveTrackUrl(track.src)}
            srcLang={track.lang || undefined}
            label={track.name}
          />
        ))}
      </video>

      {/* Direct On-Screen Subtitle Renderer (Guarantees subtitle visibility on all devices) */}
      {currentSubtitleText && (
        <div className="onscreen-subtitle-container" style={{ pointerEvents: 'none' }}>
          <div className={`onscreen-subtitle-box sub-style-${subtitleStyle}`}
               style={{ fontFamily: SUBTITLE_FONTS.find(f => f.id === subtitleFont)?.family || 'system-ui' }}>
            {currentSubtitleText.split('\n').map((line, i) => (
              <div key={i} className="onscreen-subtitle-line" style={{ fontSize: `calc(${subtitleFontSize}px * var(--screen-scale, 1))` }}>{line}</div>
            ))}
          </div>
        </div>
      )}

      {/* Next Episode Countdown Popup (last 30 seconds of series episode) */}
      {showNextEpisodePopup && (
        <div
          style={{
            position: 'absolute',
            bottom: '110px',
            right: '36px',
            zIndex: 145,
            background: 'rgba(15, 23, 42, 0.94)',
            border: '1px solid rgba(56, 189, 248, 0.5)',
            borderRadius: '12px',
            padding: '14px 18px',
            boxShadow: '0 10px 30px rgba(0, 0, 0, 0.7)',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            maxWidth: '320px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
            <span style={{ fontSize: '12px', color: '#38bdf8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Next Episode in {remainingSeconds}s
            </span>
            <button
              onClick={() => setNextEpisodeDismissed(true)}
              style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '2px', display: 'flex' }}
              title="Dismiss"
            >
              <X size={16} />
            </button>
          </div>
          <div style={{ fontSize: '14px', color: '#f8fafc', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {nextEpItem?.title || 'Next Episode'}
          </div>
          <button
            onClick={nextEpisode}
            style={{
              background: '#0284c7',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              padding: '8px 14px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
            }}
          >
            <SkipForward size={16} />
            <span>Play Next (OK)</span>
          </button>
        </div>
      )}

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

      {/* Resume Notification Toast */}
      {showResumeToast && (
        <div className="resume-notification-toast">
          <div className="resume-toast-info">
            <span>Resumed from <strong>{formatTime(resumedFromTime)}</strong></span>
          </div>
          <button 
            className="resume-toast-restart-btn"
            onClick={() => {
              if (videoRef.current) {
                videoRef.current.currentTime = 0;
                setCurrentTime(0);
              }
              setShowResumeToast(false);
            }}
          >
            Start from beginning
          </button>
        </div>
      )}

      {/* Fatal Error Fallback (only shown if not actively retrying) */}
      {error && !isRetrying && (
        <div className="player-error-overlay">
          <AlertCircle size={48} color="#ef4444" />
          <p className="error-text">{error}</p>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', justifyContent: 'center' }}>
            {isSeries && hasNextEpisode && (
              <button 
                className="back-btn" 
                style={{ background: '#0284c7', borderColor: '#38bdf8' }}
                onClick={() => {
                  setError(null);
                  nextEpisode();
                }}
              >
                <SkipForward size={16} style={{ marginRight: 6 }} /> Skip to Next Episode
              </button>
            )}
            <button className="back-btn" onClick={() => {
              setIsRetrying(true);
              setError(null);
              if (hlsRef.current) hlsRef.current.startLoad();
              else if (videoRef.current) videoRef.current.load();
            }}>
              Retry Connection
            </button>
            <button className="back-btn" style={{ background: '#334155' }} onClick={() => { flushPlaybackProgress(); onBack(); }}>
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ margin: 0 }}>Audio Tracks / Dubbing</h3>
              <button
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                  padding: '4px',
                  display: 'flex',
                  alignItems: 'center',
                }}
                onClick={() => setShowAudioMenu(false)}
                title="Close"
              >
                <X size={20} />
              </button>
            </div>

            {hasDolbyTrack && !isTvEnvironment && !isBrowserDolbySupported && (
              <div style={{
                background: 'rgba(245, 158, 11, 0.15)',
                border: '1px solid #f59e0b',
                borderRadius: '8px',
                padding: '10px',
                marginBottom: '14px',
                fontSize: '12px',
                color: '#fef3c7',
                lineHeight: 1.4,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600, marginBottom: '4px', color: '#fbbf24' }}>
                  <VolumeX size={16} />
                  <span>Desktop Browser Audio Notice</span>
                </div>
                This stream uses <strong>{audioCodecLabel}</strong> audio. Standard desktop browsers (Chrome/Edge) lack built-in Dolby decoders and play silently on PC. <strong>It will play with full audio on your LG webOS Smart TV.</strong>
              </div>
            )}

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
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                      <span>{t.name}</span>
                      {selectedAudioTrack === t.id && <Check size={16} />}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {showSubMenu && (
        <div className="track-select-modal" onClick={() => setShowSubMenu(false)}>
          <div className="track-menu-content online-subs-menu-content" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ margin: 0 }}>Subtitles</h3>
              <button
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                  padding: '4px',
                  display: 'flex',
                  alignItems: 'center',
                }}
                onClick={() => setShowSubMenu(false)}
                title="Close"
              >
                <X size={20} />
              </button>
            </div>

            {/* 1. Stream & Embedded Subtitles (MKV & Ready Tracks) ON TOP */}
            <div style={{ marginBottom: '14px' }}>
              <span style={{ fontSize: '13px', color: '#94a3b8', fontWeight: 600 }}>Available Stream Subtitles:</span>
              <div className="tracks-list" style={{ marginTop: '8px' }}>
                <button
                  className={`track-item-btn ${selectedSubtitleTrack === -1 ? 'active' : ''}`}
                  onClick={() => selectSubtitle(-1)}
                >
                  <span>Off</span>
                  {selectedSubtitleTrack === -1 && <Check size={16} />}
                </button>
                {subtitleTracks.length === 0 ? (
                  <p className="no-tracks" style={{ padding: '8px 0', fontSize: '13px', color: '#64748b' }}>
                    No embedded subtitle tracks detected in this stream.
                  </p>
                ) : (
                  subtitleTracks.map((t) => (
                    <button
                      key={t.id}
                      className={`track-item-btn ${selectedSubtitleTrack === t.id ? 'active' : ''} ${t.unavailable ? 'track-unavailable' : ''}`}
                      onClick={() => !t.unavailable && selectSubtitle(t.id)}
                      title={t.unavailable ? 'This subtitle format cannot be extracted in-browser' : undefined}
                      style={t.unavailable ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {t.isOnline && <Globe size={14} color="#38bdf8" />}
                        <span>{t.cues?.length > 0 ? `${t.name} (Ready)` : t.name}</span>
                      </div>
                      {selectedSubtitleTrack === t.id && <Check size={16} />}
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* 2. Online Subtitles Search (OpenSubtitles) */}
            {!isLive && (
              <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '12px', marginBottom: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span style={{ fontSize: '13px', color: '#94a3b8', fontWeight: 600 }}>Search Subtitles Online:</span>
                  <button
                    className="search-online-sub-btn"
                    onClick={() => {
                      if (onlineSubs.length === 0) handleSearchOnlineSubtitles();
                      setShowCustomSearch(!showCustomSearch);
                    }}
                  >
                    <Globe size={15} />
                    <span>{onlineSubs.length > 0 ? `Online (${onlineSubs.length})` : 'Search OpenSubtitles'}</span>
                  </button>
                </div>

                <div className="online-subs-panel">
                  <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                    <input
                      type="text"
                      className="online-sub-input"
                      placeholder="Search movie/series title on OpenSubtitles..."
                      defaultValue={mediaItem?.title || cleanMediaTitle(activeTitle)}
                      onChange={(e) => setSearchTitleInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSearchOnlineSubtitles(e.target.value);
                      }}
                    />
                    <button
                      className="online-sub-search-action-btn"
                      onClick={() => handleSearchOnlineSubtitles()}
                      disabled={searchingOnlineSubs}
                    >
                      {searchingOnlineSubs ? <Loader2 size={16} className="spinner" /> : <Search size={16} />}
                      <span>Search</span>
                    </button>
                  </div>

                  {mediaItem?.type === 'series' && (
                    <div className="sub-episode-hint">
                      Series: <strong>{mediaItem.title}</strong> (S{mediaItem.season || '1'}E{mediaItem.episode || '1'})
                    </div>
                  )}

                  {/* Language filter pills */}
                  <div className="lang-filter-pills">
                    <span style={{ fontSize: '12px', color: '#94a3b8' }}>Language:</span>
                    <button
                      className={`lang-pill ${selectedLanguageFilter === 'all' ? 'active' : ''}`}
                      onClick={() => handleLanguageFilterChange('all')}
                    >
                      All ({onlineSubs.length})
                    </button>
                    <button
                      className={`lang-pill ${selectedLanguageFilter === 'per' ? 'active' : ''}`}
                      onClick={() => handleLanguageFilterChange('per')}
                    >
                      🇮🇷 Persian ({onlineSubs.filter((s) => s.langCode === 'per').length})
                    </button>
                    <button
                      className={`lang-pill ${selectedLanguageFilter === 'eng' ? 'active' : ''}`}
                      onClick={() => handleLanguageFilterChange('eng')}
                    >
                      🇬🇧 English ({onlineSubs.filter((s) => s.langCode === 'eng').length})
                    </button>
                    {Array.from(new Set(onlineSubs.map((s) => s.langCode)))
                      .filter((c) => c !== 'per' && c !== 'eng')
                      .map((code) => (
                        <button
                          key={code}
                          className={`lang-pill ${selectedLanguageFilter === code ? 'active' : ''}`}
                          onClick={() => handleLanguageFilterChange(code)}
                        >
                          {code === 'ara' ? '🇦🇪 Arabic' : code === 'spa' ? '🇪🇸 Spanish' : code === 'por' ? '🇵🇹 Portuguese' : code === 'fre' ? '🇫🇷 French' : code === 'ger' ? '🇩🇪 German' : code.toUpperCase()} ({onlineSubs.filter((s) => s.langCode === code).length})
                        </button>
                      ))}
                  </div>

                  {/* Online Subtitles Results List */}
                  {searchingOnlineSubs && (
                    <div className="online-subs-loading">
                      <Loader2 size={24} className="spinner" />
                      <span>Searching OpenSubtitles.org...</span>
                    </div>
                  )}

                  {onlineSubs.length > 0 && !searchingOnlineSubs && (
                    <div className="online-subs-list">
                      <div style={{ fontSize: '12px', color: '#38bdf8', fontWeight: 600, padding: '4px 0' }}>
                        Available Online Subtitles (click to download & sync):
                      </div>
                      {onlineSubs
                        .filter((s) => selectedLanguageFilter === 'all' || s.langCode === selectedLanguageFilter)
                        .slice(0, 15)
                        .map((sub, index) => (
                          <button
                            key={`${sub.id}-${index}`}
                            className="online-sub-item-btn"
                            disabled={downloadingSubId === sub.id}
                            onClick={() => handleSelectOnlineSubtitle(sub)}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                              <span className={`sub-lang-tag ${sub.langCode}`}>
                                {sub.langCode === 'per' ? 'FA' : 'EN'}
                              </span>
                              <span className="online-sub-filename" title={sub.fileName}>
                                {sub.fileName}
                              </span>
                            </div>
                            {downloadingSubId === sub.id ? (
                              <Loader2 size={16} className="spinner" />
                            ) : selectedSubtitleTrack === `online-${sub.id}` ? (
                              <Check size={16} color="#38bdf8" />
                            ) : (
                              <span className="sub-download-action">Load</span>
                            )}
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 3. Subtitle Appearance Config (Font Size, Font, Style) AT THE BOTTOM */}
            <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '10px', marginTop: '10px' }}>
              <span style={{ fontSize: '13px', color: '#94a3b8', fontWeight: 600 }}>Subtitle Font Size:</span>
              <div className="subtitle-font-size-selector">
                {SUBTITLE_FONT_SIZES.map((size) => (
                  <button
                    key={size}
                    className={`font-size-pill ${subtitleFontSize === size ? 'active' : ''}`}
                    onClick={() => handleSubtitleFontSizeChange(size)}
                  >
                    {size === 18 ? 'XS' : size === 22 ? 'S' : size === 26 ? 'M' : size === 32 ? 'L' : size === 38 ? 'XL' : 'XXL'}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '10px', marginTop: '10px' }}>
              <span style={{ fontSize: '13px', color: '#94a3b8', fontWeight: 600 }}>Font:</span>
              <div className="subtitle-font-size-selector">
                {SUBTITLE_FONTS.map((f) => (
                  <button
                    key={f.id}
                    className={`font-size-pill ${subtitleFont === f.id ? 'active' : ''}`}
                    onClick={() => handleSubtitleFontChange(f.id)}
                    style={{ fontFamily: f.family }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '10px', marginTop: '10px' }}>
              <span style={{ fontSize: '13px', color: '#94a3b8', fontWeight: 600 }}>Style:</span>
              <div className="subtitle-font-size-selector">
                {SUBTITLE_STYLES.map((s) => (
                  <button
                    key={s.id}
                    className={`font-size-pill ${subtitleStyle === s.id ? 'active' : ''}`}
                    onClick={() => handleSubtitleStyleChange(s.id)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Controls Overlay */}
      <div className={`player-controls-overlay ${showControls ? 'visible' : 'hidden'}`}>
        {/* Top Header */}
        <div className="player-header">
          <button className="control-btn" onClick={() => { flushPlaybackProgress(); onBack(); }} title="Back">
            <ArrowLeft size={28} />
          </button>
          <div className="header-info">
            <h2 className="title">{activeTitle}</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {isLive && <span className="badge-live">LIVE</span>}
              {isLive && channelPlaylist.length > 0 && (
                <span className="badge-channel-count">
                  {currentIndex + 1} / {channelPlaylist.length}
                </span>
              )}
              {detectedAudioCodec && (
                <span
                  className="badge-channel-count"
                  style={{
                    background: hasDolbyTrack ? 'rgba(217, 119, 6, 0.3)' : 'rgba(255,255,255,0.15)',
                    border: hasDolbyTrack ? '1px solid #d97706' : '1px solid rgba(255,255,255,0.2)',
                    color: hasDolbyTrack ? '#fcd34d' : '#e2e8f0',
                    fontWeight: 600,
                  }}
                >
                  {hasDolbyTrack ? `Dolby ${audioCodecLabel}` : detectedAudioCodec.toUpperCase()}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Desktop Browser Dolby Audio Notice */}
        {hasDolbyTrack && !isTvEnvironment && !isBrowserDolbySupported && (
          <div style={{
            position: 'absolute',
            top: '80px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'rgba(15, 23, 42, 0.94)',
            border: '1px solid #f59e0b',
            borderRadius: '8px',
            padding: '8px 16px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            zIndex: 150,
            maxWidth: '90%',
            boxShadow: '0 8px 30px rgba(0,0,0,0.7)',
            pointerEvents: 'none',
          }}>
            <VolumeX size={20} color="#f59e0b" style={{ flexShrink: 0 }} />
            <span style={{ fontSize: '12px', color: '#fef3c7', lineHeight: 1.4 }}>
              <strong>Dolby {audioCodecLabel}:</strong> Desktop browsers (Chrome/Edge) do not have a built-in Dolby license, so this track plays silently on PC. <strong>It will play with full surround sound on your LG webOS TV.</strong>
            </span>
          </div>
        )}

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
                  {isSeries && channelPlaylist.length > 1 && (
                    <button
                      className="control-btn"
                      onClick={prevEpisode}
                      disabled={!hasPrevEpisode}
                      title="Previous Episode (P / Prev key)"
                      style={!hasPrevEpisode ? { opacity: 0.35, cursor: 'not-allowed' } : undefined}
                    >
                      <SkipBack size={24} />
                    </button>
                  )}
                  <button className="control-btn" onClick={() => seekRelative(-10)} title="Rewind 10s">
                    <RotateCcw size={22} />
                  </button>
                  <button className="control-btn" onClick={() => seekRelative(10)} title="Forward 10s">
                    <RotateCw size={22} />
                  </button>
                  {isSeries && channelPlaylist.length > 1 && (
                    <button
                      className="control-btn"
                      onClick={nextEpisode}
                      disabled={!hasNextEpisode}
                      title="Next Episode (N / Next key)"
                      style={!hasNextEpisode ? { opacity: 0.35, cursor: 'not-allowed' } : undefined}
                    >
                      <SkipForward size={24} />
                    </button>
                  )}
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
              ) : isSeries && channelPlaylist.length > 1 ? (
                <span>Remote: <strong>CH+ / CH- (or ⏭ / ⏮)</strong> Next/Prev Episode | <strong>◄ / ►</strong> Seek | <strong>OK</strong> Play/Pause</span>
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
