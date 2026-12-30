// Definitions of the advancement comparison (#412). Kept outside the test so that the compatibility ledger reads the same commands (#586).
import type { ScenarioDatapack } from "../types.ts";

export const names = ["AdvAlice", "AdvBob"] as const;
const [alice, bob] = names;
const tree = ["root", "branch", "leaf"];
const id = (name: string) => "probe:" + name;
const criteria = (...names: string[]) => Object.fromEntries(names.map(name => [name, {trigger: "minecraft:impossible"}]));
export const advancementDatapack: ScenarioDatapack = {
  advancements: {
    [id("root")]: {criteria: criteria("a", "b", "c"), requirements: [["a", "b"], ["c"]], rewards: {function: id("reward_root")}},
    [id("branch")]: {parent: id("root"), criteria: criteria("a"), rewards: {function: id("reward_branch")}},
    [id("leaf")]: {parent: id("branch"), criteria: criteria("a"), rewards: {function: id("reward_leaf")}},
    [id("side")]: {parent: id("root"), criteria: criteria("a")},
  },
  functions: Object.fromEntries(tree.map((name, index) => [id("reward_" + name), [
    "scoreboard players add @s reward 1",
    "scoreboard players operation @s order *= #ten order",
    "scoreboard players add @s order " + (index + 1),
    "execute if entity @s[distance=..1] run scoreboard players add @s positioned 1",
    ...(name === "root" ? [
      "execute if entity @s[advancements={probe:leaf=true}] run scoreboard players add @s completed_tree 1",
    ] : []),
    ...(name === "leaf" ? [
      "execute if score #grant_result result matches 3 run scoreboard players set #stored completed_tree 1",
    ] : []),
  ]])),
};
const select = (selector: string, test: string) => `execute if entity @${selector}[advancements={${test}}]`;
export const commands = [
  select("a", "probe:root=false"),
  select("e", "probe:root=false"),
  select("a", "probe:missing=false"),
  select("a", "probe:root={bad=false}"),
  select("a", "probe:root={}"),
  select("e", "probe:root={a=false}"),
  "execute if entity @e[type=cow,tag=advancement_probe,advancements={}]",
  "execute if entity @e[type=cow,tag=advancement_probe,advancements={probe:root=false}]",
  select("a", "probe:root={a=false,b=false}"),
  `advancement grant ${alice} only probe:side`,
  select("a", "probe:side=true,probe:root=false"),
  `advancement revoke ${alice} only probe:side`,
  `advancement grant ${alice} only probe:root bad`,
  `advancement grant ${alice} only probe:missing`,
  `advancement grant ${alice} only probe:root a`,
  select("a", "probe:root={a=true,b=false,c=false}"),
  select("a", "probe:root=true"),
  `advancement grant ${alice} only probe:root c`,
  `advancement grant ${alice} only probe:root`,
  select("a", "probe:root={a=true,b=false,c=true}"),
  `advancement grant ${alice} only probe:root b`,
  `advancement grant ${alice} only probe:root b`,
  `advancement revoke ${alice} only probe:root a`,
  select("a", "probe:root=true"),
  `advancement revoke ${alice} only probe:root c`,
  select("a", "probe:root=false"),
  `advancement grant ${alice} only probe:root c`,
  `execute store result score #grant_result result run advancement grant ${bob} through probe:leaf`,
  "scoreboard players set #grant_result result 0",
  select("a", "probe:leaf=true,probe:branch=true,probe:root=true"),
  select("a", "probe:side=true"),
  `advancement revoke ${bob} until probe:branch`,
  select("a", "probe:leaf=true,probe:root=false"),
  "advancement grant @a[name=AdvAlice,advancements={probe:root=true}] from probe:branch",
  `advancement revoke ${alice} from probe:branch`,
  select("a", "probe:branch=false,probe:leaf=false"),
  "advancement grant @a everything",
  "advancement grant @a everything",
  select("a", "probe:side=true,probe:leaf=true"),
  "advancement revoke @a everything",
  "advancement revoke @a everything",
  `advancement grant ${bob} until probe:branch`,
  `advancement revoke ${bob} through probe:branch`,
  `advancement grant ${alice} from probe:branch`,
  `advancement grant ${bob} only probe:root b`,
];
export const afterRestart = [
  select("a", "probe:branch=true,probe:leaf=true,probe:root=false"),
  select("a", "probe:root={a=false,b=true,c=false}"),
  `advancement grant ${bob} only probe:root c`,
  select("a", "probe:root=true"),
  `advancement grant ${alice} from probe:branch`,
];
