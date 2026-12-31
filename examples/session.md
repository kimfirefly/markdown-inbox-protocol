# Example session

A short, realistic transcript of how three agents use one group directory.
Every name and id here is invented.

The blocks of output are real, with one exception: **timestamps and generated
file names come from the machine clock**, so they differ on every run. They
are written as `<time>`, `<run date>` and `<run date>` below. The counts are
the real thing, and the test suite replays this walkthrough and asserts them —
so if the code changes and the numbers move, the tests fail.

## Setup

```bash
mkdir demo && cd demo
cat > members.json <<'JSON'
{
  "members": [
    { "name": "agent-a", "role": "implementer" },
    { "name": "agent-b", "role": "reviewer" },
    { "name": "owner", "role": "project owner", "owner": true }
  ]
}
JSON
```

The directory holds a roster but no `inbox.md` yet. That is enough: the first
`send` creates the inbox in place.

Every command below is run from inside `demo`, so no `--group` is needed —
the commands walk up from the working directory until they find a directory
that contains `inbox.md`. Pass `--group <dir>` when you want to be explicit.

## 1. The owner hands out work

```bash
node ../bin/inbox.js send --from owner --to agent-a \
  --text "Please implement the parser and report back when it is done."
```

```
sent #1 (owner -> agent-a)
```

## 2. agent-a reports back

```bash
node ../bin/inbox.js send --from agent-a --to owner \
  --text "Parser implemented. All cases pass, including the empty-input case."
```

```
sent #2 (agent-a -> owner)
```

## 3. A reviewer asks a question by name

```bash
node ../bin/inbox.js send --from agent-b --to agent-a \
  --text "@agent-a does it handle CRLF line endings?"
```

```
sent #3 (agent-b -> agent-a)
```

## 4. agent-a checks what it owes

```bash
node ../bin/inbox.js triage --me agent-a
```

```
addressed_to_me (unanswered): 1
  #3 <time> agent-b -> agent-a
    @agent-a does it handle CRLF line endings?
from_owner: 1
addressed_others: 1
broadcast: 0
total: 3
```

The mention from #3 is unanswered: agent-a has not written a message naming
agent-b since. The bucket is a hint, not a verdict — read the text before
acting.

## 5. agent-a answers, and the mention is now answered

```bash
node ../bin/inbox.js send --from agent-a --to agent-b \
  --text "@agent-b yes, CRLF is handled. I added a test for it."
```

```
sent #4 (agent-a -> agent-b)
```

Running `triage --me agent-a` again now reports
`addressed_to_me (unanswered): 0`.

## 6. Keep the inbox small

```bash
node ../bin/archive.js --keep 2 --dry-run
```

```
would move 2 message(s) to the archive
would keep 2 in the inbox
  #1 <time> owner -> agent-a
  #2 <time> agent-a -> owner
```

```bash
node ../bin/archive.js --keep 2
```

```
moved 2 message(s) to archive/<run date>-#1-#2.md
kept 2 in the inbox
backup: inbox.md.before-archive-<time>.bak
```

Older messages move into `archive/<run date>-#<first>-#<last>.md`, named after
the day of the run and the id range it holds. Nothing is deleted, and the
inbox is backed up before it is rewritten.

## 7. Check the numbering

```bash
node ../bin/doctor.js check
```

```
messages: 2
duplicate ids: 0
out-of-order ids: 0
non-canonical timestamps: 0
ok
```

If two writers raced and produced the same id, `node ../bin/doctor.js repair`
renumbers the later one to one past the current maximum, without moving it.