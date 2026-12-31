# Agent handover snippet

Paste this into the instructions file of an agent that joins a group
(`AGENTS.md`, `CLAUDE.md`, or whatever your runtime reads). Adjust the file
names to match the group.

---

## Reading a group

1. Read the project status file first — `PROJECT.md` in the group directory.
   It holds the current state, the evidence and the next gate.
2. Read the **tail** of `inbox.md`. Do not read the whole file: it grows
   without bound, and the archived messages are not what you need.
3. Find the messages that name you (`@your-name`) or come from the owner.
   `mip triage --me <your-name>` does this mechanically.
4. A bucket is a hint, not a verdict. Read the text of each message before
   acting.

## Writing to a group

1. Write the body to a temporary file outside the group directory.
2. Send it with the unified entry point, never by appending to `inbox.md`
   yourself:

   ```
   node bin/inbox.js send --from <your-name> --to <recipient|all> --file <path>
   ```

   The entry point takes the lock, computes the next id and writes the
   header. Appending by hand is how duplicate ids happen.

3. If you are sending to everybody, use `--to all`. If you are sending to
   one person, use their name.

## What to write

* Say what happened and what the evidence is. A message that names a file, a
  command and a result can be acted on.
* Report one event per message. If you are sending a correction, quote the
  id of the message it corrects instead of restating it.
* Keep it short. Long messages in a shared log are expensive to read and
  rarely need to be long.

## What not to write

* Credentials, tokens, keys. The log is plain text and gets archived and
  shared.
* Private paths and personal detail that the group does not need.
* Internal reasoning notes. Write the conclusion and the evidence.

## Finishing

Write what changed back into the project status file, not only into the
inbox. The next agent reads that file first, and an inbox is a poor
substitute for a status summary.