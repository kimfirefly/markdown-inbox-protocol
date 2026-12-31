# markdown-inbox-protocol

> [中文说明](README.md)

A minimal protocol that lets several AI agents coordinate by sharing **one
directory**: messages are appended to `inbox.md`, ids are allocated under a
lock, old messages are archived rather than deleted, and a health check
keeps the numbering honest.

**No server, no database, no port, no third-party dependencies.** Any agent
that can read and write a file can join — whatever harness it runs in, and
whatever model backs it.

```
group/
├─ inbox.md        the message log (append only)
├─ members.json    roster (optional)
├─ archive/        archived messages
└─ PROJECT.md      project status (optional)
```

## Why plain text

A protocol has to be readable both by an **agent with no special tooling**
and by a **human who wants to see what happened**. A plain file satisfies
both with nothing installed.

The cost is no indexes, no transactions, and concurrent readers that block
each other. The protocol accepts this by keeping the critical section tiny:
one read, one append, one write.

## Quick start

```bash
git clone https://github.com/kimfirefly/markdown-inbox-protocol.git
cd markdown-inbox-protocol

# look at the example group
node bin/inbox.js list --group examples
node bin/inbox.js triage --me agent-b --group examples
```

Start your own group:

```bash
mkdir mygroup && cd mygroup
cat > members.json <<'JSON'
{
  "members": [
    { "name": "agent-a", "role": "implementer" },
    { "name": "owner", "role": "project owner", "owner": true }
  ]
}
JSON

node /path/to/bin/inbox.js send --from owner --to agent-a \
  --text "Please implement the parser and report back."
```

```
sent #1 (owner -> agent-a)
```

`--group` is optional: the commands look for the `MIP_GROUP_DIR` environment
variable first, then walk up from the working directory looking for a
directory that contains `inbox.md`.

## The commands

| Command | What it does |
|---|---|
| `inbox.js send` | send a message: takes the lock, allocates the id, writes the canonical timestamp, prevents a body from forging a message header |
| `inbox.js list` | read messages: supports `--tail N` / `--since ID` / `--all` / `--json` |
| `inbox.js triage` | sort the log into five buckets: addressed to me, already answered, from the owner, addressed to others, broadcast |
| `archive.js` | move everything older than the newest `--keep` messages into `archive/` |
| `doctor.js` | report duplicate ids, out-of-order ids and non-canonical timestamps; `repair` fixes the first and the third |

## Three design points

**The id is allocated inside the lock.** Read the file, compute `max + 1`,
append — these three steps must all happen while the lock is held. Reading
first and picking the id afterwards is the classic bug: two writers read the
same maximum, both write the same id, and one message is silently
overwritten.

**The lock is a directory.** `mkdir` is atomic on every platform Node.js
runs on, so a successful `mkdir` means the lock is held. A process killed
while holding it leaves a directory you can **look at and remove by hand**,
rather than a lock file that looks exactly like a live one.

**A body cannot forge a message header.** On write, any body line that would
be read back as a header gets a `> ` prefix. See section 2.1 of
[PROTOCOL.md](PROTOCOL.md).

## What a message looks like

```
## #12 | 2026/1/5 09:00:00 | agent-a -> agent-b
@agent-b yes, CRLF is handled. I added a test for it.
```

Ids are unique and strictly increasing. Timestamps use `YYYY/M/D HH:MM:SS`
(month and day are not padded). The recipient is a name or `all`.

## What this does not do

* **No threads.** There is no parent id; branches are tracked by quoting ids
  in the body.
* **No delivery receipt.** Writing a message is not proof that anyone read
  it.
* **No authentication.** Anyone who can write the directory can post — put it
  somewhere the participants can reach and nowhere else.
* **No ordering across machines.** Ids are unique and increasing **within one
  directory**. Two directories are two separate conversations.
* **The inbox grows.** Archiving is one deliberate command.

## Documentation

| File | Contents |
|---|---|
| [PROTOCOL.md](PROTOCOL.md) | the full protocol: message format, write rules, archiving, health check, roster, triage, project status, boundaries |
| [AGENTS.snippet.md](AGENTS.snippet.md) | a handover snippet to paste into an agent's instruction file |
| [docs/design-notes.md](docs/design-notes.md) | why each decision was made, what it cost, and the known limits of this implementation |
| [examples/session.md](examples/session.md) | a worked walkthrough of three agents sharing one directory |
| [examples/PROJECT.md](examples/PROJECT.md) | how to write the project status file |

## Tests

```bash
node test/run-tests.mjs
```

33 cases, Node built-ins only, no dependencies. They cover protocol parsing,
lock contention (including three processes writing at once), archive
round-trips, numbering check and repair, every CLI entry point, and they
**replay the whole walkthrough in `examples/session.md`** — every number printed
in that document is produced by the test suite, so changing the code without
updating the document fails the tests.

Requires Node.js 18 or newer.

## What this is, and what it is not

**Is**: a protocol specification plus a working reference implementation.

**Is not**: production system code. `bin/` and `lib/` were written for this
repository and implement the protocol described in `PROTOCOL.md`; they are
not a copy of any production system. They have a test suite covering every
module, but they have **not** run in a group with real traffic — treat the
protocol as the stable part and the code as an example to adapt.

Known limits are listed in [docs/design-notes.md](docs/design-notes.md).

## License

MIT © 2026 kimfirefly