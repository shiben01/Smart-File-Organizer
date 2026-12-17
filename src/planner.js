import fs from 'node:fs/promises';
import path from 'node:path';
import { detectDuplicates } from './hasher.js';
import { listRunLogs } from './logger.js';
import { buildTypeBreakdown, scanFolder } from './scanner.js';

export const DEFAULT_C_DRIVE_ROOT = 'C:\\SmartFileOrganizer';

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the destination root directory based on the user's choice:
 * - 'same_folder': creates type folders inside the selected source folder
 * - 'c_drive': creates type folders inside C:\SmartFileOrganizer (or custom C: path)
 */
export function resolveDestinationRoot(sourceRoot, destinationType = 'same_folder', customDestination = '') {
  if (destinationType === 'c_drive') {
    const chosen = customDestination && customDestination.trim()
      ? customDestination.trim()
      : DEFAULT_C_DRIVE_ROOT;
    return path.resolve(chosen);
  }
  return path.resolve(sourceRoot);
}

/**
 * Generates a unique, non-overwriting destination path by appending " (1)", " (2)", etc.
 * Uses `reservedPaths` so two files in the same batch never collide.
 */
async function resolveUniqueDestination(desiredPath, reservedPaths) {
  const dir = path.dirname(desiredPath);
  const ext = path.extname(desiredPath);
  const baseName = path.basename(desiredPath, ext);

  let candidate = desiredPath;
  let counter = 1;
  let renamed = false;

  while (true) {
    const normalized = path.normalize(candidate).toLowerCase();
    const alreadyReserved = reservedPaths.has(normalized);
    const existsOnDisk = await pathExists(candidate);

    if (!alreadyReserved && !existsOnDisk) {
      reservedPaths.add(normalized);
      return { destinationPath: candidate, renamed };
    }

    renamed = true;
    candidate = path.join(dir, `${baseName} (${counter})${ext}`);
    counter += 1;
  }
}

/**
 * Scans the selected folder, detects SHA-256 duplicates, computes file-type counts,
 * and builds a non-destructive preview plan for the chosen destination option.
 */
export async function buildScanAndPlan(targetDir, options = {}) {
  const {
    includeSubfolders = false,
    destinationType = 'same_folder',
    customDestination = '',
    duplicateAction = 'move_to_duplicates',
  } = options;

  const resolvedSource = path.resolve(targetDir);
  const destinationRoot = resolveDestinationRoot(
    resolvedSource,
    destinationType,
    customDestination
  );

  // Exclude previously created output folders recorded in active logs
  // so re-scanning after Categorize does not re-process already organized folders.
  const existingLogs = await listRunLogs(resolvedSource).catch(() => []);
  const activeOutputFolders = existingLogs
    .filter((log) => !log.undone && Array.isArray(log.createdFolders))
    .flatMap((log) => log.createdFolders);

  const ignorePaths = [
    ...activeOutputFolders,
    destinationRoot !== resolvedSource ? destinationRoot : null,
  ];

  // Step 1: Scan files and compute per-type counts.
  const scanResult = await scanFolder(resolvedSource, {
    includeSubfolders,
    ignorePaths,
  });

  // Step 2: Hash files (SHA-256) to detect exact duplicates before moving anything.
  const hashResult = await detectDuplicates(scanResult.files);
  const typeBreakdown = buildTypeBreakdown(hashResult.files);

  // Step 3: Build a safe Before -> After plan without altering files on disk.
  const reservedPaths = new Set();
  const operations = [];

  for (const file of hashResult.files) {
    if (file.isDuplicate && duplicateAction === 'skip') {
      operations.push({
        action: 'skip',
        name: file.name,
        size: file.size,
        sha256: file.sha256,
        typeFolder: file.typeFolder,
        isDuplicate: true,
        duplicateOf: file.duplicateOf,
        from: file.fullPath,
        to: file.fullPath,
        fromRelative: file.relativePath,
        toRelative: file.relativePath,
        renamed: false,
        reason: `Exact duplicate of ${file.duplicateOf} (flagged & left in place)`,
      });
      continue;
    }

    const targetFolder = file.isDuplicate ? '_Duplicates' : file.typeFolder;
    const desiredPath = path.join(destinationRoot, targetFolder, file.name);
    const sameLocation =
      path.normalize(desiredPath).toLowerCase() ===
      path.normalize(file.fullPath).toLowerCase();

    if (sameLocation) {
      reservedPaths.add(path.normalize(file.fullPath).toLowerCase());
      operations.push({
        action: 'skip',
        name: file.name,
        size: file.size,
        sha256: file.sha256,
        typeFolder: targetFolder,
        isDuplicate: file.isDuplicate,
        duplicateOf: file.duplicateOf,
        from: file.fullPath,
        to: file.fullPath,
        fromRelative: file.relativePath,
        toRelative: file.relativePath,
        renamed: false,
        reason: 'Already inside the target type folder',
      });
      continue;
    }

    const { destinationPath, renamed } = await resolveUniqueDestination(
      desiredPath,
      reservedPaths
    );

    const baseReason = file.isDuplicate
      ? `Exact duplicate of ${file.duplicateOf}`
      : `Categorized as ${file.typeLabel}`;

    operations.push({
      action: 'move',
      name: file.name,
      size: file.size,
      sha256: file.sha256,
      typeFolder: targetFolder,
      isDuplicate: file.isDuplicate,
      duplicateOf: file.duplicateOf,
      from: file.fullPath,
      to: destinationPath,
      fromRelative: file.relativePath,
      toRelative:
        destinationRoot === scanResult.rootDir
          ? path.relative(destinationRoot, destinationPath)
          : destinationPath,
      renamed,
      reason: renamed ? `${baseReason} (renamed to avoid overwrite)` : baseReason,
    });
  }

  const plannedMoves = operations.filter((op) => op.action === 'move').length;
  const skipped = operations.filter((op) => op.action === 'skip').length;
  const renamedConflicts = operations.filter((op) => op.renamed).length;

  return {
    sourceRoot: scanResult.rootDir,
    destinationRoot,
    destinationType,
    includeSubfolders,
    duplicateAction,
    scannedAt: new Date().toISOString(),
    summary: {
      totalFiles: scanResult.files.length,
      duplicateCount: hashResult.duplicateCount,
      duplicateMessage: `${hashResult.duplicateCount} duplicate ${
        hashResult.duplicateCount === 1 ? 'file' : 'files'
      } found`,
      plannedMoves,
      skipped,
      renamedConflicts,
      warningsCount: scanResult.warnings.length + hashResult.errors.length,
    },
    typeBreakdown,
    duplicateGroups: hashResult.duplicateGroups,
    operations,
    warnings: [...scanResult.warnings, ...hashResult.errors],
  };
}
