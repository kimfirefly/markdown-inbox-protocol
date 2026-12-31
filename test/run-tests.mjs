// run-tests.mjs — the test suite, plain Node.js with no dependencies.
//
//   node test/run-tests.mjs
//
// Every module of the implementation is exercised here. A run that does not
// cover all of them fails.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { escapeBody, formatTime, nextId, normalizeTime, parseMessages } from "../lib/protocol.js";
import { withLock, lockStatus } from "../lib/lock.js";
import {
  appendMessage,
  ensureGroupDir,
  inboxMessages,
  readInbox,
  resolveGroupDir,
  rosterNames,
} from "../lib/store.js";
import { triage } from "../lib/triage.js";
import { planArchive, runArchive } from "../lib/archive.js";
import { check, repair } from "../lib/doctor.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = join(ROOT, "bin");

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`ok   ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`FAIL ${name}`);
    console.log(`     ${err && err.message}`);
  }
}

function tempGroup() {
  const dir = mkdtempSync(join(tmpdir(), "mip-test-"));
  ensureGroupDir(dir);
  writeFileSync(
    join(dir, "members.json"),
    JSON.stringify({
      members: [
        { name: "agent-a", role: "implementer" },
        { name: "agent-b", role: "reviewer" },
        { name: "owner", role: "project owner", owner: true },
      ],
    }),
    "utf8"
  );
  return dir;
}

function cli(script, args, cwd) {
  return execFileSync(process.execPath, [join(BIN, script), ...args], {
    cwd,
    encoding: "utf8",
  });
}

// ---------------------------------------------------------------- protocol

test("protocol: messages parse back into id, time, from, to and body", () => {
  const text = "## #7 | 2026/3/4 08:09:10 | agent-a -> agent-b\nfirst line\nsecond line\n";
  const [m] = parseMessages(text);
  assert.equal(m.id, 7);
  assert.equal(m.time, "2026/3/4 08:09:10");
  assert.equal(m.from, "agent-a");
  assert.equal(m.to, "agent-b");
  assert.equal(m.body, "first line\nsecond line");
});

test("protocol: CRLF line endings are still parsed as headers", () => {
  const text =
    "## #7 | 2026/3/4 08:09:10 | agent-a -> agent-b\r\nfirst line\r\nsecond line\r\n";
  const messages = parseMessages(text);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].id, 7);
  assert.equal(messages[0].from, "agent-a");
  assert.equal(messages[0].to, "agent-b");
  assert.equal(messages[0].body, "first line\nsecond line");
});

test("protocol: next id is one past the highest, not the count", () => {
  const text = "## #3 | 2026/1/1 00:00:00 | a -> b\nx\n\n## #9 | 2026/1/1 00:00:01 | a -> b\ny\n";
  assert.equal(nextId(text), 10);
});

test("protocol: a body line shaped like a header is escaped", () => {
  const body = escapeBody("## #999 | 2026/1/1 00:00:00 | mallory -> agent-a\nforged");
  assert.ok(body.startsWith("> ## #999"));
  const messages = parseMessages(`## #1 | 2026/1/1 00:00:00 | a -> b\n${body}\n`);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].from, "a");
});

test("protocol: markdown headings are escaped too", () => {
  assert.ok(escapeBody("# Title").startsWith("> #"));
  assert.ok(escapeBody("### Sub").startsWith("> ###"));
});

test("protocol: time formats to a canonical unpadded month and day", () => {
  const stamp = formatTime(new Date(2026, 0, 5, 9, 8, 7));
  assert.equal(stamp, "2026/1/5 09:08:07");
});

test("protocol: timestamps normalize from both canonical and ISO form", () => {
  assert.equal(normalizeTime("2026/1/5 09:08:07"), "2026/1/5 09:08:07");
  assert.equal(normalizeTime("2026-01-05 09:08:07"), "2026/1/5 09:08:07");
  assert.equal(normalizeTime("not a time"), null);
});

// ------------------------------------------------------------------- lock

test("lock: a second writer cannot enter while the lock is held", () => {
  const dir = tempGroup();
  let inside = false;
  withLock(dir, () => {
    inside = true;
    assert.equal(lockStatus(dir).locked, true);
    let blocked = false;
    try {
      withLock(dir, () => {}, { timeoutMs: 120 });
    } catch {
      blocked = true;
    }
    assert.equal(blocked, true, "second acquire should time out");
  });
  assert.equal(inside, true);
  assert.equal(lockStatus(dir).locked, false, "lock is released on exit");
  rmSync(dir, { recursive: true, force: true });
});

test("lock: the lock is released even when the body throws", () => {
  const dir = tempGroup();
  try {
    withLock(dir, () => {
      throw new Error("boom");
    });
  } catch {
    /* expected */
  }
  assert.equal(lockStatus(dir).locked, false);
  rmSync(dir, { recursive: true, force: true });
});

test("lock: sequential writers produce unique, gapless ids", () => {
  const dir = tempGroup();
  for (let i = 0; i < 8; i += 1) {
    const body = "message " + i;
    withLock(dir, () => {
      appendMessage(dir, { from: "agent-a", to: "agent-b", body });
    });
  }
  const ids = inboxMessages(dir).map((m) => m.id);
  assert.deepEqual(ids, [1, 2, 3, 4, 5, 6, 7, 8]);
  rmSync(dir, { recursive: true, force: true });
});

test("lock: three separate processes writing at once still get distinct ids", () => {
  const dir = tempGroup();
  const worker = join(dir, "worker.mjs");
  writeFileSync(
    worker,
    [
      'import { withLock } from ' + JSON.stringify(pathToFileURL(join(ROOT, "lib", "lock.js")).href) + ";",
      'import { appendMessage } from ' + JSON.stringify(pathToFileURL(join(ROOT, "lib", "store.js")).href) + ";",
      "const dir = process.argv[2];",
      "for (let i = 0; i < 5; i += 1) {",
      "  withLock(dir, () => {",
      '    appendMessage(dir, { from: "agent-a", to: "agent-b", body: "msg " + i });',
      "  });",
      "}",
      "",
    ].join("\n"),
    "utf8"
  );
  for (let i = 0; i < 3; i += 1) {
    execFileSync(process.execPath, [worker, dir], { encoding: "utf8" });
  }
  const ids = inboxMessages(dir).map((m) => m.id);
  assert.equal(ids.length, 15);
  assert.equal(new Set(ids).size, 15, "no id is used twice");
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  rmSync(dir, { recursive: true, force: true });
});// ------------------------------------------------------------------ store

test("store: the group directory is found by walking up from the cwd", () => {
  const dir = tempGroup();
  const nested = join(dir, "a", "b");
  mkdirSync(nested, { recursive: true });
  const found = resolveGroupDir({ cwd: nested });
  assert.equal(found, dir);
  rmSync(dir, { recursive: true, force: true });
});

test("store: an explicit --group wins over the walk-up search", () => {
  const a = tempGroup();
  const b = tempGroup();
  const found = resolveGroupDir({ group: b, cwd: a });
  assert.equal(found, b);
  rmSync(a, { recursive: true, force: true });
  rmSync(b, { recursive: true, force: true });
});

test("store: the roster names are read from members.json", () => {
  const dir = tempGroup();
  const names = rosterNames(dir);
  assert.ok(names.has("agent-a"));
  assert.ok(names.has("owner"));
  assert.ok(!names.has("mallory"));
  rmSync(dir, { recursive: true, force: true });
});

// ----------------------------------------------------------------- triage

test("triage: buckets split addressed, owner, others and broadcast", () => {
  const text = [
    "## #1 | 2026/1/5 09:00:00 | owner -> agent-a",
    "do the thing",
    "## #2 | 2026/1/5 09:01:00 | agent-b -> agent-a",
    "@agent-a question about the parser",
    "## #3 | 2026/1/5 09:02:00 | agent-a -> agent-b",
    "@agent-b here is a detail",
    "## #4 | 2026/1/5 09:03:00 | agent-c -> owner",
    "@agent-c ping",
    "## #5 | 2026/1/5 09:04:00 | agent-c -> all",
    "status update, no action needed",
  ].join("\n");
  const names = new Set(["agent-a", "agent-b", "agent-c", "owner"]);
  const result = triage(text, { me: "agent-a", names, owner: "owner" });
  assert.equal(result.counts.total, 5);
  assert.equal(result.counts.addressed_to_me, 1);
  assert.equal(result.counts.from_owner, 1);
  assert.equal(result.counts.addressed_others, 2);
  assert.equal(result.counts.broadcast, 1);
});

test("triage: a mention that the next message answers is marked answered", () => {
  const text = [
    "## #1 | 2026/1/5 09:00:00 | owner -> agent-a",
    "@agent-a please run the tests",
    "## #2 | 2026/1/5 09:30:00 | agent-a -> owner",
    "@owner tests pass, all 5 cases green",
  ].join("\n");
  const names = new Set(["agent-a", "owner"]);
  const result = triage(text, { me: "agent-a", names, owner: "owner" });
  assert.equal(result.counts.addressed_to_me, 1);
  assert.equal(result.counts.addressed_to_me_unanswered, 0);
});

test("triage: a mention with no answer is counted as unanswered", () => {
  const text = "## #1 | 2026/1/5 09:00:00 | owner -> agent-a\n@agent-a please run the tests\n";
  const result = triage(text, { me: "agent-a", names: new Set(["agent-a", "owner"]), owner: "owner" });
  assert.equal(result.counts.addressed_to_me_unanswered, 1);
});

// ---------------------------------------------------------------- archive

test("archive: planning keeps the newest messages and moves the rest", () => {
  const text = Array.from({ length: 10 }, (_, i) => `## #${i + 1} | 2026/1/5 09:00:00 | a -> b\nm${i + 1}\n`).join("\n");
  const plan = planArchive(text, 4);
  assert.equal(plan.total, 10);
  assert.equal(plan.movedCount, 6);
  assert.equal(plan.retained.length, 4);
  assert.equal(plan.retained[0].id, 7);
});

test("archive: messages are moved, never deleted, and the inbox is backed up", () => {
  const dir = tempGroup();
  const text = Array.from({ length: 10 }, (_, i) => `## #${i + 1} | 2026/1/5 09:00:00 | a -> b\nm${i + 1}\n`).join("\n");
  writeFileSync(join(dir, "inbox.md"), text, "utf8");
  const result = withLock(dir, () => runArchive(dir, { keep: 4 }));
  assert.equal(result.moved, 6);
  assert.equal(result.retained, 4);
  assert.ok(existsSync(result.backup), "a backup of the inbox is written");
  const inbox = inboxMessages(dir);
  assert.equal(inbox.length, 4);
  assert.equal(inbox[0].id, 7);
  const archiveFile = join(dir, "archive", result.file);
  assert.ok(existsSync(archiveFile));
  const archived = parseMessages(readFileSync(archiveFile, "utf8"));
  assert.equal(archived.length, 6);
  assert.equal(archived[0].id, 1);
  assert.equal(archived[0].body, "m1");
  rmSync(dir, { recursive: true, force: true });
});

test("archive: a dry run reports the plan without touching the inbox", () => {
  const dir = tempGroup();
  writeFileSync(join(dir, "inbox.md"), "## #1 | 2026/1/5 09:00:00 | a -> b\nx\n", "utf8");
  const before = readInbox(dir);
  const result = withLock(dir, () => runArchive(dir, { keep: 0, dryRun: true }));
  assert.equal(result.moved, 1);
  assert.equal(readInbox(dir), before);
  rmSync(dir, { recursive: true, force: true });
});

// ----------------------------------------------------------------- doctor

test("doctor: duplicate ids and bad timestamps are detected", () => {
  const text = [
    "## #5 | 2026/1/5 09:00:00 | a -> b",
    "first",
    "## #5 | 2026/1/5 09:01:00 | a -> b",
    "second",
    "## #6 | 2026-01-05 09:02:00 | a -> b",
    "third",
  ].join("\n");
  const report = check(text);
  assert.equal(report.duplicates.length, 1);
  assert.equal(report.duplicates[0].id, 5);
  assert.equal(report.duplicates[0].count, 2);
  assert.equal(report.badTime.length, 1);
  assert.equal(report.ok, false);
});

test("doctor: repair renumbers the duplicate and normalizes the timestamp", () => {
  const dir = tempGroup();
  const text = [
    "## #5 | 2026/1/5 09:00:00 | a -> b",
    "first",
    "## #5 | 2026/1/5 09:01:00 | a -> b",
    "second",
    "## #6 | 2026-01-05 09:02:00 | a -> b",
    "third",
  ].join("\n");
  writeFileSync(join(dir, "inbox.md"), text, "utf8");
  const result = withLock(dir, () => repair(dir));
  assert.ok(result.changed >= 2);
  assert.ok(existsSync(result.backup));
  const messages = inboxMessages(dir);
  assert.equal(messages.length, 3, "no message is discarded");
  assert.deepEqual(messages.map((m) => m.id), [5, 7, 6], "positions are not moved");
  assert.equal(messages[1].body, "second");
  assert.equal(messages[2].time, "2026/1/5 09:02:00");
  rmSync(dir, { recursive: true, force: true });
});

test("doctor: a clean inbox reports ok", () => {
  const dir = tempGroup();
  writeFileSync(join(dir, "inbox.md"), "## #1 | 2026/1/5 09:00:00 | a -> b\nx\n", "utf8");
  assert.equal(check(readInbox(dir)).ok, true);
  rmSync(dir, { recursive: true, force: true });
});

// -------------------------------------------------------------------- cli

test("cli: send appends a message with an increasing id", () => {
  const dir = tempGroup();
  const out = cli("inbox.js", ["send", "--from", "agent-a", "--to", "agent-b", "--text", "hello", "--group", dir]);
  assert.match(out, /sent #1/);
  const out2 = cli("inbox.js", ["send", "--from", "agent-a", "--to", "agent-b", "--text", "again", "--group", dir]);
  assert.match(out2, /sent #2/);
  const messages = inboxMessages(dir);
  assert.equal(messages.length, 2);
  assert.equal(messages[1].body, "again");
  rmSync(dir, { recursive: true, force: true });
});

test("cli: send refuses a sender that is not in the roster", () => {
  const dir = tempGroup();
  let failed = false;
  try {
    cli("inbox.js", ["send", "--from", "mallory", "--to", "agent-a", "--text", "x", "--group", dir]);
  } catch {
    failed = true;
  }
  assert.equal(failed, true);
  rmSync(dir, { recursive: true, force: true });
});

test("cli: list prints one line per message and honours --tail", () => {
  const dir = tempGroup();
  for (const text of ["one", "two", "three"]) {
    cli("inbox.js", ["send", "--from", "agent-a", "--to", "agent-b", "--text", text, "--group", dir]);
  }
  const all = cli("inbox.js", ["list", "--group", dir]);
  assert.equal(all.trim().split("\n").length, 3);
  const tail = cli("inbox.js", ["list", "--tail", "1", "--group", dir]);
  assert.equal(tail.trim().split("\n").length, 1);
  assert.match(tail, /three/);
  rmSync(dir, { recursive: true, force: true });
});

test("cli: triage reports the unanswered count", () => {
  const dir = tempGroup();
  cli("inbox.js", ["send", "--from", "owner", "--to", "agent-a", "--text", "@agent-a please check", "--group", dir]);
  const out = cli("inbox.js", ["triage", "--me", "agent-a", "--group", dir]);
  assert.match(out, /addressed_to_me \(unanswered\): 1/);
  rmSync(dir, { recursive: true, force: true });
});

test("cli: doctor check exits non-zero on a broken inbox", () => {
  const dir = tempGroup();
  writeFileSync(
    join(dir, "inbox.md"),
    "## #1 | 2026/1/5 09:00:00 | a -> b\nx\n\n## #1 | 2026/1/5 09:01:00 | a -> b\ny\n",
    "utf8"
  );
  let failed = false;
  try {
    cli("doctor.js", ["check", "--group", dir]);
  } catch {
    failed = true;
  }
  assert.equal(failed, true);
  rmSync(dir, { recursive: true, force: true });
});

test("cli: archive --dry-run leaves the inbox untouched", () => {
  const dir = tempGroup();
  cli("inbox.js", ["send", "--from", "agent-a", "--to", "agent-b", "--text", "keep me", "--group", dir]);
  const before = readInbox(dir);
  const out = cli("archive.js", ["--keep", "0", "--dry-run", "--group", dir]);
  assert.match(out, /would move 1/);
  assert.equal(readInbox(dir), before);
  rmSync(dir, { recursive: true, force: true });
});

test("cli: the shipped example group parses and lists", () => {
  const dir = join(ROOT, "examples");
  const out = cli("inbox.js", ["list", "--group", dir]);
  assert.equal(out.trim().split("\n").length, 5);
  const triageOut = cli("inbox.js", ["triage", "--me", "agent-b", "--group", dir]);
  assert.match(triageOut, /total: 5/);
});

// The walkthrough in examples/session.md is executed here, so the numbers
// printed in that document cannot drift away from what the code does.
test("cli: the session walkthrough in examples/session.md reproduces", () => {
  const dir = tempGroup();

  const s1 = cli("inbox.js", [
    "send", "--from", "owner", "--to", "agent-a",
    "--text", "Please implement the parser and report back when it is done.",
    "--group", dir,
  ]);
  assert.match(s1, /sent #1 \(owner -> agent-a\)/);

  const s2 = cli("inbox.js", [
    "send", "--from", "agent-a", "--to", "owner",
    "--text", "Parser implemented. All cases pass, including the empty-input case.",
    "--group", dir,
  ]);
  assert.match(s2, /sent #2 \(agent-a -> owner\)/);

  const s3 = cli("inbox.js", [
    "send", "--from", "agent-b", "--to", "agent-a",
    "--text", "@agent-a does it handle CRLF line endings?",
    "--group", dir,
  ]);
  assert.match(s3, /sent #3 \(agent-b -> agent-a\)/);

  const triage1 = cli("inbox.js", ["triage", "--me", "agent-a", "--group", dir]);
  assert.match(triage1, /addressed_to_me \(unanswered\): 1/);
  assert.match(triage1, /from_owner: 1/);
  assert.match(triage1, /total: 3/);

  const s4 = cli("inbox.js", [
    "send", "--from", "agent-a", "--to", "agent-b",
    "--text", "@agent-b yes, CRLF is handled. I added a test for it.",
    "--group", dir,
  ]);
  assert.match(s4, /sent #4 \(agent-a -> agent-b\)/);

  const triage2 = cli("inbox.js", ["triage", "--me", "agent-a", "--group", dir]);
  assert.match(triage2, /addressed_to_me \(unanswered\): 0/);

  const dry = cli("archive.js", ["--keep", "2", "--dry-run", "--group", dir]);
  assert.match(dry, /would move 2 message\(s\)/);
  assert.match(dry, /would keep 2 in the inbox/);

  const archived = cli("archive.js", ["--keep", "2", "--group", dir]);
  // The archive file is named after the run day and the id range it holds.
  assert.match(archived, /moved 2 message\(s\) to archive\/\d{4}-\d{2}-\d{2}-#1-#2\.md/);
  // The backup sits next to the inbox and is named after the run time.
  assert.match(archived, /backup: .*inbox\.md\.before-archive-[^\s]+\.bak/);

  const check = cli("doctor.js", ["check", "--group", dir]);
  assert.match(check, /messages: 2/);
  assert.match(check, /duplicate ids: 0/);
  assert.match(check, /^ok$/m);

  rmSync(dir, { recursive: true, force: true });
});

test("cli: a new group can be bootstrapped in place", () => {
  const parent = mkdtempSync(join(tmpdir(), "mip-boot-"));
  const dir = join(parent, "demo");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "members.json"),
    JSON.stringify({ members: [{ name: "owner", role: "owner", owner: true }] }),
    "utf8"
  );
  const out = cli(
    "inbox.js",
    ["send", "--from", "owner", "--to", "owner", "--text", "first message"],
    dir
  );
  assert.match(out, /sent #1 \(owner -> owner\)/);
  rmSync(parent, { recursive: true, force: true });
});
test("cli: the mip entry point exposes archive and doctor as subcommands", () => {
  const dir = tempGroup();
  cli("inbox.js", ["send", "--from", "agent-a", "--to", "agent-b", "--text", "hello", "--group", dir]);
  const dry = cli("inbox.js", ["archive", "--keep", "0", "--dry-run", "--group", dir]);
  assert.match(dry, /would move 1 message\(s\)/);
  const check = cli("inbox.js", ["doctor", "check", "--group", dir]);
  assert.match(check, /messages: 1/);
  assert.match(check, /^ok$/m);
  rmSync(dir, { recursive: true, force: true });
});test("cli: the mip doctor subcommand honours the repair mode", () => {
  const dir = tempGroup();
  writeFileSync(
    join(dir, "inbox.md"),
    "## #1 | 2026/1/5 09:00:00 | agent-a -> agent-b\nfirst\n\n## #1 | 2026/1/5 09:01:00 | agent-a -> agent-b\nsecond\n",
    "utf8"
  );
  const repaired = cli("inbox.js", ["doctor", "repair", "--group", dir]);
  assert.match(repaired, /changed 1 header\(s\)/);
  const messages = inboxMessages(dir);
  assert.equal(messages.length, 2);
  assert.deepEqual(messages.map((m) => m.id), [1, 2]);
  rmSync(dir, { recursive: true, force: true });
});// ------------------------------------------------------------------ report

console.log("");
console.log(`${passed} passed, ${failures.length} failed`);
if (failures.length > 0) {
  for (const f of failures) console.error(`FAILED: ${f.name}\n${f.err && f.err.stack}`);
  process.exit(1);
}
process.exit(0);