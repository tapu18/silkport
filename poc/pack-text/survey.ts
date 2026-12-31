// #1760: which characters and keys of the bundled resource pack the texts of a world use. Reads the worlds, writes nothing.
// node poc/pack-text/survey.ts <world ZIP or directory>...
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deserializeCommandIR } from "@je2be/core";
import { collectDatapacks } from "../../packages/converter/src/datapacks.ts";
import { layOverlays, readPackMetadata } from "../../packages/converter/src/datapack-metadata.ts";
import { extractWorldZip } from "../../packages/converter/src/world-zip.ts";
import { JavaWorld } from "../../packages/converter/src/java-world.ts";
import { readDatapackZip } from "../../packages/converter/src/zip.ts";

/** Resource formats of the versions of the permitted works (#1639). */
const FORMATS: Record<number, [number, number]> = {3700: [22, 0], 3837: [32, 0]};
const count = (values: Iterable<string>) => {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]));
};
/** Values of a string field in a command, also inside texts stored as strings. */
const field = (source: string, key: string) => [...source.matchAll(new RegExp(`\\b${key}\\\\*["']?\\s*:\\s*\\\\*["']([^"'\\\\]*)`, "g"))].map(match => match[1]!);

function pack(file: string, dataVersion: number) {
  const files = readDatapackZip(file), metadata = readPackMetadata(files) as {overlays?: {entries?: unknown[]}} | undefined;
  const format = FORMATS[dataVersion];
  if (!format) throw Error(`no resource format for ${dataVersion}`);
  layOverlays(files, metadata?.overlays?.entries ?? [], format, "assets", () => {});
  const json = (path: string) => JSON.parse(files.get(path)!.toString("utf8"));
  const paths = [...files.keys()].filter(path => path.startsWith("assets/"));
  return {
    fonts: Object.fromEntries(paths.filter(path => /\/font\/.+\.json$/.test(path)).map(path => [path, json(path).providers as Record<string, any>[]])),
    languages: Object.fromEntries(paths.filter(path => /\/lang\/.+\.json$/.test(path)).map(path => [path, json(path) as Record<string, string>])),
    textShaders: paths.filter(path => /\/shaders\/core\/rendertype_text[^/]*\.vsh$/.test(path)),
  };
}

for (const input of process.argv.slice(2)) {
  const scratch = mkdtempSync(join(tmpdir(), "je2be-survey-"));
  try {
    let dir = input;
    if (statSync(input).isFile()) extractWorldZip(input, dir = join(scratch, "world"));
    const world = new JavaWorld(dir), version = world.dataVersion()!;
    const {packs, report} = collectDatapacks(world.dir);
    const lines = packs.flatMap(({functions}) => Object.values(functions).flat()).map(line => {
      const read = deserializeCommandIR(line);
      if (!read.ok) throw Error(read.diagnostic);
      return read.document.ir.source;
    });
    // Without the grammar of the version there are no lines at all.
    if (!lines.length) throw Error(`no function lines. Run npm run setup:grammars for DataVersion ${version}: ${JSON.stringify(report.diagnostics.slice(0, 3))}`);
    const shows = lines.filter(line => /\b(font|translate)\b\\*["']?\s*:/.test(line));
    const resources = join(world.dir, "resources.zip"), found = existsSync(resources) ? pack(resources, version) : undefined;
    const keys = shows.flatMap(line => field(line, "translate"));
    const table = Object.assign({}, ...Object.entries(found?.languages ?? {}).filter(([path]) => path.endsWith("/en_us.json")).map(([, values]) => values)) as Record<string, string>;
    const providers = Object.values(found?.fonts ?? {}).flat();
    const spaces = Object.assign({}, ...providers.filter(({type}) => type === "space").map(({advances}) => advances)) as Record<string, number>;
    const advances = keys.flatMap(key => spaces[table[key] ?? ""] ?? []);
    console.log(JSON.stringify({
      dataVersion: version, functionLines: lines.length, linesWithFontOrTranslate: shows.length,
      commands: count(shows.map(line => /\b(title \S+ (?:title|subtitle|actionbar)|tellraw|data modify)\b/.exec(line)?.[1]?.replace(/ @\S+/, "") ?? "other")),
      fonts: count(shows.flatMap(line => field(line, "font"))),
      keys: {uses: keys.length, spaces: advances.length, negativeSpaces: advances.filter(n => n < 0).length, missing: keys.filter(key => !(key in table)).length, distinct: new Set(keys).size},
      pack: found && {
        fonts: Object.fromEntries(Object.entries(found.fonts).map(([path, list]) => [path, count(list.map(({type}) => type))])),
        bitmaps: providers.filter(({type}) => type === "bitmap").map(({height, ascent, chars}) => `${chars.join("")} height ${height} ascent ${ascent}`),
        languages: Object.fromEntries(Object.entries(found.languages).map(([path, values]) => [path, Object.keys(values).length])),
        textShaders: found.textShaders,
      },
    }, null, 1));
  } finally { rmSync(scratch, {recursive: true, force: true}); }
}
