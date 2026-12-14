// Cloudflare Worker: relays CodinGame Hypersonic replays to the A* visualization and
// keeps the saved replays and the saved states (views of a replay's step, for the
// lessons) in a Cloudflare D1 database, shared by everyone who opens the site.
//
// CodinGame's (undocumented) replay endpoint sends no CORS headers and rejects requests
// that carry a foreign Origin, so the page cannot call it from the browser. This worker
// calls it server-side and returns the replay with CORS headers for the allowed origins.
//
//   GET  /replay/<gameId>   ->  the raw replay JSON (as returned by findByGameId),
//                               from the database when saved, else from CodinGame
//   GET  /replays           ->  [{id, title, turns, savedAt}]  the saved replays
//   POST /replays/<gameId>  ->  saves the replay in the database, answers its list entry
//   GET  /states            ->  [{id, savedAt, ...state}]  the saved states, newest first
//   POST /states            ->  saves the state in the JSON body, answers {id, savedAt, ...}
//   DELETE /states/<id>     ->  deletes a saved state
//   GET  /                  ->  {"ok":true, "database":true|false, "states":true}  (health check)
//
// The database is optional: bind a D1 database as `DB` (worker Settings -> Bindings) to
// enable /replays and /states. The tables are created on first use.
//
// Allowed origins: the GitHub Pages site plus localhost for local testing. Override with
// the ALLOWED_ORIGINS variable (comma separated) in the worker's settings if needed.

const CODINGAME_API = 'https://www.codingame.com/services/gameResultRemoteService/findByGameId';
const DEFAULT_ALLOWED_ORIGINS = ['https://dimasta.github.io'];
const LOCALHOST = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const CACHE_SECONDS = 7 * 24 * 3600;   // finished replays never change
const MAX_REPLAY_BYTES = 1900000;      // a D1 row holds at most 2 MB
const MAX_STATE_BYTES = 16384;         // a saved state is a few hundred bytes
const MAX_STATES = 1000;

const SCHEMA = `CREATE TABLE IF NOT EXISTS replays (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    turns INTEGER NOT NULL,
    saved_at TEXT NOT NULL,
    data TEXT NOT NULL
)`;
const STATES_SCHEMA = `CREATE TABLE IF NOT EXISTS states (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    saved_at TEXT NOT NULL,
    data TEXT NOT NULL
)`;

function allowedOrigin(request, env) {
    const origin = request.headers.get('Origin');
    if (!origin) return null;
    const list = env && env.ALLOWED_ORIGINS
        ? env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
        : DEFAULT_ALLOWED_ORIGINS;
    return list.includes(origin) || LOCALHOST.test(origin) ? origin : null;
}

function corsHeaders(origin) {
    const headers = {
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
    };
    if (origin) headers['Access-Control-Allow-Origin'] = origin;
    return headers;
}

function json(body, status, origin, extra = {}) {
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...corsHeaders(origin), ...extra },
    });
}

async function downloadReplay(gameId) {
    const response = await fetch(CODINGAME_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'hypersonic-replay-proxy' },
        body: JSON.stringify([Number(gameId), null]),
    });
    if (!response.ok) {
        return { status: 502, body: { error: `CodinGame answered HTTP ${response.status}` } };
    }
    const text = await response.text();
    if (!text.includes('"frames"')) {
        return { status: 404, body: { error: `No replay found for game ${gameId}` } };
    }
    return { status: 200, body: text };
}

/** The replay from Cloudflare's edge cache, else from CodinGame (and cached). */
async function cachedReplay(gameId, ctx) {
    // Cloudflare edge cache (absent when run outside Cloudflare, e.g. in tests)
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    const cacheKey = new Request(`https://replay-cache/${gameId}`);
    if (cache) {
        const cached = await cache.match(cacheKey);
        if (cached) return { status: 200, body: await cached.text(), source: 'HIT' };
    }
    const result = await downloadReplay(gameId);
    if (result.status === 200 && cache) {
        const toCache = new Response(result.body, {
            headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${CACHE_SECONDS}` },
        });
        ctx.waitUntil(cache.put(cacheKey, toCache));
    }
    return { ...result, source: 'MISS' };
}

/** Title and turn count of a raw replay; null when it is not a Hypersonic replay. */
function describeReplay(text, gameId) {
    let replay;
    try {
        replay = JSON.parse(text);
    } catch (err) {
        return null;
    }
    const frames = replay && replay.frames;
    if (!Array.isArray(frames) || !frames.length) return null;
    const head = String(frames[0].view || '').split('\n');
    if (head[1] !== 'Hypersonic') return null;
    const names = (replay.agents || []).map((a, i) => {
        if (a.codingamer && a.codingamer.pseudo) return a.codingamer.pseudo;
        if (a.arenaboss && a.arenaboss.nickname) return a.arenaboss.nickname;
        return `Player ${i}`;
    });
    const turns = frames.filter((f) => f.keyframe).length - 1;
    return { title: `${names.join(' vs ')} (${gameId})`, turns };
}

let schemaReady = null;
function database(env) {
    if (!env || !env.DB) return null;
    if (!schemaReady) {
        schemaReady = env.DB.prepare(SCHEMA).run()
            .then(() => env.DB.prepare(STATES_SCHEMA).run())
            .catch((err) => { schemaReady = null; throw err; });
    }
    return schemaReady.then(() => env.DB);
}

async function listReplays(db) {
    const { results } = await db.prepare(
        'SELECT id, title, turns, saved_at AS savedAt FROM replays ORDER BY saved_at').all();
    return results;
}

async function saveReplay(db, gameId, ctx) {
    const existing = await db.prepare('SELECT id, title, turns, saved_at AS savedAt FROM replays WHERE id = ?')
        .bind(gameId).first();
    if (existing) return { status: 200, body: existing };

    const result = await cachedReplay(gameId, ctx);
    if (result.status !== 200) return result;
    const info = describeReplay(result.body, gameId);
    if (!info) return { status: 422, body: { error: `Game ${gameId} is not a Hypersonic replay` } };
    if (result.body.length > MAX_REPLAY_BYTES) {
        return { status: 413, body: { error: `Replay ${gameId} is too large to save` } };
    }
    const savedAt = new Date().toISOString();
    await db.prepare('INSERT OR IGNORE INTO replays (id, title, turns, saved_at, data) VALUES (?, ?, ?, ?, ?)')
        .bind(gameId, info.title, info.turns, savedAt, result.body).run();
    return { status: 201, body: { id: gameId, title: info.title, turns: info.turns, savedAt } };
}

// ---------------------------------------------------------------- saved states

const stateEntry = (row) => ({ ...JSON.parse(row.data), id: row.id, savedAt: row.saved_at });

async function listStates(db) {
    const { results } = await db.prepare('SELECT id, saved_at, data FROM states ORDER BY id DESC').all();
    return results.map(stateEntry);
}

/** Checks a state sent by the page: replay id, player, step and view (other fields dropped). */
function validState(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const int = (v) => Number.isInteger(v) && v >= 0 && v < 100000;
    if (!/^\d{1,12}$/.test(String(body.replay))) return null;
    if (![body.player, body.turn, body.run, body.iter].every(int)) return null;
    if (body.step !== undefined && body.step !== null && !int(body.step)) return null;
    const view = body.view && typeof body.view === 'object' && !Array.isArray(body.view) ? body.view : {};
    return {
        replay: String(body.replay),
        player: body.player,
        turn: body.turn,
        run: body.run,
        iter: body.iter,
        ...(int(body.step) ? { step: body.step } : {}),
        view,
        overlays: body.overlays !== false,
    };
}

async function saveState(db, request) {
    const text = await request.text();
    if (text.length > MAX_STATE_BYTES) return { status: 413, body: { error: 'The state is too large' } };
    let state;
    try {
        state = validState(JSON.parse(text));
    } catch (err) {
        state = null;
    }
    if (!state) return { status: 400, body: { error: 'Not a valid state' } };
    const { count } = await db.prepare('SELECT COUNT(*) AS count FROM states').first();
    if (count >= MAX_STATES) return { status: 507, body: { error: `At most ${MAX_STATES} states can be saved` } };
    const savedAt = new Date().toISOString();
    const row = await db.prepare('INSERT INTO states (saved_at, data) VALUES (?, ?) RETURNING id, saved_at, data')
        .bind(savedAt, JSON.stringify(state)).first();
    return { status: 201, body: stateEntry(row) };
}

async function handle(request, env, ctx, origin) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'GET' && (path === '/' || path === '/ping')) {
        return json({ ok: true, database: !!(env && env.DB), states: true }, 200, origin);
    }

    const replay = /^\/replay\/(\d{1,12})$/.exec(path);
    if (replay && request.method === 'GET') {
        const gameId = replay[1];
        const dbReady = database(env);
        if (dbReady) {
            const row = await (await dbReady).prepare('SELECT data FROM replays WHERE id = ?').bind(gameId).first();
            if (row) return json(row.data, 200, origin, { 'X-Cache': 'DB' });
        }
        let result;
        try {
            result = await cachedReplay(gameId, ctx);
        } catch (err) {
            return json({ error: `Could not reach CodinGame: ${err.message}` }, 502, origin);
        }
        return json(result.body, result.status, origin, { 'X-Cache': result.source });
    }

    if (path === '/replays' || /^\/replays\/\d{1,12}$/.test(path)) {
        const dbReady = database(env);
        if (!dbReady) return json({ error: 'No database is connected to the worker' }, 501, origin);
        const db = await dbReady;
        if (path === '/replays' && request.method === 'GET') {
            return json(await listReplays(db), 200, origin, { 'Cache-Control': 'no-store' });
        }
        if (path !== '/replays' && request.method === 'POST') {
            // saving is open to the site's visitors only (browsers send the Origin header)
            if (!origin) return json({ error: 'Saving is allowed only from the lesson site' }, 403, origin);
            let result;
            try {
                result = await saveReplay(db, path.split('/').pop(), ctx);
            } catch (err) {
                return json({ error: `Could not save the replay: ${err.message}` }, 502, origin);
            }
            return json(result.body, result.status, origin);
        }
        return json({ error: 'Method not allowed' }, 405, origin);
    }

    const stateId = /^\/states\/(\d{1,12})$/.exec(path);
    if (path === '/states' || stateId) {
        const dbReady = database(env);
        if (!dbReady) return json({ error: 'No database is connected to the worker' }, 501, origin);
        const db = await dbReady;
        if (path === '/states' && request.method === 'GET') {
            return json(await listStates(db), 200, origin, { 'Cache-Control': 'no-store' });
        }
        // changes are open to the site's visitors only (browsers send the Origin header)
        if (request.method !== 'GET' && !origin) {
            return json({ error: 'Saving is allowed only from the lesson site' }, 403, origin);
        }
        if (path === '/states' && request.method === 'POST') {
            const result = await saveState(db, request);
            return json(result.body, result.status, origin);
        }
        if (stateId && request.method === 'DELETE') {
            await db.prepare('DELETE FROM states WHERE id = ?').bind(Number(stateId[1])).run();
            return json({ deleted: Number(stateId[1]) }, 200, origin);
        }
        return json({ error: 'Method not allowed' }, 405, origin);
    }

    return json({ error: 'Use /replay/<gameId>, /replays or /states' }, 404, origin);
}

export default {
    async fetch(request, env, ctx) {
        const origin = allowedOrigin(request, env);
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: corsHeaders(origin) });
        }
        try {
            return await handle(request, env, ctx, origin);
        } catch (err) {
            return json({ error: `Worker error: ${err.message}` }, 500, origin);
        }
    },
};
