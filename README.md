# MediaHunter

A lightweight Manifest V3 Chrome extension for all Chromium-based browsers (Chrome, Edge, Brave, Opera, Vivaldi, Arc) that detects and downloads videos, images, and audio from the current website.

## Features

- **Unified popup menu** with numbered rows (`Video 1.mp4`, `Image 1.jpg`, `Audio 1.mp3`, etc.), thumbnails, click-to-preview modal, format badges, resolution, duration, and file size.
- **Filter tabs:** `All` · `Videos` · `Images` · `Audio` + **Download All**.
- **Minimal on-page buttons:** Compact, frosted-glass floating **Download** button on videos and large images, with automatic **Download All** on multi-item posts and carousels.
- **Smart image filtering:** Picks the highest-resolution `srcset` URL and skips tiny icons, avatars, and SVGs.
- **Carousel & Reel deduplication:** Prevents overlapping duplicate buttons on multi-slide posts.
- **Optional local helper (`helper/`):** Tiny Python + `yt-dlp` + `ffmpeg` server for merging separate DASH video & audio streams into a single `.mp4`.

## Install (Developer Mode)

1. Download or clone this repository.
2. Open your browser's extensions page (`chrome://extensions`, `edge://extensions`, `brave://extensions`, etc.).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select this folder.

## Optional Local Helper

For sites that split video and audio into separate DASH streams:

1. Ensure **Python 3**, **FFmpeg**, and **`yt-dlp`** (`pip install yt-dlp`) are installed.
2. Run `helper/start_helper.bat` (starts a local server on `http://127.0.0.1:47654`).
3. Click **Download** on a video — merged `.mp4` files are saved to your `Downloads` folder as `Video 1.mp4`, `Video 2.mp4`, etc.

## Structure

```text
├── manifest.json       # Manifest V3 config
├── background.js       # Service worker (network sniffing, downloads, badge)
├── content.js          # DOM media scanner & minimal Shadow DOM overlay
├── popup.html / .css / .js
├── icons/              # 16px, 48px, 128px PNG icons
└── helper/             # Optional local yt-dlp + ffmpeg helper (excluded from store ZIP)
```

## Disclaimer & Responsible Use

MediaHunter is provided for **educational and personal use only** (for example, saving content you own, have permission to download, or that is openly licensed).

- **Respect copyright & creators:** Only download media that you have the legal right or explicit permission to save. Do not redistribute, re-upload, or monetize copyrighted content without authorization.
- **Terms of Service:** You are responsible for complying with the Terms of Service of every website you use with this extension (including platforms like Instagram, YouTube, TikTok, X, and Facebook).
- **No DRM bypass:** MediaHunter does **not** bypass DRM, paywalls, private account restrictions, or other technical access controls.
- **No warranty / liability:** This software is provided "as is" without warranty of any kind. The authors and contributors are not responsible for any misuse or violations of applicable laws or platform policies.

## License

MIT
