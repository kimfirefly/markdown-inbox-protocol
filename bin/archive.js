#!/usr/bin/env node
// archive.js — move the oldest messages out of the inbox.
//
//   node bin/archive.js [--keep N] [--dry-run] [--group DIR]
//
// The inbox is rewritten with the newest --keep messages; everything older
// moves into archive/<date>-#<from>-#<to>.md. Nothing is deleted, and the
// inbox is backed up before it is rewritten.

import { runArchive, planArchive } from "../lib/archive.js";
import { withLock } from "../lib/lock.js";
import { readInbox, resolveGroupDir } from "../lib/store.js";

const args = { _: [] };
for (let i = 2; i < process.argv.length; i += 1) {
  const token = process.argv[i];
  if (token.startsWith("--")) {
    const key = token.slice(2);
    const next = process.argv[i + 1];
    if (next === undefined || next.startsWith("--")) args[key] = true;
    else {
      args[key] = next;
      i += 1;
    }
  } else {
    args._.push(token);
  }
}

const groupDir = resolveGroupDir(args);
const keep = typeof args.keep === "string" ? Number(args.keep) : 40;
if (!Number.isInteger(keep) || keep < 0) {
  console.error("--keep must be a non-negative integer");
  process.exit(1);
}

if (args["dry-run"]) {
  const plan = planArchive(readInbox(groupDir), keep);
  console.log(`would move ${plan.movedCount} message(s) to the archive`);
  console.log(`would keep ${plan.retained.length} in the inbox`);
  for (const m of plan.moved) console.log(`  #${m.id} ${m.from} -> ${m.to}`);
  process.exit(0);
}

const result = withLock(groupDir, () => runArchive(groupDir, { keep }));
console.log(`moved ${result.moved} message(s) to archive/${result.file ?? ""}`);
console.log(`kept ${result.retained} in the inbox`);
if (result.backup) console.log(`backup: ${result.backup}`);
process.exit(0);