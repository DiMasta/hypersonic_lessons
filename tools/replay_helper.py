#!/usr/bin/env python3
"""Local replay helper for the Hypersonic A* visualization.

CodinGame does not let other websites download replays, but a program running on
your own machine can. Start this helper, then paste a CodinGame replay link into
the visualization's menu: the page asks the helper for the replay, the helper
downloads it from CodinGame and hands it back.

Usage:
    python3 replay_helper.py [--port 8765]

Only the Python standard library is needed. The helper listens on 127.0.0.1 only.
"""
import argparse
import json
import re
import sys
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CODINGAME_API = "https://www.codingame.com/services/gameResultRemoteService/findByGameId"
DEFAULT_PORT = 8765


def download_replay(game_id):
    body = json.dumps([int(game_id), None]).encode("utf-8")
    request = urllib.request.Request(
        CODINGAME_API,
        data=body,
        headers={"Content-Type": "application/json", "User-Agent": "hypersonic-replay-helper"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read()


class Handler(BaseHTTPRequestHandler):
    def send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        # Chrome's Private / Local Network Access: allow a public page to reach localhost
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def reply(self, status, payload, content_type="application/json"):
        self.send_response(status)
        self.send_cors_headers()
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_cors_headers()
        self.end_headers()

    def do_GET(self):
        if self.path in ("/", "/ping"):
            self.reply(200, b'{"ok":true}')
            return
        match = re.fullmatch(r"/replay/(\d+)", self.path)
        if not match:
            self.reply(404, b'{"error":"use /replay/<gameId>"}')
            return
        game_id = match.group(1)
        try:
            data = download_replay(game_id)
            print(f"replay {game_id}: {len(data)} bytes")
            self.reply(200, data)
        except urllib.error.HTTPError as err:
            print(f"replay {game_id}: CodinGame answered HTTP {err.code}")
            self.reply(502, json.dumps({"error": f"CodinGame answered HTTP {err.code}"}).encode())
        except Exception as err:  # network errors, timeouts
            print(f"replay {game_id}: {err}")
            self.reply(502, json.dumps({"error": str(err)}).encode())

    def log_message(self, fmt, *args):
        pass  # keep the console quiet; replays are logged in do_GET


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    args = parser.parse_args()

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"Replay helper running on http://localhost:{args.port} (Ctrl+C to stop)")
    print("Paste a CodinGame replay link in the visualization's menu to load it.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
