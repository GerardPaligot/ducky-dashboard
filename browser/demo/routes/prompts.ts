import { asCleanupLesson } from "../../../shared/garden.ts";
import { repositoryOf } from "../../../shared/links.ts";
import { type PromptsRequest } from "../../../shared/schema/prompts.ts";
import { pageOf } from "../../../shared/state/page.ts";
import { type PromptReads } from "../../../shared/write-prompts.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { read } from "../state.ts";
import { acceptedLines } from "./compass.ts";
import { projectOf, tasksOf, view } from "./projects.ts";
import { overview } from "./snapshot.ts";
import { baseOf } from "./workflows.ts";

const acceptedIn = (id: string) => {
  const cleanup = read().garden?.cleanups.find((c) => c.id === id);
  return cleanup ? asCleanupLesson(cleanup) : acceptedLines(id);
};

const reads: PromptReads = {
  overview: async () => overview(),
  project: async (id, data) => pageOf(data, view(projectOf(id)), id),
  task: async (id, task) =>
    tasksOf(projectOf(id)).find((t) => t.id === task) ??
    read().tasks.find((t) => t.id === task),
  pull: async (id, number) =>
    read().prs.find(
      (p) =>
        p.number === number &&
        repositoryOf(p.url) === projectOf(id).repository.toLowerCase(),
    ),
  base: async (id) => baseOf(projectOf(id)),
  async accepted(data, { lessons = "" }) {
    const value = acceptedIn(lessons);
    return value ? { ...data, lessons: { weekly: [], list: [value] } } : data;
  },
};

// The demo has no service, so it writes the prompts itself, with the same code.
export const prompts: Route[] = [
  {
    method: "POST",
    path: "/api/prompts",
    async answer({ value }: Call<PromptsRequest>) {
      const { writePrompts } = await import("../../../shared/write-prompts.ts");
      const written = await writePrompts(value, reads);
      if ("problem" in written) throw new Refusal(409, written.problem);
      return written;
    },
  },
];
