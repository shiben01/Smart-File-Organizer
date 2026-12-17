import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { buildScanAndPlan } from './planner.js';
import { executeCategorization, undoCategorization } from './organizer.js';
import { listRunLogs } from './logger.js';

function printHelp() {
  console.log(`
Smart File Organizer (CLI)
==========================
Usage:
  node src/cli.js scan <folder> [--subfolders]
  node src/cli.js categorize <folder> [--dest same|c_drive] [--c-path <path>] [--subfolders] [--duplicates move|skip] [--apply]
  node src/cli.js undo <folder> [--log <logId>]
  node src/cli.js history <folder>
`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    return { command: 'help' };
  }

  const command = args[0];
  const targetDir = args[1];
  const options = {
    includeSubfolders: false,
    destinationType: 'same_folder',
    customDestination: '',
    duplicateAction: 'move_to_duplicates',
    apply: false,
    logId: null,
  };

  for (let i = 2; i < args.length; i += 1) {
    const flag = args[i];
    if (flag === '--subfolders') {
      options.includeSubfolders = true;
    } else if (flag === '--dest' && args[i + 1]) {
      options.destinationType = args[i + 1] === 'c_drive' ? 'c_drive' : 'same_folder';
      i += 1;
    } else if (flag === '--c-path' && args[i + 1]) {
      options.customDestination = args[i + 1];
      i += 1;
    } else if (flag === '--duplicates' && args[i + 1]) {
      options.duplicateAction = args[i + 1] === 'skip' ? 'skip' : 'move_to_duplicates';
      i += 1;
    } else if (flag === '--apply') {
      options.apply = true;
    } else if (flag === '--log' && args[i + 1]) {
      options.logId = args[i + 1];
      i += 1;
    }
  }

  return { command, targetDir, options };
}

function printScanSummary(plan) {
  console.log('\n=== Scan & Summary Report ===');
  console.log(`Selected Folder:  ${plan.sourceRoot}`);
  console.log(`Destination Root: ${plan.destinationRoot} (${plan.destinationType})`);
  console.log(`Total Files:      ${plan.summary.totalFiles}`);
  console.log(`Duplicates:       ${plan.summary.duplicateMessage}`);
  console.log('\nFile-Type Breakdown:');
  for (const item of plan.typeBreakdown) {
    console.log(`  - ${item.label.padEnd(22)} ${item.count}`);
  }

  console.log('\nPlanned Categorization Preview:');
  if (plan.operations.length === 0) {
    console.log('  (No files found)');
  } else {
    for (const op of plan.operations) {
      const tags = [];
      if (op.isDuplicate) tags.push('DUPLICATE');
      if (op.renamed) tags.push('RENAMED');
      if (op.action === 'skip') tags.push('SKIP');
      const prefix = tags.length ? `[${tags.join(', ')}] ` : '';
      if (op.action === 'move') {
        console.log(`  ${prefix}${op.fromRelative}  -->  ${op.toRelative}`);
      } else {
        console.log(`  ${prefix}${op.fromRelative}  (${op.reason})`);
      }
    }
  }
}

async function askConfirmation(promptText) {
  if (!process.stdin.isTTY) {
    return false;
  }
  const rl = readline.createInterface({ input, output });
  try {
    const answer = await rl.question(promptText);
    return answer.trim().toLowerCase() === 'y' || answer.trim().toLowerCase() === 'yes';
  } finally {
    rl.close();
  }
}

async function main() {
  const parsed = parseArgs(process.argv);

  if (parsed.command === 'help') {
    printHelp();
    return;
  }

  if (!parsed.targetDir) {
    console.error('Error: Please provide a target folder path.');
    printHelp();
    process.exitCode = 1;
    return;
  }

  if (parsed.command === 'scan') {
    const plan = await buildScanAndPlan(parsed.targetDir, parsed.options);
    printScanSummary(plan);
    return;
  }

  if (parsed.command === 'categorize') {
    const plan = await buildScanAndPlan(parsed.targetDir, parsed.options);
    printScanSummary(plan);

    if (plan.summary.plannedMoves === 0) {
      console.log('\nNothing to move.');
      return;
    }

    const confirmed =
      parsed.options.apply ||
      (await askConfirmation('\nRun Categorize now? (y/N): '));

    if (!confirmed) {
      console.log('Cancelled. No files were changed.');
      return;
    }

    const result = await executeCategorization(plan);
    console.log('\n=== Categorization Complete ===');
    console.log(`Moved:    ${result.record.summary.moved}`);
    console.log(`Skipped:  ${result.record.summary.skipped}`);
    console.log(`Errors:   ${result.record.summary.errors}`);
    console.log(`Log File: ${result.logPath}`);
    return;
  }

  if (parsed.command === 'undo') {
    const result = await undoCategorization(parsed.targetDir, parsed.options.logId);
    console.log('\n=== Undo Complete ===');
    console.log(`Log ID:   ${result.logId}`);
    console.log(`Restored: ${result.undoSummary.restored}`);
    console.log(`Skipped:  ${result.undoSummary.skipped}`);
    console.log(`Errors:   ${result.undoSummary.errors}`);
    return;
  }

  if (parsed.command === 'history') {
    const logs = await listRunLogs(parsed.targetDir);
    if (logs.length === 0) {
      console.log('No categorization logs found for this folder.');
      return;
    }
    console.log('\n=== Action Log History ===');
    for (const log of logs) {
      const state = log.undone ? 'UNDONE' : 'ACTIVE';
      console.log(
        `  ${log.logId} | dest: ${log.destinationRoot} | moved: ${log.summary?.moved ?? 0} | ${state}`
      );
    }
    return;
  }

  console.error(`Unknown command: ${parsed.command}`);
  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
});
