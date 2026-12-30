/** Block NBT of lecterns that hold a signed book, as `setblock` of Java 1.20.5 and later might write it (#749). */
export const lecternState = "minecraft:lectern[facing=east,has_book=true]";

const book = (components: string, rest = ',count:1') => `{Book:{id:"minecraft:written_book"${rest},components:{${components}}}}`;
const content = (fields: string) => `"minecraft:written_book_content":{${fields}}`;
const pages = (list: string) => book(content(`title:"T",author:"A",pages:[${list}]`));

export const LECTERN_BOOKS: Record<string, string> = {
  "JSON pages": pages(`'"one"','{"text":"two"}'`),
  "SNBT pages": pages('"one",{text:"two"}'),
  "raw JSON pages": pages(`{raw:'"one"'},{raw:'{"text":"two"}'}`),
  "raw SNBT pages": pages('{raw:"one"},{raw:{text:"two"}}'),
  "no prefixes, JSON": `{Book:{id:written_book,components:{written_book_content:{title:"T",author:"A",pages:['"one"']}}}}`,
  "no prefixes, SNBT": '{Book:{id:written_book,components:{written_book_content:{title:"T",author:"A",pages:["one"]}}}}',
  "JSON list": pages(`'["a",{"text":"b"}]'`),
  "SNBT list": pages('["a",{text:"b"}]'),
  "JSON extra": pages(`'{"text":"a","extra":["b",{"text":"c"}]}'`),
  "SNBT extra": pages('{text:"a",extra:["b",{text:"c"}]}'),
  "JSON escapes": pages(`'"a\\\\nb"'`),
  "JSON raw line break": pages(`'"a\\nb"'`),
  "JSON without quotes": pages("'{text:two}'"),
  "broken JSON": pages(`'"one"','{"text":'`),
  "empty page": pages("''"),
  "JSON translate": pages(`'{"translate":"block.minecraft.stone"}'`),
  "JSON style": pages(`'{"text":"a","color":"red"}'`),
  "no pages": book(content('title:"T",author:"A"')),
  "no title": book(content(`author:"A",pages:['"one"']`)),
  "no author": book(content(`title:"T",pages:['"one"']`)),
  "raw title": book(content(`title:{raw:"T"},author:"A",pages:['"one"']`)),
  "long title": book(content(`title:"${"t".repeat(33)}",author:"A",pages:['"one"']`)),
  "generation": book(content(`title:"T",author:"A",generation:2,resolved:1b,pages:['"one"']`)),
  "generation 4": book(content(`title:"T",author:"A",generation:4,pages:['"one"']`)),
  "unknown field": book(content(`title:"T",author:"A",other:1,pages:['"one"']`)),
  "filtered page": pages(`{raw:'"one"',filtered:'"two"'}`),
  "JSON name": book(content(`title:"T",author:"A",pages:['"one"']`) + `,"minecraft:custom_name":'{"text":"N"}'`),
  "SNBT name": book(content(`title:"T",author:"A",pages:["one"]`) + ',custom_name:{text:"N"}'),
  "custom data": book(content(`title:"T",author:"A",pages:['"one"']`) + ',custom_data:{key:1}'),
  "unknown component": book(content(`title:"T",author:"A",pages:['"one"']`) + ',"minecraft:nope":{}'),
  "removed component": book(content(`title:"T",author:"A",pages:['"one"']`) + ',"!minecraft:rarity":{}'),
  "count 2": book(content(`title:"T",author:"A",pages:['"one"']`), ",count:2"),
  "count 0": book(content(`title:"T",author:"A",pages:['"one"']`), ",count:0"),
  "old Count": book(content(`title:"T",author:"A",pages:['"one"']`), ",Count:1b"),
  "old tag": `{Book:{id:"minecraft:written_book",Count:1b,tag:{title:"T",author:"A",pages:['"one"']}}}`,
  "page 1": pages(`'"one"','"two"'`).replace(/}$/, ",Page:1}"),
  "page 9": pages(`'"one"','"two"'`).replace(/}$/, ",Page:9}"),
  "page -1": pages(`'"one"','"two"'`).replace(/}$/, ",Page:-1}"),
};

/** Two books set one after the other in the same lectern, whose block state stays the same. */
export const REPLACED_BOOKS = [
  ["the same book again", "raw JSON pages", "raw JSON pages"],
  ["another book", "raw JSON pages", "page 1"],
] as const;

/** What `data get block` answers after the command, by the name of the case. */
export type LecternRecord = Record<string, Record<string, string>>;
