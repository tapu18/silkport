// #2069: how Java fills a translation. A key without a translation is its own template, and the answer of
// `scoreboard objectives add` shows the name as text.
import { expect, it } from "vitest";
import { translationParts } from "../../core/src/features/text/pack-text.ts";
import { JavaServer } from "./java.ts";

const args = ["X", "Y"];
const templates = ["%s beats %s", "%2$s beats %1$s", "%2$s then %s", "%s %s %s", "%3$s", "%0$s", "100%% of %s", "100% of %s", "%d of %s", "%1$d", "%", "a%", "%%", "%5%", "% s", "%S", "plain", "%1$s%1$s"];

it("fills translations like Java 26.3", async () => {
  const java = await JavaServer.start();
  try {
    const shown: Record<string, string | undefined> = {};
    for (const [index, template] of templates.entries()) {
      const answer = await java.exec(`scoreboard objectives add t${index} dummy ${JSON.stringify({translate: template, with: args})}`);
      shown[template] = /^Created new objective \[(.*)\]$/.exec(answer.trim())?.[1] ?? answer;
    }
    expect(Object.fromEntries(templates.map(template => [template, translationParts(template, args.length).map(part => typeof part === "string" ? part : args[part]).join("")]))).toEqual(shown);
  } finally { await java.stop(); }
});
