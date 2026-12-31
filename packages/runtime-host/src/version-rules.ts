import type { VersionRules } from "@je2be/core/host";

/** How the Java version of the converted world differs from the newest. Read it when it matters, not at import: it is set when the world loads. */
export let versionRules: VersionRules = {};
/** Without rules, as in packs from before and in tests, everything is as in the newest version. */
export const setVersionRules = (rules: VersionRules | undefined): void => { versionRules = rules ?? {}; };
