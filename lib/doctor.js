// doctor.js — check and repair the numbering of an inbox.
//
// Three problems can appear in a log that several processes write to:
//   duplicate   two messages share an id
//   disorder    ids do not increase monotonically
//   bad_time    a header timestamp is not in the canonical format
//
// The repair rule is deliberately conservative: a duplicate id is renumbered
// to one past the current maximum, and the message does not move. Disorder is
// reported but never repaired, because a repaired log would hide the fact
// that two writers raced.
//
// The caller must hold the group lock.

import { isCanonicalTime, normalizeTime, parseMessages } from "./protocol.js";
import { backupInbox, readInbox, writeInbox } from "./store.js";

/** Report problems without changing anything. */
export function check(text) {
  const messages = parseMessages(text);
  const seen = new Map();
  for (const m of messages) {
    if (!seen.has(m.id)) seen.set(m.id, []);
    seen.get(m.id).push(m);
  }
  const duplicates = [];
  for (const [id, group] of seen) {
    if (group.length > 1) duplicates.push({ id, count: group.length });
  }
  duplicates.sort((a, b) => a.id - b.id);

  const outOfOrder = [];
  let previous = 0;
  for (const m of messages) {
    if (m.id < previous) outOfOrder.push({ id: m.id, previous });
    previous = Math.max(previous, m.id);
  }

  const badTime = [];
  for (const m of messages) {
    if (!isCanonicalTime(m.time)) badTime.push({ id: m.id, time: m.time });
  }

  return {
    total: messages.length,
    duplicates,
    outOfOrder,
    badTime,
    ok: duplicates.length === 0 && outOfOrder.length === 0 && badTime.length === 0,
  };
}

/**
 * Repair duplicates and timestamps in place.
 * options: { dryRun }
 */
export function repair(groupDir, { dryRun = false } = {}) {
  const text = readInbox(groupDir);
  const report = check(text);
  if (report.duplicates.length === 0 && report.badTime.length === 0) {
    return { ...report, changed: 0, backup: null, dryRun };
  }

  const messages = parseMessages(text);
  let max = 0;
  for (const m of messages) if (m.id > max) max = m.id;

  const used = new Set();
  const renumbered = [];
  const retimed = [];
  const lines = [];

  for (const m of messages) {
    let id = m.id;
    if (used.has(id)) {
      id = max + 1;
      max = id;
      renumbered.push({ from: m.id, to: id });
    }
    used.add(id);

    let time = m.time;
    const normalized = normalizeTime(time);
    if (normalized && normalized !== time) {
      time = normalized;
      retimed.push({ id, from: m.time, to: normalized });
    }

    lines.push(`## #${id} | ${time} | ${m.from} -> ${m.to}`);
    if (m.body) lines.push(m.body);
    lines.push("");
  }

  const changed = renumbered.length + retimed.length;
  if (dryRun || changed === 0) {
    return { ...report, changed, renumbered, retimed, backup: null, dryRun };
  }

  const backup = backupInbox(groupDir, "before-repair");
  writeInbox(groupDir, lines.join("\n"));
  return { ...report, changed, renumbered, retimed, backup, dryRun };
}