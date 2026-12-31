import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BaseCi } from './base-ci.ts';
import type { Check } from './checks.ts';
import { validateConfig } from './config.ts';
import { createFullQueue } from './full-queue.ts';
import type { GitHub } from './github.ts';
import { fullQueueJob } from './policy.ts';
import type { PullRequest, WorkflowRun } from './policy.ts';
import { createReview } from './review.ts';
import type { State, Task } from './state.ts';

const start = Date.parse('2026-12-30T08:00:00Z');
beforeEach(() => { vi.useFakeTimers({ now: start, toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); });

// 2026-12-30: PR #1969 broke this test on main. #1981 tracked it from 06:15Z to 08:41Z; its marker is the real one.
const broken = 'poc/terrain-converter/hanging-entities.servers.test.ts > converts hanging entities from Java 26.3 through Chunker and loads them in BDS';
const other = 'packages/bridge/src/b.servers.test.ts > converts';
const recoveryBody = `落ちたテスト:\n\n- \`${broken}\`（[servers / mixed-13](https://github.com/owner/repo/actions/runs/52682753893/job/163064577100)）\n\n<!-- agent-runner-full-ci-tests:1c30b413ae378c51 -->\n`;
/** Issue, PR, run and failed job of the full runs that failed only there. */
const stopped = [[1747, 1966, 52687731914, 163060894028], [749, 1975, 52688854524, 163094113569],
  [758, 1977, 52687919119, 163080940466], [801, 1982, 52695990162, 163098383167]] as const;

const failLine = (...tests: string[]) => tests.map(test => `2026-12-30T06:56:05.0000000Z \x1b[41m FAIL \x1b[49m ${test} (initial run, 1st retry)`).join('\n');
const check = (run: number, job: number, name: string, conclusion: string): Check => ({ name, workflowName: 'CI', status: 'COMPLETED', conclusion,
  completedAt: '2026-12-30T07:00:00Z', detailsUrl: `https://github.com/owner/repo/actions/runs/${run}/job/${job}` });
const failedChecks = (run: number, job: number) => [check(run, 1, 'check', 'SUCCESS'), check(run, 2, fullQueueJob, 'SUCCESS'),
  check(run, job, 'servers / mixed-9', 'FAILURE'), check(run, job + 1, 'servers / result', 'FAILURE')];
const queuedChecks = (run: number) => [check(run, 1, 'check', 'SUCCESS'), check(run, 2, fullQueueJob, 'FAILURE'), check(run, 3, 'servers / result', 'SKIPPED')];

type Item = { number: number; title: string; body: string; state: string; author: { login: string }; labels: { name: string }[]; comments: { body: string; author: { login: string }; viewerDidAuthor: boolean }[] };
const recoveryIssue = (rest: Partial<Item> = {}): Item => ({ number: 1981, title: `agent-runner full CI run 52682753893: ${broken}`, body: recoveryBody, state: 'OPEN',
  author: { login: 'runner' }, labels: [], comments: [], ...rest });

function setup([issue, number, run, job]: readonly [number, number, number, number] = stopped[2]) {
  const pr: PullRequest = { number, state: 'OPEN', isDraft: false, baseRefName: 'main', headRefName: `${issue}-agent`, headRefOid: 'failed', mergeStateStatus: 'UNSTABLE',
    reviewDecision: '', labels: [{ name: 'ci:full' }], closingIssuesReferences: [{ number: issue }], statusCheckRollup: failedChecks(run, job) };
  const task: Task = { issue, branch: pr.headRefName, worktree: '', claim: 'codex-1', attempts: 1, phase: 'working' };
  const state: State = { version: 1, repo: 'owner/repo', day: '', runs: 0, tasks: [task] };
  const world = { pr, task, state, run, job, issues: [recoveryIssue()], logs: { [job]: failLine(broken) } as Record<number, string>, behindBy: 3,
    offline: false, updateFails: '', status: 'completed', calls: [] as string[][], messages: [] as string[], labels: [] as string[], logReads: 0 };
  const github = {
    prs: async () => [pr],
    ciRuns: async (): Promise<WorkflowRun[]> => [{ headSha: pr.headRefOid, event: 'pull_request', status: world.status, conclusion: 'failure' }],
    manualRuns: async () => [],
    openPrs: async () => [pr],
    issue: async (wanted: number) => {
      if (world.offline) throw new Error('offline');
      return world.issues.find(item => item.number === wanted)!;
    },
    json: async (args: string[]) => {
      if (world.offline) throw new Error('offline');
      expect(args.slice(0, 4)).toEqual(['issue', 'list', '--state', 'open']);
      const search = args[args.indexOf('--search') + 1]!, term = search.split('"')[1]!;
      return world.issues.filter(item => item.state === 'OPEN' &&
        (search.endsWith('in:title') ? item.title : [item.title, item.body, ...item.comments.map(({ body }) => body)].join('\n')).includes(term));
    },
    jobLog: async (id: number) => { world.logReads++; return world.logs[id] ?? ''; },
    isTrusted: async ({ author }: { author: { login: string } | null }) => author?.login !== 'stranger',
    hasMarker: async () => true,
    api: async (path: string) => path.includes('/compare/') ? { behind_by: world.behindBy }
      : path.includes('/annotations') ? [] : path.includes('/actions/jobs/') ? { run_id: run, run_attempt: 2, conclusion: 'failure', steps: [{}] }
      : path.includes('/statuses/') ? {} : { status: 'completed', run_attempt: 1 },
    gh: async (args: string[]) => {
      world.calls.push(args);
      if (args[1] === 'update-branch' && world.updateFails) throw new Error(world.updateFails);
      return '';
    },
    status: async (_: number, next: string) => { world.labels.push(next); },
    comment: async () => '',
  } as unknown as GitHub;
  const config = validateConfig({ repo: 'owner/repo' });
  const log = (line: string) => { world.messages.push(line); };
  const save = async () => {};
  const baseCi = { blocks: () => false, baseSafety: async () => false } as unknown as BaseCi;
  const makeReview = () => createReview({ config, log, root: '/nowhere', signal: new AbortController().signal }, github, { save }, baseCi, { stopTask: async () => {} });
  let review = makeReview();
  return Object.assign(world, {
    /** One poll: the turns for full runs, then the PR. True if a worker would be launched. */
    poll: async () => {
      await createFullQueue({ config, log }, github, { state, save }, baseCi).refresh();
      return (await review(task, { number: issue, title: '', body: '', state: 'OPEN', labels: [], comments: [] })).launch;
    },
    restart: () => { review = makeReview(); },
    close: () => { for (const item of world.issues) item.state = 'CLOSED'; },
    push: (head: string, checks: Check[]) => { Object.assign(pr, { headRefOid: head, statusCheckRollup: checks }); },
  });
}

it.each(stopped)('waits with #%i (PR #%i) of 2026-12-30 until #1981 closes, then takes in the base without a worker', async (...entry) => {
  const w = setup(entry);
  expect(await w.poll()).toBe(false);
  expect(w.messages.at(-1)).toContain(`#${entry[0]} PR #${entry[1]} 復旧待ち: #1981 が閉じたら main を取り込みます`);
  expect(w.messages.at(-1)).toContain(broken);
  expect(w.labels).toEqual(['status:in-review']);
  w.restart(); // The saved record is enough after a restart.
  expect(await w.poll()).toBe(false);
  expect(w.calls).toEqual([]);

  w.close();
  expect(await w.poll()).toBe(false);
  expect(await w.poll()).toBe(false); // GitHub still shows the old head.
  expect(w.calls).toEqual([['pr', 'update-branch', String(entry[1])]]);

  // The new head queues for its full run and gets a turn as usual.
  w.push('updated', queuedChecks(60));
  expect(await w.poll()).toBe(false);
  expect(w.calls.slice(1)).toEqual([['run', 'rerun', '60', '--failed']]);
  expect(w.task.recovery).toBeUndefined();
  // A failure after the repair is for a worker again.
  w.push('updated', failedChecks(60, 61));
  w.logs[61] = failLine(broken);
  expect(await w.poll()).toBe(true);
});

it('launches a worker when any failure is not in an open recovery issue', async () => {
  const cases: [string, (w: ReturnType<typeof setup>) => void][] = [
    ['another test in the same job', w => { w.logs[w.job] = failLine(broken, other); }],
    ['another failed job', w => { w.pr.statusCheckRollup.push(check(w.run, 70, 'servers / mixed-2', 'FAILURE')); w.logs[70] = failLine(other); }],
    ['a job without a failed test', w => { w.pr.statusCheckRollup.push(check(w.run, 70, 'check', 'FAILURE')); }],
    ['a job that was cut off', w => { w.pr.statusCheckRollup = [check(w.run, w.job, 'servers / mixed-9', 'CANCELLED')]; }],
    ['a check of another service', w => { w.pr.statusCheckRollup.push({ context: 'external', state: 'FAILURE' }); }],
    ['no recovery issue', w => { w.issues = []; }],
    ['a closed one', w => { w.close(); }],
    ['one from a stranger', w => { w.issues = [recoveryIssue({ author: { login: 'stranger' } })]; }],
    ['a draft', w => { w.pr.isDraft = true; }],
    ['a conflict', w => { w.pr.mergeStateStatus = 'DIRTY'; }],
    ['the repair itself', w => { w.pr.closingIssuesReferences = [{ number: 1981 }]; }],
    ['a recovery that waits for this issue', w => { w.issues[0]!.body += `\nDepends on: #${w.task.issue}\n`; }],
    ['an unreadable issue list', w => { w.offline = true; }],
  ];
  for (const [name, change] of cases) {
    const w = setup();
    change(w);
    expect(await w.poll(), name).toBe(true);
    expect(w.task.recovery, name).toBeUndefined();
    expect(w.calls, name).toEqual([]);
  }
});

it('accepts marks by workers and waits for every issue involved', async () => {
  const w = setup();
  w.logs[w.job] = failLine(broken, other);
  const byRun = recoveryIssue({ number: 1990, title: '定期の全件が落ちる', body: '', comments: [{ body: recoveryBody, author: { login: 'runner' }, viewerDidAuthor: true }] });
  const byMark = recoveryIssue({ number: 1991, title: 'main で毎回落ちる', body: `<!-- agent-runner-failed-test: ${other} -->` });
  w.issues = [byRun, byMark];
  expect(await w.poll()).toBe(false);
  expect(w.task.recovery!.issues).toEqual([1990, 1991]);
  byRun.state = 'CLOSED';
  expect(await w.poll()).toBe(false);
  expect(w.messages.at(-1)).toContain('復旧待ち: #1991 が閉じたら');
  expect(w.calls).toEqual([]);
  byMark.state = 'CLOSED';
  expect(await w.poll()).toBe(false);
  expect(w.calls).toHaveLength(1);
  expect(w.logReads).toBe(1);
});

it('keeps waiting while GitHub cannot be read, but hands over a failure that appears meanwhile', async () => {
  const w = setup();
  await w.poll();
  w.offline = true;
  await expect(w.poll()).rejects.toThrow('offline'); // The poll ends; nothing is launched.
  w.offline = false;
  expect(await w.poll()).toBe(false);
  w.pr.statusCheckRollup.push(check(w.run, 70, 'servers / mixed-2', 'FAILURE'));
  w.logs[70] = failLine(other);
  expect(await w.poll()).toBe(true);
  expect(w.task.recovery).toBeUndefined();
});

it('hands over a PR that conflicts with the repaired base, or already contains it', async () => {
  for (const change of [{ updateFails: 'merge conflict between base and head' }, { behindBy: 0 }]) {
    const w = setup();
    await w.poll();
    w.close();
    Object.assign(w, change);
    expect(await w.poll()).toBe(true);
    expect(w.task.recovery).toBeUndefined();
  }
});

it('gives no turn to a new head pushed while the base is still broken', async () => {
  const w = setup();
  await w.poll();
  w.push('pushed', queuedChecks(60));
  expect(await w.poll()).toBe(false);
  expect(w.messages).toContain(`全件の順番を渡しません（復旧待ち）: PR #${w.pr.number}`);
  expect(w.messages.at(-1)).toContain('復旧待ち: #1981');
  expect(w.calls).toEqual([]);
  // Its queued run would test the merge with the broken base, so it takes in the repair before it gets a turn.
  w.close();
  w.updateFails = 'offline';
  expect(await w.poll()).toBe(false);
  w.updateFails = '';
  expect(await w.poll()).toBe(false);
  expect(w.calls).toEqual([['pr', 'update-branch', '1977'], ['pr', 'update-branch', '1977']]);
  w.push('updated', queuedChecks(61));
  await w.poll();
  expect(w.calls.at(-1)).toEqual(['run', 'rerun', '61', '--failed']);
});

it('releases a waiting draft, and a pushed head that already contains the repair', async () => {
  const w = setup();
  await w.poll();
  w.pr.isDraft = true;
  w.push('pushed', queuedChecks(60));
  await w.poll();
  w.close();
  w.behindBy = 0;
  expect(await w.poll()).toBe(false);
  expect(w.task.recovery).toBeUndefined();
  await w.poll();
  expect(w.calls).toEqual([['run', 'rerun', '60', '--failed']]);
});
