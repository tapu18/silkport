// Text values that Java 1.20.3 and later may reject, although the grammar in commands.json accepts any text (#430).
import { lenientTexts } from "../lenient-text-1-20/cases.ts";

const a = (style: string) => `{"text":"a",${style}}`;

/** JSON, which every release can be asked about. */
export const jsonTexts: readonly string[] = [
  ...lenientTexts,
  // Colors.
  ...['"#0"', '"#FFFFFF"', '"#1000000"', '"#+FF"', '"#7FFFFFFF"', '"#80000000"', '"minecraft:red"', '"grey"', '"dark_yellow"', '" red"'].map(value => a(`"color":${value}`)),
  // Flags.
  ...["2", "-1", "256", "0.5", '"1"', "[]"].map(value => a(`"italic":${value}`)),
  // Contents.
  '{"text":""}', '""', "0", "false", '[{"text":"a"},5]', '[{"text":"a"},"b",{"text":"c"}]', '[["a"]]', "[[]]", '["a",[]]', '["a",{}]', "[{}]", "[1,2]", "[true]", "[true,false]",
  a('"extra":[{}]'), a('"extra":[1,2]'), a('"extra":[true]'), a('"extra":[{"text":5}]'), a('"extra":[{"text":"b","color":"nocolor"}]'), a('"extra":[[]]'),
  '{"color":"red"}', '{"text":"a","translate":5}', '{"text":5,"translate":"a"}', '{"text":"a","score":5}', '{"text":"a","selector":5}', '{"text":"a","keybind":5}', '{"text":"a","nbt":5}', '{"text":"a","with":5}',
  '{"translate":5,"keybind":"a"}', '{"translate":"a","selector":5}', '{"score":5,"selector":"@s"}', '{"selector":5,"keybind":"a"}', '{"keybind":5,"nbt":"a","storage":"b:c"}',
  '{"type":"text","translate":"a"}', '{"type":"translatable","translate":"a"}', '{"type":"score","score":{"name":"a","objective":"b"}}', '{"type":"selector","selector":"@s"}', '{"type":"keybind","keybind":"a"}', '{"type":"nbt","nbt":"a","storage":"b:c"}',
  '{"type":"object","text":"a"}', '{"type":5,"text":"a"}', '{"type":"minecraft:text","text":"a"}', '{"type":"text"}',
  // Translations.
  '{"translate":"%s","with":[{}]}', '{"translate":"%s","with":[{"text":5}]}', '{"translate":"%s","with":[[]]}', '{"translate":"%s","with":[1.5]}', '{"translate":"%s","with":[1,"a"]}', '{"translate":"%s","with":{}}', '{"translate":"%s","with":5}', '{"translate":"a","fallback":["b"]}',
  // Dynamic contents.
  '{"score":{"objective":"b"}}', '{"score":{"name":"@s","objective":"b"}}', '{"score":{"name":"@a","objective":"b"}}', '{"score":{"name":"@e[","objective":"b"}}', '{"score":{"name":"@q","objective":"b"}}', '{"score":{"name":"*","objective":"b"}}', '{"score":{"name":"","objective":"b"}}', '{"score":{"name":"a b","objective":""}}',
  '{"selector":""}', '{"selector":"a"}', '{"selector":"@a[scores={}]"}', '{"selector":"@e[type=nope]"}', '{"selector":"@e[limit=0]"}', '{"selector":"@s "}', '{"selector":"\\"a b\\""}', '{"selector":"#a"}', '{"selector":"a.b"}', '{"selector":"abcdefghijklmnopq"}', '{"selector":"00000001-0000-0002-0000-000300000004"}', '{"selector":"@s[tag=a, tag = b]"}', '{"selector":"@z"}', '{"selector":"@e[nope=1]"}', '{"selector":"@s","separator":""}', '{"selector":"@s","separator":{}}', '{"selector":"@s","separator":[]}',
  '{"keybind":""}',
  '{"nbt":"","storage":"b:c"}', '{"nbt":"a[","storage":"b:c"}', '{"nbt":"a b","storage":"b:c"}', '{"nbt":"a","storage":"b"}', '{"nbt":"a","storage":5}', '{"nbt":"a","block":"a"}', '{"nbt":"a","block":"0 0"}', '{"nbt":"a","block":"0 0 0"}', '{"nbt":"a","block":"^ ^ ^1"}', '{"nbt":"a","block":"~0.5 ~ ~"}', '{"nbt":"a","block":"0 0 0 "}', '{"nbt":"a","block":"0.5 0 0"}', '{"nbt":"a","entity":"a"}', '{"nbt":"a","entity":""}', '{"nbt":"a","block":5}', '{"nbt":"a","entity":"@q"}', '{"nbt":"a","entity":5}', '{"nbt":"a","source":"storage","storage":"b:c"}', '{"nbt":"a","source":"entity","storage":"b:c"}', '{"nbt":"a","source":"nope","storage":"b:c"}', '{"nbt":"a","entity":5,"storage":"b:c"}', '{"nbt":"a","entity":"@s","storage":"B C"}', '{"nbt":"a","storage":"b:c","interpret":"yes"}',
  '{"nbt":"a","storage":"b:c","plain":true}', '{"nbt":"a","storage":"b:c","plain":"x"}', '{"nbt":"a","storage":"b:c","interpret":true,"plain":true}',
  '{"object":"atlas","sprite":"block/stone"}', '{"sprite":"block/stone"}', '{"sprite":"block/stone","atlas":"minecraft:blocks"}', '{"sprite":"B C"}', '{"sprite":5}', '{"sprite":"block/stone","atlas":"B C"}', '{"player":"Steve"}', '{"player":{"name":"Steve"}}', '{"player":{}}', '{"player":5}', '{"player":"a b"}', '{"player":""}', '{"player":"abcdefghijklmnopq"}', '{"player":"あ"}', '{"player":{"name":"a b"}}', '{"player":{"name":5}}', '{"player":[]}', '{"player":"Steve","hat":"x"}', '{"player":"Steve","hat":false}', '{"object":"player","player":"Steve"}', '{"object":"nope","player":"Steve"}',
  '{"object":"atlas","sprite":"block/stone","fallback":"x"}', '{"object":"atlas","sprite":"block/stone","fallback":{}}',
  // The rest of the style.
  ...["-1", "16777215", "[1,0,0,1]", "[1.0,0.0,0.0,1.0]", "[1,0,0]", '"red"', '"#FF0000"', "true", "1.5", "null", "4294967295", "[2,0,0,1]", "{}"].map(value => a(`"shadow_color":${value}`)),
  ...['""', '"a:b:c"', "[]", "{}", '"minecraft:"'].map(value => a(`"font":${value}`)),
  ...['""', "[]", "{}"].map(value => a(`"insertion":${value}`)),
  ...[
    '{"action":"run_command","command":"say a"}', '{"action":"run_command","command":"/say a"}', '{"action":"run_command","command":5}', '{"action":"run_command","command":""}', '{"action":"run_command","command":"say §a"}', '{"action":"run_command","value":"/say a"}', '{"action":"run_command"}',
    '{"action":"suggest_command","command":"a"}', '{"action":"suggest_command","value":"a"}', '{"action":"suggest_command","command":"§a"}', '{"action":"suggest_command","command":"a\\nb"}',
    '{"action":"open_url","url":"https://example.com"}', '{"action":"open_url","url":"example.com"}', '{"action":"open_url","url":"ftp://example.com"}', '{"action":"open_url","url":"https://a b"}', '{"action":"open_url","url":5}', '{"action":"open_url","value":"https://example.com"}', '{"action":"open_url","url":""}', '{"action":"open_url","url":"HTTPS://example.com"}', '{"action":"open_url","url":"mailto:a@example.com"}', '{"action":"open_url","url":"https://example.com/あ"}', '{"action":"open_url","url":"https:"}', '{"action":"open_url","url":"https://example.com/%zz"}',
    ...['a\\"b', "a<b", "a>b", "a\\\\b", "a^b", "a`b", "a{b", "a|b", "a}b", "a[b", "a#b", "a%20b", "?a=b&c=d", "a'b", "a%"].map(path => `{"action":"open_url","url":"https://example.com/${path}"}`), '{"action":"open_url","url":"http:a"}', '{"action":"open_url","url":" https://example.com"}',
    '{"action":"open_file","path":"a"}', '{"action":"copy_to_clipboard","value":"a"}', '{"action":"copy_to_clipboard","value":5}', '{"action":"copy_to_clipboard"}',
    '{"action":"change_page","page":2}', '{"action":"change_page","page":0}', '{"action":"change_page","page":-1}', '{"action":"change_page","page":"2"}', '{"action":"change_page","value":"2"}', '{"action":"change_page","page":1.5}',
    '{"action":"custom","id":"a:b"}', '{"action":"custom","id":"A B"}', '{"action":"custom","id":"a:b","payload":5}', '{"action":"custom"}',
    '{"action":"show_dialog","dialog":"minecraft:server_links"}', '{"action":"show_dialog","dialog":"minecraft:nope"}', '{"action":"show_dialog","dialog":{"type":"minecraft:notice","title":"a"}}', '{"action":"show_dialog"}',
    '{"action":"nope"}', '{"action":5}', '{"action":"minecraft:run_command","command":"a"}', '{"command":"a"}', '"a"', "null", "{}", "[]",
  ].map(value => a(`"click_event":${value}`)),
  ...['{"action":"open_url","value":"example.com"}', '{"action":"open_url","value":"a b"}', '{"action":"change_page","value":"2"}', '{"action":"change_page","value":"a"}', '{"action":"copy_to_clipboard","value":"a"}', '{"action":"suggest_command","value":"a"}', '{"action":"run_command","value":"say §a"}'].map(value => a(`"clickEvent":${value}`)),
  ...[
    '{"action":"show_text","value":"b"}', '{"action":"show_text","value":5}', '{"action":"show_text","value":{}}', '{"action":"show_text","value":{"text":"b","color":"nocolor"}}', '{"action":"show_text","contents":"b"}', '{"action":"show_text","text":"b"}', '{"action":"show_text"}',
    '{"action":"show_item","id":"minecraft:stick"}', '{"action":"show_item","id":"stick"}', '{"action":"show_item","id":"minecraft:nope"}', '{"action":"show_item","id":"minecraft:air"}', '{"action":"show_item","id":"minecraft:stick","count":2}', '{"action":"show_item","id":"minecraft:stick","count":0}', '{"action":"show_item","id":"minecraft:stick","count":100}', '{"action":"show_item","id":"minecraft:stick","count":"2"}', '{"action":"show_item","id":"minecraft:stick","components":{"minecraft:damage":1}}', '{"action":"show_item","id":"minecraft:stick","components":{"minecraft:nope":1}}', '{"action":"show_item","id":"minecraft:stick","components":{"minecraft:damage":"a"}}', '{"action":"show_item","id":5}', '{"action":"show_item"}', '{"action":"show_item","contents":"minecraft:stick"}', '{"action":"show_item","value":"minecraft:stick"}',
    '{"action":"show_entity","id":"minecraft:pig","uuid":"00000001-0000-0002-0000-000300000004"}', '{"action":"show_entity","id":"minecraft:pig","uuid":[1,2,3,4]}', '{"action":"show_entity","id":"minecraft:pig","uuid":[1,2,3]}', '{"action":"show_entity","id":"minecraft:pig","uuid":"nope"}', '{"action":"show_entity","id":"minecraft:nope","uuid":[1,2,3,4]}', '{"action":"show_entity","id":"pig","uuid":[1,2,3,4],"name":"b"}', '{"action":"show_entity","id":"minecraft:pig","uuid":[1,2,3,4],"name":5}', '{"action":"show_entity","id":"minecraft:pig"}', '{"action":"show_entity","uuid":[1,2,3,4]}',
    '{"action":"nope"}', '{"action":5}', '{"value":"a"}', '"a"', "null", "{}", "[]",
  ].map(value => a(`"hover_event":${value}`)),
  ...['{"action":"show_text","contents":{}}', '{"action":"show_text","value":5}', '{"action":"show_text","contents":"b","value":5}', '{"action":"show_text","contents":5,"value":"b"}', '{"action":"show_item","value":"a"}', '{"action":"show_item","value":"{}"}', '{"action":"show_item","value":5}', '{"action":"show_item","contents":5}', '{"action":"show_item","contents":{}}', '{"action":"show_item","contents":{"id":"minecraft:stick","count":2}}', '{"action":"show_item","contents":{"id":"minecraft:stick","components":{"minecraft:damage":1}}}', '{"action":"show_entity","value":"a"}', '{"action":"show_entity","contents":"a"}', '{"action":"show_entity","contents":{"type":"minecraft:pig"}}', '{"action":"show_entity","contents":{"type":"minecraft:pig","id":[1,2,3,4]}}', '{"action":"show_entity","contents":{"type":"minecraft:nope","id":[1,2,3,4]}}'].map(value => a(`"hoverEvent":${value}`)),
].filter((text, index, all) => all.indexOf(text) === index);

/** Forms that only SNBT can write, for 1.21.5 and later. */
export const snbtTexts: readonly string[] = [
  ...["1b", "0b", "2b", "1s", "1L", "1.0f", "1.5d", "true", "yes", "[B;1b]", "0x1"].map(value => `{text:"a",bold:${value}}`),
  ...["5b", "5L", "a", "'a'", "[B;1b]", "{a:1}"].map(value => `{text:${value}}`),
  "a", "'a'", "1b", "1.5f", "[a,b]", "['a',1b]", "[I;1,2]", "[B;]", "{'':'a'}", "{'':{text:'a'}}", "['a',{'':'b'}]", "['a',{'':5}]", "[{'':'a'}]", "{text:'a',extra:[{'':'b'},{text:'c'}]}", "{text:'a',extra:[I;1]}",
  "{text:'a',color:red}", "{text:'a',color:5b}", "{text:'a',color:nocolor}",
  ...["[I;1]", "[B;1b]", "[1b,2b]", "[true]", "[1L]", "[1.5f]", "['a',1b,{text:'b'}]", "[{'':'a'}]", "[{'':true}]", "[{a:1}]"].map(value => `{translate:'%s',with:${value}}`),
  ...["-1L", "1b", "[I;1,0,0,1]", "[1f,0f,0f,1f]", "[1,0f,0,1b]", "[1d,0d,0d,1d]", "1f", "0xFFFFFFFF", "[1f,0f,0f,1f,1f]"].map(value => `{text:"a",shadow_color:${value}}`),
  ...["2b", "2L", "2.0d", "2.5d"].map(value => `{text:"a",click_event:{action:change_page,page:${value}}}`),
  ...["2b", "2.0d", "2L"].map(value => `{text:"a",hover_event:{action:show_item,id:stick,count:${value}}}`),
  ...["[I;1,2,3,4]", "[I;1,2,3]", "[L;1L,2L]", "[1b,2b,3b,4b]", "[1.5,2,3,4]"].map(value => `{text:"a",hover_event:{action:show_entity,id:pig,uuid:${value}}}`),
  "{nbt:a,storage:'b:c',interpret:1b}", "{nbt:a,storage:'b:c',interpret:x}", "{player:{name:Steve,id:[I;1,2,3,4]}}", "{player:{id:[I;1,2]}}", "{player:{name:Steve,properties:5}}",
];

/** The argument of `scoreboard players display numberformat … styled`, which holds only a style. */
export const styles: readonly string[] = [
  '{"color":"red"}', '{"color":"reset"}', '{"color":"nocolor"}', '{"color":5}', '{"bold":"true"}', '{"bold":1}', "{}", '{"unknown":1}', '{"text":"a"}', '{"text":5}', '{"extra":[]}',
  '{"font":"Not Valid"}', '{"insertion":5}', '{"clickEvent":{"action":"nope","value":"a"}}', '{"click_event":{"action":"nope"}}', '{"hoverEvent":{"action":"show_text"}}', '{"hover_event":{"action":"show_text"}}', '{"shadow_color":"red"}',
];

/** The commands that each release rejects. */
export type TextRecord = Record<string, string[]>;

export function isEarlier(version: string, boundary: string): boolean {
  const [a, b] = [version, boundary].map(release => release.split(".").map(Number));
  const index = [0, 1, 2].find(part => (a![part] ?? 0) !== (b![part] ?? 0));
  return index !== undefined && (a![index] ?? 0) < (b![index] ?? 0);
}

/** The lines asked of a release: the texts in a `tellraw`, and the styles in a `scoreboard` command. */
export const textCommands = (version: string): string[] => [
  ...[...jsonTexts, ...(isEarlier(version, "1.21.5") ? [] : snbtTexts)].map(text => `tellraw @a ${text}`),
  ...styles.map(style => `scoreboard players display numberformat a b styled ${style}`),
];
