const http = require('http');
const fs = require('fs');
const path = require('path');

// Lightweight .env loader (no external dependencies)
function loadEnvFile() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile();

const PORT = parseInt(process.env.PORT || '3000', 10);
const ROOT_DIR = __dirname;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const REWRITES = {
  '/': '/index.html',
  '/spray-mop': '/index.html',
  '/about': '/about.html',
  '/contact': '/contact.html',
  '/privacy': '/privacy.html',
  '/shipping': '/shipping.html',
  '/refund': '/refund.html'
};

const API_ROUTES = {
  '/api/create-cod-order': require('./api/create-cod-order'),
  '/api/record-abandoned-lead': require('./api/record-abandoned-lead'),
  '/api/telegram-webhook': require('./api/telegram-webhook'),
  '/api/cron-daily-summary': require('./api/cron-daily-summary')
};

function enhanceResponse(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (obj) => {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
    }
    res.end(JSON.stringify(obj));
  };
  return res;
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(raw);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  if (API_ROUTES[pathname]) {
    enhanceResponse(res);
    req.body = await readRequestBody(req);
    try {
      await API_ROUTES[pathname](req, res);
    } catch (err) {
      console.error(`[Server] API error on ${pathname}:`, err);
      if (!res.headersSent) {
        res.status(500).json({ ok: false, error: 'Internal Server Error' });
      }
    }
    return;
  }

  const mappedPath = REWRITES[pathname] || pathname;
  const safePath = path.normalize(mappedPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(ROOT_DIR, safePath);

  if (!fullPath.startsWith(ROOT_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('404 Not Found');
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  fs.createReadStream(fullPath).pipe(res);
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Easy Home (ايزي هوم) server running at http://localhost:${PORT}`);
  });
}

module.exports = server;
