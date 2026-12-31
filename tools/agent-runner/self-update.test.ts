import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished } from 'vitest';
import { parseImports, traceImports } from '../import-trace.ts';
import { checkoutBlockers, codeWarning, lockChanged, recoverySteps } from './self-update.ts';

describe('self-update with a changed package-lock.json (#2049)', () => {
  it('is not held back by the lock file, but still by uncommitted changes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'je2be-self-update-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const run = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args],
      { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const git = async (args: string[]) => run(...args);
    const commit = (lock: string) => { writeFileSync(join(dir, 'package-lock.json'), lock); run('add', '.'); run('commit', '-m', lock); };
    run('init');
    run('symbolic-ref', 'HEAD', 'refs/heads/main'); // `init -b` needs Git 2.28.
    commit('old');
    run('update-ref', 'refs/remotes/origin/main', 'HEAD');
    expect(await lockChanged(git, 'main')).toBe(false);
    commit('new');
    run('update-ref', 'refs/remotes/origin/main', 'HEAD');
    run('reset', '--hard', 'HEAD~1');
    expect(await lockChanged(git, 'main')).toBe(true);
    expect(await checkoutBlockers(git, 'main')).toEqual([]);
    writeFileSync(join(dir, 'package-lock.json'), 'edited');
    expect(await checkoutBlockers(git, 'main')).toEqual(['checkout に未コミットの変更がある']);
  });

  // The runner updates its checkout without npm ci, so what runs there must work with outdated node_modules.
  // If this fails, drop the package, or make checkoutBlockers hold the update back when that package changes.
  it('loads no npm package from the runner or the scripts PM runs in its checkout', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const files = traceImports([
      'tools/agent-runner.ts', 'tools/decisions.ts', 'tools/milestone-blockers.ts',
      ...readdirSync(join(root, 'tools/agent-runner')).filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts')).map(name => `tools/agent-runner/${name}`),
    ], root);
    expect([...files]).toEqual(expect.arrayContaining(['tools/decisions-board.ts', 'tools/flaky-tests.ts', 'tools/milestone-blockers-graph.ts']));
    const packages = [...files].filter(file => file.endsWith('.ts')).flatMap(file => {
      const source = readFileSync(join(root, file), 'utf8');
      const exported = [...source.matchAll(/^\s*export\s+(?!type\s)(?:\*[^;]*?|\{[^}]*\})\s+from\s+["']([^"']+)["']/gm)].map(match => match[1]!);
      return [...parseImports(source).map(item => item.specifier), ...exported]
        .filter(specifier => !/^(node:|\.)/.test(specifier)).map(specifier => `${file}: ${specifier}`);
    });
    expect(packages).toEqual([]);
  });
});

describe('self-update recovery steps (#614)', () => {
  it('tells the owner to pull, npm ci and restart when an older runner was held back by package-lock.json', () => {
    const { steps, ownerAction } = recoverySteps('main', ['package-lock.json が変わっている（npm ci が要る）']);
    expect(ownerAction).toBe(true);
    expect(steps).toEqual([
      '管理プログラムを止める（Ctrl+C）。root の checkout で `git pull --ff-only && npm ci` を実行する',
      '`npm run agents` で管理プログラムを起動し直す',
    ]);
  });

  it('gives restart without npm ci when the runner is unsupervised or disabled', () => {
    for (const reason of ['設定 selfUpdate が false', 'npm run agents（監視プロセス）を通さずに起動している']) {
      const { steps } = recoverySteps('main', [reason]);
      expect(steps[0]).toContain('`git pull --ff-only`');
      expect(steps.join()).not.toContain('npm ci');
      expect(steps.at(-1)).toContain('`npm run agents`');
    }
  });

  it('fixes the checkout first and says no restart is needed when only the checkout blocks', () => {
    const { steps, ownerAction } = recoverySteps('dev', ['checkout が dev ではなく topic にいる', 'checkout に未コミットの変更がある']);
    expect(ownerAction).toBe(true);
    expect(steps[0]).toContain('`git switch dev`');
    expect(steps[1]).toContain('`git status`');
    expect(steps.at(-1)).toContain('再起動は不要');
  });

  it('needs no owner action while only a CLI is running', () => {
    const { steps, ownerAction } = recoverySteps('main', ['CLI が実行中: #7 の worker']);
    expect(ownerAction).toBe(false);
    expect(steps).toEqual(['実行中の CLI の終了を待つ（操作は不要）']);
  });

  it('puts numbered steps into the PM warning and keeps the existing instructions', () => {
    const warning = codeWarning('main', ['package-lock.json が変わっている（npm ci が要る）']);
    expect(warning).toContain('復旧手順: 1. 管理プログラムを止める');
    expect(warning).toContain('2. `npm run agents`');
    expect(warning).toContain('巡回を中止する指示ではない');
    expect(warning).toContain('自動の npm install / npm ci は行わない');
  });
});
