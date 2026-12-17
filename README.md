# Smart File Organizer

A simple, beginner-friendly **Smart File Organizer** built with **zero external dependencies** on Node.js (`v20+`). It lets you select any folder on Windows, scan it to see exact **SHA-256 duplicate counts** and **file-type breakdowns** (`JPG`, `PDF`, `PPT`, `.application`, `PNG`, etc.), choose where the categorized folders should be saved, and safely categorize or undo changes.

---

## Exact User Flow

1. **Select / Browse a File or Folder**:
   - Click **Browse File...** (pick any file to select its parent folder), **Browse Folder...** (opens a native Windows folder picker), paste a folder path, or click **Create Sample Folder** for safe testing.
2. **Scan & Summary Report (Before Moving Anything)**:
   - Click **Scan Folder** to inspect files (without changing anything on disk).
   - Displays **`X duplicate files found`** using SHA-256 hashing and provides a one-click **Delete the Duplicates** button to remove duplicate copies while keeping one original copy per unique file hash.
   - Displays a clear count breakdown for **`JPG files`**, **`PDF files`**, **`PPT files`**, **`.application files`**, **`PNG files`**, and any other detected extensions.
3. **Choose Destination & Click "Categorize"**:
   - **Option A — Inside the same selected folder**: creates `<SelectedFolder>\JPG`, `PDF`, `PPT`, `application`, `PNG`, etc.
   - **Option B — Inside the `C:` drive**: creates `C:\SmartFileOrganizer\JPG`, `PDF`, `PPT`, `application`, `PNG`, etc. (with clear error/fallback guidance if `C:\` requires Administrator write permission).
   - Click **Categorize** to create only the needed type folders and move files safely. Once finished, the UI displays **`Categorize is done`** with moved counts and created folders.
4. **Conflict Safety, Action Log & Undo**:
   - Same-name files are never overwritten (`file (1).pdf`).
   - Every run writes a readable JSON log inside `<SelectedFolder>\.ssfo-logs\`.
   - Click **Undo** anytime to restore moved files back to their original paths.

---

## Project Structure

```text
SSFO/
├── package.json              # Node.js >=20 ESM config & scripts (zero dependencies)
├── vercel.json               # Static /public output + /api/* rewrite to api/index.js
├── AGILE_SDLC.md             # Sprint 1-4 stories, acceptance criteria & summary
├── README.md
├── api/
│   └── index.js              # Vercel serverless entrypoint for /api/* routes
├── src/
│   ├── rules.js              # Extension -> folder rules (JPG, PDF, PPT, application, PNG, ...)
│   ├── scanner.js            # Folder scan + file-type breakdown + safety ignores
│   ├── hasher.js             # Size-first + streaming SHA-256 duplicate detection
│   ├── planner.js            # Preview builder for Option A / Option B + rename conflict safety
│   ├── logger.js             # JSON action log storage & history lookup
│   ├── organizer.js          # Safe file moves (cross-drive EXDEV support), duplicate deletion & Undo
│   ├── cli.js                # Terminal CLI (scan, categorize, undo, history)
│   └── server.js             # Shared HTTP handler + localhost server (does not listen on Vercel)
├── public/
│   ├── index.html            # Lightweight Web UI (supports Localhost & Vercel Cloud Mode)
│   ├── style.css             # Clean CSS
│   └── app.js                # Browser UI logic (auto-switches between Localhost & Vercel mode)
└── tests/
    └── organizer.test.js     # Automated unit, API & Vercel handler tests
```

---

## Deploying to Vercel

- **Framework Preset:** `Other`
- **Root Directory:** `.` (repository root)
- **Build Command:** *(leave empty / none needed)*
- **Output Directory:** `public` (configured in `vercel.json`)
- **Environment Variables:** None required (`VERCEL=1` is set automatically by Vercel).
- **How it works on Vercel:** Static files in `public/` load via CDN, `/api/*` routes through `api/index.js`, and the UI switches to **Vercel Cloud Mode** using browser file/folder pickers (`Browse File...`, `Browse Folder...`, or `Create Sample Folder`) without attempting server-side `C:\` disk access.

---

## Exact Commands to Install, Start, and Test

No `npm install` step is needed because only built-in Node.js modules are used.

1. **Run Tests:**
   ```powershell
   npm test
   ```
2. **Start the Local Web UI:**
   ```powershell
   npm start
   ```
   Open `http://127.0.0.1:3000` in your browser.
3. **Optional CLI Usage:**
   ```powershell
   node src/cli.js scan "C:\path\to\folder"
   node src/cli.js categorize "C:\path\to\folder" --dest same --apply
   node src/cli.js categorize "C:\path\to\folder" --dest c_drive --apply
   node src/cli.js history "C:\path\to\folder"
   node src/cli.js undo "C:\path\to\folder"
   ```
