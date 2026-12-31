// store.js — locating a group directory, reading and writing its files.
//
// A group directory holds:
//   inbox.md        the message log, append only
//   members.json    optional roster
//   archive/        messages moved out of the inbox by `mip archive`
//
// The group directory is found from --group, then from MIP_GROUP_DIR, then by
// walking up from the working directory looking for an inbox.md.

import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { formatTime, nextId, parseMessages } from "./protocol.js";

const INBOX = "inbox.md";
const ROSTER = "members.json";
const ARCHIVE = "archive";

/** Resolve the group directory from explicit options. */
export function resolveGroupDir({ group, cwd = process.cwd(), create = false } = {}) {
  if (group) return resolve(group);
  if (process.env.MIP_GROUP_DIR) return resolve(process.env.MIP_GROUP_DIR);
  let dir = resolve(cwd);
  for (let depth = 0; depth < 6; depth += 1) {
    if (existsSync(join(dir, INBOX))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // A directory that already holds a roster is a group even before the
  // first message has been written, so a new group can be bootstrapped in
  // place.
  if (create && existsSync(join(resolve(cwd), ROSTER))) return resolve(cwd);
  throw new Error(
    "no group directory found: pass --group <dir>, set MIP_GROUP_DIR, or run inside a group directory"
  );
}

/** Create the minimum layout of a group directory if it is not there yet. */
export function ensureGroupDir(groupDir) {
  mkdirSync(groupDir, { recursive: true });
  const inbox = join(groupDir, INBOX);
  if (!existsSync(inbox)) writeFileSync(inbox, "", "utf8");
  return groupDir;
}

export function pathsFor(groupDir) {
  return {
    dir: groupDir,
    inbox: join(groupDir, INBOX),
    roster: join(groupDir, ROSTER),
    archive: join(groupDir, ARCHIVE),
  };
}

export function readInbox(groupDir) {
  const { inbox } = pathsFor(groupDir);
  if (!existsSync(inbox)) return "";
  return readFileSync(inbox, "utf8");
}

export function writeInbox(groupDir, text) {
  const { inbox } = pathsFor(groupDir);
  writeFileSync(inbox, text, "utf8");
}

/** Read the roster. Returns null when the group has no members.json. */
export function readRoster(groupDir) {
  const { roster } = pathsFor(groupDir);
  if (!existsSync(roster)) return null;
  try {
    const parsed = JSON.parse(readFileSync(roster, "utf8"));
    if (!parsed || !Array.isArray(parsed.members)) return null;
    return parsed.members;
  } catch {
    return null;
  }
}

/** Set of names declared in the roster (empty when there is no roster). */
export function rosterNames(groupDir) {
  const roster = readRoster(groupDir);
  if (!roster) return null;
  return new Set(
    roster
      .map((m) => (m && typeof m.name === "string" ? m.name.trim() : ""))
      .filter(Boolean)
  );
}

/**
 * Append a message to the inbox, allocating the id under the caller's lock.
 * The caller must already hold the lock; this function re-reads the file so
 * the id is derived from the current state of the log, not from a stale copy.
 */
export function appendMessage(groupDir, { from, to, body, time = formatTime() }) {
  const text = readInbox(groupDir);
  const id = nextId(text);
  const entry = `## #${id} | ${time} | ${from} -> ${to}\n${body}\n`;
  const head = text.replace(/\s+$/, "");
  writeInbox(groupDir, (head ? `${head}\n\n` : "") + entry);
  return { id, entry };
}

/** All messages in the inbox, oldest first. */
export function inboxMessages(groupDir) {
  return parseMessages(readInbox(groupDir));
}

/** Messages that were archived, oldest first. */
export function archiveMessages(groupDir) {
  const { archive } = pathsFor(groupDir);
  if (!existsSync(archive)) return [];
  const files = readdirSync(archive)
    .filter((name) => name.endsWith(".md"))
    .sort();
  const out = [];
  for (const name of files) {
    const text = readFileSync(join(archive, name), "utf8");
    out.push(...parseMessages(text).map((m) => ({ ...m, file: name })));
  }
  return out;
}

/** A timestamped backup path next to the inbox. */
export function backupPath(groupDir, label = "inbox") {
  const { inbox } = pathsFor(groupDir);
  const stamp = formatTime().replace(/[/: ]/g, "-");
  return `${inbox}.${label}-${stamp}.bak`;
}

/** Write a copy of the inbox next to it and return the path. */
export function backupInbox(groupDir, label = "inbox") {
  const target = backupPath(groupDir, label);
  writeFileSync(target, readInbox(groupDir), "utf8");
  return target;
}

/** Size of the inbox in bytes. */
export function inboxSize(groupDir) {
  const { inbox } = pathsFor(groupDir);
  if (!existsSync(inbox)) return 0;
  return statSync(inbox).size;
}