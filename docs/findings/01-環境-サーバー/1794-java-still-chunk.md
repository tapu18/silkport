# 強制読み込みしたチャンクの隣では、エンティティを選べるが tick しない（#1794）

2026-12-29、公式サーバー 1.18.2・1.19・1.19.1・1.19.2・1.19.3・1.19.4・1.20・1.20.4 で確かめた。RCON の 1 コマンドごとに tick が進みうるので、召喚した直後の値を別のコマンドで読む測定では、この場所を使うと値が動かない。

- 根拠: [`versioned-grammar-before-1-20.servers.test.ts`](../../../packages/bridge/src/versioned-grammar-before-1-20.servers.test.ts) の `tnt_old`・`tnt_new`・`effect_negative`（召喚と読み取りの間に 3 tick 待つ）。配置は `forceload add 1024 0` と、隣のチャンクの `1048 40 8`（スポーン地点から離す）
- TNT の `Fuse` は 200 のまま、`Fuse` が 0 の TNT は爆発せず、`Duration:-1` のエフェクトも消えない。`data get`・`data merge`・`effect give`・`item replace`・`attribute` は効く
- 1.19・1.19.1・1.19.2 では、`if block` が読み込み済みを示した直後に、召喚したエンティティがまだ選べないことがあった。1.19.4・1.20・1.20.4 の `execute if loaded` は、この場所では 60 秒待っても成立しなかった。待つときは、目印のエンティティを召喚し、セレクタで選べるまで待つ
