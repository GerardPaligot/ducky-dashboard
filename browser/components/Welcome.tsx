import { ArrowRight, FolderPlus } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";

// Until a project is added, there is nothing to follow.
export function Welcome() {
  const { data, show } = useDucky();
  if (data.sources?.length) return null;
  return (
    <button
      className="panel welcome"
      onClick={() => show({ kind: "addProject" })}
    >
      <FolderPlus />
      <span>
        <b>Add a project</b>
        <small>Choose its folder to follow its agents and tasks.</small>
      </span>
      <ArrowRight className="ml-auto" />
    </button>
  );
}
