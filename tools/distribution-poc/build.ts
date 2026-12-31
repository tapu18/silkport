// 配布形の試作（#352）。変換器を JS に束ね、Node と jlink した JRE を添えたディレクトリを作る。配布はしない。
// 使い方: node tools/distribution-poc/build.ts <linux|win32> <作るディレクトリ> <node の実行ファイル> <jlink> [<対象 OS の jmods>]
import { build, type Plugin } from "esbuild";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const [os, out, node, jlink, jmods] = process.argv.slice(2);
if ((os !== "linux" && os !== "win32") || !out || !node || !jlink || (os === "win32" && !jmods)) throw new Error("usage: build.ts <linux|win32> <out> <node> <jlink> [<jmods>]");
if (existsSync(out)) throw new Error(`出力が既にあります: ${out}`);
const app = resolve(out);
mkdirSync(app, { recursive: true });

// 変換器は資材を import.meta.url からの相対で探す。束ねた後も、元のファイルの位置を指すように置き換える。
const originalLocations: Plugin = {
  name: "original-locations",
  setup({ onLoad }) {
    onLoad({ filter: /\.ts$/ }, ({ path }) => {
      if (path.includes("node_modules")) return undefined;
      const location = JSON.stringify(relative(root, path).replaceAll("\\", "/"));
      return { loader: "ts", contents: readFileSync(path, "utf8").replaceAll("import.meta.url", `new URL(${location}, __app).href`) };
    });
  },
};
await build({
  absWorkingDir: root, outdir: app, outExtension: { ".js": ".mjs" }, plugins: [originalLocations],
  entryPoints: { app: "tools/distribution-poc/launcher.ts", setup: "tools/setup-converter.ts", cli: "packages/converter/src/cli.ts" },
  bundle: true, format: "esm", platform: "node", target: "node24", external: ["esbuild", "typescript", "@minecraft/*"],
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const __app = import.meta.url; const require = __createRequire(import.meta.url);' },
});

const files = [
  "LICENSE", "THIRD_PARTY_NOTICES.md", "tools/servers.json", "tools/java-grammars.json",
  "packages/converter/assets", "packages/converter/src/chunker-block-overrides.json", "packages/runtime-host/pack",
  // BE 側の実装（--rewrites）の型検査と、ランタイムの入力のハッシュの照合が読む
  "packages/runtime-host/src", "packages/core/src", "packages/core/package.json",
];
for (const file of files) cpSync(join(root, file), join(app, file), { recursive: true, filter: source => !/\.test\.ts$/.test(source) });

// ネイティブの実行ファイルを持つ esbuild と typescript は束ねず、対象の OS のものを入れる。
const { packages } = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")) as { packages: Record<string, { version: string }> };
const names = ["esbuild", "typescript", "@minecraft/server", "@minecraft/server-ui", "@minecraft/common", "@minecraft/vanilla-data"];
writeFileSync(join(app, "package.json"), JSON.stringify({
  name: "silkport-poc", version: "0.0.0", private: true, type: "module", bin: { silkport: "app.mjs" },
  dependencies: Object.fromEntries(names.map(name => [name, packages[`node_modules/${name}`]!.version])),
}, null, 2) + "\n");
execFileSync("npm", ["install", `--os=${os}`, "--cpu=x64", "--ignore-scripts", "--no-audit", "--no-fund", "--no-package-lock"], { cwd: app, stdio: "inherit" });
// rewrite-api.ts の型が @je2be/core を参照する。リポジトリでは npm の workspaces がリンクを作る。
cpSync(join(app, "packages/core"), join(app, "node_modules/@je2be/core"), { recursive: true });

// resolveJava が最初に見る場所に置く。
const modules = ["java.se", "jdk.unsupported", "jdk.zipfs", "jdk.jfr", "jdk.crypto.ec"];
mkdirSync(join(app, "servers"));
execFileSync(jlink, [...(jmods ? ["--module-path", jmods] : []), "--add-modules", modules.join(","),
  "--strip-debug", "--no-header-files", "--no-man-pages", "--compress", "zip-6", "--output", join(app, "servers", "jre")], { stdio: "inherit" });

const executable = os === "win32" ? "node.exe" : "node";
mkdirSync(join(app, "node"));
copyFileSync(node, join(app, "node", executable));
if (os === "win32") {
  writeFileSync(join(app, "silkport.cmd"), '@echo off\r\n"%~dp0node\\node.exe" "%~dp0app.mjs" %*\r\nset SILKPORT_EXIT=%ERRORLEVEL%\r\nif not defined SILKPORT_NO_PAUSE pause\r\nexit /b %SILKPORT_EXIT%\r\n');
} else {
  chmodSync(join(app, "node", executable), 0o755);
  writeFileSync(join(app, "silkport"), '#!/bin/sh\nhere=$(dirname "$(readlink -f "$0")")\nexec "$here/node/node" "$here/app.mjs" "$@"\n', { mode: 0o755 });
}
console.log(`ok: ${basename(app)}（${os}）`);
