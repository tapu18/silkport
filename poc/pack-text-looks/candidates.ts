// The texts to compare on a real client (#2070): what each number shows, and what the owner answers.
import { glyph, type CellSize } from "./glyphs.ts";

export interface Candidate {
  number: number;
  place: "title" | "actionbar";
  /** On the sign */
  label: string;
  rawtext: object[];
  /** What is sent, for the table */
  note: string;
  ask: string;
  /** Answered once in Japanese and once in English */
  languages?: boolean;
}

export const languageFiles: Record<string, string> = {
  "texts/languages.json": JSON.stringify(["en_US", "ja_JP"]),
  "texts/en_US.lang": [
    "looks.plain=English text", "looks:colon.key=English text", "looks.args=%s wins, %s loses", "looks.order=first %1$s, second %2$s",
    "looks.lines=English line 1\\nEnglish line 2", "looks.english=Only in en_US", "",
  ].join("\n"),
  "texts/ja_JP.lang": [
    "looks.plain=日本語の文", "looks:colon.key=日本語の文", "looks.args=%s の勝ち、%s の負け", "looks.order=2 番目 %2$s、1 番目 %1$s",
    "looks.lines=日本語の 1 行目\\n日本語の 2 行目", "",
  ].join("\n"),
};

const sizes: readonly CellSize[] = [16, 32, 64, 128];
const text = (value: string) => [{text: value}];
/** `|` around 1, 2, 4 and 8 of a character */
const gaps = (char: string) => `|${[1, 2, 4, 8].map(count => char.repeat(count)).join("|")}|`;
const line = (part: string, eighth: string) => (part.repeat(7) + eighth).repeat(8);
const pictureLine = line(glyph("bar"), glyph("yellowBar")), letterLine = line("あ", "８");
const allSizes = `A${sizes.map(size => `${glyph("frame", size)}あ`).join("")}`;
const wrapped = "折り返すか。折り返すなら、1 行目の黄色の数。画面からはみ出すか", wrappedLetters = "折り返すか。折り返すなら、1 行目の「８」の数。画面からはみ出すか";

export const candidates: readonly Candidate[] = [
  {number: 1, place: "title", label: "ふつうの文字", rawtext: text("AあBあ■"), note: "対照：ふつうの文字 `AあBあ■`", ask: "そのまま見えるか"},
  ...sizes.map((size, index): Candidate => ({number: 2 + index, place: "title", label: `絵 ${size} px`, rawtext: text(`Aあ${glyph("frame", size).repeat(2)}あA`),
    note: `\`Aあ\`、${size} ピクセルの枠の絵 2 個、\`あA\``, ask: "枠の四辺と、左上の赤・右下の青が見えるか。高さは「あ」の何倍か。「あ」より上か下にずれるか。絵どうし、絵と字の間にすき間があるか"})),
  {number: 6, place: "title", label: "絵 4 種を並べる", rawtext: text(allSizes), note: "16・32・64・128 ピクセルの枠の絵を「あ」で区切る", ask: "4 つの大きさは同じか。違うなら、どれが大きいか。ぼやけるものはあるか"},
  {number: 7, place: "actionbar", label: "絵 4 種を並べる", rawtext: text(allSizes), note: "6 と同じ", ask: "6 と同じ。「あ」に対する大きさは 6 と同じか"},
  {number: 8, place: "title", label: "左半分だけの絵", rawtext: text(`A${glyph("leftHalf").repeat(3)}A`), note: "左半分だけが白く、右半分が透明な絵 3 個", ask: "白い縦長の四角が、すき間を空けて 3 つ並ぶか、つながって 1 つに見えるか"},
  {number: 9, place: "title", label: "上・中・下の線", rawtext: text(`あ${glyph("top")}${glyph("middle")}${glyph("bottom")}あ`), note: "升の上・中・下だけに横線がある絵", ask: "3 本が段違いに見えるか。「あ」の上端・中央・下端と比べてどの高さか"},
  {number: 10, place: "title", label: "色 白い絵", rawtext: text(`${glyph("white")} §c${glyph("white")}字 §a${glyph("white")}字`), note: "白い四角に、色なし・`§c`（赤）・`§a`（緑）", ask: "四角の色が、白・赤・緑に変わるか。「字」の色は変わるか"},
  {number: 11, place: "title", label: "色 4 色の絵", rawtext: text(`${glyph("quarters")} §c${glyph("quarters")}字 §0${glyph("quarters")}字`), note: "4 色（左上赤・右上緑・左下青・右下白）の絵に、色なし・`§c`（赤）・`§0`（黒）", ask: "1 つ目が 4 色に見えるか。2 つ目と 3 つ目は 1 つ目と違うか。違うならどう見えるか"},
  {number: 12, place: "title", label: "絵 64 個の線", rawtext: text(pictureLine), note: "余白のある短い横線の絵 64 個。8 個ごとに黄色", ask: wrapped},
  {number: 13, place: "actionbar", label: "絵 64 個の線", rawtext: text(pictureLine), note: "12 と同じ", ask: wrapped},
  {number: 14, place: "title", label: "文字 64 個", rawtext: text(letterLine), note: "対照：「あ」64 個。8 個ごとに「８」", ask: wrappedLetters},
  {number: 15, place: "actionbar", label: "文字 64 個", rawtext: text(letterLine), note: "対照：14 と同じ", ask: wrappedLetters},
  {number: 16, place: "title", label: "空白", rawtext: text(gaps(" ")), note: "`|` の間に空白 1・2・4・8 個", ask: "間隔が 2 倍ずつ広がるか。同じ幅に縮むか"},
  {number: 17, place: "actionbar", label: "空白", rawtext: text(gaps(" ")), note: "16 と同じ", ask: "16 と同じ"},
  {number: 18, place: "title", label: "枠の絵の幅", rawtext: text(gaps(glyph("frame"))), note: "対照：`|` の間に枠の絵 1・2・4・8 個", ask: "16 の空白の間隔は、この絵の何個分か（おおよそ）"},
  {number: 19, place: "title", label: "透明な絵", rawtext: text(gaps(glyph("clear"))), note: "`|` の間に完全に透明な絵 1・2・4・8 個", ask: "間隔は 18 と同じか、狭いか、ないか"},
  {number: 20, place: "title", label: "ほぼ透明な絵", rawtext: text(gaps(glyph("faint"))), note: "`|` の間に不透明度 1/255 の絵 1・2・4・8 個", ask: "間隔は 18 と同じか、狭いか、ないか。絵がうっすら見えるか"},
  {number: 21, place: "title", label: "言語 ふつう", rawtext: [{translate: "looks.plain"}], note: "対照：両方の言語にあるキー `looks.plain`", ask: "日本語では「日本語の文」、英語では「English text」と出るか", languages: true},
  {number: 22, place: "title", label: "言語 : のキー", rawtext: [{translate: "looks:colon.key"}], note: "`:` を含むキー `looks:colon.key`。文は 21 と同じ", ask: "21 と同じ文が出るか。キーの名前が出るか", languages: true},
  {number: 23, place: "title", label: "言語 %s", rawtext: [{translate: "looks.args", with: ["甲", "乙"]}], note: "`%s` 2 個に「甲」「乙」", ask: "「甲 の勝ち、乙 の負け」「甲 wins, 乙 loses」と出るか", languages: true},
  {number: 24, place: "title", label: "言語 %1$s", rawtext: [{translate: "looks.order", with: ["甲", "乙"]}], note: "`%1$s`・`%2$s` に「甲」「乙」。日本語は逆の順に書いてある", ask: "「2 番目 乙、1 番目 甲」「first 甲, second 乙」と出るか", languages: true},
  {number: 25, place: "title", label: "言語 改行", rawtext: [{translate: "looks.lines"}], note: "`.lang` の中の `\\n`", ask: "2 行に分かれるか。`\\n` がそのまま見えるか", languages: true},
  {number: 26, place: "title", label: "文字の改行", rawtext: text("直接の 1 行目\n直接の 2 行目"), note: "対照：言語ファイルを使わず、文字に改行を入れたもの", ask: "2 行に分かれるか", languages: true},
  {number: 27, place: "title", label: "言語 英語だけ", rawtext: [{translate: "looks.english"}], note: "`en_US` だけにあるキー `looks.english`", ask: "日本語でも「Only in en_US」と出るか。キーの名前が出るか", languages: true},
  {number: 28, place: "title", label: "言語 ないキー", rawtext: [{translate: "looks.missing"}], note: "対照：パックにないキー `looks.missing`", ask: "キーの名前が出るか。何も出ないか", languages: true},
];

export const command = ({place, rawtext}: Candidate): string => `titleraw @s ${place} ${JSON.stringify({rawtext})}`;

/** The first free height of the flat world. The wall is at z = 0, and everything stands south of it. */
export const FLOOR = -60;
export const AREA: [number, number, number, number] = [0, 0, 79, 31];
export const SPAWN = {x: 5.5, y: FLOOR, z: 3.5};
/** The buttons that need no walking: where each is, and its sign */
export const controls = {previous: {x: 2, label: "前へ"}, again: {x: 4, label: "もう一度"}, next: {x: 6, label: "次へ"}, clear: {x: 8, label: "文字を消す"}} as const;
export const column = ({number}: Candidate): number => 12 + (number - 1) * 2;
export const button = (x: number) => ({x, y: FLOOR + 1, z: 1});

/** The tables that the owner fills in. */
export function answerTable(): string {
  const row = ({number, place, note, ask}: Candidate, blanks: number) => `| ${number} | ${place === "title" ? "中央" : "下"} | ${note.replaceAll("|", "\\|")} | ${ask.replaceAll("|", "\\|")} |${"  |".repeat(blanks)}`;
  return [
    "| 番号 | 出る場所 | 中身 | 見ること | 答え |", "| --- | --- | --- | --- | --- |", ...candidates.filter(one => !one.languages).map(one => row(one, 1)), "",
    "| 番号 | 出る場所 | 中身 | 見ること | 答え（日本語の設定） | 答え（英語の設定） |", "| --- | --- | --- | --- | --- | --- |", ...candidates.filter(one => one.languages).map(one => row(one, 2)), "",
  ].join("\n");
}
