# Hypersonic lessons

Interactive visualizations for the CodinGame game **Hypersonic**.

## A* visualization

`index.html` replays a CodinGame match and, for every turn, steps through the
target selection and A* searches exactly as the lesson bot `bots/wood1/main.cpp`
performs them (the JS port in `js/core.js` reproduces `std::priority_queue`
tie-breaking, and matches the C++ on every A* call of the bundled replays).

The board on the right:

* Cell colours: yellow = frontier, blue = visited, green = on the shortest path,
  red = target cell of the current A* search. Every cell the search has reached shows
  its depth and an arrow to its parent (the cell it was reached from). The target cell shows the boxes in its range (as the bot counts them) as
  small crates laid out like dice pips, under the red fill, and thin brown dashed lines
  run from a dot in its centre to those boxes.
* **What the cells show** – a right click on a board cell opens a menu of checkboxes:
  *Nothing*, *All*, *Depth* (the cell's level in the search tree), *F / V* (F while in
  the frontier, V once visited), *h* (A* only: the heuristic, the Manhattan distance to
  the target, a red number in the cell's bottom right corner, on every cell the search
  has reached) and *Parent arrow*, remembered per algorithm (A*: depth, h and parent
  arrows, BFS: nothing). Depth or F / V alone is drawn big in the middle of
  the cell; both are smaller, on one line (`2 F`), or the depth over the letter when one
  line would run into the arrows.
  `Esc` or a click elsewhere closes the menu.
* Optional cell indices (`row * 13 + col`, 0 to 142, left to right and top to bottom)
  in the top left corner of every cell (menu → *View*, or `I`). While they are shown,
  the search tree and the frontier name cells by their index (the frontier adds the cell
  as a small subscript), and every tree node is labelled whatever the size of the tree.
* Cells the bot marks as hit by an enemy bomb (`ENEMY_BOMB_TARGET`, `&`) show a
  semi-transparent explosion (a blast stops at a box or a wall, and at a reward on the
  floor, which it still hits). Each bomb has a badge with the turns left before it
  explodes (its timer), outlined in its owner's colour.

The panel on the left (drawn on the canvas, so it is part of the saved PNG):

* a two-line header, each value after its label, in shared columns that stay put from step to step (sized for the largest values): the current **turn**, **A* search** and **iteration**,
  then the **best target** found so far, its
  **boxes** in range and **distance**. Every turn starts with
  search 0: the board as the turn begins, before the first A* search (no target, no
  iterations);
* until a target is found the best target shows the bot's invalid start values
  (`(-1, -1)`, `-1`, `-1`), dimmed. Cells are written `(column, row)` – x, y – by default; *View → Coordinates* (or `X`)
  switches to `(row, column)`;
* the **search tree**: every cell the search has reached, under the cell it was reached
  from (its parent), coloured like the board, with the target ringed in red. Depth grows
  downwards (vertical layout, default) or to the right (horizontal layout). The tree
  moves instead of jumping: when a step changes it, every node glides to its new place
  and a new child grows out of its parent (as long as a flight to the queue);
* the **frontier** (a priority queue), in the order the entries will be popped
  (▶ = next; among equal priorities first in, first out), with each entry's priority `f = g + h` (depth + Manhattan distance, in purple).
  Outdated copies – left behind when a cell got a better priority, or whose cell was
  already expanded – are crossed out; popping one is an iteration that skips it.
  Above it, **Current** holds `c`, the cell popped last (see the steps below).
* **Step by step** (A* and BFS alike): the search-tree view goes **neighbour by
  neighbour**, with the cells outlined on the board (`source`, `c`, `n`: white while
  looked at, green when pushed, red when turned down). It stops at the start, every push,
  every pop, marking the popped cell visited (A*: or skipping an outdated copy, crossed
  out in Current), the target found, every neighbour looked at (`n` only outlined), then
  pushed (orange, flying from the board into the empty dashed place at the end of the
  frontier – in A* it then rises from there to the place its priority gives it, one
  entry at a time: it swaps with the entry above it, then the next, each sliding down
  a row as it is passed; meanwhile its `h`, the red Manhattan line from the cell to the
  target, fades in and out) or turned down (red), A*'s path traced back from the target cell by cell (`cell` in magenta), and the
  end. A popped cell flies from the front of the frontier into **Current** (an empty
  dashed slot until the first pop) while the rest slides up – yellow when popped (its
  board cell stays orange until it is marked visited), blue once visited. `Shift` +
  arrows (and `Space`, playing) go iteration by iteration; the pseudo-code view goes
  line by line. The outlines are drawn under the depths, arrows, players, names, cell
  indices and timers.

### Algorithms (F1, F2): the way to A*

The lesson builds A* up one idea at a time; the function keys switch the algorithm
(also *View → Algorithm*). Every algorithm searches the same targets the bot's A*
searches (the turns, searches and best targets stay the same); a switch starts the
search on screen again from its beginning (pressing the key of the algorithm already
shown restarts it too). The algorithm is part of the link (`?algo=bfs`) and of the saved
states.

* `F1` **A\*** – the lesson bot, with everything described above.
* `F2` **BFS** – breadth-first search: the frontier is a simple queue (first in, first
  out). The source is pushed; every iteration pops the next cell (`c`), marks it
  visited (blue) and pushes its walkable neighbours that are neither visited nor already
  in the frontier (`if walkable(n) and not visited[n] and n ∉ frontier`; coloured like
  the frontier while they wait in the queue), until the queue is empty or the popped cell
  is the target. So the queue never holds a cell twice and no popped cell has to be
  skipped. Once the target is popped (it becomes `c`), its branch of the search tree is
  the path: green on the board, in the tree and on the parent arrows, as in A*. There is no priority or path: no Manhattan line, and the tooltip keeps
  only the boxes in range and the in frontier and visited flags. The pseudo code keeps no
  parents, but the **search tree** is built all the same: every cell hangs under the cell
  that pushed it first (that copy is popped first, the queue being first in, first out),
  so the tree grows with every first push and its levels are the distances from the
  source. Hovering a node shows its branch in green, like in A*. On the board BFS shows
  nothing on the cells until chosen with a right click (depth = the level in that tree,
  F / V, parent arrows: the arrow of a cell just pushed for the first time is yellow). The frontier is hidden on every switch to BFS (`F` shows it, apart from
  A*'s setting): shown, it is the queue, popped from the top, ending with an empty
  dashed place; every cell pushed flies from the board into that place (in the pseudo
  code, the end of the `frontier` variable), and a new empty place follows it. The search
  starts with the queue empty, so the source is the first cell to fly in. Above the queue
  is **Current**, as in A*; in the pseudo code `c` is the first variable, drawn the same
  way. The pseudo code is BFS's own; both views go step by step as described above.

### Pseudo-code mode (debugger)

*View → Left panel → Pseudo code* (or `Ctrl+D`, which switches back too) puts the A* of the lesson bot, as pseudo code,
in place of the search tree, and steps through it **line by line** like a debugger:

* **Stage 1 – search**: pop the cell with the smallest `f`, skip outdated copies, mark it
  visited, stop at the target, otherwise look at its neighbours and push the ones that are
  walkable, not visited and new to the frontier or reached by a shorter way (re-parented).
* **Stage 2 – backtrack**: from the target, follow `parent[cell]` back to the source,
  adding each cell to the path. Its code appears only once the search loop is over and
  the backtracking starts.

The line just executed is highlighted (green / red for a condition that held / failed),
with its value at the end of the line (`c`, `n`, `g`, `f = g + h`, true / false…).
Below the code, **Variables** shows first the **`frontier`** (so it stays in place while
the other rows come and go): its entries `(cell) f` in the order they will be popped (▶
marks the next one, outdated copies are crossed out, the entry just pushed is outlined in
green; up to three lines, then "+ N more"). Then `target`, `c`, `n` (and its direction),
`g`, `f` and each part of the neighbour check (`walkable(n) ✓ not visited[n] ✓
n ∉ frontier ✓`, or `g < g[n]` for a frontier cell). While
backtracking it shows `target`, `cell` and the result. There is no separate Frontier
panel in this mode, so the code gets the whole width of the panel. The board follows:

* `c` (cyan), `n` (dashed: white, then green / red with the check's result), `cell`
  (magenta, while backtracking) and `source` (at the start) are outlined on the board;
* every reached cell has an **arrow to its parent** (yellow when just set, green on the
  path; the right-click menu turns them off); depths, flags and the frontier change line by line.

Keys: `→` / `←` next / previous line, `Shift+→` / `Shift+←` next / previous iteration (the
`while` check), `↑` / `↓` and `Shift+W` / `Shift+S` as in tree mode. The Steps window gets a fourth row,
*Pseudo-code line*, with its own slider and ▶ (line by line). The header stays the same as in
tree mode; the URL hash gets the line step
(`#turn-search-iteration-line`). Switching between the two modes keeps the point of the
search (the iteration).

The pseudo code is drawn a little larger than the text size and grows with it only as far
as the panel allows. Hiding the frontier (`F`) removes the `frontier` variable.

### Hovering and view options

Hovering a frontier entry or a tree node outlines its cell on the board, and hovering a
board cell highlights its tree node and frontier entries. Hovering a **tree node** also shows its
branch – the shortest path from the source to that cell found so far – the way the final
path is shown: green cells on the board, green nodes and edges in the tree (the tooltip
keeps the cell's real flags). The tree and the frontier can be
hidden, and the tree layout changed, in the menu (*View*); without the frontier the tree
uses the whole width of the panel. The browser remembers these choices.

* Hovering a cell (on the board, in the tree or in the frontier) turns its row and column
  indices on the board's edges red and shows a tooltip: the cell on one line (`56: (colIdx=4, rowIdx=4)`, the index only with the cell indices shown), depth, parent,
  heuristic (Manhattan distance to the target), priority, boxes in range (empty cells),
  A* flags (frontier, visited, on path, target), plus the bomb (timer, range) and player
  (bombs left, range) on it. For frontier and visited cells the Manhattan path from the
  cell to the target is drawn as a red line. A double click hides the tooltip, the line
  and the dashed lines to the boxes; the next one shows them again.
* **Steps** window (faint slider icon in the top left corner, or `` ` ``): a slider with
  step buttons (⏮ ⏭) for the turn, the A* search and the A* iteration, plus a
  play / pause button (▶) for each:
  * iteration ▶ plays the whole animation, every A* iteration of every search and turn;
  * search ▶ jumps search by search, each shown finished;
  * turn ▶ plays the game turn by turn.
* **☰ Menu** (faint icon in the top left corner, or `M`):
  * *Replay* – paste a CodinGame replay link or pick a replay from the list, and choose
    *My player*, the player whose bot logic is visualized;
  * *Saved states* – the states saved with `Ctrl+S` (newest first); choosing one brings
    back its replay, player, turn, A* search, iteration and view (View options, tooltip
    and lines on / off). *Delete* removes the chosen one. They are kept in the worker's
    database, so every device shows the same list (see *Saved replays and states* below);
  * *View* – left panel: search tree or pseudo code (`Ctrl+D`), show / hide the tree / code
    (`T`), the frontier (`F`), the cell indices (`I`) and the rewards – the power-ups on
    the floor and in the boxes (`O`), coordinates `(column, row)` or
    `(row, column)` (`X`), text size − / + (also `Ctrl` + mouse wheel; 50–200 %, the middle button goes back to
    100 %; the frontier, the tree and the pseudo code grow with it as far as their room
    allows), tree layout vertical / horizontal (`L`);
  * *Playback* – speed in steps per second;
  * *Export* – *Save PNG* downloads the current frame at 1920×1080, with the pen's
    drawings (without the windows, the tooltip and the laser pointer).
* Keyboard (`W` `A` `S` `D` work like the arrows): `←`/`→` previous / next step (`Shift`:
  iteration),
  `↑`/`↓` next / previous A* search,
  `Shift+W` / `Shift+S` next / previous turn, a presentation clicker's next / previous
  buttons (`PageDown` / `PageUp`) work like `D` / `A`,
  `Space` play / pause from the current state iteration by iteration, on through the
  searches and the turns (the iteration ▶ of the Steps window; any step key pauses it),
  `` ` `` Steps window, `Ctrl+S` save the current state, `Ctrl+C` copy the view as an image (like *Save PNG*, with the drawings; to paste into slides), `M` menu, `Esc` closes them, `T` / `F` / `I` / `O` show or hide the search
  tree / the frontier / the cell indices / the rewards (power-ups), `L` switches the tree layout, `+` / `-` larger /
  smaller text (also `Ctrl` + mouse wheel; `0` back to 100 %), `Ctrl+D` search tree /
  pseudo code, `X` coordinates
  order; in pseudo-code mode `←`/`→` step one line, with `Shift` one iteration.
  `H` (or `?`) opens a popup in the bottom right corner listing all the shortcuts. The letter shortcuts work
  with any keyboard layout (a Cyrillic one too): they follow the keys' places on an English layout.
* **Presenting**: over the view the cursor is a **laser pointer**, a red dot with a fading
  tail (`P` or *View → Laser pointer* turns it off). Dragging with the left mouse button
  draws with a **pen** on top of everything; with `Shift` held the line goes straight –
  horizontal, vertical or diagonal, whichever is closest to the mouse's movement
  (pressing `Shift` in the middle of a stroke straightens the rest of it). The drawings
  stay while you step through the replay; `Ctrl+Z` undoes the last one, `Ctrl+Y` (or
  `Ctrl+Shift+Z`) redoes it, and `Delete` (or `C`) clears them all – a clear can be undone
  too. A left click without dragging draws a dot (not the click that brings the browser window back into focus); a
  double click draws nothing and toggles the tooltip instead (the first click's dot waits
  0.4 s for a second click before it stays). A right click on a cell opens the menu of
  what the cells show.
* The current step is kept in the URL hash (`#turn-search-iteration`, search 0 = the
  turn before its first search).
* `?replay=<gameId>` opens any replay (bundled, or downloaded as described below;
  default `938969221`), `?player=<id>` selects *My player*.

Textures in `img/` come from the HyperSonic referee in
[eulerscheZahl/RefereeCollection](https://github.com/eulerscheZahl/RefereeCollection/tree/master/HyperSonic),
except the players: `img/PlayerFacings.png` holds the idle robots of CodinGame's own
Hypersonic viewer (first frame of each animation, a row per player, columns facing
down / up / left / right). Each player faces the way of its last move, worked out from
consecutive positions (as the referee does; everyone starts facing down).

Player names: the replays were played with the CodinGame account *Di_Test*, shown as
*Di_Masta* (`NAME_ALIASES` in `js/replay.js`).

### Opening a CodinGame replay

Paste the replay link (e.g. `https://www.codingame.com/replay/938969221`) into the menu,
or open the page with `?replay=<gameId>`. Bundled replays (`data/`) load directly.
CodinGame does not let websites download replays (no CORS headers, and requests from
other sites get HTTP 403), so any other replay is downloaded by, in this order:

1. the **Cloudflare Worker** (`worker/replay-proxy.js`), set in `js/config.js`;
2. the **local replay helper**, `python3 tools/replay_helper.py` (Python 3, standard
   library only), running on the machine that has the page open. It listens on
   `http://localhost:8765`; Chrome may ask once to allow the page to access devices on
   the local network.

#### Deploying the Cloudflare Worker (one time)

The worker fetches `GET /replay/<gameId>` from CodinGame on the server side and returns
it with CORS headers for `https://dimasta.github.io` (and localhost). Finished replays
are cached at Cloudflare for a week. The free Workers plan is more than enough.

In the Cloudflare dashboard:

1. Sign in at <https://dash.cloudflare.com> (a free account is fine).
2. **Workers & Pages → Create → Start with Hello World**, name it `hypersonic-replays`,
   click **Deploy**.
3. **Edit code**, replace the whole `worker.js` with the content of
   `worker/replay-proxy.js`, click **Deploy**.
4. Check `https://hypersonic-replays.<your-subdomain>.workers.dev/replay/938969221`
   returns JSON.

Or with the command line, from the `worker/` folder:

```bash
npx wrangler login
```

```bash
npx wrangler deploy
```

Then put the worker URL into `js/config.js`:

```js
replayProxy: 'https://hypersonic-replays.<your-subdomain>.workers.dev',
```

To serve the page from another site, add its origin to the worker's `ALLOWED_ORIGINS`
variable (comma separated; see `worker/wrangler.toml`).

#### Saved replays and states (Cloudflare D1 database)

The menu's *Replay* list shows the **lesson replays** bundled in `data/` and the
**saved replays** kept in a Cloudflare D1 database (SQLite) connected to the worker.
A replay loaded from a CodinGame link that is in neither list gets a **Save** button
next to the list; saving it makes it appear in the list for everyone who opens the
site, on any device, and it keeps loading even if CodinGame removes the game. Anyone
on the site can save (there are no accounts yet).

The worker stores the raw CodinGame replay and answers:

* `GET /replays` – the saved replays (`id`, `title`, `turns`, `savedAt`);
* `POST /replays/<gameId>` – saves a Hypersonic replay (only from the allowed origins);
* `GET /replay/<gameId>` – a saved replay from the database, otherwise from CodinGame.

The **saved states** (`Ctrl+S`) are kept in the same database, so they are available on
every device you present from. The worker answers:

* `GET /states` – the saved states, newest first (`id`, `savedAt`, replay, player, turn,
  search, iteration, line step, view options);
* `POST /states` – saves a state (JSON body, only from the allowed origins);
* `DELETE /states/<id>` – deletes one (the menu asks first, as it is gone for everyone).

Without the database, or while the worker cannot be reached, the page keeps new states
in the browser (listed as *local N*); the next time the database answers they are moved
into it.

Setting up the database (one time), in the Cloudflare dashboard:

1. **Storage & databases → D1 SQL database → Create database**, name it
   `hypersonic-lessons`.
2. Open the `hypersonic-replays` worker → **Settings → Bindings → Add binding →
   D1 database**, variable name `DB`, database `hypersonic-lessons`, then save / deploy.
3. **Edit code**, replace the code with `worker/replay-proxy.js`, click **Deploy**.
4. `https://hypersonic-replays.<your-subdomain>.workers.dev/` now answers
   `{"ok":true,"database":true,"states":true}`. The worker creates its tables on first use.

Without the binding the worker still downloads replays and the page simply shows no
Save button. To remove a saved replay, run
`DELETE FROM replays WHERE id = '<gameId>';` in the database's **Console** tab.
With `wrangler deploy`, enable the `[[d1_databases]]` section in `worker/wrangler.toml`
(the deploy replaces bindings added in the dashboard).

#### Bundling a replay

To bundle a replay with the page, download it and convert it:

```bash
curl -X POST -H "Content-Type: application/json" -d '[938969221, null]' \
  https://www.codingame.com/services/gameResultRemoteService/findByGameId -o replay.json
node tools/convert_replay.js replay.json
```

which writes `data/<gameId>.json` and adds it to `data/index.json` (the replay list).

When changing `css/` or `js/`, bump the `?v=` number on their URLs in `index.html`
so browsers do not keep using cached copies from GitHub Pages.

## Lesson bots

* `bots/wood1/main.cpp` – the C++ bot for the A* lesson (Wood league 1). Each turn it
  marks the cells hit by enemy bombs (once all entities are read, so a reward on the floor
  stops a blast after the reward's cell whatever the input order), picks the empty cell
  with the most boxes in range (a reward between the cell and a box blocks that box;
  ties broken by the shortest A* path) and moves there, then bombs on arrival. The A*
  updates a frontier cell when it finds a shorter path to it (a new copy is pushed to
  the frontier – a priority queue – and outdated copies are skipped when popped). Among
  entries with the same priority the one pushed first is popped first: each
  `FrontierElement` carries a push counter (`order`) that `operator<` compares on a tie.
  Build with `g++ -std=c++17 -O2 bots/wood1/main.cpp`; define `REDIRECT_INPUT` to read
  `input.txt` and write `output.txt` instead of stdin/stdout.
