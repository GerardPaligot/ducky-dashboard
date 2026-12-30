import { linesOf, proofLabels } from "../../shared/evaluations.ts";
import { type Evaluation } from "../../shared/schema/ideas.ts";
import { Message } from "./Answer.tsx";

// What a bot found out about an idea. Its card and its history both show it.

export const EvaluationLines = ({ value }: { value: Evaluation }) => (
  <dl className="facts evaluation">
    {linesOf(value).map(({ id, label, name, note }) => (
      <div key={id}>
        <dt>{name}</dt>
        <dd>{label}</dd>
        <dd className="fact-note">{note}</dd>
      </div>
    ))}
  </dl>
);

export const EvaluationProofs = ({ value }: { value: Evaluation }) => (
  <details className="more">
    <summary>The proofs and the test</summary>
    <ul className="evaluation-proofs">
      {value.proofs.map(({ how, what }, i) => (
        <li key={i}>
          <b>{proofLabels[how]}</b> {what}
        </li>
      ))}
    </ul>
    <Message text={value.details} />
  </details>
);
