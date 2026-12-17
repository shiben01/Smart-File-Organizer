import path from 'node:path';

/**
 * Highlighted file types shown prominently in the Scan Summary Report.
 */
export const HIGHLIGHT_TYPES = [
  { folder: 'JPG', label: 'JPG files', extensions: ['.jpg', '.jpeg'] },
  { folder: 'PDF', label: 'PDF files', extensions: ['.pdf'] },
  { folder: 'PPT', label: 'PPT files', extensions: ['.ppt', '.pptx'] },
  { folder: 'application', label: '.application files', extensions: ['.application'] },
  { folder: 'PNG', label: 'PNG files', extensions: ['.png'] },
];

/**
 * Maps specific extensions to clean, consistent type folder names.
 * Keeping `.application` lowercase (`application`) and `.jpeg` grouped under `JPG`
 * matches common user expectations cleanly.
 */
const EXTENSION_TO_FOLDER = {
  '.jpg': { folder: 'JPG', label: 'JPG files' },
  '.jpeg': { folder: 'JPG', label: 'JPG files' },
  '.pdf': { folder: 'PDF', label: 'PDF files' },
  '.ppt': { folder: 'PPT', label: 'PPT files' },
  '.pptx': { folder: 'PPT', label: 'PPT files' },
  '.application': { folder: 'application', label: '.application files' },
  '.png': { folder: 'PNG', label: 'PNG files' },
};

/**
 * Folders skipped during scanning so the organizer never modifies
 * git history, dependencies, its own logs, or previously created output folders.
 */
export const IGNORED_DIRECTORIES = new Set([
  '.git',
  'node_modules',
  '.ssfo-logs',
  '_Duplicates',
  '__pycache__',
  '.venv',
]);

/**
 * Determines the category folder name and display label for a file based on its extension.
 * Examples:
 * - "photo.jpg" -> { folder: "JPG", label: "JPG files" }
 * - "setup.application" -> { folder: "application", label: ".application files" }
 * - "notes.txt" -> { folder: "TXT", label: "TXT files" }
 */
export function getTypeInfo(fileName) {
  const ext = path.extname(fileName).toLowerCase();

  if (!ext) {
    return { folder: 'Other', label: 'Other (no extension)', ext: '' };
  }

  if (EXTENSION_TO_FOLDER[ext]) {
    return { ...EXTENSION_TO_FOLDER[ext], ext };
  }

  const upper = ext.slice(1).toUpperCase();
  return {
    folder: upper,
    label: `${upper} files`,
    ext,
  };
}
