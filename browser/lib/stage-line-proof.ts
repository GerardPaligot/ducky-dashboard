import { proofLabel } from "../../shared/proofs.ts";
import { type ProofCounts } from "../../shared/schema/proofs.ts";
import { type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";

// The same words and colour in the line, in the card and before a merge.
export const proofResult = (counts: ProofCounts) => ({
  result: proofLabel(counts),
  tone: counts.failed ? "failed" : counts.unchecked ? "waiting" : undefined,
});

export const proofLine = ({ run }: Subject): Said =>
  run?.proof && proofResult(run.proof);
