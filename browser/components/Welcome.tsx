import { ArrowRight, FolderCog } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";

// Until a project is selected, there is nothing to follow.
export function Welcome() {
  const { data, go } = useDucky();
  const { errors, sources } = data;
  if (sources?.some((p) => p.enabled)) return null;
  // A tool that does not answer may still know projects.
  if (!sources?.length && (errors.paseo || errors.orca)) return null;
  return (
    <button className="panel welcome" onClick={() => go("Local projects")}>
      <FolderCog />
      <span>
        <b>Choose projects</b>
        <small>Include agents and workspaces in Ducky.</small>
      </span>
      <ArrowRight className="ml-auto" />
    </button>
  );
}
