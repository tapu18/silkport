import { homedir } from 'node:os';
import type { Agent } from './agent.ts';
import type { Context } from './context.ts';
import type { GitHub } from './github.ts';
import type { Issue } from './policy.ts';
import type { Store } from './state.ts';

/** Launches of one CLI that keep failing before work (#2264). Kept apart from `limits`, whose entries only say until when to wait. */
export interface LaunchFailure {
  /** First and latest failure of the streak. */
  since: number;
  lastAt: number;
  /** Failed launches in a row, counting one per hold: parallel workers that fail together are one. */
  count: number;
  /** What the CLI said, already safe to publish. */
  message: string;
  /** Log file name of the latest failure in the runner's state directory. */
  log: string;
  /** The notice in the owner inbox. `commentId` is missing when gh did not tell it. */
  notified?: { commentId?: string };
  /** When a launch got through again. The notice is then completed and this entry deleted. */
  recoveredAt?: number;
}

/** One failure may be a passing outage; the second comes after a whole `limitWaitSeconds`. */
export const NOTIFY_AFTER = 2;
/** Starts every notice, so that the PM's early trigger can tell it from an owner's comment. */
export const launchFailureMarker = '<!-- agent-runner-launch-failure';

export const ongoing = (failure: LaunchFailure) => failure.count >= NOTIFY_AFTER && failure.recoveredAt === undefined;

/** The notices go to a public issue: drop addresses, keys and the home directory from the CLI's message. */
export function publishable(text: string): string {
  return text.replaceAll(homedir(), '~')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '(メールアドレス)')
    .replace(/\bsk-[\w*-]+/g, '(キー)')
    .replace(/`/g, "'").replace(/\s+/g, ' ').trim().slice(0, 300);
}

const logins: Record<Agent, string> = {
  claude: '`claude auth login` でログインし直す（または `claude setup-token` で作ったトークンを `CLAUDE_CODE_OAUTH_TOKEN` に設定し、管理プログラムを起動し直す）',
  codex: '`codex login` でログインし直す',
  agy: '対話の `agy` を起動してログインし直す',
};

/** What the owner has to do. */
export function launchRecovery(agent: Agent, message: string): string {
  return /authenticat|log ?in\b|logged out|unauthori[sz]ed|oauth|\b401\b/i.test(message)
    ? `認証切れの可能性があります。管理プログラムを動かしているマシンで ${logins[agent]}`
    : 'ログと設定（モデル名など）を確認する';
}

export const isoSeconds = (at: number) => new Date(at).toISOString().replace(/\.\d+Z$/, 'Z');

const markerOf = (agent: Agent, failure: LaunchFailure) => `${launchFailureMarker}:${agent}:${failure.since} -->`;

function notice(agent: Agent, failure: LaunchFailure): string {
  return [
    markerOf(agent, failure),
    `**管理プログラムの自動通知：\`${agent}\` の起動が、作業を始める前に続けて失敗しています**`,
    '',
    `- 最初の失敗：${isoSeconds(failure.since)}（${failure.count} 回目の失敗：${isoSeconds(failure.lastAt)}）`,
    `- 失敗の文面：\`${failure.message}\``,
    `- ログ：\`.git/agent-runner/${failure.log}\``,
    `- 対処：${launchRecovery(agent, failure.message)}`,
    ...(failure.recoveredAt === undefined ? [] : [`- **復旧：${isoSeconds(failure.recoveredAt)}**（対処は不要になりました）`]),
    '',
    `復旧するまで、\`${agent}\` を使う worker と PM 巡回は動きません。続く間は書き足さず、復旧したらこのコメントに時刻を足します。返信や転記は不要です。`,
  ].join('\n');
}

/**
 * Returns a function that brings the owner inbox in line with the recorded streaks. Call it once per poll: it
 * needs only gh, retries after an outage, and nothing it fails to do may stop the poll.
 */
export function createLaunchFailures({ config, log }: Pick<Context, 'config' | 'log'>, { api, comment, isTrusted, issue, json }: GitHub, { state, save }: Store) {
  const publish = async (agent: Agent, failure: LaunchFailure) => {
    const inboxes = await json<Pick<Issue, 'number'>[]>(['issue', 'list', '--state', 'open', '--label', 'owner-inbox', '--json', 'number']);
    if (inboxes.length !== 1) throw new Error(`ラベル owner-inbox の開いている Issue が ${inboxes.length} 件あります`);
    const inbox = await issue(inboxes[0]!.number);
    // A crash between commenting and saving must not repeat the notice.
    let url: string | undefined;
    for (const existing of inbox.comments) {
      if (existing.body.startsWith(markerOf(agent, failure)) && await isTrusted(existing)) url = existing.url ?? '';
    }
    url ??= await comment(inbox.number, notice(agent, failure));
    const commentId = /#issuecomment-(\d+)/.exec(url)?.[1];
    failure.notified = commentId ? { commentId } : {};
    await save();
    log(`${agent} の起動失敗が続いていることを #${inbox.number} に書きました`);
  };
  const close = async (agent: Agent, failure: LaunchFailure) => {
    const id = failure.notified?.commentId;
    if (id) {
      try { await api(`repos/${config.repo}/issues/comments/${id}`, '--method', 'PATCH', '-f', `body=${notice(agent, failure)}`); }
      catch (error) { if (!/\(HTTP 404\)/.test(String(error))) throw error; } // Someone deleted the notice.
    }
    if (state.failures?.[agent] === failure) delete state.failures[agent];
    await save();
  };
  return async () => {
    for (const [agent, failure] of Object.entries(state.failures ?? {}) as [Agent, LaunchFailure][]) {
      try {
        if (failure.recoveredAt !== undefined) await close(agent, failure);
        else if (ongoing(failure) && !failure.notified) await publish(agent, failure);
      } catch (error) { log(`${agent} の起動失敗を受付に反映できません（次の巡回で再試行）: ${String(error)}`); }
    }
  };
}
