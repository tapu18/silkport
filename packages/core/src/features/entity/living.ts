const nonLiving = /^minecraft:(?:item|marker|interaction|experience_orb|experience_bottle|tnt|falling_block|area_effect_cloud|lightning_bolt|painting|leash_knot|end_crystal|cushion|evoker_fangs|eye_of_ender|firework_rocket|fishing_bobber|trident|egg|snowball|ice_ball|ender_pearl|llama_spit|shulker_bullet|ominous_item_spawner|(?:.*_)?(?:display|item_frame|minecart|boat|raft|arrow|fireball|skull|potion|wind_charge))$/;

/** Whether a Java type is a living entity: it has health, and Java gives effects to these only. Bedrock also reports success for the others. */
export const isLivingType = (javaType: string): boolean => !nonLiving.test(javaType);
