import { type Cases } from "../cases.fixture.ts";

export const cases: Cases = {
  crashes: {
    app: "com.example.app",
    async read(_, args) {
      if (args.includes("--doctor")) return "";
      const type = args.includes("ANR") ? "ANR" : "CRASH";
      const asked = args.find((arg) => arg.startsWith("--issue="));
      return asked
        ? { type, issue: asked.slice(8), reports: [{ frames: ["a.b"] }] }
        : { type, issues: [{ id: "one", cause: "Null", reports: "10-99" }] };
    },
  },
};
