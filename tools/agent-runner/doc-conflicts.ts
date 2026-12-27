import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Context } from './context.ts';
import type { PullRequest } from './policy.ts';
import { command, CommandError } from './process.ts';

/**
 * Hand-written documents seen conflicting only because two PRs added rows or paragraphs at the same place (#1731).
 * Code must stay out: its merged result needs a worker's judgement. So must generated documents
 * (docs/compatibility/), which are regenerated instead.
 */
export const appendOnlyDocs: readonly string[] = [
  'docs/README.md', 'docs/agent-runner.md', 'docs/command-versions.md', 'docs/scenarios.md',
];

const blank = (line: string | undefined) => line !== undefined && line.trim() === '';

/** What a run of added lines is made of; undefined if it cannot be told or mixes kinds. */
function kindOf(lines: string[]): string | undefined {
  if (!lines.length || lines.some(line => /^\s*(```|~~~)/.test(line))) return undefined;
  if (lines.every(line => line.startsWith('|'))) return 'table';
  // Items at the same depth, without continuation lines or numbers that would need renumbering.
  const item = /^ *[-*+] /.exec(lines[0]!)?.[0];
  if (item && lines.every(line => line.startsWith(item))) return `list ${item}`;
  // Whole blocks, separated from their neighbours by the blank line each side brings.
  if (blank(lines.at(-1)) && !blank(lines[0])) return 'blocks-before';
  if (blank(lines[0]) && !blank(lines.at(-1))) return 'blocks-after';
  return undefined;
}

/**
 * Resolves `git merge-file --diff3` output by keeping both sides, ours first. Returns undefined unless in every
 * conflict both sides only added lines, of the same kind and without a line in common: a changed or deleted line,
 * or the same addition written twice, needs a worker.
 */
export function keepBothAdditions(diff3: string): string | undefined {
  const result: string[] = [];
  const sides: { ours: string[]; base: string[]; theirs: string[] } = { ours: [], base: [], theirs: [] };
  let side: keyof typeof sides | undefined;
  for (const line of diff3.split('\n')) {
    const marker = /^(<{7}|\|{7}|={7}|>{7})(?: |$)/.exec(line)?.[1]?.[0];
    if (marker === '<' && side === undefined) { side = 'ours'; sides.ours = []; sides.base = []; sides.theirs = []; }
    else if (marker === '|' && side === 'ours') side = 'base';
    else if (marker === '=' && side === 'base') side = 'theirs';
    else if (marker === '>' && side === 'theirs') {
      const { ours, base, theirs } = sides;
      const kind = kindOf(ours);
      if (base.length || kind === undefined || kind !== kindOf(theirs)) return undefined;
      if (theirs.some(added => !blank(added) && ours.includes(added))) return undefined;
      result.push(...ours, ...theirs);
      side = undefined;
    }
    else if (marker) return undefined; // Unexpected order, or the document itself contains a marker.
    else if (side) sides[side].push(line);
    else result.push(line);
  }
  return side === undefined ? result.join('\n') : undefined;
}

export type DocConflictResult =
  /** Pushed a merge commit; the CI of the new head decides. */
  | { how: 'pushed'; files: string[] }
  /** The head already contains the base: GitHub has not recomputed the PR yet. */
  | { how: 'current' }
  | { how: 'worker'; reason: string };

/**
 * Merges the fetched base into a conflicting PR without a worker, if only `appendOnlyDocs` conflict and both sides
 * only added lines. Works in a temporary worktree, so the task's own worktree and its uncommitted work stay untouched.
 */
export async function resolveDocConflicts(pr: Pick<PullRequest, 'headRefName' | 'headRefOid'>, base: string,
  { root, signal }: Pick<Context, 'root' | 'signal'>, files: readonly string[] = appendOnlyDocs): Promise<DocConflictResult> {
  const git = (args: string[], cwd = root) => command('git', args, { cwd, signal });
  /** Runs git where exit code 1 is an answer, not an error. */
  const check = async (args: string[], cwd = root): Promise<boolean> => {
    try { await git(args, cwd); return true; }
    catch (error) { if (error instanceof CommandError && error.exitCode === 1) return false; throw error; }
  };
  await git(['fetch', '--no-tags', 'origin', base, pr.headRefName]);
  const baseSha = (await git(['rev-parse', `origin/${base}`])).trim();
  if ((await git(['rev-parse', `origin/${pr.headRefName}`])).trim() !== pr.headRefOid) return { how: 'worker', reason: 'PR の head が動いた' };
  if (await check(['merge-base', '--is-ancestor', baseSha, pr.headRefOid])) return { how: 'current' };
  const temporary = await mkdtemp(join(tmpdir(), 'je2be-doc-merge-'));
  const tree = join(temporary, 'tree');
  const at = (args: string[]) => git(args, tree);
  try {
    await git(['worktree', 'add', '--detach', tree, pr.headRefOid]);
    const clean = await check(['-c', 'rerere.enabled=false', 'merge', '--no-ff', '--no-commit', baseSha], tree);
    // Path → the stages it has: 1 base, 2 ours, 3 theirs.
    const stages = new Map<string, string[]>();
    for (const entry of (await at(['ls-files', '-u', '-z'])).split('\0').filter(Boolean)) {
      const [, stage, path] = /^\d+ [0-9a-f]+ (\d)\t([\s\S]+)$/.exec(entry)!;
      stages.set(path!, [...stages.get(path!) ?? [], stage!]);
    }
    if (!clean && !stages.size) return { how: 'worker', reason: 'base を取り込めない' };
    const others = [...stages.keys()].filter(path => !files.includes(path));
    if (others.length) return { how: 'worker', reason: `対象外のファイルが競合: ${others.join('、')}` };
    for (const [path, present] of stages) {
      if (present.join('') !== '123') return { how: 'worker', reason: `${path} の追加・削除が競合` };
      const sides = await Promise.all(['2', '1', '3'].map(async stage => {
        const file = join(temporary, stage);
        await writeFile(file, await at(['show', `:${stage}:${path}`]));
        return file;
      }));
      // `merge-file` exits with the number of conflicts, so write the result to the first file instead of stdout.
      await git(['merge-file', '--diff3', ...sides]).catch((error: unknown) => {
        if (!(error instanceof CommandError) || error.exitCode === null || error.exitCode > 127) throw error;
      });
      const merged = keepBothAdditions(await readFile(sides[0]!, 'utf8'));
      if (merged === undefined) return { how: 'worker', reason: `${path} の競合が行の追加だけではない` };
      await writeFile(join(tree, path), merged);
      await at(['add', '--', path]);
    }
    const resolved = [...stages.keys()];
    await at(['commit', '--no-verify', '-m', `origin/${base} を取り込む${resolved.length ? `（${resolved.join('、')} は両方の追加を残す）` : ''}`]);
    // Not forced: a push by someone else meanwhile makes this fail instead of being lost.
    await at(['push', 'origin', `HEAD:refs/heads/${pr.headRefName}`]);
    return { how: 'pushed', files: resolved };
  } finally {
    // The runner's signal may be aborted already; the cleanup must still run.
    await command('git', ['worktree', 'remove', '--force', tree], { cwd: root }).catch(() => {});
    await rm(temporary, { recursive: true, force: true });
  }
}
