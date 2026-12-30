import { kindNames } from "../../shared/finding-kinds.ts";
import { partNames } from "../../shared/parts.ts";
import { type Part } from "../../shared/schema/parts.ts";
import { type FindingKind } from "../../shared/schema/finding-kinds.ts";
import {
  type Proof as Proven,
  type ProofWay,
} from "../../shared/schema/proofs.ts";

export const ways: Record<ProofWay, string> = {
  run: "Ran",
  steps: "Steps",
  code: "Read in the code",
};

// How a bot proved a bug. An agent wrote both texts, so they are never more than text.
export function Proof({
  kind,
  proof,
  secret,
}: {
  kind?: FindingKind;
  proof?: Proven;
  secret?: boolean;
}) {
  if (!proof)
    // A secret needs none.
    return kind === "bug" && !secret ? <small>Without a proof</small> : null;
  return (
    <details className="proof">
      <summary>Proof</summary>
      <dl>
        <dt>{ways[proof.way]}</dt>
        <dd>{proof.how}</dd>
        <dt>Result</dt>
        <dd>{proof.result}</dd>
      </dl>
    </details>
  );
}

// What a finding is, in a word. One from before the kinds has none.
export const Kind = ({ kind }: { kind?: FindingKind }) =>
  kind && <b className="finding-kind">{kindNames[kind]}</b>;

// The part of a review of the Architect that it belongs to.
export const PartOf = ({ part }: { part?: Part }) =>
  part && <small className="finding-part">{partNames[part]}</small>;
