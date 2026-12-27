/**
 * What BE reads as one word without quotes, measured on BDS 1.26.71.1 (#1764, docs/findings/11-…/1764-unquoted-names.md).
 * BE takes a number (`1`, `-1.5`), a range (`1..2`) and a `+` after the first character as other tokens, and the rest is a
 * syntax error. Java reads all of `0-9A-Za-z_-.+`. A few forms without a letter (`--`, `1-1`) would do without the quotes too.
 */
const bare = /^(?:\+(?!\.))?(?![\d.-]*\.\.)(?=.*[A-Za-z_])[A-Za-z0-9_.-]+$/;

/** A tag, objective, score holder or entity name as BE commands take it. */
export const quoteIfNeeded = (s: string): string => (bare.test(s) ? s : JSON.stringify(s));

/** An objective in `scores={…}`. BE reads the `-=` of `a-=1` as an operator. */
export const quoteScoreKey = (s: string): string => (s.endsWith("-") ? JSON.stringify(s) : quoteIfNeeded(s));
