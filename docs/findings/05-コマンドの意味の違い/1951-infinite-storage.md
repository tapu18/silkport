# storage に残る無限大と NaN（#1951）

Java 26.3 で測った。無限大はシナリオ [`datapack/storage-infinite-saved`](../../../scenarios/datapack/storage-infinite-saved.json)（`.java.json`）、NaN は `packages/bridge/src/initial-storage.servers.test.ts`。

- `execute store result storage … float|double` で作った無限大は、storage にも marker の `data` にも置け、保存と再起動の後も `string` で `Infinityf`・`-Infinityd` などと読める。リストの要素でも同じ。
- `data get storage … <パス> 1` の結果は、`-Infinityd` で -2147483648。
- 保存ファイルに書いた NaN（float・double）を、Java は読み込み、`NaNf`・`NaNd` と読ませ、もう一度保存する。同じ NaN をもう一度 `set` すると `Nothing changed` になるので、NaN どうしは等しい。
- SNBT の `NaNf` は文字列になり、`1e999d` は構文エラーになる（この 2 つは手元の RCON で 1 回確かめた。テストはない）。NaN をコマンドだけで作る方法は見つけていない。

BE 側は、ランタイムの確定と復元、変換のどちらでも、無限大と NaN を `["number","Infinity"]` などの形で保存する（`packages/core/src/command/ir-codec.ts`）。BDS 1.26.71.1 でも、上のシナリオの値が再起動の後に Java の記録と一致した。
