import { createServer } from 'node:http';
import { createReadStream, mkdirSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const publicRoot = resolve(root, 'public');
const profiles = ['Mayank', 'Siyue'];
const reactions = ['❤️', '😂', '😮', '😢', '👏'];
const roomId = 'shared-watch-room';
const presenceLimit = 8500;
const suppliedMovie = process.env.WATCH_MOVIE_URL ? new URL(process.env.WATCH_MOVIE_URL) : null;
if (suppliedMovie && (suppliedMovie.protocol !== 'https:' || suppliedMovie.username || suppliedMovie.password)) {
  throw new Error('WATCH_MOVIE_URL must be a direct HTTPS URL.');
}
const chineseSubtitleFiles = new Map([
  ['coffee-table', '/assets/coffee-table.zh-CN.vtt'],
  ['coffee-table-r2', '/assets/coffee-table.cowave.zh-CN.vtt']
]);
const movie = {
  id: suppliedMovie ? suppliedMovie.origin + suppliedMovie.pathname : 'frontier',
  url: suppliedMovie?.href || '/assets/frontier.mp4',
  title: suppliedMovie ? process.env.WATCH_MOVIE_TITLE || '' : '',
  demo: !suppliedMovie,
  chineseSubtitles: suppliedMovie ? chineseSubtitleFiles.get(process.env.WATCH_MOVIE_CHINESE_SUBTITLES) ?? null : null
};
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ROOM_TOKEN } = process.env;
const supabaseCredentials = [SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ROOM_TOKEN].filter(Boolean).length;
if (supabaseCredentials !== Number(Boolean(SUPABASE_URL))) {
  throw new Error('Set SUPABASE_URL with exactly one Supabase credential.');
}

function localStore() {
  mkdirSync(resolve(root, '.watch-data'), { recursive: true });
  const db = new DatabaseSync(resolve(root, '.watch-data', 'rooms.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY, revision INTEGER, state TEXT)');
  const read = db.prepare('SELECT revision, state FROM rooms WHERE code = ?');
  const insert = db.prepare('INSERT OR IGNORE INTO rooms VALUES (?, 0, ?)');
  const update = db.prepare('UPDATE rooms SET revision = revision + 1, state = ? WHERE code = ? AND revision = ?');
  return {
    get(code) {
      const row = read.get(code);
      return row && { revision: row.revision, state: JSON.parse(row.state) };
    },
    create(code, state) { return Boolean(insert.run(code, JSON.stringify(state)).changes); },
    save(code, revision, state) { return Boolean(update.run(JSON.stringify(state), code, revision).changes); }
  };
}

function supabaseStore() {
  const endpoint = new URL(SUPABASE_ROOM_TOKEN ? '/functions/v1/watch-room-store' : '/rest/v1/watch_rooms', SUPABASE_URL);
  const authorization = SUPABASE_ROOM_TOKEN
    ? { Authorization: 'Bearer ' + SUPABASE_ROOM_TOKEN }
    : { apikey: SUPABASE_SERVICE_ROLE_KEY };
  if (!SUPABASE_ROOM_TOKEN && !SUPABASE_SERVICE_ROLE_KEY.startsWith('sb_secret_')) {
    authorization.Authorization = 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY;
  }
  async function query(method, params, data, prefer) {
    const url = new URL(endpoint);
    url.search = new URLSearchParams(params);
    const response = await fetch(url, {
      method,
      headers: { ...authorization, 'Content-Type': 'application/json', Prefer: prefer },
      body: data && JSON.stringify(data),
      signal: AbortSignal.timeout(5000)
    });
    if (response.status === 409 && method === 'POST') return [];
    if (!response.ok) throw new Error('Supabase request failed (' + response.status + ')');
    return response.json();
  }
  return {
    async get(code) { return (await query('GET', { code: 'eq.' + code, select: 'revision,state' }))[0]; },
    async create(code, state) { return Boolean((await query('POST', {}, { code, state }, 'return=representation')).length); },
    async save(code, revision, state) {
      return Boolean((await query('PATCH', { code: 'eq.' + code, revision: 'eq.' + revision },
        { revision: revision + 1, state }, 'return=representation')).length);
    }
  };
}

const store = SUPABASE_URL ? supabaseStore() : localStore();
const liveClients = new Map();
let latestRoom;

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function body(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 12_000) throw Object.assign(new Error('bad_input'), { status: 413 });
  }
  try { return JSON.parse(data); } catch { return null; }
}

function snapshot(state, token, revision, receivedAt) {
  const now = Date.now();
  return {
    token, now, receivedAt, revision, movie, playback: state.playback, messages: state.messages, reactions: state.reactions,
    members: Object.fromEntries(profiles.map(name => [name, Boolean(state.members[name] && now - state.members[name].seen < presenceLimit)]))
  };
}

function startingPlayback(now) {
  return { position: 0, playing: false, at: now, seek: 0 };
}

function pushSnapshot(res, member, room) {
  if (res.destroyed || res.writableEnded) return;
  if (room.state.members[member.profile]?.token !== member.token || res.writableLength > 512 * 1024) {
    res.end();
    return;
  }
  res.write('data: ' + JSON.stringify(snapshot(room.state, member.token, room.revision)) + '\n\n');
}

function publish(state, revision) {
  if (latestRoom && revision <= latestRoom.revision) return;
  latestRoom = { state, revision };
  for (const [res, member] of liveClients) pushSnapshot(res, member, latestRoom);
}

async function stream(res, profile, token) {
  const stored = await store.get(roomId);
  const room = latestRoom && latestRoom.revision > (stored?.revision ?? -1) ? latestRoom : stored;
  if (res.destroyed) return;
  if (!token || room?.state.members[profile]?.token !== token) return send(res, 403, { error: 'seat_taken' });
  if (room.state.movieId !== movie.id) return send(res, 409, { error: 'bad_input' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no'
  });
  const member = { profile, token };
  liveClients.set(res, member);
  const heartbeat = setInterval(() => {
    if (res.writableLength > 512 * 1024) res.end();
    else res.write(': heartbeat\n\n');
  }, 8000);
  res.on('close', () => {
    clearInterval(heartbeat);
    liveClients.delete(res);
  });
  pushSnapshot(res, member, room);
}

async function api(req, res, path) {
  const receivedAt = Date.now();
  if (path !== '/api/watch' && path !== '/api/watch/stream') return send(res, 404, { error: 'missing' });
  if (req.method !== 'POST') return send(res, 405, { error: 'bad_input' });
  const input = await body(req);
  if (!input || !profiles.includes(input.profile)) return send(res, 400, { error: 'bad_input' });
  const { profile, token, action } = input;
  if (path === '/api/watch/stream') return stream(res, profile, token);

  for (let attempt = 0; attempt < 8; attempt++) {
    const room = await store.get(roomId);
    const now = Date.now();
    if (!room) {
      if (action !== 'join') return send(res, 403, { error: 'seat_taken' });
      const key = randomUUID();
      const state = {
        members: { [profile]: { token: key, seen: now } }, movieId: movie.id,
        playback: startingPlayback(now), messages: [], reactions: []
      };
      if (await store.create(roomId, state)) {
        publish(state, 0);
        return send(res, 200, snapshot(state, key, 0, receivedAt));
      }
      continue;
    }

    const { state, revision } = room;
    const member = state.members[profile];
    let key = token;
    if (!member || !key || member.token !== key) {
      if (action !== 'join' || (member && now - member.seen < presenceLimit)) {
        return send(res, 403, { error: 'seat_taken' });
      }
      key = randomUUID();
      state.members[profile] = { token: key, seen: now };
    }
    if (state.movieId !== movie.id) {
      state.movieId = movie.id;
      state.playback = startingPlayback(now);
      state.reactions = [];
    } else if (action === 'poll' && now - member.seen < 3000) {
      return send(res, 200, snapshot(state, key, revision, receivedAt));
    }
    state.members[profile].seen = now;

    switch (action) {
      case 'leave':
        state.members[profile].seen = 0;
        break;
      case 'playback':
        if (input.movieId !== movie.id || !validPosition(input.position) || typeof input.playing !== 'boolean') {
          return send(res, 409, { error: 'bad_input' });
        }
        state.playback = {
          position: input.position, playing: input.playing, at: now,
          seek: (state.playback.seek ?? 0) + (input.jump === true ? 1 : 0)
        };
        break;
      case 'chat':
      case 'reaction': {
        const text = typeof input.text === 'string' ? input.text.trim() : '';
        const isReaction = action === 'reaction';
        if (!text || text.length > 500 || (isReaction &&
            (!reactions.includes(text) || input.movieId !== movie.id || !validPosition(input.position)))) {
          return send(res, 400, { error: 'bad_input' });
        }
        const entries = isReaction ? state.reactions : state.messages;
        const recent = entries.findLast(entry => entry.profile === profile);
        if (recent && now - recent.at < 220) return send(res, 429, { error: 'slow_down' });
        const entry = { id: randomUUID(), at: now, profile, text };
        if (isReaction) {
          entry.position = input.position;
          state.reactions = [...entries.slice(-499), entry];
        } else {
          state.messages = [...entries.slice(-99), entry];
        }
        break;
      }
      case 'poll':
      case 'join':
        break;
      default:
        return send(res, 400, { error: 'bad_input' });
    }
    if (await store.save(roomId, revision, state)) {
      publish(state, revision + 1);
      return send(res, 200, snapshot(state, key, revision + 1, receivedAt));
    }
  }
  send(res, 503, { error: 'offline' });
}

function validPosition(position) {
  return Number.isFinite(position) && position >= 0 && position <= 86400;
}

const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.vtt': 'text/vtt; charset=utf-8', '.webp': 'image/webp', '.mp4': 'video/mp4', '.woff2': 'font/woff2' };

async function serve(req, res, path) {
  const file = resolve(publicRoot, '.' + (path === '/' ? '/index.html' : path));
  if (!file.startsWith(publicRoot + sep) || !mime[extname(file)]) return send(res, 404, { error: 'missing' });
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return send(res, 404, { error: 'missing' });
  const size = info.size;
  const headers = {
    'Content-Type': mime[extname(file)], 'Accept-Ranges': 'bytes',
    'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=3600' : 'no-cache'
  };
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    start = match?.[1] ? Number(match[1]) : Math.max(0, size - Number(match?.[2]));
    end = match?.[1] && match[2] ? Math.min(Number(match[2]), end) : end;
    if (!match || (!match[1] && !match[2]) || start > end || start < 0) {
      res.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + size });
      return res.end();
    }
    status = 206;
    headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  }
  res.writeHead(status, { ...headers, 'Content-Length': end - start + 1 });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
}

createServer(async (req, res) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (path.startsWith('/api/')) await api(req, res, path);
    else if (req.method === 'GET' || req.method === 'HEAD') await serve(req, res, path);
    else send(res, 405, { error: 'bad_input' });
  } catch (error) {
    if (!error.status) console.error(error.message);
    if (!res.headersSent) send(res, error.status || 503, { error: error.status ? error.message : 'offline' });
    else res.destroy();
  }
}).listen(Number(process.env.PORT || 3000), '0.0.0.0');
