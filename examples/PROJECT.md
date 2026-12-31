# Example project status file

> A project status file gives a fresh agent the current state in one read:
> what the project is, who owns it, what is done, what is verified, and what
> the next gate is. Keep it short and factual.

| Field | Value |
|---|---|
| Project ID | example-001 |
| Owner | owner |
| Status | in progress |
| Evidence | parser implemented, 5 cases pass |
| Last verified | 2026/1/5 09:12 |
| Next gate | review the commit |
| Review date | 2026/1/7 |

## Why this file exists

An agent that joins mid-task has no memory of the previous session. This file
is the handover: read it first, then read the tail of the inbox for detail.

Keep exactly one next gate. If two gates are listed, nobody knows which one
comes first.