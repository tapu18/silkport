import { actionsJob } from './checks.ts';
import type { Context } from './context.ts';
import { openRecoveries, testNames } from './full-ci.ts';
import type { GitHub } from './github.ts';
import { checksFailed, failures, fullQueueResult, needsWorkerNow, waitsForCi } from './policy.ts';
import type { PullRequest, WorkflowRun } from './policy.ts';
import type { Store, Task } from './state.ts';

/** The new head may take a while to show after an update request. */
const updateLagMs = 15 * 60_000;

/**
 * A PR whose failed tests all fail on the base too needs no judgement (#2006): it waits until the open recovery issues
 * that track them close, and then takes in the base. Returns a function that is true while the PR waits; false leaves
 * the PR to the rest of review.ts, which launches a worker for a failure.
 */
export function createRecoveryWait({ config, log }: Pick<Context, 'config' | 'log'>, github: GitHub, { save }: Pick<Store, 'save'>) {
  const { api, gh, issue, jobLog } = github;
  // Finished jobs never change, so read their logs once per process rather than on every poll.
  const read = new Map<string, string[]>();
  /** The tests behind every failed check, or undefined if a failure is anything else (setup, a timeout, another service). */
  const failedTests = async (pr: PullRequest): Promise<string[] | undefined> => {
    const names = new Set<string>();
    for (const check of failures(pr)) {
      if (check.name === 'servers / result') continue; // Only sums up the other jobs.
      const id = actionsJob(check, config.repo);
      if (id === undefined || check.conclusion !== 'FAILURE') return undefined;
      if (!read.has(id)) read.set(id, testNames(await jobLog(Number(id))));
      if (!read.get(id)!.length) return undefined;
      for (const name of read.get(id)!) names.add(name);
    }
    return names.size ? [...names] : undefined;
  };
  /** The open recovery issues that together track every test, or undefined. */
  const recoveriesFor = async (task: Task, pr: PullRequest, tests: string[]): Promise<number[] | undefined> => {
    const open = await openRecoveries(github);
    // Two repair PRs could wait for each other, so a repair always gets its worker.
    const own = new Set([task.issue, ...pr.closingIssuesReferences.map(ref => ref.number)]);
    if (open.some(({ number }) => own.has(number))) return undefined;
    const usable = open.filter(recovery => !recovery.dependencies.some(number => own.has(number)));
    if (!tests.every(test => usable.some(({ tracks }) => tracks(test)))) return undefined;
    return usable.filter(({ tracks }) => tests.some(tracks)).map(({ number }) => number);
  };
  const forget = async (task: Task) => {
    if (!task.recovery) return;
    delete task.recovery;
    await save();
  };

  return async (task: Task, pr: PullRequest, runs: WorkflowRun[]): Promise<boolean> => {
    const lead = `#${task.issue} PR #${pr.number}`;
    const { updating } = task.recovery ?? {};
    // The update arrived, or this is another PR.
    if (task.recovery && (task.recovery.pr !== pr.number || (updating && updating.headSha !== pr.headRefOid))) await forget(task);
    // The worker's push starts another CI; until the base is fixed, the record keeps that one from getting a turn.
    if (needsWorkerNow(pr)) return false;
    const failed = checksFailed(pr);
    const queued = !failed && fullQueueResult(pr) === 'waiting';
    if (!queued && waitsForCi(pr, runs)) return false;
    if (failed) {
      if (pr.isDraft) return false; // Work may be left whatever the tests say.
      try {
        const tests = await failedTests(pr);
        if (!tests) { await forget(task); return false; }
        if (!task.recovery || !tests.every(test => task.recovery!.tests.includes(test))) {
          const issues = await recoveriesFor(task, pr, tests);
          if (!issues) { await forget(task); return false; }
          task.recovery = { pr: pr.number, tests, issues };
          await save();
        }
      } catch (error) {
        // A PR that already waits keeps waiting; the next poll reads again.
        log(`${lead} 落ちたテストと復旧 Issue を照合できません。${task.recovery ? '復旧待ちを続けます' : 'worker に渡します'}: ${String(error)}`);
        return task.recovery !== undefined;
      }
    }
    const { recovery } = task;
    if (!recovery) return false;
    const open: number[] = [];
    for (const number of recovery.issues) if ((await issue(number)).state === 'OPEN') open.push(number);
    if (open.length) {
      if (!failed && !queued) return false; // Nothing to wait for but the merge.
      log(`${lead} 復旧待ち: ${open.map(number => `#${number}`).join('、')} が閉じたら ${config.base} を取り込みます（${config.base} でも落ちるテスト: ${recovery.tests.join('、')}）`);
      return true;
    }
    if (!failed && !queued) { await forget(task); return false; }
    if (recovery.updating && Date.now() - recovery.updating.at < updateLagMs) { log(`${lead} ${config.base} の取り込みの反映待ち`); return true; }
    const { behind_by } = await api<{ behind_by: number }>(`repos/${config.repo}/compare/${encodeURIComponent(pr.baseRefName)}...${pr.headRefOid}`);
    if (behind_by === 0) { await forget(task); return false; } // It failed with the repair in, or may queue as it is.
    // Persist before invoking gh: a lost response can still mean the update was accepted.
    recovery.updating = { headSha: pr.headRefOid, at: Date.now() };
    await save();
    log(`${lead} 復旧 Issue ${recovery.issues.map(number => `#${number}`).join('、')} が閉じたので、worker を起動せず ${pr.baseRefName} を取り込みます`);
    try { await gh(['pr', 'update-branch', String(pr.number)]); }
    catch (error) {
      // A queued PR has no failure to hand over. Its conflict shows as DIRTY on a later poll.
      log(`${lead} ${pr.baseRefName} を取り込めません。${failed ? 'worker に渡します' : '次の巡回以降にやり直します'}: ${String(error)}`);
      if (failed) { await forget(task); return false; }
      delete recovery.updating;
      await save();
    }
    return true;
  };
}
