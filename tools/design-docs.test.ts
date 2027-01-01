import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { brokenLinks, headingAnchors, sizeError, sizeLimit } from './design-docs.ts';

const root = join(import.meta.dirname, '..');
const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
  .split('\0').filter(path => path && existsSync(join(root, path)));
const markdown = tracked.filter(path => path.endsWith('.md'));
const read = (path: string) => readFileSync(join(root, path), 'utf8');

describe('設計の文書の大きさ（#1984）', () => {
  it('どの文書も上限を超えない', () => {
    const limited = markdown.filter(path => sizeLimit(path));
    expect(limited).toEqual(expect.arrayContaining(['docs/design.md', 'docs/runtime-architecture.md', 'docs/design/runtime.md']));
    expect(limited.map(path => sizeError(path, Buffer.byteLength(read(path)))).filter(Boolean)).toEqual([]);
  });

  it('上限を 1 バイトでも超えると、移す先を案内する', () => {
    expect(sizeError('docs/design.md', 60_000)).toBeUndefined();
    expect(sizeError('docs/design.md', 60_001)).toContain('docs/design/');
    expect(sizeError('docs/runtime-architecture.md', 20_001)).toContain('docs/runtime/');
    expect(sizeError('docs/runtime/execution.md', 60_001)).toContain('別の文書に分け');
    expect(sizeError('docs/findings.md', 1_000_000)).toBeUndefined();
  });
});

describe('文書のリンク', () => {
  it('Markdown の相対リンクが、あるファイルと見出しを指す', () => {
    expect(markdown.flatMap(path => brokenLinks(root, path, read(path)))).toEqual([]);
  });

  it('コードと文書の本文に書いた docs/design/・docs/runtime/ のパスがある', () => {
    const missing = tracked.filter(path => /\.(ts|md|ya?ml|sh|py)$/.test(path) && !path.startsWith('tools/design-docs')).flatMap(path =>
      [...read(path).matchAll(/docs\/(?:design|runtime)\/[\w-]+\.md/g)]
        .filter(([target]) => !existsSync(join(root, target))).map(([target]) => `${path}: ${target}`));
    expect(missing).toEqual([]);
  });

  it('ないファイルと見出しを見つける', () => {
    const text = '# 見出し（#1）\n\n[a](#見出し1) [b](#ない) [c](ない.md) [d](https://example.com/#x)\n\n```md\n[e](#例)\n```\n';
    expect(brokenLinks(root, 'docs/x.md', text)).toEqual(['docs/x.md: #ない（見出しがない）', 'docs/x.md: ない.md（docs/ない.md がない）']);
  });

  it('見出しのアンカーを GitHub と同じ形にする', () => {
    expect([...headingAnchors('## 5.12 Tier3 の書き直し\n## `a_b`・c\n## x\n## x\n')]).toEqual(['512-tier3-の書き直し', 'a_bc', 'x', 'x-1']);
  });
});
