import json
import os
import shutil
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = "127.0.0.1"
PORT = 47654
DOWNLOADS_DIR = Path.home() / "Downloads"
DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)


def next_video_path(ext: str = "mp4") -> Path:
    idx = 1
    while True:
        candidate = DOWNLOADS_DIR / f"Video {idx}.{ext}"
        if not candidate.exists():
            return candidate
        idx += 1


def find_ytdlp() -> list[str]:
    exe = shutil.which("yt-dlp")
    if exe:
        return [exe]
    return [sys.executable, "-m", "yt_dlp"]


class Handler(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _json(self, code: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self.path.rstrip("/") == "/health":
            self._json(200, {
                "ok": True,
                "ffmpeg": bool(shutil.which("ffmpeg")),
                "downloads": str(DOWNLOADS_DIR),
            })
            return
        self._json(404, {"ok": False, "error": "Not found"})

    def do_POST(self):
        if self.path.rstrip("/") != "/download":
            self._json(404, {"ok": False, "error": "Not found"})
            return

        length = int(self.headers.get("Content-Length", "0") or 0)
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            self._json(400, {"ok": False, "error": "Invalid JSON"})
            return

        url = (data.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            self._json(400, {"ok": False, "error": "Missing or invalid URL"})
            return

        out_path = next_video_path("mp4")
        cmd = [
            *find_ytdlp(),
            "-f", "bv*+ba/b",
            "--merge-output-format", "mp4",
            "--no-playlist",
            "--no-warnings",
            "-o", str(out_path),
            url,
        ]

        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=180,
            )
            if proc.returncode != 0:
                err = (proc.stderr or proc.stdout or "yt-dlp failed").strip()
                self._json(500, {"ok": False, "error": err[-300:]})
                return

            self._json(200, {
                "ok": True,
                "filename": out_path.name,
                "path": str(out_path),
            })
        except subprocess.TimeoutExpired:
            self._json(504, {"ok": False, "error": "Download timed out"})
        except Exception as e:
            self._json(500, {"ok": False, "error": str(e)})

    def log_message(self, fmt, *args):
        print(f"[MediaCatch Helper] {fmt % args}", flush=True)


if __name__ == "__main__":
    print(f"MediaCatch Helper running on http://{HOST}:{PORT}", flush=True)
    print(f"Saving merged MP4 videos to: {DOWNLOADS_DIR}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
