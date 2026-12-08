// Cloudflare Worker: relays CodinGame Hypersonic replays to the A* visualization.
//
// CodinGame's (undocumented) replay endpoint sends no CORS headers and rejects requests
// that carry a foreign Origin, so the page cannot call it from the browser. This worker
// calls it server-side and returns the replay with CORS headers for the allowed origins.
//
//   GET /replay/<gameId>  ->  the raw replay JSON (as returned by findByGameId)
//   GET /                 ->  {"ok":true}  (health check)
//
// Allowed origins: the GitHub Pages site plus localhost for local testing. Override with
// the ALLOWED_ORIGINS variable (comma separated) in the worker's settings if needed.

const CODINGAME_API = 'https://www.codingame.com/services/gameResultRemoteService/findByGameId';
const DEFAULT_ALLOWED_ORIGINS = ['https://dimasta.github.io'];
const LOCALHOST = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const CACHE_SECONDS = 7 * 24 * 3600;   // finished replays never change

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
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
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

export default {
    async fetch(request, env, ctx) {
        const origin = allowedOrigin(request, env);
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: corsHeaders(origin) });
        }
        if (request.method !== 'GET') {
            return json({ error: 'Method not allowed' }, 405, origin);
        }

        const url = new URL(request.url);
        if (url.pathname === '/' || url.pathname === '/ping') {
            return json({ ok: true }, 200, origin);
        }
        const match = /^\/replay\/(\d{1,12})$/.exec(url.pathname);
        if (!match) {
            return json({ error: 'Use /replay/<gameId>' }, 404, origin);
        }
        const gameId = match[1];

        // Cloudflare edge cache (absent when run outside Cloudflare, e.g. in tests)
        const cache = typeof caches !== 'undefined' ? caches.default : null;
        const cacheKey = new Request(`https://replay-cache/${gameId}`);
        if (cache) {
            const cached = await cache.match(cacheKey);
            if (cached) return json(await cached.text(), 200, origin, { 'X-Cache': 'HIT' });
        }

        let result;
        try {
            result = await downloadReplay(gameId);
        } catch (err) {
            return json({ error: `Could not reach CodinGame: ${err.message}` }, 502, origin);
        }
        if (result.status === 200 && cache) {
            const toCache = new Response(result.body, {
                headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${CACHE_SECONDS}` },
            });
            ctx.waitUntil(cache.put(cacheKey, toCache));
        }
        return json(result.body, result.status, origin, { 'X-Cache': 'MISS' });
    },
};
