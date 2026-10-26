import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import http from 'http'
import https from 'https'
import urlModule from 'url'

// Vite plugin for automatic CORS bypass during PC browser development
function iptvCorsProxyPlugin() {
  return {
    name: 'iptv-cors-proxy',
    configureServer(server) {
      server.middlewares.use('/api-proxy', (req, res) => {
        const queryIndex = req.url.indexOf('?target=');
        if (queryIndex === -1) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: 'Missing target URL parameter' }));
          return;
        }

        const rawTarget = decodeURIComponent(req.url.slice(queryIndex + 8));
        try {
          const parsed = urlModule.parse(rawTarget);
          const client = parsed.protocol === 'https:' ? https : http;

          const options = {
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
            path: parsed.path,
            method: req.method,
            headers: {
              ...req.headers,
              host: parsed.host,
              'user-agent': req.headers['user-agent'] || 'VLC/3.0.18 LibVLC/3.0.18',
            },
          };

          const proxyReq = client.request(options, (proxyRes) => {
            // Forward headers and add CORS headers
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', '*');

            res.writeHead(proxyRes.statusCode, proxyRes.headers);
            proxyRes.pipe(res);
          });

          proxyReq.on('error', (err) => {
            console.error('Proxy forward error:', err.message);
            res.statusCode = 502;
            res.end(JSON.stringify({ error: `Proxy failed to connect to IPTV server: ${err.message}` }));
          });

          if (req.method === 'POST') {
            req.pipe(proxyReq);
          } else {
            proxyReq.end();
          }
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: e.message }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), iptvCorsProxyPlugin()],
  base: './', // Essential for webOS file:// app loading
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    cors: true,
  },
})
