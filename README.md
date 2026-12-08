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
  * *Replay* – paste a CodinGame replay link, pick a bundled replay, open a replay file (a raw CodinGame replay JSON
    or an already converted one) and choose *My player*, the player whose bot
    logic is visualized;
  * *Playback* – speed in steps per second;
  * *Export* – *Save PNG* downloads the current frame at 1920×1080 (without the HTML
    controls, menu and tooltip).
* Hovering a cell shows its row / column index, depth, heuristic (Manhattan distance
  to the target) and A* flags (frontier, visited, on path, target), and draws the
  Manhattan path from the cell to the target as a red line.
* Keyboard: `Space` play/pause the animation, `←`/`→` iteration,
  `Shift+←`/`Shift+→` A* search, `PageUp`/`PageDown` turn.
* The current step is kept in the URL hash (`#turn-search-iteration`).
* `?replay=<gameId>` loads `data/<gameId>.json` (default `938969221`), `?player=<id>`
  selects *My player*.

Textures in `img/` come from the HyperSonic referee in
[eulerscheZahl/RefereeCollection](https://github.com/eulerscheZahl/RefereeCollection/tree/master/HyperSonic).

### Opening a CodinGame replay

CodinGame does not allow other sites to fetch replays, so a pasted link only loads
directly when the replay is bundled in `data/`. For any other replay use the
**bookmarklet**: drag *Hypersonic A\** from the menu to the bookmarks bar, open the
replay on codingame.com and click the bookmark. It downloads the replay there and
opens it in this page.

To download the replay JSON yourself, either open any page on codingame.com, then run this in the browser's
developer console (replace the game id):

```js
fetch('/services/gameResultRemoteService/findByGameId', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '[938969221, null]' })
    .then((r) => r.blob()).then((b) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'replay.json'; a.click(); });
```

or use curl:

```bash
curl -X POST -H "Content-Type: application/json" -d '[938969221, null]' \
  https://www.codingame.com/services/gameResultRemoteService/findByGameId -o replay.json
```

Open it from the menu (*From file*), or bundle it with the page:

```bash
node tools/convert_replay.js replay.json
```

which writes `data/<gameId>.json` and adds it to `data/index.json` (the *Bundled* list).

When changing `css/` or `js/`, bump the `?v=` number on their URLs in `index.html`
so browsers do not keep using cached copies from GitHub Pages.
