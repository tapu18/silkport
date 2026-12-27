#!/usr/bin/env python3
"""Private JSONL input for macro tracing. Never publish the output.

Usage: python3 -I scripts/dump_macro_sources.py <worlds directory> > /tmp/macro-sources.jsonl
Each world/standalone pack is isolated; function IDs and commands are private.
Functions are those the world's version reads, overlays included, as in dump_commands.py (needs Node).
Enabled packs, pack priority and function tags are not resolved.
"""
import io, json, re, sys, zipfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from dump_commands import data_version, datapack_files, function_lines
import extract_command_blocks as ex


def scan(z, scope, emit):
    names = z.namelist()
    levels = [n for n in names if n == 'level.dat' or n.endswith('/level.dat')]
    def functions(prefix, dv, world):
        for archive, _pf, source, name in datapack_files(z, prefix, dv):
            if source != 'fn':
                continue
            path = name[len(prefix):] if archive is z else name
            match = re.search(r'(?:^|/)data/([^/]+)/functions?/(.*)\.mcfunction$', path)
            ident = match.group(1) + ':' + match.group(2)
            for line in function_lines(archive.read(name).decode('utf-8', 'replace')):
                emit({'scope': world, 'function': ident, 'cmd': line})
    if levels:
        for i, level in enumerate(levels):
            base = level[:-len('level.dat')]
            world = scope + '/' + str(i)
            for c in ex.command_blocks(z, base):
                if c['cmd'].strip():
                    emit({'scope': world, 'function': None, 'cmd': c['cmd']})
            functions(base + 'datapacks/', data_version(z, base), world)
    elif 'pack.mcmeta' in names and any(n.startswith('data/') for n in names):
        functions('', None, scope)
    else:
        for i, name in enumerate(names):
            if name.lower().endswith('.zip') and 'resource' not in name.lower():
                try:
                    with zipfile.ZipFile(io.BytesIO(z.read(name))) as nested:
                        scan(nested, scope + '/' + str(i), emit)
                except (zipfile.BadZipFile, OSError):
                    pass


def main():
    src = Path(sys.argv[1])
    paths = sorted(src.glob('*.zip')) if src.is_dir() else [src]
    for i, path in enumerate(paths):
        with zipfile.ZipFile(path) as archive:
            scan(archive, str(i), lambda row: print(json.dumps(row, ensure_ascii=False)))


if __name__ == '__main__':
    main()
