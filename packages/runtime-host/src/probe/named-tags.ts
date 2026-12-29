/** The tags that the selectors of a line name; undefined when something else may look at every tag. */
export function namedTags(source: string): ReadonlySet<string> | undefined {
  if (/predicate|nbt=|Tags|tag=!?[,\]]/.test(source)) return undefined;
  return new Set([...source.matchAll(/tag=\s*!?\s*"?([^,\]\s"]+)/g)].map(match => match[1]!));
}
