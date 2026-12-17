import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { DEFAULT_C_DRIVE_ROOT, buildScanAndPlan } from './planner.js';
import {
  deleteDuplicateFiles,
  executeCategorization,
  undoCategorization,
} from './organizer.js';
import { listRunLogs } from './logger.js';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const PROJECT_ROOT = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let totalSize = 0;

  for await (const chunk of req) {
    totalSize += chunk.length;
    if (totalSize > maxBytes) {
      throw new Error('Request payload too large.');
    }
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

async function serveStatic(reqPath, res) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);

  if (
    !resolved.startsWith(PUBLIC_DIR + path.sep) &&
    resolved !== path.join(PUBLIC_DIR, 'index.html')
  ) {
    sendJson(res, 403, { success: false, error: 'Forbidden' });
    return;
  }

  try {
    const content = await fs.readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      // Prevent browser caching so localhost updates take effect immediately.
      'Cache-Control': 'no-store',
    });
    res.end(content);
  } catch (err) {
    if (err.code === 'ENOENT') {
      sendJson(res, 404, { success: false, error: 'Not found' });
    } else {
      sendJson(res, 500, { success: false, error: 'Could not load asset' });
    }
  }
}

/**
 * Opens a native Windows Folder Browser dialog via PowerShell.
 */
async function openWindowsFolderPicker() {
  if (process.platform !== 'win32') {
    throw new Error('Native folder picker is only available on Windows. Please paste a path.');
  }

  const psScript = [
    'Add-Type -AssemblyName System.Windows.Forms;',
    '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog;',
    '$dialog.Description = "Select a folder to scan and organize";',
    '$dialog.UseDescriptionForTitle = $true;',
    '$result = $dialog.ShowDialog();',
    'if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }',
  ].join(' ');

  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-Sta', '-Command', psScript],
    { timeout: 60000 }
  );

  const selected = stdout.trim();
  return selected
    ? { success: true, folderPath: selected, cancelled: false }
    : { success: true, cancelled: true };
}

/**
 * Opens a native Windows File Picker dialog so users can pick any file inside a
 * folder and automatically populate that file's parent folder path.
 */
async function openWindowsFilePicker() {
  if (process.platform !== 'win32') {
    throw new Error('Native file picker is only available on Windows. Please paste a path.');
  }

  const psScript = [
    'Add-Type -AssemblyName System.Windows.Forms;',
    '$dialog = New-Object System.Windows.Forms.OpenFileDialog;',
    '$dialog.Title = "Select any file inside the folder you want to organize";',
    '$dialog.Filter = "All files (*.*)|*.*";',
    '$result = $dialog.ShowDialog();',
    'if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.FileName }',
  ].join(' ');

  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-Sta', '-Command', psScript],
    { timeout: 60000 }
  );

  const selectedFile = stdout.trim();
  if (!selectedFile) {
    return { success: true, cancelled: true };
  }

  return {
    success: true,
    filePath: selectedFile,
    folderPath: path.dirname(selectedFile),
    cancelled: false,
  };
}

/**
 * Creates a safe demo folder containing JPG, PDF, PPT, .application, PNG,
 * and an exact duplicate so all required types can be tested right away.
 */
async function createSampleFolder() {
  const demoDir = path.join(PROJECT_ROOT, 'sample-messy-folder');
  await fs.mkdir(demoDir, { recursive: true });

  const sampleFiles = [
    ['vacation.jpg', 'sample-jpg-image-bytes-001'],
    ['vacation_copy.jpg', 'sample-jpg-image-bytes-001'],
    ['invoice_2026.pdf', 'sample-pdf-document-bytes'],
    ['lecture_slides.ppt', 'sample-powerpoint-deck'],
    ['installer.application', '<assemblyIdentity name="DemoApp" version="1.0.0.0" />'],
    ['screenshot.png', 'sample-png-image-bytes-002'],
    ['readme_notes.txt', 'Sample text file inside messy folder'],
  ];

  for (const [name, content] of sampleFiles) {
    await fs.writeFile(path.join(demoDir, name), content, 'utf8');
  }

  return demoDir;
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    try {
      if (req.method === 'GET' && url.pathname === '/api/health') {
        sendJson(res, 200, {
          success: true,
          ok: true,
          projectRoot: PROJECT_ROOT,
          defaultCDrivePath: DEFAULT_C_DRIVE_ROOT,
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/browse') {
        const result = await openWindowsFolderPicker();
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/browse-file') {
        const result = await openWindowsFilePicker();
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/sample-folder') {
        const folderPath = await createSampleFolder();
        sendJson(res, 200, { success: true, folderPath });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/scan') {
        const body = await readJsonBody(req);
        const plan = await buildScanAndPlan(body.targetDir, {
          includeSubfolders: Boolean(body.includeSubfolders),
          destinationType: body.destinationType || 'same_folder',
          customDestination: body.customDestination || '',
          duplicateAction: body.duplicateAction || 'move_to_duplicates',
        });

        sendJson(res, 200, { success: true, plan });
        return;
      }

      if (req.method === 'POST' && (url.pathname === '/api/categorize' || url.pathname === '/categorize')) {
        const body = await readJsonBody(req);
        const plan = await buildScanAndPlan(body.targetDir, {
          includeSubfolders: Boolean(body.includeSubfolders),
          destinationType: body.destinationType || 'same_folder',
          customDestination: body.customDestination || '',
          duplicateAction: body.duplicateAction || 'move_to_duplicates',
        });

        const result = await executeCategorization(plan);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && (url.pathname === '/api/delete-duplicates' || url.pathname === '/delete-duplicates')) {
        const body = await readJsonBody(req);
        const result = await deleteDuplicateFiles(body.targetDir, {
          includeSubfolders: Boolean(body.includeSubfolders),
          destinationType: body.destinationType || 'same_folder',
          customDestination: body.customDestination || '',
          duplicateAction: body.duplicateAction || 'move_to_duplicates',
        });
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/undo') {
        const body = await readJsonBody(req);
        const result = await undoCategorization(body.targetDir, body.logId || null);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/history') {
        const targetDir = url.searchParams.get('targetDir');
        if (!targetDir) {
          sendJson(res, 400, { success: false, error: 'targetDir query parameter is required.' });
          return;
        }
        const logs = await listRunLogs(targetDir);
        sendJson(res, 200, { success: true, logs });
        return;
      }

      if (req.method === 'GET') {
        await serveStatic(url.pathname, res);
        return;
      }

      sendJson(res, 405, { success: false, error: 'Method not allowed' });
    } catch (err) {
      sendJson(res, 400, {
        success: false,
        error: err.message || 'Request failed',
      });
    }
  });
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  const port = Number(process.env.PORT) || 3000;
  const server = createAppServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Smart File Organizer Web UI running at http://127.0.0.1:${port}`);
  });
}
