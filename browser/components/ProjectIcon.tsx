import { type CSSProperties } from "react";
import { hueOf, letterOf } from "../../shared/state/projects.ts";

// The color says nothing by itself. The name is always beside it.
export const ProjectIcon = ({ id, name }: { id: string; name: string }) => (
  <span
    className="project-icon"
    style={{ "--hue": hueOf(id) } as CSSProperties}
    aria-hidden
  >
    {letterOf(name)}
  </span>
);
