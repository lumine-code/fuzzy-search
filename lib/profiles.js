"use strict";

const { prepare, at } = require("./text");

// Work in prepared code points so that both scores and highlights use the
// matcher's folding rules. Most paths already have a folded ASCII string.
function stringOf(text) {
  return typeof text.folded === "string"
    ? text.folded
    : Array.from(text.folded, (c) => String.fromCodePoint(c)).join("");
}

function highlight(text, from, to, positions) {
  if (!positions) return;
  const value = stringOf(text);
  let i = 0,
    offset = 0;
  for (const ch of value) {
    if (offset >= to) break;
    if (offset >= from && !/\s/u.test(ch)) positions.push(i);
    offset += ch.length;
    i++;
  }
}

// A complete number must beat a partial number, even when the latter has
// a much shorter filename. Keep fuzzy hits available below literal hits.
function documentScore(query) {
  const match = /^((?:.*?[^\d])?\d+(?:-\d+)+)(?:\s+(.+))?$/u.exec(query);
  const number = match?.[1] ?? query;
  const suffix = match?.[2];
  return (value, start) => {
    const at = value.indexOf(number, start);
    if (at < 0 || (at > start && /[\p{L}\d]/u.test(value[at - 1]))) return 0;
    const end = at + number.length;
    if (/[\p{L}\d]/u.test(value[end] ?? "") || /^-\d/.test(value.slice(end))) return 0;
    if (at === start && (end === value.length || value[end] === ".") && !suffix) return 1;
    const leading = at === start || /^(?:\[[^\]]+\]\s*)+$/u.test(value.slice(start, at));
    if (!leading) return 0.62;
    const rest = value.slice(end).trimStart();
    if (suffix) {
      if (rest.startsWith(suffix) || rest.split(/[\s.]+/u).includes(suffix)) return 0.96;
      return 0.72;
    }
    // A dated title is more informative than a bare revision code. Only
    // prefer it after a complete structured identifier, never for a prefix.
    return match && /^\d{4}-\d\d(?:\.\d+)?\s+\p{L}{4,}/u.test(rest) ? 0.96 : 0.82;
  };
}

function pathAdjustment(query) {
  const numbered = /\d/.test(query) ? documentScore(query) : null;
  return (text, raw) => {
    const start = text.pathBase + 1;
    if (
      !numbered &&
      ((text.codes.length - start < query.length && text.ascii) ||
        at(text.folded, start) !== query.codePointAt(0))
    )
      return raw;
    const value = stringOf(text);
    const base = text.ascii ? start : Math.max(value.lastIndexOf("/"), value.lastIndexOf("\\")) + 1;
    if (value.startsWith(query, base)) {
      const end = base + query.length;
      if (end === value.length) return 1;
      if (value[end] === "." && value.indexOf(".", end + 1) < 0) return 0.99;
    }
    if (!numbered) return raw;
    const priority = numbered(value, base);
    return priority ? priority + (1 - priority) * raw * 0.25 : raw * 0.6;
  };
}

function commandScorer(query, score) {
  const words = query.split(/\s+/u);
  const compact = words.join("");
  const wordsByLength = [...words].sort((a, b) => b.length - a.length);
  const initials = /^[\p{L}\d]{2,12}$/u.test(query);
  const unordered = words.length > 1 && words.length <= 12 && !query.includes(":");
  return (text, positions) => {
    const value = stringOf(text);
    const colon = value.indexOf(": ");
    const start = colon < 0 ? 0 : colon + 2;
    const action = value.slice(start);
    if (value === query || action === query) {
      highlight(text, value === query ? 0 : start, value.length, positions);
      return value === query ? 1 : 0.99;
    }
    if (initials) {
      let i = 0;
      const hits = [];
      for (const word of action.matchAll(/[\p{L}\d]+/gu)) {
        if (word[0][0] !== compact[i++]) {
          i = -1;
          break;
        }
        hits.push(start + word.index);
      }
      if (i === compact.length) {
        if (positions) for (const hit of hits) highlight(text, hit, hit + 1, positions);
        return 0.94;
      }
    }
    if (unordered) {
      // Consume each word at most once. Longer prefixes claim their word
      // before a shorter prefix can take it. Emit offsets in display order.
      const tokens = Array.from(value.matchAll(/[^\s:]+/gu));
      const hits = [];
      for (const word of wordsByLength) {
        const index = tokens.findIndex((token) => token && token[0].startsWith(word));
        if (index < 0) break;
        hits.push([tokens[index].index, word.length]);
        tokens[index] = null;
      }
      if (hits.length === words.length) {
        if (positions)
          for (const [at, n] of hits.sort((a, b) => a[0] - b[0]))
            highlight(text, at, at + n, positions);
        return 0.8 + 0.1 * (compact.length / value.length);
      }
    }
    return score(text, positions) * 0.75;
  };
}

module.exports = function profileScorer({
  command,
  path,
  query,
  ignoreDiacritics,
  score,
  fz,
  hasPrimary,
}) {
  const folded = stringOf(prepare(query, ignoreDiacritics)).trim().replace(/\s+/gu, " ");
  const adjust = path ? pathAdjustment(folded) : null;
  // Leave the hot Command-T scan unchanged for misses. Only inspect the
  // basename after the original scorer has found a match.
  if (adjust && !fz && !hasPrimary) return { adjustPath: adjust };
  const base = fz
    ? (text, positions) => {
        const raw = score(text);
        if (positions && raw) for (const index of fz.indexes(text)) positions.push(index);
        return Math.min(1, raw / fz.ceiling);
      }
    : score;

  const rank = command
    ? commandScorer(folded, base)
    : adjust
      ? (text, positions) => {
          const raw = base(text, positions);
          return raw && adjust(text, raw);
        }
      : base;
  if (!fz && !hasPrimary) return { rank };
  const ceiling = fz?.ceiling ?? 1;
  return {
    rank(text, positions) {
      if (!text.primary) return rank(text, positions) * ceiling;
      const primary = text.primary;
      if (stringOf(primary) === folded) {
        highlight(primary, 0, primary.value.length, positions);
        return ceiling;
      }
      const result = rank(primary, positions);
      if (result > 0) return (0.25 + 0.74 * result) * ceiling;
      return base(text, positions) * 0.24 * ceiling;
    },
  };
};
