# Promo video build

`docs/media/vesper-promo.{mp4,webm,gif}` and `vesper-promo-poster.png` are built
by `build_promo.py` from the **real app screenshots** in `docs/screenshots/`.
No UI is mocked or redrawn: every app frame is a real screenshot of the running
Vesper app, framed by newspaper-style title cards, captions and short factual
strips in the project's FT Origami palette (paper, claret, teal, ink).

## How the screenshots were captured

The screenshots were taken from the running app on the current `master`:

- `npm run dev` on `http://127.0.0.1:5173`
- Headless Chromium via Playwright, viewport 1440 × 900 at 2× pixel density
- A fresh profile for the real onboarding dialog (`onboarding-light.png`)
- Sample feeds, folders and articles (with local photos embedded in the article
  bodies) seeded into the app's IndexedDB `VesperDB` so the three-pane reader,
  search, night mode, zen mode, shortcuts dialog and settings dialog show real
  app UI with content. The seed data lives only in the browser profile used for
  the capture; it is not part of the app or the repository.
- The onboarding and dialog screenshots are cropped to the dialog area by
  `CROPS` in `build_promo.py` so they read clearly at 1080p.

Screenshots in `docs/screenshots/` are 1920 × 1200 PNG (downsampled from the
2880 × 1800 captures).

## What it does

`build_promo.py` composes 39 seconds of 1920 × 1080, 30 fps silent frames with
Pillow and pipes them to ffmpeg:

1. Title card — masthead, tagline, `reader.liu.nz`.
2. Real onboarding dialog — "Start with a feed."
3. Real three-pane reader in light mode.
4. Real three-pane reader in dark mode.
5. Real zen mode (`z`) — one calm column.
6. Real search results.
7. Real keyboard shortcuts and settings dialogs (dark).
8. Three-column newspaper strip: offline-first, your data, open and calm.
9. End card — tagline, URLs, MIT.

The fonts in `fonts/` are Playfair Display and IBM Plex Sans (SIL Open Font
License 1.1, see `fonts/OFL-*.txt`) so it matches the app's typography.

## Run it again

Needs Python with Pillow, and `ffmpeg`/`ffprobe` on `PATH`.

```bash
python tools/promo/build_promo.py
python tools/promo/build_promo.py --stills   # also write key frames to out/promo/stills/
```

`out/` is ignored by git. Outputs go to `docs/media/`. Copy the MP4, WebM and
poster to `static/promo/` if the in-app promo link should point at new files.
