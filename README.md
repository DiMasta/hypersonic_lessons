# Hypersonic lessons

Interactive visualizations for the CodinGame game **Hypersonic**.

## A* visualization

`index.html` replays a CodinGame match and, for every turn, steps through the
target selection and A* searches exactly as the C++ test bot performs them
(the JS port in `js/core.js` reproduces `std::priority_queue` tie-breaking).

* Cell colours: yellow = frontier, blue = visited, green = on the shortest path,
  red = target cell of the current A* search.
* Controls (bottom left): turn, A* search and A* iteration; *Save PNG* downloads
  the current frame at 1920×1080.
* Keyboard: `←`/`→` iteration, `Shift+←`/`Shift+→` A* search, `PageUp`/`PageDown` turn.
* The current step is kept in the URL hash (`#turn-search-iteration`).
* `?replay=<gameId>` loads `data/<gameId>.json` (default `938969221`).

Textures in `img/` come from the HyperSonic referee in
[eulerscheZahl/RefereeCollection](https://github.com/eulerscheZahl/RefereeCollection/tree/master/HyperSonic).

### Adding a replay

```bash
curl -X POST -H "Content-Type: application/json" -d '[<gameId>, null]' \
  https://www.codingame.com/services/gameResultRemoteService/findByGameId -o replay.json
python3 tools/convert_replay.py replay.json data/<gameId>.json
```
