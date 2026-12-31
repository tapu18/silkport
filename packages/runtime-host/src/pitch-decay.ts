// Bedrock turns the pitch of an armor stand back to 0 by 10 degrees in every entity tick, which comes after the tick's
// command blocks and before its scripts (#603, poc/entity-pitch/order.servers.test.ts).

const STEP = 10;
/** `tp` with an angle leaves at most this pitch, and Java 90. */
const STEEPEST = 89;
const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.001;

/** The pitch after one entity tick. */
export const decayed = (pitch: number): number => Math.abs(pitch) <= STEP ? 0 : pitch - Math.sign(pitch) * STEP;

/**
 * The Java pitch that something other than the runtime gave an entity, or undefined when nobody turned it. `shown` is what
 * Bedrock had after the runtime's last write, and `ticked` whether an entity tick has come since. A pitch written before
 * that tick is known but for one within 10 degrees of 0, which reads 0 like all of them.
 */
export function foreignPitch(actual: number, shown: number, ticked: boolean): number | undefined {
  const same = (value: number) => near(actual, value) || Math.abs(value) > STEEPEST && near(actual, Math.sign(value) * STEEPEST);
  // An entity in a chunk that does not tick keeps its pitch.
  if (same(shown) || ticked && (near(actual, decayed(shown)) || Math.abs(shown) > STEEPEST && near(actual, decayed(Math.sign(shown) * STEEPEST)))) return;
  // The sum in floats is off by less than what this rounds away.
  const written = ticked && actual ? Math.round((actual + Math.sign(actual) * STEP) * 1e5) / 1e5 : actual;
  return Math.abs(written) > STEEPEST - 0.001 ? Math.sign(written) * 90 : written;
}

/**
 * Whether a Bedrock `tp` turns what it moves: it has more than a place. A place that is an entity gives its rotation.
 * `steep`: the angle can be one that Bedrock limits.
 */
export function turningTeleport(command: string): {self: boolean; steep: boolean} | undefined {
  const [, rest] = /(?:^|\brun )(?:tp|teleport) (.*)$/s.exec(command) ?? [];
  if (rest === undefined || /^(?:@s |@\S+ )?(?:[~^\-.\d]\S* ){2}[~^\-.\d]\S*$/.test(rest)) return;
  const [, relative, pitch] = / (~?)(-?[\d.]*)$/.exec(rest) ?? [];
  return {self: rest.startsWith("@s "), steep: pitch !== undefined && (relative !== "" || Math.abs(Number(pitch)) > STEEPEST)};
}
