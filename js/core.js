// Port of the lesson bot (bots/wood1/main.cpp): board parsing, target selection and A*.
// The priority queue reproduces std::priority_queue (push_heap / pop_heap) so that
// ties between equal heuristic values are broken exactly as in the C++ bot.
(function (root) {
    'use strict';

    const HEIGHT = 11;
    const WIDTH = 13;
    const PLAYER_TYPE = 0;
    const BOMB_TYPE = 1;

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
    // FrontierElement::operator< : a.h > b.h
    const less = (a, b) => a.h > b.h;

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
        let player = null;
        let playerRange = -1;

        for (const [type, owner, x, y, param1, param2] of turn.entities) {
            if (type === PLAYER_TYPE && owner === myId) {
                player = { row: y, col: x };
                playerRange = param2;
            } else if (type === BOMB_TYPE && owner !== myId) {
                const enemyBombRange = param2;
                chars[y][x] = ENEMY_BOMB_TARGET;
                for (const [dr, dc] of DIR_CHANGE) {
                    let r = y, c = x;
                    for (let i = 0; i < enemyBombRange - 1; ++i) {
                        r += dr; c += dc;
                        if (!isValid(r, c)) break;
                        const ch = chars[r][c];
                        if (isBox(ch) || ch === WALL) break;
                        chars[r][c] = ENEMY_BOMB_TARGET;
                    }
                }
            }
            if (type === BOMB_TYPE) {
                chars[y][x] = BOMB;
            }
        }
        return { chars, player, playerRange };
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
            // queue entries in pop order; outdated: the cell was expanded already or has a better copy
            const queue = popOrder(frontier.c).map(({ r, c, h }) => {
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
                queue, iterations, pathLength, final, current,
                source: { row: source.row, col: source.col },
            };
        };

        frontier.push({ r: source.row, c: source.col, h: manhattan(source.row, source.col, target.row, target.col) });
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
                    frontier.push({ r: nr, c: nc, h });
                }
            }
        }
        return snapshot(true);
    }

    /** The boxes a bomb placed on (r, c) would hit, found like main() does (the first one per direction). */
    function boxesInRangeCells(chars, r, c, playerRange) {
        const boxes = [];
        for (const [dr, dc] of DIR_CHANGE) {
            let rr = r, cc = c;
            for (let i = 0; i < playerRange - 1; ++i) {
                rr += dr; cc += dc;
                if (!isValid(rr, cc)) break;
                const ch = chars[rr][cc];
                if (isBox(ch)) { boxes.push({ row: rr, col: cc }); break; }
                else if (ch === WALL) break;
            }
        }
        return boxes;
    }

    /** Boxes a bomb placed on (r, c) would hit, counted like main() does (one per direction). */
    function countBoxesInRange(chars, r, c, playerRange) {
        return boxesInRangeCells(chars, r, c, playerRange).length;
    }

    /**
     * Replays the target-selection loop of main(). Returns every aStar() call the bot
     * makes during the turn, together with the "Best Target" values after each call.
     */
    function analyzeTurn(turn, myId) {
        const built = buildTurn(turn, myId);
        const { chars, player, playerRange } = built;
        const runs = [];
        if (!player) return { ...built, runs };

        let best = { boxes: -1, distance: Infinity, target: null };

        for (let r = 0; r < HEIGHT; ++r) {
            for (let c = 0; c < WIDTH; ++c) {
                if (chars[r][c] !== EMPTY) continue;
                const boxesInRange = countBoxesInRange(chars, r, c, playerRange);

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
        buildTurn, aStar, analyzeTurn, countBoxesInRange, boxesInRangeCells, PriorityQueue,
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.HSCore = api;
})(this);
