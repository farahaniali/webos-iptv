import React, { useState } from 'react';
import { Users, Plus, Trash2, Check, Globe, User, Key, Edit2, Sliders, Type, ArrowLeftRight, ArrowUpDown } from 'lucide-react';

export default function ProfilesModal({ 
  profiles, 
  activeProfile, 
  onSelectProfile, 
  onSaveProfile, 
  onDeleteProfile, 
  uiConfig,
  onUpdateUiConfig,
  onClose 
}) {
  const [activeTab, setActiveTab] = useState('profiles'); // 'profiles' | 'appearance'
  const [editingProfile, setEditingProfile] = useState(null);
  const [profileName, setProfileName] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);

  const startCreate = () => {
    setEditingProfile({ isNew: true, id: Date.now().toString() });
    setProfileName(`Profile ${profiles.length + 1}`);
    setServerUrl('');
    setUsername('');
    setPassword('');
    setError(null);
  };

  const startEdit = (p) => {
    setEditingProfile({ isNew: false, id: p.id });
    setProfileName(p.name || 'Profile');
    setServerUrl(p.serverUrl || '');
    setUsername(p.username || '');
    setPassword(p.password || '');
    setError(null);
  };

  const handleSave = (e) => {
    e.preventDefault();
    if (!profileName.trim() || !serverUrl.trim() || !username.trim() || !password.trim()) {
      setError('Please fill out all fields.');
      return;
    }

    const updated = {
      id: editingProfile.id,
      name: profileName.trim(),
      serverUrl: serverUrl.trim(),
      username: username.trim(),
      password: password.trim(),
      updatedAt: Date.now(),
    };

    onSaveProfile(updated);
    setEditingProfile(null);
  };

  return (
    <div className="series-modal-overlay">
      <div className="series-modal-content profiles-modal-content">
        <div className="profiles-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div className="modal-tab-switcher">
              <button
                className={`tab-btn focusable ${activeTab === 'profiles' ? 'active' : ''}`}
                onClick={() => { setActiveTab('profiles'); setEditingProfile(null); }}
              >
                <Users size={18} /> User Profiles
              </button>
              <button
                className={`tab-btn focusable ${activeTab === 'appearance' ? 'active' : ''}`}
                onClick={() => { setActiveTab('appearance'); setEditingProfile(null); }}
              >
                <Sliders size={18} /> Font & Display Settings
              </button>
            </div>
          </div>
          {onClose && (
            <button className="modal-close-btn" style={{ margin: 0 }} onClick={onClose}>
              Close
            </button>
          )}
        </div>

        {/* Tab 1: Profiles Management */}
        {activeTab === 'profiles' && (
          editingProfile ? (
            /* Profile Edit Form */
            <form onSubmit={handleSave} className="profile-form">
              <h3 style={{ marginBottom: '16px', color: '#93c5fd' }}>
                {editingProfile.isNew ? 'Add New User Profile' : 'Edit Profile'}
              </h3>

              {error && <div className="login-error">{error}</div>}

              <div className="form-group">
                <label>Profile Name</label>
                <input
                  type="text"
                  placeholder="e.g. Living Room, Bedroom, Dad"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  required
                />
              </div>

              <div className="form-group">
                <label><Globe size={16} /> Server URL</label>
                <input
                  type="text"
                  placeholder="http://example.com:8080"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  required
                />
              </div>

              <div className="form-group">
                <label><User size={16} /> Username</label>
                <input
                  type="text"
                  placeholder="Username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>

              <div className="form-group">
                <label><Key size={16} /> Password</label>
                <input
                  type="password"
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
                <button type="submit" className="login-submit-btn" style={{ flex: 1 }}>
                  Save Profile
                </button>
                <button
                  type="button"
                  className="modal-close-btn"
                  onClick={() => setEditingProfile(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            /* Profiles List */
            <div className="profiles-list-section">
              <div className="profiles-grid">
                {profiles.map((p) => {
                  const isCurrent = activeProfile?.id === p.id;
                  return (
                    <div
                      key={p.id}
                      className={`profile-card focusable ${isCurrent ? 'active-profile' : ''}`}
                      onClick={() => onSelectProfile(p)}
                    >
                      <div className="profile-avatar">
                        <User size={36} />
                        {isCurrent && (
                          <span className="current-badge">
                            <Check size={14} /> Active
                          </span>
                        )}
                      </div>
                      <div className="profile-details">
                        <h4 className="profile-title">{p.name}</h4>
                        <span className="profile-sub">{p.username}</span>
                        <span className="profile-url">{p.serverUrl}</span>
                      </div>

                      <div className="profile-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          className="profile-action-btn"
                          title="Edit profile"
                          onClick={() => startEdit(p)}
                        >
                          <Edit2 size={16} />
                        </button>
                        {profiles.length > 1 && (
                          <button
                            className="profile-action-btn delete"
                            title="Delete profile"
                            onClick={() => onDeleteProfile(p.id)}
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                <div
                  className="profile-card add-new-card focusable"
                  onClick={startCreate}
                >
                  <div className="profile-avatar add-avatar">
                    <Plus size={36} />
                  </div>
                  <h4>Add New Profile</h4>
                  <p>Add another IPTV subscription</p>
                </div>
              </div>
            </div>
          )
        )}

        {/* Tab 2: Appearance & Font Size Configuration */}
        {activeTab === 'appearance' && (
          <div className="config-section">
            <h3 style={{ marginBottom: '16px', color: '#93c5fd', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Type size={20} /> Font & Card Size Customization
            </h3>
            <p style={{ color: '#94a3b8', fontSize: '14px', marginBottom: '24px' }}>
              Adjust text and card sizes for optimal viewing on your TV or computer monitor.
            </p>

            {/* Font Size Preset */}
            <div className="config-card">
              <label className="config-label">Text & Interface Size</label>
              <div className="preset-button-group">
                {[
                  { id: 'compact', label: 'Compact (Small)', scale: '0.88' },
                  { id: 'standard', label: 'Standard (Medium)', scale: '1' },
                  { id: 'large', label: 'Large (TV Standard)', scale: '1.15' },
                  { id: 'xlarge', label: 'Extra Large (Distance TV)', scale: '1.3' }
                ].map((item) => (
                  <button
                    key={item.id}
                    className={`preset-btn focusable ${uiConfig.fontSize === item.id ? 'active' : ''}`}
                    onClick={() => onUpdateUiConfig({ ...uiConfig, fontSize: item.id })}
                  >
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Card / Poster Grid Size Preset */}
            <div className="config-card">
              <label className="config-label">Channel & Poster Card Size</label>
              <div className="preset-button-group">
                {[
                  { id: 'small', label: 'Small (More per row)' },
                  { id: 'medium', label: 'Medium (Balanced)' },
                  { id: 'large', label: 'Large (Bigger posters & titles)' }
                ].map((item) => (
                  <button
                    key={item.id}
                    className={`preset-btn focusable ${uiConfig.cardSize === item.id ? 'active' : ''}`}
                    onClick={() => onUpdateUiConfig({ ...uiConfig, cardSize: item.id })}
                  >
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Font Family Selection */}
            <div className="config-card">
              <label className="config-label">Font Style (Typography)</label>
              <div className="preset-button-group">
                {[
                  { id: 'system', label: 'Modern Sans (Default)', family: 'system-ui, -apple-system, sans-serif' },
                  { id: 'roboto', label: 'Clean Roboto / Segoe', family: '"Segoe UI", Roboto, sans-serif' },
                  { id: 'rounded', label: 'Rounded Friendly', family: 'ui-rounded, "Nunito", sans-serif' },
                  { id: 'mono', label: 'Tech Mono', family: 'ui-monospace, Consolas, monospace' }
                ].map((item) => (
                  <button
                    key={item.id}
                    className={`preset-btn focusable ${uiConfig.fontFamily === item.id ? 'active' : ''}`}
                    onClick={() => onUpdateUiConfig({ ...uiConfig, fontFamily: item.id })}
                  >
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Channel Navigation Arrow Direction */}
            <div className="config-card">
              <label className="config-label">Channel Switch Arrow Keys (Live TV)</label>
              <p style={{ fontSize: '13px', color: '#64748b', marginBottom: '12px' }}>
                Which arrow keys change channels when watching Live TV or Favourites.
              </p>
              <div className="preset-button-group">
                {[
                  { id: 'horizontal', label: '← → Left / Right arrows' },
                  { id: 'vertical',   label: '↑ ↓ Up / Down arrows' },
                  { id: 'both',       label: '↑ ↓ ← → All four arrows' },
                ].map((item) => (
                  <button
                    key={item.id}
                    className={`preset-btn focusable ${uiConfig.channelSwitchArrows === item.id ? 'active' : ''}`}
                    onClick={() => onUpdateUiConfig({ ...uiConfig, channelSwitchArrows: item.id })}
                  >
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Stream Startup Mode */}
            <div className="config-card">
              <label className="config-label">Stream Startup Mode (Live TV)</label>
              <p style={{ fontSize: '13px', color: '#64748b', marginBottom: '12px' }}>
                Trade off between how quickly channels start vs. how smooth/stable the stream is.
              </p>
              <div className="preset-button-group">
                {[
                  { id: 'fast',   label: '⚡ Fast Start — plays in 1–3s, may stutter on slow servers' },
                  { id: 'smooth', label: '🔄 Smooth — buffers more first, fewer stutters' },
                ].map((item) => (
                  <button
                    key={item.id}
                    className={`preset-btn focusable ${(uiConfig.streamStartMode || 'fast') === item.id ? 'active' : ''}`}
                    onClick={() => onUpdateUiConfig({ ...uiConfig, streamStartMode: item.id })}
                  >
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Live Preview Box */}
            <div className="config-preview-box">
              <span style={{ fontSize: '12px', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                Live Preview
              </span>
              <h4 style={{ margin: '6px 0', fontSize: '18px' }}>BBC One HD • Live TV Channel</h4>
              <p style={{ margin: 0, fontSize: '14px', color: '#94a3b8' }}>
                1920x1080 60FPS • English [Stereo / 5.1 Surround]
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
