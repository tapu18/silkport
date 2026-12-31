# 呼ばれた関数の行とスクリプトのメモリ（#1987）

合成 JE データパック（配布マップの文面は使わない）を製品の経路で変換し、毎 tick 4 個ずつ、まだ呼んでいない関数をマクロで呼ぶ。スクリプトの確保量は BDS の診断の記録（`diagnostics-capture-auto-start`）の `Malloc Size` から取る。結果は `results.json`、解釈は `docs/findings/08-性能/1987-function-line-memory.md`。

```sh
# CI と同じ検証（4 万行を 1 度ずつ。閉じず、確保量が 230 MB より小さいこと）
npx vitest run --config vitest.servers.config.ts poc/function-memory
# 記録（合否にしない）
JE2BE_FUNCTION_MEMORY_OUTPUT=<出力.json> JE2BE_FUNCTION_MEMORY_LINES=10000,20000,40000 npx vitest run --config vitest.servers.config.ts poc/function-memory
```

- `JE2BE_FUNCTION_MEMORY_ROUNDS`：全関数を何周呼ぶか
- `JE2BE_FUNCTION_MEMORY_WITHOUT`：`keep`（捨てない、#1987 の前と同じ）、`closures`、`skips` をコンマで並べて切る
- `JE2BE_FUNCTION_MEMORY_LIMIT`：復元したまま持てる文字数。小さくすると入れ替えを速く繰り返す
