(function () {
    'use strict';

    const { HEIGHT, WIDTH, FLAG_VISITED, FLAG_FRONTIER, FLAG_PATH } = HSCore;

    const DEFAULT_REPLAY = '938969221';

    // Layout taken from the referee (Board.Draw): cell (x, y) is drawn at 700 + 90x, 43 + 90y.
    const BOARD_X = 700;
    const BOARD_Y = 43;
    const CELL = 90;
    const PANEL_WIDTH = 640;
    const PANEL_COLOR = '#272e3a';

    const FLAG_COLORS = {
        [FLAG_VISITED]: 'rgba(52, 132, 255, 0.55)',
        [FLAG_FRONTIER]: 'rgba(255, 196, 0, 0.6)',
        [FLAG_PATH]: 'rgba(40, 210, 80, 0.65)',
    };
    const TARGET_COLOR = 'rgba(235, 40, 40, 0.65)';
    // Opaque versions of the flag colours for the search tree and the frontier
    const NODE_COLORS = {
        [FLAG_VISITED]: '#3484ff',
        [FLAG_FRONTIER]: '#ffc400',
        [FLAG_PATH]: '#28d250',
    };
    const TARGET_RING = '#ff3030';
    const FONT = 'Arial, Helvetica, sans-serif';
    const HOVER_COLOR = '#ff2020';   // Manhattan line and the hovered row / column indices
    const H_COLOR = '#ff3b3b';       // the heuristic h on the cells
    const BOX_LINE_COLOR = '#d08c45';    // dashed lines from the target to its boxes: crate brown
    const FRONTIER_F_COLOR = '#6a1b9a';     // priority f in the frontier (on the yellow entries)
    const FRONTIER_F_HEAD = '#d6a6f0';      // its column heading
    const CELL_INDEX_COLOR = '#b4b8be';  // cell indices: a brighter grey of the floor tiles
    const PLAYER_COLORS = ['#ff9a1f', '#ff2d6a', '#3fd3ff', '#9bff3f'];
    // img/PlayerFacings.png: the CodinGame viewer's idle robots, a row per player and a
    // column per facing (front = down, back = up, left, right), each FACING_W x FACING_H.
    // Drawn centred in the player's cell, FACING_SIZE pixels high, so it stays in the cell.
    const FACINGS = { DOWN: 0, UP: 1, LEFT: 2, RIGHT: 3 };
    const FACING_W = 132;
    const FACING_H = 133;
    const FACING_SIZE = 86;

    const canvas = document.getElementById('view');
    const ctx = canvas.getContext('2d');
    const stage = document.getElementById('stage');

    const images = {};
    let replay = null;
    let replayId = null;   // CodinGame game id of the loaded replay
    let facings = [];      // facings[turn][player]: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT'
    // Replay lists: bundled with the page (data/index.json) and saved in the worker's database
    const replayLists = { bundled: [], bundledLoaded: false, saved: [], database: false };
    let myId = 0;          // the player whose bot logic is visualized
    const turnCache = new Map();
    const state = { turn: 0, run: 0, iter: 0, step: 0 };
    const view = { snapshot: null, target: null };

    // ---------------------------------------------------------------- loading
    function loadImage(name) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => { images[name] = img; resolve(); };
            img.onerror = reject;
            img.src = `img/${name}.png`;
        });
    }

    async function init() {
        fitStage();
        window.addEventListener('resize', fitStage);

        const params = new URLSearchParams(location.search);
        const id = params.get('replay') || DEFAULT_REPLAY;
        // a link names its algorithm (none: A*); without a link the last one used
        if (params.has('replay') || params.has('algo')) viewOptions.algo = ALGOS[params.get('algo')] ? params.get('algo') : 'astar';
        const names = ['background', 'Wall', 'Box', 'bombExtra', 'bombRange',
            'Bomb1', 'Bomb2', 'Bomb3', 'Bomb4', 'PlayerFacings'];
        // the saved replays come from the worker: listed when they arrive, the page does not wait
        const savedList = fetchSavedReplays();
        const [index] = await Promise.all([
            fetchJson('data/index.json').catch(() => null),
            ...names.map(loadImage),
        ]);
        replayLists.bundled = index || [];
        replayLists.bundledLoaded = !!index;

        let result = null;
        let loadError = null;
        try {
            result = await fetchReplayData(id);
        } catch (err) {
            loadError = err;
            result = await fetchReplayData(DEFAULT_REPLAY);
        }
        const loadedId = loadError ? DEFAULT_REPLAY : id;
        setReplay(result.data, loadedId, loadError ? 0 : Number(params.get('player')) || 0);
        showReplayInList(loadedId);
        if (!loadError) readHash();
        bindControls();
        render();
        if (loadError) {
            showLoadError(id, loadError);
            toggleMenu(true);
        }
        syncStates();
        const saved = await savedList;
        replayLists.database = !!saved;
        replayLists.saved = saved || [];
        showReplayInList(replayId);
    }

    async function fetchJson(url) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
        return response.json();
    }

    // Which way each player faces on each turn: the way of its last move, as the referee
    // does (everyone starts facing down). Taken from the positions, so the converted
    // replays need no extra field.
    function computeFacings(data) {
        const dir = [];
        let prev = [];
        return data.turns.map((turn) => {
            const pos = [];
            for (const [type, owner, x, y] of turn.entities) {
                if (type !== 0) continue;
                pos[owner] = [x, y];
                const was = prev[owner];
                if (!dir[owner]) dir[owner] = 'DOWN';
                if (!was) continue;
                if (x > was[0]) dir[owner] = 'RIGHT';
                else if (x < was[0]) dir[owner] = 'LEFT';
                else if (y > was[1]) dir[owner] = 'DOWN';
                else if (y < was[1]) dir[owner] = 'UP';
            }
            prev = pos;
            return dir.slice();
        });
    }

    // Switches to another replay (already converted) and starts from its first step.
    function setReplay(data, id, player) {
        replay = data;
        replayId = id;
        facings = computeFacings(data);
        myId = Math.min(Math.max(0, player), data.names.length - 1);
        clearCaches();
        setRun(0, 0, false);
        fillPlayerSelect();
    }

    function fitStage() {
        const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
        stage.style.transform = `scale(${scale}) translate(-50%, -50%)`;
    }

    // ---------------------------------------------------------------- model
    function turnInfo(t) {
        if (!turnCache.has(t)) {
            turnCache.set(t, HSCore.analyzeTurn(replay.turns[t], myId));
        }
        return turnCache.get(t);
    }

    // A* searches of a turn are numbered from 1; search 0 is the turn before any search
    // (the board only, no target), so every turn starts with its plain state.
    const runCount = (t) => turnInfo(t).runs.length;
    const runOf = (t, r) => (r > 0 ? turnInfo(t).runs[r - 1] || null : null);
    const lastTurn = () => replay.turns.length - 1;

    // Algorithms (F1, F2, …), the steps towards A*: each one searches the targets the bot's
    // A* searches, so the turns and their searches stay the same; only the search differs.
    //   astar (F1): the bot's A*, with all its data
    //   bfs   (F2): breadth-first search, the frontier is a simple queue, only visited flags
    const ALGOS = {
        astar: { key: 'F1', name: 'A*', title: 'A* – the lesson bot' },
        bfs: { key: 'F2', name: 'BFS', title: 'BFS – the frontier is a simple queue' },
    };
    const isBfs = () => viewOptions.algo === 'bfs';
    const algoName = () => (ALGOS[viewOptions.algo] || ALGOS.astar).name;
    // the frontier's visibility is kept apart for BFS (hidden on every switch to it)
    const frontierOn = () => (isBfs() ? viewOptions.bfsFrontier : viewOptions.frontier);
    const bfsCache = new Map();   // "turn-search" -> iterations of the BFS
    function lastIter(t, r) {
        const run = runOf(t, r);
        if (!run) return 0;
        if (!isBfs()) return run.iterations;
        const key = `${t}-${r}`;
        if (!bfsCache.has(key)) {
            if (bfsCache.size > 2000) bfsCache.clear();
            const info = turnInfo(t);
            bfsCache.set(key, HSCore.bfs(info.chars, info.player, run.target).iterations);
        }
        return bfsCache.get(key);
    }

    // Every line the search executes is a step (state.step); state.iter follows it as the
    // number of pops done. The pseudo-code view stops at every line, the search-tree view
    // only at the key steps (keys: a push, a pop, a neighbour looked at, then turned down or
    // pushed, …), so it goes neighbour by neighbour.
    const codeMode = () => viewOptions.panel === 'code';
    const usesSteps = () => true;
    const keyStepsOnly = () => !codeMode();
    const debugCache = new Map();   // "turn-search" -> { total steps, step of each while check }
    function debugRun(t, r) {
        const run = runOf(t, r);
        if (!run) return null;
        const key = `${viewOptions.algo}-${t}-${r}`;
        if (!debugCache.has(key)) {
            if (debugCache.size > 300) debugCache.clear();
            const info = turnInfo(t);
            const full = (isBfs() ? HSCore.bfsDebug : HSCore.aStarDebug)(info.chars, info.player, run.target);
            debugCache.set(key, { total: full.total, iterStarts: full.iterStarts, keys: full.keys || null });
        }
        return debugCache.get(key);
    }
    const lastStep = (t, r) => { const d = debugRun(t, r); return d ? d.total - 1 : 0; };
    // pops done after step s
    function iterOfStep(t, r, s) {
        const d = debugRun(t, r);
        if (!d) return 0;
        let k = 0;
        while (k < d.iterStarts.length && d.iterStarts[k] < s) ++k;
        return Math.min(k, lastIter(t, r));
    }
    // the while check before pop k + 1 (the state tree mode shows for iteration k)
    function stepOfIter(t, r, k) {
        const d = debugRun(t, r);
        if (!d) return 0;
        return k < lastIter(t, r) ? d.iterStarts[k] : d.total - 1;
    }
    const syncIter = () => { if (usesSteps()) state.iter = iterOfStep(state.turn, state.run, state.step); };

    function clearCaches() {
        turnCache.clear();
        debugCache.clear();
        bfsCache.clear();
    }

    // start (or the end, finished) of search r of turn t
    function setRun(t, r, atEnd) {
        state.turn = t;
        state.run = r;
        state.iter = atEnd ? lastIter(t, r) : 0;
        state.step = atEnd ? lastStep(t, r) : 0;
    }

    function goNextRun() {
        if (state.run < runCount(state.turn)) setRun(state.turn, state.run + 1, false);
        else if (state.turn < lastTurn()) setRun(state.turn + 1, 0, false);
    }

    function goPrevRunEnd() {
        if (state.run > 0) setRun(state.turn, state.run - 1, true);
        else if (state.turn > 0) setRun(state.turn - 1, runCount(state.turn - 1), true);
    }

    // next A* iteration; in pseudo-code mode the next while check
    function nextIter() {
        if (usesSteps()) {
            const d = debugRun(state.turn, state.run);
            const next = d ? d.iterStarts.find((s) => s > state.step) : undefined;
            if (next !== undefined) state.step = next;
            else if (d && state.step < d.total - 1) state.step = d.total - 1;
            else { goNextRun(); return; }
            syncIter();
            return;
        }
        if (state.iter < lastIter(state.turn, state.run)) { state.iter++; return; }
        goNextRun();
    }

    function prevIter() {
        if (usesSteps()) {
            const d = debugRun(state.turn, state.run);
            if (!d || state.step === 0) { goPrevRunEnd(); return; }
            let prev = 0;
            for (const s of d.iterStarts) if (s < state.step) prev = s;
            state.step = prev;
            syncIter();
            return;
        }
        if (state.iter > 0) { state.iter--; return; }
        goPrevRunEnd();
    }

    // next / previous pseudo-code line (BFS search-tree view: key step)
    function nextStep() {
        const last = lastStep(state.turn, state.run);
        if (state.step < last) {
            const d = keyStepsOnly() ? debugRun(state.turn, state.run) : null;
            let s = state.step + 1;
            if (d && d.keys) while (s < last && !d.keys[s]) ++s;
            state.step = s;
            syncIter();
            return;
        }
        goNextRun();
    }

    function prevStep() {
        if (state.step > 0) {
            const d = keyStepsOnly() ? debugRun(state.turn, state.run) : null;
            let s = state.step - 1;
            if (d && d.keys) while (s > 0 && !d.keys[s]) --s;
            state.step = s;
            syncIter();
            return;
        }
        goPrevRunEnd();
    }

    function nextRun() {
        goNextRun();
    }

    function prevRun() {
        if (usesSteps() ? state.step > 0 : state.iter > 0) { state.iter = 0; state.step = 0; return; }
        if (state.run > 0) setRun(state.turn, state.run - 1, false);
        else if (state.turn > 0) setRun(state.turn - 1, runCount(state.turn - 1), false);
    }

    function nextTurn() {
        if (state.turn < lastTurn()) setRun(state.turn + 1, 0, false);
    }

    function prevTurn() {
        if (state.turn > 0) setRun(state.turn - 1, 0, false);
    }

    // F1, F2, …: the algorithm shown; the search on screen starts again from its beginning
    // (also when it is the algorithm already shown). Switching to BFS hides its frontier.
    function setAlgo(algo) {
        if (!ALGOS[algo]) return;
        stop();
        if (algo === 'bfs' && viewOptions.algo !== 'bfs') viewOptions.bfsFrontier = false;
        viewOptions.algo = algo;
        state.iter = 0;
        state.step = 0;
        flights = [];
        flyPrev = null;
        if (hover && hover.fromPanel) hover = null;
        storeViewOptions();
        syncViewInputs();
        render();
        showToast(`${ALGOS[algo].key}: ${ALGOS[algo].title}`);
    }

    function toggleFrontier() {
        setViewOption(isBfs() ? 'bfsFrontier' : 'frontier', !frontierOn());
    }

    // Search tree <-> pseudo code, staying at the same point of the search
    function setPanel(mode) {
        if (mode === viewOptions.panel) return;
        if (isBfs()) { setViewOption('panel', mode); return; }   // both views go by state.step
        if (mode === 'code') state.step = stepOfIter(state.turn, state.run, state.iter);
        else state.iter = iterOfStep(state.turn, state.run, state.step);
        setViewOption('panel', mode);
    }

    // ---------------------------------------------------------------- rendering
    // Explosion mark for the cells the bot treats as hit by an enemy bomb ('&').
    // The referee has no explosion texture, so it is drawn once into an offscreen canvas.
    const EXPLOSION_ALPHA = 0.6;
    const explosionSprite = (() => {
        const size = 90;
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const g = c.getContext('2d');
        const cx = size / 2, cy = size / 2;
        const star = (spikes, outer, inner, rotation) => {
            g.beginPath();
            for (let i = 0; i < spikes * 2; ++i) {
                const r = i % 2 === 0 ? outer : inner;
                const a = rotation + (Math.PI * i) / spikes;
                g.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
            }
            g.closePath();
        };
        const outer = g.createRadialGradient(cx, cy, 4, cx, cy, 42);
        outer.addColorStop(0, '#fff3a0');
        outer.addColorStop(0.45, '#ffa21f');
        outer.addColorStop(1, '#e0300f');
        star(12, 42, 22, -Math.PI / 2);
        g.fillStyle = outer;
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = 'rgba(120, 20, 0, 0.8)';
        g.stroke();
        star(8, 24, 12, -Math.PI / 2 + Math.PI / 8);
        g.fillStyle = '#fff6c2';
        g.fill();
        return c;
    })();

    const cellX = (col) => BOARD_X + CELL * col;
    const cellY = (row) => BOARD_Y + CELL * row;

    function outlinedText(text, x, y, font, fill, stroke, lineWidth) {
        ctx.font = font;
        ctx.lineJoin = 'round';
        ctx.lineWidth = lineWidth;
        ctx.strokeStyle = stroke;
        ctx.strokeText(text, x, y);
        ctx.fillStyle = fill;
        ctx.fillText(text, x, y);
    }

    function drawPowerUp(type, col, row) {
        // Board.Draw: ExtraRange -> bombRange.png, ExtraBomb -> bombExtra.png at +12, +12
        const img = type === 1 ? images.bombRange : images.bombExtra;
        ctx.drawImage(img, cellX(col) + 12, cellY(row) + 12);
    }

    // Boxes in range of the target cell, as small crates laid out like dice pips
    const DICE = {
        1: [[0, 0]],
        2: [[-1, -1], [1, 1]],
        3: [[-1, -1], [0, 0], [1, 1]],
        4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
    };

    function drawTargetBoxes(target, count) {
        const layout = DICE[Math.min(count, 4)];
        if (!layout) return;
        const size = count === 1 ? 46 : 34;
        const offset = 22;
        const cx = cellX(target.col) + CELL / 2, cy = cellY(target.row) + CELL / 2;
        for (const [dx, dy] of layout) {
            ctx.drawImage(images.Box, cx + dx * offset - size / 2, cy + dy * offset - size / 2, size, size);
        }
    }

    // Thin dashed lines from the target cell to the boxes a bomb there would hit
    function drawBoxLines(target, boxes) {
        const cx = (col) => cellX(col) + CELL / 2;
        const cy = (row) => cellY(row) + CELL / 2;
        ctx.save();
        ctx.lineCap = 'round';
        for (const [color, width] of [['rgba(0, 0, 0, 0.8)', 6], [BOX_LINE_COLOR, 3]]) {
            ctx.strokeStyle = color;
            ctx.fillStyle = color;
            ctx.lineWidth = width;
            ctx.setLineDash([12, 10]);
            for (const b of boxes) {
                ctx.beginPath();
                ctx.moveTo(cx(target.col), cy(target.row));
                ctx.lineTo(cx(b.col), cy(b.row));
                ctx.stroke();
            }
            ctx.setLineDash([]);
            // dots on the boxes and, where the lines start, in the centre of the target
            const dots = boxes.length ? [...boxes, target] : [];
            for (const b of dots) {
                ctx.beginPath();
                ctx.arc(cx(b.col), cy(b.row), width + 1, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.restore();
    }

    // Cell index (row * 13 + col) in the top left corner of every cell
    function drawCellIndices() {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        for (let row = 0; row < HEIGHT; ++row) {
            for (let col = 0; col < WIDTH; ++col) {
                outlinedText(String(cellIndex(row, col)), cellX(col) + 5, cellY(row) + 4,
                    `bold ${ts(18)}px ${FONT}`, CELL_INDEX_COLOR, '#000000', ts(4));
            }
        }
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
    }

    function drawPlayer(owner, x, y, facing) {
        const sx = FACINGS[facing] * FACING_W;
        const sy = (owner % 4) * FACING_H;
        const h = FACING_SIZE;
        const w = FACING_W * FACING_SIZE / FACING_H;
        ctx.drawImage(images.PlayerFacings, sx, sy, FACING_W, FACING_H,
            cellX(x) + (CELL - w) / 2, cellY(y) + (CELL - h) / 2, w, h);
    }

    function drawBoard(turn, info, snapshot, target, targetBoxes) {
        // Referee background (the board part) and the information panel on the left
        ctx.drawImage(images.background, PANEL_WIDTH, 0, 1920 - PANEL_WIDTH, 1080,
            PANEL_WIDTH, 0, 1920 - PANEL_WIDTH, 1080);
        ctx.fillStyle = PANEL_COLOR;
        ctx.fillRect(0, 0, PANEL_WIDTH, 1080);

        // Walls, boxes (with the power-up they hold), items on the floor, bombs; the
        // power-ups (rewards) can be hidden (View → Rewards, O)
        for (let row = 0; row < HEIGHT; ++row) {
            for (let col = 0; col < WIDTH; ++col) {
                const ch = turn.grid[row][col];
                if (ch === 'X') {
                    ctx.drawImage(images.Wall, cellX(col), cellY(row));
                } else if (ch === '0' || ch === '1' || ch === '2') {
                    ctx.drawImage(images.Box, cellX(col), cellY(row));
                    if (ch !== '0' && viewOptions.rewards) drawPowerUp(Number(ch), col, row);
                }
            }
        }
        for (const [type, owner, x, y, param1] of turn.entities) {
            if (type === 2 && viewOptions.rewards) drawPowerUp(param1, x, y);
        }
        for (const [type, owner, x, y] of turn.entities) {
            if (type === 1) ctx.drawImage(images[`Bomb${owner + 1}`], cellX(x) + 10, cellY(y) + 5);
        }

        // Cells in the blast of an enemy bomb, as marked by the bot (ENEMY_BOMB_TARGET)
        ctx.save();
        ctx.globalAlpha = EXPLOSION_ALPHA;
        for (let row = 0; row < HEIGHT; ++row) {
            for (let col = 0; col < WIDTH; ++col) {
                if (info.chars[row][col] === '&') ctx.drawImage(explosionSprite, cellX(col), cellY(row));
            }
        }
        ctx.restore();

        // A* flags
        if (snapshot) {
            for (let row = 0; row < HEIGHT; ++row) {
                for (let col = 0; col < WIDTH; ++col) {
                    const flag = snapshot.flags[row * WIDTH + col];
                    const isTarget = target && target.row === row && target.col === col;
                    if (FLAG_COLORS[flag] && !isTarget) {
                        ctx.fillStyle = FLAG_COLORS[flag];
                        ctx.fillRect(cellX(col), cellY(row), CELL, CELL);
                    }
                }
            }
        }

        // Target cell of the current A* search
        if (target) {
            // the crates go under the red fill, so they read as part of the target cell
            drawTargetBoxes(target, targetBoxes.length);
            ctx.fillStyle = TARGET_COLOR;
            ctx.fillRect(cellX(target.col), cellY(target.row), CELL, CELL);
            // shown and hidden with the tooltip (double click)
            if (tooltipEnabled) drawBoxLines(target, targetBoxes);
        }

        // c, n, … of the search: under everything drawn on the cells (depths, arrows,
        // players, names, indices, timers)
        if (snapshot && snapshot.line !== undefined) drawDebugMarks(snapshot);

        // what the cells show (right click): depth, F, V, the arrows to the parents
        if (snapshot) drawCellInfo(snapshot, target);
        if (snapshot && cellInfo().parent) drawParentArrows(snapshot);

        // Players (facing the way they last moved) and their names
        for (const [type, owner, x, y] of turn.entities) {
            if (type !== 0) continue;
            drawPlayer(owner, x, y, (facings[state.turn] || [])[owner] || 'DOWN');
        }
        // centred (also the bomb timers and the frame's coordinates below)
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const [type, owner, x, y] of turn.entities) {
            if (type !== 0) continue;
            const name = (replay.names && replay.names[owner]) || `Player ${owner}`;
            outlinedText(name, cellX(x) + CELL / 2, cellY(y) + CELL - 12,
                `bold ${ts(22)}px ${FONT}`, PLAYER_COLORS[owner], '#000000', ts(5));
        }

        if (viewOptions.indices) drawCellIndices();

        // Bomb timers: turns left before the explosion, in a badge on the bomb's top right
        for (const [type, owner, x, y, timer] of turn.entities) {
            if (type !== 1) continue;
            const bx = cellX(x) + CELL - 20, by = cellY(y) + 20;
            ctx.beginPath();
            ctx.arc(bx, by, ts(17), 0, Math.PI * 2);
            ctx.fillStyle = '#1b1f27';
            ctx.fill();
            ctx.lineWidth = 3;
            ctx.strokeStyle = PLAYER_COLORS[owner];
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.font = `bold ${ts(22)}px ${FONT}`;
            ctx.fillText(String(timer), bx, by + 1);
        }

        // at most as large as the frame is wide
        const frameSize = Math.min(ts(26), 40);
        // Coordinates on the frame: columns on top, rows on the right
        // (the hovered cell's row and column in red)
        for (let col = 0; col < WIDTH; ++col) {
            const color = hover && hover.col === col ? HOVER_COLOR : '#ffffff';
            outlinedText(String(col), cellX(col) + CELL / 2, 22,
                `bold ${frameSize}px ${FONT}`, color, '#000000', ts(5));
        }
        for (let row = 0; row < HEIGHT; ++row) {
            ctx.save();
            ctx.translate(1895, cellY(row) + CELL / 2);
            ctx.rotate(Math.PI / 2);
            const color = hover && hover.row === row ? HOVER_COLOR : '#ffffff';
            outlinedText(String(row), 0, 0, `bold ${frameSize}px ${FONT}`, color, '#000000', ts(5));
            ctx.restore();
        }
    }

    // ---------------------------------------------------------------- left panel
    // Everything on the left is drawn on the canvas, so it is part of the saved PNG.
    const PANEL_LEFT = 30;
    const PANEL_RIGHT = PANEL_WIDTH - 30;
    // Tree on the left, frontier on the right; without the frontier the tree takes it all.
    // Heights in the panel's header follow the text size.
    function panelRows() {
        const k = viewOptions.textScale * headerLayout().fit;   // the header's text size
        const first = 70 + 26 * k;          // baseline of TURN / A* SEARCH / ITERATION
        const second = first + 46 * k;      // baseline of BEST TARGET / BOXES / DISTANCE
        const line = second + 22 * k;       // separator
        return { first, second, line, top: line + 24 };
    }

    // The frontier widens with the text size (its text grows in any case).
    function panelBoxes() {
        const top = panelRows().top;
        const h = 1056 - top;
        const frontierX = PANEL_RIGHT - Math.min(300, ts(158));
        const frontier = { x: frontierX, y: top, w: PANEL_RIGHT - frontierX, h };
        // the pseudo code shows the frontier among its variables and takes the whole width
        const treeW = frontierOn() && !codeMode() ? frontierX - 22 - PANEL_LEFT : PANEL_RIGHT - PANEL_LEFT;
        return { tree: { x: PANEL_LEFT, y: top, w: treeW, h }, frontier };
    }

    // View options (menu → View), remembered by the browser
    const viewOptions = {
        tree: true, frontier: true, treeLayout: 'vertical', indices: false, rewards: true, laser: true, textScale: 1,
        algo: 'astar',        // the search shown (F1 A*, F2 BFS; see ALGOS)
        bfsFrontier: false,   // the frontier (queue) shown in BFS
        panel: 'tree',   // left panel: 'tree' (search tree) or 'code' (pseudo code with the debugger)
        coords: 'xy',    // cells written (column, row) = 'xy' or (row, column) = 'rc'
        cellInfo: {},    // what the board cells show, per algorithm (right click; see cellInfo())
    };
    // What the board cells can show (right click on a cell): the depth (BFS: its level in the
    // search tree), F / V (in the frontier / visited), A*'s heuristic h (red, in the bottom
    // right corner), the arrow to the parent.
    const CELL_INFO = {
        astar: { depth: true, fv: false, h: true, parent: true },
        bfs: { depth: false, fv: false, parent: false },
    };
    function cellInfo() {
        const info = { ...CELL_INFO[viewOptions.algo] };
        const stored = (viewOptions.cellInfo || {})[viewOptions.algo] || {};
        for (const k of Object.keys(info)) if (k in stored) info[k] = !!stored[k];
        if (!('fv' in stored) && (stored.f || stored.v)) info.fv = true;   // F and V were two items
        return info;
    }
    function setCellInfo(key) {
        const info = cellInfo();
        const keys = Object.keys(CELL_INFO[viewOptions.algo]);
        if (key === 'none' || key === 'all') for (const k of keys) info[k] = key === 'all';
        else info[key] = !info[key];
        viewOptions.cellInfo = { ...viewOptions.cellInfo, [viewOptions.algo]: info };
        storeViewOptions();
        syncCellMenu();
        render();
    }
    // views stored before the queue was called the frontier
    function migrateView(v) {
        if (v && 'queue' in v) {
            if (!('frontier' in v)) v.frontier = v.queue;
            delete v.queue;
        }
        return v;
    }
    try {
        Object.assign(viewOptions, migrateView(JSON.parse(localStorage.getItem('hs-view') || '{}')));
    } catch (err) {
        // no storage: defaults
    }

    // Text size (menu → View, + / - keys): every number and text on the canvas is scaled by it
    const TEXT_SCALE_MIN = 0.5;
    const TEXT_SCALE_MAX = 2;
    const ts = (px) => px * viewOptions.textScale;

    function changeTextScale(step) {
        const value = step === 0 ? 1 : Math.round((viewOptions.textScale + step) * 10) / 10;
        setViewOption('textScale', Math.min(TEXT_SCALE_MAX, Math.max(TEXT_SCALE_MIN, value)));
    }

    function storeViewOptions() {
        try {
            localStorage.setItem('hs-view', JSON.stringify(viewOptions));
        } catch (err) {
            // not remembered
        }
    }

    function setViewOption(key, value) {
        viewOptions[key] = value;
        storeViewOptions();
        syncViewInputs();
        if (hover && hover.fromPanel) hover = null;
        render();
    }

    function syncViewInputs() {
        syncCellMenu();
        $('show-tree').checked = viewOptions.tree;
        $('show-frontier').checked = frontierOn();
        $('algo').value = viewOptions.algo;
        $('tree-layout').value = viewOptions.treeLayout;
        $('panel-mode').value = viewOptions.panel;
        $('coords').value = viewOptions.coords;
        $('show-indices').checked = viewOptions.indices;
        $('show-rewards').checked = viewOptions.rewards;
        $('show-laser').checked = viewOptions.laser;
        canvas.style.cursor = viewOptions.laser ? 'none' : '';
        $('text-size').textContent = `${Math.round(viewOptions.textScale * 100)}%`;
        $('text-smaller').disabled = viewOptions.textScale <= TEXT_SCALE_MIN;
        $('text-larger').disabled = viewOptions.textScale >= TEXT_SCALE_MAX;
        $('tooltip').style.fontSize = `${ts(22)}px`;
    }

    // Areas of the panel that stand for a board cell (frontier entries, tree nodes), for hovering
    let hitboxes = [];

    const cellIndex = (row, col) => row * WIDTH + col;
    const cellLabel = (row, col) => (viewOptions.coords === 'rc' ? `(${row}, ${col})` : `(${col}, ${row})`);
    const pairLabel = (row, col) => (viewOptions.coords === 'rc' ? `${row},${col}` : `${col},${row}`);
    // frontier and tree name a cell by its index when the indices are visible
    const nodeLabel = (row, col) => (viewOptions.indices ? String(cellIndex(row, col)) : cellLabel(row, col));
    const isHovered = (row, col) => !!hover && hover.row === row && hover.col === col;

    function textWidth(text, size, weight = '') {
        ctx.font = `${weight} ${size}px ${FONT}`;
        return ctx.measureText(text).width;
    }

    // size is in canvas pixels (already scaled); maxWidth shrinks the text to fit
    function panelText(text, x, y, size, color, weight = '', align = 'left', maxWidth = Infinity) {
        ctx.font = `${weight} ${size}px ${FONT}`;
        const width = ctx.measureText(text).width;
        if (width > maxWidth) ctx.font = `${weight} ${size * maxWidth / width}px ${FONT}`;
        ctx.fillStyle = color;
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x, y);
        return ctx.measureText(text).width;
    }

    // Header: two lines in shared columns, each value after its label – the step on screen
    // (turn, A* search, iteration) and the best target; the same in both modes.
    // Columns are sized for the widest values they can show, so they stay put from step to
    // step, and spread over the panel; fit < 1 makes it all smaller when it does not fit.
    const HEADER_LABEL = 17, HEADER_VALUE = 30, HEADER_GAP = 8;
    function headerLayout() {
        // sized for the largest values there can be (at most 200 turns, and searches and
        // iterations up to the 143 cells), so the columns never move from step to step
        const most = '888 / 888';
        const columns = [
            [['TURN', most], ['BEST TARGET', '(88, 88)']],
            [['A* SEARCH', most], ['BFS SEARCH', most], ['BOXES', '-88']],
            [['ITERATION', most], ['DISTANCE', '-88']],
        ];
        const panelW = PANEL_RIGHT - PANEL_LEFT;
        const widths = columns.map((cells) => Math.max(...cells.map(([label, value]) =>
            textWidth(label, ts(HEADER_LABEL), 'bold') + ts(HEADER_GAP) + textWidth(value, ts(HEADER_VALUE), 'bold'))));
        const used = widths.reduce((a, b) => a + b, 0);
        const minGap = ts(20);
        const fit = Math.min(1, panelW / (used + minGap * (columns.length - 1)));
        // the room left goes between the columns (not more than 3 gaps' worth)
        const gap = Math.min(minGap * 3, (panelW - used * fit) / (columns.length - 1));
        const x = [PANEL_LEFT];
        widths.slice(0, -1).forEach((w, k) => x.push(x[k] + w * fit + gap));
        return { x, fit };
    }

    function drawHeader(best) {
        const runs = runCount(state.turn);
        const stepRow = [
            ['TURN', `${state.turn + 1} / ${replay.turns.length}`],
            [`${algoName()} SEARCH`, `${state.run} / ${runs}`],
            ['ITERATION', state.run > 0 ? `${state.iter} / ${lastIter(state.turn, state.run)}` : '–'],
        ];
        // until a target is found: the initial values, invalid (-1) like the bot's
        const found = !!(best && best.target);
        const target = found ? best.target : { row: -1, col: -1 };
        const bestRow = [
            ['BEST TARGET', cellLabel(target.row, target.col)],
            ['BOXES', String(found ? best.boxes : -1)],
            ['DISTANCE', String(found ? best.distance : -1)],
        ];
        const { x, fit } = headerLayout();
        const rows = panelRows();
        const k = viewOptions.textScale * fit;
        const drawRow = (row, y, valueColor) => {
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
            row.forEach(([label, value], i) => {
                ctx.font = `bold ${HEADER_LABEL * k}px ${FONT}`;
                ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
                ctx.fillText(label, x[i], y);
                const vx = x[i] + ctx.measureText(label).width + HEADER_GAP * k;
                ctx.font = `bold ${HEADER_VALUE * k}px ${FONT}`;
                ctx.fillStyle = valueColor;
                ctx.fillText(value, vx, y);
            });
        };
        drawRow(stepRow, rows.first, '#ffffff');
        drawRow(bestRow, rows.second, found ? '#ffffff' : 'rgba(255, 255, 255, 0.45)');
        ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
        ctx.fillRect(PANEL_LEFT, rows.line, PANEL_RIGHT - PANEL_LEFT, 2);
    }

    // Draws a panel section at the text size: laid out in a box 1 / textScale as large,
    // then magnified, so text, nodes and rows all grow and still fit (hit boxes follow).
    function inPanelScale(box, draw, scale = viewOptions.textScale) {
        const first = hitboxes.length;
        ctx.save();
        ctx.translate(box.x, box.y);
        ctx.scale(scale, scale);
        draw({ x: 0, y: 0, w: box.w / scale, h: box.h / scale });
        ctx.restore();
        for (let k = first; k < hitboxes.length; ++k) {
            const b = hitboxes[k];
            b.x = box.x + b.x * scale;
            b.y = box.y + b.y * scale;
            b.w *= scale;
            b.h *= scale;
        }
    }

    // section titles are drawn inside inPanelScale (sizes before scaling)
    function sectionTitle(text, box) {
        panelText(text, box.x, box.y + 12, 22, '#ffffff', 'bold', 'left', box.w);
    }

    // The frontier (a priority queue), in the order the entries will be popped (next one on top)
    function drawFrontier(snapshot) {
        inPanelScale(panelBoxes().frontier, (box) => drawFrontierIn(box, snapshot));
    }

    // The label of a frontier entry: the cell, by its index when the indices are shown, with
    // (column, row) as a small subscript then. x is where it starts; returns its width.
    function drawEntryLabel(row, col, x, cy, size, color, maxW, dim) {
        const w = panelText(nodeLabel(row, col), x, cy, size, color, 'bold', 'left', maxW);
        if (!viewOptions.indices) return w;
        const sub = cellLabel(row, col);
        const room = maxW - w - 2;
        ctx.font = `bold 100px ${FONT}`;
        const subSize = Math.min(Math.round(size * 0.58), Math.floor(room / (ctx.measureText(sub).width / 100)));
        if (subSize < 8) return w;
        ctx.font = `bold ${subSize}px ${FONT}`;
        ctx.fillStyle = color;
        ctx.globalAlpha = dim ? 1 : 0.75;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(sub, x + w + 2, cy + size * 0.42);
        ctx.globalAlpha = 1;
        return w;
    }

    // The current cell (c) above the frontier, in a slot that is empty until the first pop;
    // a popped cell flies into it from the front of the frontier. Yellow when popped, blue
    // once visited, crossed out when A* pops an outdated copy (skipped; BFS never holds a
    // cell twice).
    const CURRENT_H = 96;
    function drawCurrent(snapshot, x, y, w, h, size, tree) {
        const cur = snapshot && snapshot.vars && snapshot.vars.c;
        if (!cur || flights.some((f) => f.pop && performance.now() < f.start + f.dur)) {
            drawSlot(x + 0.5, y + 0.5, w - 1, h - 1);
            hitboxes.push({ x, y, w, h, slot: true, current: true });
            return;
        }
        const visited = !!snapshot.visited[cur.row * WIDTH + cur.col];
        const skipped = !!snapshot.vars.cOld;
        ctx.fillStyle = skipped ? 'rgba(255, 255, 255, 0.1)' : visited ? NODE_COLORS[FLAG_VISITED] : 'rgba(255, 196, 0, 0.85)';
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 4);
        ctx.fill();
        if (isHovered(cur.row, cur.col)) {
            ctx.lineWidth = 2.5;
            ctx.strokeStyle = '#ffffff';
            ctx.stroke();
        }
        const ink = skipped ? 'rgba(255, 255, 255, 0.45)' : visited ? '#ffffff' : '#1b1f27';
        // like a frontier entry (index and subscript) in the panel, like a frontier chip in the code
        const tw = tree ? drawEntryLabel(cur.row, cur.col, x + 8, y + h / 2 + 1, size, ink, w - 16, skipped)
            : panelText(cellText(cur), x + 6, y + h / 2 + 1, size, ink, 'bold', 'left', w - 12);
        if (skipped) {
            ctx.fillStyle = ink;
            ctx.fillRect(x + 4, y + h / 2, tw + 4, 2);
        }
        hitboxes.push({ x, y, w, h, row: cur.row, col: cur.col, current: true });
    }

    function drawFrontierIn(box, snapshot) {
        // BFS: a simple queue, without priorities (popped from the top, pushed at the bottom)
        const queue = isBfs();
        sectionTitle('Current', box);
        if (snapshot) drawCurrent(snapshot, box.x + 22, box.y + 38, box.w - 22, 36, 24, true);
        box = { ...box, y: box.y + CURRENT_H, h: box.h - CURRENT_H };
        sectionTitle(queue ? 'Frontier – queue' : 'Frontier', box);
        const fHead = queue ? 0 : panelText('f = g + h', box.x + box.w - 4, box.y + 46, 17, FRONTIER_F_HEAD, '', 'right');
        if (26 + textWidth('cell', 17) + 8 < box.w - 4 - fHead) {
            panelText('cell', box.x + 26, box.y + 46, 17, 'rgba(255, 255, 255, 0.6)');
        }
        const entries = snapshot ? snapshot.frontier : [];
        const top = box.y + 64;
        const avail = box.y + box.h - top;
        // the frontier ends with an empty place, dashed, that the next push fills (A*: the
        // pushed cell then rises from there to the place its priority gives it)
        const tail = !!snapshot;
        if (!entries.length && !tail) {
            panelText('empty', box.x + 26, top + 18, 20, 'rgba(255, 255, 255, 0.5)');
            return;
        }
        const places = entries.length + (tail ? 1 : 0);
        const rowH = Math.max(22, Math.min(40, Math.floor(avail / places)));
        const fits = Math.floor(avail / rowH);
        const shown = places > fits ? fits - 1 : entries.length;
        const size = Math.round(Math.min(24, rowH * 0.62));
        // after a pop the entries slide up into the place it left
        const slide = rowH * queueSlide();
        const rowOf = frontierRows(entries);
        const h = rowH - 4;
        if (entries.length) {   // ▶ the next to be popped
            const cy = top + slide + h / 2 + 1;
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.moveTo(box.x + 2, cy - 9);
            ctx.lineTo(box.x + 16, cy);
            ctx.lineTo(box.x + 2, cy + 9);
            ctx.fill();
        }
        // the entries in place first, a rising one over them
        const drawOrder = entries.map((e, k) => k).sort((a, b) => !!rowOf.rising(a) - !!rowOf.rising(b));
        for (const k of drawOrder) {
            const e = entries[k];
            const row = rowOf(k);
            if (row > shown - 1 + 1e-6) continue;   // out of sight (under "+ N more")
            const y = top + rowH * row + slide;
            hitboxes.push({ x: box.x + 22, y, w: box.w - 22, h, row: e.row, col: e.col, order: e.order });
            if (isFlying(e)) {   // on its way from the board: its place, waiting for it
                drawSlot(box.x + 22.5, y + 0.5, box.w - 23, h - 1);
                continue;
            }
            if (rowOf.rising(k)) {
                ctx.save();
                ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
                ctx.shadowBlur = 12;
                ctx.fillStyle = 'rgba(255, 196, 0, 1)';
                ctx.fillRect(box.x + 22, y, box.w - 22, h);
                ctx.restore();
            }
            ctx.fillStyle = e.outdated ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 196, 0, 0.85)';
            ctx.fillRect(box.x + 22, y, box.w - 22, h);
            const pushed = isPushed(snapshot, e);
            if (isHovered(e.row, e.col) || pushed) {
                ctx.lineWidth = 3;
                ctx.strokeStyle = pushed && !isHovered(e.row, e.col) ? PUSHED_COLOR : '#ffffff';
                ctx.strokeRect(box.x + 22.5, y + 0.5, box.w - 23, h - 1);
            }
            const color = e.outdated ? 'rgba(255, 255, 255, 0.45)' : '#1b1f27';
            const cy = y + h / 2 + 1;
            const fWidth = queue ? 0
                : panelText(String(e.f), box.x + box.w - 8, cy, size, e.outdated ? color : FRONTIER_F_COLOR, 'bold', 'right');
            // the subscript shrinks to fit before f
            const w = drawEntryLabel(e.row, e.col, box.x + 30, cy, size, color, box.w - 8 - fWidth - 6 - 30, e.outdated);
            if (e.outdated) {   // skipped when popped: crossed out
                ctx.fillStyle = color;
                ctx.fillRect(box.x + 28, cy - 1, w + 4, 2);
            }
        }
        if (shown < entries.length) {
            const more = `+ ${entries.length - shown} more`;
            const y = top + rowH * shown;
            ctx.fillStyle = PANEL_COLOR;   // over an entry rising out of sight
            ctx.fillRect(box.x + 22, y - 2, box.w - 22, rowH);
            panelText(more, box.x + 30, y + rowH / 2, size, 'rgba(255, 255, 255, 0.7)');
            // where an entry pushed out of sight flies to
            hitboxes.push({ x: box.x + 22, y, w: box.w - 22, h: rowH - 4, slot: true, more: true });
        } else if (tail && !flying()) {   // while a cell flies in, its place is the empty one
            drawSlot(box.x + 22.5, top + rowH * shown + slide + 0.5, box.w - 23, rowH - 5);
        }
    }

    // The search tree: every cell the search reached, under the cell it was reached from (parent)
    function drawTree(snapshot, target) {
        inPanelScale(panelBoxes().tree, (box) => drawTreeIn(box, snapshot, target));
    }

    function drawTreeIn(box, snapshot, target) {
        sectionTitle('Search tree', box);
        if (!snapshot) return;
        const area = { x: box.x, y: box.y + 34, w: box.w, h: box.h - 34 };

        const children = new Map();
        for (let i = 0; i < snapshot.parent.length; ++i) {
            const p = snapshot.parent[i];
            if (p < 0 || snapshot.depth[i] < 0) continue;
            if (!children.has(p)) children.set(p, []);
            children.get(p).push(i);
        }
        for (const list of children.values()) list.sort((a, b) => snapshot.linked[a] - snapshot.linked[b]);

        // Compact tidy layout: subtrees side by side, each pushed only as far as its own
        // levels need (so leaves at different depths can share a column), every parent
        // centred over its first and last child. Positions are in node slots.
        const root = snapshot.source.row * WIDTH + snapshot.source.col;
        if (snapshot.depth[root] < 0) return;   // BFS: the source is not pushed yet
        const pack = (i) => {
            const kids = children.get(i) || [];
            if (!kids.length) return { pos: new Map([[i, 0]]), contour: [[0, 0]] };
            const pos = new Map();
            const contour = [];   // [min, max] slot per level below i
            const placed = [];
            for (const k of kids) {
                const sub = pack(k);
                let shift = 0;
                for (let l = 0; l < Math.min(contour.length, sub.contour.length); ++l) {
                    shift = Math.max(shift, contour[l][1] + 1 - sub.contour[l][0]);
                }
                for (const [n, a] of sub.pos) pos.set(n, a + shift);
                sub.contour.forEach(([lo, hi], l) => {
                    contour[l] = contour[l]
                        ? [Math.min(contour[l][0], lo + shift), Math.max(contour[l][1], hi + shift)]
                        : [lo + shift, hi + shift];
                });
                placed.push(pos.get(k));
            }
            const at = (placed[0] + placed[placed.length - 1]) / 2;
            pos.set(i, at);
            return { pos, contour: [[at, at], ...contour] };
        };
        const packed = pack(root);
        const levels = packed.contour.length;
        const minSlot = Math.min(...packed.contour.map(([lo]) => lo));
        const slots = Math.max(...packed.contour.map(([, hi]) => hi)) - minSlot + 1;
        const level = new Map([[root, 0]]);
        const setLevels = (i) => { for (const k of children.get(i) || []) { level.set(k, level.get(i) + 1); setLevels(k); } };
        setLevels(root);

        // depth downwards (vertical) or to the right (horizontal)
        const vertical = viewOptions.treeLayout !== 'horizontal';
        const acrossLen = vertical ? area.w : area.h;
        const levelLen = vertical ? area.h : area.w;
        const acrossStep = Math.min(acrossLen / slots, 110);
        const levelStep = Math.min(levelLen / levels, 96);
        const acrossStart = (acrossLen - acrossStep * slots) / 2;
        const xy = (i) => {
            const a = acrossStart + (packed.pos.get(i) - minSlot + 0.5) * acrossStep;
            const l = (level.get(i) + 0.5) * levelStep;
            return vertical ? [area.x + a, area.y + l] : [area.x + l, area.y + a];
        };

        // Node size. With cell indices every node is a label sized to fit its slot (never
        // hidden); otherwise a circle, labelled row,col when there is room.
        const labelled = viewOptions.indices;
        let radius = Math.max(3, Math.min(26, Math.min(acrossStep, levelStep) * 0.42));
        let font = 0, labelH = 0, padX = 0;
        if (labelled) {
            ctx.font = `bold 100px ${FONT}`;
            const digits = Math.max(...[...packed.pos.keys()].map((i) => String(i).length));
            const widthPerPx = ctx.measureText('8'.repeat(digits)).width / 100;   // widest index in this tree
            const wide = vertical ? acrossStep : levelStep;           // room for the label's width
            const tall = vertical ? levelStep : acrossStep;           // room for its height
            font = Math.floor(Math.min(22, (wide - 14) / widthPerPx, (tall - 12) * 0.75));
            font = Math.max(9, font);
            // room around the index; less only where the tree is too crowded for it
            padX = Math.max(4, Math.min(14, wide - 2 - font * widthPerPx));
            labelH = font + Math.max(4, Math.min(12, tall - 6 - font));
            radius = labelH / 2;
        }
        const nodeBox = (i, x, y) => {
            if (!labelled) return { x: x - radius, y: y - radius, w: radius * 2, h: radius * 2 };
            ctx.font = `bold ${font}px ${FONT}`;
            const w = Math.max(labelH, ctx.measureText(String(i)).width + padX);
            return { x: x - w / 2, y: y - labelH / 2, w, h: labelH };
        };
        const nodePath = (b, grow = 0) => {
            const r = Math.min(b.h, b.w) / 2 + grow;
            const x = b.x - grow, y = b.y - grow, w = b.w + grow * 2, h = b.h + grow * 2;
            ctx.beginPath();
            ctx.moveTo(x + r, y);
            ctx.arcTo(x + w, y, x + w, y + h, r);
            ctx.arcTo(x + w, y + h, x, y + h, r);
            ctx.arcTo(x, y + h, x, y, r);
            ctx.arcTo(x, y, x + w, y, r);
            ctx.closePath();
        };

        // where each node is drawn: on its way to its place while the tree rearranges
        const shown = treeMotion(snapshot, packed.pos.keys(), xy);

        // edges
        ctx.lineCap = 'round';
        for (const [p, kids] of children) {
            if (!packed.pos.has(p)) continue;
            const [px, py] = shown(p);
            for (const k of kids) {
                const [kx, ky] = shown(k);
                const path = snapshot.onPath[p] && snapshot.onPath[k];
                ctx.strokeStyle = path ? NODE_COLORS[FLAG_PATH] : 'rgba(255, 255, 255, 0.55)';
                ctx.lineWidth = path ? Math.max(3, radius * 0.3) : Math.max(1.5, radius * 0.12);
                ctx.beginPath();
                ctx.moveTo(px, py);
                ctx.lineTo(kx, ky);
                ctx.stroke();
            }
        }

        // nodes
        const size = Math.round(radius * 0.66);
        for (const i of packed.pos.keys()) {
            const row = Math.floor(i / WIDTH), col = i % WIDTH;
            const [x, y, grow] = shown(i);
            ctx.save();
            if (grow < 1) {   // a new child, growing out of its parent
                ctx.translate(x, y);
                ctx.scale(grow, grow);
                ctx.translate(-x, -y);
            }
            const b = nodeBox(i, x, y);
            const flag = snapshot.flags[i];
            nodePath(b);
            ctx.fillStyle = NODE_COLORS[flag] || '#888888';
            ctx.fill();
            const isTarget = target && target.row === row && target.col === col;
            if (isTarget || isHovered(row, col)) {
                ctx.lineWidth = Math.max(3, radius * 0.22);
                ctx.strokeStyle = isHovered(row, col) ? '#ffffff' : TARGET_RING;
                nodePath(b, ctx.lineWidth / 2);
                ctx.stroke();
            }
            const ink = flag === FLAG_VISITED ? '#ffffff' : '#1b1f27';
            if (labelled) {
                panelText(String(i), x, y + 1, font, ink, 'bold', 'center');
            } else if (size >= 12) {   // smaller nodes: the cell shows on hover
                panelText(pairLabel(row, col), x, y + 1, size, ink, 'bold', 'center');
            }
            ctx.restore();
            const [hx, hy] = xy(i);   // hovered where it ends up
            const hb = nodeBox(i, hx, hy);
            const hit = { x: Math.min(hb.x, hx - 8), y: Math.min(hb.y, hy - 8), w: Math.max(hb.w, 16), h: Math.max(hb.h, 16) };
            hitboxes.push({ ...hit, row, col, tree: true });
        }
    }

    // The tree moves instead of jumping: when its layout changes (children added or taken
    // away, another parent, another layout), every node glides from where it is drawn to its
    // new place and a new node grows out of its parent (or the nearest ancestor drawn).
    let treeLast = null;   // { key, to: Map(i → [x, y]) }: the layout last drawn
    let treeAnim = null;   // { from: Map(i → [x, y, grow]), to, start, dur }

    function treeMotion(snapshot, nodes, xy) {
        const key = `${replayId}-${myId}-${viewOptions.algo}-${state.turn}-${state.run}`;
        const now = performance.now();
        const to = new Map();
        for (const i of nodes) to.set(i, xy(i));
        if (treeAnim && now >= treeAnim.start + treeAnim.dur) treeAnim = null;
        // where node i is drawn at this moment (null: not drawn)
        const current = (i) => {
            if (treeAnim && treeAnim.to.has(i)) {
                const [fx, fy, fg] = treeAnim.from.get(i);
                const [tx, ty] = treeAnim.to.get(i);
                const e = easeInOut(Math.max(0, (now - treeAnim.start) / treeAnim.dur));
                return [fx + (tx - fx) * e, fy + (ty - fy) * e, fg + (1 - fg) * e];
            }
            if (!treeAnim && treeLast && treeLast.to.has(i)) return [...treeLast.to.get(i), 1];
            return null;
        };
        const moved = !treeLast || treeLast.to.size !== to.size ||
            [...to].some(([i, [x, y]]) => {
                const old = treeLast.to.get(i);
                return !old || Math.abs(old[0] - x) > 0.5 || Math.abs(old[1] - y) > 0.5;
            });
        if (treeLast && treeLast.key === key && moved) {
            const from = new Map();
            for (const i of to.keys()) {
                let at = current(i);
                if (!at) {   // new: out of the nearest ancestor drawn
                    let a = snapshot.parent[i];
                    while (a >= 0 && !current(a) && !from.has(a)) a = snapshot.parent[a];
                    const p = a >= 0 ? current(a) || from.get(a) : null;
                    at = p ? [p[0], p[1], 0] : [...to.get(i), 0];
                }
                from.set(i, at);
            }
            const dur = playback.mode ? Math.min(FLY_MS, 700 / speed()) : FLY_MS;
            treeAnim = { from, to, start: now, dur };
        } else if (treeLast && treeLast.key !== key) {
            treeAnim = null;
        }
        treeLast = { key, to };
        if (treeAnim && !flyFrame) flyFrame = requestAnimationFrame(() => { flyFrame = 0; render(); });
        return (i) => current(i) || [...to.get(i), 1];
    }

    // The tree's branch from the source to cell i (parent pointers), source first; the
    // shortest path to i found so far.
    function treeBranch(snapshot, i) {
        const branch = [i];
        const root = snapshot.source.row * WIDTH + snapshot.source.col;
        while (branch[0] !== root && snapshot.parent[branch[0]] >= 0 && branch.length <= HEIGHT * WIDTH) {
            branch.unshift(snapshot.parent[branch[0]]);
        }
        return branch[0] === root ? branch : null;
    }

    // Hovering a tree node shows its branch like the final path: the snapshot drawn has
    // the branch as the path (green cells, green nodes and edges in the tree) instead.
    function withBranchAsPath(snapshot, cell) {
        const branch = treeBranch(snapshot, cell.row * WIDTH + cell.col);
        if (!branch) return snapshot;
        const onPath = new Uint8Array(snapshot.onPath.length);
        for (const i of branch) onPath[i] = 1;
        const flags = snapshot.flags.map((f, i) => (onPath[i] ? FLAG_PATH : f !== FLAG_PATH ? f
            : snapshot.inFrontier[i] ? FLAG_FRONTIER : snapshot.visited[i] ? FLAG_VISITED : 0));
        return { ...snapshot, onPath, flags };
    }

    // ---------------------------------------------------------------- pseudo code
    // aStar() of the lesson bot (bots/wood1/main.cpp) as pseudo code. The index of a line is
    // its HSCore.LINE id: line 0 is the function itself, lines 10 and 11 are one condition.
    const CODE_FONT = "Consolas, 'DejaVu Sans Mono', 'Liberation Mono', Menlo, monospace";
    const CODE_LINES = [
        'aStar(source, target):',
        'g[source] ← 0',
        'frontier.push(source, h(source))',
        'while frontier is not empty:',
        '  c ← frontier.pop()',
        '  if visited[c]: continue',
        '  visited[c] ← true',
        '  if c = target: break',
        '  for n in neighbours(c):',
        '    g ← g[c] + 1',
        '    if walkable(n) and not visited[n]',
        '       and (n ∉ frontier or g < g[n]):',
        '      parent[n] ← c',
        '      g[n] ← g',
        '      frontier.push(n, g + h(n))',
        'if target not reached: return -1',
        'cell ← target',
        'while cell ≠ none:',
        '  path.add(cell)',
        '  cell ← parent[cell]',
        'return g[target]',
    ];
    // BFS (F2) as pseudo code; the index of a line is its HSCore.BFS_LINE id
    const BFS_CODE_LINES = [
        'bfs(source, target):',
        'frontier.push(source)',
        'while frontier is not empty:',
        '  c ← frontier.pop()',
        '  visited[c] ← true',
        '  if c = target: return true',
        '  for n in neighbours(c):',
        '    if walkable(n) and not visited[n]',
        '       and n ∉ frontier:',
        '      frontier.push(n)',
        'return false',
    ];
    const codeLines = () => (isBfs() ? BFS_CODE_LINES : CODE_LINES);
    const CODE_KEYWORDS = new Set(['while', 'if', 'for', 'in', 'and', 'or', 'not', 'return', 'break', 'continue',
        'true', 'false']);
    const CODE_CALLS = new Set(['push', 'pop', 'add', 'neighbours', 'walkable', 'h', 'aStar', 'bfs']);
    const CODE_COLORS = {
        keyword: '#ff9d5c', call: '#ffd75e', number: '#f78c6c', operator: '#89ddff',
        name: '#e8ecf2', comment: 'rgba(255, 255, 255, 0.45)',
    };
    const CUR_COLOR = '#22d3ee';       // the cell popped by the search (c)
    const N_COLOR = '#ffffff';         // the neighbour being looked at (n), before the check
    const OK_COLOR = '#3ddc5f';        // check passed / pushed into the frontier
    const NO_COLOR = '#ff4d4d';        // check failed
    const CELL_MARK_COLOR = '#ff5cf0'; // backtracking (cell)
    const PUSHED_COLOR = OK_COLOR;
    const DIR_NAMES = ['north', 'east', 'south', 'west'];

    const L = HSCore.LINE;
    const B = HSCore.BFS_LINE;
    const linesOf = (line) => {   // a condition on two lines lights both
        const cond = isBfs() ? B.COND : L.COND;
        return line === cond ? [cond, cond + 1] : [line];
    };
    const cellText = (c) => (c ? cellLabel(c.row, c.col) : 'none');
    const tick = (v) => (v ? '✓' : '✗');

    // the cell just pushed into the frontier (outlined there)
    function isPushed(snapshot, e) {
        if (!usesSteps() || !snapshot || !snapshot.info || !snapshot.info.pushed || e.outdated) return false;
        if (isBfs()) return (snapshot.line === B.PUSH || snapshot.line === B.PUSH_SOURCE) && e.order === snapshot.info.order;
        if (snapshot.line !== L.PUSH && snapshot.line !== L.PUSH_SOURCE) return false;
        const p = snapshot.info.pushed;
        return p.row === e.row && p.col === e.col && e.f === snapshot.info.f;
    }

    // Short value shown at the end of the line just executed
    function lineNote(snap) {
        const { info, vars } = snap;
        const yesNo = (v, yes) => (v ? `true${yes ? ' → ' + yes : ''}` : 'false');
        if (isBfs()) {
            switch (snap.line) {
                case B.ENTRY: return `target ${cellText(view.target)}`;
                case B.PUSH_SOURCE: return cellText(snap.source);
                case B.WHILE: return info.result ? `true (${info.size})` : 'false';
                case B.POP: return cellText(vars.c);
                case B.SET_VISITED: return cellText(vars.c);
                case B.IF_TARGET: return yesNo(info.result, 'found');
                case B.FOR: return `${cellText(vars.n)} ${DIR_NAMES[vars.dir]}`;
                case B.COND: return yesNo(info.result);
                case B.PUSH: return cellText(vars.n);
                case B.FAIL: return 'false';
                default: return '';
            }
        }
        switch (snap.line) {
            case L.ENTRY: return `target ${cellText(view.target)}`;
            case L.INIT: return 'g = 0';
            case L.PUSH_SOURCE: return `f = ${info.f}`;
            case L.WHILE: return info.result ? `true (${info.size})` : 'false';
            case L.POP: return `${cellText(vars.c)}  f = ${vars.cF}`;
            case L.IF_VISITED: return yesNo(info.result, 'skip');
            case L.SET_VISITED: return cellText(vars.c);
            case L.IF_TARGET: return yesNo(info.result, 'break');
            case L.FOR: return `${cellText(vars.n)} ${DIR_NAMES[vars.dir]}`;
            case L.NEW_G: return `g = ${vars.g}`;
            case L.COND: return yesNo(info.result);
            case L.SET_PARENT: return info.oldParent ? `was ${cellText(info.oldParent)}` : cellText(vars.c);
            case L.SET_G: return `g[n] = ${vars.g}`;
            case L.PUSH: return `f = ${vars.g} + ${vars.h} = ${vars.f}`;
            case L.FAIL: return info.result ? 'true → -1' : 'false';
            case L.BT_START: return cellText(vars.cell);
            case L.BT_WHILE: return String(!!info.result);
            case L.BT_ADD: return cellText(info.added);
            case L.BT_NEXT: return cellText(vars.cell);
            case L.RETURN: return String(info.result);
            default: return '';
        }
    }

    // Variables of the search at this step; changed = set by the line just executed.
    // Stage 1 shows the frontier (first) and the search's variables, stage 2 the backtracking's.
    // 'frontier' is drawn as a list of entries (see drawWatchFrontier).
    function watchRows(snap, target) {
        const rows = [];
        const { line, vars, info } = snap;
        if (isBfs()) {
            // c (the current slot, empty until the first pop) and the frontier first, so they
            // stay in place while the rows below come and go
            rows.push(['c', null, line === B.POP || line === B.SET_VISITED]);
            if (frontierOn()) rows.push(['frontier', null, line === B.POP || line === B.PUSH || line === B.PUSH_SOURCE]);
            rows.push(['target', cellText(target), false]);
            if (vars.n) rows.push(['n', `${cellText(vars.n)}   ${DIR_NAMES[vars.dir]}`, line === B.FOR]);
            if (line === B.COND) {
                rows.push(['check', `walkable(n) ${tick(info.walk)}  not visited[n] ${tick(!info.seen)}  n ∉ frontier ${tick(!info.inF)}`, true]);
            }
            if (line === B.IF_TARGET && info.result) rows.push(['return', 'true (target reached)', true]);
            if (line === B.FAIL) rows.push(['return', 'false (target not reached)', true]);
            return rows;
        }
        // the frontier first, so it stays in place while the rows below come and go
        if (frontierOn() && line < L.BT_START) {
            rows.push(['frontier', null, line === L.POP || line === L.PUSH || line === L.PUSH_SOURCE]);
        }
        rows.push(['target', cellText(target), false]);
        if (line >= L.BT_START) {
            rows.push(['cell', cellText(vars.cell), line === L.BT_START || line === L.BT_NEXT]);
            if (line === L.RETURN) rows.push(['return', `${info.result} (path length)`, true]);
            return rows;
        }
        if (vars.c) rows.push(['c', `${cellText(vars.c)}   f = ${vars.cF}`, line === L.POP]);
        if (vars.n) rows.push(['n', `${cellText(vars.n)}   ${DIR_NAMES[vars.dir]}`, line === L.FOR]);
        if (vars.g !== undefined) rows.push(['g', String(vars.g), line === L.NEW_G]);
        if (vars.f !== undefined) rows.push(['f', `g + h(n) = ${vars.g} + ${vars.h} = ${vars.f}`, line === L.PUSH]);
        if (line === L.COND) {
            // each part of the condition, ✓ when it holds
            let check = `walkable(n) ${tick(info.walk)}  not visited[n] ${tick(!info.seen)}`;
            check += info.nInFrontier
                ? `  g < g[n]: ${vars.g} < ${info.oldG} ${tick(info.shorter)}`
                : '  n ∉ frontier ✓';
            rows.push(['check', check, true]);
        }
        if (line === L.FAIL && info.result) rows.push(['return', '-1 (target not reached)', true]);
        return rows;
    }

    // The frontier as a variable: its entries in pop order (▶ = next), coloured like the
    // frontier cells, f in purple; outdated copies crossed out, the entry just pushed
    // outlined in green. At most `maxLines` lines; returns the lines used.
    function drawWatchFrontier(snap, x, y, w, lineH, font, maxLines) {
        const entries = snap.frontier;
        const queue = isBfs();   // no priorities; ends with an empty place for the next push
        if (!entries.length && !queue) {
            panelText('empty', x, y + lineH / 2, font, 'rgba(255, 255, 255, 0.5)');
            return 1;
        }
        const chipH = lineH - 6, pad = 6, gap = 8, arrowW = 14;
        const chip = (e) => {
            const label = cellText(e);
            const lw = textWidth(label, font, 'bold');
            const fw = queue ? 0 : textWidth(String(e.f), font, 'bold');
            return { label, lw, fw, w: pad + lw + (queue ? 0 : 6 + fw) + pad };
        };
        // after a pop the chips slide left into the place it left
        const popped = queue && snap.vars && snap.vars.c;
        let cx = x + arrowW + (popped ? (chip(popped).w + gap) * queueSlide() : 0), line = 0;
        for (let k = 0; k < entries.length; ++k) {
            const e = entries[k];
            const c = chip(e);
            if (cx + c.w > x + w && cx > x + arrowW) {
                if (line + 1 >= maxLines) {   // no room left: how many more
                    const more = `+ ${entries.length - k} more`;
                    panelText(more, cx, y + line * lineH + lineH / 2, font - 1, 'rgba(255, 255, 255, 0.7)');
                    hitboxes.push({ x: cx, y: y + line * lineH + 3, w: textWidth(more, font - 1), h: chipH,
                        slot: true, more: true });
                    return maxLines;
                }
                line++;
                cx = x + arrowW;
            }
            const top = y + line * lineH + 3;
            const cy = top + chipH / 2 + 1;
            if (k === 0) {   // next to be popped
                ctx.fillStyle = '#ffffff';
                ctx.beginPath();
                ctx.moveTo(x, cy - 6);
                ctx.lineTo(x + 10, cy);
                ctx.lineTo(x, cy + 6);
                ctx.fill();
            }
            hitboxes.push({ x: cx, y: top, w: c.w, h: chipH, row: e.row, col: e.col, order: e.order });
            if (isFlying(e)) {   // on its way from the board: its place, waiting for it
                drawSlot(cx, top, c.w, chipH);
                cx += c.w + gap;
                continue;
            }
            ctx.fillStyle = e.outdated ? 'rgba(255, 255, 255, 0.1)' : 'rgba(255, 196, 0, 0.85)';
            ctx.beginPath();
            ctx.roundRect(cx, top, c.w, chipH, 4);
            ctx.fill();
            const hovered = isHovered(e.row, e.col);
            if (hovered || isPushed(snap, e)) {
                ctx.lineWidth = 2.5;
                ctx.strokeStyle = hovered ? '#ffffff' : PUSHED_COLOR;
                ctx.stroke();
            }
            const ink = e.outdated ? 'rgba(255, 255, 255, 0.45)' : '#1b1f27';
            panelText(c.label, cx + pad, cy, font, ink, 'bold');
            if (!queue) panelText(String(e.f), cx + pad + c.lw + 6, cy, font, e.outdated ? ink : FRONTIER_F_COLOR, 'bold');
            if (e.outdated) {
                ctx.fillStyle = ink;
                ctx.fillRect(cx + pad - 2, cy - 1, c.lw + 4, 2);
            }
            cx += c.w + gap;
        }
        if (queue && !flying()) {   // the empty place at the end (while a cell flies in, its own)
            const tw = pad + textWidth(cellText({ row: 10, col: 10 }), font, 'bold') + pad;
            if (cx + tw > x + w && cx > x + arrowW) {
                if (line + 1 >= maxLines) return maxLines;
                line++;
                cx = x + arrowW;
            }
            drawSlot(cx, y + line * lineH + 3, tw, chipH);
        }
        return line + 1;
    }

    function drawCodeLine(text, x, y, charW) {
        const tokens = text.match(/\s+|[A-Za-z_][A-Za-z_0-9]*|\d+|./g) || [];
        let col = 0;
        tokens.forEach((tok, k) => {
            let color = CODE_COLORS.name;
            if (CODE_KEYWORDS.has(tok)) color = CODE_COLORS.keyword;
            else if (CODE_CALLS.has(tok) && tokens[k + 1] === '(') color = CODE_COLORS.call;
            else if (/^\d+$/.test(tok)) color = CODE_COLORS.number;
            else if (!/^[A-Za-z_\s]/.test(tok)) color = CODE_COLORS.operator;
            if (!/^\s+$/.test(tok)) {
                ctx.fillStyle = color;
                ctx.fillText(tok, x + col * charW, y);
            }
            col += tok.length;
        });
    }

    // The pseudo code in place of the search tree and the frontier panel: the line just
    // executed is highlighted, with its value at the end, and the variables below (the
    // frontier among them).
    const CODE_ZOOM = 1.25;        // the code is drawn this much larger than the text size
    const FRONTIER_LINES = 3;      // lines of frontier entries at most
    function drawCode(snapshot, target) {
        const box = panelBoxes().tree;
        const s = viewOptions.textScale;
        // sizes before scaling
        const FONT_SIZE = 15, LINE_H = 23, TITLE_H = 34, GUTTER = 26, WATCH_H = 26, WATCH_FONT = 16;
        ctx.font = `${FONT_SIZE}px ${CODE_FONT}`;
        const charW = ctx.measureText('M').width;
        const bfs = isBfs();
        const lines = codeLines();
        const longest = Math.max(...lines.map((t) => t.length));
        const watch = snapshot ? watchRows(snapshot, target) : [];
        const needW = GUTTER + longest * charW + 4;
        // room for the larger of the two stages, so the size stays put: stage 1 is the
        // code up to line 15 with up to 7 variables (the frontier on 3 lines), stage 2 all
        // of the code with 3 variables
        // (BFS: one stage, the code with up to 5 variables)
        const stage1 = TITLE_H + (L.FAIL + 2) * LINE_H + 8 + (1 + 6 + FRONTIER_LINES + 1) * WATCH_H;
        const stage2 = TITLE_H + (CODE_LINES.length + 2) * LINE_H + 8 + (1 + 3) * WATCH_H;
        const needH = bfs ? TITLE_H + lines.length * LINE_H + 8 + (1 + 5 + FRONTIER_LINES + 1) * WATCH_H
            : Math.max(stage1, stage2);
        // as large as the text size asks, smaller when it does not fit
        const scale = Math.min(s * CODE_ZOOM, box.w / needW, box.h / needH);
        inPanelScale(box, (b) => {
            sectionTitle('Pseudo code', b);
            const active = snapshot ? linesOf(snapshot.line) : [];
            // a condition's line turns green or red with its result
            const note = snapshot ? lineNote(snapshot) : '';
            const isBool = /^(true|false)/.test(note);
            const noteColor = isBool ? (note.startsWith('true') ? OK_COLOR : NO_COLOR) : '#ffc400';
            const lineTint = !isBool ? 'rgba(255, 196, 0, 0.22)'
                : note.startsWith('true') ? 'rgba(61, 220, 95, 0.22)' : 'rgba(255, 77, 77, 0.25)';
            const stage = !snapshot ? 0 : !bfs && snapshot.line >= L.BT_START ? 2 : 1;
            let y = b.y + TITLE_H;
            const row = (fn) => { fn(y + LINE_H / 2); y += LINE_H; };
            const stageTitle = (n, text) => row((cy) => {
                panelText(text, b.x + GUTTER, cy, 14, stage === n ? '#ffffff' : 'rgba(255, 255, 255, 0.45)', 'bold');
            });
            let noteY = null;
            lines.forEach((text, id) => {
                // stage 2 appears once the search loop is over and the backtracking starts
                if (!bfs) {
                    if (id >= L.BT_START && stage !== 2) return;
                    if (id === L.INIT) stageTitle(1, 'Stage 1 – search until the target is popped');
                    if (id === L.BT_START) stageTitle(2, 'Stage 2 – backtrack the path');
                }
                row((cy) => {
                    const on = active.includes(id);
                    if (on) {
                        ctx.fillStyle = lineTint;
                        ctx.fillRect(b.x, cy - LINE_H / 2, b.w, LINE_H);
                        ctx.fillStyle = noteColor;
                        ctx.fillRect(b.x, cy - LINE_H / 2, 3, LINE_H);
                    }
                    if (on && id === active[0]) {   // the debugger's arrow
                        ctx.fillStyle = '#ffc400';
                        ctx.beginPath();
                        ctx.moveTo(b.x + 7, cy - 6);
                        ctx.lineTo(b.x + 17, cy);
                        ctx.lineTo(b.x + 7, cy + 6);
                        ctx.fill();
                    } else if (id > 0) {
                        panelText(String(id), b.x + GUTTER - 6, cy, 12, 'rgba(255, 255, 255, 0.35)', '', 'right');
                    }
                    ctx.font = `${id === 0 ? 'bold ' : ''}${FONT_SIZE}px ${CODE_FONT}`;
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'middle';
                    drawCodeLine(text, b.x + GUTTER, cy, charW);
                    if (on && id === active[active.length - 1]) noteY = { cy, end: b.x + GUTTER + text.length * charW };
                });
            });

            // value of the line just executed, at its end
            if (snapshot && noteY && note) {
                ctx.font = `bold 13px ${FONT}`;
                const w = ctx.measureText(note).width + 12;
                const x = Math.min(noteY.end + 16, b.x + b.w - w - 4);
                ctx.fillStyle = noteColor;
                ctx.beginPath();
                ctx.roundRect(x, noteY.cy - 9, w, 18, 9);
                ctx.fill();
                panelText(note, x + w / 2, noteY.cy + 1, 13, '#1b1f27', 'bold', 'center');
            }

            // variables
            if (!snapshot) {
                panelText(`Search 0: the turn before its first ${algoName()} search`, b.x, y + 14, 14, 'rgba(255, 255, 255, 0.5)');
                return;
            }
            y += 8;
            panelText('Variables', b.x, y + WATCH_H / 2, WATCH_FONT + 1, '#ffffff', 'bold');
            y += WATCH_H;
            const nameW = 100;
            for (const [name, value, changed] of watch) {
                const cy = y + WATCH_H / 2;
                ctx.font = `${WATCH_FONT}px ${CODE_FONT}`;
                ctx.textAlign = 'left';
                ctx.textBaseline = 'middle';
                ctx.fillStyle = changed ? '#ffc400' : '#82aaff';
                ctx.fillText(name, b.x + 8, cy);
                if (name === 'frontier') {
                    y += WATCH_H * drawWatchFrontier(snapshot, b.x + 8 + nameW, y, b.w - 8 - nameW, WATCH_H,
                        WATCH_FONT - 1, FRONTIER_LINES);
                    continue;
                }
                if (name === 'c' && value === null) {   // BFS: the current slot
                    const font = WATCH_FONT - 1;
                    const label = snapshot.vars.c ? cellText(snapshot.vars.c) : cellText({ row: 10, col: 10 });
                    drawCurrent(snapshot, b.x + 8 + nameW + 14, y + 3, 6 + textWidth(label, font, 'bold') + 6,
                        WATCH_H - 6, font, false);
                    y += WATCH_H;
                    continue;
                }
                panelText(value, b.x + 8 + nameW, cy, WATCH_FONT, changed ? '#ffc400' : '#e8ecf2', changed ? 'bold' : '',
                    'left', b.w - 8 - nameW);
                y += WATCH_H;
            }
        }, scale);
    }

    // On every cell the search has reached, what the cell menu (right click) asks for: its
    // depth, F when it is in the frontier, V when visited. One of them alone is big in the
    // middle as the depths always were; more of them are smaller, on up to two lines. A*'s
    // heuristic h (the Manhattan distance to the target) goes in the bottom right corner, red.
    function drawCellInfo(snapshot, target) {
        const info = cellInfo();
        const chosen = ['depth', 'fv'].filter((k) => info[k]).length;
        const showH = !!info.h && !!target;
        if (!chosen && !showH) return;
        for (let row = 0; row < HEIGHT; ++row) {
            for (let col = 0; col < WIDTH; ++col) {
                const i = row * WIDTH + col;
                if (showH && snapshot.depth[i] >= 0) {
                    ctx.textAlign = 'right';
                    ctx.textBaseline = 'alphabetic';
                    const h = Math.abs(row - target.row) + Math.abs(col - target.col);
                    outlinedText(String(h), cellX(col) + CELL - 11, cellY(row) + CELL - 12,   // inside the outlines
                        `bold ${ts(21)}px ${FONT}`, H_COLOR, '#000000', ts(4));
                }
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                const items = [];
                if (info.depth && snapshot.depth[i] >= 0) items.push(String(snapshot.depth[i]));
                if (info.fv && snapshot.inFrontier[i]) items.push('F');
                if (info.fv && snapshot.visited[i]) items.push('V');
                if (!items.length) continue;
                // one line while it stays clear of the parent arrows, else the depth over F V
                let size = ts(chosen === 1 ? 44 : 30);
                let lines = [items.join(' ')];
                ctx.font = `bold ${size}px ${FONT}`;
                if (items.length > 1 && ctx.measureText(lines[0]).width > CELL * 0.56) {
                    size = ts(26);
                    lines = info.depth && snapshot.depth[i] >= 0 ? [items[0], items.slice(1).join(' ')] : [items.join(' ')];
                }
                const lineH = size * 1.05;
                lines.forEach((text, k) => {
                    const y = cellY(row) + CELL / 2 + 2 + (k - (lines.length - 1) / 2) * lineH;
                    outlinedText(text, cellX(col) + CELL / 2, y, `bold ${size}px ${FONT}`, '#ffffff', '#000000',
                        ts(chosen === 1 ? 6 : 5));
                });
            }
        }
    }

    // Parent pointers on the board: from a cell to the cell it was reached from (A*: the
    // parent just set yellow; BFS: the one of the cell just pushed for the first time)
    function drawParentArrows(snap) {
        let justSet = -1;
        if (snap.vars && snap.vars.n) {
            const ni = snap.vars.n.row * WIDTH + snap.vars.n.col;
            const ci = snap.vars.c ? snap.vars.c.row * WIDTH + snap.vars.c.col : -1;
            if (isBfs() ? snap.line === B.PUSH && snap.parent[ni] === ci
                : snap.line === L.SET_PARENT || snap.line === L.SET_G || snap.line === L.PUSH) justSet = ni;
        }
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 0; i < snap.parent.length; ++i) {
            const p = snap.parent[i];
            if (p < 0) continue;
            const row = Math.floor(i / WIDTH), col = i % WIDTH;
            const dr = Math.floor(p / WIDTH) - row, dc = (p % WIDTH) - col;
            const cx = cellX(col) + CELL / 2, cy = cellY(row) + CELL / 2;
            const x1 = cx + dc * CELL * 0.36, y1 = cy + dr * CELL * 0.36;   // clear of the text in the middle
            const x2 = cx + dc * CELL * 0.68, y2 = cy + dr * CELL * 0.68;
            const color = i === justSet ? '#ffc400' : snap.onPath[i] ? NODE_COLORS[FLAG_PATH] : '#ffffff';
            const head = 11;
            // a perpendicular for the arrow head
            const px = -dr, py = dc;
            for (const [stroke, width] of [['#000000', 8], [color, 4]]) {
                ctx.strokeStyle = stroke;
                ctx.fillStyle = stroke;
                ctx.lineWidth = width;
                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2 - dc * head * 0.6, y2 - dr * head * 0.6);
                ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(x2, y2);
                ctx.lineTo(x2 - dc * head + px * head * 0.7, y2 - dr * head + py * head * 0.7);
                ctx.lineTo(x2 - dc * head - px * head * 0.7, y2 - dr * head - py * head * 0.7);
                ctx.closePath();
                if (stroke === '#000000') ctx.stroke();
                ctx.fill();
            }
        }
        ctx.restore();
    }

    // c, n and cell of the pseudo code on the board
    function markCell(cell, color, tag, dashed) {
        const x = cellX(cell.col), y = cellY(cell.row);
        ctx.save();
        ctx.lineWidth = 10;
        ctx.strokeStyle = '#000000';
        ctx.strokeRect(x + 4, y + 4, CELL - 8, CELL - 8);
        ctx.lineWidth = 6;
        ctx.strokeStyle = color;
        if (dashed) ctx.setLineDash([14, 8]);
        ctx.strokeRect(x + 4, y + 4, CELL - 8, CELL - 8);
        ctx.setLineDash([]);
        // the variable's name on the top edge
        const size = ts(18);
        ctx.font = `bold ${size}px ${FONT}`;
        const w = ctx.measureText(tag).width + size * 0.8;
        const h = size * 1.3;
        ctx.fillStyle = color;
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(x + CELL / 2 - w / 2, y - h / 2 + 4, w, h, h / 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#1b1f27';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, x + CELL / 2, y + 5);
        ctx.restore();
    }

    function drawDebugMarks(snap) {
        const { line, vars } = snap;
        if (isBfs()) {
            if (line === B.PUSH_SOURCE) markCell(snap.source, CUR_COLOR, 'source', false);
            if (line >= B.POP && line <= B.PUSH && vars.c) markCell(vars.c, CUR_COLOR, 'c', false);
            if (line >= B.FOR && line <= B.PUSH && vars.n) {
                markCell(vars.n, line < B.COND ? N_COLOR : vars.ok ? OK_COLOR : NO_COLOR, 'n', true);
            }
            return;
        }
        if (line === L.INIT || line === L.PUSH_SOURCE) markCell(snap.source, CUR_COLOR, 'source', false);
        if (line >= L.POP && line <= L.PUSH && vars.c) markCell(vars.c, CUR_COLOR, 'c', false);
        if (line >= L.FOR && line <= L.PUSH && vars.n) {
            const color = line < L.COND ? N_COLOR : vars.ok ? OK_COLOR : NO_COLOR;
            markCell(vars.n, color, 'n', true);
        }
        if (line >= L.BT_START && line <= L.BT_NEXT && vars.cell) markCell(vars.cell, CELL_MARK_COLOR, 'cell', false);
    }

    // Outline of the board cell hovered in the frontier or the tree
    function drawCellHighlight(cell) {
        ctx.lineWidth = 9;
        ctx.strokeStyle = '#000000';
        ctx.strokeRect(cellX(cell.col) + 4, cellY(cell.row) + 4, CELL - 8, CELL - 8);
        ctx.lineWidth = 5;
        ctx.strokeStyle = '#ffffff';
        ctx.strokeRect(cellX(cell.col) + 4, cellY(cell.row) + 4, CELL - 8, CELL - 8);
    }

    // Manhattan path (horizontal, then vertical) from the hovered cell to the A* target
    function drawManhattanLine(from, to, alpha = 1) {
        const cx = (col) => cellX(col) + CELL / 2;
        const cy = (row) => cellY(row) + CELL / 2;
        const points = [[cx(from.col), cy(from.row)], [cx(to.col), cy(from.row)], [cx(to.col), cy(to.row)]];
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const [color, width] of [['#000000', 14], [HOVER_COLOR, 8]]) {
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            ctx.beginPath();
            ctx.moveTo(points[0][0], points[0][1]);
            ctx.lineTo(points[1][0], points[1][1]);
            ctx.lineTo(points[2][0], points[2][1]);
            ctx.stroke();
            ctx.fillStyle = color;
            for (const [x, y] of [points[0], points[2]]) {
                ctx.beginPath();
                ctx.arc(x, y, width + 2, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.restore();
    }

    // ---------------------------------------------------------------- frontier animation
    // A cell pushed into the frontier flies from the board to its place (BFS: at the end of
    // the queue; A*: where its priority puts it), when the frontier is shown, and a popped
    // one from the front of the frontier into the Current slot, the new c. A pushed cell's
    // place waits for it, outlined; stepping back, or jumping further than one iteration,
    // shows the frontier as it is, unanimated.
    const FLY_MS = 550;
    let flights = [];      // {pop, row, col, order, from, start, dur}; from: where a popped entry was
    let flyPrev = null;    // {key, pushes, pops}: the search and its counts last drawn
    let flyFrame = 0;
    let lastFront = null;  // the front entry of the queue last drawn (the next to be popped)

    const isFlying = (e) => flights.some((f) => !f.pop && f.order === e.order && performance.now() < f.start + f.dur);
    const flying = () => flights.some((f) => !f.pop && performance.now() < f.start + f.dur);
    // A*: after its flight to the end of the frontier, a pushed cell rises to its place
    // one entry at a time: `swaps` swaps of `swapMs` each (sift = all of them), after the
    // flight; a flight is over when both are
    const SWAP_MS = 280;       // one swap with the entry above
    const SIFT_MAX_MS = 2200;  // a long way up goes faster
    const flightEnd = (f) => f.start + f.dur + (f.sift || 0);

    // The row each frontier entry is drawn on (fractional while moving). An entry pushed
    // into A*'s frontier first takes the end – the entries after its place keep theirs,
    // one row up – then swaps with the entry above it, one after the other, until it is
    // in its place: each entry it passes slides down one row while it passes.
    // rowOf(k) for entries[k]; rowOf.rising(k): entries[k] is rising.
    function frontierRows(entries) {
        const now = performance.now();
        const index = new Map(entries.map((e, k) => [e.order, k]));
        const moving = flights
            .filter((f) => !f.pop && f.swaps && now < flightEnd(f) && index.has(f.order))
            .sort((a, b) => a.order - b.order)
            .map((f) => {
                // rows risen so far: whole swaps done, the current one eased
                const t = Math.max(0, Math.min(f.swaps, (now - f.start - f.dur) / f.swapMs));
                const whole = Math.floor(t);
                return { k: index.get(f.order), up: whole >= f.swaps ? f.swaps : whole + easeInOut(t - whole), swaps: f.swaps };
            });
        const still = (j) => !moving.some((m) => m.k === j);
        // entries in place after k: the entry passed first is the last one
        const after = (k) => entries.reduce((a, e, j) => a + (j > k && still(j) ? 1 : 0), 0);
        const rowOf = (k) => {
            const r = moving.findIndex((m) => m.k === k);
            if (r >= 0) return entries.length - moving.length + r - moving[r].up;
            const s = after(k);   // the swap that passes entries[k]
            return k - moving.reduce((a, m) => a + (m.k < k ? 1 - Math.min(1, Math.max(0, m.up - s)) : 0), 0);
        };
        rowOf.rising = (k) => moving.some((m) => m.k === k && m.up > 0 && m.up < m.swaps);
        return rowOf;
    }
    const easeInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
    // 1 → 0 while the queue closes the place a pop left (with the popped cell's flight)
    function queueSlide() {
        const f = flights.find((g) => g.pop);
        if (!f) return 0;
        const p = (performance.now() - f.start) / f.dur;
        return p <= 0 ? 1 : p >= 1 ? 0 : 1 - easeInOut(p);
    }

    function trackPushes(snapshot) {
        const key = `${replayId}-${myId}-${viewOptions.algo}-${viewOptions.panel}-${state.turn}-${state.run}`;
        const pushes = snapshot && snapshot.pushes !== undefined ? snapshot.pushes : 0;
        const pops = snapshot ? snapshot.iterations : 0;
        const prev = flyPrev;
        const front = lastFront;
        flyPrev = { key, pushes, pops };
        if (!prev || prev.key !== key || pushes < prev.pushes || pops < prev.pops) { flights = []; return; }
        // A*'s pseudo code shows c as a value, not a slot: no flights there
        if (!snapshot || !frontierOn() || (!isBfs() && codeMode())) return;   // search 0: no search
        // while playing, done before the next step (A*: the flight and the rise together)
        let dur = playback.mode ? Math.min(FLY_MS, 700 / speed()) : FLY_MS;
        const sifts = !isBfs() && !codeMode();
        const siftBudget = playback.mode ? dur * 0.45 : SIFT_MAX_MS;
        if (sifts && playback.mode) dur *= 0.55;
        const now = performance.now();
        let start = now;
        const popped = snapshot.vars && snapshot.vars.c;
        if (pops === prev.pops + 1 && popped && front) {
            flights.push({ pop: true, row: popped.row, col: popped.col, from: front, start, dur });
            start += dur * 0.6;
        }
        if (pushes === prev.pushes || pushes - prev.pushes > 4) return;
        snapshot.frontier.filter((e) => e.order >= prev.pushes).forEach((e, k) => {
            // A*: one swap for every entry already there that it goes before
            const swaps = !sifts ? 0
                : snapshot.frontier.slice(snapshot.frontier.indexOf(e) + 1).filter((x) => x.order < prev.pushes).length;
            const swapMs = swaps ? Math.min(SWAP_MS, siftBudget / swaps) : 0;
            flights.push({ row: e.row, col: e.col, f: e.f, order: e.order, start: start + k * dur * 0.25, dur,
                swaps, swapMs, sift: swaps * swapMs });
        });
    }

    // the place an entry will take, outlined
    function drawSlot(x, y, w, h) {
        ctx.save();
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(255, 196, 0, 0.8)';
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 4);
        ctx.stroke();
        ctx.restore();
    }

    function drawFlights() {
        if (!flights.length) return;
        const now = performance.now();
        flights = flights.filter((f) => now < flightEnd(f));
        const ease = easeInOut;
        for (const f of flights) {
            const p = (now - f.start) / f.dur;
            if (p < 0 || p >= 1) continue;   // not yet, or rising in the frontier (drawn there)
            const cell = { x: cellX(f.col) + 6, y: cellY(f.row) + CELL / 2 - 26, w: CELL - 12, h: 52 };
            const slot = f.pop ? hitboxes.find((b) => b.current) || cell
                : hitboxes.find((b) => b.order === f.order) || hitboxes.find((b) => b.more);
            if (!slot) continue;
            const e = ease(Math.min(1, p));
            // pushed: from the board cell to the queue, shrinking into the entry;
            // popped: from the front of the queue into the current slot
            const from = f.pop ? f.from : cell;
            const x = from.x + (slot.x - from.x) * e, y = from.y + (slot.y - from.y) * e;
            const w = from.w + (slot.w - from.w) * e, h = from.h + (slot.h - from.h) * e;
            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
            ctx.shadowBlur = 12;
            ctx.fillStyle = 'rgba(255, 196, 0, 0.85)';
            ctx.beginPath();
            ctx.roundRect(x, y, w, h, 4);
            ctx.fill();
            ctx.restore();
            // the same element as the entry: its label in its place and size (scaled with it)
            const k = h / slot.h;
            if (codeMode()) {   // a chip: 15px text, 6px padding in 20px
                panelText(cellText(f), x + slot.h * 0.3 * k, y + h / 2 + 1, slot.h * 0.75 * k, '#1b1f27', 'bold', 'left', w);
            } else {            // a queue entry, drawn at the text size (s)
                const sc = viewOptions.textScale;
                const size = Math.min(24, (slot.h / sc + 4) * 0.62) * sc * k;
                const fw = f.pop || f.f === null || f.f === undefined ? 0
                    : panelText(String(f.f), x + w - 8 * sc * k, y + h / 2 + 1, size, FRONTIER_F_COLOR, 'bold', 'right');
                drawEntryLabel(f.row, f.col, x + 8 * sc * k, y + h / 2 + 1, size, '#1b1f27', w - 16 * sc * k - fw, false);
            }
        }
        if (flights.length && !flyFrame) {
            flyFrame = requestAnimationFrame(() => { flyFrame = 0; render(); });
        }
    }

    function render() {
        const turn = replay.turns[state.turn];
        const info = turnInfo(state.turn);
        const run = runOf(state.turn, state.run);

        let snapshot = null;
        let best = null;
        if (run) {
            const finished = usesSteps()
                ? state.step >= lastStep(state.turn, state.run)
                : state.iter === lastIter(state.turn, state.run);
            snapshot = usesSteps()
                ? (isBfs() ? HSCore.bfsDebug : HSCore.aStarDebug)(info.chars, info.player, run.target, state.step)
                : (isBfs() ? HSCore.bfs : HSCore.aStar)(info.chars, info.player, run.target, state.iter);
            // Best target known at this step: after the previous searches, plus the
            // current one once it has finished.
            if (finished) best = run.best;
            else if (state.run > 1) best = info.runs[state.run - 2].best;
        }

        view.snapshot = snapshot;   // the tooltip tells the real flags
        view.target = run ? run.target : null;
        // a tree node hovered: its branch from the source shown as the path
        if (snapshot && hover && hover.fromTree && !codeMode()) snapshot = withBranchAsPath(snapshot, hover);

        const targetBoxes = run ? HSCore.boxesInRangeCells(info.chars, run.target.row, run.target.col, info.playerRange, info.items) : [];
        drawBoard(turn, info, snapshot, view.target, targetBoxes);
        trackPushes(snapshot);
        hitboxes = [];
        drawHeader(best);
        if (viewOptions.tree) {
            if (codeMode()) drawCode(snapshot, view.target);
            else drawTree(snapshot, view.target);
        }
        if (frontierOn() && !codeMode()) drawFrontier(snapshot);
        const front = hitboxes.find((b) => b.order !== undefined);
        lastFront = front ? { x: front.x, y: front.y, w: front.w, h: front.h } : null;
        // A*: while a pushed cell goes into the frontier, its h – the Manhattan line to the
        // target – fades in and out (under the flying cell)
        if (!isBfs() && view.target) {
            const now = performance.now();
            for (const f of flights) {
                if (f.pop || now < f.start || now >= flightEnd(f)) continue;
                const p = (now - f.start) / (flightEnd(f) - f.start);
                drawManhattanLine(f, view.target, Math.min(1, p / 0.2, (1 - p) / 0.2));
            }
        }
        drawFlights();
        if (hover && hover.fromPanel) drawCellHighlight(hover);
        // the Manhattan line is shown and hidden together with the tooltip (double click);
        // BFS has no heuristic
        if (hover && tooltipEnabled && view.target && snapshot && !isBfs()) {
            const i = hover.row * WIDTH + hover.col;
            if (snapshot.inFrontier[i] || snapshot.visited[i]) drawManhattanLine(hover, view.target);
        }
        updateControls();
        updateTooltip();
        writeHash();
    }

    // ---------------------------------------------------------------- controls
    const $ = (id) => document.getElementById(id);

    let draggedSlider = null;

    function setSlider(slider, min, max, value) {
        if (slider.min !== String(min)) slider.min = String(min);
        if (slider.max !== String(max)) slider.max = String(max);
        if (slider !== draggedSlider && slider.value !== String(value)) slider.value = String(value);
        const disabled = max <= min;
        if (slider.disabled !== disabled) slider.disabled = disabled;
    }

    const ICON_PLAY = '<svg class="icon" viewBox="0 0 24 24"><path d="M7 4v16l13-8z"/></svg>';
    const ICON_PAUSE = '<svg class="icon" viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/></svg>';

    function updateControls() {
        const runs = runCount(state.turn);
        const iters = lastIter(state.turn, state.run);
        $('turn-value').textContent = `${state.turn + 1} / ${replay.turns.length}`;
        $('run-value').textContent = `${state.run} / ${runs}`;
        $('run-head').textContent = `${algoName()} search`;
        $('iter-value').textContent = state.run > 0 ? `${state.iter} / ${iters}` : '–';

        setSlider($('turn-slider'), 1, replay.turns.length, state.turn + 1);
        setSlider($('run-slider'), 0, runs, state.run);
        setSlider($('iter-slider'), 0, iters, state.iter);
        const steps = lastStep(state.turn, state.run);
        $('step-group').hidden = !usesSteps();
        $('step-head').textContent = codeMode() ? 'Pseudo-code line' : 'Step';
        $('step-value').textContent = state.run > 0 ? `${state.step} / ${steps}` : '–';
        setSlider($('step-slider'), 0, steps, state.step);

        const atStart = state.turn === 0 && state.run === 0 && state.iter === 0 && state.step === 0;
        const atEnd = state.turn === lastTurn() && state.run >= runs && state.iter >= iters &&
            (!usesSteps() || state.step >= lastStep(state.turn, state.run));
        document.querySelector('[data-action="prev-turn"]').disabled = state.turn === 0;
        document.querySelector('[data-action="next-turn"]').disabled = state.turn === lastTurn();
        document.querySelector('[data-action="prev-run"]').disabled = atStart;
        document.querySelector('[data-action="next-run"]').disabled = state.turn === lastTurn() && state.run >= runs;
        document.querySelector('[data-action="prev-iter"]').disabled = atStart;
        document.querySelector('[data-action="next-iter"]').disabled = atEnd;
        document.querySelector('[data-action="prev-step"]').disabled = atStart;
        document.querySelector('[data-action="next-step"]').disabled = atEnd;

        document.querySelectorAll('[data-play]').forEach((b) => {
            const playing = b.dataset.play === playback.mode;
            b.classList.toggle('playing', playing);
            const icon = playing ? ICON_PAUSE : ICON_PLAY;
            if (b.dataset.icon !== icon) { b.innerHTML = icon; b.dataset.icon = icon; }
            b.title = playing ? 'Pause' : b.dataset.title;
        });
    }

    // the frame with the pen's drawings (not the laser)
    function frameCanvas() {
        const out = document.createElement('canvas');
        out.width = 1920;
        out.height = 1080;
        const c = out.getContext('2d');
        c.drawImage(canvas, 0, 0);
        drawStrokes(c);
        return out;
    }

    // Ctrl+C: the frame (as the saved PNG) to the clipboard, to paste into slides
    function copyFrame() {
        if (!navigator.clipboard || !window.ClipboardItem) {
            showToast('This browser cannot copy images (Save PNG in the menu instead)');
            return;
        }
        const blob = new Promise((resolve) => frameCanvas().toBlob(resolve, 'image/png'));
        navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
            .then(() => showToast('Copied the view to the clipboard'))
            .catch((err) => showToast(`Could not copy the view: ${err.message}`));
    }

    function savePng() {
        frameCanvas().toBlob((blob) => {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            const step = usesSteps() ? `_step${state.step}` : '';
            a.download = `hypersonic_${replay.gameId}_${viewOptions.algo}_turn${state.turn + 1}_search${state.run}_iter${state.iter}${step}.png`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }, 'image/png');
    }

    const actions = {
        'prev-turn': prevTurn, 'next-turn': nextTurn,
        'prev-run': prevRun, 'next-run': nextRun,
        'prev-iter': prevIter, 'next-iter': nextIter,
        'prev-step': prevStep, 'next-step': nextStep,
    };

    // ---------------------------------------------------------------- playback
    // iter: every A* iteration of every search of every turn (the whole animation)
    // run:  search by search, each shown finished (path found / search exhausted)
    // turn: turn by turn
    const playback = { mode: null, timer: null };

    const stepKey = () => `${state.turn}-${state.run}-${state.iter}-${state.step}`;

    function playStep() {
        const before = stepKey();
        if (playback.mode === 'step') {
            nextStep();
        } else if (playback.mode === 'iter') {
            nextIter();
        } else if (playback.mode === 'run') {
            const finished = usesSteps()
                ? state.step >= lastStep(state.turn, state.run)
                : state.iter >= lastIter(state.turn, state.run);
            if (finished) nextRun();
            state.iter = lastIter(state.turn, state.run);
            state.step = lastStep(state.turn, state.run);
        } else if (playback.mode === 'turn') {
            nextTurn();
        }
        if (stepKey() === before) {
            stop();
        }
        render();
    }

    function speed() {
        return Number($('speed-slider').value);
    }

    function schedule() {
        clearTimeout(playback.timer);
        playback.timer = setTimeout(() => {
            playStep();
            if (playback.mode) schedule();
        }, 1000 / speed());
    }

    function play(mode) {
        playback.mode = mode;
        schedule();
        render();
    }

    function stop() {
        clearTimeout(playback.timer);
        playback.mode = null;
    }

    function togglePlay(mode) {
        if (playback.mode === mode) {
            stop();
            render();
        } else {
            play(mode);
        }
    }

    function updateSpeedLabel() {
        $('speed-value').textContent = `${speed()}/s`;
    }

    // ---------------------------------------------------------------- input
    // The key pressed, for the shortcuts: e.key, except when the keyboard layout gives a
    // character that is not ASCII (Cyrillic, …): then the key at that place on an English
    // layout (e.code), so the shortcuts work whatever the layout.
    const CODE_KEYS = {
        Minus: ['-', '_'], Equal: ['=', '+'], Backquote: ['`', '~'], Slash: ['/', '?'],
        BracketLeft: ['[', '{'], BracketRight: [']', '}'], Semicolon: [';', ':'], Quote: ["'", '"'],
        Comma: [',', '<'], Period: ['.', '>'], Backslash: ['\\', '|'],
    };
    function layoutKey(e) {
        const k = e.key || '';
        if (k.length !== 1 || k.charCodeAt(0) < 128) return k;
        const code = e.code || '';
        const letter = /^Key([A-Z])$/.exec(code);
        if (letter) return e.shiftKey ? letter[1] : letter[1].toLowerCase();
        if (/^Digit\d$/.test(code)) return code.slice(5);
        if (CODE_KEYS[code]) return CODE_KEYS[code][e.shiftKey ? 1 : 0];
        return k;
    }

    function bindControls() {
        document.querySelectorAll('[data-play]').forEach((b) => { b.dataset.title = b.title; });
        updateSpeedLabel();

        $('controls').addEventListener('click', (e) => {
            const button = e.target.closest('button');
            if (!button || button.disabled) return;
            if (button.dataset.play) { togglePlay(button.dataset.play); return; }
            const action = button.dataset.action;
            stop();
            actions[action]();
            render();
        });

        document.querySelectorAll('.slider-host input[type="range"]').forEach((slider) => {
            slider.addEventListener('pointerdown', () => { draggedSlider = slider; });
        });
        window.addEventListener('pointerup', () => { draggedSlider = null; });
        window.addEventListener('pointercancel', () => { draggedSlider = null; });

        canvas.addEventListener('mousemove', (e) => {
            if (drawing()) return;
            const rect = canvas.getBoundingClientRect();
            const x = (e.clientX - rect.left) * (1920 / rect.width);
            const y = (e.clientY - rect.top) * (1080 / rect.height);
            const prev = hover;
            if (x < PANEL_WIDTH) {
                const hit = hitboxes.find((b) => !b.slot && x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);
                hover = hit ? { row: hit.row, col: hit.col, x, y, fromPanel: true, fromTree: !!hit.tree } : null;
            } else {
                const col = Math.floor((x - BOARD_X) / CELL);
                const row = Math.floor((y - BOARD_Y) / CELL);
                hover = (row >= 0 && row < HEIGHT && col >= 0 && col < WIDTH) ? { row, col, x, y } : null;
            }
            const changed = !prev !== !hover || (prev && hover && (prev.row !== hover.row || prev.col !== hover.col || !prev.fromTree !== !hover.fromTree));
            if (changed) render(); else updateTooltip();
        });
        canvas.addEventListener('mouseleave', () => { hover = null; render(); });
        // right click on a board cell: the menu of what the cells show
        canvas.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const { x, y } = stagePoint(e);
            const col = Math.floor((x - BOARD_X) / CELL), row = Math.floor((y - BOARD_Y) / CELL);
            if (x >= BOARD_X && row >= 0 && row < HEIGHT && col >= 0 && col < WIDTH) openCellMenu(x, y);
        });
        bindCellMenu();

        $('turn-slider').addEventListener('input', (e) => {
            stop();
            setRun(Number(e.target.value) - 1, 0, false);
            render();
        });
        $('run-slider').addEventListener('input', (e) => {
            stop();
            setRun(state.turn, Number(e.target.value), false);
            render();
        });
        $('iter-slider').addEventListener('input', (e) => {
            stop();
            state.iter = Number(e.target.value);
            state.step = stepOfIter(state.turn, state.run, state.iter);
            render();
        });
        $('step-slider').addEventListener('input', (e) => {
            stop();
            state.step = Number(e.target.value);
            syncIter();
            render();
        });

        bindMenu();
        bindInk();

        // Ctrl + mouse wheel (or a pinch on a touchpad): text size instead of the browser's zoom
        let wheelSum = 0;
        window.addEventListener('wheel', (e) => {
            if (!e.ctrlKey) return;
            e.preventDefault();
            wheelSum += e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
            if (Math.abs(wheelSum) < 50) return;
            changeTextScale(wheelSum < 0 ? 0.1 : -0.1);
            wheelSum = 0;
        }, { passive: false });

        window.addEventListener('keydown', (e) => {
            const ek = layoutKey(e);   // the key as on an English layout
            if (ek === 'Escape') { closeCellMenu(); toggleMenu(false); toggleSteps(false); toggleHelp(false); return; }
            // F1, F2, …: the algorithm (instead of the browser's help on F1)
            const algo = Object.keys(ALGOS).find((a) => ALGOS[a].key === ek);
            if (algo && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
                e.preventDefault();
                setAlgo(algo);
                return;
            }
            // Ctrl+Z undoes a drawing, Ctrl+Y (or Ctrl+Shift+Z) redoes it
            const lower = ek.toLowerCase();
            if ((e.ctrlKey || e.metaKey) && !e.altKey && (lower === 'z' || lower === 'y')) {
                const t = e.target;
                if (t.tagName === 'INPUT' && t.type === 'text') return;   // undo in the link field
                e.preventDefault();
                if (lower === 'y' || e.shiftKey) redoInk(); else undoInk();
                return;
            }
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (ek === 'c' || ek === 'C')) {
                const t = e.target;
                const typing = t.tagName === 'INPUT' && t.type === 'text';
                const selected = String(window.getSelection ? window.getSelection() : '');
                if (typing || selected) return;   // copying text stays the browser's
                e.preventDefault();
                copyFrame();
                return;
            }
            if ((e.ctrlKey || e.metaKey) && !e.altKey && (ek === 's' || ek === 'S')) {
                e.preventDefault();   // instead of the browser's "Save page"
                saveState();
                return;
            }
            if ((e.ctrlKey || e.metaKey) && !e.altKey && (ek === 'd' || ek === 'D')) {
                e.preventDefault();   // instead of the browser's "Bookmark page"
                setPanel(codeMode() ? 'tree' : 'code');
                return;
            }
            // leave typing / choosing in the menu's fields alone
            const t = e.target;
            if (t.tagName === 'SELECT' || (t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox')) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;   // leave browser shortcuts (Ctrl+D, ...) alone
            if (ek === 'm' || ek === 'M') { toggleMenu(); return; }
            if (ek === 'h' || ek === 'H' || ek === '?') { toggleHelp(); return; }
            if (ek === 'p' || ek === 'P') { setLaser(!viewOptions.laser); return; }
            if (ek === 'c' || ek === 'C' || ek === 'Delete') { clearInk(); return; }
            if (ek === '+' || ek === '=') { changeTextScale(0.1); return; }
            if (ek === '-' || ek === '_') { changeTextScale(-0.1); return; }
            if (ek === '0') { changeTextScale(0); return; }
            // Space: play / pause everything from here on, iteration by iteration (the
            // iteration ▶ of the Steps window), through the searches and the turns
            if (ek === ' ') { e.preventDefault(); togglePlay('iter'); return; }
            if (ek === '`') { toggleSteps(); return; }
            if (ek === 't' || ek === 'T') { setViewOption('tree', !viewOptions.tree); return; }
            if ('fFqQ'.includes(ek)) { toggleFrontier(); return; }
            if (ek === 'i' || ek === 'I') { setViewOption('indices', !viewOptions.indices); return; }
            if (ek === 'o' || ek === 'O') { setViewOption('rewards', !viewOptions.rewards); return; }
            if (ek === 'l' || ek === 'L') {
                setViewOption('treeLayout', viewOptions.treeLayout === 'horizontal' ? 'vertical' : 'horizontal');
                return;
            }
            if (ek === 'x' || ek === 'X') { setViewOption('coords', viewOptions.coords === 'rc' ? 'xy' : 'rc'); return; }
            let action = null;
            // W A S D = the arrows; a presentation clicker's next / previous (PageDown /
            // PageUp) = D / A
            const key = ek === 'PageDown' ? 'd' : ek === 'PageUp' ? 'a' : ek.length === 1 ? ek.toLowerCase() : ek;
            // pseudo code: the arrows step line by line, with Shift iteration by iteration
            const lineSteps = usesSteps() && !e.shiftKey;
            if (key === 'ArrowRight' || key === 'd') action = lineSteps ? 'next-step' : 'next-iter';
            else if (key === 'ArrowLeft' || key === 'a') action = lineSteps ? 'prev-step' : 'prev-iter';
            else if (key === 'w' && e.shiftKey) action = 'next-turn';     // Shift+W / Shift+S: the turns
            else if (key === 's' && e.shiftKey) action = 'prev-turn';
            else if (key === 'ArrowUp' || key === 'w') action = 'next-run';
            else if (key === 'ArrowDown' || key === 's') action = 'prev-run';
            if (!action) return;
            e.preventDefault();
            stop();
            actions[action]();
            render();
        });
    }

    // The current step is kept in the URL hash (#turn-search-iteration; turns from 1, search 0 = before the
    // first search), in pseudo-code mode followed by the line step (#turn-search-iteration-step).
    function readHash() {
        const m = /^#(\d+)-(\d+)-(\d+)(?:-(\d+))?$/.exec(location.hash);
        if (!m) return;
        state.turn = Math.min(Math.max(0, Number(m[1]) - 1), lastTurn());
        state.run = Math.min(Math.max(0, Number(m[2])), runCount(state.turn));
        state.iter = Math.min(Number(m[3]), lastIter(state.turn, state.run));
        state.step = m[4] !== undefined
            ? Math.min(Number(m[4]), lastStep(state.turn, state.run))
            : stepOfIter(state.turn, state.run, state.iter);
        syncIter();
    }

    // Browsers limit how often the History API may be called (Firefox throws after
    // ~200 calls in 10 s), so the hash is written at most a few times per second.
    let hashTimer = null;
    function writeHash() {
        if (hashTimer) return;
        hashTimer = setTimeout(() => {
            hashTimer = null;
            const params = new URLSearchParams(location.search);
            if (replayId) params.set('replay', replayId); else params.delete('replay');
            if (myId) params.set('player', String(myId)); else params.delete('player');
            if (viewOptions.algo !== 'astar') params.set('algo', viewOptions.algo); else params.delete('algo');
            const search = params.toString();
            const step = usesSteps() ? `-${state.step}` : '';
            history.replaceState(null, '',
                `${search ? '?' + search : location.pathname}#${state.turn + 1}-${state.run}-${state.iter}${step}`);
        }, 300);
    }

    // ---------------------------------------------------------------- cell tooltip
    let hover = null;
    let tooltipEnabled = true;
    const tooltip = $('tooltip');
    const ICON_TICK = '<svg class="icon" viewBox="0 0 24 24"><path d="M4 12.5l5 5L20 6.5" fill="none" ' +
        'stroke="#3ddc5f" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const ICON_CROSS = '<svg class="icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" fill="none" ' +
        'stroke="#ff4d4d" stroke-width="3.5" stroke-linecap="round"/></svg>';

    // Same count the bot uses to rank targets; only empty cells are candidates
    function boxesInRange(row, col) {
        const info = turnInfo(state.turn);
        if (!info.player || info.chars[row][col] !== '.') return '–';
        return HSCore.countBoxesInRange(info.chars, row, col, info.playerRange, info.items);
    }

    function updateTooltip() {
        if (!hover || !tooltipEnabled) {
            tooltip.hidden = true;
            return;
        }
        const { row, col } = hover;
        const i = row * WIDTH + col;
        const snap = view.snapshot;
        const yes = (v) => (v ? ICON_TICK : ICON_CROSS);
        const target = view.target;
        const isTarget = !!target && target.row === row && target.col === col;
        const depth = snap ? snap.depth[i] : -1;
        // the cell on one line: "56: (colIdx=4, rowIdx=4)", the index only when the indices
        // are shown, the coordinates in the chosen order
        const coords = viewOptions.coords === 'rc'
            ? `(rowIdx=${row}, colIdx=${col})` : `(colIdx=${col}, rowIdx=${row})`;
        const head = `<div class="cell-head">${viewOptions.indices ? `${cellIndex(row, col)}: ` : ''}${coords}</div>`;
        // BFS keeps only the visited flags
        const rows = isBfs() ? [
            ['Boxes in range', boxesInRange(row, col)],
            ['In frontier', yes(snap && snap.inFrontier[i])],
            ['Visited', yes(snap && snap.visited[i])],
        ] : [
            ['Depth', depth >= 0 ? depth : '–'],
            ['Parent', snap && snap.parent[i] >= 0
                ? cellLabel(Math.floor(snap.parent[i] / WIDTH), snap.parent[i] % WIDTH) : '–'],
            ['Heuristic', target ? Math.abs(row - target.row) + Math.abs(col - target.col) : '–'],
            ['Priority', target && depth >= 0 ? depth + Math.abs(row - target.row) + Math.abs(col - target.col) : '–'],
            ['Boxes in range', boxesInRange(row, col)],
            ['Frontier', yes(snap && snap.inFrontier[i])],
            ['Visited', yes(snap && snap.visited[i])],
            ['On path', yes(snap && snap.onPath[i])],
            ['Target', yes(isTarget)],
        ];
        const line = ([k, v]) => `<div><span>${k}</span><span>${v}</span></div>`;
        let html = head + rows.map(line).join('');

        // Bombs and players standing on the cell
        const name = (owner) => (replay.names && replay.names[owner]) || `Player ${owner}`;
        for (const [type, owner, x, y, param1, param2] of replay.turns[state.turn].entities) {
            if (x !== col || y !== row) continue;
            if (type === 1) {
                html += `<div class="section" style="color:${PLAYER_COLORS[owner]}">Bomb of ${name(owner)}</div>` +
                    [['Timer', param1], ['Range', param2]].map(line).join('');
            } else if (type === 0) {
                html += `<div class="section" style="color:${PLAYER_COLORS[owner]}">${name(owner)}</div>` +
                    [['Bombs left', param1], ['Range', param2]].map(line).join('');
            }
        }
        tooltip.innerHTML = html;
        tooltip.hidden = false;

        // keep the tooltip on the stage: flip to the left/top near the edges. For a frontier entry
        // or tree node it goes next to the board cell, so it does not cover the panel.
        const w = tooltip.offsetWidth, h = tooltip.offsetHeight;
        let left, top;
        if (hover.fromPanel) {
            left = cellX(col) + CELL + 12;
            top = cellY(row);
            if (left + w > 1910) left = cellX(col) - 12 - w;
            if (top + h > 1070) top = 1070 - h;
        } else {
            left = hover.x + 24;
            top = hover.y + 24;
            if (left + w > 1910) left = hover.x - 24 - w;
            if (top + h > 1070) top = hover.y - 24 - h;
        }
        tooltip.style.left = `${left}px`;
        tooltip.style.top = `${top}px`;
    }

    // ---------------------------------------------------------------- laser pointer and pen
    // A transparent canvas on top of everything (the windows too; it lets clicks through).
    // Over the view the cursor is a laser pointer with a fading tail (P turns it off);
    // the left button draws with a pen (a click: a dot), with Shift held in straight lines
    // (horizontal, vertical or diagonal, after the mouse's movement). The drawings stay
    // until C or Delete clears them (Ctrl+Z undoes, Ctrl+Y or Ctrl+Shift+Z redoes, a
    // clear included) and are part of the saved PNG.
    const ink = document.getElementById('ink');
    const inkCtx = ink.getContext('2d');
    const LASER_COLOR = '#ff2a2a';
    const LASER_TAIL_MS = 350;       // how long the tail takes to fade
    const PEN_COLOR = '#ff3df5';
    const PEN_WIDTH = 7;
    let strokes = [];                // [{points: [{x, y}], anchor}] in stage pixels
    const undoStack = [];            // the earlier stroke lists, for Ctrl+Z
    const redoStack = [];            // the lists undone, for Ctrl+Y
    let pen = null;                  // the stroke being drawn
    let laser = null;                // {x, y} while over the view, else null
    let tail = [];                   // laser positions with their time: {x, y, t}
    let inkFrame = 0;

    function stagePoint(e) {
        const rect = canvas.getBoundingClientRect();
        return { x: (e.clientX - rect.left) * (1920 / rect.width), y: (e.clientY - rect.top) * (1080 / rect.height) };
    }

    function strokePath(c, points) {
        c.beginPath();
        c.moveTo(points[0].x, points[0].y);
        if (points.length === 1) c.lineTo(points[0].x + 0.01, points[0].y);
        for (let k = 1; k < points.length; ++k) c.lineTo(points[k].x, points[k].y);
    }

    function drawStrokes(c) {
        c.save();
        c.strokeStyle = PEN_COLOR;
        c.lineWidth = PEN_WIDTH;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.shadowColor = 'rgba(0, 0, 0, 0.6)';
        c.shadowBlur = 4;
        for (const stroke of pendingDot ? [...strokes, pendingDot.stroke] : strokes) {
            // a click's dot is twice as wide as the line, to be seen from afar
            c.lineWidth = stroke.points.length === 1 ? 2 * PEN_WIDTH : PEN_WIDTH;
            strokePath(c, stroke.points);
            c.stroke();
        }
        c.restore();
    }

    function drawInk() {
        inkFrame = 0;
        inkCtx.clearRect(0, 0, 1920, 1080);
        drawStrokes(inkCtx);
        const now = performance.now();
        tail = tail.filter((p) => now - p.t < LASER_TAIL_MS);
        if (viewOptions.laser && !pen) {
            // the tail: a red line thinning and fading towards its end
            inkCtx.save();
            inkCtx.lineCap = 'round';
            inkCtx.strokeStyle = LASER_COLOR;
            for (let k = 1; k < tail.length; ++k) {
                const life = 1 - (now - tail[k].t) / LASER_TAIL_MS;
                inkCtx.globalAlpha = 0.85 * life;
                inkCtx.lineWidth = 3 + 9 * life;
                inkCtx.beginPath();
                inkCtx.moveTo(tail[k - 1].x, tail[k - 1].y);
                inkCtx.lineTo(tail[k].x, tail[k].y);
                inkCtx.stroke();
            }
            inkCtx.restore();
            if (laser) {
                inkCtx.save();
                inkCtx.shadowColor = LASER_COLOR;
                inkCtx.shadowBlur = 18;
                inkCtx.fillStyle = LASER_COLOR;
                inkCtx.beginPath();
                inkCtx.arc(laser.x, laser.y, 8, 0, 2 * Math.PI);
                inkCtx.fill();
                inkCtx.shadowBlur = 0;
                inkCtx.fillStyle = '#ffd0d0';
                inkCtx.beginPath();
                inkCtx.arc(laser.x, laser.y, 3.5, 0, 2 * Math.PI);
                inkCtx.fill();
                inkCtx.restore();
            }
        }
        if (tail.length) requestInk();   // until the tail has faded
    }

    function requestInk() {
        if (!inkFrame) inkFrame = requestAnimationFrame(drawInk);
    }

    // With Shift the stroke goes straight from where Shift took effect (its anchor):
    // horizontal, vertical or at 45°, whichever is closest to the mouse's movement.
    function penTo(p, straight) {
        const points = pen.points;
        if (!straight) {
            pen.anchor = null;
            points.push(p);
            return;
        }
        if (pen.anchor === null) pen.anchor = points.length - 1;
        const a = points[pen.anchor];
        const dx = p.x - a.x, dy = p.y - a.y;
        const adx = Math.abs(dx), ady = Math.abs(dy);
        let end;
        if (adx > 2 * ady) end = { x: p.x, y: a.y };
        else if (ady > 2 * adx) end = { x: a.x, y: p.y };
        else {
            const d = (adx + ady) / 2;
            end = { x: a.x + Math.sign(dx) * d, y: a.y + Math.sign(dy) * d };
        }
        points.length = pen.anchor + 1;
        points.push(end);
    }

    let penMoved = false;   // false until the pen moved: a plain click draws a dot
    // A click's dot waits DOUBLE_CLICK_MS (drawn, not yet undoable): a second click on the
    // same spot makes it a double click, which draws nothing and shows / hides the tooltip.
    const DOUBLE_CLICK_MS = 400;
    let pendingDot = null;   // { stroke, t, timer }
    function commitDot() {
        if (!pendingDot) return;
        clearTimeout(pendingDot.timer);
        const { stroke } = pendingDot;
        pendingDot = null;
        changeStrokes([...strokes, stroke]);
    }

    // double click: the tooltip, the Manhattan line and the lines to the boxes on / off
    function toggleTooltip() {
        tooltipEnabled = !tooltipEnabled;
        render();
    }

    function bindInk() {
        // the click that brings the window back into focus draws nothing
        let focusedAt = -Infinity;
        window.addEventListener('focus', () => { focusedAt = performance.now(); });
        canvas.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            if (!document.hasFocus() || performance.now() - focusedAt < 300) return;
            canvas.setPointerCapture(e.pointerId);
            const p = stagePoint(e);
            if (pendingDot) {
                const d = pendingDot.stroke.points[0];
                clearTimeout(pendingDot.timer);   // maybe a double click: decided on release
                if (performance.now() - pendingDot.t > DOUBLE_CLICK_MS || Math.hypot(p.x - d.x, p.y - d.y) > 12) commitDot();
            }
            pen = { points: [p], anchor: null, start: p };
            penMoved = false;
            tail = [];
        });
        canvas.addEventListener('pointermove', (e) => {
            const p = stagePoint(e);
            if (pen) {
                if (!penMoved && Math.hypot(p.x - pen.start.x, p.y - pen.start.y) > 4) {
                    penMoved = true;
                    commitDot();
                    changeStrokes([...strokes, pen]);
                    if (hover) { hover = null; render(); }   // no tooltip while drawing
                }
                if (penMoved) penTo(p, e.shiftKey);
            } else if (viewOptions.laser) {
                tail.push({ ...p, t: performance.now() });
            }
            laser = p;
            requestInk();
        });
        const endPen = (e) => {
            if (pen && !penMoved && e.type === 'pointerup') {
                if (pendingDot && performance.now() - pendingDot.t > 2 * DOUBLE_CLICK_MS) commitDot();   // held too long
                if (pendingDot) {   // the second click of a double click
                    pendingDot = null;
                    toggleTooltip();
                } else {            // a click without dragging leaves a dot
                    pendingDot = { stroke: pen, t: performance.now(), timer: setTimeout(() => { commitDot(); }, DOUBLE_CLICK_MS) };
                }
            } else {
                commitDot();
            }
            pen = null;
            requestInk();
        };
        canvas.addEventListener('pointerup', endPen);
        canvas.addEventListener('pointercancel', endPen);
        canvas.addEventListener('pointerleave', () => { laser = null; requestInk(); });
        // Shift pressed or released mid-stroke straightens / frees the rest of it
        const shift = (e) => {
            if (e.key !== 'Shift' || !pen || !penMoved || !laser) return;
            penTo(laser, e.type === 'keydown');
            requestInk();
        };
        window.addEventListener('keydown', shift);
        window.addEventListener('keyup', shift);
    }

    const drawing = () => !!pen && penMoved;

    // every change (a stroke, a clear) can be undone and redone
    function changeStrokes(list) {
        undoStack.push(strokes);
        redoStack.length = 0;
        strokes = list;
        requestInk();
    }

    function clearInk() {
        commitDot();
        if (strokes.length) changeStrokes([]);
    }

    function undoInk() {
        commitDot();
        if (!undoStack.length || drawing()) return;
        redoStack.push(strokes);
        strokes = undoStack.pop();
        requestInk();
    }

    function redoInk() {
        if (!redoStack.length || drawing()) return;
        undoStack.push(strokes);
        strokes = redoStack.pop();
        requestInk();
    }

    function setLaser(on) {
        setViewOption('laser', on);   // the cursor follows in syncViewInputs
        tail = [];
        requestInk();
    }

    // ---------------------------------------------------------------- cell menu (right click)
    function syncCellMenu() {
        const menu = $('cellmenu');
        if (!menu) return;
        const info = cellInfo();
        const keys = Object.keys(CELL_INFO[viewOptions.algo]);
        for (const box of menu.querySelectorAll('input[data-info]')) {
            const key = box.dataset.info;
            box.parentElement.hidden = key !== 'none' && key !== 'all' && !keys.includes(key);
            box.checked = key === 'none' ? keys.every((k) => !info[k])
                : key === 'all' ? keys.every((k) => info[k]) : !!info[key];
        }
    }

    function openCellMenu(x, y) {
        const menu = $('cellmenu');
        syncCellMenu();
        menu.hidden = false;
        // next to the mouse, kept on the stage
        const w = menu.offsetWidth, h = menu.offsetHeight;
        menu.style.left = `${Math.min(x + 6, 1910 - w)}px`;
        menu.style.top = `${Math.min(y + 6, 1070 - h)}px`;
    }

    function closeCellMenu() {
        const menu = $('cellmenu');
        if (!menu || menu.hidden) return false;
        menu.hidden = true;
        return true;
    }

    function bindCellMenu() {
        const menu = $('cellmenu');
        menu.addEventListener('change', (e) => {
            if (!e.target.dataset.info) return;
            setCellInfo(e.target.dataset.info);
            e.target.blur();   // the keys keep stepping the search
        });
        menu.addEventListener('contextmenu', (e) => e.preventDefault());
        // a click anywhere else closes it (and draws nothing on the board)
        window.addEventListener('pointerdown', (e) => {
            if (menu.hidden || menu.contains(e.target)) return;
            closeCellMenu();
            if (e.target === canvas && e.button === 0) e.stopPropagation();
        }, true);
    }

    // ---------------------------------------------------------------- shortcuts popup (H)
    function toggleHelp(open) {
        const help = $('help');
        help.hidden = open === undefined ? !help.hidden : !open;
    }

    // ---------------------------------------------------------------- menu
    function toggleMenu(open) {
        const menu = $('menu');
        const show = open === undefined ? menu.hidden : open;
        menu.hidden = !show;
        $('menu-button').classList.toggle('open', show);
        if (show) syncStates();   // states saved meanwhile on other devices
    }

    // Window with the step sliders and buttons
    function toggleSteps(open) {
        const steps = $('steps');
        const show = open === undefined ? steps.hidden : open;
        steps.hidden = !show;
        $('steps-button').classList.toggle('open', show);
    }

    function setStatus(text, isError) {
        const status = $('replay-status');
        status.textContent = text;
        status.classList.toggle('error', !!isError);
    }

    function isBundled(id) { return replayLists.bundled.some((e) => e.id === id); }
    function isSaved(id) { return replayLists.saved.some((e) => e.id === id); }

    // Fills the replay list (lesson replays, saved replays) and selects replay `id`.
    // A downloaded replay that is in neither list gets an entry of its own and the Save button.
    function showReplayInList(id) {
        const select = $('replay-select');
        select.innerHTML = '';
        const addGroup = (label, entries) => {
            if (!entries.length) return;
            const group = document.createElement('optgroup');
            group.label = label;
            for (const e of entries) {
                const option = document.createElement('option');
                option.value = e.id;
                option.textContent = HSReplay.aliasText(e.title);
                group.appendChild(option);
            }
            select.appendChild(group);
        };
        const listed = isBundled(id) || isSaved(id);
        if (!listed) addGroup('Not saved', [{ id, title: `${replay.names.join(' vs ')} (${id})` }]);
        addGroup('Lesson replays', replayLists.bundled);
        addGroup('Saved replays', replayLists.saved.filter((e) => !isBundled(e.id)));
        select.value = id;
        $('replay-save').hidden = listed || !replayLists.database;
    }

    function fillPlayerSelect() {
        const select = $('player-select');
        select.innerHTML = '';
        replay.names.forEach((name, id) => {
            const option = document.createElement('option');
            option.value = String(id);
            option.textContent = `${id}: ${name}`;
            select.appendChild(option);
        });
        select.value = String(myId);
    }

    function bindMenu() {
        $('menu-button').addEventListener('click', () => toggleMenu());
        $('menu-close').addEventListener('click', () => toggleMenu(false));
        // close when clicking anywhere outside the menu
        window.addEventListener('pointerdown', (e) => {
            if ($('menu').hidden) return;
            if (e.target.closest('#menu') || e.target.closest('#menu-button')) return;
            toggleMenu(false);
        });

        $('save-png').addEventListener('click', savePng);
        $('steps-button').addEventListener('click', () => toggleSteps());
        fillStateSelect();
        $('state-select').addEventListener('change', (e) => {
            if (e.target.value) loadState(e.target.value);
            else fillStateSelect();
        });
        $('state-load').addEventListener('click', () => loadState($('state-select').value));
        $('state-delete').addEventListener('click', deleteState);
        syncViewInputs();
        $('show-frontier').addEventListener('change', (e) => {
            if (e.target.checked !== frontierOn()) toggleFrontier();
            e.target.blur();
        });
        $('algo').addEventListener('change', (e) => {
            setAlgo(e.target.value);
            e.target.blur();
        });
        for (const [id, key] of [['show-tree', 'tree'], ['show-indices', 'indices'], ['show-rewards', 'rewards'], ['show-laser', 'laser']]) {
            $(id).addEventListener('change', (e) => {
                setViewOption(key, e.target.checked);
                e.target.blur();   // keys (arrows) keep stepping instead of toggling the box
            });
        }
        for (const [id, step] of [['text-smaller', -0.1], ['text-larger', 0.1], ['text-size', 0]]) {
            $(id).addEventListener('click', (e) => {
                changeTextScale(step);
                e.currentTarget.blur();   // the keys keep stepping instead of pressing the button again
            });
        }
        $('panel-mode').addEventListener('change', (e) => {
            setPanel(e.target.value);
            e.target.blur();
        });
        $('coords').addEventListener('change', (e) => {
            setViewOption('coords', e.target.value);
            e.target.blur();
        });
        $('tree-layout').addEventListener('change', (e) => {
            setViewOption('treeLayout', e.target.value);
            e.target.blur();
        });
        $('steps-close').addEventListener('click', () => toggleSteps(false));

        $('speed-slider').addEventListener('input', () => {
            updateSpeedLabel();
            if (playback.mode) schedule();
        });

        $('replay-select').addEventListener('change', (e) => loadReplay(e.target.value));
        $('replay-save').addEventListener('click', saveCurrentReplay);

        $('replay-link-load').addEventListener('click', () => loadFromLink($('replay-link').value));
        $('replay-link').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') loadFromLink(e.target.value);
        });
        $('player-select').addEventListener('change', (e) => {
            stop();
            myId = Number(e.target.value);
            clearCaches();
            setRun(0, 0, false);
            render();
        });
    }

    // ---------------------------------------------------------------- CodinGame links

    function parseGameId(text) {
        const m = /replay\/(\d+)/.exec(text) || /^\s*(\d+)\s*$/.exec(text);
        return m ? m[1] : null;
    }

    const HELPER = 'http://localhost:8765';

    // Error whose message is HTML (shown as is in the menu)
    class HtmlError extends Error {
        constructor(html) { super(html.replace(/<[^>]*>/g, '')); this.html = html; }
    }

    // Where replays that are not bundled come from, in order: the Cloudflare Worker
    // (js/config.js) and the local replay helper (tools/replay_helper.py).
    function replaySources() {
        const sources = [];
        const proxy = proxyBase();
        if (proxy) sources.push({ name: 'Cloudflare Worker', base: proxy });
        sources.push({ name: 'replay helper', base: HELPER });
        return sources;
    }

    /** Loads replay `id`: bundled in data/, else through a replay source (saved or downloaded). */
    async function fetchReplayData(id, onProgress) {
        if (isBundled(id) || !replayLists.bundledLoaded) {
            try {
                return { data: await fetchJson(`data/${id}.json`), bundled: true };
            } catch (err) {
                // not bundled
            }
        }
        const unreachable = [];
        for (const source of replaySources()) {
            if (onProgress) onProgress(`Downloading replay ${id} through the ${source.name}…`);
            let response;
            try {
                response = await fetch(`${source.base}/replay/${id}`);
            } catch (err) {
                unreachable.push(source.name);   // not running / not reachable: try the next one
                continue;
            }
            // The source answered: its error comes from CodinGame, another source would get the same.
            let json;
            try {
                json = await response.json();
            } catch (err) {
                throw new Error(`the ${source.name} sent an invalid answer`);
            }
            if (!response.ok) throw new Error(json.error || `HTTP ${response.status}`);
            return { data: HSReplay.toReplayData(json), bundled: false };
        }
        const configured = !!(window.HS_CONFIG && window.HS_CONFIG.replayProxy);
        throw new HtmlError(`Replay ${id} is not bundled and could not be downloaded ` +
            `(${unreachable.join(' and ')} not reachable). CodinGame does not let websites download replays: ` +
            (configured ? 'check the Cloudflare Worker, or ' : 'set up the Cloudflare Worker (see README), or ') +
            'run the replay helper on this machine (<a href="tools/replay_helper.py" download>replay_helper.py</a>, ' +
            '<code>python3 replay_helper.py</code>).');
    }

    function showLoadError(id, err) {
        if (err instanceof HtmlError) {
            const status = $('replay-status');
            status.classList.add('error');
            status.innerHTML = err.html;
        } else {
            setStatus(`Could not load replay ${id}: ${err.message}`, true);
        }
    }

    async function loadFromLink(text) {
        const id = parseGameId(text);
        if (!id) {
            setStatus('Paste a CodinGame replay link, e.g. https://www.codingame.com/replay/938969221', true);
            return;
        }
        await loadReplay(id);
    }

    /** Loads replay `id` for `player`; false when it could not be loaded. */
    async function loadReplay(id, player = 0) {
        stop();
        setStatus('Loading…');
        let result;
        try {
            result = await fetchReplayData(id, (msg) => setStatus(msg));
        } catch (err) {
            showReplayInList(replayId);   // keep showing the replay that is still loaded
            showLoadError(id, err);
            return false;
        }
        setReplay(result.data, id, player);
        showReplayInList(id);
        setStatus(`Loaded replay ${id}: ${result.data.turns.length} turns`);
        render();
        return true;
    }

    // ---------------------------------------------------------------- saved states
    // Ctrl+S saves the current step (replay, player, turn, search, iteration) and view
    // (View options, tooltip and lines on / off); the menu's Saved states list brings one
    // back. They are kept in the worker's database, shared by every device and visitor
    // (worker/replay-proxy.js, /states). Without the database (or while it cannot be
    // reached) they are kept by the browser, and moved to the database once it answers.
    const STATES_KEY = 'hs-states';
    let localStates = [];     // kept by this browser: {number, ...state}
    let sharedStates = null;  // from the database: {id, ...state}, newest first; null = none
    try {
        localStates = JSON.parse(localStorage.getItem(STATES_KEY) || '[]');
        if (!Array.isArray(localStates)) localStates = [];
    } catch (err) {
        localStates = [];
    }

    function storeStates() {
        try {
            localStorage.setItem(STATES_KEY, JSON.stringify(localStates));
            return true;
        } catch (err) {
            return false;
        }
    }

    const stepText = (s) => `${(ALGOS[s.view && s.view.algo] || ALGOS.astar).name} · turn ${s.turn + 1} · search ${s.run} · iteration ${s.iter}` +
        (s.view && (s.view.panel === 'code' || s.view.algo === 'bfs') && s.step !== undefined ? ` · step ${s.step}` : '');

    // every state in the list: key 's<id>' (shared) or 'l<number>' (this browser only)
    function allStates() {
        return [
            ...(sharedStates || []).map((s) => ({ ...s, key: `s${s.id}`, name: String(s.id) })),
            ...localStates.map((s) => ({ ...s, key: `l${s.number}`, name: `local ${s.number}` })),
        ];
    }

    function fillStateSelect(selected) {
        const select = $('state-select');
        const states = allStates();
        select.innerHTML = '';
        const first = document.createElement('option');
        first.value = '';
        first.textContent = states.length ? 'Choose a saved state…' : 'None yet – Ctrl+S saves one';
        select.appendChild(first);
        for (const s of states) {
            const option = document.createElement('option');
            option.value = s.key;
            option.textContent = `${s.name}. ${stepText(s)} · replay ${s.replay}`;
            select.appendChild(option);
        }
        select.value = selected && states.some((s) => s.key === selected) ? selected : '';
        $('state-load').disabled = !select.value;
        $('state-delete').disabled = !select.value;
    }

    function currentState() {
        return {
            replay: replayId,
            player: myId,
            turn: state.turn,
            run: state.run,
            iter: state.iter,
            step: state.step,
            view: { ...viewOptions },
            overlays: tooltipEnabled,
        };
    }

    async function postState(entry) {
        const { number, savedAt, ...body } = entry;
        const response = await fetch(`${proxyBase()}/states`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        const answer = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(answer.error || `HTTP ${response.status}`);
        return answer;
    }

    function saveLocally(entry, why) {
        const number = localStates.reduce((m, s) => Math.max(m, s.number), 0) + 1;
        localStates.unshift({ number, ...entry, savedAt: new Date().toISOString() });
        const kept = storeStates();
        fillStateSelect();
        showToast(kept
            ? `Saved state local ${number} in this browser${why}: ${stepText(entry)}`
            : `State local ${number} saved until the page is closed${why}`);
    }

    async function saveState() {
        const entry = currentState();
        if (!sharedStates) {
            saveLocally(entry, '');
            return;
        }
        try {
            const saved = await postState(entry);
            sharedStates.unshift(saved);
            fillStateSelect();
            showToast(`Saved state ${saved.id} for every device: ${stepText(saved)}`);
        } catch (err) {
            saveLocally(entry, ` (the database: ${err.message})`);
        }
    }

    /** The shared states from the database; null when the worker keeps none. */
    async function fetchSharedStates() {
        const proxy = proxyBase();
        if (!proxy) return null;
        try {
            const timeout = AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined;
            const response = await fetch(`${proxy}/states`, { signal: timeout, cache: 'no-store' });
            if (!response.ok) return null;
            const list = await response.json();
            return Array.isArray(list) ? list : null;
        } catch (err) {
            return null;
        }
    }

    // Reloads the shared list (at start and when the menu opens) and moves the states kept
    // by this browser into the database, oldest first.
    let statesSync = null;
    function syncStates() {
        if (statesSync) return statesSync;
        statesSync = (async () => {
            const list = await fetchSharedStates();
            if (!list) return;
            sharedStates = list;
            let moved = 0;
            for (const local of [...localStates].reverse()) {
                try {
                    sharedStates.unshift(await postState(local));
                } catch (err) {
                    break;
                }
                localStates = localStates.filter((s) => s !== local);
                moved++;
            }
            if (moved) {
                storeStates();
                showToast(`Moved ${moved} saved state${moved > 1 ? 's' : ''} from this browser to the shared list`);
            }
        })().finally(() => {
            statesSync = null;
            fillStateSelect($('state-select').value);
        });
        return statesSync;
    }

    async function loadState(key) {
        const s = allStates().find((e) => e.key === key);
        if (!s) return;
        stop();
        if (s.replay !== replayId) {
            if (!(await loadReplay(s.replay, s.player))) return;
        } else if (s.player !== myId && s.player < replay.names.length) {
            myId = s.player;
            clearCaches();
            $('player-select').value = String(myId);
        }
        Object.assign(viewOptions, migrateView({ ...s.view }));
        if (!ALGOS[viewOptions.algo]) viewOptions.algo = 'astar';
        if (!s.view || !s.view.algo) viewOptions.algo = 'astar';   // saved before the algorithms
        flights = [];
        flyPrev = null;
        storeViewOptions();
        syncViewInputs();
        const clamp = (v, max) => Math.min(Math.max(0, v), max);
        state.turn = clamp(s.turn, lastTurn());
        state.run = clamp(s.run, runCount(state.turn));
        state.iter = clamp(s.iter, lastIter(state.turn, state.run));
        state.step = s.step !== undefined
            ? clamp(s.step, lastStep(state.turn, state.run))
            : stepOfIter(state.turn, state.run, state.iter);
        syncIter();
        tooltipEnabled = s.overlays !== false;
        hover = null;
        render();
        fillStateSelect(key);
        setStatus(`Loaded state ${s.name}: ${stepText(s)}`);
    }

    async function deleteState() {
        const key = $('state-select').value;
        const s = allStates().find((e) => e.key === key);
        if (!s) return;
        if (s.id !== undefined) {
            if (!confirm(`Delete state ${s.name} for every device?`)) return;
            try {
                const response = await fetch(`${proxyBase()}/states/${s.id}`, { method: 'DELETE' });
                if (!response.ok) {
                    const answer = await response.json().catch(() => ({}));
                    throw new Error(answer.error || `HTTP ${response.status}`);
                }
            } catch (err) {
                setStatus(`Could not delete state ${s.name}: ${err.message}`, true);
                return;
            }
            sharedStates = sharedStates.filter((e) => e.id !== s.id);
        } else {
            localStates = localStates.filter((e) => e.number !== s.number);
            storeStates();
        }
        fillStateSelect();
        setStatus(`Deleted state ${s.name}`);
    }

    let toastTimer = null;
    function showToast(text) {
        const toast = $('toast');
        toast.textContent = text;
        toast.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
    }

    // ---------------------------------------------------------------- saved replays

    function proxyBase() {
        return (window.HS_CONFIG && window.HS_CONFIG.replayProxy || '').replace(/\/+$/, '');
    }

    /** The replays saved in the worker's database, or null when there is no database. */
    async function fetchSavedReplays() {
        const proxy = proxyBase();
        if (!proxy) return null;
        try {
            const timeout = AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined;
            const response = await fetch(`${proxy}/replays`, { signal: timeout });
            if (!response.ok) return null;
            const list = await response.json();
            return Array.isArray(list) ? list : null;
        } catch (err) {
            return null;
        }
    }

    async function saveCurrentReplay() {
        const id = replayId;
        const button = $('replay-save');
        button.disabled = true;
        setStatus(`Saving replay ${id}…`);
        try {
            const response = await fetch(`${proxyBase()}/replays/${id}`, { method: 'POST' });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
            replayLists.saved = replayLists.saved.filter((e) => e.id !== body.id).concat([body]);
            showReplayInList(replayId);
            setStatus(`Saved replay ${id} to the replay list`);
        } catch (err) {
            setStatus(`Could not save replay ${id}: ${err.message}`, true);
        } finally {
            button.disabled = false;
        }
    }

    init();
})();
