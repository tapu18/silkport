/**
 * Java reads `.5` and `1.` as numbers. BE takes `.5` for a syntax error everywhere and `1.` at the end of a command,
 * measured on BDS 1.26.71.1 (#1758, docs/findings/11-…/1758-number-tokens.md). An integer stays one: `8` is a block center
 * and `8.0` is not, in both editions.
 */
export const bedrockNumbers = (tokens: string): string => tokens.split(" ")
  .map(token => token.replace(/^([~^]?-?)(\d*)\.(\d*)$/, (_, prefix: string, integer: string, fraction: string) => `${prefix}${integer || "0"}.${fraction || "0"}`))
  .join(" ");

/** The digits of a number. BE does not read the exponent of `1e-7`. */
export function plainNumber(value: number): string {
  const [coefficient, exponent] = String(value).split("e") as [string, string?];
  if (exponent === undefined) return coefficient;
  const [integer, fraction = ""] = coefficient.replace(/^-/, "").split(".") as [string, string?];
  const digits = integer + fraction;
  const point = integer.length + Number(exponent);
  const sign = value < 0 ? "-" : "";
  if (point <= 0) return sign + "0." + "0".repeat(-point) + digits;
  if (point >= digits.length) return sign + digits + "0".repeat(point - digits.length);
  return sign + digits.slice(0, point) + "." + digits.slice(point);
}
