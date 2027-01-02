// What only opens a window on the computer of Ducky.
import { type DesignRequest } from "../../shared/schema/designs.ts";
import { resourceId } from "../../shared/schema/basics.ts";
import { type Action } from "../../shared/schema/runs.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { startFacts } from "../start-facts.ts";
import { named, taskRef } from "./common.ts";
import { byTask, doing, ofProject, quoted } from "./doing.ts";

const done = "It is open on the computer of Ducky.";

export const windowActions = [
  doing<Action>("/api/action")({
    name: "show-agent",
    about: "Opens an agent in its tool, by its ID or its title.",
    input: { agent: resourceId },
    needsCode: false,
    async make({ ducky, input, overview, project }) {
      const { agents } = await startFacts(ducky).project(project.id, overview);
      const all = agents.map(({ id, orchestrator, title }) => ({
        ...{ id, orchestrator, name: title },
      }));
      const { id, name, orchestrator } = named(all, input.agent, "agent");
      return {
        request: { type: "open", id },
        title: `Opens ${quoted(name)} in ${orchestratorNames[orchestrator]}.`,
        ...{ target: "window " + id, done },
      };
    },
  }),
  doing<DesignRequest>("/api/designs")({
    name: "show-design",
    about: "Opens the design of a task in the tool of its designer.",
    input: { task: taskRef },
    needsCode: false,
    make({ input, overview, project }) {
      const { id, title } = byTask(
        ofProject(overview.designs, project),
        input.task,
        "design",
      );
      return {
        request: { type: "open", id },
        title: `Opens the design of ${quoted(title)}.`,
        ...{ target: "window " + id, done },
      };
    },
  }),
];
