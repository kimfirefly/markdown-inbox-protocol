// archive.js — move old messages out of the inbox into an archive file.
//
// The inbox is append only, so it grows without bound. Archiving moves the
// oldest messages into archive/<date>-#<from>-#<to>.md and rewrites the
// inbox with what remains.
//
// Two invariants:
//   * Nothing is deleted. Every archived message is still on disk, byte for
//     byte, in the archive file.
//   * The inbox is backed up before it is rewritten.
//
// The caller must hold the group lock.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatTime, parseMessages } from "./protocol.js";
import { backupInbox, inboxSize, pathsFor, readInbox, writeInbox } from "./store.js";

/**
 * Plan an archive run without touching anything.
 * Returns { keep, moved, retained, total }.
 */
export function planArchive(text, keep = 40) {
  const messages = parseMessages(text);
  const total = messages.length;
  const movedCount = Math.max(0, total - keep);
  return {
    keep,
    total,
    movedCount,
    moved: messages.slice(0, movedCount),
    retained: messages.slice(movedCount),
  };
}

/** Name of the archive file for a batch of messages. */
export function archiveFileName(moved, date = new Date()) {
  const first = moved[0].id;
  const last = moved[moved.length - 1].id;
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;
  return `${day}-#${first}-#${last}.md`;
}

/**
 * Perform the archive. Caller must hold the lock.
 * options: { keep, dryRun }
 */
export function runArchive(groupDir, { keep = 40, dryRun = false } = {}) {
  const text = readInbox(groupDir);
  const plan = planArchive(text, keep);
  if (plan.movedCount === 0) {
    return { moved: 0, retained: plan.retained.length, file: null, backup: null, dryRun };
  }
  const file = archiveFileName(plan.moved);
  const { archive } = pathsFor(groupDir);
  const target = join(archive, file);

  if (dryRun) {
    return { moved: plan.movedCount, retained: plan.retained.length, file, backup: null, dryRun };
  }

  mkdirSync(archive, { recursive: true });
  const backup = backupInbox(groupDir, "before-archive");

  const movedText = plan.moved
    .map((m) => `## #${m.id} | ${m.time} | ${m.from} -> ${m.to}\n${m.body}\n`)
    .join("\n");
  writeFileSync(target, `${movedText}\n`, "utf8");

  const keptText = plan.retained
    .map((m) => `## #${m.id} | ${m.time} | ${m.from} -> ${m.to}\n${m.body}\n`)
    .join("\n");
  writeInbox(groupDir, keptText ? `${keptText}\n` : "");

  return { moved: plan.movedCount, retained: plan.retained.length, file, backup, dryRun };
}