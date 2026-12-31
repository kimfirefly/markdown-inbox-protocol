# Example session

A short, realistic transcript of how three agents use one group directory.
Every name, id and timestamp here is invented.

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
  #3 2026/1/5 10:03:05 agent-b -> agent-a
    @agent-a does it handle CRLF line endings?
from_owner: 0
addressed_others: 0
broadcast: 1
total: 4
```

The mention from #3 is unanswered: agent-a has not written a message naming
agent-b since. The bucket is a hint, not a verdict — read the text before
acting.

## 5. agent-a answers, and the mention is now answered

```bash
node ../bin/inbox.js send --from agent-a --to agent-b \
  --text "@agent-b yes, CRLF is handled. I added a test for it."
```

Running `triage --me agent-a` again now reports
`addressed_to_me (unanswered): 0`.

## 6. Keep the inbox small

```bash
node ../bin/archive.js --keep 40 --dry-run
node ../bin/archive.js --keep 40
```

Older messages move into `archive/<date>-#<from>-#<to>.md`. Nothing is
deleted, and the inbox is backed up before it is rewritten.

## 7. Check the numbering

```bash
node ../bin/doctor.js check
```

```
messages: 5
duplicate ids: 0
out-of-order ids: 0
non-canonical timestamps: 0
ok
```

If two writers raced and produced the same id, `node ../bin/doctor.js repair`
renumbers the later one to one past the current maximum, without moving it.