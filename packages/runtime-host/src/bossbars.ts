import { actionBarTexts, bossbarText, type ActionBarText, type CommandIR, type ExecutionContext, type RawTextPart, type RuntimeState } from "@je2be/core/host";
import { world, type RawMessage } from "@minecraft/server";
import { attempt } from "./host-result.ts";
import type { NativeCommand } from "./native.ts";

// Custom boss bars, which BE cannot show, as action bar text (#949). A player who sees bars reads the text of
// `title … actionbar` below them (#1847).

/** BE fades an action bar out after a few seconds, so a standing text is sent again this often. */
const REFRESH_TICKS = 20;
/** How long Java shows an action bar text. */
const TEXT_TICKS = 60;

let yielded = 0;
/** The action bar texts of converted commands, by player. */
const texts = new Map<string, {parts: RawTextPart[]; left: number; /** Bedrock's own command showed it. */ sent: boolean}>();
/** Whether a text came since the last display. */
let noted = false;

/**
 * Call for each delegated command whose action bar text is not known: a `title … actionbar` shows its text in the
 * place of the boss bars.
 */
export function yieldActionBar(command: string): void {
  if (/\b(?:title|titleraw) .* actionbar /.test(command)) yielded = TEXT_TICKS;
}
/** Remember what a `title … actionbar` shows, to keep it next to the boss bars. */
export function noteActionBar(shown: readonly ActionBarText[], sent: boolean): void {
  for (const {player, text} of shown) texts.set(player, {parts: text, left: TEXT_TICKS, sent});
  yielded = 0;
  noted = true;
}
/** What the host needs to show the text of a `title … actionbar` together with the boss bars. */
export function shownActionBar(command: NonNullable<CommandIR["command"]>, context: ExecutionContext, state: RuntimeState): Pick<NativeCommand, "actionBar"> {
  if (command.name !== "title" || !state.bossbars.bars.size) return {};
  const shown = actionBarTexts(state, command, context);
  if (!shown) return {};
  const bars = [...state.bossbars.bars.values()].filter(bar => bar.visible);
  return {actionBar: {texts: shown, withBars: shown.some(({player}) => bars.some(bar => bar.players.has(player)))}};
}

/** Shows the boss bars of one runtime. `tick` runs in the writable phase of each tick. */
export class BossbarDisplay {
  private revision = -1;
  private now = 0;
  /** When the oldest standing text is sent again. */
  private due = Infinity;
  /** What the display last sent to each player whose action bar it holds. */
  private shown = new Map<string, {text: string; at: number}>();
  private failed = false;

  tick({bossbars}: RuntimeState): void {
    this.now++;
    if (yielded > 0) {
      // The other text replaced the bars, so there is nothing left to clear.
      yielded--;
      this.revision = -1;
      this.shown.clear();
      texts.clear();
      return;
    }
    let changed = noted || bossbars.revision !== this.revision;
    for (const [player, text] of texts) if (text.left-- <= 0) { texts.delete(player); changed = true; }
    if (!changed && this.now < this.due) return;
    noted = false;
    this.revision = bossbars.revision;
    this.due = Infinity;
    const before = this.shown;
    this.shown = new Map();
    for (const player of world.getAllPlayers()) {
      const {name} = player, last = before.get(name), text = texts.get(name);
      const bars = bossbarText(bossbars.bars.values(), name), own = text?.parts ?? [];
      // Bedrock's command has replaced what the display showed.
      if (!bars.length && (text ? text.sent : !last)) continue;
      // From here on the display holds the text, also after the bars are gone.
      if (text) text.sent = false;
      const rawtext: RawTextPart[] = [...bars, ...(bars.length && own.length ? [{text: "\n"}] : []), ...own];
      const key = JSON.stringify(rawtext), again = last !== undefined && this.now - last.at >= REFRESH_TICKS;
      const at = last?.text === key && !again ? last.at : this.now;
      if (rawtext.length) {
        this.shown.set(name, {text: key, at});
        this.due = Math.min(this.due, at + REFRESH_TICKS);
      }
      if (at !== this.now) continue;
      // BDS rejects an empty rawtext, so an empty text clears the action bar.
      const message = {rawtext: (rawtext.length ? rawtext : [{text: ""}]) as RawMessage[]};
      const sent = attempt(() => player.onScreenDisplay.setActionBar(message));
      // The bars are only shown approximately: failing to show them must not stop the commands.
      if (sent.ok || this.failed) continue;
      this.failed = true;
      console.warn(`[je2be] bossbar display failed: ${sent.error.message}`);
    }
  }
}
