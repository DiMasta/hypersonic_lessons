// Port of the lesson bot (bots/wood1/main.cpp): board parsing, target selection and A*.
// The priority queue reproduces std::priority_queue (push_heap / pop_heap) so that
// ties between equal heuristic values are broken exactly as in the C++ bot.
(function (root) {
    'use strict';

    const HEIGHT = 11;
    const WIDTH = 13;
    const PLAYER_TYPE = 0;
    const BOMB_TYPE = 1;
    const ITEM_TYPE = 2;

    const EMPTY = '.';
    const WALL = 'X';
    const EMPTY_BOX = '0';
    const BOMB_BOX = '1';
    const RANGE_BOX = '2';
    const BOMB = '*';
    const ENEMY_BOMB_TARGET = '&';

    // NORTH, EAST, SOUTH, WEST as { row, col } deltas
    const DIR_CHANGE = [[-1, 0], [0, 1], [1, 0], [0, -1]];

    const isValid = (r, c) => r >= 0 && r < HEIGHT && c >= 0 && c < WIDTH;
    const manhattan = (r1, c1, r2, c2) => Math.abs(r1 - r2) + Math.abs(c1 - c2);
    const isBox = (ch) => ch === EMPTY_BOX || ch === BOMB_BOX || ch === RANGE_BOX;

    // ---- std::priority_queue<FrontierElement> (max-heap on operator<, which is reversed) ----
    // FrontierElement::operator< : a.h > b.h, on equal priority a.order > b.order, so the
    // entry pushed first is popped first (FIFO among equal f)
    const less = (a, b) => (a.h !== b.h ? a.h > b.h : a.order > b.order);

    function pushHeap(arr, holeIndex, topIndex, value) {
        let parent = Math.floor((holeIndex - 1) / 2);
        while (holeIndex > topIndex && less(arr[parent], value)) {
            arr[holeIndex] = arr[parent];
            holeIndex = parent;
            parent = Math.floor((holeIndex - 1) / 2);
        }
        arr[holeIndex] = value;
    }

    function adjustHeap(arr, holeIndex, len, value) {
        const topIndex = holeIndex;
        let secondChild = holeIndex;
        while (secondChild < Math.floor((len - 1) / 2)) {
            secondChild = 2 * (secondChild + 1);
            if (less(arr[secondChild], arr[secondChild - 1])) {
                secondChild--;
            }
            arr[holeIndex] = arr[secondChild];
            holeIndex = secondChild;
        }
        if ((len & 1) === 0 && secondChild === Math.floor((len - 2) / 2)) {
            secondChild = 2 * (secondChild + 1);
            arr[holeIndex] = arr[secondChild - 1];
            holeIndex = secondChild - 1;
        }
        pushHeap(arr, holeIndex, topIndex, value);
    }

    class PriorityQueue {
        constructor() { this.c = []; }
        get size() { return this.c.length; }
        top() { return this.c[0]; }
        push(v) {
            this.c.push(v);
            pushHeap(this.c, this.c.length - 1, 0, v);
        }
        pop() {
            const len = this.c.length;
            if (len > 1) {
                const value = this.c[len - 1];
                this.c[len - 1] = this.c[0];
                adjustHeap(this.c, 0, len - 1, value);
            }
            this.c.pop();
        }
    }

    // ---- Board built exactly like main() does from one turn's input ----
    function buildTurn(turn, myId) {
        const chars = turn.grid.map((row) => row.split(''));
        const bombRange = chars.map((row) => row.map(() => -1));
        const items = chars.map((row) => row.map(() => false));
        let player = null;
        let playerRange = -1;

        for (const [type, owner, x, y, param1, param2] of turn.entities) {
            if (type === PLAYER_TYPE && owner === myId) {
                player = { row: y, col: x };
                playerRange = param2;
            } else if (type === BOMB_TYPE && owner !== myId) {
                chars[y][x] = ENEMY_BOMB_TARGET;
                bombRange[y][x] = param2;
            } else if (type === BOMB_TYPE) {
                chars[y][x] = BOMB;
            } else if (type === ITEM_TYPE) {
                items[y][x] = true;
            }
        }

        // The enemy blasts, marked once every entity is read: a blast stops at a box or a
        // wall, and after the first item it marks (the item is destroyed, the blast ends).
        for (let row = 0; row < HEIGHT; ++row) {
            for (let col = 0; col < WIDTH; ++col) {
                if (chars[row][col] !== ENEMY_BOMB_TARGET) continue;
                const enemyBombRange = bombRange[row][col];
                for (const [dr, dc] of DIR_CHANGE) {
                    let r = row, c = col;
                    for (let i = 0; i < enemyBombRange - 1; ++i) {
                        r += dr; c += dc;
                        if (!isValid(r, c)) break;
                        const ch = chars[r][c];
                        if (isBox(ch) || ch === WALL) break;
                        chars[r][c] = ENEMY_BOMB_TARGET;
                        if (items[r][c]) break;
                    }
                }
            }
        }
        return { chars, items, player, playerRange };
    }

    const walkable = (ch) =>
        ch !== ENEMY_BOMB_TARGET && ch !== WALL && !isBox(ch) && ch !== BOMB;

    // Flags per cell: 0 none, 1 visited, 2 frontier, 3 on shortest path (debugBoard priority: P > F > V)
    const FLAG_NONE = 0, FLAG_VISITED = 1, FLAG_FRONTIER = 2, FLAG_PATH = 3;

    /** Entries of a std::priority_queue heap in the order pop() returns them. */
    function popOrder(heap) {
        const queue = new PriorityQueue();
        queue.c = heap.slice();
        const order = [];
        while (queue.size > 0) {
            order.push(queue.top());
            queue.pop();
        }
        return order;
    }

    /**
     * Runs aStar() of the bot. When `stopAt` is a number, returns the snapshot that the
     * DEBUG_BOARD print would show at the start of loop iteration `stopAt`; snapshot
     * index == iterations is the final state (the path print, or the exhausted search).
     *
     * A frontier cell reached again by a shorter path gets a new, better copy in the
     * queue (std::priority_queue cannot change a priority); the outdated copy is skipped
     * when it is popped, which still counts as a loop iteration.
     */
    function aStar(chars, source, target, stopAt) {
        const visited = new Uint8Array(HEIGHT * WIDTH);
        const inFrontier = new Uint8Array(HEIGHT * WIDTH);
        const onPath = new Uint8Array(HEIGHT * WIDTH);
        const depth = new Int32Array(HEIGHT * WIDTH).fill(-1);
        const parent = new Int32Array(HEIGHT * WIDTH).fill(-1);
        const linked = new Int32Array(HEIGHT * WIDTH).fill(-1);   // when the parent was set (child order in the tree)
        const idx = (r, c) => r * WIDTH + c;
        const heuristic = (i) => manhattan(Math.floor(i / WIDTH), i % WIDTH, target.row, target.col);

        let pathLength = -1;
        let iterations = 0;
        let links = 0;
        let current = null;      // cell popped by the last iteration ({ row, col, outdated })

        const frontier = new PriorityQueue();

        const snapshot = (final) => {
            const flags = new Uint8Array(HEIGHT * WIDTH);
            for (let i = 0; i < flags.length; ++i) {
                flags[i] = onPath[i] ? FLAG_PATH : inFrontier[i] ? FLAG_FRONTIER : visited[i] ? FLAG_VISITED : FLAG_NONE;
            }
            // frontier entries in pop order; outdated: the cell was expanded already or has a better copy
            const order = popOrder(frontier.c).map(({ r, c, h }) => {
                const i = idx(r, c);
                return { row: r, col: c, f: h, outdated: !!visited[i] || h > depth[i] + heuristic(i) };
            });
            return {
                flags,
                visited: Uint8Array.from(visited),
                inFrontier: Uint8Array.from(inFrontier),
                onPath: Uint8Array.from(onPath),
                depth: Array.from(depth),
                parent: Array.from(parent),
                linked: Array.from(linked),
                frontier: order, iterations, pathLength, final, current,
                source: { row: source.row, col: source.col },
            };
        };

        let pushCount = 0;   // push counter: FIFO among equal f
        frontier.push({ r: source.row, c: source.col, h: manhattan(source.row, source.col, target.row, target.col), order: pushCount++ });
        inFrontier[idx(source.row, source.col)] = 1;
        depth[idx(source.row, source.col)] = 0;

        while (frontier.size > 0) {
            if (stopAt === iterations) return snapshot(false);
            ++iterations;

            const cur = frontier.top();
            const ci = idx(cur.r, cur.c);
            frontier.pop();

            if (visited[ci]) {
                current = { row: cur.r, col: cur.c, outdated: true };
                continue;   // outdated copy: this cell was already expanded with a smaller depth
            }
            current = { row: cur.r, col: cur.c, outdated: false };
            visited[ci] = 1;
            inFrontier[ci] = 0;

            if (cur.r === target.row && cur.c === target.col) {
                pathLength = depth[ci];
                let b = ci;
                while (b !== -1) {
                    onPath[b] = 1;
                    b = parent[b];
                }
                break;
            }

            for (const [dr, dc] of DIR_CHANGE) {
                const nr = cur.r + dr, nc = cur.c + dc;
                if (!isValid(nr, nc)) continue;
                const ni = idx(nr, nc);
                const newDepth = depth[ci] + 1;
                // a frontier cell may be updated if we found a shorter way to it
                const shorterPath = !inFrontier[ni] || newDepth < depth[ni];
                if (walkable(chars[nr][nc]) && !visited[ni] && shorterPath) {
                    inFrontier[ni] = 1;
                    parent[ni] = ci;
                    linked[ni] = links++;
                    depth[ni] = newDepth;
                    const h = newDepth + manhattan(nr, nc, target.row, target.col);
                    frontier.push({ r: nr, c: nc, h, order: pushCount++ });
                }
            }
        }
        return snapshot(true);
    }

    /**
     * Lines of the pseudo code that the debugger steps through (the page shows the text).
     * Stage 1 searches until the target is popped, stage 2 walks the parents back from it.
     */
    const LINE = {
        ENTRY: 0, INIT: 1, PUSH_SOURCE: 2, WHILE: 3, POP: 4, IF_VISITED: 5, SET_VISITED: 6,
        IF_TARGET: 7, FOR: 8, NEW_G: 9, COND: 10, SET_PARENT: 12, SET_G: 13, PUSH: 14, FAIL: 15,
        BT_START: 16, BT_WHILE: 17, BT_ADD: 18, BT_NEXT: 19, RETURN: 20,
    };

    /**
     * aStar() executed one pseudo-code line at a time. A step is a line just executed, with
     * its effect on the state. Returns the state after step `stopAt`, or (stopAt < 0 or past
     * the end) the final one; `total` is the number of steps and iterStarts[k] the step of
     * the while check before pop k + 1 (where aStar(..., k) takes its snapshot).
     */
    function aStarDebug(chars, source, target, stopAt = -1) {
        const N = HEIGHT * WIDTH;
        const visited = new Uint8Array(N);
        const inFrontier = new Uint8Array(N);
        const onPath = new Uint8Array(N);
        const depth = new Int32Array(N).fill(-1);
        const parent = new Int32Array(N).fill(-1);
        const linked = new Int32Array(N).fill(-1);
        const idx = (r, c) => r * WIDTH + c;
        const cellOf = (i) => (i < 0 ? null : { row: Math.floor(i / WIDTH), col: i % WIDTH });
        const heuristic = (i) => manhattan(Math.floor(i / WIDTH), i % WIDTH, target.row, target.col);
        const frontier = new PriorityQueue();
        const iterStarts = [];
        const vars = {};       // values of the pseudo-code variables, kept like a debugger shows them
        let step = 0;
        let iterations = 0;
        let links = 0;
        let pathLength = -1;
        let found = false;
        let result = null;

        const snapshot = (line, info) => {
            const flags = new Uint8Array(N);
            for (let i = 0; i < N; ++i) {
                flags[i] = onPath[i] ? FLAG_PATH : inFrontier[i] ? FLAG_FRONTIER : visited[i] ? FLAG_VISITED : FLAG_NONE;
            }
            const order = popOrder(frontier.c).map(({ r, c, h, order: o }) => {
                const i = idx(r, c);
                return { row: r, col: c, f: h, order: o, outdated: !!visited[i] || h > depth[i] + heuristic(i) };
            });
            return {
                flags,
                visited: Uint8Array.from(visited),
                inFrontier: Uint8Array.from(inFrontier),
                onPath: Uint8Array.from(onPath),
                depth: Array.from(depth),
                parent: Array.from(parent),
                linked: Array.from(linked),
                frontier: order, iterations, pathLength, pushes: pushCount,
                source: { row: source.row, col: source.col },
                line, step, info: info || {}, vars: { ...vars },
            };
        };
        // records the line just executed; true when it is the requested step. keys[s]: step
        // s is one the search-tree view stops at (like bfsDebug(): the start, a push, a pop,
        // skipping an outdated copy or marking it visited, the target found, a neighbour
        // looked at, then pushed or turned down, every cell of the path traced back, the end)
        const keys = [];
        const at = (line, info) => {
            if (step === stopAt) result = snapshot(line, info);
            keys.push(line === LINE.ENTRY || line === LINE.PUSH_SOURCE || line === LINE.POP ||
                line === LINE.SET_VISITED || line === LINE.FOR || line === LINE.PUSH ||
                line === LINE.BT_ADD || line === LINE.RETURN ||
                ((line === LINE.IF_VISITED || line === LINE.IF_TARGET || line === LINE.FAIL) && info.result) ||
                (line === LINE.COND && !info.result));
            ++step;
            return result !== null;
        };
        let pushCount = 0;   // push counter: FIFO among equal f

        const si = idx(source.row, source.col);
        const ti = idx(target.row, target.col);
        if (at(LINE.ENTRY)) return result;
        depth[si] = 0;
        if (at(LINE.INIT, { cell: source })) return result;
        const f0 = heuristic(si);
        frontier.push({ r: source.row, c: source.col, h: f0, order: pushCount++ });
        inFrontier[si] = 1;
        if (at(LINE.PUSH_SOURCE, { pushed: source, f: f0, h: f0, order: 0 })) return result;

        for (;;) {
            iterStarts.push(step);
            const more = frontier.size > 0;
            if (at(LINE.WHILE, { result: more, size: frontier.size })) return result;
            if (!more) break;

            const top = frontier.top();
            frontier.pop();
            ++iterations;
            const ci = idx(top.r, top.c);
            vars.c = cellOf(ci);
            vars.cF = top.h;
            vars.cOld = !!visited[ci];   // an outdated copy (to be skipped)
            delete vars.n; delete vars.g; delete vars.h; delete vars.f; delete vars.ok;
            if (at(LINE.POP, { popped: vars.c, f: top.h })) return result;
            const old = !!visited[ci];
            if (at(LINE.IF_VISITED, { result: old })) return result;
            if (old) continue;   // outdated copy: the cell was expanded already
            visited[ci] = 1;
            inFrontier[ci] = 0;
            if (at(LINE.SET_VISITED)) return result;
            const isTarget = ci === ti;
            if (at(LINE.IF_TARGET, { result: isTarget })) return result;
            if (isTarget) { found = true; break; }

            for (let d = 0; d < DIR_CHANGE.length; ++d) {
                const nr = top.r + DIR_CHANGE[d][0], nc = top.c + DIR_CHANGE[d][1];
                if (!isValid(nr, nc)) continue;     // neighbours(c): the cells on the board
                const ni = idx(nr, nc);
                vars.n = { row: nr, col: nc };
                vars.dir = d;
                delete vars.g; delete vars.h; delete vars.f; delete vars.ok;
                if (at(LINE.FOR)) return result;
                const g = depth[ci] + 1;
                vars.g = g;
                if (at(LINE.NEW_G)) return result;
                const walk = walkable(chars[nr][nc]);
                const seen = !!visited[ni];
                const nInFrontier = !!inFrontier[ni];
                const shorter = nInFrontier && g < depth[ni];
                const ok = walk && !seen && (!nInFrontier || shorter);
                vars.ok = ok;
                if (at(LINE.COND, { walk, seen, nInFrontier, shorter, oldG: depth[ni], result: ok })) return result;
                if (!ok) continue;
                const oldParent = cellOf(parent[ni]);
                parent[ni] = ci;
                linked[ni] = links++;
                if (at(LINE.SET_PARENT, { oldParent })) return result;
                depth[ni] = g;
                if (at(LINE.SET_G)) return result;
                const h = manhattan(nr, nc, target.row, target.col);
                vars.h = h;
                vars.f = g + h;
                const order = pushCount++;
                frontier.push({ r: nr, c: nc, h: g + h, order });
                inFrontier[ni] = 1;
                if (at(LINE.PUSH, { pushed: vars.n, f: g + h, h, order })) return result;
            }
        }

        if (at(LINE.FAIL, { result: !found })) return result;   // if target not reached: return -1
        if (found) {
            pathLength = depth[ti];
            let b = ti;
            vars.cell = cellOf(b);
            if (at(LINE.BT_START)) return result;
            for (;;) {
                const more = b !== -1;
                if (at(LINE.BT_WHILE, { result: more })) return result;
                if (!more) break;
                onPath[b] = 1;
                if (at(LINE.BT_ADD, { added: cellOf(b) })) return result;
                b = parent[b];
                vars.cell = cellOf(b);
                if (at(LINE.BT_NEXT)) return result;
            }
            if (at(LINE.RETURN, { result: pathLength })) return result;
        }
        const last = snapshot(found ? LINE.RETURN : LINE.FAIL, found ? { result: pathLength } : { result: true });
        last.step = step - 1;
        return { ...last, total: step, iterStarts, keys, final: true };
    }

    /*
     * Breadth-first search, the first lesson on the way to A*: the frontier is a simple
     * queue (first in, first out), there is no g, h, parent or path, only the visited
     * flag. A cell is marked visited when it is popped, and a cell already in the frontier
     * is not pushed again, so the queue never holds a cell twice. Lines 7 and 8 are one
     * condition.
     */
    const BFS_LINE = {
        ENTRY: 0, PUSH_SOURCE: 1, WHILE: 2, POP: 3, SET_VISITED: 4,
        IF_TARGET: 5, FOR: 6, COND: 7, PUSH: 9, FAIL: 10,
    };

    // the state of a BFS in the shape of the A* snapshots; tree = { parent, depth, linked }:
    // the search tree, every cell under the cell that pushed it first. reached: the target's
    // index once it is popped (then its branch of the tree is the path), else -1.
    function bfsSnapshot(visited, queue, head, source, tree, reached, extra) {
        const N = HEIGHT * WIDTH;
        const inFrontier = new Uint8Array(N);
        const frontier = [];
        for (let k = head; k < queue.length; ++k) {
            const { r, c, order } = queue[k];
            const i = r * WIDTH + c;
            inFrontier[i] = 1;
            frontier.push({ row: r, col: c, f: null, order, outdated: !!visited[i] });
        }
        const onPath = new Uint8Array(N);
        for (let b = reached; b >= 0; b = tree.parent[b]) onPath[b] = 1;
        const flags = new Uint8Array(N);
        // the path green, visited cells blue, the cells waiting in the queue in the frontier
        // colour, and so is the cell just popped (c) until it is marked visited
        const cur = extra.vars && extra.vars.c ? extra.vars.c.row * WIDTH + extra.vars.c.col : -1;
        for (let i = 0; i < N; ++i) {
            flags[i] = onPath[i] ? FLAG_PATH : visited[i] ? FLAG_VISITED
                : inFrontier[i] || i === cur ? FLAG_FRONTIER : FLAG_NONE;
        }
        return {
            flags,
            visited: Uint8Array.from(visited),
            inFrontier,
            onPath,
            depth: Array.from(tree.depth),
            parent: Array.from(tree.parent),
            linked: Array.from(tree.linked),
            frontier,
            pathLength: reached >= 0 ? tree.depth[reached] : -1,
            source: { row: source.row, col: source.col },
            ...extra,
        };
    }

    // The BFS search tree. The pseudo code keeps no parents: a cell hangs under the cell
    // that pushed it first, which is the copy popped first (FIFO), so the one it is reached from.
    function bfsTree(source) {
        const N = HEIGHT * WIDTH;
        const tree = {
            parent: new Int32Array(N).fill(-1),
            depth: new Int32Array(N).fill(-1),
            linked: new Int32Array(N).fill(-1),
            links: 0,
        };
        tree.add = (from, to) => {
            if (tree.depth[to] >= 0) return;   // pushed before
            tree.parent[to] = from;
            tree.depth[to] = from < 0 ? 0 : tree.depth[from] + 1;
            tree.linked[to] = tree.links++;
        };
        return tree;
    }

    /** BFS with snapshots like aStar(): `stopAt` = the state at the start of that iteration. */
    function bfs(chars, source, target, stopAt) {
        const visited = new Uint8Array(HEIGHT * WIDTH);
        const idx = (r, c) => r * WIDTH + c;
        const queue = [];
        let head = 0;
        let pushCount = 0;
        let iterations = 0;
        let found = false;
        let current = null;
        const tree = bfsTree(source);
        const inQueue = new Uint8Array(HEIGHT * WIDTH);
        const snapshot = (final) => bfsSnapshot(visited, queue, head, source, tree,
            found ? idx(target.row, target.col) : -1, { iterations, found, final, current, pushes: pushCount });

        queue.push({ r: source.row, c: source.col, order: pushCount++ });
        inQueue[idx(source.row, source.col)] = 1;
        tree.add(-1, idx(source.row, source.col));
        while (head < queue.length) {
            if (stopAt === iterations) return snapshot(false);
            ++iterations;
            const cur = queue[head++];
            const ci = idx(cur.r, cur.c);
            inQueue[ci] = 0;
            current = { row: cur.r, col: cur.c, outdated: false };
            visited[ci] = 1;
            if (cur.r === target.row && cur.c === target.col) { found = true; break; }
            for (const [dr, dc] of DIR_CHANGE) {
                const nr = cur.r + dr, nc = cur.c + dc;
                if (!isValid(nr, nc)) continue;
                const ni = idx(nr, nc);
                if (walkable(chars[nr][nc]) && !visited[ni] && !inQueue[ni]) {
                    queue.push({ r: nr, c: nc, order: pushCount++ });
                    inQueue[ni] = 1;
                    tree.add(ci, ni);
                }
            }
        }
        return snapshot(true);
    }

    /**
     * bfs() one pseudo-code line at a time (BFS_LINE), like aStarDebug(). The final state
     * also has keys[s]: step s is one the search-tree view stops at (the start, a push, a
     * pop, marking it visited, a neighbour looked at, then pushed or turned down, the end),
     * so it goes neighbour by neighbour.
     */
    function bfsDebug(chars, source, target, stopAt = -1) {
        const visited = new Uint8Array(HEIGHT * WIDTH);
        const idx = (r, c) => r * WIDTH + c;
        const cellOf = (i) => ({ row: Math.floor(i / WIDTH), col: i % WIDTH });
        const B = BFS_LINE;
        const queue = [];
        const iterStarts = [];
        const keys = [];
        const vars = {};
        let head = 0;
        let pushCount = 0;
        let step = 0;
        let iterations = 0;
        let found = false;
        let result = null;

        const tree = bfsTree(source);
        const inQueue = new Uint8Array(HEIGHT * WIDTH);
        let reached = -1;   // the target, once popped
        const snapshot = (line, info) => bfsSnapshot(visited, queue, head, source, tree, reached,
            { iterations, found, pushes: pushCount, line, step, info: info || {}, vars: { ...vars } });
        const at = (line, info) => {
            if (step === stopAt) result = snapshot(line, info);
            keys.push(line === B.ENTRY || line === B.PUSH_SOURCE || line === B.POP || line === B.SET_VISITED || line === B.FOR ||
                line === B.PUSH || line === B.FAIL || (line === B.COND && !info.result) || (line === B.IF_TARGET && info.result));
            ++step;
            return result !== null;
        };

        const ti = idx(target.row, target.col);
        if (at(B.ENTRY)) return result;
        queue.push({ r: source.row, c: source.col, order: pushCount++ });
        inQueue[idx(source.row, source.col)] = 1;
        tree.add(-1, idx(source.row, source.col));
        if (at(B.PUSH_SOURCE, { pushed: source, order: 0 })) return result;

        for (;;) {
            iterStarts.push(step);
            const more = head < queue.length;
            if (at(B.WHILE, { result: more, size: queue.length - head })) return result;
            if (!more) break;

            const top = queue[head++];
            ++iterations;
            const ci = idx(top.r, top.c);
            inQueue[ci] = 0;
            if (ci === ti) reached = ci;   // the path shows from its pop on
            vars.c = cellOf(ci);
            delete vars.n; delete vars.ok;
            if (at(B.POP, { popped: vars.c })) return result;
            visited[ci] = 1;
            if (at(B.SET_VISITED)) return result;
            const isTarget = ci === ti;
            if (at(B.IF_TARGET, { result: isTarget })) return result;
            if (isTarget) { found = true; break; }

            for (let d = 0; d < DIR_CHANGE.length; ++d) {
                const nr = top.r + DIR_CHANGE[d][0], nc = top.c + DIR_CHANGE[d][1];
                if (!isValid(nr, nc)) continue;     // neighbours(c): the cells on the board
                vars.n = { row: nr, col: nc };
                vars.dir = d;
                delete vars.ok;
                if (at(B.FOR)) return result;
                const ni = idx(nr, nc);
                const walk = walkable(chars[nr][nc]);
                const seen = !!visited[ni];
                const inF = !!inQueue[ni];
                const ok = walk && !seen && !inF;
                vars.ok = ok;
                if (at(B.COND, { walk, seen, inF, result: ok })) return result;
                if (!ok) continue;
                const order = pushCount++;
                queue.push({ r: nr, c: nc, order });
                inQueue[ni] = 1;
                tree.add(ci, ni);
                if (at(B.PUSH, { pushed: vars.n, order })) return result;
            }
        }

        if (!found && at(B.FAIL, { result: false })) return result;   // return false
        const last = found
            ? snapshot(B.IF_TARGET, { result: true })
            : snapshot(B.FAIL, { result: false });
        last.step = step - 1;
        return { ...last, total: step, iterStarts, keys, final: true };
    }

    /** The boxes a bomb placed on (r, c) would hit, found like main() does (the first one per direction). */
    function boxesInRangeCells(chars, r, c, playerRange, items) {
        const boxes = [];
        for (const [dr, dc] of DIR_CHANGE) {
            let rr = r, cc = c;
            for (let i = 0; i < playerRange - 1; ++i) {
                rr += dr; cc += dc;
                if (!isValid(rr, cc)) break;
                const ch = chars[rr][cc];
                if (isBox(ch)) { boxes.push({ row: rr, col: cc }); break; }
                else if (ch === WALL || (items && items[rr][cc])) break;
            }
        }
        return boxes;
    }

    /** Boxes a bomb placed on (r, c) would hit, counted like main() does (one per direction). */
    function countBoxesInRange(chars, r, c, playerRange, items) {
        return boxesInRangeCells(chars, r, c, playerRange, items).length;
    }

    /**
     * Replays the target-selection loop of main(). Returns every aStar() call the bot
     * makes during the turn, together with the "Best Target" values after each call.
     */
    function analyzeTurn(turn, myId) {
        const built = buildTurn(turn, myId);
        const { chars, items, player, playerRange } = built;
        const runs = [];
        if (!player) return { ...built, runs };

        let best = { boxes: -1, distance: Infinity, target: null };

        for (let r = 0; r < HEIGHT; ++r) {
            for (let c = 0; c < WIDTH; ++c) {
                if (chars[r][c] !== EMPTY) continue;
                const boxesInRange = countBoxesInRange(chars, r, c, playerRange, items);

                if (boxesInRange >= best.boxes) {
                    const target = { row: r, col: c };
                    const res = aStar(chars, player, target);
                    if (boxesInRange > best.boxes) {
                        if (res.pathLength > -1) {
                            best = { boxes: boxesInRange, distance: res.pathLength, target };
                        }
                    } else if (res.pathLength > -1 && res.pathLength < best.distance) {
                        best = { ...best, distance: res.pathLength, target };
                    }
                    runs.push({
                        target,
                        boxesInRange,
                        pathLength: res.pathLength,
                        iterations: res.iterations,
                        best: { ...best },
                    });
                }
            }
        }
        return { ...built, runs };
    }

    const api = {
        HEIGHT, WIDTH, FLAG_NONE, FLAG_VISITED, FLAG_FRONTIER, FLAG_PATH,
        buildTurn, aStar, aStarDebug, LINE, bfs, bfsDebug, BFS_LINE, analyzeTurn, countBoxesInRange, boxesInRangeCells, PriorityQueue,
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.HSCore = api;
})(this);
