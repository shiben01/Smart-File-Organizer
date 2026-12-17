# Agile SDLC Plan & Sprint Review Summary

## Architecture Flow

```text
  [Web UI / CLI]
        │
        ▼  (1. Select Folder & Scan)
  [planner.js] ──▶ [scanner.js] ──▶ [hasher.js (SHA-256)]
        │                                    │
        ├──▶ [rules.js (JPG, PDF, PPT, application, PNG, ...)]
        │
        ▼  (2. User picks Option A or Option B & clicks "Categorize")
  [organizer.js] ──▶ Creates needed folders & moves safely ──▶ [logger.js (.ssfo-logs/*.json)]
        ▲
        └── (3. Undo restores moved files in reverse order)
```

---

## Sprint Breakdown

### Sprint 1 — Folder Selection, Scanning & Type/Duplicate Summary
- **User Story:** As a user, I want to select a folder and see duplicate counts plus counts for types like JPG, PDF, PPT, .application, and PNG after scanning.
- **Modules:** `src/rules.js`, `src/scanner.js`, `src/hasher.js`, `src/server.js` (`/api/browse`, `/api/scan`).
- **Acceptance Criteria Met:**
  - Native Windows folder picker (`Browse Folder...`), path input, and sample demo folder creator.
  - Scans files cleanly without modifying disk or re-scanning already created output/log folders.
  - Displays `X duplicate files found` and per-type counts (`JPG files`, `PDF files`, `PPT files`, `.application files`, `PNG files`, plus any other extensions).

### Sprint 2 — Destination Picker (Same Folder vs. `C:` Drive) & "Categorize" Execution
- **User Story:** As a user, I want to choose whether categorized folders go inside the selected folder or inside `C:` drive, then click "Categorize" to organize them.
- **Modules:** `src/planner.js`, `src/organizer.js`, `public/index.html`, `public/app.js`.
- **Acceptance Criteria Met:**
  - Option A creates folders inside `<SelectedFolder>\<Type>`.
  - Option B creates folders inside `C:\SmartFileOrganizer\<Type>` (customizable) with cross-drive move support (`EXDEV` copy+unlink fallback).
  - Creates folders only for file types present, executing only when **Categorize** is clicked.

### Sprint 3 — Conflict Handling, Action Log & Undo
- **User Story:** As a user, I want safe handling of duplicate/same-name files and a way to undo or review what was moved.
- **Modules:** `src/planner.js`, `src/logger.js`, `src/organizer.js`.
- **Acceptance Criteria Met:**
  - Same-name collisions are automatically renamed (`file (1).pdf`) so existing files are never overwritten.
  - Duplicate copies can be moved to `_Duplicates/` or flagged and left in place.
  - Every run writes a readable JSON log in `<SelectedFolder>\.ssfo-logs\`, and **Undo** restores files in reverse order and removes empty created folders.

### Sprint 4 — Error Handling, Testing & Agile Summary
- **User Story:** As a developer/student, I want clean error handling, basic test checks, and a clear sprint summary for my software engineering project.
- **Modules:** `tests/organizer.test.js`, `README.md`, `AGILE_SDLC.md`.
- **Acceptance Criteria Met:**
  - Handles missing paths, file-instead-of-directory inputs, locked/missing files, empty folders, and `C:\` permission errors (`EACCES`/`EPERM`) gracefully.
  - Automated `npm test` suite passes all 4 sprint test cases including HTTP endpoint smoke tests.

---

## Recent Sprint Updates

### Sprint Update A — Reliable Categorize Completion (`"Categorize is done"`)
- Added **Browse File...** (`/api/browse-file`) alongside **Browse Folder...** (`/api/browse`).
- Added `AbortController` timeouts and `try / catch / finally` button state resets in `public/app.js` plus `Cache-Control: no-store` headers in `src/server.js` so the UI never stays stuck on `"Categorizing..."`.
- Standardized `/api/categorize` JSON responses (`success`, `movedCount`, `skippedCount`, `errorCount`, `destinationRoot`, `categoriesCreated`, `logId`) and displayed **`Categorize is done`** with a clear summary directly in Section 3.

### Sprint Update B — Fast One-Click "Delete the Duplicates"
- **User Story:** As a user, I want duplicate detection and deletion to be fast, remove extra duplicate copies while keeping one original, and show **`Duplicates deleted (X files removed)`** right away.
- **Acceptance Criteria Met:**
  - `detectDuplicates()` in `src/hasher.js` groups files by byte size first and only hashes files that share the same size.
  - `deleteDuplicateFiles()` in `src/organizer.js` deletes duplicate copies, skips locked files gracefully into `skippedFiles`, and returns `updatedPlan`, `duplicateCount`, and `typeBreakdown` in a single response (`POST /api/delete-duplicates`).
  - `public/app.js` updates the scan report immediately in one round-trip, displays **`Duplicates deleted (X files removed)`**, and always resets the button state in `finally`.

### Sprint Update C — Vercel Serverless Compatibility & Dual-Mode Browser Workspace
- **User Story:** As a developer/user, I want pushing to GitHub to deploy cleanly on Vercel without build/routing/disk errors, while keeping full local folder & `C:\` drive organization on `localhost`.
- **Acceptance Criteria Met:**
  - Added `vercel.json` (`outputDirectory: "public"` and `/api/:path*` rewrite) and `api/index.js` serverless handler importing `handleApiRequest` from `src/server.js`.
  - `src/server.js` only calls `server.listen(...)` when executed directly on `localhost` (`!isVercelRuntime()`), never inside Vercel serverless execution.
  - `public/app.js` detects runtime via `/api/health`: on `localhost`, uses native Windows **Browse File...** / **Browse Folder...** and real disk operations; on Vercel, uses browser file/folder pickers + in-memory Web Crypto SHA-256 workspace so **Delete the Duplicates** and **Categorize** work without touching cloud server disk or `C:\`.
  - Verified all 6 automated tests (`npm test`) including the Vercel serverless handler test.

---

## Sprint Retrospective & Future Backlog

- **What went well:** Modular single-responsibility files (`rules`, `scanner`, `hasher`, `planner`, `logger`, `organizer`, `server`, `cli`) with zero external dependencies made testing and maintenance simple.
- **Future Backlog (Sprint 5+):**
  - Custom user-defined extension mappings saved to a config JSON file.
  - Multi-folder batch queue and CSV export of scan reports.
