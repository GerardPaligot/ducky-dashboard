import { settingNames } from "../../shared/setting-names.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useClick } from "../lib/clicking.ts";
import { onClone, placesOf, runsOnOf } from "../../shared/state/computers.ts";
import { remote } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { Explain } from "./Explain.tsx";
import { ComputerField } from "./WhichComputer.tsx";

// Where the new work of a project goes. Nothing while there is only this Mac.
export function RunsOn({ project }: { project: DuckyProject }) {
  const { data, show } = useDucky();
  const act = useClick();
  const { sourceId, name } = project;
  const places = placesOf(data, sourceId);
  const computer = runsOnOf(data, sourceId);
  const isNew = data.computers?.some((c) => !places.includes(c.id));
  const scope = "runs on " + sourceId;
  if (places.length < 2 && !computer && !isNew) return null;
  return (
    <div className="line-setting runs-on">
      <ComputerField
        label={settingNames.computer}
        places={places}
        value={computer}
        fixed={places.length < 2}
        choose={(id) =>
          act({
            ...{ kind: "runsOn", title: name, scope },
            request: { sourceId, computer: id },
          })
        }
      />
      <Explain of="computers" />
      {isNew && !remote && (
        <button
          className="secondary"
          onClick={() => show({ kind: "cloneProject", project })}
        >
          Bring to another computer
        </button>
      )}
      <ClickNote on={[...onClone(sourceId), scope]} />
    </div>
  );
}
