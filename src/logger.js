import fs from 'node:fs/promises';
import path from 'node:path';

export const LOG_FOLDER_NAME = '.ssfo-logs';

/**
 * Returns the directory where run logs are stored for a target folder.
 * Storing logs in `.ssfo-logs` keeps every folder's Undo history self-contained.
 */
export function getLogDir(targetDir) {
  return path.join(path.resolve(targetDir), LOG_FOLDER_NAME);
}

/**
 * Writes a readable JSON log for an organization run and returns its id and path.
 */
export async function saveRunLog(targetDir, logPayload) {
  const logDir = getLogDir(targetDir);
  await fs.mkdir(logDir, { recursive: true });

  const safeTimestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const logId = `run-${safeTimestamp}`;
  const logPath = path.join(logDir, `${logId}.json`);

  const record = {
    logId,
    ...logPayload,
  };

  await fs.writeFile(logPath, JSON.stringify(record, null, 2), 'utf8');
  return { logId, logPath, record };
}

/**
 * Lists all saved run logs for a target folder, newest first.
 */
export async function listRunLogs(targetDir) {
  const logDir = getLogDir(targetDir);
  let entries;
  try {
    entries = await fs.readdir(logDir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') {
      return [];
    }
    throw err;
  }

  const logs = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) {
      continue;
    }
    const fullPath = path.join(logDir, entry.name);
    try {
      const raw = await fs.readFile(fullPath, 'utf8');
      const parsed = JSON.parse(raw);
      logs.push({
        logId: parsed.logId || path.basename(entry.name, '.json'),
        logPath: fullPath,
        executedAt: parsed.executedAt,
        actionType: parsed.actionType || 'categorize',
        canUndo: parsed.canUndo !== false,
        destinationType: parsed.destinationType || 'same_folder',
        destinationRoot: parsed.destinationRoot || '',
        createdFolders: parsed.createdFolders || [],
        undone: Boolean(parsed.undone),
        undoneAt: parsed.undoneAt || null,
        summary: parsed.summary || {},
      });
    } catch {
      // Ignore malformed log files rather than crashing history lookup.
    }
  }

  logs.sort((a, b) => String(b.executedAt || '').localeCompare(String(a.executedAt || '')));
  return logs;
}

/**
 * Reads a specific log by ID, or finds the most recent log that has not been undone.
 */
export async function loadRunLog(targetDir, logId = null) {
  const logDir = getLogDir(targetDir);

  if (logId) {
    const safeId = path.basename(logId).replace(/\.json$/i, '');
    const logPath = path.join(logDir, `${safeId}.json`);
    const raw = await fs.readFile(logPath, 'utf8');
    return { logPath, record: JSON.parse(raw) };
  }

  const logs = await listRunLogs(targetDir);
  const latestActive = logs.find((item) => item.canUndo && !item.undone);
  if (!latestActive) {
    return null;
  }

  const raw = await fs.readFile(latestActive.logPath, 'utf8');
  return { logPath: latestActive.logPath, record: JSON.parse(raw) };
}

/**
 * Updates an existing JSON log file (for example, marking it as undone).
 */
export async function updateRunLog(logPath, updatedRecord) {
  await fs.writeFile(logPath, JSON.stringify(updatedRecord, null, 2), 'utf8');
}
