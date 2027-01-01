## サーバーの管理・開発用の命令（#389）

Java 26.3 と BDS 1.26.71.1（2027-01-01）。固定版を上げた Java 26.4.1 でも、同じテストの結果は 26.3 の記録と一致した（#994）。Java は [`java.servers.test.ts`](../../../poc/server-admin-commands/java.servers.test.ts)（[結果](../../../poc/server-admin-commands/results.java.json)）、BE は [`bedrock.servers.test.ts`](../../../poc/server-admin-commands/bedrock.servers.test.ts)（[結果](../../../poc/server-admin-commands/results.bedrock.json)）で記録した。形ごとの方式は[台帳の上書き](../../compatibility-verdicts.jsonl)（`issue: 389`）にある。

対象は 28 命令の 100 形。許諾作品 3 本の 12,707 行（コマンドブロックと関数）では、`execute … run` の中を含めて 0 行だった。

### Java の関数で使えない命令（40 形）

`ban`・`ban-ip`・`banlist`・`pardon`・`pardon-ip`・`op`・`deop`・`kick`・`whitelist`・`save-all`・`save-on`・`save-off`・`stop`・`publish`・`unpublish`・`setidletimeout`・`transfer`・`jfr`・`perf`・`debug`・`datapack create` を 1 行でも含む関数は、`function-permission-level=2`（既定値）では関数ごと読み込まれない。コマンドブロックでは、試した `op`・`kick`・`stop`・`save-all`・`whitelist on`・`debug start` がどれも成功回数 0 だった。

BE では `op`・`deop`・`kick`・`whitelist`・`stop` の構文が Script の `runCommand` で通り、残りは構文エラーになる。`kick` は擬似プレイヤーに対して成功件数 1 を返した。

### Java の関数で使える命令（60 形）

| 命令 | Java の結果の値 | BE |
| --- | --- | --- |
| `list`・`list uuids` | プレイヤーの数（1 人で 1） | `list` は成功件数 1。`uuids` は構文エラー |
| `help list` | 1 | 成功件数 1 |
| `seed` | シードの下位 32 bit | 構文エラー |
| `version` | 1 | 構文エラー |
| `datapack list` | パックの数（`available` は無効なもの、`enabled` は有効なもの） | 構文エラー |
| `fetchprofile entity <プレイヤー>` | 1 | 構文エラー |
| `test …` | 試験のないワールドで `stop` は 1、`clearall`・`pos`・`locate *` は失敗 | 構文エラー |
| `reload` | 下の節 | 構文は通る（実行していない） |

`fetchprofile name`・`id` はアカウントの照会が外部へ出るため、構文だけを確かめた。

### `reload` と `datapack`

- 関数の中の `reload` は、同じ関数の残りの行が終わってから効く。次の行が読んだ `load` の回数は増えておらず、その後に全パックの `#minecraft:load` が 1 回動いた。
- スコアと、`reload` の前に入れた `schedule` の予約は残った。
- `datapack disable` の後は、そのパックの関数が動かず、残ったパックの `#minecraft:load` が 1 回動いた。無効なパックへの `disable` は失敗する。
- `datapack enable` で関数が戻り、全パックの `#minecraft:load` が 1 回動いた。

残りの作業は、`reload`・`list`・`seed` が #2215、読み込まれない関数の扱いが #2216。
