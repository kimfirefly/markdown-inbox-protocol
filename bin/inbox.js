#!/usr/bin/env node
// inbox.js — read and write messages in a group inbox.
//
//   node bin/inbox.js send   --from NAME --to NAME --file PATH [--group DIR]
//   node bin/inbox.js send   --from NAME --to NAME --text STRING
//   node bin/inbox.js list   [--tail N] [--since ID] [--all] [--json]
//   node bin/inbox.js triage --me NAME [--json]
//   node bin/inbox.js roster [--json]
//
// Every path is optional: --group, then MIP_GROUP_DIR, then the nearest
// ancestor directory that contains inbox.md.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { escapeBody, formatTime } from "../lib/protocol.js";
import { withLock } from "../lib/lock.js";
import {
  appendMessage,
  archiveMessages,
  ensureGroupDir,
  inboxMessages,
  readInbox,
  readRoster,
  resolveGroupDir,
  rosterNames,
} from "../lib/store.js";
import { triage } from "../lib/triage.js";

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) args[key] = true;
      else {
        args[key] = next;
        i += 1;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function usage(code = 1) {
  console.error(`usage:
  node bin/inbox.js send   --from NAME --to NAME (--file PATH | --text STRING) [--group DIR]
  node bin/inbox.js list   [--tail N] [--since ID] [--all] [--json]
  node bin/inbox.js triage --me NAME [--json]
  node bin/inbox.js roster [--json]`);
  process.exit(code);
}

const args = parseArgs(process.argv.slice(2));
const command = args._[0];

if (!command || args.help) usage(command ? 0 : 1);

if (command === "send") {
  const from = typeof args.from === "string" ? args.from : null;
  const to = typeof args.to === "string" ? args.to : null;
  if (!from || !to) usage();

  let body;
  if (typeof args.file === "string") body = readFileSync(resolve(args.file), "utf8");
  else if (typeof args.text === "string") body = args.text;
  else usage();

  const escaped = escapeBody(body);
  if (!escaped) {
    console.error("refusing to send an empty message");
    process.exit(1);
  }

  const groupDir = ensureGroupDir(resolveGroupDir(args));
  const known = rosterNames(groupDir);
  if (known && !known.has(from)) {
    console.error(`sender "${from}" is not in the roster`);
    process.exit(1);
  }

  const { id } = withLock(groupDir, () =>
    appendMessage(groupDir, { from, to, body: escaped, time: formatTime() })
  );
  console.log(`sent #${id} (${from} -> ${to})`);
  process.exit(0);
}

if (command === "list") {
  const groupDir = resolveGroupDir(args);
  let messages = inboxMessages(groupDir);
  if (args.all) messages = messages.concat(archiveMessages(groupDir));
  if (typeof args.since === "string") {
    const since = Number(args.since);
    messages = messages.filter((m) => m.id > since);
  }
  if (typeof args.tail === "string") {
    const tail = Number(args.tail);
    messages = messages.slice(Math.max(0, messages.length - tail));
  }
  if (args.json) {
    console.log(JSON.stringify(messages, null, 2));
  } else {
    for (const m of messages) {
      const first = m.body.split("\n")[0] || "";
      console.log(`#${m.id} ${m.time} ${m.from} -> ${m.to}  ${first.slice(0, 80)}`);
    }
  }
  process.exit(0);
}

if (command === "triage") {
  const me = typeof args.me === "string" ? args.me : null;
  if (!me) usage();
  const groupDir = resolveGroupDir(args);
  const roster = readRoster(groupDir);
  const names = new Set((roster || []).map((m) => m && m.name).filter(Boolean));
  const owner = roster && roster.find((m) => m && m.owner === true);
  const result = triage(readInbox(groupDir), { me, names, owner: owner ? owner.name : null });
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`addressed_to_me (unanswered): ${result.counts.addressed_to_me_unanswered}`);
    for (const m of result.addressed_to_me) {
      if (result.addressed_to_me_answered.some((a) => a.id === m.id)) continue;
      console.log(`  #${m.id} ${m.time} ${m.from} -> ${m.to}`);
      console.log(`    ${m.body.split("\n")[0].slice(0, 100)}`);
    }
    console.log(`from_owner: ${result.counts.from_owner}`);
    console.log(`addressed_others: ${result.counts.addressed_others}`);
    console.log(`broadcast: ${result.counts.broadcast}`);
    console.log(`total: ${result.counts.total}`);
  }
  process.exit(0);
}

if (command === "roster") {
  const groupDir = resolveGroupDir(args);
  const roster = readRoster(groupDir);
  if (args.json) {
    console.log(JSON.stringify(roster, null, 2));
  } else if (!roster) {
    console.log("no members.json in this group");
  } else {
    for (const m of roster) console.log(`${m.name} — ${m.role ?? ""}`);
  }
  process.exit(0);
}

usage();