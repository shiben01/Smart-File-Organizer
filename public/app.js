const targetDirInput = document.getElementById('targetDir');
const includeSubfoldersInput = document.getElementById('includeSubfolders');
const duplicateActionSelect = document.getElementById('duplicateAction');
const customDestinationInput = document.getElementById('customDestination');
const cDriveInputWrap = document.getElementById('cDriveInputWrap');
const optionAPreview = document.getElementById('optionAPreview');
const runtimeBadge = document.getElementById('runtimeBadge');

const browserFileInput = document.getElementById('browserFileInput');
const browserFolderInput = document.getElementById('browserFolderInput');

const browseFileBtn = document.getElementById('browseFileBtn');
const browseBtn = document.getElementById('browseBtn');
const sampleBtn = document.getElementById('sampleBtn');
const scanBtn = document.getElementById('scanBtn');
const deleteDuplicatesBtn = document.getElementById('deleteDuplicatesBtn');
const categorizeBtn = document.getElementById('categorizeBtn');
const undoBtn = document.getElementById('undoBtn');
const historyBtn = document.getElementById('historyBtn');

const statusBanner = document.getElementById('statusBanner');
const duplicateDeleteStatus = document.getElementById('duplicateDeleteStatus');
const categorizeStatus = document.getElementById('categorizeStatus');

const summarySection = document.getElementById('summarySection');
const destinationSection = document.getElementById('destinationSection');
const duplicateBanner = document.getElementById('duplicateBanner');
const duplicatesBox = document.getElementById('duplicatesBox');
const duplicatesList = document.getElementById('duplicatesList');
const typeBreakdownGrid = document.getElementById('typeBreakdownGrid');
const warningsBox = document.getElementById('warningsBox');
const warningsList = document.getElementById('warningsList');
const previewTableBody = document.getElementById('previewTableBody');
const historyList = document.getElementById('historyList');

let isCloudMode = false;
let hasScannedCurrentTarget = false;
let latestPlannedMoves = 0;
let latestDuplicateCount = 0;

// In Vercel/cloud mode, selected files live safely in browser memory
// because cloud servers cannot read or write a visitor's local C:\ drive.
let cloudFolderName = 'SelectedFiles';
let cloudFiles = [];
let cloudLogs = [];

const HIGHLIGHT_TYPES = [
  { folder: 'JPG', label: 'JPG files' },
  { folder: 'PDF', label: 'PDF files' },
  { folder: 'PPT', label: 'PPT files' },
  { folder: 'application', label: '.application files' },
  { folder: 'PNG', label: 'PNG files' },
];

const EXTENSION_TO_FOLDER = {
  '.jpg': { folder: 'JPG', label: 'JPG files' },
  '.jpeg': { folder: 'JPG', label: 'JPG files' },
  '.pdf': { folder: 'PDF', label: 'PDF files' },
  '.ppt': { folder: 'PPT', label: 'PPT files' },
  '.pptx': { folder: 'PPT', label: 'PPT files' },
  '.application': { folder: 'application', label: '.application files' },
  '.png': { folder: 'PNG', label: 'PNG files' },
};

function setBanner(element, message, type = 'info') {
  element.textContent = message;
  element.className = `status status-${type}`;
}

function hideBanner(element) {
  element.className = 'status hidden';
  element.textContent = '';
}

function showStatus(message, type = 'info') {
  setBanner(statusBanner, message, type);
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = String(text ?? '');
  return div.innerHTML;
}

function getSelectedDestinationType() {
  const checked = document.querySelector('input[name="destinationType"]:checked');
  return checked ? checked.value : 'same_folder';
}

function getRequestPayload() {
  return {
    targetDir: targetDirInput.value.trim(),
    includeSubfolders: includeSubfoldersInput.checked,
    duplicateAction: duplicateActionSelect.value,
    destinationType: getSelectedDestinationType(),
    customDestination: customDestinationInput.value.trim(),
  };
}

/**
 * Sends a POST JSON request with a safety timeout so the UI never hangs forever.
 */
async function postJson(url, payload, timeoutMs = 45000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.success === false) {
      throw new Error(data.error || `Request failed (HTTP ${response.status})`);
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Request timed out. Please check if a file is locked or try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Detects whether the app is running locally on Node.js or deployed on Vercel.
 */
async function detectRuntime() {
  try {
    const response = await fetch('/api/health');
    const data = await response.json();
    isCloudMode = Boolean(data.isVercel) || (data.platform && data.platform !== 'win32');
  } catch {
    isCloudMode = false;
  }

  if (isCloudMode) {
    runtimeBadge.textContent = 'Vercel Cloud Mode';
    targetDirInput.placeholder = 'Use Browse File, Browse Folder, or Create Sample Folder';
    targetDirInput.readOnly = true;
    historyList.innerHTML =
      '<p class="muted">Cloud mode runs safely in your browser session (local C:\\ disk writes are disabled on Vercel servers).</p>';
  } else {
    runtimeBadge.textContent = 'Localhost Mode';
  }
}

/* ============================================================================
 * Browser / Cloud Mode Helpers (used when deployed on Vercel)
 * ========================================================================== */

function getBrowserTypeInfo(fileName) {
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx).toLowerCase() : '';
  if (!ext) {
    return { folder: 'Other', label: 'Other (no extension)', ext: '' };
  }
  if (EXTENSION_TO_FOLDER[ext]) {
    return { ...EXTENSION_TO_FOLDER[ext], ext };
  }
  const upper = ext.slice(1).toUpperCase();
  return { folder: upper, label: `${upper} files`, ext };
}

async function hashBrowserEntrySha256(entry) {
  const bytes = entry.rawBytes
    ? entry.rawBytes
    : new Uint8Array(await entry.fileObj.arrayBuffer());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function buildCloudPlan(options) {
  const { includeSubfolders, duplicateAction, destinationType, customDestination } = options;

  // Filter out subfolders when "Include subfolders" is unchecked,
  // and always skip previously organized folders inside the browser workspace.
  const activeFiles = cloudFiles.filter((entry) => {
    if (entry.relativePath.includes('/')) {
      const topSegment = entry.relativePath.split('/')[0];
      if (entry.organized || topSegment === '_Duplicates') {
        return false;
      }
      if (!includeSubfolders) {
        return false;
      }
    }
    return true;
  });

  // Fast size-first duplicate detection in the browser
  const bySize = new Map();
  for (const item of activeFiles) {
    if (!bySize.has(item.size)) {
      bySize.set(item.size, []);
    }
    bySize.get(item.size).push(item);
  }

  const enriched = [];
  const duplicateGroups = new Map();

  for (const group of bySize.values()) {
    if (group.length === 1) {
      enriched.push({ ...group[0], isDuplicate: false, duplicateOf: null });
      continue;
    }

    const seenHash = new Map();
    for (const item of group) {
      const hash = await hashBrowserEntrySha256(item);
      const original = seenHash.get(hash);
      if (original) {
        const dupItem = { ...item, sha256: hash, isDuplicate: true, duplicateOf: original.relativePath };
        enriched.push(dupItem);
        if (!duplicateGroups.has(hash)) {
          duplicateGroups.set(hash, [original]);
        }
        duplicateGroups.get(hash).push(dupItem);
      } else {
        const firstItem = { ...item, sha256: hash, isDuplicate: false, duplicateOf: null };
        seenHash.set(hash, firstItem);
        enriched.push(firstItem);
      }
    }
  }

  enriched.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  // Build type breakdown
  const countsMap = new Map();
  for (const h of HIGHLIGHT_TYPES) {
    countsMap.set(h.folder, { folder: h.folder, label: h.label, count: 0, isHighlighted: true });
  }
  for (const item of enriched) {
    const info = getBrowserTypeInfo(item.name);
    const existing = countsMap.get(info.folder);
    if (existing) {
      existing.count += 1;
    } else {
      countsMap.set(info.folder, { folder: info.folder, label: info.label, count: 1, isHighlighted: false });
    }
  }
  const typeBreakdown = Array.from(countsMap.values()).filter((x) => x.isHighlighted || x.count > 0);

  const destRoot =
    destinationType === 'c_drive'
      ? (customDestination || 'C:\\SmartFileOrganizer')
      : cloudFolderName;

  const reserved = new Set(cloudFiles.map((f) => f.relativePath.toLowerCase()));
  const operations = [];

  for (const item of enriched) {
    const info = getBrowserTypeInfo(item.name);
    if (item.isDuplicate && duplicateAction === 'skip') {
      operations.push({
        action: 'skip',
        id: item.id,
        name: item.name,
        typeFolder: info.folder,
        isDuplicate: true,
        fromRelative: item.relativePath,
        toRelative: item.relativePath,
        renamed: false,
        reason: `Exact duplicate of ${item.duplicateOf} (flagged & left in place)`,
      });
      continue;
    }

    const targetFolder = item.isDuplicate ? '_Duplicates' : info.folder;
    const dotIdx = item.name.lastIndexOf('.');
    const base = dotIdx >= 0 ? item.name.slice(0, dotIdx) : item.name;
    const ext = dotIdx >= 0 ? item.name.slice(dotIdx) : '';

    let candidateRel = `${targetFolder}/${item.name}`;
    let counter = 1;
    let renamed = false;
    while (reserved.has(candidateRel.toLowerCase())) {
      renamed = true;
      candidateRel = `${targetFolder}/${base} (${counter})${ext}`;
      counter += 1;
    }
    reserved.add(candidateRel.toLowerCase());

    const displayTo = destinationType === 'c_drive' ? `${destRoot}\\${candidateRel.replace(/\//g, '\\')}` : candidateRel;
    operations.push({
      action: 'move',
      id: item.id,
      name: item.name,
      typeFolder: targetFolder,
      isDuplicate: item.isDuplicate,
      fromRelative: item.relativePath,
      toRelative: displayTo,
      targetRelPath: candidateRel,
      renamed,
      reason: item.isDuplicate
        ? `Exact duplicate of ${item.duplicateOf}`
        : `Categorized as ${info.label}${renamed ? ' (renamed to avoid overwrite)' : ''}`,
    });
  }

  const duplicateCount = Array.from(duplicateGroups.values()).reduce(
    (sum, grp) => sum + (grp.length - 1),
    0
  );

  return {
    sourceRoot: cloudFolderName,
    destinationRoot: destRoot,
    destinationType,
    summary: {
      totalFiles: enriched.length,
      duplicateCount,
      duplicateMessage: `${duplicateCount} duplicate ${duplicateCount === 1 ? 'file' : 'files'} found`,
      plannedMoves: operations.filter((o) => o.action === 'move').length,
      skipped: operations.filter((o) => o.action === 'skip').length,
      renamedConflicts: operations.filter((o) => o.renamed).length,
    },
    typeBreakdown,
    duplicateGroups: Array.from(duplicateGroups.values()).map((grp) => ({
      original: grp[0].relativePath,
      copies: grp.slice(1).map((c) => c.relativePath),
    })),
    operations,
    warnings: [],
  };
}

function loadBrowserFileList(fileList, modeLabel) {
  const arr = Array.from(fileList || []);
  if (arr.length === 0) {
    return;
  }

  const firstRel = arr[0].webkitRelativePath || '';
  cloudFolderName = firstRel.includes('/') ? firstRel.split('/')[0] : 'SelectedFiles';

  cloudFiles = arr.map((f, index) => {
    let rel = f.webkitRelativePath || f.name;
    if (rel.startsWith(`${cloudFolderName}/`)) {
      rel = rel.slice(cloudFolderName.length + 1);
    }
    return {
      id: `file-${Date.now()}-${index}`,
      name: f.name,
      relativePath: rel,
      size: f.size,
      fileObj: f,
      organized: false,
    };
  });

  targetDirInput.value = `${cloudFolderName} (${cloudFiles.length} files loaded in ${modeLabel})`;
  showStatus(`Loaded ${cloudFiles.length} file(s) from "${cloudFolderName}". Click "Scan Folder" to inspect duplicates and file types.`, 'success');
}

/* ============================================================================
 * Shared UI Rendering & Actions
 * ========================================================================== */

function renderScanReport(plan) {
  hasScannedCurrentTarget = true;
  latestPlannedMoves = plan.summary.plannedMoves;
  latestDuplicateCount = plan.summary.duplicateCount;

  summarySection.classList.remove('hidden');
  destinationSection.classList.remove('hidden');

  optionAPreview.innerHTML =
    `Creates folders inside <code>${escapeHtml(plan.sourceRoot)}</code> (e.g. <code>JPG</code>, <code>PDF</code>, <code>PPT</code>, <code>application</code>, <code>PNG</code>)`;

  const dupCount = plan.summary.duplicateCount;
  duplicateBanner.textContent = `${plan.summary.duplicateMessage} (out of ${plan.summary.totalFiles} scanned file${plan.summary.totalFiles === 1 ? '' : 's'})`;
  duplicateBanner.className = `duplicate-banner ${dupCount > 0 ? 'has-dups' : 'no-dups'}`;
  deleteDuplicatesBtn.disabled = dupCount === 0;

  if (plan.duplicateGroups.length > 0) {
    duplicatesBox.classList.remove('hidden');
    duplicatesList.innerHTML = plan.duplicateGroups
      .map(
        (group) =>
          `<li><strong>Original:</strong> <code>${escapeHtml(group.original)}</code> &rarr; <strong>Duplicate(s):</strong> ${group.copies
            .map((c) => `<code>${escapeHtml(c)}</code>`)
            .join(', ')}</li>`
      )
      .join('');
  } else {
    duplicatesBox.classList.add('hidden');
    duplicatesList.innerHTML = '';
  }

  typeBreakdownGrid.innerHTML = plan.typeBreakdown
    .map(
      (item) => `
        <div class="type-card ${item.count > 0 ? 'active' : ''}">
          <div class="type-count">${item.count}</div>
          <div class="type-label">${escapeHtml(item.label)}</div>
          <div class="type-folder">Folder: <code>${escapeHtml(item.folder)}/</code></div>
        </div>
      `
    )
    .join('');

  if (plan.warnings.length > 0) {
    warningsBox.classList.remove('hidden');
    warningsList.innerHTML = plan.warnings
      .map((w) => `<li><code>${escapeHtml(w.path)}</code>: ${escapeHtml(w.reason)}</li>`)
      .join('');
  } else {
    warningsBox.classList.add('hidden');
    warningsList.innerHTML = '';
  }

  if (plan.operations.length === 0) {
    previewTableBody.innerHTML =
      '<tr><td colspan="4" class="muted">This folder is empty (no files to categorize).</td></tr>';
    categorizeBtn.disabled = true;
    return;
  }

  previewTableBody.innerHTML = plan.operations
    .map((op) => {
      const badges = [];
      badges.push(
        op.action === 'move'
          ? '<span class="badge badge-move">MOVE</span>'
          : '<span class="badge badge-skip">SKIP</span>'
      );
      if (op.isDuplicate) {
        badges.push('<span class="badge badge-dup">DUPLICATE</span>');
      }
      if (op.renamed) {
        badges.push('<span class="badge badge-rename">RENAMED</span>');
      }

      return `
        <tr>
          <td>${badges.join(' ')}</td>
          <td><code>${escapeHtml(op.fromRelative)}</code></td>
          <td><code>${escapeHtml(op.toRelative)}</code></td>
          <td>${escapeHtml(op.reason)}</td>
        </tr>
      `;
    })
    .join('');

  categorizeBtn.disabled = plan.summary.plannedMoves === 0;
}

async function runScan({ preserveSubBanners = false } = {}) {
  const payload = getRequestPayload();

  if (isCloudMode && cloudFiles.length === 0) {
    showStatus('Please choose files/folder with Browse File, Browse Folder, or Create Sample Folder first.', 'error');
    return;
  }
  if (!isCloudMode && !payload.targetDir) {
    showStatus('Please select or enter a folder path first.', 'error');
    return;
  }

  if (!preserveSubBanners) {
    hideBanner(duplicateDeleteStatus);
    hideBanner(categorizeStatus);
  }

  scanBtn.disabled = true;
  scanBtn.textContent = 'Scanning...';

  try {
    showStatus('Scanning files and checking SHA-256 duplicates...', 'info');
    const plan = isCloudMode
      ? await buildCloudPlan(payload)
      : (await postJson('/api/scan', payload)).plan;

    renderScanReport(plan);
    showStatus(
      `Scan complete: ${plan.summary.totalFiles} file(s), ${plan.summary.duplicateMessage}. Choose a destination and click "Categorize" when ready.`,
      'info'
    );
    await refreshHistory();
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    scanBtn.disabled = false;
    scanBtn.textContent = 'Scan Folder';
  }
}

function renderCloudHistory() {
  if (cloudLogs.length === 0) {
    historyList.innerHTML = '<p class="muted">No actions recorded in this browser session yet.</p>';
    return;
  }

  historyList.innerHTML = cloudLogs
    .map((log) => {
      if (log.actionType === 'delete_duplicates') {
        return `
          <div class="history-item">
            <div>
              <div><strong>${escapeHtml(log.logId)}</strong> <span class="badge badge-dup">DELETED DUPLICATES</span></div>
              <div class="muted">Deleted: ${log.deletedCount}</div>
            </div>
            <span class="muted">Session log</span>
          </div>
        `;
      }

      const badge = log.undone
        ? '<span class="badge badge-skip">UNDONE</span>'
        : '<span class="badge badge-move">ACTIVE</span>';

      return `
        <div class="history-item">
          <div>
            <div><strong>${escapeHtml(log.logId)}</strong> ${badge}</div>
            <div class="muted">Destination: <code>${escapeHtml(log.destinationRoot)}</code> | Moved: ${log.movedCount}</div>
          </div>
          <button type="button" class="btn btn-warning" data-cloud-undo="${escapeHtml(log.logId)}" ${log.undone ? 'disabled' : ''}>
            Undo
          </button>
        </div>
      `;
    })
    .join('');

  for (const btn of historyList.querySelectorAll('[data-cloud-undo]')) {
    btn.addEventListener('click', () => runUndo(btn.dataset.cloudUndo));
  }
}

async function refreshHistory() {
  if (isCloudMode) {
    renderCloudHistory();
    return;
  }

  const targetDir = targetDirInput.value.trim();
  if (!targetDir) {
    return;
  }

  try {
    const response = await fetch(`/api/history?targetDir=${encodeURIComponent(targetDir)}`);
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Could not load log history');
    }

    if (data.logs.length === 0) {
      historyList.innerHTML = '<p class="muted">No categorization runs logged for this folder yet.</p>';
      return;
    }

    historyList.innerHTML = data.logs
      .map((log) => {
        if (log.actionType === 'delete_duplicates' || log.canUndo === false) {
          return `
            <div class="history-item">
              <div>
                <div><strong>${escapeHtml(log.logId)}</strong> <span class="badge badge-dup">DELETED DUPLICATES</span></div>
                <div class="muted">
                  Deleted: ${log.summary?.deleted ?? 0} | Errors: ${log.summary?.errors ?? 0}
                </div>
              </div>
              <span class="muted">Audit log</span>
            </div>
          `;
        }

        const badge = log.undone
          ? '<span class="badge badge-skip">UNDONE</span>'
          : '<span class="badge badge-move">ACTIVE</span>';

        return `
          <div class="history-item">
            <div>
              <div><strong>${escapeHtml(log.logId)}</strong> ${badge}</div>
              <div class="muted">
                Destination: <code>${escapeHtml(log.destinationRoot)}</code> | Moved: ${log.summary?.moved ?? 0} | Errors: ${log.summary?.errors ?? 0}
              </div>
            </div>
            <button
              type="button"
              class="btn btn-warning"
              data-undo-id="${escapeHtml(log.logId)}"
              ${log.undone ? 'disabled' : ''}
            >
              Undo
            </button>
          </div>
        `;
      })
      .join('');

    for (const btn of historyList.querySelectorAll('[data-undo-id]')) {
      btn.addEventListener('click', () => runUndo(btn.dataset.undoId));
    }
  } catch (err) {
    historyList.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}

async function runUndo(logId = null) {
  if (isCloudMode) {
    const targetLog = logId
      ? cloudLogs.find((l) => l.logId === logId)
      : cloudLogs.find((l) => l.actionType === 'categorize' && !l.undone);

    if (!targetLog || targetLog.undone) {
      showStatus('No active categorization run found to undo.', 'error');
      return;
    }

    cloudFiles = targetLog.snapshot;
    targetLog.undone = true;
    showStatus(`Undo complete (${targetLog.logId}): restored ${targetLog.movedCount} file(s).`, 'success');
    await refreshHistory();
    if (hasScannedCurrentTarget) {
      await runScan({ preserveSubBanners: true });
    }
    return;
  }

  const targetDir = targetDirInput.value.trim();
  if (!targetDir) {
    showStatus('Please select or enter a folder path first.', 'error');
    return;
  }

  undoBtn.disabled = true;
  undoBtn.textContent = 'Undoing...';

  try {
    showStatus('Undoing categorization and restoring files...', 'info');
    const result = await postJson('/api/undo', { targetDir, logId });
    showStatus(
      `Undo complete (${result.logId}): restored ${result.undoSummary.restored} file(s), ` +
        `skipped ${result.undoSummary.skipped}, errors ${result.undoSummary.errors}.`,
      'success'
    );
    await refreshHistory();
    if (hasScannedCurrentTarget) {
      await runScan({ preserveSubBanners: true });
    }
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    undoBtn.disabled = false;
    undoBtn.textContent = 'Undo Latest Run';
  }
}

for (const radio of document.querySelectorAll('input[name="destinationType"]')) {
  radio.addEventListener('change', async () => {
    const isCDrive = getSelectedDestinationType() === 'c_drive';
    cDriveInputWrap.classList.toggle('hidden', !isCDrive);
    if (hasScannedCurrentTarget) {
      await runScan({ preserveSubBanners: true });
    }
  });
}

customDestinationInput.addEventListener('change', async () => {
  if (hasScannedCurrentTarget && getSelectedDestinationType() === 'c_drive') {
    await runScan({ preserveSubBanners: true });
  }
});

duplicateActionSelect.addEventListener('change', async () => {
  if (hasScannedCurrentTarget) {
    await runScan({ preserveSubBanners: true });
  }
});

browserFileInput.addEventListener('change', () => {
  loadBrowserFileList(browserFileInput.files, 'Browser File Picker');
  browserFileInput.value = '';
});

browserFolderInput.addEventListener('change', () => {
  loadBrowserFileList(browserFolderInput.files, 'Browser Folder Picker');
  browserFolderInput.value = '';
});

browseFileBtn.addEventListener('click', async () => {
  if (isCloudMode) {
    browserFileInput.click();
    return;
  }

  browseFileBtn.disabled = true;
  try {
    showStatus('Opening Windows file picker...', 'info');
    const result = await postJson('/api/browse-file', {}, 65000);
    if (result.cancelled) {
      showStatus('File selection cancelled.', 'info');
      return;
    }
    targetDirInput.value = result.folderPath;
    showStatus(`Selected file "${result.filePath}". Target folder set to: ${result.folderPath}`, 'success');
    await refreshHistory();
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    browseFileBtn.disabled = false;
  }
});

browseBtn.addEventListener('click', async () => {
  if (isCloudMode) {
    browserFolderInput.click();
    return;
  }

  browseBtn.disabled = true;
  try {
    showStatus('Opening Windows folder picker...', 'info');
    const result = await postJson('/api/browse', {}, 65000);
    if (result.cancelled) {
      showStatus('Folder selection cancelled.', 'info');
      return;
    }
    targetDirInput.value = result.folderPath;
    showStatus(`Selected folder: ${result.folderPath}`, 'success');
    await refreshHistory();
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    browseBtn.disabled = false;
  }
});

sampleBtn.addEventListener('click', async () => {
  if (isCloudMode) {
    const encoder = new TextEncoder();
    const samples = [
      ['vacation.jpg', 'sample-jpg-image-bytes-001'],
      ['vacation_copy.jpg', 'sample-jpg-image-bytes-001'],
      ['invoice_2026.pdf', 'sample-pdf-document-bytes'],
      ['lecture_slides.ppt', 'sample-powerpoint-deck'],
      ['installer.application', '<assemblyIdentity name="DemoApp" version="1.0.0.0" />'],
      ['screenshot.png', 'sample-png-image-bytes-002'],
      ['readme_notes.txt', 'Sample text file inside messy folder'],
    ];

    cloudFolderName = 'sample-messy-folder';
    cloudFiles = samples.map(([name, text], idx) => {
      const bytes = encoder.encode(text);
      return {
        id: `sample-${idx}`,
        name,
        relativePath: name,
        size: bytes.byteLength,
        rawBytes: bytes,
        organized: false,
      };
    });
    targetDirInput.value = `${cloudFolderName} (${cloudFiles.length} sample files)`;
    showStatus('Sample workspace ready in browser memory. Click "Scan Folder" to inspect it.', 'success');
    await refreshHistory();
    return;
  }

  sampleBtn.disabled = true;
  try {
    const data = await postJson('/api/sample-folder', {});
    targetDirInput.value = data.folderPath;
    showStatus(`Sample folder ready at: ${data.folderPath}. Click "Scan Folder" to inspect it.`, 'success');
    await refreshHistory();
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    sampleBtn.disabled = false;
  }
});

scanBtn.addEventListener('click', () => runScan());

deleteDuplicatesBtn.addEventListener('click', async () => {
  const payload = getRequestPayload();

  if (isCloudMode) {
    deleteDuplicatesBtn.disabled = true;
    deleteDuplicatesBtn.textContent = 'Deleting duplicates...';
    try {
      const plan = await buildCloudPlan(payload);
      const dupIds = new Set(
        plan.operations.filter((op) => op.isDuplicate).map((op) => op.id)
      );
      const deletedCount = dupIds.size;
      cloudFiles = cloudFiles.filter((f) => !dupIds.has(f.id));

      if (deletedCount > 0) {
        cloudLogs.unshift({
          logId: `cloud-del-${Date.now()}`,
          actionType: 'delete_duplicates',
          deletedCount,
        });
      }

      const updatedPlan = await buildCloudPlan(payload);
      renderScanReport(updatedPlan);
      const msg = deletedCount > 0
        ? `Duplicates deleted (${deletedCount} ${deletedCount === 1 ? 'file' : 'files'} removed). One original copy of each file was kept safely.`
        : 'No duplicate files were deleted.';
      setBanner(duplicateDeleteStatus, msg, 'success');
      showStatus(msg, 'success');
      await refreshHistory();
    } catch (err) {
      setBanner(duplicateDeleteStatus, `Could not delete duplicates: ${err.message}`, 'error');
      showStatus(err.message, 'error');
    } finally {
      deleteDuplicatesBtn.textContent = 'Delete the Duplicates';
      deleteDuplicatesBtn.disabled = latestDuplicateCount === 0;
    }
    return;
  }

  if (!payload.targetDir) {
    showStatus('Please select a folder path first.', 'error');
    return;
  }

  deleteDuplicatesBtn.disabled = true;
  deleteDuplicatesBtn.textContent = 'Deleting duplicates...';
  setBanner(duplicateDeleteStatus, 'Deleting duplicate copies (keeping one original per file)...', 'info');

  try {
    const result = await postJson('/api/delete-duplicates', payload);

    if (result.updatedPlan) {
      renderScanReport(result.updatedPlan);
    }

    const skippedNames = (result.skippedFiles || [])
      .map((item) => item.relativePath || item.path || item.name)
      .filter(Boolean);

    const summaryText = skippedNames.length > 0
      ? `${result.message}. Skipped ${skippedNames.length} locked/inaccessible file(s): ${skippedNames.join(', ')}.`
      : `${result.message}. One original copy of each file was kept safely.`;

    setBanner(duplicateDeleteStatus, summaryText, skippedNames.length > 0 ? 'error' : 'success');
    showStatus(summaryText, skippedNames.length > 0 ? 'error' : 'success');
    await refreshHistory();
  } catch (err) {
    setBanner(duplicateDeleteStatus, `Could not delete duplicates: ${err.message}`, 'error');
    showStatus(err.message, 'error');
  } finally {
    deleteDuplicatesBtn.textContent = 'Delete the Duplicates';
    deleteDuplicatesBtn.disabled = latestDuplicateCount === 0;
  }
});

categorizeBtn.addEventListener('click', async () => {
  const payload = getRequestPayload();

  if (isCloudMode) {
    categorizeBtn.disabled = true;
    categorizeBtn.textContent = 'Categorizing...';
    setBanner(categorizeStatus, 'Categorizing files into folders...', 'info');
    try {
      const plan = await buildCloudPlan(payload);
      const snapshot = cloudFiles.map((f) => ({ ...f }));
      const moveMap = new Map(
        plan.operations.filter((op) => op.action === 'move').map((op) => [op.id, op])
      );
      const categoriesCreated = new Set();

      cloudFiles = cloudFiles.map((file) => {
        const move = moveMap.get(file.id);
        if (!move) {
          return file;
        }
        categoriesCreated.add(move.typeFolder);
        return {
          ...file,
          relativePath: move.targetRelPath,
          organized: true,
        };
      });

      const logId = `cloud-cat-${Date.now()}`;
      cloudLogs.unshift({
        logId,
        actionType: 'categorize',
        destinationRoot: plan.destinationRoot,
        movedCount: moveMap.size,
        snapshot,
        undone: false,
      });

      const catList = Array.from(categoriesCreated).join(', ') || 'none';
      const cloudNote = payload.destinationType === 'c_drive'
        ? `virtual C: drive target (${plan.destinationRoot}) — note: Vercel cloud mode runs in your browser and cannot write directly to a visitor's local C:\\ drive`
        : `folder "${cloudFolderName}"`;

      const doneMsg = `Categorize is done! Organized ${moveMap.size} file(s) into [${catList}] inside ${cloudNote}.`;
      setBanner(categorizeStatus, doneMsg, 'success');
      showStatus(doneMsg, 'success');
      latestPlannedMoves = 0;
      await refreshHistory();
    } catch (err) {
      setBanner(categorizeStatus, `Categorize failed: ${err.message}`, 'error');
      showStatus(err.message, 'error');
    } finally {
      categorizeBtn.textContent = 'Categorize';
      categorizeBtn.disabled = latestPlannedMoves === 0;
    }
    return;
  }

  if (!payload.targetDir) {
    showStatus('Please select a folder path first.', 'error');
    return;
  }

  categorizeBtn.disabled = true;
  categorizeBtn.textContent = 'Categorizing...';
  setBanner(categorizeStatus, 'Categorizing files into folders...', 'info');
  showStatus('Categorizing files into type folders and writing JSON log...', 'info');

  try {
    const result = await postJson('/api/categorize', payload);
    const categoriesList =
      result.categoriesCreated && result.categoriesCreated.length > 0
        ? result.categoriesCreated.join(', ')
        : 'none';
    const locationLabel =
      result.destinationType === 'c_drive'
        ? `C: drive (${result.destinationRoot})`
        : `the selected folder (${result.destinationRoot})`;

    const doneMessage =
      `Categorize is done! Moved ${result.movedCount} file(s) into [${categoriesList}] ` +
      `inside ${locationLabel}. Skipped: ${result.skippedCount}, Errors: ${result.errorCount}. ` +
      `Log: ${result.logId}`;

    const bannerType = result.errorCount > 0 ? 'error' : 'success';
    setBanner(categorizeStatus, doneMessage, bannerType);
    showStatus(doneMessage, bannerType);

    latestPlannedMoves = 0;
    await refreshHistory();
  } catch (err) {
    setBanner(categorizeStatus, `Categorize failed: ${err.message}`, 'error');
    showStatus(err.message, 'error');
  } finally {
    categorizeBtn.textContent = 'Categorize';
    categorizeBtn.disabled = latestPlannedMoves === 0;
  }
});

undoBtn.addEventListener('click', () => runUndo(null));
historyBtn.addEventListener('click', refreshHistory);

detectRuntime();
