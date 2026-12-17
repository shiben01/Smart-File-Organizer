const targetDirInput = document.getElementById('targetDir');
const includeSubfoldersInput = document.getElementById('includeSubfolders');
const duplicateActionSelect = document.getElementById('duplicateAction');
const customDestinationInput = document.getElementById('customDestination');
const cDriveInputWrap = document.getElementById('cDriveInputWrap');
const optionAPreview = document.getElementById('optionAPreview');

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

let hasScannedCurrentTarget = false;
let latestPlannedMoves = 0;
let latestDuplicateCount = 0;

/**
 * Helper to update any status banner cleanly.
 */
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
 * Sends a POST JSON request with a safety timeout so the UI never hangs forever
 * if the server is slow, disconnected, or busy on a locked file.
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
  if (!payload.targetDir) {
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
    const data = await postJson('/api/scan', payload);
    renderScanReport(data.plan);
    showStatus(
      `Scan complete: ${data.plan.summary.totalFiles} file(s), ${data.plan.summary.duplicateMessage}. Choose a destination and click "Categorize" when ready.`,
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

async function refreshHistory() {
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

browseFileBtn.addEventListener('click', async () => {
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
  if (!payload.targetDir) {
    showStatus('Please select a folder path first.', 'error');
    return;
  }

  deleteDuplicatesBtn.disabled = true;
  deleteDuplicatesBtn.textContent = 'Deleting duplicates...';
  setBanner(duplicateDeleteStatus, 'Deleting duplicate copies (keeping one original per file)...', 'info');

  try {
    const result = await postJson('/api/delete-duplicates', payload);

    // Update the scan summary and preview directly from the backend response
    // so the UI refreshes immediately in one fast round-trip.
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
  if (!payload.targetDir) {
    showStatus('Please select a folder path first.', 'error');
    return;
  }

  // Always reset button and status cleanly inside `finally` so the UI never stays stuck.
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
