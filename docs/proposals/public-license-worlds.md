# 公開ライセンスの配布マップの候補（#1962）

**未承認の提案。** 許諾台帳（[world-permissions.md](../world-permissions.md)）に登録する作品を所有者が選ぶための一覧で、登録ではない。ここに載っていても、ダウンロード・変換・解析はまだできない。

- 確認日はすべて 2026-12-31。公開ページ、README、LICENSE、リポジトリ直下のファイル名、リリースの説明だけを読んだ。作品は 1 本もダウンロード・展開・変換していない
- **ライセンスの解釈と、ワールド本体・素材に及ぶかは、すべて未確認。** 「表示」の列は、ページにそう書いてあるという意味
- 版・プレイ時間・規模は作者の説明の写しで、実測ではない。「記載なし」は、読んだ範囲に書かれていないという意味

## 結論

- 改変と再配布を認める表示があり、ワールドが配られている候補は 11 本（A が 4 本、B が 7 本）
- 1.21 以降とリソースパック同梱の層は埋まる。1〜3 時間のアドベンチャーに近いものは 2 本。**コマンドブロック主体の層は、小さい 1 本しか見つからなかった**
- 登録を勧めるのは、A の上から 3 本（Placeholder、A "normal" scape room、The Last Adventure）

## 候補

### A. 表示に食い違いが見つからなかった作品

足りない層を多く埋める順。

| 作品・作者 | 配布元 | 表示と根拠 | Java 版 | ジャンル・規模の手がかり | 登録前に確かめること |
| --- | --- | --- | --- | --- | --- |
| Placeholder（SimonDMC） | [GitHub](https://github.com/SimonDMC/Placeholder)、[作者のサイト](https://simondmc.com/placeholder) | MIT：[LICENSE](https://github.com/SimonDMC/Placeholder/blob/main/LICENSE)。README に「This map is released under the MIT license」 | 1.20.1 | 謎解き、1〜4 人、約 2 時間。4 レベル、音声つきの物語。リソースパックあり。リリースの ZIP は約 6 MB | リポジトリにあるのはデータパックとリソースパックで、ワールドはリリースの ZIP だけにある。音声の権利 |
| A "normal" scape room（CurrentSagrah） | [CurseForge](https://www.curseforge.com/minecraft/worlds/a-normal-scape-room) | CC BY 4.0：[同じページ](https://www.curseforge.com/minecraft/worlds/a-normal-scape-room)の表示と説明文。クレジットを条件に、商用も含めて共有と改変を認めると書いてある | 1.21〜1.21.1 | 脱出・謎解き・アスレチック、1 人用。ロビーと 3 章。リソースパック必須で ZIP に同梱。block display・item display のモデルを使う | 作者名の表示が条件。独自の音は「著作権フリー」とだけあり、出所の記載なし |
| The Last Adventure（jannispkz） | [CurseForge](https://www.curseforge.com/minecraft/worlds/the-last-adventure)、[GitHub](https://github.com/jannispkz/mc-the-last-adventure) | MIT：[LICENSE](https://github.com/jannispkz/mc-the-last-adventure/blob/main/LICENSE)。CurseForge の表示も MIT で一致 | 26.3 | アドベンチャー。6 つの試練（落下、SkyBlock、アスレチック、謎解き、闘技場、迷路）とボス 2 戦。データパック主体、リソースパックなし。ZIP は約 3 MB。時間の記載なし | 作者の説明では、建築もデータパックも AI が生成した。人が作る配布マップの書き方の標本としては偏る（推定） |
| untitled Parkour map（andrewghj） | [CurseForge](https://www.curseforge.com/minecraft/worlds/untitled-parkour-map) | CC BY 4.0：[同じページ](https://www.curseforge.com/minecraft/worlds/untitled-parkour-map)の表示と説明文 | 1.21.4 | アスレチック、4 レベル。簡単なコマンドブロックを使う。データパックとリソースパックの記載なし | 作者名の表示が条件。小さく、仕掛けは少ない見込み（推定） |

### B. 確かめる点が多い、または足りない層に合わない作品

| 作品・作者 | 配布元 | 表示と根拠 | Java 版 | ジャンル・規模の手がかり | A に入れない理由 |
| --- | --- | --- | --- | --- | --- |
| Floating Away（SimonDMC） | [GitHub](https://github.com/SimonDMC/Floating-Away)、[作者のサイト](https://simondmc.com/floating-away) | MIT：[LICENSE](https://github.com/SimonDMC/Floating-Away/blob/main/LICENSE)、README | 1.20.4 のみ | 謎解きアドベンチャー、40〜60 分、1〜4 人。ワールド本体がリポジトリにあり、リソースパックも同梱。ZIP は約 15 MB | スキンは別の人の作で、[リソースパックの別リポジトリ](https://github.com/SimonDMC/Floating-Away-RP)には LICENSE がない（README は本体の MIT を指す）。版は今の 3 本と重なる |
| Good Phantom（Fllamingosaurus / jarrodmmoore） | [GitHub](https://github.com/jarrodmmoore/Good-Phantom-Dev)、[CurseForge](https://www.curseforge.com/minecraft/worlds/good-phantom) | CC0 1.0：[LICENSE](https://github.com/jarrodmmoore/Good-Phantom-Dev/blob/main/LICENSE) | 26.4 | アクション、1〜24 人。6 つのステージに各 3 面。リソースパック必須で同梱。リポジトリは約 2.8 GB | **表示が食い違う**：CurseForge は「All Rights Reserved」。README に、曲の多くは借り物とある。作者への問い合わせが要る |
| Delvewright Campaigns（stellarfeline） | [GitHub](https://github.com/stellarfeline/delvewright-campaigns) | CC BY-SA 4.0：[LICENSE](https://github.com/stellarfeline/delvewright-campaigns/blob/main/LICENSE)、README | 1.21.11 | 物語つきの RPG、1〜4 人。README では 2〜3 時間の協力プレイ、代表作 Vesperhold は約 1 時間。リソースパックあり | ワールドの ZIP でなくサーバーのイメージで配り、初回起動時にワールドを作る。部品には GPL などの別の条件がある（[一覧](https://github.com/stellarfeline/delvewright-campaigns/blob/main/prefabs/LICENSE-ASSETS.md)）。継承の条件がある。説明では AI の生成ツールで作る |
| Fetchr（NeunEinser） | [GitHub](https://github.com/NeunEinser/bingo)、[CurseForge](https://www.curseforge.com/minecraft/worlds/fetchr) | MIT：[LICENCE](https://github.com/NeunEinser/bingo/blob/develop/LICENCE)。CurseForge の表示も MIT で一致 | 1.21〜26.3 の先行版（5.4-beta3 の説明） | サバイバルでアイテムを集めるビンゴ。リソースパックあり。ZIP は約 1 MB | 地形生成とサバイバルが中心で、配布マップの仕掛けの標本としては外れる（推定） |
| Jumpr（LluisJM） | [GitHub](https://github.com/LluisJM/jumpr) | MIT：[LICENSE](https://github.com/LluisJM/jumpr/blob/main/LICENSE) | 記載なし（リリースは 2026-08） | 対戦アスレチックのミニゲーム。リソースあり。ワールドの ZIP は約 13 MB | 複数人の対戦。建築・素材・曲は LICENSE の名義人と別の人の担当。市販のゲームを参考にしたと書いてある |
| Rematch（jarrodmmoore） | [GitHub](https://github.com/jarrodmmoore/Rematch-Dev) | MIT：[LICENSE](https://github.com/jarrodmmoore/Rematch-Dev/blob/main/LICENSE) | 記載なし（最終の更新は 2025-03） | 3 段階の対戦ミニゲーム。ワールド本体とリソースパックがリポジトリにある | 複数人の対戦。2020 年にチームで作った作品で、チーム全員の同意は読み取れない |
| Chunk Defense（Dutch-Devs） | [GitHub](https://github.com/Dutch-Devs/ChunkDefense) | MIT：[LICENSE](https://github.com/Dutch-Devs/ChunkDefense/blob/main/LICENSE) | 1.19 | 防衛。ワールド本体がリポジトリにある | README によると別の作者の 1.14.3 のマップの改作で、元の作品の条件が読み取れない。変換の対象としても低優先の版 |

## 足りない層ごとの候補の有無

| 層 | 有無 | 候補 |
| --- | --- | --- |
| 1.21 以降 | あり | A "normal" scape room、The Last Adventure、untitled Parkour map。B では Good Phantom、Delvewright Campaigns、Fetchr |
| コマンドブロック主体 | ほぼなし | untitled Parkour map だけ。コマンドブロックを使うとあるが、小さい。主体かどうかは未確認 |
| 1〜3 時間規模のアドベンチャー | 近いものがあり | Placeholder（約 2 時間、謎解き）。B では Delvewright Campaigns（1〜3 時間）。Floating Away は 40〜60 分で少し短い。The Last Adventure は時間の記載なし |
| リソースパック同梱 | あり | Placeholder、A "normal" scape room。B では Floating Away、Good Phantom、Delvewright Campaigns、Fetchr、Jumpr、Rematch |

コマンドブロック主体の層は、公開ライセンスを待つより、作者への個別の依頼（#48）で探すほうが見込みがある（推定）。Git で管理して公開する作者は、データパックで書くことが多いため。

## 一覧に入れなかったもの

| 理由 | 例 |
| --- | --- |
| Fabric の MOD が要る | [cpgo](https://github.com/fustcoma/cpgo)（MIT、コマンドブロック主体） |
| ワールドがなく、データパックだけ | [New Dragon Tower](https://github.com/Gamed1er/MCDP-New-Dragon-Tower)、[MC-RPG](https://github.com/SuitoShizuku/MC-RPG)、[fallen_world](https://github.com/RobinBoers/fallen_world)（いずれも MIT） |
| 1.18.1 以前で、対象の版の外 | [The Farthest Abyss](https://github.com/Dahesor/The-Farthest-Abyss)（MIT、1.17.1）、[Lesmor](https://github.com/Ausxh/lesmor)（MIT、1.15〜1.16）、[Waterdrop Trainer](https://github.com/Vovan-VE/mcmap-waterdrop-trainer)（MIT、1.16.1） |
| 版の記載がなく、2020 年から更新がない | [The Acropolis Journey](https://github.com/MythologyMaps/TheAcropolisJourney)（MIT、戦闘と謎解き） |
| 他者の地形や作品を元にしている | [world-of-minecraft](https://github.com/kirbycope/world-of-minecraft)、[Nail Redux](https://github.com/DarkCurseBreaker/Toolbox)（いずれも MIT） |
| GPL-3.0（ワールドへの適用と継承の範囲の判断が要る） | [Pillars of Fortune](https://github.com/JesKi13567/Pillars-of-Fortune)（1.21.11、26.3〜26.4）、[Until Dawn Breaks](https://github.com/K4pselll/Until-Dawn-Breaks)、[Berry Hunt](https://github.com/finalsingularity/berry-hunt) |
| 段階3 の対象で、段階1・2 の間は取得しない | The Sky Blessing（[design.md](../design.md) 1 章・7 章） |

## 探し方

| 場所 | 見方 | 結果と限界 |
| --- | --- | --- |
| GitHub | リポジトリ検索。`minecraft` と map / world / adventure / puzzle / escape / horror / parkour / rpg / story / CTM / dungeon / map jam、「配布マップ」「配布ワールド」「地图 数据包」を、`license:`（MIT、CC0、CC BY、CC BY-SA、Unlicense、Apache-2.0、GPL-3.0）、`language:mcfunction`、`topic:minecraft-map` と組み合わせた | 主な収穫はここ。1 検索あたり更新順に 50〜60 件まで。語の組み合わせは一部だけ。`map command blocks` では配布マップは出なかった。ライセンスを自動判定できないリポジトリは漏れる |
| CurseForge（Worlds） | Web 検索と、個別ページ 8 件 | 一覧にはライセンスが出ず、アドベンチャーだけで 3,048 件ある。全件は見ていない。見た範囲では「All Rights Reserved」が多い |
| minecraft-mcworld.com | サイトを絞った Web 検索 1 回 | 登録済みの「脱出10秒前」のほかに、Java 版で条件に合うものは出なかった |
| Planet Minecraft | Web 検索だけ | ページの自動取得は拒否された（403）。検索結果に出た CC の作品は、非営利（NC）か改変禁止（ND）の条件つきだった |
| minecraftmaps.com | Web 検索だけ | ページの自動取得は拒否された（403）。検索結果からはライセンスを読み取れなかった |
| itch.io | サイトを絞った Web 検索 1 回 | 結果なし |

## 登録するときの手順

1. 所有者が登録する作品を選ぶ
2. 選んだ作品だけをダウンロードし、ZIP の中のライセンス表示が配布ページと食い違わないこと、第三者の素材に別の条件がないことを確かめる（台帳の「運用」8）
3. 食い違いがなければ、SHA-256、Java 版（DataVersion）、ライセンスの表示の場所、条件を台帳に書く。あれば登録せずに所有者へ戻す
