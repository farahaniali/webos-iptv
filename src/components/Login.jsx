import React, { useState, useEffect } from 'react';
import { Tv, Key, User, Globe, AlertCircle, Loader2 } from 'lucide-react';
import { authenticate } from '../services/xtream';

export default function Login({ onLoginSuccess }) {
  const [serverUrl, setServerUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    // Load saved settings if any
    const saved = localStorage.getItem('iptv_credentials');
    if (saved) {
      try {
        const creds = JSON.parse(saved);
        setServerUrl(creds.serverUrl || '');
        setUsername(creds.username || '');
        setPassword(creds.password || '');
      } catch (e) {
        console.error(e);
      }
    }
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!serverUrl || !username || !password) {
      setError('Please fill in server URL, username, and password.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const data = await authenticate(serverUrl, username, password);
      // Save credentials for fast auto-login next time
      const creds = { serverUrl, username, password };
      localStorage.setItem('iptv_credentials', JSON.stringify(creds));
      onLoginSuccess(creds, data);
    } catch (err) {
      console.error('Login error:', err);
      setError(err.message || 'Failed to authenticate with Xtream Codes API.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-header">
          <div className="logo-icon-wrapper" style={{ padding: 0, background: 'transparent' }}>
            <img src="/largeIcon.png" alt="Stream IPTV" style={{ width: 72, height: 72, borderRadius: 16, boxShadow: '0 8px 28px rgba(56, 189, 248, 0.45)' }} />
          </div>
          <h1>webOS IPTV Player</h1>
          <p>Connect your Xtream Codes API provider</p>
        </div>

        {error && (
          <div className="login-error">
            <AlertCircle size={22} style={{ flexShrink: 0 }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span>{error}</span>
              <span style={{ fontSize: '12px', opacity: 0.85 }}>
                💡 <strong>How to verify:</strong> Open your browser to <code>{serverUrl || 'http://YOUR_SERVER:PORT'}/player_api.php?username={username || 'USER'}&password={password || 'PASS'}</code> directly in a new tab to verify your server is online and returning JSON.
              </span>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="login-form">
          <div className="form-group">
            <label>
              <Globe size={18} /> Server URL / Port
            </label>
            <input
              type="text"
              placeholder="http://example.com:8080"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              disabled={loading}
              autoComplete="off"
              required
            />
          </div>

          <div className="form-group">
            <label>
              <User size={18} /> Username
            </label>
            <input
              type="text"
              placeholder="Enter your username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={loading}
              autoComplete="off"
              required
            />
          </div>

          <div className="form-group">
            <label>
              <Key size={18} /> Password
            </label>
            <input
              type="password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={loading}
              autoComplete="off"
              required
            />
          </div>

          <button type="submit" className="login-submit-btn" disabled={loading}>
            {loading ? (
              <>
                <Loader2 size={20} className="spinner" />
                <span>Verifying & Loading Data...</span>
              </>
            ) : (
              <span>Connect & Sign In</span>
            )}
          </button>
        </form>

        <div className="login-footer-info">
          <span>Supported on LG webOS Smart TVs and modern web browsers</span>
        </div>
      </div>
    </div>
  );
}
