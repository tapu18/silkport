import type { TextFormat } from "../../command/arguments.ts";
import { isEarlierJavaRelease } from "../../command/java-release.ts";
import type { CommandIR } from "../../command/parser.ts";
import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";
import { buildMcstructure } from "../../bedrock/mcstructure.ts";
import { appearanceComponents, lossWarnings } from "../item/components.ts";
import { componentChildren, parseComponent, unwrapElement } from "../text/component.ts";

/** Books are items with components since Java 1.20.5. Its releases place the same books (packages/bridge/src/lectern-books, #749). */
export const placesLecterns = (version: string | undefined): boolean => version !== undefined && !isEarlierJavaRelease(version, "1.20.5");
export const lecternVersionReason = "本入り書見台の変換は Java 1.20.5 以降のコマンドに対応";

export interface LecternBook {
  facing: string;
  title: string;
  author: string;
  generation: number;
  pages: string[];
  /** Java's `Page`, the page index from 0. */
  page: number;
}

/** `warnings` are about components of the book that the placed one does not have. */
type Placement = { book: LecternBook; keep: boolean; warnings: string[] } | { reason: string };

const fields = (tag: NbtTag | undefined, allowed: string[]) =>
  tag?.type === "compound" && [...tag.value.keys()].every(key => allowed.includes(key)) ? tag.value : undefined;
const string = (tag: NbtTag | undefined) => tag?.type === "string" ? tag.value : undefined;
const integer = (tag: NbtTag | undefined) => tag && ["int", "short", "byte"].includes(tag.type) ? Number(tag.value) : NaN;

const namespaced = (id: string) => id.includes(":") ? id : "minecraft:" + id;
const bookContent = "minecraft:written_book_content";
const names = new Set(["minecraft:custom_name", "minecraft:item_name", "minecraft:lore", "minecraft:enchantment_glint_override"]);

/** The text of a component of nothing but literal texts. */
function literalText(tag: NbtTag): string | undefined {
  if (tag.type === "string") return tag.value;
  if (tag.type === "compound" && [...tag.value.keys()].some(key => key !== "text" && key !== "extra")) return;
  const own = tag.type === "compound" ? string(tag.value.get("text")) : tag.type === "list" && tag.value.length ? "" : undefined;
  const parts = (tag.type === "list" ? tag.value.map(unwrapElement) : componentChildren(tag)).map(literalText);
  return own === undefined || parts.includes(undefined) ? undefined : own + parts.join("");
}

function bookWarnings(keys: string[]): string[] {
  const look = (key: string) => names.has(key) || appearanceComponents.has(key);
  return lossWarnings({ looks: keys.filter(look).map(key => `${key} は書見台の本に付けない`), effects: keys.filter(key => !look(key)) });
}

export function lecternPlacement(command: CommandIR["command"], textFormat: TextFormat): Placement | undefined {
  if (command?.name !== "setblock") return;
  const [position, argument, mode] = command.nodes;
  const block = argument?.value;
  if (block?.kind !== "block" || block.id !== "minecraft:lectern" || !block.nbt) return;
  if (position?.value?.kind !== "coordinates" || position.value.coordinates.length !== 3 || block.tag) {
    return { reason: "書見台の設置位置が未対応" };
  }
  if (mode && !["replace", "keep"].includes(mode.name)) return { reason: `書見台の配置モード ${mode.name} は未対応` };

  const { facing = "north", powered = "false", has_book: hasBook } = block.states;
  if (powered !== "false" || hasBook !== "true" || !["north", "south", "east", "west"].includes(facing)
    || Object.keys(block.states).some(key => !["facing", "powered", "has_book"].includes(key))) {
    return { reason: "書見台の本の設置には has_book=true と非通電の状態が必要" };
  }
  const root = fields(block.nbt, ["Book", "Page"]);
  const book = fields(root?.get("Book"), ["id", "count", "components"]);
  const written = book?.get("components");
  const components = new Map(written?.type === "compound" ? [...written.value].map(([key, value]) => [namespaced(key), value]) : []);
  const content = fields(components.get(bookContent), ["title", "author", "generation", "pages", "resolved"]);
  if (!content || namespaced(string(book?.get("id")) ?? "") !== "minecraft:written_book" || (book?.has("count") && integer(book.get("count")) !== 1)) {
    return { reason: "書見台の本はコンポーネント形式の written_book 1 冊に対応" };
  }
  const titleTag = content.get("title");
  const title = string(titleTag) ?? string(fields(titleTag, ["raw"])?.get("raw"));
  const author = string(content.get("author"));
  const pages = content.get("pages");
  const page = root?.has("Page") ? integer(root.get("Page")) : 0;
  const generation = content.has("generation") ? integer(content.get("generation")) : 0;
  if (!title || title.length > 16 || author === undefined || author.length > 256 || pages?.type !== "list"
    || pages.value.length < 1 || pages.value.length > 50 || !(page >= 0 && page < pages.value.length)
    || !(generation >= 0 && generation <= 3)) {
    return { reason: "書見台の本のタイトル・著者・ページ数・初期ページ・世代が対応範囲外" };
  }
  const text = pages.value.map(entry => {
    const page = unwrapElement(entry), parsed = parseComponent(fields(page, ["raw"])?.get("raw") ?? page, textFormat);
    return parsed && literalText(parsed);
  });
  if (!text.every((value): value is string => value !== undefined && value.length <= 256)) {
    return { reason: "書見台のページは装飾・フィルターのない静的な文字列（各256文字まで）に対応" };
  }
  return { book: { facing, title, author, generation, pages: text, page }, keep: mode?.name === "keep", warnings: bookWarnings([...components.keys()].filter(key => key !== bookContent)) };
}

/**
 * The block entity of a lectern that holds a signed book. `page` is Java's `Page`. Bedrock's `page` is the spread, two pages each:
 * Java's `Page` divided by 2 (`poc/terrain-converter/saved-blocks.servers.test.ts`, #1131, #1265).
 */
export const lecternBlockEntity = ({title, author, generation, pages, page}: Omit<LecternBook, "facing">): NbtCompound => nbt.compound({
  id: nbt.string("Lectern"), hasBook: nbt.byte(1), page: nbt.int(Math.floor(page / 2)), totalPages: nbt.int(pages.length),
  book: nbt.compound({
    Name: nbt.string("minecraft:written_book"), Count: nbt.byte(1), Damage: nbt.short(0),
    tag: nbt.compound({
      title: nbt.string(title), author: nbt.string(author), generation: nbt.int(generation),
      pages: nbt.list("compound", pages.map(text => nbt.compound({
        text: nbt.string(JSON.stringify({ rawtext: [{ text }] })), photoname: nbt.string(""),
      }))),
    }),
  }),
});

export function buildLecternStructure(book: LecternBook): Uint8Array {
  return buildMcstructure({
    size: [1, 1, 1],
    blocks: [{
      pos: [0, 0, 0], name: "minecraft:lectern",
      states: { "minecraft:cardinal_direction": book.facing, powered_bit: false },
      blockEntity: lecternBlockEntity(book),
    }],
  });
}
