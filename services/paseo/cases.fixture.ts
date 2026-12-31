import { folder } from "../../testing/folder.ts";
import { type Cases } from "../cases.fixture.ts";
import { createPaseo, paseoOn } from "./server.ts";

const root = "/ducky-test/app";

const provider = {
  ...{ provider: "sample", label: "Sample", status: "available" },
  enabled: "Enabled",
};

const answers: Record<string, unknown> = {
  project: [{ projectId: "app", name: "App", kind: "git", path: root }],
  workspace: [{ workspaceId: "main", name: "Main", project: "App", cwd: root }],
  ls: [
    {
      ...{ id: "one", name: "Agent", provider: "codex", status: "idle" },
      ...{ workspaceId: "main", updatedAt: "2026-01-01", cwd: root },
    },
  ],
};

export const cases: Cases = {
  agents: {
    create: (run) => createPaseo(run, folder("paseo-data")),
    createOn(there, run) {
      there.programs.paseo = ({ argv: [, ...args] }) => run(args);
      return paseoOn(there.link);
    },
    run: async ([what, ask, id]) =>
      what === "provider"
        ? ask === "ls"
          ? [provider]
          : { provider: id, diagnostic: "Sample" }
        : (answers[what] ?? []),
    ...{ root, agentId: "one" },
  },
};
