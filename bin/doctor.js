#!/usr/bin/env node
// doctor.js — check and repair inbox numbering.
//
//   node bin/doctor.js check [--json] [--group DIR]
//   node bin/doctor.js repair [--dry-run] [--group DIR]
//
// check reports duplicate ids, out-of-order ids and non-canonical timestamps.
// repair renumbers duplicates to one past the current maximum and normalizes
// timestamps. It never reorders messages and never discards one.

import { check, repair } from "../lib/doctor.js";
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
const mode = args._[0] ?? "check";

if (mode === "check") {
  const report = check(readInbox(groupDir));
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`messages: ${report.total}`);
    console.log(`duplicate ids: ${report.duplicates.length}`);
    for (const d of report.duplicates) console.log(`  #${d.id} appears ${d.count} times`);
    console.log(`out-of-order ids: ${report.outOfOrder.length}`);
    for (const d of report.outOfOrder) console.log(`  #${d.id} follows #${d.previous}`);
    console.log(`non-canonical timestamps: ${report.badTime.length}`);
    for (const t of report.badTime) console.log(`  #${t.id} "${t.time}"`);
    console.log(report.ok ? "ok" : "problems found");
  }
  process.exit(report.ok ? 0 : 1);
}

if (mode === "repair") {
  const result = withLock(groupDir, () => repair(groupDir, { dryRun: Boolean(args["dry-run"]) }));
  if (args["dry-run"]) {
    console.log(`would change ${result.changed} header(s)`);
    for (const r of result.renumbered ?? []) console.log(`  #${r.from} -> #${r.to}`);
    for (const r of result.retimed ?? []) console.log(`  #${r.id} "${r.from}" -> "${r.to}"`);
    process.exit(0);
  }
  console.log(`changed ${result.changed} header(s)`);
  for (const r of result.renumbered ?? []) console.log(`  #${r.from} -> #${r.to}`);
  for (const r of result.retimed ?? []) console.log(`  #${r.id} "${r.from}" -> "${r.to}"`);
  if (result.backup) console.log(`backup: ${result.backup}`);
  process.exit(0);
}

console.error("usage: node bin/doctor.js [check|repair] [--dry-run] [--json] [--group DIR]");
process.exit(1);