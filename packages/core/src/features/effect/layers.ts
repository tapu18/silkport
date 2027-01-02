// Java's own bookkeeping of one status effect on one entity (#2204), for an effect that Bedrock does not have.

/** -1 is Java's infinite duration. `visible` is what `hideParticles` turns off. */
export interface EffectLayer {amplifier: number; duration: number; visible: boolean}
/**
 * The effect that acts, then the ones it hides: Java keeps a weaker one that lasts longer, and brings it back when the
 * stronger one ends. Empty without the effect.
 */
export type EffectLayers = readonly EffectLayer[];

const endless = -1;
const lastsLonger = (next: EffectLayer, current: EffectLayer): boolean =>
  current.duration !== endless && (next.duration === endless || next.duration > current.duration);

/** Java's `addEffect`, and whether it changed what acts. An effect that only goes below the acting one is kept, but counts as no change. */
export function addLayer(layers: EffectLayers, given: EffectLayer): {layers: EffectLayers; changed: boolean} {
  const [top, ...hidden] = layers;
  if (!top) return {layers: [given], changed: true};
  if (given.amplifier > top.amplifier) return {layers: [given, ...(lastsLonger(top, given) ? [top] : []), ...hidden], changed: true};
  const longer = lastsLonger(given, top), extended = longer && given.amplifier === top.amplifier;
  const next = {...top, ...(extended && {duration: given.duration}), visible: given.visible};
  return {
    layers: [next, ...(longer && !extended ? addLayer(hidden, given).layers : hidden)],
    changed: extended || given.visible !== top.visible,
  };
}

/** The layers after this many ticks of the entity. */
export function elapseLayers(layers: EffectLayers, ticks: number): EffectLayers {
  let left = ticks;
  while (layers.length && left > 0) {
    const {duration} = layers[0]!, step = duration === endless ? left : Math.min(left, duration);
    layers = layers.map(layer => layer.duration === endless ? layer : {...layer, duration: Math.max(0, layer.duration - step)});
    left -= step;
    // A hidden effect that is over as well ends everything, also what it hides.
    if (layers[0]!.duration === 0) layers = layers[1]?.duration ? layers.slice(1) : [];
  }
  return layers;
}
