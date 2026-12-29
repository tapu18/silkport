# エフェクトを 2 回に分けて付けると、間に進んだ tick だけ残り時間がずれる（#1853）

2026-12-29、公式サーバー 1.20.1・1.20.2 で確かめた。`effect give` を RCON で 2 回送ると、間に tick が進んだときだけ、先に付けた効果の `duration` が後の効果より短くなる。残り時間を含む文字列で効果を並べ替えると、順序が実行ごとに変わる。

- 根拠: [`versioned-grammar-effects-1-20.servers.test.ts`](../../../packages/bridge/src/versioned-grammar-effects-1-20.servers.test.ts)。2 つの付与の間に 3 tick 待つ
- エンティティが tick する場所で測っていた以前のテストに同じ待ちを入れると、1.20.2 の `active_effects` の順序が入れ替わり、CI の 1 回の失敗と同じ位置で落ちた（一時的なテストでの実測）。1.20.1 は、ずれてもずれなくても `speed` が先に並ぶため、同じ待ちでも落ちなかった
- [tick しない場所](1794-java-still-chunk.md)では、待っても `duration` は与えた 20000 のまま変わらない。記録も丸めずに比べられる
