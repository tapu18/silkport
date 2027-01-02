import { isNumberFormat, numberFormatLoss, scoreDisplay, scoreDisplayText, scoreDisplayLoss } from "./display.ts";
import { resistedLoss } from "../../runtime/damage-criteria.ts";
import { criterionLoss, isSupportedCriterion } from "../../runtime/scores.ts";
import { entityTarget } from "../../runtime/context.ts";
import type { CapabilityInput, CapabilityResult } from "../capability.ts";
import { invalidCapability } from "../capability.ts";

/** Why the form is unsupported. The converter's report tells the causes apart by this text (#838). */
function unsupportedForm(group: string | undefined, op: string | undefined, text: (name: string) => string | undefined, displayName: boolean): string {
  if (op === "modify" || op === "display" || op === "setdisplay") return scoreDisplayLoss;
  const form = "unsupported score form";
  if (group === "objectives" && op === "add") {
    const criterion = text("criteria");
    if (criterion !== undefined && !isSupportedCriterion(criterion)) {
      const loss = criterionLoss(criterion);
      return `${form}: criterion ${criterion}${loss ? `: use ${loss}` : ""}`;
    }
    if (displayName) return `${form}: display name is not static text`;
  }
  return form;
}

/** Decide whether the score runtime supports this command's parsed form. */
export function assessScore(input: CapabilityInput): CapabilityResult {
  if (input.status === "invalid") return invalidCapability(input);
  const command = input.ir.command;
  const nodes = command?.nodes ?? [];
  const text = (name: string) => {
    const v = nodes.find(n => n.kind === "argument" && n.name === name)?.value;
    return v && (v.kind === "name" || v.kind === "word" || v.kind === "string") ? v.value : undefined;
  };
  const group = nodes[0]?.name, op = nodes[1]?.name;
  const numberFormat = group === "objectives" && isNumberFormat(nodes);
  let supported = command?.name === "trigger";
  if (command?.name === "scoreboard" && group === "objectives") {
    if (op === "setdisplay") supported = !!text("slot") && ["sidebar", "list", "below_name"].includes(text("slot")!);
    else if (op === "modify") supported = numberFormat || (nodes.some(n => n.name === "displayname") && scoreDisplayText(nodes, "displayName") !== undefined);
    else supported = !!text("objective") && (op === "remove" || (op === "add" && isSupportedCriterion(text("criteria")))) && (!nodes.some(n => n.name === "displayName") || scoreDisplayText(nodes, "displayName") !== undefined);
  } else if (command?.name === "scoreboard" && group === "players") {
    const holder = text("targets") ?? text("target");
    const objective = text("objective") ?? text("targetObjective");
    const selection = nodes.find(n => n.name === "target" || n.name === "targets")?.value;
    const selected = selection?.kind === "selector" && !!entityTarget(selection);
    if (selected || holder) {
      if (op === "display" && objective) supported = nodes.some(n => n.name === "name" && n.kind === "literal") && (!nodes.some(n => n.kind === "argument" && n.name === "name") || scoreDisplayText(nodes, "name") !== undefined);
      else if (op === "reset" || (op === "enable" && objective)) supported = true;
      else if (objective && op === "get") supported = true;
      else if (objective && op === "operation") {
        const source = text("source"), operator = text("operation");
        const sourceTarget = entityTarget(nodes.find(n => n.name === "source")?.value);
        const selectedSource = sourceTarget?.kind === "selector";
        supported = (!!source || selectedSource) && !!text("sourceObjective") && !!operator && ["=", "+=", "-=", "*=", "/=", "%=", "<", ">", "><"].includes(operator);
      } else if (objective && ["set", "add", "remove"].includes(op ?? "")) {
        supported = nodes.some(n => n.name === "score" && n.value?.kind === "number");
      }
    }
  }
  // An alias is not shown in BE at all, so only an objective's label has differences of its own.
  const label = supported && group === "objectives" ? scoreDisplay(nodes, "displayName") : undefined;
  const partial = supported && group === "objectives" && op === "add" ? resistedLoss(text("criteria") ?? "") : undefined;
  return { status: supported ? "runtime" : "unsupported", reason: supported ? "score runtime" : unsupportedForm(group, op, text, nodes.some(n => n.name === "displayName")), warnings: numberFormat ? [numberFormatLoss] : op === "display" ? [scoreDisplayLoss] : [...(label?.notes ?? []).map(note => `objective display name: ${note}`), ...(partial ? [partial] : [])], requiredContext: [] };
}
