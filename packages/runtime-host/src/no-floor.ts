// Java の `spreadplayers` が足場にしないブロックの、Bedrock の ID（#1941）。Java 26.4.1 の全ブロックの実測
// （poc/spreadplayers/results.blocks.java.json）と対応表に合うことを no-floor.data.test.ts で確かめる。

const families = /_(?:button|sapling|standing_sign|wall_sign|carpet|candle|copper_golem_statue|skull|torch|comparator|repeater|tulip|grass)$|^(?!dead_)\w+_coral(?:_wall)?(?:_fan)?$|^light_block_/;
const others: ReadonlySet<string> = new Set(`
  activator_rail allium azalea azure_bluet beetroot big_dripleaf blue_orchid brown_mushroom bubble_column bush cactus_flower
  candle carrots cave_vines cave_vines_body_with_berries cave_vines_head_with_berries chorus_flower chorus_plant closed_eyeblossom
  cocoa copper_golem_statue cornflower creeper_head crimson_fungus crimson_roots dandelion deadbush detector_rail dragon_head
  end_gateway end_portal end_rod fern fire firefly_bush flower_pot flowering_azalea flowing_lava flowing_water frog_spawn
  glow_lichen golden_dandelion golden_rail hanging_roots heavy_core ice_crystal kelp ladder large_fern lava leaf_litter lever lilac
  lily_of_the_valley mangrove_propagule melon_stem nether_sprouts nether_wart open_eyeblossom oxeye_daisy pale_hanging_moss peony
  piglin_head pink_petals pitcher_crop pitcher_plant player_head poppy portal potatoes powder_snow pumpkin_stem rail red_mushroom
  red_shrub redstone_wire reeds resin_clump rose_bush scaffolding sea_pickle seagrass shelf_mushroom small_dripleaf_block
  snow_layer soul_fire spore_blossom standing_sign structure_void sunflower sweet_berry_bush torch torchflower torchflower_crop
  trip_wire tripwire_hook twisting_vines vine wall_sign warped_fungus warped_roots water waterlily web weeping_vines wheat
  wildflowers wither_rose zombie_head
`.trim().split(/\s+/));

/** Whether Java stands nobody on this Bedrock block. Its states do not matter. */
export function isNoFloor(typeId: string): boolean {
  const id = typeId.replace(/^minecraft:/, "");
  return families.test(id) || others.has(id);
}
