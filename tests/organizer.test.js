import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { buildScanAndPlan } from '../src/planner.js';
import {
  deleteDuplicateFiles,
  executeCategorization,
  undoCategorization,
} from '../src/organizer.js';
import { listRunLogs } from '../src/logger.js';
import { scanFolder } from '../src/scanner.js';
import { createAppServer } from '../src/server.js';
import vercelHandler from '../api/index.js';

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'ssfo-test-'));
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

test('Sprint 1: Scan calculates duplicate counts and file-type breakdown (JPG, PDF, PPT, .application, PNG)', async () => {
  const dir = await makeTempDir();
  try {
    await fs.writeFile(path.join(dir, 'photo1.jpg'), 'same-image');
    await fs.writeFile(path.join(dir, 'photo2.jpg'), 'same-image');
    await fs.writeFile(path.join(dir, 'doc.pdf'), 'pdf-bytes');
    await fs.writeFile(path.join(dir, 'deck.ppt'), 'ppt-bytes');
    await fs.writeFile(path.join(dir, 'app.application'), 'manifest-bytes');
    await fs.writeFile(path.join(dir, 'screen.png'), 'png-bytes');

    const plan = await buildScanAndPlan(dir, { destinationType: 'same_folder' });

    assert.equal(plan.summary.totalFiles, 6);
    assert.equal(plan.summary.duplicateCount, 1);
    assert.equal(plan.summary.duplicateMessage, '1 duplicate file found');

    const counts = Object.fromEntries(
      plan.typeBreakdown.map((item) => [item.folder, item.count])
    );
    assert.equal(counts.JPG, 2);
    assert.equal(counts.PDF, 1);
    assert.equal(counts.PPT, 1);
    assert.equal(counts.application, 1);
    assert.equal(counts.PNG, 1);

    // Ensure Scan did not move any files
    assert.equal(await exists(path.join(dir, 'JPG')), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Sprint 2: Categorize supports Option A (same folder) and Option B (separate destination root)', async () => {
  const sourceDir = await makeTempDir();
  const customDestDir = await makeTempDir();
  try {
    await fs.writeFile(path.join(sourceDir, 'pic.png'), 'png-1');
    await fs.writeFile(path.join(sourceDir, 'setup.application'), 'app-1');

    // Option B simulation (custom destination path like C:\SmartFileOrganizer)
    const plan = await buildScanAndPlan(sourceDir, {
      destinationType: 'c_drive',
      customDestination: customDestDir,
    });

    const result = await executeCategorization(plan);
    assert.equal(result.record.summary.moved, 2);
    assert.equal(await exists(path.join(customDestDir, 'PNG', 'pic.png')), true);
    assert.equal(await exists(path.join(customDestDir, 'application', 'setup.application')), true);

    // Only folders for present categories should be created (no empty PDF or PPT folders)
    assert.equal(await exists(path.join(customDestDir, 'PDF')), false);
    assert.equal(await exists(path.join(customDestDir, 'PPT')), false);

    // Undo should move files back from Option B destination to original folder
    const undoResult = await undoCategorization(sourceDir);
    assert.equal(undoResult.undoSummary.restored, 2);
    assert.equal(await exists(path.join(sourceDir, 'pic.png')), true);
    assert.equal(await exists(path.join(sourceDir, 'setup.application')), true);
  } finally {
    await fs.rm(sourceDir, { recursive: true, force: true });
    await fs.rm(customDestDir, { recursive: true, force: true });
  }
});

test('Sprint 3: Same-name conflicts never overwrite, JSON log records actions, and re-scan skips created folders', async () => {
  const dir = await makeTempDir();
  try {
    await fs.mkdir(path.join(dir, 'PDF'));
    await fs.writeFile(path.join(dir, 'PDF', 'report.pdf'), 'existing-pdf-content');
    await fs.writeFile(path.join(dir, 'report.pdf'), 'new-different-pdf-content');

    const plan = await buildScanAndPlan(dir, {
      includeSubfolders: false,
      destinationType: 'same_folder',
    });

    assert.equal(plan.summary.renamedConflicts, 1);
    const execResult = await executeCategorization(plan);
    assert.equal(execResult.record.summary.moved, 1);

    assert.equal(await exists(path.join(dir, 'PDF', 'report.pdf')), true);
    assert.equal(await exists(path.join(dir, 'PDF', 'report (1).pdf')), true);

    const logs = await listRunLogs(dir);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].undone, false);

    // Re-scanning even with includeSubfolders: true skips created output folders
    const rescan = await buildScanAndPlan(dir, { includeSubfolders: true });
    assert.equal(rescan.summary.totalFiles, 0);

    const undoResult = await undoCategorization(dir);
    assert.equal(undoResult.undoSummary.restored, 1);
    assert.equal(await exists(path.join(dir, 'report.pdf')), true);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Sprint 4: Error handling for invalid/empty paths and HTTP API smoke test', async () => {
  const dir = await makeTempDir();
  const missingDir = path.join(dir, 'missing');
  const filePath = path.join(dir, 'only-a-file.jpg');
  await fs.writeFile(filePath, 'jpg-bytes');

  await assert.rejects(() => scanFolder(missingDir), /does not exist/i);
  await assert.rejects(() => scanFolder(filePath), /not a folder/i);
  await assert.rejects(() => undoCategorization(dir), /No active categorization log/i);

  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const scanRes = await fetch(`${baseUrl}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetDir: dir, destinationType: 'same_folder' }),
    });
    assert.equal(scanRes.status, 200);
    const scanData = await scanRes.json();
    assert.equal(scanData.plan.summary.totalFiles, 1);

    const catRes = await fetch(`${baseUrl}/api/categorize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetDir: dir, destinationType: 'same_folder' }),
    });
    assert.equal(catRes.status, 200);
    const catData = await catRes.json();
    assert.equal(catData.success, true);
    assert.equal(catData.movedCount, 1);
    assert.deepEqual(catData.categoriesCreated, ['JPG']);
    assert.equal(await exists(path.join(dir, 'JPG', 'only-a-file.jpg')), true);

    const undoRes = await fetch(`${baseUrl}/api/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetDir: dir }),
    });
    assert.equal(undoRes.status, 200);
    assert.equal(await exists(path.join(dir, 'only-a-file.jpg')), true);
  } finally {
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Sprint Update B: Delete the Duplicates keeps one original copy and removes duplicates via API', async () => {
  const dir = await makeTempDir();
  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    await fs.writeFile(path.join(dir, 'a.pdf'), 'identical-pdf-bytes');
    await fs.writeFile(path.join(dir, 'b.pdf'), 'identical-pdf-bytes');
    await fs.writeFile(path.join(dir, 'c.pdf'), 'identical-pdf-bytes');
    await fs.writeFile(path.join(dir, 'unique.png'), 'unique-png-bytes');

    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const delRes = await fetch(`${baseUrl}/api/delete-duplicates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetDir: dir }),
    });
    assert.equal(delRes.status, 200);
    const delData = await delRes.json();
    assert.equal(delData.success, true);
    assert.equal(delData.deletedCount, 2);
    assert.equal(delData.duplicateCount, 0);
    assert.equal(delData.message, 'Duplicates deleted (2 files removed)');
    assert.ok(Array.isArray(delData.typeBreakdown));
    assert.ok(delData.updatedPlan);

    // Original a.pdf and unique.png remain; b.pdf and c.pdf are removed
    assert.equal(await exists(path.join(dir, 'a.pdf')), true);
    assert.equal(await exists(path.join(dir, 'b.pdf')), false);
    assert.equal(await exists(path.join(dir, 'c.pdf')), false);
    assert.equal(await exists(path.join(dir, 'unique.png')), true);

    // Direct module call on clean folder returns 0 deletions
    const secondRun = await deleteDuplicateFiles(dir);
    assert.equal(secondRun.deletedCount, 0);
    assert.equal(secondRun.message, 'No duplicate files were deleted');
  } finally {
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Sprint Update C: Vercel serverless entrypoint handles /api/health and cloud mode cleanly', async () => {
  const previousVercel = process.env.VERCEL;
  process.env.VERCEL = '1';

  const http = await import('node:http');
  const server = http.default.createServer((req, res) => vercelHandler(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const health = await fetch(`${baseUrl}/api/index.js?route=health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.runtime, 'vercel');
    assert.equal(health.isVercel, true);

    const scanRes = await fetch(`${baseUrl}/api/index.js?route=scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetDir: 'C:\\Windows' }),
    });
    assert.equal(scanRes.status, 400);
    const scanErr = await scanRes.json();
    assert.equal(scanErr.success, false);
    assert.equal(scanErr.cloudMode, true);
  } finally {
    server.close();
    if (previousVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = previousVercel;
    }
  }
});
