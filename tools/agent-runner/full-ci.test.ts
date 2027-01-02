import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateConfig } from './config.ts';
import { createFullCi, fullIntervalMs, fullRunsPerDay } from './full-ci.ts';
import type { AttemptJob, GitHub } from './github.ts';
import { activeClaims, wideFullTitle } from './policy.ts';
import type { State } from './state.ts';

type Run = { databaseId: number; attempt: number; headSha: string; event: string; status: string; conclusion: string | null; createdAt: string; displayTitle: string };
type Item = { number: number; title: string; body: string; state: string; author: { login: string }; createdAt: string; closedAt: string | null; labels: string[]; milestone: { title: string } | null;
  comments: { body: string; author: { login: string }; viewerDidAuthor: boolean }[] };
const config = validateConfig({ repo: 'owner/repo', milestone: ['段階1', '横断'] });
const good = 'a'.repeat(40), bad = 'b'.repeat(40), later = 'c'.repeat(40);
const run = (databaseId: number, rest: Partial<Run> = {}): Run => ({ databaseId, attempt: 2, headSha: bad, event: 'schedule', status: 'completed',
  conclusion: 'failure', displayTitle: 'CI', createdAt: `2026-12-24T0${databaseId % 10}:00:00Z`, ...rest });
const fail = (...tests: string[]) => tests.map(test => `2026-12-24T00:00:00.0000000Z  FAIL  ${test} (initial run, 1st retry)`).join('\n');
const A = 'poc/a/a.servers.test.ts > works', B = 'packages/bridge/src/b.servers.test.ts > converts';
const job = (id: number, name: string, conclusion: string | null, html_url = ''): AttemptJob => ({ id, run_id: 0, run_attempt: 2, name, conclusion, html_url });

function setup(runs: Run[], logs: Record<number, string>) {
  const issues: Item[] = [];
  const calls: string[][] = [], messages: string[] = [];
  const state: State = { version: 1, repo: 'owner/repo', day: '', runs: 0, tasks: [] };
  const world = { runs, logs, issues, calls, messages, state, offline: false, changed: ['packages/core/src/index.ts'], skipped: new Set<number>(), jobReads: 0,
    /** Jobs of a run instead of the one failed job. */ jobs: {} as Record<number, AttemptJob[]> };
  const value = (args: string[], name: string) => args[args.indexOf(name) + 1]!;
  const github = {
    json: async (args: string[]) => {
      if (world.offline) throw new Error('offline');
      if (args[0] === 'run' && args[1] === 'list') {
        expect(value(args, '--branch')).toBe('main');
        return world.runs.filter(({ event }) => event === value(args, '--event'));
      }
      const view = (item: Item) => ({ ...item, labels: item.labels.map(name => ({ name })) });
      if (args[1] === 'view') return view(issues.find(({ number }) => number === Number(args[2]))!);
      const search = value(args, '--search');
      const term = search.startsWith('"') ? search.split('"')[1]! : search.split(' ')[0]!;
      const text = (item: Item) => search.endsWith('in:title') ? item.title : [item.title, item.body, ...item.comments.map(({ body }) => body)].join('\n');
      return issues.filter(item => text(item).includes(term) && (value(args, '--state') === 'all' || item.state === 'OPEN')).map(view);
    },
    api: async (path: string) => {
      if (world.offline) throw new Error('offline');
      const [, id, attempt, page] = /^repos\/owner\/repo\/actions\/runs\/(\d+)\/attempts\/(\d+)\/jobs\?per_page=100&page=(\d+)$/.exec(path)!.map(Number);
      expect(attempt).toBe(world.runs.find(({ databaseId }) => databaseId === id)!.attempt);
      world.jobReads++;
      // As listed by GitHub when the plan selects no server test.
      const jobs = world.skipped.has(id!) ? [job(1, 'check', 'success'), job(2, 'servers / result', 'success'), job(3, 'servers / ${{ matrix.name }}', 'skipped')]
        // One failed job per run; its log is keyed by the run ID.
        : world.jobs[id!] ?? [job(1, 'check', 'success'), job(id!, 'servers / mixed-1', 'failure', `https://github.com/owner/repo/actions/runs/${id}/job/9`), job(2, 'servers / result', 'failure')];
      return { jobs: jobs.slice((page! - 1) * 100, page! * 100) };
    },
    jobLog: async (id: number) => world.logs[id] ?? '',
    git: async (args: string[]) => {
      if (args[0] === 'diff') { calls.push(['git', ...args]); return world.changed.map(path => `${path}\0`).join(''); }
      calls.push(['git', ...args]); return 'b1b1b1b Merge pull request #12\na2a2a2a Merge pull request #11\n'; },
    gh: async (args: string[]) => {
      calls.push(args);
      if (args[1] !== 'create') return '';
      const number = 100 + issues.length;
      issues.push({ number, title: value(args, '--title'), body: value(args, '--body'), state: 'OPEN', author: { login: 'runner' }, closedAt: null, comments: [],
        createdAt: new Date().toISOString(), milestone: { title: '段階1' },
        labels: args.filter((_, index) => args[index - 1] === '--label') });
      expect(value(args, '--milestone')).toBe('段階1');
      return `https://github.com/owner/repo/issues/${number}\n`;
    },
    comment: async (number: number, body: string) => {
      issues.find(item => item.number === number)!.comments.push({ body, author: { login: 'runner' }, viewerDidAuthor: true });
      return '';
    },
    isTrusted: async ({ author }: { author: { login: string } | null }) => author?.login !== 'stranger',
    claimsOf: async ({ comments }: Item) => activeClaims(comments),
    hasMarker: async ({ comments }: Item, marker: string) => comments.some(({ body, author }) => body.includes(marker) && author.login !== 'stranger'),
  } as unknown as GitHub;
  const fullCi = createFullCi({ config, log: message => { messages.push(message); } }, github, { state, save: async () => {} });
  return Object.assign(world, { fullCi });
}

/** An issue somebody other than the runner filed before the runs. */
const filedBy = (login: string, number: number, title: string, rest: Partial<Item> = {}): Item => ({ number, title, body: '', state: 'OPEN',
  author: { login }, createdAt: '2026-12-23T00:00:00Z', closedAt: null, labels: [], milestone: null, comments: [], ...rest });
const mark = (test: string) => `<!-- agent-runner-failed-test: ${test} -->`;

// Just after the runs above, so that the recovery tests never start a new run.
beforeEach(() => { vi.useFakeTimers({ now: Date.parse('2026-12-24T04:30:00Z'), toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); });

describe('scheduled full runs (#1343)', () => {
  it('requests one rerun and files nothing until it finishes', async () => {
    const w = setup([run(51, { attempt: 1 }), run(50, { conclusion: 'success', headSha: good })], { 51: fail(A) });
    await w.fullCi.refresh();
    await w.fullCi.refresh(); // GitHub still reports the first attempt.
    w.runs[0] = run(51, { status: 'in_progress', conclusion: null });
    await w.fullCi.refresh();
    expect(w.calls).toEqual([['run', 'rerun', '51', '--failed']]);
    w.runs[0] = run(51, { conclusion: 'success' });
    await w.fullCi.refresh();
    expect(w.issues).toEqual([]);
  });

  it('files the failed tests with the commit range since the last green full run', async () => {
    const w = setup([run(52), run(51, { conclusion: 'cancelled' }), run(50, { conclusion: 'success', headSha: good })], { 52: fail(A, B, A) });
    await w.fullCi.refresh();
    await w.fullCi.refresh();
    expect(w.issues).toHaveLength(1);
    const [item] = w.issues;
    expect(item!.title).toBe(`agent-runner full CI run 52: ${A} ほか 1 件`);
    expect(item!.labels).toEqual(['status:ready', 'priority:high', 'type:bug']);
    for (const text of [`\`${A}\``, `\`${B}\``, '/actions/runs/52/job/9', '/actions/runs/50', `compare/${good}...${bad}`, 'a2a2a2a Merge pull request #11', '自動マージは止めていません'])
      expect(item!.body).toContain(text);
    expect(w.calls.find(call => call[0] === 'git')).toContain(`${good}..${bad}`);
    expect(w.state.fullRecovery?.[52]?.issues).toEqual([100]);
  });

  it('appends to the open issue while the same test keeps failing and files only new failures', async () => {
    const w = setup([run(52), run(50, { conclusion: 'success', headSha: good })], { 52: fail(A) });
    await w.fullCi.refresh();
    w.runs.unshift(run(53, { headSha: later }));
    w.logs[53] = fail(A, B);
    await w.fullCi.refresh();
    await w.fullCi.refresh();
    expect(w.issues.map(({ title }) => title)).toEqual([`agent-runner full CI run 52: ${A}`, `agent-runner full CI run 53: ${B}`]);
    expect(w.issues[0]!.comments).toHaveLength(1);
    expect(w.issues[0]!.comments[0]!.body).toContain('/actions/runs/53');
    expect(w.issues[0]!.comments[0]!.body).not.toContain(B);
    // The range still starts at the last green run, not at the previous red one.
    expect(w.issues[1]!.body).toContain(`compare/${good}...${later}`);
    // Losing the state after writing does not repeat the comment or the issue.
    w.state.fullRecovery = {};
    await w.fullCi.refresh();
    expect([w.issues.length, w.issues[0]!.comments.length, w.issues[1]!.comments.length]).toEqual([2, 1, 0]);
  });

  it('files again after a fix, except for a run that started before the fix was merged', async () => {
    const w = setup([run(52)], { 52: fail(A), 53: fail(A), 54: fail(A) });
    await w.fullCi.refresh();
    Object.assign(w.issues[0]!, { state: 'CLOSED', closedAt: '2026-12-24T03:30:00Z' });
    w.runs.unshift(run(53));
    await w.fullCi.refresh();
    expect([w.issues.length, w.issues[0]!.comments.length]).toEqual([1, 0]);
    w.runs.unshift(run(54));
    await w.fullCi.refresh();
    expect(w.issues.map(({ title }) => title)).toEqual([`agent-runner full CI run 52: ${A}`, `agent-runner full CI run 54: ${A}`]);
    expect(w.issues[1]!.body).toContain('最後に成功した全件: 直近 3 件の全件の実行にない');
  });

  it('adopts a worker-filed issue naming the run and ignores issues from strangers', async () => {
    const w = setup([run(52)], { 52: fail(A) });
    w.issues.push(filedBy('collaborator', 7, '定期 run 52 で a.servers.test.ts が落ちる'));
    await w.fullCi.refresh();
    expect(w.issues).toHaveLength(1);
    expect(w.issues[0]!.comments[0]!.body).toContain(A);
    expect(w.calls).toContainEqual(['issue', 'edit', '7', '--add-label', 'priority:high', '--add-label', 'status:ready', '--milestone', '段階1']);
    // The adopted issue also covers the next run through the comment.
    w.runs.unshift(run(53));
    w.logs[53] = fail(A);
    w.issues.push(filedBy('stranger', 8, 'agent-runner full CI run 1', { body: w.issues[0]!.comments[0]!.body }));
    w.issues[0]!.title = 'agent-runner full CI run 52';
    await w.fullCi.refresh();
    expect(w.issues.map(({ comments }) => comments.length)).toEqual([2, 0]);
  });

  it('names the job when its log has no failed test, and only logs lookup errors', async () => {
    const w = setup([run(52)], {});
    await w.fullCi.refresh();
    expect(w.issues[0]!.title).toBe('agent-runner full CI run 52: ジョブ servers / mixed-1');
    w.offline = true;
    await expect(w.fullCi.refresh()).resolves.toBeUndefined();
    expect(w.messages.at(-1)).toContain('自動マージは続けます');
  });
});

describe('a nightly run hidden by a later periodic one (#2271)', () => {
  const J = 'packages/bridge/src/scenario/a.servers.test.ts > a > java matches the golden data';
  const nightly = (id: number, rest: Partial<Run> = {}) => run(id, { displayTitle: wideFullTitle, ...rest });
  const green = { attempt: 1, conclusion: 'success', headSha: later };
  const reruns = (w: ReturnType<typeof setup>) => w.calls.filter(call => call[1] === 'rerun');

  it('reruns and files the nightly failure after the periodic run passed', async () => {
    const w = setup([run(53, green), nightly(52, { attempt: 1 }), run(51, { conclusion: 'success', headSha: good }), nightly(50, { conclusion: 'success', headSha: 'd'.repeat(40) })], { 52: fail(J) });
    await w.fullCi.refresh();
    await w.fullCi.refresh(); // GitHub still reports the first attempt.
    expect(w.calls).toEqual([['run', 'rerun', '52', '--failed']]);
    w.runs[1] = nightly(52);
    await w.fullCi.refresh();
    await w.fullCi.refresh();
    expect(w.issues.map(({ title }) => title)).toEqual([`agent-runner full CI run 52: ${J}`]);
    expect(w.issues[0]!.comments).toEqual([]);
    expect(w.state.fullRecovery?.[52]?.issues).toEqual([100]);
    // The last green run was periodic, so the cause may be older.
    for (const text of [`compare/${good}...${bad}`, `/actions/runs/50（\`${'d'.repeat(40)}\`）`]) expect(w.issues[0]!.body).toContain(text);
  });

  it('waits to rerun it while another full run is queued or running, but files a finished rerun at once', async () => {
    const running = { attempt: 1, status: 'in_progress', conclusion: null };
    const w = setup([run(53, running), nightly(52, { attempt: 1 })], { 52: fail(J) });
    await w.fullCi.refresh();
    expect(w.calls).toEqual([]);
    w.runs[0] = run(53, green);
    await w.fullCi.refresh();
    expect(reruns(w)).toEqual([['run', 'rerun', '52', '--failed']]);
    w.runs = [run(54, running), run(53, green), nightly(52)];
    await w.fullCi.refresh();
    expect(w.issues.map(({ title }) => title)).toEqual([`agent-runner full CI run 52: ${J}`]);
  });

  it('files a test that failed in both runs once', async () => {
    const w = setup([run(53), nightly(52)], { 52: fail(A, J), 53: fail(A) });
    await w.fullCi.refresh();
    await w.fullCi.refresh();
    expect(w.issues.map(({ title }) => title)).toEqual([`agent-runner full CI run 53: ${A}`, `agent-runner full CI run 52: ${J}`]);
    expect(w.issues.map(({ comments }) => comments.length)).toEqual([1, 0]);
    expect(w.issues[0]!.comments[0]!.body).toContain('/actions/runs/52');
    expect(w.issues[0]!.comments[0]!.body).not.toContain(J);
  });

  it('does not file again what was filed for the nightly run first or fixed after it began', async () => {
    const w = setup([nightly(52)], { 52: fail(A), 53: fail(A) });
    await w.fullCi.refresh();
    w.runs.unshift(run(53));
    await w.fullCi.refresh();
    expect(w.issues.map(({ comments }) => comments.length)).toEqual([1]);
    Object.assign(w.issues[0]!, { state: 'CLOSED', closedAt: '2026-12-24T04:00:00Z' });
    w.state.fullRecovery = {};
    await w.fullCi.refresh();
    expect(w.issues.map(({ comments }) => comments.length)).toEqual([1]);
  });

  it('handles the newest run first, one rerun at a time', async () => {
    const w = setup([run(53, { attempt: 1 }), nightly(52, { attempt: 1 })], { 52: fail(J), 53: fail(A) });
    await w.fullCi.refresh();
    await w.fullCi.refresh();
    expect(reruns(w).map(call => call[2])).toEqual(['53']);
    w.runs[0] = run(53, { conclusion: 'success' });
    await w.fullCi.refresh();
    expect(reruns(w).map(call => call[2])).toEqual(['53', '52']);
  });

  it.each<[string, Run[]]>([
    ['a later run with the whole scope passed', [run(54, green), nightly(53, green), nightly(52)]],
    ['the hidden run was periodic', [run(53, green), run(52)]],
  ])('leaves an older failure alone when %s', async (_, runs) => {
    const w = setup(runs, { 52: fail(A) });
    await w.fullCi.refresh();
    expect([w.calls, w.issues]).toEqual([[], []]);
  });
});

describe('jobs left queued by a rerun (#2248)', () => {
  const queued = (count: number) => Array.from({ length: count }, (_, i) => job(900 + i, 'servers / mixed-33', null));
  const result = job(2, 'servers / result', 'failure');

  it.each([['on the first page', 11], ['on the second page', 120]])('reads the failed job among queued ones of the same name %s and uses the marked issue', async (_, count) => {
    const w = setup([run(52)], { 600: fail(A) });
    w.jobs[52] = [job(1, 'check', 'success'), ...queued(count), job(600, 'servers / mixed-33', 'failure', 'https://github.com/owner/repo/actions/runs/52/job/600'), ...queued(1), result];
    w.issues.push(filedBy('collaborator', 7, 'a が main で落ちる', { body: mark(A) }));
    await w.fullCi.refresh();
    expect(w.issues.map(({ number }) => number)).toEqual([7]);
    expect(w.issues[0]!.comments).toHaveLength(1);
    expect(w.issues[0]!.comments[0]!.body).toContain(`\`${A}\`（[servers / mixed-33](https://github.com/owner/repo/actions/runs/52/job/600)）`);
    expect(w.state.fullRecovery?.[52]?.issues).toEqual([7]);
  });

  it('does not put two runs without a failed job in the same issue', async () => {
    const w = setup([run(52)], {});
    w.jobs[52] = w.jobs[53] = [...queued(2), result];
    await w.fullCi.refresh();
    w.runs.unshift(run(53));
    await w.fullCi.refresh();
    expect(w.issues.map(({ title }) => title)).toEqual([52, 53].map(id => `agent-runner full CI run ${id}: 実行の結論 failure（run ${id}）`));
    expect(w.issues.map(({ comments }) => comments.length)).toEqual([0, 0]);
  });
});

describe('failures that a worker filed from a PR first (#1493)', () => {
  const edits = (w: ReturnType<typeof setup>) => w.calls.filter(call => call[1] === 'edit');

  it.each([
    ['the test', mark(A)],
    ['the test with a copied retry note', mark(`${A} (initial run, 1st retry)`)],
    ['its file', mark('poc/a/a.servers.test.ts')],
  ])('uses an open issue that marks %s and files only the rest', async (_, body) => {
    const w = setup([run(52)], { 52: fail(A, B), 53: fail(A) });
    w.issues.push(filedBy('collaborator', 7, 'a が main で落ちる', { body: `本文\n\n${body}\n` }));
    await w.fullCi.refresh();
    expect(edits(w)).toEqual([['issue', 'edit', '7', '--add-label', 'priority:high', '--add-label', 'status:ready', '--milestone', '段階1']]);
    expect(w.issues.map(({ title }) => title)).toEqual(['a が main で落ちる', `agent-runner full CI run 52: ${B}`]);
    expect(w.issues[0]!.comments).toHaveLength(1);
    expect(w.issues[0]!.comments[0]!.body).toContain('/actions/runs/52');
    expect(w.issues[0]!.comments[0]!.body).not.toContain(B);
    // Later runs only add a comment: PM may have changed the labels since.
    w.runs.unshift(run(53));
    await w.fullCi.refresh();
    expect([w.issues.length, w.issues[0]!.comments.length, edits(w).length]).toEqual([2, 2, 1]);
  });

  it('reads marks in collaborator comments but not those of other people', async () => {
    const w = setup([run(52)], { 52: fail(A, B) });
    const comment = (login: string, body: string) => ({ body, author: { login }, viewerDidAuthor: false });
    w.issues.push(filedBy('collaborator', 7, 'a', { comments: [comment('collaborator', mark(A))] }),
      filedBy('collaborator', 8, 'b', { comments: [comment('stranger', mark(B))] }), filedBy('stranger', 9, 'b', { body: mark(B) }));
    await w.fullCi.refresh();
    expect(w.issues.map(({ title }) => title)).toEqual(['a', 'b', 'b', `agent-runner full CI run 52: ${B}`]);
    expect(w.issues.map(({ comments }) => comments.length)).toEqual([2, 1, 0, 0]);
    expect(edits(w).map(call => call[2])).toEqual(['7']);
  });

  it('files an issue when the marks name another test or are only quoted in a sentence', async () => {
    const w = setup([run(52)], { 52: fail(A) });
    w.issues.push(filedBy('collaborator', 7, 'x', { body: `${mark(B)}\n${mark(`${A} too`)}\n例: \`${mark(A)}\`` }));
    await w.fullCi.refresh();
    expect(w.issues).toHaveLength(2);
    expect(edits(w)).toEqual([]);
  });

  it.each<[string, Partial<Item>]>([
    ['has a state', { labels: ['status:in-review'] }],
    ['waits for the owner', { labels: ['needs-approval'] }],
    ['is claimed', { comments: [{ body: 'claim: someone', author: { login: 'collaborator' }, viewerDidAuthor: false }] }],
  ])('raises the priority but keeps the state of an issue that %s', async (_, rest) => {
    const w = setup([run(52)], { 52: fail(A) });
    w.issues.push(filedBy('collaborator', 7, 'a', { body: mark(A), milestone: { title: '横断' }, ...rest }));
    await w.fullCi.refresh();
    expect(w.issues).toHaveLength(1);
    expect(edits(w)).toEqual([['issue', 'edit', '7', '--add-label', 'priority:high']]);
  });

  it('prefers the recovery issue that already tracks the test', async () => {
    const w = setup([run(52)], { 52: fail(A), 53: fail(A) });
    await w.fullCi.refresh();
    w.issues.push(filedBy('collaborator', 7, 'a', { body: mark(A) }));
    w.runs.unshift(run(53));
    await w.fullCi.refresh();
    expect(w.issues.map(({ comments }) => comments.length)).toEqual([1, 0]);
    expect(edits(w)).toEqual([]);
  });

  it('tells open issues about the same test once when the recovery issue closes, without closing them', async () => {
    const w = setup([run(52)], { 52: fail(A, B) });
    await w.fullCi.refresh();
    w.issues.push(filedBy('collaborator', 7, 'a', { body: mark(A) }), filedBy('collaborator', 8, 'b', { body: mark('packages/bridge/src/b.servers.test.ts') }),
      filedBy('collaborator', 9, 'other', { body: mark('poc/c/c.servers.test.ts > works') }), filedBy('stranger', 10, 'a', { body: mark(A) }),
      filedBy('collaborator', 11, 'closed', { body: mark(A), state: 'CLOSED', closedAt: '2026-12-24T01:00:00Z' }),
      filedBy('collaborator', 12, 'a again', { body: mark(A), createdAt: '2026-12-24T06:00:00Z' }));
    await w.fullCi.refresh();
    expect(w.issues.every(({ comments }) => !comments.length)).toBe(true); // Still open.
    Object.assign(w.issues[0]!, { state: 'CLOSED', closedAt: '2026-12-24T05:00:00Z' });
    await w.fullCi.refresh();
    await w.fullCi.refresh();
    w.state.fullClosed = []; // Lost after the comments were written.
    await w.fullCi.refresh();
    expect(w.issues.map(({ number, comments }) => [number, comments.length])).toEqual([[100, 0], [7, 1], [8, 1], [9, 0], [10, 0], [11, 0], [12, 0]]);
    expect(w.issues[1]!.comments[0]!.body).toContain('同じテストの復旧 Issue #100 が閉じました');
    expect(w.issues[1]!.state).toBe('OPEN');
    expect(w.state.fullClosed).toEqual([100]);
  });
});

describe('full runs that cron does not start (#1445)', () => {
  const now = Date.parse('2026-12-24T12:00:00Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const green = (databaseId: number, ms: number, rest: Partial<Run> = {}) => run(databaseId, { attempt: 1, conclusion: 'success', headSha: good, createdAt: ago(ms), ...rest });
  const dispatch = ['workflow', 'run', 'ci.yml', '--ref', 'main', '-f', 'periodic=true'];
  const starts = (w: ReturnType<typeof setup>) => w.calls.filter(call => call[0] === 'workflow');
  beforeEach(() => { vi.setSystemTime(now); });

  it('starts one when the last began 3 hours ago and the base has changed, at most once per 3 hours', async () => {
    const w = setup([green(50, fullIntervalMs)], {});
    await w.fullCi.refresh();
    expect(starts(w)).toEqual([dispatch]);
    expect(w.calls).toContainEqual(['git', 'diff', '--no-renames', '--name-only', '-z', good, 'origin/main']);
    expect(w.state.fullStart).toEqual({ at: now });
    // The new run may never appear in the list.
    vi.setSystemTime(now + fullIntervalMs - 1);
    await w.fullCi.refresh();
    expect(starts(w)).toHaveLength(1);
    vi.setSystemTime(now + fullIntervalMs);
    await w.fullCi.refresh();
    expect(starts(w)).toHaveLength(2);
  });

  it('starts one when there is no full run yet', async () => {
    const w = setup([], {});
    await w.fullCi.refresh();
    expect(starts(w)).toEqual([dispatch]);
  });

  it.each([
    ['only Markdown changed', [green(50, 9 * 3600_000)], ['docs/workflow.md', 'README.md']],
    ['nothing changed', [green(50, 9 * 3600_000)], []],
    ['the last run began under 3 hours ago', [green(50, fullIntervalMs - 1)], ['tools/a.ts']],
    ['a dispatched run began under 3 hours ago', [green(51, 3600_000, { event: 'workflow_dispatch' }), green(50, 9 * 3600_000)], ['tools/a.ts']],
    ['a run is in progress', [green(50, 9 * 3600_000, { status: 'in_progress', conclusion: null })], ['tools/a.ts']],
    ['a run is queued', [green(51, 9 * 3600_000, { event: 'workflow_dispatch', status: 'queued', conclusion: null }), green(50, 10 * 3600_000)], ['tools/a.ts']],
  ])('does not start one when %s', async (_, runs, changed) => {
    const w = setup(runs, {});
    w.changed = changed;
    await w.fullCi.refresh();
    expect(starts(w)).toEqual([]);
    expect(w.state.fullStart).toBeUndefined();
    expect(w.messages).toEqual([]);
  });

  it('does not start one when the day already has the planned runs, and logs once when it can', async () => {
    const w = setup(Array.from({ length: fullRunsPerDay }, (_, i) => green(60 - i, fullIntervalMs + i * 3600_000)), {});
    w.changed = ['tools/a.ts'];
    await w.fullCi.refresh();
    await w.fullCi.refresh();
    expect(starts(w)).toEqual([]);
    expect(w.state.fullStart).toBeUndefined();
    expect(w.jobReads).toBe(fullRunsPerDay);
    // All 8 tested the same commit, as the nightly run may. The oldest began 10 hours ago.
    expect(w.messages).toEqual([expect.stringMatching(/見送ります.*上限の 8 回.*2026-12-25T02:00:00\.000Z/)]);
    vi.setSystemTime(Date.parse('2026-12-25T02:00:00Z') - 1);
    await w.fullCi.refresh();
    expect(starts(w)).toEqual([]);
    vi.setSystemTime(Date.parse('2026-12-25T02:00:00Z'));
    await w.fullCi.refresh();
    expect(starts(w)).toEqual([dispatch]);
  });

  it('does not count a run that left out the server tests toward the day (#1743)', async () => {
    // The runs on main before 2026-12-27T03:54Z. The last cron run had the commit of the one before.
    const began = ['27T00:53:52', '26T22:03:38', '26T20:45:39', '26T17:42:56', '26T15:35:30', '26T12:33:02', '26T10:11:31', '26T07:16:19'];
    const w = setup(began.map((at, i) => green(60 - i, 0, { createdAt: `2026-12-${at}Z`, headSha: i < 2 ? good : String(i).repeat(40) })), {});
    expect(began).toHaveLength(fullRunsPerDay);
    vi.setSystemTime(Date.parse('2026-12-27T03:53:51Z'));
    w.skipped.add(60);
    await w.fullCi.refresh();
    expect(starts(w)).toEqual([]); // Still under 3 hours after the last run.
    vi.setSystemTime(Date.parse('2026-12-27T03:53:52Z'));
    await w.fullCi.refresh();
    expect(starts(w)).toEqual([dispatch]);
  });

  describe('at the daily limit after a failure (#2239)', () => {
    // The runs on main before 2027-01-01T17:23Z. The last cron run began 13 minutes after the one this runner started.
    const began = ['01-01T11:15', '01-01T11:02', '01-01T08:00', '01-01T04:58', '01-01T01:55', '2026-12-31T23:43', '2026-12-31T19:56', '2026-12-31T17:23']
      .map(at => `${at.startsWith('2026') ? at : `2027-${at}`}:00Z`);
    const day = (newest: Partial<Run> = {}) => {
      const w = setup(began.map((createdAt, i) => run(60 - i, { createdAt, ...(i < 2 ? {} : { conclusion: 'success', headSha: good }), ...(i ? {} : newest) })), { 60: fail(A) });
      w.issues.push(filedBy('runner', 90, `agent-runner full CI run 59: ${A}`, { createdAt: '2027-01-01T12:00:00Z', body: mark(A), labels: ['status:ready'] }));
      vi.setSystemTime(Date.parse('2027-01-01T14:15:00Z')); // 3 hours after the last run began.
      return w;
    };
    const close = (w: ReturnType<typeof setup>) => Object.assign(w.issues[0]!, { state: 'CLOSED', closedAt: '2027-01-01T13:08:00Z' });

    it('starts one run, once, when every recovery issue of the newest run is closed', async () => {
      expect(began).toHaveLength(fullRunsPerDay);
      const w = day();
      close(w);
      await w.fullCi.refresh();
      expect(w.state.fullRecovery?.[60]?.issues).toEqual([90]);
      expect(starts(w)).toEqual([dispatch]);
      expect(w.state.fullExtra).toEqual([90]);
      expect(w.messages.at(-1)).toMatch(/#90 が閉じたので/);
      // The interval has passed again, but the same failure does not get a second run over the limit.
      vi.setSystemTime(Date.parse('2027-01-01T17:22:59Z'));
      await w.fullCi.refresh();
      expect(starts(w)).toHaveLength(1);
      vi.setSystemTime(Date.parse('2027-01-01T17:23:00Z'));
      await w.fullCi.refresh();
      expect(starts(w)).toHaveLength(2);
    });

    it('waits while one of the recovery issues is open, and starts when it closes', async () => {
      const w = day();
      w.logs[60] = fail(A, B);
      close(w);
      await w.fullCi.refresh(); // Files B.
      expect(w.state.fullRecovery?.[60]?.issues).toEqual([90, 101]);
      await w.fullCi.refresh();
      expect(starts(w)).toEqual([]);
      expect(w.state.fullExtra).toBeUndefined();
      expect(w.messages.at(-1)).toMatch(/見送ります.*2027-01-01T17:23:00\.000Z/);
      Object.assign(w.issues[1]!, { state: 'CLOSED', closedAt: '2027-01-01T14:15:00Z' });
      await w.fullCi.refresh();
      expect(starts(w)).toEqual([dispatch]);
    });

    it.each([
      ['succeeded', 2, 59],
      ['succeeded when somebody reran it after it was reported', 3, 60],
    ])('waits when the newest run %s', async (_, attempt, reported) => {
      const w = day({ conclusion: 'success', attempt });
      close(w);
      w.state.fullRecovery = { [reported]: { issues: [90] } };
      await w.fullCi.refresh();
      expect(starts(w)).toEqual([]);
      expect(w.messages).toEqual([expect.stringMatching(/見送ります/)]);
    });
  });

  it('does not count a cancelled run as started', async () => {
    const w = setup([green(51, 3600_000, { conclusion: 'cancelled' }), green(50, 9 * 3600_000)], {});
    await w.fullCi.refresh();
    expect(starts(w)).toEqual([dispatch]);
  });

  it('reruns a red dispatched run before starting another, then files it like a scheduled one', async () => {
    const red = { event: 'workflow_dispatch', headSha: bad, conclusion: 'failure' };
    const w = setup([green(52, 4 * 3600_000, red), green(50, 9 * 3600_000)], { 52: fail(A) });
    await w.fullCi.refresh();
    await w.fullCi.refresh(); // GitHub still reports the first attempt.
    expect(w.calls).toEqual([['run', 'rerun', '52', '--failed']]);
    w.runs[0] = green(52, 4 * 3600_000, { ...red, attempt: 2 });
    w.changed = [];
    await w.fullCi.refresh();
    expect(w.issues.map(({ title }) => title)).toEqual([`agent-runner full CI run 52: ${A}`]);
    expect(w.issues[0]!.labels).toEqual(['status:ready', 'priority:high', 'type:bug']);
    expect(w.issues[0]!.body).toContain(`compare/${good}...${bad}`);
    expect(w.state.fullRecovery?.[52]?.issues).toEqual([100]);
  });

  it('starts one when the requested rerun never begins', async () => {
    const w = setup([green(52, 4 * 3600_000, { headSha: bad, conclusion: 'failure' })], { 52: fail(A) });
    await w.fullCi.refresh();
    expect(starts(w)).toEqual([]);
    vi.setSystemTime(now + 3600_000);
    await w.fullCi.refresh();
    expect(starts(w)).toEqual([dispatch]);
  });
});
