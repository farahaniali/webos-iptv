// ─────────────────────────────────────────────────────────────────────────────
// App Configuration
// Edit the values below to customise the app behaviour.
// ─────────────────────────────────────────────────────────────────────────────

const config = {
  // ── Player ─────────────────────────────────────────────────────────────────

  /**
   * Which arrow keys switch channels when watching Live TV / Favourites.
   *
   *  "vertical"   – Up arrow = next channel, Down arrow = prev channel  (default / classic)
   *  "horizontal" – Right arrow = next channel, Left arrow = prev channel
   *  "both"       – All four arrow keys switch channels
   */
  channelSwitchArrows: 'horizontal',

  /**
   * Stream startup / buffering mode for Live TV.
   *
   *  "fast"   – Starts playing as soon as the first segment arrives (~1-3s).
   *             May have occasional brief stutters on slow IPTV servers.
   *  "smooth" – Buffers more before playback begins (~5-10s).
   *             More stable on congested streams, but slower to start.
   */
  streamStartMode: 'fast',

  // Note: Font family / size live in the in-app Appearance settings (uiConfig in App.jsx,
  // persisted under the UI_CONFIG_STORAGE_KEY localStorage key) — not here.

  // ── Controls ────────────────────────────────────────────────────────────────

  /** Seconds to seek back/forward when pressing Left/Right in VOD mode */
  seekSeconds: 10,

  /** Milliseconds before player controls auto-hide when idle */
  controlsHideDelay: 4500,
};

export default config;
