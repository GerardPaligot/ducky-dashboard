import { type Snapshot } from "../../shared/schema/snapshot.ts";

// What did not answer in time after the owner asked for new data.
export function Unanswered({ answers }: { answers: (Snapshot | undefined)[] }) {
  const names = new Set(answers.flatMap((a) => a?.refresh?.unanswered ?? []));
  if (!names.size) return null;
  return (
    <p className="warning" role="status">
      No answer in time from {[...names].join(", ")}. Ducky shows what it had.
    </p>
  );
}
