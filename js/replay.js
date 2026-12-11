// Converts a CodinGame Hypersonic replay (the JSON returned by
// gameResultRemoteService/findByGameId) into the per-turn inputs the bots
// receive: grid rows + entities, plus each player's output for that turn.
(function (root) {
    'use strict';

    const WIDTH = 13;
    const HEIGHT = 11;
    const BASE_RANGE = 3;
    // Names shown instead of the CodinGame account a replay was played with
    const NAME_ALIASES = { Di_Test: 'Di_Masta' };
    const aliasName = (name) => NAME_ALIASES[name] || name;
    // a replay title ("A vs B (id)") with the aliases applied
    const aliasText = (text) => String(text).replace(/[^\s()]+/g, aliasName);

    // Dynamic part of a keyframe view, starting at line index i.
    function parseState(lines, i, playerCount) {
        const ints = (line) => line.trim().split(/\s+/).map(Number);
        const players = [];
        for (let p = 0; p < playerCount; ++p) {
            const f = lines[i++].trim().split(/\s+/);
            players.push({ x: +f[0], y: +f[1], alive: f[4] === '1', bombsLeft: +f[5] });
        }
        const bombs = [];
        const bombCount = +lines[i++];
        for (let k = 0; k < bombCount; ++k) {
            const f = ints(lines[i++]);
            bombs.push({ x: f[0], y: f[1], range: f[2], timer: f[3], id: f[4], owner: f[5] });
        }
        const groups = +lines[i++];                 // explosion groups (chains)
        for (let g = 0; g < groups; ++g) {
            i += 1 + +lines[i];
        }
        const destroyedCount = +lines[i++];
        const destroyed = [];
        for (let k = 0; k < destroyedCount; ++k) destroyed.push(+lines[i++]);
        const itemCount = +lines[i++];
        const items = [];
        for (let k = 0; k < itemCount; ++k) {
            const f = ints(lines[i++]);
            items.push({ x: f[0], y: f[1], type: f[2], id: f[3] });
        }
        return { players, bombs, destroyed, items };
    }

    function agentNames(replay) {
        return replay.agents.map((a) => {
            if (a.codingamer) return aliasName(a.codingamer.pseudo);
            if (a.arenaboss) return a.arenaboss.nickname;
            return `Player ${a.index}`;
        });
    }

    function convertReplay(replay) {
        const frames = replay.frames;
        const init = frames[0].view.split('\n');
        if (init[1] !== 'Hypersonic') throw new Error('Not a Hypersonic replay');
        const playerCount = +init[3].trim().split(/\s+/)[2];
        const boxCount = +init[4];
        const boxes = new Map();
        for (let k = 0; k < boxCount; ++k) {
            const [id, x, y, t] = init[5 + k].trim().split(/\s+/).map(Number);
            boxes.set(id, { x, y, t });
        }
        let i = 5 + boxCount + 1;
        let players = [];
        for (let p = 0; p < playerCount; ++p) {
            const f = init[i++].trim().split(/\s+/);
            players.push({ x: +f[0], y: +f[1], alive: true, bombsLeft: +f[5] });
        }
        const ranges = new Array(playerCount).fill(BASE_RANGE);
        let bombs = [];
        let items = [];

        const snapshot = (outputs) => {
            const grid = [];
            for (let y = 0; y < HEIGHT; ++y) {
                const row = [];
                for (let x = 0; x < WIDTH; ++x) row.push(x % 2 === 1 && y % 2 === 1 ? 'X' : '.');
                grid.push(row);
            }
            for (const { x, y, t } of boxes.values()) grid[y][x] = String(t);
            const entities = [];
            players.forEach((p, id) => {
                if (p.alive) entities.push([0, id, p.x, p.y, p.bombsLeft, ranges[id]]);
            });
            for (const b of bombs) entities.push([1, b.owner, b.x, b.y, b.timer, b.range]);
            for (const it of items) entities.push([2, 0, it.x, it.y, it.type, 0]);
            return { grid: grid.map((r) => r.join('')), entities, outputs };
        };

        const turns = [];
        let outputs = new Array(playerCount).fill(null);
        for (const fr of frames.slice(1)) {
            if ('stdout' in fr && fr.agentId >= 0) outputs[fr.agentId] = fr.stdout.trim();
            if (!fr.keyframe) continue;

            // the state before this turn's actions is the input of this turn
            turns.push(snapshot(outputs));
            outputs = new Array(playerCount).fill(null);

            const next = parseState(fr.view.split('\n'), 2, playerCount);
            for (const id of next.destroyed) boxes.delete(id);
            // range pick-ups: a range item (type 1) that vanished under a player
            const nextIds = new Set(next.items.map((it) => it.id));
            for (const it of items) {
                if (nextIds.has(it.id) || it.type !== 1) continue;
                next.players.forEach((p, id) => {
                    if (p.alive && p.x === it.x && p.y === it.y) ranges[id] += 1;
                });
            }
            bombs = next.bombs;
            items = next.items;
            players = next.players;
        }

        return { gameId: replay.gameId, names: agentNames(replay), turns };
    }

    // Accepts either a raw CodinGame replay or an already converted one.
    function toReplayData(json) {
        if (json && Array.isArray(json.turns)) return { ...json, names: (json.names || []).map(aliasName) };
        if (json && Array.isArray(json.frames)) return convertReplay(json);
        throw new Error('Unrecognized replay file');
    }

    const api = { convertReplay, toReplayData, aliasName, aliasText };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.HSReplay = api;
})(this);
