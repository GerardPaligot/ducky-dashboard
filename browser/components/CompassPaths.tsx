import { Save } from "lucide-react";
import { useState } from "react";
import { type CompassView } from "../../shared/schema/compass.ts";
import { CompassFailed } from "./CompassLine.tsx";
import { type CompassChange } from "./useCompass.ts";

// Where the two files are in the repository.
export function CompassPaths({
  change,
  view: { files, projectId },
}: {
  change: CompassChange;
  view: CompassView;
}) {
  const saved = { principles: files.principles.path, goals: files.goals.path };
  const [own, setOwn] = useState<Partial<typeof saved>>({});
  const paths = { ...saved, ...own };
  const isSame =
    paths.principles === saved.principles && paths.goals === saved.goals;
  return (
    <details className="panel lesson-part">
      <summary>Use other files</summary>
      <form
        className="compass-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (!isSame)
            change.act({ type: "paths", projectId, ...paths }, () =>
              setOwn({}),
            );
        }}
      >
        <label>
          File of the principles
          <input
            value={paths.principles}
            onChange={(e) => setOwn({ ...own, principles: e.target.value })}
          />
        </label>
        <label>
          File of the goals
          <input
            value={paths.goals}
            onChange={(e) => setOwn({ ...own, goals: e.target.value })}
          />
        </label>
        <button className="secondary" aria-disabled={change.busy || isSame}>
          <Save />
          Save the files
        </button>
      </form>
      <CompassFailed failed={change.failed} of={(r) => r.type === "paths"} />
    </details>
  );
}
