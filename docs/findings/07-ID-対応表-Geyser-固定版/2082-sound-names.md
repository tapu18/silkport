# 対応表の行き先の BE の音は実在するか（#2082）

2027-01-01 に、BDS 1.26.71.1 と、`npm run setup:mappings` の対応表（Geyser `03224e6`。行き先は重複を除いて 1,699 種類）で測った。

## BDS では、存在しない名前を見分けられない

架空の名前 `je2be.no_such_sound` と、行き先の 1,699 種類の結果は、どの経路でもすべて同じだった。

| 経路 | 結果（1,700 種類とも） |
| --- | --- |
| `Dimension.runCommand` の `playsound` | 成功件数 1。エラーなし |
| `Entity.runCommand` の `playsound` | 成功件数 1。エラーなし |
| 変換したワールドのランタイムが委譲した `playsound`（架空の名前と `mob.cow.say` の 2 つで確認） | `store result`・`store success` とも 1。対照の、対象がいない `playsound` は 0 |
| `Dimension.playSound`・`Player.playSound` | 例外なし。返る `soundEventId` は渡した名前のまま、`durationInfo` は `undefined` |

- `world.soundDefinitionRegistry.getDefinitions()` は 0 件だった（リソースパックなしのワールド）。サーバーから音の名前の一覧は引けない
- サーバーのログに警告もエラーも出なかった

根拠は `poc/sound-names/`（`sound-names.servers.test.ts` と `results.json`）。コマンドの結果は #90 の実測と同じ。

## 公式サンプルの定義との照合

BDS で決められないので、Mojang の公式サンプル `bedrock-samples` の `resource_pack/sounds/sound_definitions.json` と照合した。

| 項目 | 値 |
| --- | --- |
| コミット | `8f675ac1018d3c170a8cc1027421275c7867ad2b`（`version.json` の最新は 1.26.70.3） |
| SHA-256 | `c3ec1bc22d7c9da4f0b269d98912bef5555ee51d06b62cc50e15f0a4c6ebc6c8` |
| 定義の数 | 2,101 |
| 行き先のうち、定義があるもの | 1,699 種類すべて。どれも音を 1 つ以上持つ |
| 行き先のうち、定義がないもの | 0 |
| 架空の `je2be.no_such_sound` | 定義なし |

定義が指す音のファイルも、同じコミットのファイル一覧で調べた。1,636 種類は全部のファイルがある。残りの 63 種類は 1 つもない。内訳は音楽（`music.*`）31、レコード（`record.*`）22、ネザーの環境音（`ambient.*`）10。この 63 種類は、名前の定義はあるが、ファイルの実在はこの資料では確かめられない。

照合の手順。版を上げたときも、コミットを替えて同じように確かめられる。定義ファイルは権利上、リポジトリにも生成物にも入れない。

```sh
curl -sSfo /tmp/sound_definitions.json https://raw.githubusercontent.com/Mojang/bedrock-samples/8f675ac1018d3c170a8cc1027421275c7867ad2b/resource_pack/sounds/sound_definitions.json
node -e '
const read = file => JSON.parse(require("fs").readFileSync(file, "utf8"));
const definitions = read("/tmp/sound_definitions.json").sound_definitions;
const names = [...new Set(Object.values(read("servers/mappings/mappings.json").sounds))];
console.log(names.length, names.filter(name => !definitions[name]?.sounds?.length));
'
# 1699 []
```

## 許諾作品が使う 28 種類

[許諾台帳](../../world-permissions.md)の 3 作品（巻き戻しサテライト ver1.4、Reversi v1.1.0、脱出10秒前 v1.0）の `playsound` は 167 行・28 種類。**28 種類とも、行き先は実在する**（定義があり、定義が指すファイルも全部ある）。

| Java の音 | BE の音 | 行 |
| --- | --- | ---: |
| `block.beacon.activate` | `beacon.activate` | 13 |
| `block.beacon.deactivate` | `beacon.deactivate` | 7 |
| `block.chest.open` | `random.chestopen` | 2 |
| `block.end_portal_frame.fill` | `block.end_portal_frame.fill` | 12 |
| `block.metal.place` | `dig.stone` | 2 |
| `block.note_block.basedrum` | `note.bd` | 4 |
| `block.note_block.bass` | `note.bass` | 1 |
| `block.note_block.bell` | `note.bell` | 1 |
| `block.note_block.bit` | `note.bit` | 2 |
| `block.note_block.hat` | `note.hat` | 1 |
| `block.note_block.pling` | `note.pling` | 1 |
| `block.redstone_torch.burnout` | `random.fizz` | 18 |
| `block.sand.place` | `place.sand` | 3 |
| `block.wool.place` | `place.cloth` | 2 |
| `entity.arrow.hit_player` | `random.orb` | 9 |
| `entity.chicken.egg` | `mob.chicken.plop` | 5 |
| `entity.enderman.teleport` | `mob.endermen.portal` | 12 |
| `entity.experience_orb.pickup` | `random.orb` | 21 |
| `entity.iron_golem.attack` | `mob.irongolem.throw` | 8 |
| `entity.iron_golem.damage` | `mob.irongolem.crack` | 1 |
| `entity.iron_golem.hurt` | `mob.irongolem.hit` | 5 |
| `entity.iron_golem.repair` | `mob.irongolem.repair` | 1 |
| `entity.item.pickup` | `random.pop` | 5 |
| `entity.player.levelup` | `random.levelup` | 23 |
| `item.armor.unequip_wolf` | `armor.unequip_wolf` | 2 |
| `item.trident.return` | `item.trident.return` | 4 |
| `ui.button.click` | `random.click` | 1 |
| `ui.toast.challenge_complete` | `random.toast` | 1 |

## 確かめていないこと

サーバーの実測と定義の照合だけで、クライアントで鳴るか、Java の音に似ているかは確かめていない。
