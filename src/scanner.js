import fs from 'node:fs/promises';
import path from 'node:path';
import { HIGHLIGHT_TYPES, IGNORED_DIRECTORIES, getTypeInfo } from './rules.js';

/**
 * Scans a selected folder and returns discovered files plus any non-fatal warnings.
 * Newly created output folders and ignored system directories are skipped cleanly.
 */
export async function scanFolder(targetDir, options = {}) {
  const { includeSubfolders = false, ignorePaths = [] } = options;

  if (!targetDir || typeof targetDir !== 'string') {
    throw new Error('Please select or enter a valid folder path.');
  }

  const resolvedRoot = path.resolve(targetDir);

  let rootStats;
  try {
    rootStats = await fs.stat(resolvedRoot);
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`Folder does not exist: ${resolvedRoot}`);
    }
    throw new Error(`Cannot access folder (${err.code || err.message}): ${resolvedRoot}`);
  }

  if (!rootStats.isDirectory()) {
    throw new Error(`Selected path is a file, not a folder: ${resolvedRoot}`);
  }

  const ignoredFullPaths = new Set(
    ignorePaths
      .filter(Boolean)
      .map((p) => path.normalize(path.resolve(p)).toLowerCase())
  );

  const files = [];
  const warnings = [];

  async function walk(currentDir) {
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch (err) {
      warnings.push({
        path: currentDir,
        reason: `Could not read folder (${err.code || err.message})`,
      });
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const normalizedFull = path.normalize(fullPath).toLowerCase();

      if (entry.isSymbolicLink()) {
        warnings.push({
          path: fullPath,
          reason: 'Skipped symbolic link for safety',
        });
        continue;
      }

      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name) || ignoredFullPaths.has(normalizedFull)) {
          continue;
        }
        if (includeSubfolders) {
          await walk(fullPath);
        }
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      try {
        const stats = await fs.stat(fullPath);
        const typeInfo = getTypeInfo(entry.name);
        files.push({
          name: entry.name,
          ext: typeInfo.ext,
          typeFolder: typeInfo.folder,
          typeLabel: typeInfo.label,
          size: stats.size,
          mtime: stats.mtime,
          fullPath,
          relativePath: path.relative(resolvedRoot, fullPath),
        });
      } catch (err) {
        warnings.push({
          path: fullPath,
          reason: `Could not inspect file (${err.code || err.message})`,
        });
      }
    }
  }

  await walk(resolvedRoot);

  // Deterministic order keeps scans, duplicate selection, and previews consistent.
  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  return {
    rootDir: resolvedRoot,
    files,
    warnings,
  };
}

/**
 * Builds a user-friendly summary of file counts per type (JPG, PDF, PPT, .application, PNG, etc.)
 * so the user sees an exact breakdown before clicking "Categorize".
 */
export function buildTypeBreakdown(files) {
  const countsByFolder = new Map();

  // Seed the 5 core requested types first so their order is always clear.
  for (const item of HIGHLIGHT_TYPES) {
    countsByFolder.set(item.folder, {
      folder: item.folder,
      label: item.label,
      count: 0,
      isHighlighted: true,
    });
  }

  for (const file of files) {
    const existing = countsByFolder.get(file.typeFolder);
    if (existing) {
      existing.count += 1;
    } else {
      countsByFolder.set(file.typeFolder, {
        folder: file.typeFolder,
        label: file.typeLabel,
        count: 1,
        isHighlighted: false,
      });
    }
  }

  // Return highlighted types + any other extensions that actually have files (> 0).
  return Array.from(countsByFolder.values()).filter(
    (entry) => entry.isHighlighted || entry.count > 0
  );
}
