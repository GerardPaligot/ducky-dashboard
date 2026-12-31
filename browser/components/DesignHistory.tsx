import { type ShownDesign } from "../../shared/schema/designs.ts";
import { designEvents } from "../../shared/state/designs.ts";
import { useDucky } from "../lib/ducky.ts";
import { age } from "../../shared/state/work.ts";

// Who approved a design, when and why.
export function DesignHistory({ design }: { design: ShownDesign }) {
  const { data } = useDucky();
  const events = designEvents(design, {
    designer: data.bots?.find((b) => b.id === design.designer.botId)?.name,
    started: (id) => !!data.assignments?.some((a) => a.requestId === id),
  });
  if (!events.length) return null;
  return (
    <ul className="design-history" aria-label="Decisions about the design">
      {events.map(({ at, decisions, label, text }) => (
        <li key={at + label}>
          <b>{label}</b> <small>{age(at)}</small>
          {text && <p>{text}</p>}
          {decisions && (
            <ul>
              {decisions.map((decision) => (
                <li key={decision}>{decision}</li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
