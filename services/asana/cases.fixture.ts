import { type Cases } from "../cases.fixture.ts";

const url = "https://app.asana.com/0/7/42";

const row = {
  ...{ gid: "42", name: "Task", completed: false, permalink_url: url },
  ...{ html_notes: "<body>Text</body>", workspace: { gid: "1" } },
  ...{ projects: [{ gid: "7", name: "List" }], assignee: { gid: "9" } },
  ...{ dependencies: [], dependents: [], subtasks: [], num_subtasks: 0 },
};

export const cases: Cases = {
  tasks: {
    home: {
      repository: "example/app",
      tasks: { tracker: "asana", kind: "project", id: "7" },
    },
    ...{ id: "42", url, missing: "43" },
    async read(_, args) {
      const [what, how] = args;
      const about = (flag: string) => args[args.indexOf(flag) + 1];
      if (what === "workspaces") return { data: [{ gid: "1", name: "Team" }] };
      if (what === "users") return { data: { gid: "9" } };
      if (what === "stories") return { data: [{ created_by: { gid: "9" } }] };
      if (what === "projects")
        return { data: { gid: "7", name: "List", workspace: { gid: "1" } } };
      if (how === "list") return { data: [row] };
      if (about("--task") === "42")
        return { data: { ...row, created_by: { gid: "9" } } };
      throw Object.assign(Error("private"), {
        stderr: "Asana API returned HTTP 404",
      });
    },
  },
};
