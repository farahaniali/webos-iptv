import React, { useState, useEffect } from 'react';
import Login from './components/Login';
import Dashboard from './components/Dashboard';
import Player from './components/Player';
import ProfilesModal from './components/ProfilesModal';
import { authenticate } from './services/xtream';
import './App.css';

const PROFILES_STORAGE_KEY = 'iptv_profiles';
const ACTIVE_PROFILE_KEY = 'iptv_active_profile_id';
const UI_CONFIG_STORAGE_KEY = 'iptv_ui_config';

const DEFAULT_UI_CONFIG = {
  fontSize: 'standard',          // 'compact' | 'standard' | 'large' | 'xlarge'
  cardSize: 'medium',            // 'small' | 'medium' | 'large'
  fontFamily: 'system',          // 'system' | 'roboto' | 'rounded' | 'mono'
  channelSwitchArrows: 'horizontal', // 'vertical' | 'horizontal' | 'both'
  streamStartMode: 'fast',       // 'fast' | 'smooth'
};

export default function App() {
  const [profiles, setProfiles] = useState([]);
  const [activeProfile, setActiveProfile] = useState(null);
  const [userInfo, setUserInfo] = useState(null);
  const [activeStream, setActiveStream] = useState(null);
  const [showProfilesModal, setShowProfilesModal] = useState(false);
  const [initializing, setInitializing] = useState(true);

  // Appearance & Font config
  const [uiConfig, setUiConfig] = useState(() => {
    try {
      const saved = localStorage.getItem(UI_CONFIG_STORAGE_KEY);
      return saved ? { ...DEFAULT_UI_CONFIG, ...JSON.parse(saved) } : DEFAULT_UI_CONFIG;
    } catch (e) {
      return DEFAULT_UI_CONFIG;
    }
  });

  // Global Back button handler — intercept webOS Back key to navigate within the app
  useEffect(() => {
    const handleBackKey = (e) => {
      // Prefer standard e.key names; keyCode 461 is kept because webOS Back has no standard key name.
      const isBack =
        e.keyCode === 461 || // webOS Back button (numeric only — no e.key equivalent on LG)
        e.key === 'Escape' ||
        e.key === 'Backspace' ||
        e.key === 'XF86Back' ||
        e.key === 'GoBack';
      if (!isBack) return;

      // If user is currently typing in an input or textarea, Backspace should delete characters normally!
      if (e.key === 'Backspace' || e.keyCode === 8) {
        const activeTag = document.activeElement?.tagName;
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || document.activeElement?.isContentEditable) {
          return; // Let normal backspace deletion happen
        }
      }

      // If Player is active, let Player's own handler deal with it
      if (activeStream) return;

      e.preventDefault();
      e.stopPropagation();

      // Close modals first
      if (showProfilesModal) {
        setShowProfilesModal(false);
        return;
      }

      // At Dashboard root — let webOS exit (or do nothing)
      // Uncomment the next line to explicitly close the app on Back at root:
      // if (typeof window.webOS?.platformBack === 'function') window.webOS.platformBack();
    };

    window.addEventListener('keydown', handleBackKey, true); // capture phase
    return () => window.removeEventListener('keydown', handleBackKey, true);
  }, [activeStream, showProfilesModal]);

  // Apply UI Font & Size styles dynamically to document root and detect FHD / 4K resolution
  useEffect(() => {
    try {
      localStorage.setItem(UI_CONFIG_STORAGE_KEY, JSON.stringify(uiConfig));
    } catch (e) {
      console.warn(e);
    }

    const syncResolutionAndConfig = () => {
      const is4K = window.innerWidth >= 2500 || window.innerHeight >= 1400;
      const root = document.documentElement;

      root.setAttribute('data-screen', is4K ? '4k' : 'fhd');
      root.classList.toggle('screen-4k', is4K);
      root.style.setProperty('--screen-scale', is4K ? '2' : '1');

      // 1. Font Scale Multipliers (applies across ALL text elements in the app)
      // Current XL is now Medium / Normal (1.0 baseline).
      // Large steps: Small = 0.80x (-20%), Medium = 1.0x (baseline), Large = 1.30x (+30%), XL = 1.65x (+65%)
      const fontScaleMultipliers = {
        compact: '0.80',
        standard: '1.0',
        large: '1.30',
        xlarge: '1.65',
      };
      root.style.setProperty('--font-scale', fontScaleMultipliers[uiConfig.fontSize] || '1.0');

      const fontScales = is4K ? {
        compact: '36px',
        standard: '46px',
        large: '60px',
        xlarge: '76px',
      } : {
        compact: '17px',
        standard: '22px',
        large: '28px',
        xlarge: '36px',
      };
      root.style.setProperty('--app-font-base', fontScales[uiConfig.fontSize] || (is4K ? '46px' : '22px'));

      // 2. Card Size (scaled proportionally for FHD vs 4K)
      const cardMins = is4K ? {
        small: '260px',
        medium: '340px',
        large: '420px',
      } : {
        small: '140px',
        medium: '175px',
        large: '220px',
      };
      root.style.setProperty('--app-card-min-width', cardMins[uiConfig.cardSize] || (is4K ? '340px' : '175px'));

      // 3. Font Family
      const fontFamilies = {
        system: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        roboto: '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
        rounded: 'ui-rounded, "Nunito", "Quicksand", sans-serif',
        mono: 'ui-monospace, "SF Mono", Consolas, monospace',
      };
      root.style.setProperty('--app-font-family', fontFamilies[uiConfig.fontFamily] || fontFamilies.system);
    };

    syncResolutionAndConfig();
    window.addEventListener('resize', syncResolutionAndConfig);
    return () => window.removeEventListener('resize', syncResolutionAndConfig);
  }, [uiConfig]);

  // Initialize profiles on launch
  useEffect(() => {
    try {
      const storedProfiles = localStorage.getItem(PROFILES_STORAGE_KEY);
      let list = storedProfiles ? JSON.parse(storedProfiles) : [];

      const oldCreds = localStorage.getItem('iptv_credentials');
      if (oldCreds && list.length === 0) {
        try {
          const parsedOld = JSON.parse(oldCreds);
          const migratedProfile = {
            id: 'default_1',
            name: 'Primary Profile',
            serverUrl: parsedOld.serverUrl,
            username: parsedOld.username,
            password: parsedOld.password,
            updatedAt: Date.now(),
          };
          list = [migratedProfile];
          localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(list));
        } catch (e) {
          console.error(e);
        }
      }

      setProfiles(list);

      // Auto-select latest active profile as default
      if (list.length > 0) {
        const storedActiveId = localStorage.getItem(ACTIVE_PROFILE_KEY);
        const selected = list.find((p) => p.id === storedActiveId) || list[list.length - 1];
        selectProfile(selected, false);
      }
    } catch (e) {
      console.error('Error loading profiles:', e);
    } finally {
      setInitializing(false);
    }
  }, []);

  const selectProfile = async (profile, autoAuth = true) => {
    setActiveProfile(profile);
    localStorage.setItem(ACTIVE_PROFILE_KEY, profile.id);
    setShowProfilesModal(false);

    if (autoAuth) {
      try {
        const authData = await authenticate(profile.serverUrl, profile.username, profile.password);
        setUserInfo(authData);
      } catch (err) {
        console.warn('Silent profile auth failed:', err.message);
      }
    }
  };

  const handleSaveProfile = (savedProfile) => {
    const existingIndex = profiles.findIndex((p) => p.id === savedProfile.id);
    let updated;
    if (existingIndex >= 0) {
      updated = [...profiles];
      updated[existingIndex] = savedProfile;
    } else {
      updated = [...profiles, savedProfile];
    }
    setProfiles(updated);
    localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(updated));
    selectProfile(savedProfile, true);
  };

  const handleDeleteProfile = (profileId) => {
    const filtered = profiles.filter((p) => p.id !== profileId);
    setProfiles(filtered);
    localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(filtered));

    if (activeProfile?.id === profileId) {
      if (filtered.length > 0) {
        selectProfile(filtered[filtered.length - 1], true);
      } else {
        setActiveProfile(null);
      }
    }
  };

  const handleLoginSuccess = (creds, apiData) => {
    const newProfile = {
      id: Date.now().toString(),
      name: `Profile ${profiles.length + 1}`,
      serverUrl: creds.serverUrl,
      username: creds.username,
      password: creds.password,
      updatedAt: Date.now(),
    };

    const updated = [...profiles, newProfile];
    setProfiles(updated);
    localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(updated));
    setActiveProfile(newProfile);
    setUserInfo(apiData);
    localStorage.setItem(ACTIVE_PROFILE_KEY, newProfile.id);
  };

  if (initializing) {
    return <div className="login-screen"><div className="spinner" /></div>;
  }

  // If no profiles yet, show Initial Setup / Login
  if (!activeProfile || profiles.length === 0) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  // Main Dashboard + Player Overlay (Dashboard kept mounted so exiting player preserves exact tab/category/series)
  return (
    <>
      <div style={{ display: activeStream ? 'none' : 'contents' }}>
        <Dashboard
          isActive={!activeStream}
          profile={activeProfile}
          userInfo={userInfo}
          onOpenProfiles={() => setShowProfilesModal(true)}
          onPlayStream={(stream) => setActiveStream(stream)}
        />
      </div>

      {activeStream && (
        <Player
          streamUrl={activeStream.url}
          title={activeStream.title}
          mediaTracks={activeStream.mediaTracks}
          mediaItem={activeStream.mediaItem}
          resumeTime={activeStream.resumeTime || activeStream.mediaItem?.resumeTime || 0}
          isLive={activeStream.isLive}
          channelPlaylist={activeStream.channelPlaylist || []}
          initialIndex={activeStream.initialIndex || 0}
          profile={activeProfile}
          profileId={activeProfile?.id}
          channelSwitchArrows={uiConfig.channelSwitchArrows}
          streamStartMode={uiConfig.streamStartMode}
          onBack={() => setActiveStream(null)}
        />
      )}

      {showProfilesModal && (
        <ProfilesModal
          profiles={profiles}
          activeProfile={activeProfile}
          onSelectProfile={(p) => selectProfile(p, true)}
          onSaveProfile={handleSaveProfile}
          onDeleteProfile={handleDeleteProfile}
          uiConfig={uiConfig}
          onUpdateUiConfig={setUiConfig}
          onClose={() => setShowProfilesModal(false)}
        />
      )}
    </>
  );
}
