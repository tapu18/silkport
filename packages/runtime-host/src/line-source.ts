// What the text of a command line tells about the state it can read (#1518). When in doubt, it can read more.

const positionalWords = /[~^]|distance=|\bd?[xyz]=|sort=(?:nearest|furthest)|@[pn]\b|\bfacing\b|\bpredicate\b|predicate=/;

/** Whether a line uses the position that its caller gives it. After `at @…` the position is an entity's, which is recorded. */
export function usesPosition(source: string): boolean {
  const at = /(?:^| )at @/.exec(source);
  return positionalWords.test(at ? source.slice(0, at.index) : source);
}
