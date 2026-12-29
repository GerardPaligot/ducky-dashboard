import type { Service } from "../contract.ts";

// The ID of an Android app, such as "com.example.app".
const appId = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;

// Its reports have the names of the classes of the app, which often start with less than
// the ID, such as "com.example" for "com.example.browser".
export const namespaceOf = (app: string) =>
  app.split(".").slice(0, 2).join(".");

export const playConsole: Service = {
  folder: "play-console",
  name: "Play Console",
  command: "uv",
  access: "Check Play ADC access.",
  home: "https://play.google.com/console",
  runs: (command) => command === "uv",
  runsIn: ".agents/skills/android-vitals",
  says: { signedOut: /ADC unavailable/i },
  crashes: {
    ...{ id: "playConsole", errors: "vitals" },
    isApp: (app) => app.length <= 255 && appId.test(app),
    example: "com.example.app",
    shows: "Top 10 per type and app · Last 24 complete UTC hours",
    unread: "Issue details unavailable. Refresh Android vitals.",
    prompt: (kind, id) =>
      `Investigate Play Console ${kind} ${id} using android-vitals.`,
  },
};
