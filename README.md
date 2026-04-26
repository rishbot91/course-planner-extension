# Course Roadmap — Udemy Sync (PoC)

Proof-of-concept Chrome extension. Pulls your Udemy course curriculum via Udemy's internal API and formats it for the Course Roadmap web app.

## What it does (and doesn't)

**Does:**
- Detects when you're on a Udemy course page (URL contains `udemy.com/course/...`)
- Extracts the course ID (from the page, falling back to a slug→ID API lookup)
- Fetches the full curriculum via `/api-2.0/courses/{id}/subscriber-curriculum-items/` with pagination
- Transforms into the web app's data shape with heuristic load scores
- Offers two copy options:
  - **JSON for web app** — structured format for direct import
  - **Paste-format** — matches the text format the current web app's Add view already accepts

**Doesn't (yet):**
- Sync progress (which lectures you've watched) — still manual check-off
- Automatically push to the web app — you copy and paste
- Handle courses you don't own (API will return 403)

## Install (unpacked, for testing)

1. Open Chrome and go to `chrome://extensions`
2. Toggle **Developer mode** on (top right)
3. Click **Load unpacked**
4. Select this folder (`udemy-extension/`)
5. The extension appears in your toolbar

## Use

1. Log into udemy.com, open any course you own (the `/course/.../learn/...` URL)
2. Click the extension icon
3. Click **Fetch curriculum** — waits a few seconds
4. Click **⟶ Copy JSON for web app**
5. Switch to the Course Roadmap tab → **+ Add** → **Import JSON**

The app reads directly from the clipboard. No pasting, no retyping names. The course appears with lectures, sections, and heuristic load scores already set. Hit **Rescore with AI** in the Today view for sharper scoring.

## Legacy option

The **Copy as paste-format** button is still there for backwards compatibility with the text-based import. Use it only if the JSON import fails.

## How auth works

The extension has no login flow of its own. It uses `credentials: "include"` on fetch calls so the browser sends your existing udemy.com session cookies. If you're logged in on udemy.com in the same Chrome profile, the API calls work. If not, you'll get a 401/403 error.

## Files

- `manifest.json` — MV3 manifest, requests `udemy.com/*` host permission
- `popup.html` — extension popup UI
- `popup.js` — course detection, API fetch, transform
- `icon.png` — extension icon

## Known limitations of this PoC

- **Course ID detection is best-effort.** The script looks at `data-clp`, `data-module-args`, and `window.UD.gaData` — all of which Udemy may change. There's a fallback that resolves slug→ID via the API, which is more stable.
- **Rate limits.** One fetch per page of 200 items. A 400-lecture course = 2 requests. Nothing aggressive.
- **Transform uses same heuristic load scoring as the web app's client-side pass.** To get AI-scored loads, import into the web app and hit "Rescore with AI."
