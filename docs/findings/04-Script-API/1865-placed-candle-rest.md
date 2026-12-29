# ろうそくを置くと、残りのスタックから `can_place_on`・`can_break` が消える（#1865）

BDS 1.26.71.1 で 2026-12-29 に測った。根拠の欄の意味は次のとおり。

- **テスト**：[loot-adventure.servers.test.ts](../../../packages/runtime-host/src/loot-adventure.servers.test.ts)、シナリオ [convert/loot-adventure](../../../scenarios/convert/loot-adventure.json)（Java 26.3）と [convert/loot-adventure-1-20-5](../../../scenarios/convert/loot-adventure-1-20-5.json)。3 回とも Java の記録と一致した
- **使い捨て**：擬似プレイヤーで置く一時的なスクリプト。リポジトリにはない。各 1 回

| 事実 | 根拠 |
| --- | --- |
| ろうそくを 2 個以上のスタックから 1 つ置くと、残りの `getCanPlaceOn()`・`getCanDestroy()` が空になる。アドベンチャーモードでは 2 つ目が置けない | 使い捨て。直す前のシナリオも、2 つ目を置けずに失敗した |
| サバイバル・アドベンチャー・クリエイティブのどれでも、置いてあるろうそくに重ねたときも同じ。名前と説明は残る | 使い捨て |
| 91 種のブロックのアイテムを置いた比較では、失うのは `red_candle`・`candle`・`sea_pickle` だけ。70 種は残り、ほかの 18 種はその置き方では比べられなかった（サトウキビ、吊り看板、スイレンの葉など） | 使い捨て |
| Java 1.20.5・26.3 では、残りのスタックの成分は変わらない | テスト |
| ルートテーブルの `set_components` で付けた `can_place_on`・`can_break` は、`loot give` で BE のアイテムに届く。名指ししたブロックだけを壊せ、その上にだけ置ける | テスト |
| 26.3 のルートテーブルに 1.20.5 の項目名（`functions`・`function`）を書くと、読み込みは成功し、成分も個数も付かない | 使い捨て（シナリオの下書き） |

変換後は、ランタイム（`placed-rest.ts`）が `playerInteractWithBlock` の後に、置く前のスタックの 2 つの一覧を残りへ戻す。
