// The register of all settings. A new setting is one entry in a file of its group.
import { inTeam, type At, type Setting } from "./setting.ts";
import { duckySettings } from "./settings-ducky.ts";
import { projectSettings } from "./settings-project.ts";
import { workSettings } from "./settings-work.ts";
import { type Context } from "../context.ts";

export const allSettings = (ducky: Context): Setting[] => [
  ...workSettings,
  ...projectSettings,
  ...duckySettings(ducky),
];

// Those that count at this place. Without a project or a team, only those of Ducky.
export const settingsAt = (at: At) =>
  allSettings(at.ducky).filter(
    ({ place }) =>
      place === "ducky" || (!!at.sourceId && (place === "team" || !inTeam(at))),
  );
