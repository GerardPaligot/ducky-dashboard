// A setup file for a project or a team. The rules are in `server/setup/apply.ts`.
import { z } from "zod";
import { text } from "../../shared/schema/basics.ts";
import { defineShared, type Action } from "../confirmations.ts";
import { lookAt, lookFor } from "../setup/again.ts";
import { planApply } from "../setup/apply.ts";
import { readFile } from "../setup/file.ts";
import { placeAsked } from "../setup/reads.ts";
import { atPlace } from "../setup/setting.ts";
import { mergeRisks } from "../setup/settings-work.ts";
import { madeDraft } from "./doing.ts";

const path = "/api/setup/apply";

const apply = defineShared({
  ...{ name: "setup-apply", command: "setup", needsCode: true, place: "team" },
  ...{ path, values: [] },
  about:
    "Gives a project or a team the bots and the settings of a setup file. It deletes no bot.",
  input: z.strictObject({ file: z.unknown(), team: text.optional() }),
  async draft(ducky, project, { file: given, team }, id) {
    const { name, sourceId } = placeAsked(ducky, project, team);
    const file = readFile(given);
    const ids = Object.fromEntries(
      file.bots.map((b) => [b.name, id("bot " + b.name)]),
    );
    const plan = await planApply(ducky, { sourceId, file, ids });
    const { lines, prompts, warnings } = plan.shown;
    const requestId = id("setup");
    return madeDraft(path, {
      request: { id: requestId, sourceId, file, seen: plan.seen, ids },
      title: `Applies a setup file to ${name}.`,
      lines: [
        ...lines,
        ...(plan.merges ? await mergeRisks(atPlace(ducky, sourceId)) : []),
      ],
      ...{ warnings, prompts },
      seen: lookFor({ id: requestId }),
      ...{ target: "setup " + sourceId, done: `${name} has this setup.` },
    });
  },
  happened: lookAt(z.object({ id: z.uuid() }), ({ setups }, { id }) =>
    setups.has(id) ? "done" : "nothing",
  ),
});

export const fileActions: Action[] = [apply];
