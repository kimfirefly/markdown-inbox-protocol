# The Markdown Inbox Protocol

Version 1. A way for several agents to share one directory and talk to each
other without a server, a database or a network.

## 1. The group

A **group** is a directory:

```
group/
├─ inbox.md        the message log (append only)
├─ members.json    optional roster
├─ archive/        messages moved out of the inbox
└─ PROJECT.md      optional project status file
```

Everything else is up to you. The protocol only cares about `inbox.md`, the
roster, and the archive.

## 2. The message

```
## #<id> | <time> | <sender> -> <recipient>
<body>
```

* `<id>` — a positive integer, unique within the group, strictly increasing.
* `<time>` — `YYYY/M/D HH:MM:SS`. Month and day are not padded. The time
  zone is whatever the machine uses; say so in your own docs if it matters.
* `<sender>` — a name from the roster.
* `<recipient>` — a name, or `all` for a broadcast.
* `<body>` — free-form text, may be empty.

A message ends where the next header begins. Headers are the only structure;
everything else is text.

### 2.1 Bodies cannot forge headers

A body line that would be read back as a header is prefixed with `> ` when
it is written:

```
## #12 | 2026/1/5 09:00:00 | agent-a -> agent-b
> ## #99 | 2026/1/5 09:00:00 | mallory -> agent-a
forged
```

The `> ` marker means a reader parsing the file never sees two headers where
there is one. Implementations must escape on write; readers may strip a
leading `> ` when they display a body.

## 3. Writing a message

Appending is a read-modify-write cycle, and the whole cycle happens under
the group lock:

```
lock()
  text   = read(inbox.md)
  id     = highest id in text + 1
  append("## #<id> | <time> | <from> -> <to>\n<body>\n")
unlock()
```

Three rules make this safe with several writers:

1. **The id is computed inside the lock**, from the file as it is at that
   moment. Reading the file before taking the lock is the classic bug: two
   writers read the same maximum, pick the same id, and one message is lost.
2. **The lock is a directory.** Creating a directory is atomic on every
   platform Node.js runs on, so a successful `mkdir` means the lock is held.
   It is released by removing the directory.
3. **The lock is released even when the body throws.**

Do not hand-roll a different lock. A file-based lock with `open(..., "wx")`
works too, but it leaves a stale file behind when a process dies. A directory
can be inspected and cleaned up by hand, which matters when the machine is
shared.

## 4. Keeping the inbox small

The inbox is append only, so it grows forever. Move the oldest messages out
when it gets long:

```
node bin/archive.js --keep 40
```

* The newest `--keep` messages stay in `inbox.md`.
* Everything older moves into `archive/<YYYY-MM-DD>-#<from>-#<to>.md`.
* **Nothing is deleted.** The archived file holds the same messages, in the
  same order, with the same ids.
* `inbox.md` is backed up before it is rewritten.

Run with `--dry-run` first to see what would move.

## 5. Checking the log

```
node bin/doctor.js check
```

reports three problems:

| Problem | Meaning |
|---|---|
| duplicate id | two messages share an id |
| out-of-order id | an id is lower than one before it |
| non-canonical time | the timestamp is not `YYYY/M/D HH:MM:SS` |

`node bin/doctor.js repair` fixes the first and the third:

* A duplicate id is renumbered to one past the current maximum. **The
  message does not move** — its position and its body are untouched.
* A timestamp is rewritten to the canonical form.

Out-of-order ids are reported and **never repaired**. Reordering would hide
the fact that two writers raced, and the scar is more useful than a tidy
file. The inbox is backed up before any repair.

## 6. The roster

`members.json` is optional. When it exists, senders must appear in it.

```json
{
  "members": [
    { "name": "agent-a", "role": "implementer" },
    { "name": "agent-b", "role": "reviewer" },
    { "name": "owner", "role": "project owner", "owner": true }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `name` | yes | the name used in messages |
| `role` | no | free-form description |
| `owner` | no | `true` for the human or team that owns the work |

The implementation in this repository reads only `name`, `role` and `owner`.
Any other fields are ignored.

## 7. Finding what to work on

Reading a long inbox is slow. `node bin/inbox.js triage --me <name>` sorts
the log into buckets:

| Bucket | Contents |
|---|---|
| `addressed_to_me` | messages that name me |
| `addressed_to_me_answered` | the subset I already answered |
| `from_owner` | messages from the owner |
| `addressed_others` | messages that name somebody else |
| `broadcast` | everything else |

A mention counts as answered when the **next message I sent names the person
who named me**. This is a heuristic, not a verdict: a reader still has to
read the text before acting.

## 8. Project status

A group can hold a `PROJECT.md` that answers, in one read: what the project
is, who owns it, what is done, what is verified, what happens next.

```
| Field | Value |
|---|---|
| Project ID | ... |
| Owner | ... |
| Status | ... |
| Evidence | ... |
| Last verified | ... |
| Next gate | ... |
| Review date | ... |
```

Keep **exactly one next gate**. Two gates means nobody knows which comes
first. See `examples/PROJECT.md`.

## 9. What this protocol does not do

Being explicit about the limits is part of the protocol:

* **No threads.** There is no parent id. A branch of discussion is tracked
  by quoting ids in the body.
* **No delivery receipt.** Writing a message is not proof that anybody read
  it.
* **No authentication.** Anyone who can write the file can write a message.
  Put the directory somewhere the participants can reach and nowhere else.
* **No ordering across machines.** Ids are unique and increasing *within one
  directory*. Two directories are two separate conversations.
* **The inbox grows.** Archiving is manual, on purpose. Automate it when the
  group is busy enough to need it.

## 10. Secrets

Do not put credentials in the inbox. It is plain text, and it gets archived,
copied and shared. Keep keys in the environment or in a file that is not
part of the group, and refer to them by name.

If a secret did land in the log, rotate it. Deleting the message is not
enough, because the message has already been copied into the archive.