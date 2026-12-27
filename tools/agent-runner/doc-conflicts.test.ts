import { expect, it, onTestFinished } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { BaseCi } from './base-ci.ts';
import { validateConfig } from './config.ts';
import { appendOnlyDocs, keepBothAdditions, resolveDocConflicts } from './doc-conflicts.ts';
import type { GitHub } from './github.ts';
import type { Issue, PullRequest } from './policy.ts';
import { createReview } from './review.ts';
import type { Task } from './state.ts';

const branch = '7-agent-abcdef12';
const signal = new AbortController().signal;
type Files = Record<string, string>;

/** A real origin and checkout: `ours` is the PR branch, `theirs` is what entered the base meanwhile. */
function repository(before: Files, ours: Files, theirs: Files) {
  const directory = mkdtempSync(join(tmpdir(), 'je2be-doc-conflicts-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const origin = join(directory, 'origin.git');
  const root = join(directory, 'checkout');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  mkdirSync(root);
  execFileSync('git', ['init', '--bare', origin], { stdio: 'ignore' });
  git('init');
  git('config', 'user.name', 'test');
  git('config', 'user.email', 'test@example.invalid');
  git('remote', 'add', 'origin', origin);
  const commit = (files: Files) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    git('add', '-A');
    git('commit', '-m', 'change');
  };
  git('checkout', '-b', 'main');
  commit(before);
  git('checkout', '-b', branch);
  commit(ours);
  const head = git('rev-parse', 'HEAD');
  git('checkout', 'main');
  commit(theirs);
  const base = git('rev-parse', 'HEAD');
  git('push', 'origin', 'main', branch);
  const remote = () => execFileSync('git', ['rev-parse', branch], { cwd: origin }).toString().trim();
  const merged = (path: string) => { git('fetch', 'origin', branch); return git('show', `FETCH_HEAD:${path}`) + '\n'; };
  return { root, git, head, base, remote, merged, pr: { headRefName: branch, headRefOid: head }, context: { root, signal } };
}

// The two shapes that blocked PRs on 2026-12-27 00:10Z with nothing but documents in conflict (#1731).
const index = readFileSync(new URL('../../docs/README.md', import.meta.url), 'utf8');
const lastItem = '- [自動で達成しない進捗トリガーと Script API（#1633）](research/advancement-triggers.md)\n';
const indexWith = (item: string) => index.replace(lastItem, lastItem + item);
const versions = '改名は境界で直す。\n\nテキスト形式の境目は 1.21.5 にある。\n';
const versionsWith = (paragraph: string) => versions.replace('テキスト形式', `${paragraph}\n\nテキスト形式`);

it('keeps the index one item per line, so that added items conflict at most as whole lines', () => {
  expect(index).toContain(lastItem);
  for (const line of index.split('\n').filter(line => line.startsWith('- '))) expect(line.match(/\]\(/g), line).toHaveLength(1);
});

it('merges the document conflicts of 2026-12-27 and pushes them without touching other worktrees', async () => {
  const f = repository(
    { 'docs/README.md': index, 'docs/command-versions.md': versions, 'code.ts': 'a\n' },
    { 'docs/README.md': indexWith('- [ours](ours.md)\n'), 'docs/command-versions.md': versionsWith('エフェクトの NBT は\n1.20.2 で変わった。') },
    { 'docs/README.md': indexWith('- [theirs](theirs.md)\n'), 'docs/command-versions.md': versionsWith('値の型は緩く読む。'), 'code.ts': 'b\n' });
  // Uncommitted work in a worktree that has the branch checked out, as a stopped worker leaves it.
  const worktree = join(dirname(f.root), 'worker');
  f.git('worktree', 'add', worktree, branch);
  writeFileSync(join(worktree, 'code.ts'), 'uncommitted\n');
  expect(await resolveDocConflicts(f.pr, 'main', f.context)).toEqual({ how: 'pushed', files: ['docs/README.md', 'docs/command-versions.md'] });
  expect(f.merged('docs/README.md')).toBe(indexWith('- [ours](ours.md)\n- [theirs](theirs.md)\n'));
  expect(f.merged('docs/command-versions.md')).toBe(versionsWith('エフェクトの NBT は\n1.20.2 で変わった。\n\n値の型は緩く読む。'));
  expect(f.merged('code.ts')).toBe('b\n');
  // An ordinary merge commit on top of the PR head: no force push, and CI recognizes the base as its second parent.
  expect(f.git('rev-list', '--parents', '-n', '1', f.remote()).split(' ').slice(1)).toEqual([f.head, f.base]);
  expect(readFileSync(join(worktree, 'code.ts'), 'utf8')).toBe('uncommitted\n');
  expect(f.git('rev-parse', branch)).toBe(f.head);
  expect(f.git('worktree', 'list').split('\n')).toHaveLength(2);
  // GitHub may report the conflict a little longer. The new head contains the base, so nothing is pushed again.
  const head = f.remote();
  expect(await resolveDocConflicts({ ...f.pr, headRefOid: head }, 'main', f.context)).toEqual({ how: 'current' });
  expect(f.remote()).toBe(head);
});

it.each([
  { name: 'code conflicts too', before: { 'docs/README.md': '- a\n', 'code.ts': 'a\n' }, ours: { 'docs/README.md': '- a\n- b\n', 'code.ts': 'b\n' }, theirs: { 'docs/README.md': '- a\n- c\n', 'code.ts': 'c\n' }, reason: 'code.ts' },
  { name: 'a line was rewritten', before: { 'docs/README.md': '- a\n' }, ours: { 'docs/README.md': '- b\n' }, theirs: { 'docs/README.md': '- c\n' }, reason: '行の追加だけではない' },
  { name: 'both created the document', before: { 'code.ts': 'a\n' }, ours: { 'docs/README.md': '- b\n' }, theirs: { 'docs/README.md': '- c\n' }, reason: '追加・削除' },
])('leaves the PR to a worker when $name', async ({ before, ours, theirs, reason }) => {
  const f = repository(before as unknown as Files, ours as unknown as Files, theirs as unknown as Files);
  expect(await resolveDocConflicts(f.pr, 'main', f.context)).toEqual({ how: 'worker', reason: expect.stringContaining(reason) });
  expect(f.remote()).toBe(f.head);
  expect(f.git('worktree', 'list').split('\n')).toHaveLength(1);
});

it('does not push over a head it has not seen', async () => {
  const f = repository({ 'docs/README.md': '- a\n' }, { 'docs/README.md': '- a\n- b\n' }, { 'docs/README.md': '- a\n- c\n' });
  expect(await resolveDocConflicts({ ...f.pr, headRefOid: f.base }, 'main', f.context)).toMatchObject({ how: 'worker' });
  expect(f.remote()).toBe(f.head);
});

const conflict = (ours: string[], theirs: string[], base: string[] = []) =>
  ['before', '<<<<<<< a', ...ours, '||||||| b', ...base, '=======', ...theirs, '>>>>>>> c', 'after'].join('\n');
it('keeps both sides only where the order of whole rows, items or blocks does not matter', () => {
  expect(keepBothAdditions(conflict(['| a |'], ['| b |', '| c |']))).toBe('before\n| a |\n| b |\n| c |\nafter');
  expect(keepBothAdditions(conflict(['', 'a'], ['', 'b']))).toBe('before\n\na\n\nb\nafter');
  for (const [ours, theirs, base] of [
    [['| a |'], ['', 'b']], // The paragraph would split the table.
    [['a'], ['b']], // Two sentences of one paragraph.
    [['a', ''], ['', 'b']],
    [['- a'], ['  - b']], // The nested item would move under the other one.
    [['1. a'], ['1. b']],
    [['```', 'a', '```', ''], ['b', '']],
    [['- a', '- b'], ['- a', '- c']], // The same addition twice.
    [['- a'], ['- b'], ['- c']],
    [['- a'], []],
  ] as [string[], string[], string[]?][]) expect(keepBothAdditions(conflict(ours, theirs, base)), JSON.stringify([ours, theirs])).toBeUndefined();
  expect(keepBothAdditions('a\n=======\nb')).toBeUndefined();
  expect(keepBothAdditions('a\n<<<<<<< a\n- b')).toBeUndefined();
});

it('only lists hand-written documents', () => {
  for (const path of appendOnlyDocs) expect(path).toMatch(/^docs\/[\w-]+\.md$/);
});

it.each([
  { name: 'waits for CI after resolving a document conflict', theirs: '- a\n- c\n', change: {}, launch: false },
  { name: 'launches a worker for another conflict', theirs: '- c\n', change: {}, launch: true },
  { name: 'launches a worker for a draft', theirs: '- a\n- c\n', change: { isDraft: true }, launch: true },
  { name: 'launches a worker for failed checks', theirs: '- a\n- c\n', change: { statusCheckRollup: [{ name: 'check', status: 'COMPLETED', conclusion: 'FAILURE' }] }, launch: true },
])('$name', async ({ theirs, change, launch }) => {
  const f = repository({ 'docs/README.md': '- a\n' }, { 'docs/README.md': '- a\n- b\n' }, { 'docs/README.md': theirs });
  const pr: PullRequest = { number: 9, state: 'OPEN', isDraft: false, baseRefName: 'main', ...f.pr, mergeStateStatus: 'DIRTY', reviewDecision: '',
    labels: [], closingIssuesReferences: [{ number: 7 }], statusCheckRollup: [], ...change };
  const task: Task = { issue: 7, branch, worktree: '', claim: 'c', attempts: 1, phase: 'review' };
  const item: Issue = { number: 7, title: '', body: '', state: 'OPEN', labels: [], comments: [] };
  const github = { prs: async () => [pr], manualRuns: async () => [],
    ciRuns: async () => [{ headSha: f.head, event: 'pull_request', status: 'completed', conclusion: 'success' }] } as unknown as GitHub;
  const review = createReview({ config: validateConfig({ repo: 'owner/repo' }), log: () => {}, ...f.context }, github,
    { save: async () => {} }, { blocks: () => false } as unknown as BaseCi, { stopTask: async () => {} });
  expect((await review(task, item)).launch).toBe(launch);
  expect(f.remote() === f.head).toBe(launch);
});
