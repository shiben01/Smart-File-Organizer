import fs from 'node:fs';
import crypto from 'node:crypto';

/**
 * Computes the SHA-256 hex digest of a file using a stream.
 * Streaming reads the file in chunks so memory stays low even on large files.
 */
export function hashFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);

    stream.on('data', (chunk) => {
      hash.update(chunk);
    });

    stream.on('end', () => {
      resolve(hash.digest('hex'));
    });

    stream.on('error', (err) => {
      reject(err);
    });
  });
}

/**
 * Detects exact duplicates quickly by grouping files by byte size FIRST.
 * Files with a unique size cannot possibly be duplicates, so we skip hashing them.
 * Only files sharing the same byte size are hashed with SHA-256.
 */
export async function detectDuplicates(files) {
  const filesBySize = new Map();
  for (const file of files) {
    if (!filesBySize.has(file.size)) {
      filesBySize.set(file.size, []);
    }
    filesBySize.get(file.size).push(file);
  }

  const enrichedFiles = [];
  const duplicateGroups = new Map();
  const errors = [];

  for (const sizeGroup of filesBySize.values()) {
    // Fast path: a unique file size cannot have any duplicates.
    if (sizeGroup.length === 1) {
      enrichedFiles.push({
        ...sizeGroup[0],
        sha256: null,
        isDuplicate: false,
        duplicateOf: null,
      });
      continue;
    }

    // Only hash files that share an exact byte size with at least one other file.
    const seenByHash = new Map();
    for (const file of sizeGroup) {
      let sha256;
      try {
        sha256 = await hashFileSha256(file.fullPath);
      } catch (err) {
        errors.push({
          path: file.fullPath,
          relativePath: file.relativePath,
          reason: `Could not hash file (${err.code || err.message})`,
        });
        // Still keep the file in the list as non-duplicate so it isn't lost from counts.
        enrichedFiles.push({
          ...file,
          sha256: null,
          isDuplicate: false,
          duplicateOf: null,
        });
        continue;
      }

      const original = seenByHash.get(sha256);
      if (original) {
        const enriched = {
          ...file,
          sha256,
          isDuplicate: true,
          duplicateOf: original.relativePath,
        };
        enrichedFiles.push(enriched);

        if (!duplicateGroups.has(sha256)) {
          duplicateGroups.set(sha256, [original]);
        }
        duplicateGroups.get(sha256).push(enriched);
      } else {
        const enriched = {
          ...file,
          sha256,
          isDuplicate: false,
          duplicateOf: null,
        };
        seenByHash.set(sha256, enriched);
        enrichedFiles.push(enriched);
      }
    }
  }

  // Keep deterministic relativePath order after size-group processing.
  enrichedFiles.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  const duplicateCount = Array.from(duplicateGroups.values()).reduce(
    (sum, group) => sum + (group.length - 1),
    0
  );

  return {
    files: enrichedFiles,
    duplicateCount,
    duplicateGroups: Array.from(duplicateGroups.entries()).map(([sha256, group]) => ({
      sha256,
      original: group[0].relativePath,
      copies: group.slice(1).map((item) => item.relativePath),
    })),
    errors,
  };
}
