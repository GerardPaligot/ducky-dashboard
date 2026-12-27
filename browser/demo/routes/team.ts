import { teamId, type CopyRequest } from "../../../shared/schema/team.ts";
import {
  copyOf,
  copyProblem,
  isCopied,
  withCopy,
} from "../../../shared/team.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";

export const team: Route[] = [
  {
    method: "POST",
    path: "/api/team/copy",
    answer({ value }: Call<CopyRequest>) {
      const data = read();
      const { from, to } = value;
      const project = from === teamId ? to : from;
      const source = data.sources!.find((s) => s.id === project);
      if (!source) throw new Refusal(403, "Add this project to Ducky first.");
      if (isCopied(value, data.bots)) return;
      const problem = copyProblem(
        value,
        data,
        to === teamId ? undefined : source.repository,
      );
      if (problem) throw new Refusal(409, problem);
      change((old) => withCopy(old, copyOf(value, old), to));
    },
  },
];
