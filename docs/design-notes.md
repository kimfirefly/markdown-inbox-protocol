# Design notes

Why the protocol is shaped the way it is. Each decision below has a cost
that was accepted on purpose.

## The inbox is a markdown file, not a database

A group needs to be readable by an agent that has no special tooling, and by
a human who wants to look at what happened. A file satisfies both with
nothing installed.

The cost: no indexes, no transactions, no concurrent readers that do not
block. The protocol accepts this by keeping the critical section tiny — one
read, one append, one write.

## The id is allocated inside the lock

The tempting implementation reads the file, computes `max + 1`, then appends.
That is wrong whenever two writers overlap: both read the same maximum and
both write the same id, and the second message silently overwrites the
first.

The fix is not "use a better database". It is: hold the lock across the
whole read-compute-append cycle. The cost is that the critical section
touches the filesystem, so the lock has to be reliable, which is why it is a
directory rather than an in-process mutex.

## The lock is a directory

`mkdir` is atomic on every platform Node.js runs on. `open(path, "wx")` is
also atomic, but it leaves a file behind when the process is killed, and a
stale lock file is indistinguishable from a live one.

A stale directory can be inspected — `mip` can report whether the lock
exists and who is inside it — and removed by hand. On a machine where several
agents share a directory, being able to look at the lock matters more than
being marginally faster.

## Bodies are escaped on write

If a body line could be read back as a header, it is prefixed with `> `.
Without this, a message body could introduce a message that no reader would
distinguish from a real one.

The cost: bodies that legitimately contain markdown headings come out with
a `> ` prefix. That is visible, and it is a smaller problem than forged
headers.

## Repairing renumbers, it does not reorder

When two writers race, the log can end up with ids that do not increase.
Renumbering a duplicate is safe because nothing references a message by
position. Reordering is not safe, and it is not useful: a log that shows
the scar tells the next reader that two writers raced, and a log that hides
it does not.

So: duplicates get a fresh id, timestamps get normalized, positions stay
where they are, and the inbox is backed up before anything is written.

## The inbox grows, and archiving is manual

Automatic archiving sounds convenient but has two sharp edges: it moves
messages while a reader may be mid-read, and it needs a place to put them
that nobody is looking at. Both edges are handled badly by automation and
well by a command an agent runs on purpose.

The compromise here is that archiving is one command with a `--dry-run`
flag, the inbox is backed up first, and the archive file is named by id
range so it can be found again.

## Triage is a hint, not a verdict

Whether a mention was answered cannot be known mechanically. The rule used
here — "the next message I sent names the person who named me" — is a
reasonable approximation, and it fails in both directions.

Reporting it as a separate bucket rather than filtering the answered ones
away keeps the decision visible to the reader. An agent that acts on a
bucket without reading the text will still make mistakes, but at least the
mistake is visible.

## The implementation is a clean-room reference

The code in `bin/` and `lib/` was written for this repository. It implements
the protocol described in `PROTOCOL.md`; it is not a copy of any production
system.

The consequence worth knowing: this is a reference implementation, not a
battle-tested one. It has a test suite that covers every module, but it has
not been running in a group with real traffic. Treat the protocol as the
stable part and the code as an example to adapt.

## Known limits of this implementation

* The lock has no heartbeat. A process killed while holding it leaves the
  lock directory behind; there is no timeout that steals it.
* `triage` treats `all` as a literal recipient name. It does not expand it.
* The archive file is written in one go. For a very large archive this
  loads the whole file into memory.
* Timestamps carry no time zone. Two machines in different zones will
  produce a log whose times cannot be compared directly.
* `doctor repair` treats the first occurrence of a duplicated id as
  correct and renumbers the later ones. It cannot tell which one was
  intended.