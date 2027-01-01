# 翻訳の文への引数の入れ方（#2069）

対象: Java 26.3。2027-01-01。
根拠: [`translation-parts.servers.test.ts`](../../../packages/bridge/src/translation-parts.servers.test.ts)。翻訳のないキーは、キー自体が文のひな形になる。これを使い、`scoreboard objectives add` の応答に出る表示名で 18 形を調べた。中核の `translationParts` の結果は全部の形で一致した。

- `%s` は出た順に、`%1$s` は番号で引数を取る。番号つきは `%s` の順番を進めない（`%2$s then %s` は `Y then X`）
- `%%` は `%` になる
- 引数が足りない、番号が 0、`%d` などほかの書式、単独の `%` のどれかがあると、文全体がひな形のまま出る

`%d` を含む言語ファイルの文をクライアントが `%s` と読むかは、この方法では調べられない（未確認）。
