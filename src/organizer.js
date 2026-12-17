import fs from 'node:fs/promises';
import path from 'node:path';
import { detectDuplicates } from './hasher.js';
import { listRunLogs, loadRunLog, saveRunLog, updateRunLog } from './logger.js';
import { buildScanAndPlan } from './planner.js';
import { scanFolder } from './scanner.js';

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Formats friendly permission errors when writing to restricted paths such as C:\ root.
 */
function formatDestinationError(destRoot, err) {
  if (err.code === 'EACCES' || err.code === 'EPERM' || err.code === 'EROFS') {
    return new Error(
      `Permission denied writing to "${destRoot}" (${err.code}). ` +
        `Windows may require Administrator rights to create folders directly in C:\\. ` +
        `Please choose "Inside the same selected folder" or pick a writable folder path.`
    );
  }
  return new Error(`Could not prepare destination folder "${destRoot}": ${err.message}`);
}

/**
 * Safely moves a file from `src` to `dest`.
 * Uses `fs.rename` on the same drive and falls back to copy + unlink when moving
 * across drives (for example, from another drive/OneDrive into C:\SmartFileOrganizer).
 */
async function safeMoveFile(src, dest) {
  await fs.mkdir(path.dirname(dest), { recursive: true });

  try {
    await fs.rename(src, dest);
  } catch (err) {
    if (err.code === 'EXDEV') {
      await fs.copyFile(src, dest);
      await fs.unlink(src);
    } else {
      throw err;
    }
  }
}

/**
 * Removes empty directories created during an organize run without deleting non-empty parents.
 */
async function removeEmptyParents(dirPath, stopRoot) {
  const resolvedStop = path.resolve(stopRoot);
  let current = path.resolve(dirPath);

  while (
    current !== resolvedStop &&
    current.startsWith(resolvedStop + path.sep)
  ) {
    try {
      const entries = await fs.readdir(current);
      if (entries.length > 0) {
        break;
      }
      await fs.rmdir(current);
      current = path.dirname(current);
    } catch {
      break;
    }
  }
}

/**
 * Executes a planned categorization run:
 * - Verifies destination permissions before moving files
 * - Creates type folders (JPG, PDF, PPT, application, PNG, etc.) only for files moved
 * - Prevents overwrites and logs every operation to JSON for Undo
 */
export async function executeCategorization(plan) {
  if (!plan || !plan.sourceRoot || !plan.destinationRoot || !Array.isArray(plan.operations)) {
    throw new Error('Invalid categorization plan.');
  }

  // Ensure the chosen destination root can be created and written to before moving anything.
  try {
    await fs.mkdir(plan.destinationRoot, { recursive: true });
    const probePath = path.join(plan.destinationRoot, `.ssfo-write-test-${Date.now()}`);
    await fs.writeFile(probePath, '', 'utf8');
    await fs.unlink(probePath);
  } catch (err) {
    throw formatDestinationError(plan.destinationRoot, err);
  }

  const results = [];
  const createdFolders = new Set();
  const categoriesCreated = new Set();
  let movedCount = 0;
  let skippedCount = 0;
  let errorCount = 0;

  for (const op of plan.operations) {
    if (op.action !== 'move') {
      skippedCount += 1;
      results.push({ ...op, status: 'skipped' });
      continue;
    }

    if (!(await pathExists(op.from))) {
      errorCount += 1;
      results.push({
        ...op,
        status: 'error',
        error: 'Source file no longer exists',
      });
      continue;
    }

    if (await pathExists(op.to)) {
      errorCount += 1;
      results.push({
        ...op,
        status: 'error',
        error: 'Destination already exists; skipped to prevent overwrite',
      });
      continue;
    }

    try {
      await safeMoveFile(op.from, op.to);
      createdFolders.add(path.dirname(op.to));
      if (op.typeFolder) {
        categoriesCreated.add(op.typeFolder);
      }
      movedCount += 1;
      results.push({
        ...op,
        status: 'completed',
      });
    } catch (err) {
      errorCount += 1;
      results.push({
        ...op,
        status: 'error',
        error: `Move failed (${err.code || err.message})`,
      });
    }
  }

  const logPayload = {
    actionType: 'categorize',
    canUndo: true,
    sourceRoot: plan.sourceRoot,
    destinationRoot: plan.destinationRoot,
    destinationType: plan.destinationType,
    includeSubfolders: plan.includeSubfolders,
    duplicateAction: plan.duplicateAction,
    executedAt: new Date().toISOString(),
    undone: false,
    undoneAt: null,
    createdFolders: Array.from(createdFolders),
    categoriesCreated: Array.from(categoriesCreated),
    summary: {
      totalFiles: plan.summary?.totalFiles ?? plan.operations.length,
      duplicateCount: plan.summary?.duplicateCount ?? 0,
      moved: movedCount,
      skipped: skippedCount,
      errors: errorCount,
    },
    operations: results,
  };

  const { logId, logPath, record } = await saveRunLog(plan.sourceRoot, logPayload);

  return {
    success: errorCount === 0 || movedCount > 0,
    movedCount,
    skippedCount,
    errorCount,
    destinationRoot: plan.destinationRoot,
    destinationType: plan.destinationType,
    categoriesCreated: Array.from(categoriesCreated),
    logId,
    logPath,
    record,
  };
}

/**
 * Deletes duplicate file copies in the selected folder while ALWAYS keeping
 * one original copy per unique SHA-256 hash.
 * Locked or permission-restricted files are caught per file without crashing.
 */
export async function deleteDuplicateFiles(targetDir, options = {}) {
  const {
    includeSubfolders = false,
    destinationType = 'same_folder',
    customDestination = '',
    duplicateAction = 'move_to_duplicates',
  } = options;
  const resolvedSource = path.resolve(targetDir);

  const existingLogs = await listRunLogs(resolvedSource).catch(() => []);
  const activeOutputFolders = existingLogs
    .filter((log) => log.canUndo && !log.undone && Array.isArray(log.createdFolders))
    .flatMap((log) => log.createdFolders);

  const scanResult = await scanFolder(resolvedSource, {
    includeSubfolders,
    ignorePaths: activeOutputFolders,
  });

  const hashResult = await detectDuplicates(scanResult.files);
  const duplicates = hashResult.files.filter((file) => file.isDuplicate);

  const deletedFiles = [];
  const skippedFiles = [...hashResult.errors];

  for (const dup of duplicates) {
    try {
      await fs.unlink(dup.fullPath);
      deletedFiles.push({
        name: dup.name,
        path: dup.fullPath,
        relativePath: dup.relativePath,
        duplicateOf: dup.duplicateOf,
      });
    } catch (err) {
      // Skip locked or permission-restricted files cleanly instead of aborting the batch.
      skippedFiles.push({
        name: dup.name,
        path: dup.fullPath,
        relativePath: dup.relativePath,
        reason: `Skipped locked or inaccessible file (${err.code || err.message})`,
      });
    }
  }

  const deletedCount = deletedFiles.length;
  const skippedCount = skippedFiles.length;

  // Record a non-undoable audit log entry when duplicates were actually deleted.
  let logId = null;
  if (deletedCount > 0) {
    const saved = await saveRunLog(resolvedSource, {
      actionType: 'delete_duplicates',
      canUndo: false,
      sourceRoot: resolvedSource,
      destinationRoot: resolvedSource,
      destinationType: 'same_folder',
      executedAt: new Date().toISOString(),
      undone: false,
      summary: {
        moved: 0,
        deleted: deletedCount,
        errors: skippedCount,
      },
      deletedFiles,
      skippedFiles,
    });
    logId = saved.logId;
  }

  // Re-build updated scan summary right away so the UI refreshes in one single round-trip.
  const updatedPlan = await buildScanAndPlan(resolvedSource, {
    includeSubfolders,
    destinationType,
    customDestination,
    duplicateAction,
  });

  const fileWord = deletedCount === 1 ? 'file' : 'files';
  const message =
    deletedCount > 0
      ? `Duplicates deleted (${deletedCount} ${fileWord} removed)`
      : 'No duplicate files were deleted';

  return {
    success: true,
    deletedCount,
    skippedCount,
    failedCount: skippedCount,
    deletedFiles,
    skippedFiles,
    errors: skippedFiles,
    duplicateCount: updatedPlan.summary.duplicateCount,
    typeBreakdown: updatedPlan.typeBreakdown,
    updatedPlan,
    logId,
    message,
  };
}

/**
 * Restores moved files back to their original paths using the JSON log in `.ssfo-logs/`.
 */
export async function undoCategorization(sourceRoot, logId = null) {
  const resolvedSource = path.resolve(sourceRoot);
  const loaded = await loadRunLog(resolvedSource, logId);

  if (!loaded) {
    throw new Error('No active categorization log found to undo.');
  }

  const { logPath, record } = loaded;
  if (record.canUndo === false || record.actionType === 'delete_duplicates') {
    throw new Error(`Log ${record.logId} is a duplicate-deletion audit log and cannot be undone.`);
  }
  if (record.undone) {
    throw new Error(`Run ${record.logId} has already been undone.`);
  }

  const stopCleanupRoot = record.destinationRoot || resolvedSource;
  const completedMoves = (record.operations || [])
    .filter((op) => op.status === 'completed')
    .reverse();

  const undoOperations = [];
  let restoredCount = 0;
  let skippedCount = 0;
  let errorCount = 0;

  for (const op of completedMoves) {
    if (!(await pathExists(op.to))) {
      skippedCount += 1;
      undoOperations.push({
        from: op.to,
        to: op.from,
        status: 'skipped',
        reason: 'Moved file is missing',
      });
      continue;
    }

    if (await pathExists(op.from)) {
      errorCount += 1;
      undoOperations.push({
        from: op.to,
        to: op.from,
        status: 'error',
        reason: 'Original path is already occupied; skipped to prevent overwrite',
      });
      continue;
    }

    try {
      await safeMoveFile(op.to, op.from);
      await removeEmptyParents(path.dirname(op.to), stopCleanupRoot);
      restoredCount += 1;
      undoOperations.push({
        from: op.to,
        to: op.from,
        status: 'restored',
      });
    } catch (err) {
      errorCount += 1;
      undoOperations.push({
        from: op.to,
        to: op.from,
        status: 'error',
        reason: `Restore failed (${err.code || err.message})`,
      });
    }
  }

  if (record.destinationType === 'c_drive' && record.destinationRoot) {
    try {
      const remaining = await fs.readdir(record.destinationRoot);
      if (remaining.length === 0) {
        await fs.rmdir(record.destinationRoot);
      }
    } catch {
      // Ignore if destinationRoot cannot be removed or still holds user files.
    }
  }

  const updatedRecord = {
    ...record,
    undone: true,
    undoneAt: new Date().toISOString(),
    undoSummary: {
      restored: restoredCount,
      skipped: skippedCount,
      errors: errorCount,
    },
    undoOperations,
  };

  await updateRunLog(logPath, updatedRecord);

  return {
    success: true,
    logId: record.logId,
    logPath,
    undoSummary: updatedRecord.undoSummary,
    undoOperations,
  };
}
