// protocol.js — message syntax, numbering rules and time formatting.
//
// A group is a directory. One file inside it, inbox.md, holds every message
// as plain text. Nothing here is specific to any operating system, agent
// runtime or vendor: the only requirement is a filesystem and Node.js.
//
// Message layout:
//
//   ## #<id> | <time> | <sender> -> <recipient>
//   <body lines...>
//
// Rules that this module implements:
//   R1  Every message has a unique, strictly increasing id.
//   R2  The header is the only thing that identifies a message; the body is
//       free-form text.
//   R3  A body line must never be able to look like a header. Lines that would
//       are prefixed with "> " on the way in.
//   R4  Time is written as YYYY/M/D HH:MM:SS (month and day are not padded).

export const MESSAGE_RE = /^## #(\d+) \| ([^|]*) \| (.+?) -> (.+)$/;
export const TIME_RE = /^(\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{2}:\d{2}:\d{2})$/;

// A body line that would be mistaken for a message header.
const FORGED_HEADER_RE = /^#{1,6}\s/;
const FORGED_HEADER_TIGHT_RE = /^#{2,}#\d+\s*\|/;

/** Format a Date as the canonical protocol timestamp. */
export function formatTime(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  return `${y}/${m}/${d} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Make a body safe to store: any line that could be read back as a message
 * header gets a "> " prefix, so a body can never forge a message.
 */
export function escapeBody(body) {
  return String(body)
    .split("\n")
    .map((line) => {
      if (FORGED_HEADER_RE.test(line) || FORGED_HEADER_TIGHT_RE.test(line)) return "> " + line;
      return line;
    })
    .join("\n")
    .trim();
}

/** Render one message as the text that is stored in the inbox. */
export function formatMessage({ id, time, from, to, body }) {
  return `## #${id} | ${time} | ${from} -> ${to}\n${body}\n`;
}

/**
 * Parse inbox text into messages, in file order.
 * Returns [{ id, time, from, to, body, raw }].
 */
export function parseMessages(text) {
  const messages = [];
  let current = null;
  // A group directory may live on a filesystem that rewrites line endings
  // (git checkout on Windows with core.autocrlf, for example). Strip the
  // carriage return so a header is still recognized.
  for (const raw of String(text).split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const match = MESSAGE_RE.exec(line);
    if (match) {
      if (current) messages.push(current);
      current = {
        id: Number(match[1]),
        time: match[2].trim(),
        from: match[3].trim(),
        to: match[4].trim(),
        body: "",
        raw: line,
      };
      continue;
    }
    if (current) current.body = current.body ? `${current.body}\n${line}` : line;
  }
  if (current) messages.push(current);
  return messages.map((m) => ({ ...m, body: m.body.replace(/\s+$/, "") }));
}

/** The id the next message must use: one past the highest id present. */
export function nextId(text) {
  let max = 0;
  for (const m of parseMessages(text)) if (m.id > max) max = m.id;
  return max + 1;
}

/** Normalize a timestamp to the canonical form, or null when it cannot be. */
export function normalizeTime(raw) {
  const value = String(raw).trim();
  const m = TIME_RE.exec(value);
  if (m) return `${m[1]}/${m[2]}/${m[3]} ${m[4]}`;
  // Accept ISO-like "YYYY-MM-DD HH:MM:SS" and convert it.
  const iso = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(value);
  if (iso) return `${iso[1]}/${Number(iso[2])}/${Number(iso[3])} ${iso[4]}`;
  return null;
}

/** True when the timestamp already uses the canonical form. */
export function isCanonicalTime(raw) {
  return TIME_RE.test(String(raw).trim());
}