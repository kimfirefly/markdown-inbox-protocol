// lock.js — cross-process mutual exclusion for inbox writes.
//
// The lock is a directory: creating a directory is atomic on every platform
// Node.js runs on, so "mkdir succeeded" means "nobody else holds the lock".
// The lock is released by removing that directory.
//
// Every read-modify-write cycle on the inbox must run inside withLock().
// The critical section is: re-read the file, compute the next id, append,
// write. Reading the file before taking the lock is a bug: another process
// may append in between, and two writers would pick the same id.

import { mkdirSync, rmSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const LOCK_DIR = ".inbox.lock";

function sleepSync(ms) {
  const shared = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(shared, 0, 0, ms);
}

/**
 * Run fn while holding the group's write lock.
 * Throws when the lock cannot be taken within timeoutMs.
 */
export function withLock(groupDir, fn, { timeoutMs = 15000, retryMs = 40 } = {}) {
  const lockPath = join(groupDir, LOCK_DIR);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      mkdirSync(lockPath);
      break;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      if (Date.now() > deadline) {
        throw new Error(
          `could not acquire the inbox write lock within ${timeoutMs}ms (${lockPath}); ` +
            `another writer may still be running`
        );
      }
      sleepSync(retryMs + Math.floor(Math.random() * 30));
    }
  }
  try {
    return fn();
  } finally {
    try {
      rmSync(lockPath, { recursive: true, force: true });
    } catch {
      /* best effort: a stale lock is removed by `mip lock status --repair` */
    }
  }
}

/** Report whether the lock is currently held. */
export function lockStatus(groupDir) {
  const lockPath = join(groupDir, LOCK_DIR);
  if (!existsSync(lockPath)) return { locked: false, path: lockPath };
  let holders = [];
  try {
    holders = readdirSync(lockPath);
  } catch {
    holders = [];
  }
  return { locked: true, path: lockPath, holders };
}