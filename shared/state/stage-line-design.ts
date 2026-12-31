import { designLabel } from "../../shared/designs.ts";
import { type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";

export function designLine({ design }: Subject): Said {
  if (!design) return;
  const { label, tone } = designLabel(design);
  return { result: label, tone };
}
