# 色・書式付きの目的の表示名（#787）

対象: Java 26.3、BDS 1.26.71.1。
根拠: `packages/runtime-host/src/score-display.servers.test.ts`、`packages/bridge/src/rewrite.servers.test.ts`。

- Java で `objectives modify … displayname` に色・太字の付いた文字と、色の違う文字の並びを設定した。成否と戻り値は中核と一致した。`scoreboard.dat` から読み戻した表示名も、中核が持つ `§` コード付きの文字（`§6§lStyled`、`§aA§rB`）と一致した。
- BDS で `objectives add styled dummy {text:"順位",color:"gold",bold:true}` をランタイムから実行した。目的が作られ、`ScoreboardObjective.displayName` は `§6§l順位` をそのまま返した。スコアも書き込めた。再起動した後も表示名とスコアは同じだった。
- BDS のコマンド `scoreboard objectives add styled dummy "§6§lShown"` は受理された。

クライアントの画面での見た目は比べていない。
