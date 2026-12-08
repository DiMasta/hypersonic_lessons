#!/usr/bin/env python3
"""Convert a CodinGame Hypersonic replay (findByGameId JSON) into the per-turn
inputs that a bot receives (grid rows + entities), plus each player's output.

Usage: python3 convert_replay.py replay.json out.json
"""
import json
import sys

WIDTH, HEIGHT = 13, 11
BASE_RANGE = 3


def parse_state(lines, i, n_players):
    """Parse the dynamic part of a keyframe view starting at line index i."""
    players = []
    for p in range(n_players):
        f = lines[i].split(); i += 1
        players.append({"x": int(f[0]), "y": int(f[1]), "score": int(f[3]),
                        "alive": f[4] == "1", "bombsLeft": int(f[5])})
    nb = int(lines[i]); i += 1
    bombs = []
    for _ in range(nb):
        f = list(map(int, lines[i].split())); i += 1
        bombs.append({"x": f[0], "y": f[1], "range": f[2], "timer": f[3], "id": f[4], "owner": f[5]})
    groups = int(lines[i]); i += 1           # explosion groups (chains)
    for _ in range(groups):
        k = int(lines[i]); i += 1 + k
    nd = int(lines[i]); i += 1
    destroyed = [int(lines[i + k]) for k in range(nd)]; i += nd
    ni = int(lines[i]); i += 1
    items = []
    for _ in range(ni):
        f = list(map(int, lines[i].split())); i += 1
        items.append({"x": f[0], "y": f[1], "type": f[2], "id": f[3]})
    return players, bombs, destroyed, items


def main(src, dst):
    replay = json.load(open(src))
    frames = replay["frames"]
    init = frames[0]["view"].split("\n")
    n_players = int(init[3].split()[2])
    n_boxes = int(init[4])
    boxes = {}
    for k in range(n_boxes):
        bid, x, y, t = map(int, init[5 + k].split())
        boxes[bid] = (x, y, t)
    i = 5 + n_boxes + 1
    players = []
    for p in range(n_players):
        f = init[i].split(); i += 1
        players.append({"x": int(f[0]), "y": int(f[1]), "alive": True, "bombsLeft": int(f[5])})
    ranges = [BASE_RANGE] * n_players
    bombs, items = [], []

    names = []
    for a in replay["agents"]:
        if "codingamer" in a:
            names.append(a["codingamer"]["pseudo"])
        elif "arenaboss" in a:
            names.append(a["arenaboss"]["nickname"])
        else:
            names.append("Player %d" % a["index"])

    def snapshot(outputs):
        grid = [["X" if (x % 2 == 1 and y % 2 == 1) else "." for x in range(WIDTH)] for y in range(HEIGHT)]
        for (x, y, t) in boxes.values():
            grid[y][x] = str(t)
        ents = []
        for pid, p in enumerate(players):
            if p["alive"]:
                ents.append([0, pid, p["x"], p["y"], p["bombsLeft"], ranges[pid]])
        for b in bombs:
            ents.append([1, b["owner"], b["x"], b["y"], b["timer"], b["range"]])
        for it in items:
            ents.append([2, 0, it["x"], it["y"], it["type"], 0])
        return {"grid": ["".join(r) for r in grid], "entities": ents, "outputs": outputs}

    turns = []
    outputs = [None] * n_players
    for fr in frames[1:]:
        if "stdout" in fr and fr["agentId"] >= 0:
            outputs[fr["agentId"]] = fr["stdout"].strip()
        if not fr["keyframe"]:
            continue
        # state before this turn's actions is the input of this turn
        turns.append(snapshot(list(outputs)))
        outputs = [None] * n_players
        lines = fr["view"].split("\n")
        new_players, bombs, destroyed, new_items = parse_state(lines, 2, n_players)
        for bid in destroyed:
            boxes.pop(bid, None)
        # range pickups: a range item (type 1) that vanished under a player
        new_ids = {it["id"] for it in new_items}
        for it in items:
            if it["id"] in new_ids or it["type"] != 1:
                continue
            for pid, p in enumerate(new_players):
                if p["alive"] and p["x"] == it["x"] and p["y"] == it["y"]:
                    ranges[pid] += 1
        items = new_items
        players = new_players

    out = {"gameId": replay["gameId"], "names": names, "turns": turns}
    json.dump(out, open(dst, "w"), separators=(",", ":"))
    print("turns:", len(turns))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
