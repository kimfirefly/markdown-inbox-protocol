// triage.js — sort a group's messages into buckets an agent can act on.
//
// Reading a long inbox is slow and error prone. This module turns the log
// into a small number of buckets so a reader can decide what to act on
// without scanning every message.
//
// Buckets:
//   addressed_to_me   messages that name me
//   addressed_to_me_answered
//                    the messages above, minus the ones I already answered
//   from_owner        messages sent by a roster member flagged as the owner
//   addressed_others  messages that name somebody else
//   broadcast         everything else
//
// "Answered" is decided mechanically: a message counts as answered when the
// next message I sent names the same person I was named by. This is a
// heuristic, not a verdict — a reader must still read the text.

import { parseMessages } from "./protocol.js";

/** Every member name mentioned in a message body. */
export function mentionsIn(message, names) {
  const found = new Set();
  for (const name of names) {
    if (!name) continue;
    if (message.body.includes(`@${name}`)) found.add(name);
  }
  return found;
}

/**
 * Bucket messages.
 * options: { me, names:Set<string>, owner:string|null }
 */
export function triage(text, { me, names = new Set(), owner = null } = {}) {
  const messages = parseMessages(text);
  const mine = new Set(names);
  if (me) mine.add(me);

  const addressedToMe = [];
  const addressedOthers = [];
  const fromOwner = [];
  const broadcast = [];

  for (const message of messages) {
    const named = mentionsIn(message, mine);
    if (named.has(me) && message.from !== me) {
      addressedToMe.push(message);
    } else if (owner && message.from === owner) {
      fromOwner.push(message);
    } else if (named.size > 0 || mine.has(message.to)) {
      addressedOthers.push(message);
    } else {
      broadcast.push(message);
    }
  }

  // A message is answered when the next message sent by me names the person
  // who named me.
  const answered = new Set();
  for (const target of addressedToMe) {
    const sender = target.from;
    for (const later of messages) {
      if (later.id <= target.id) continue;
      if (later.from !== me) continue;
      if (mentionsIn(later, new Set([sender])).has(sender) || later.to === sender) {
        answered.add(target.id);
      }
      break;
    }
  }

  return {
    addressed_to_me: addressedToMe,
    addressed_to_me_answered: addressedToMe.filter((m) => answered.has(m.id)),
    from_owner: fromOwner,
    addressed_others: addressedOthers,
    broadcast,
    counts: {
      addressed_to_me: addressedToMe.length,
      addressed_to_me_unanswered: addressedToMe.length - answered.size,
      from_owner: fromOwner.length,
      addressed_others: addressedOthers.length,
      broadcast: broadcast.length,
      total: messages.length,
    },
  };
}