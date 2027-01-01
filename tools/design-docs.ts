import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const kilobyte = 1000;

/** 1 回で読める大きさに保つ文書の上限（バイト）。超えたら上限を上げず、細部を移す（#1984）。 */
export function sizeLimit(path: string): { bytes: number; advice: string } | undefined {
  if (path === 'docs/design.md') {
    return { bytes: 60 * kilobyte, advice: '実装の細部を docs/design/ の節の文書へ移し、決めたことと契約だけを残してください' };
  }
  if (path === 'docs/runtime-architecture.md') {
    return { bytes: 20 * kilobyte, advice: '実装の細部を docs/runtime/ の文書へ移し、境界と契約だけを残してください' };
  }
  if (/^docs\/(design|runtime)\/[^/]+\.md$/.test(path)) {
    return { bytes: 60 * kilobyte, advice: '見出しの単位で同じディレクトリの別の文書に分け、元の文書か索引からリンクしてください' };
  }
  return undefined;
}

export function sizeError(path: string, bytes: number): string | undefined {
  const limit = sizeLimit(path);
  if (!limit || bytes <= limit.bytes) return undefined;
  return `${path} が ${bytes} バイトで、上限の ${limit.bytes} バイトを超えています。${limit.advice}（docs/workflow.md「作業する」）`;
}

function withoutFences(markdown: string): string {
  return markdown.replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1[ \t]*$/gm, '');
}

/** GitHub が見出しに付けるアンカー。 */
export function headingAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>();
  for (const [, heading] of withoutFences(markdown).matchAll(/^#{1,6}\s+(.+?)\s*$/gm)) {
    const base = heading!.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replaceAll(' ', '-');
    let anchor = base;
    for (let count = 1; anchors.has(anchor); count++) anchor = `${base}-${count}`;
    anchors.add(anchor);
  }
  return anchors;
}

/** Markdown の相対リンクのうち、ファイルか見出しがないもの。`path` は `root` からの相対パス。 */
export function brokenLinks(root: string, path: string, markdown: string): string[] {
  const source = join(root, path);
  const text = withoutFences(markdown).replace(/`[^`\n]*`/g, '');
  const broken: string[] = [];
  for (const [, link] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z][a-z+.-]*:/i.test(link!)) continue;
    const [file, anchor] = decodeURIComponent(link!).split('#') as [string, string?];
    const target = file ? resolve(dirname(source), file) : source;
    if (target !== source && !existsSync(target)) broken.push(`${path}: ${link}（${relative(root, target)} がない）`);
    else if (anchor && target.endsWith('.md')) {
      const content = target === source ? markdown : readFileSync(target, 'utf8');
      if (!headingAnchors(content).has(anchor)) broken.push(`${path}: ${link}（見出しがない）`);
    }
  }
  return broken;
}
