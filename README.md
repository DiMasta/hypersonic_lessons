# Hypersonic lessons

Interactive visualizations for the CodinGame game **Hypersonic**.

## A* visualization

`index.html` replays a CodinGame match and, for every turn, steps through the
target selection and A* searches exactly as the C++ test bot performs them
(the JS port in `js/core.js` reproduces `std::priority_queue` tie-breaking).

* Cell colours: yellow = frontier, blue = visited, green = on the shortest path,
  red = target cell of the current A* search. Every cell the search has reached shows
  its depth.
* Controls (bottom left): a slider with step buttons for the turn, the A* search and
  the A* iteration, plus a play button for each:
  * iteration ▶▶ plays the whole animation, every A* iteration of every search and turn;
  * search ▶▶ jumps search by search, each shown finished;
  * turn ▶▶ plays the game turn by turn.

* **☰ Menu** (faint icon in the top left corner, or `M`):
  * *Replay* – paste a CodinGame replay link or pick a bundled replay, and choose
    *My player*, the player whose bot logic is visualized;
  * *Playback* – speed in steps per second;
  * *Export* – *Save PNG* downloads the current frame at 1920×1080 (without the HTML
    controls, menu and tooltip).
* Hovering a cell shows its row / column index, depth, heuristic (Manhattan distance
  to the target) and A* flags (frontier, visited, on path, target). A left click hides
  the tooltip, the next click shows it again. For frontier and visited cells the
  Manhattan path from the cell to the target is drawn as a red line.
* Keyboard: `Space` play/pause the animation, `←`/`→` iteration,
  `Shift+←`/`Shift+→` A* search, `PageUp`/`PageDown` turn.
* The current step is kept in the URL hash (`#turn-search-iteration`).
* `?replay=<gameId>` loads `data/<gameId>.json` (default `938969221`), `?player=<id>`
  selects *My player*.

Textures in `img/` come from the HyperSonic referee in
[eulerscheZahl/RefereeCollection](https://github.com/eulerscheZahl/RefereeCollection/tree/master/HyperSonic).

### Opening a CodinGame replay

Paste the replay link (e.g. `https://www.codingame.com/replay/938969221`) into the menu.
Bundled replays (`data/`) load directly. CodinGame does not let websites download
replays, so any other replay is downloaded by the **replay helper**, a small script
running on the machine that has the page open (Python 3, standard library only):

```bash
python3 tools/replay_helper.py
```

It listens on `http://localhost:8765` and fetches `/replay/<gameId>` from CodinGame for
the page. The menu also links to the script for download. Chrome may ask once to allow
the page to access devices on the local network; allow it.

To bundle a replay with the page instead, download it and convert it:

```bash
curl -X POST -H "Content-Type: application/json" -d '[938969221, null]' \
  https://www.codingame.com/services/gameResultRemoteService/findByGameId -o replay.json
node tools/convert_replay.js replay.json
```

which writes `data/<gameId>.json` and adds it to `data/index.json` (the replay list).

When changing `css/` or `js/`, bump the `?v=` number on their URLs in `index.html`
so browsers do not keep using cached copies from GitHub Pages.
