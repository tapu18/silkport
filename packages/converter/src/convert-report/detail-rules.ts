// 警告の detail（core・変換器の英語の理由）を、Markdown に出す日本語の文に対応づける（#1498）。
// 文面から警告コードを決める reason-rules.ts と違い、コード・JSON の形には影響しない。値（キー・ID・パス）はそのまま残す。
import { isJapanese } from "./text.ts";
import { USED_LOSS } from "./used-loss.ts";

/** `$1` などは一致した部分に置き換える。 */
type DetailRule = [pattern: RegExp, text: string];

/** 理由の前に付く分類や場所。読み飛ばしても、続く理由の意味は変わらない。 */
const PREFIX = /^(?:unsupported (?:entity|block) NBT: |Error: |(?:bossbar|scoreboard|summon|data|tellraw|title): (?=\S+: )|(?:name|nbt text component): |the root filter |nbt= )/;

/** エンティティで読み書きできないキーごとの理由（core の entity_nbt/fields.ts・virtual.ts） */
const ENTITY_KEYS: Record<string, string> = {
  Glowing: "発光の輪郭は BE にない", Silent: "音を出さない設定は BE にない", Pose: "BE の防具立ての関節の角度は読み書きできない",
  PersistenceRequired: "消えない設定は BE では召喚のときにしか決められない", CanPickUpLoot: "アイテムを拾うかどうかは BE のモブの動作で決まる",
  DeathLootTable: "倒したときのドロップは BE のモブの定義で決まる", Fixed: "BE の額縁はブロックで、固定の設定がない",
  FromBucket: "バケツから出したかどうかを BE は知らせない", IsImmuneToZombification: "ゾンビ化しない設定を BE は知らせない",
  CanBreakDoors: "ドアを壊すかどうかは BE のモブの動作で決まる", Sitting: "お座りの指示の状態を BE は知らせない",
  OnGround: "接地の状態は読めるが、書き込めない", fall_distance: "落下距離は読めるが、書き込めない", FallDistance: "落下距離は読めるが、書き込めない",
  SleepTimer: "睡眠の状態は読めるが、書き込めない", facing: "絵画を別の壁に向け直せない", NoAI: "AI の停止は、歩くモブの一部でしか再現しない",
  Marker: "防具立てのマーカー化は BE にない",
};
const DROP_CHANCES = "装備を落とす確率は BE にない", DISABLED_SLOTS = "防具立てのスロットの固定（DisabledSlots）は BE にない";
const COMPONENTS = "成分（components）のうち調べられるのは custom_data・custom_model_data・damage・enchantment_glint_override・item_name・bundle_contents・profile だけ";
const KNOWN_ITEM = "スロットに、変換やコマンドが持たせたのでないアイテムが入っていると失敗する。そのアイテムは、ID（と整数の count）で絞り込んで id か count を読む形でだけ調べられる";

const RULES: DetailRule[] = [
  // エンティティ NBT の読み取り
  [/^reading an entity's whole NBT is not supported$/, "NBT 全体を読んでいる。NBT 全体を読めるのは、種類を落下アイテムと書いた対象だけ"],
  [/^entity NBT path (.*?) is not supported; readable keys are /, "$1 は読み取れないキー・パス"],
  [/^(?:\w+: )?(HandItems|ArmorItems) is a legacy field replaced by equipment in Java 1\.21\.5$/, "$1 は、Java 1.21.5 で equipment に置き換わった旧版のキー"],
  [/^(?:(\w+): )?Bedrock has no per-entity equipment drop chance API$/, DROP_CHANCES],
  [/^(?:(\w+): )?Bedrock has no Java armor stand DisabledSlots bitmask$/, DISABLED_SLOTS],
  [/^cannot read ((?:Item|SelectedItem|Inventory|equipment)\S*); only /, `$1 は条件で調べられない。${COMPONENTS}`],
  [/^cannot read (\S+) of entities other than players$/, "$1 を条件で調べられるのは、プレイヤーだけ"],
  [/^cannot read equipment of entities other than players and type= /, "equipment を条件で調べられるのは、プレイヤーと、type= で種類を絞った防具立て・ゾンビ・スケルトン・ピグリン・村人・銅ゴーレムだけ"],
  [/^cannot read active_effects that name an effect twice$/, "active_effects の条件に、同じ効果を 2 回書いている"],
  [/^cannot read an empty active_effects$/, "active_effects が空であることは調べられない"],
  [/^cannot read active_effects by anything but the id$/, "active_effects の条件で調べられるのは、効果の id だけ"],
  [/^cannot read active_effects: no Bedrock effect for (\S+)$/, "$1 に当たる効果が BE にない"],
  [/^cannot read BlockState\.(\S+); Java 26\.3 saves id and properties$/, "BlockState の条件で調べられるのは id と properties だけで、$1 は調べられない"],
  [/^cannot read (\S+)\. Supported fields are /, "$1 はセレクタの nbt= で調べられない"],
  [/^cannot read (\S+)$/, "$1 は条件で調べられない"],
  [/^item component (\S+) cannot be read(?: from a Bedrock container)?$/, "アイテムの成分 $1 は読み取れない"],
  [/^item predicate refers to an unavailable component$/, "アイテムの絞り込みに、読み取れない成分がある"],
  [/^(\S+) of (\S+) cannot be compared in a root filter$/, "$2 の $1 は条件で調べられない"],
  [/^(\S+) of a player cannot be read; /, "プレイヤーの $1 は読み取れない。Java のプレイヤーの持ち物は Inventory にある"],
  [/^(\S+): the runtime reads more than the id and the count only of items /, `$1 の読み取りは、${KNOWN_ITEM}`],
  [/^(\S+) of (\S+) cannot be read: Bedrock gives it no equippable component, /, "$2 の装備（$1）は BE で読み取れない"],
  [/^entity selector (.+) is not supported$/, "対象 $1 を選べない"],
  [/^the source entity selector is not supported$/, "取得元のエンティティを選べない"],
  // エンティティ NBT の書き込み
  [/^mixed-field item merges cannot be applied atomically$/, "アイテムの欄とほかのキーを、1 回の merge で同時に書き換えている"],
  [/^writable fields of the Item of a dropped item or a frame are id, count and components$/, "落下アイテム・額縁の Item で書き換えられるのは id・count・components だけ"],
  [/^Item\.(\S+) has no fields$/, "Item.$1 の中のキーを指定している"],
  [/^write Item\.components as a value in the command, or copy the whole Item$/, "Item.components 全体は、値をコマンドに直接書くときにだけ書き換えられる"],
  [/^name the component of the item$/, "Item.components の中の成分を、名前で指定していない"],
  [/^item component (\S+) cannot be removed$/, "アイテムの成分 $1 は取り除けない"],
  [/^item component (\S+) cannot be edited in part$/, "アイテムの成分 $1 の一部だけを書き換えることはできない"],
  [/^removing a legacy equipment list or its elements is unsupported$/, "HandItems・ArmorItems とその要素は取り除けない"],
  [/^a legacy equipment list takes a whole stack at an index, or the whole list$/, "HandItems・ArmorItems は、番号で選んだアイテム全体か、リスト全体でだけ書き換えられる"],
  [/^Java player NBT cannot be modified$/, "プレイヤーの NBT は、Java でも書き換えられない"],
  [/^variant: removing a painting's variant is unsupported$/, "絵画の絵柄（variant）は取り除けない"],
  [/^(\w+): (?:writable fields|removable paths) include /, "$1 は書き換えられないキー"],
  [/^writable fields include /, "書き換え先が、対応していないキー・パス"],
  [/^removable paths include /, "取り除く対象が、対応していないキー・パス"],
  [/^numeric stores need a vector component, a numeric field or a path inside data$/, "store の格納先が、数を 1 つ入れられるキーでない"],
  [/^data modify \.\.\. (\w+) cannot replace an entity's whole NBT$/, "data modify の $1 でエンティティの NBT 全体は書き換えられない"],
  [/^writing entity NBT \(data (\w+) entity\) is not supported/, "data $1 entity の、この操作・取得元の組み合わせには対応していない"],
  [/^copying entity NBT into data (.+) is not supported$/, "エンティティの NBT を data $1 で写すことはできない"],
  [/^data modify storage \.\.\. (\w*) from entity is not supported$/, "エンティティの NBT を storage へ写す、この書き方（$1）には対応していない"],
  [/^unsupported entity NBT source$/, "値の取得元がエンティティ・ブロック・storage のどれでもない"],
  [/^(\w+): the runtime has no slots to write on (\S+)$/, "$2 の装備（$1）は書き換えられない"],
  [/^(\w+): only one slot can change in a command; /, "$1 の 2 つ以上のスロットを、1 つのコマンドで書き換えている"],
  [/^(\w+): only the id, the count, .+ of a stack can be written$/, "$1 に書き込めるのは、アイテムの id・count と、components の custom_data・custom_model_data・damage だけ"],
  [/^Bedrock tags must be nonempty and shorter than 256 characters$/, "空か 256 文字以上のタグは、BE のエンティティに付けられない"],
  // ブロック NBT
  [/^reading the whole block NBT is not supported$/, "ブロックの NBT 全体を読んでいる"],
  [/^block key (\S+) is not exposed$/, "ブロックの $1 は読み取れない"],
  [/^block key (\S+) cannot be written$/, "ブロックの $1 は書き換えられない"],
  [/^blockState is compared only by the name of a block /, "動いているピストンの blockState は、BE で見分けられるブロックの種類だけを、マクロでない行で調べられる"],
  [/^item key (\S+) is not exposed$/, "アイテムの $1 は調べられない。調べられるのは id・count・Slot・components だけ"],
  [/^written book field (\S+) is not exposed$/, "記入済みの本の $1 は調べられない。調べられるのは author と title だけ"],
  [/^the path must start with Items$/, "ブロックのパスが、キーの名前で始まっていない"],
  [/^(\S+) is a list and has no key (\S+)$/, "$1 はリストで、$2 というキーはない"],
  [/^Java 1\.21\.2 and later have no block key Lock$/, "容器の鍵のキーは、Java 1.21.2 から Lock でなく lock"],
  [/^no unambiguous Bedrock item mapping for (\S+)$/, "$1 に当たる BE のアイテムを 1 つに決められない"],
  [/^the legacy item tag needs a conversion to item components: (.+)$/, "旧版のアイテムの tag のうち、新しい形に直せないキーがある: $1"],
  [/^the legacy item tag needs a conversion to item components$/, "旧版のアイテムの tag を、新しい形に直せない"],
  [/^a legacy stack without items is not supported$/, "個数が 0 以下のアイテムを書いている"],
  [/^(\S+) needs a bundle, not (\S+)$/, "$1 を、バンドルでない $2 に付けている"],
  [/^data modify \.\.\. (\w*) is not supported$/, "data modify のこの書き方（$1）には対応していない"],
  [/^computed values are not supported$/, "書き込む値が、コマンドに直接書いた値でも、ほかの NBT から写す値でもない"],
  [/^missing (?:source position|block position|storage target)$/, "対象の座標か storage を読み取れない"],
  [/^invalid merge value$/, "merge の値が複合タグでない"],
  [/^lock condition: /, "容器の鍵（lock）の条件に、BE で調べられない項目がある"],
  // 表示エンティティの値
  [/^transformation: matrix decomposition supports /, "transformation が 16 個の数の行列で、回転や軸ごとに違う拡大を含む"],
  [/^transformation: a rotation of length zero /, "transformation の回転が、長さ 0 の四元数になっている"],
  [/^text: expected a JSON text component$/, "text が JSON テキストとして読めない"],
  [/^CustomName requires a static text component for nameTag$/, "名前（CustomName）に、固定の文字でない成分（セレクタ・スコア・nbt など）がある"],
  // セレクタ・ブロックの条件・execute
  [/^name=: the runtime cannot read the Java name of (.+) without a CustomName; /, "CustomName のない $1 の Java の名前を読み取れない"],
  [/^ambiguous block state: (\S+) \((.+)\)$/, "$1 の状態 $2 が、BE のブロックに残らない"],
  [/^unsupported selector argument: (.+) \((.+)\)$/, "$2 のセレクタの引数 $1"],
  [/^unsupported execute step: (.+)$/, "$1"],
  [/^unsupported fluid (\S+)$/, "$1 は、作品の版の Java にない流体の ID"],
  [/^(?:unsupported|ambiguous) block tag: (.+)$/, "ブロックタグ $1"],
  [/^missing predicate (.+)$/, "predicate $1 が、どのデータパックにもない"],
  // 注意（動くが、差が残る）
  [/^(\S+): the runtime reads this path only when the target is a player; /, "$1 を読み取れるのは、対象がプレイヤーのときだけで、ほかの対象では失敗する"],
  [/^(\S+): the runtime reads this path only when the target is a player or one of (.+?); /, "$1 を読み取れるのは、対象がプレイヤーか $2 のときだけで、ほかの対象では失敗する"],
  [/^(\S+): the runtime reads this path only when the target is one of (.+?); /, "$1 を読み取れるのは、対象が $2 のときだけで、ほかの対象では失敗する"],
  [/^(\S+): without a filter with the item id, the line fails /, `$1 の読み取りは、${KNOWN_ITEM}`],
  [/^display: typed NBT retained; /, "補間・明るさ・影・表示範囲と、Java の文字の配置は再現しない"],
  [/^display: TextPrimitive approximates /, "文字の不透明度・揃え・折り返し・軸ごとに違う回転や拡大・一方向の向き追従が Java と異なる。表示数の上限を超えると出ない"],
  [/^Invulnerable: Bedrock has no cancelable damage event for (\S+)$/, "$1 が受けるダメージを、BE では打ち消せない"],
  [/^Invulnerable: Bedrock breaks armor stands /, "BE では、防具立てが壊れるのを止められない"],
  [/^Health: clamped to the native Bedrock health range/, "BE の体力の範囲に収める"],
  [/^Age: Bedrock cannot give this type an age$/, "この種類の成長までの時間は設定できない"],
  [/^\w+: implemented for armor stands only$/, "防具立てでだけ再現する"],
  [/^\w+: expected an integer boolean$/, "値が整数の真偽値でない"],
  [/^\w+: no generic Bedrock setter for this Java entity state$/, "この状態を設定する方法が BE にない"],
  [/^Bedrock cannot seat (\S+) on a display$/, "$1 は表示エンティティに乗せられない"],
  // ランタイム専用コマンド
  [/^(?:experience|xp): BE keeps at most (\d+) levels$/, "BE のプレイヤーは $1 レベルまでしか持てない"],
  ...Object.entries(USED_LOSS).map(([loss, reason]): [RegExp, string] => [new RegExp(`^scoreboard: unsupported score form: criterion (\\S+): use ${loss}$`), `判定基準 $1（${reason}）`]),
  [/^score criterion (\S+): full resistance hides the damage$/, "判定基準 $1 は、耐性 V 以上で 0 になった、命令によらないダメージを数えない"],
  [/^scoreboard: unsupported score form: criterion (\S+)$/, "判定基準 $1"],
];

/** 英語の理由の日本語の文。対応づけていない理由は undefined。 */
function translate(reason: string): string | undefined {
  const source = /^block source: (.+)$/s.exec(reason)?.[1];
  if (source) {
    const inner = translate(source);
    return inner && `取得元のブロック: ${inner}`;
  }
  for (const [pattern, text] of RULES) {
    const match = pattern.exec(reason);
    if (match) return text.replace(/\$(\d)/g, (_, index: string) => match[Number(index)] ?? "");
  }
  const key = isJapanese(reason) ? undefined : /^(\w+): /.exec(reason)?.[1];
  if (key && Object.hasOwn(ENTITY_KEYS, key)) return `${key}: ${ENTITY_KEYS[key]}`;
  const prefix = PREFIX.exec(reason)?.[0];
  return prefix ? translate(reason.slice(prefix.length)) : undefined;
}

/** コードの文（message）が理由をすべて述べていて、detail に足す情報がないコード */
const STATED = new Set(["DP_FRAME_SELECTOR", "DP_FRAME_ITEM_TYPE", "DP_BOAT_SELECTOR", "DP_DROPPED_ITEM_REPLACED", "DP_DROPPED_ITEM_NBT", "DP_EXECUTE_TARGET", "DP_EXECUTE_ATTACKER"]);
/** ENTITY_* の文は detail のキーごとに作る。*_RUNTIME_COMMAND_* は形ごとにコードが分かれている（#838）。 */
export const statesReason = (code: string): boolean => STATED.has(code) || code.startsWith("ENTITY_") || /_RUNTIME_COMMAND_/.test(code);

/** 日本語の文の後ろに core の理由を付けた detail */
const WRAPPED = /^(summon NBT (?:未対応|近似)キー: \S+|容器の配置を変換できない)(?: \((.+)\)|: (.+))$/s;

/** 日本語の detail。後ろに付いた英語の理由は日本語にし、できなければ除く。 */
function japanese(detail: string): string {
  const [, text, listed, following] = WRAPPED.exec(detail) ?? [];
  const reason = listed ?? following;
  if (!text || !reason) return detail.replace(/^unsupported (?:entity|block) NBT: /, "");
  const described = translate(reason)?.replace(/^\w+: /, "") ?? (isJapanese(reason) ? reason : undefined);
  return described ? `${text}（${described}）` : text;
}

const RUNTIME_COMMAND = /^unsupported runtime command: ((\w+): .*)$/s;
const CALLED_FUNCTION = new Set(["DP_FUNCTION_OMITTED", "DP_FUNCTION_MISSING"]);
/** ID だけの detail（除外した関数、読めないタグなど）は、日本語でなくても作者に必要な値として出す。 */
const IDS = /^#?[\w.-]+:[\w./-]+(?:, #?[\w.-]+:[\w./-]+)*$/;

/** Markdown の「詳細」に出す文。英語の内部の理由は日本語に対応づけ、できないものは undefined にして出さない。 */
export function describeDetail(code: string, detail: string): string | undefined {
  if (CALLED_FUNCTION.has(code)) return `呼び出し先 ${detail}`;
  if (IDS.test(detail)) return detail;
  const [, runtime, command] = RUNTIME_COMMAND.exec(detail) ?? [];
  // ランタイムの理由は、日本語を含んでも英語の内部の文が前に付く。
  if (runtime) return translate(runtime) ?? (statesReason(code) ? undefined : `${command} コマンドの未対応の形`);
  const translated = statesReason(code) ? undefined : translate(detail);
  return translated ?? (isJapanese(detail) ? japanese(detail) : undefined);
}
