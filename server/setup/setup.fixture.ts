// A Ducky of invented stores, for the quick tests of the settings.
import { first } from "../../shared/follow.fixture.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Places } from "../../shared/team.ts";
import { type Context } from "../context.ts";
import { atPlace } from "./setting.ts";

const project = (sourceId: string): DuckyProject => ({
  ...{ id: "00000000-0000-4000-8000-000000000100", sourceId },
  ...{ workspaceId: "main", name: "App", workspaceName: "Main" },
  ...{ repository: "example/app", tasks: { tracker: "github" } },
  services: {
    agents: {},
    tasks: { source: { tracker: "github" } },
    code: { repository: "example/app" },
  },
});

export type Invented = { places: Places; more?: Record<string, unknown> };

// Only what a setting reads. Anything else fails, so that a test says it.
export function invented({ places, more }: Invented) {
  const { workflows } = places;
  const ids = new Set([
    ...(places.bots ?? []).map((b) => b.sourceId),
    ...(places.follows ?? []).map((f) => f.sourceId),
  ]);
  const projects = [...ids].filter((id) => id.startsWith("/")).map(project);
  return {
    bots: { list: () => places.bots ?? [] },
    team: {
      follows: () => places.follows ?? [],
      teams: () => places.teams ?? [],
    },
    harnesses: { list: () => places.harnesses ?? [] },
    limits: { get: () => places.limits },
    workflows: {
      list: () => workflows?.saved ?? [],
      rules: () => workflows?.rules ?? [],
      places: () => workflows?.places ?? [],
      stacks: (id: string) =>
        workflows?.stacking?.some((s) => s.sourceId === id) ?? false,
      refining: () => workflows?.refining ?? [],
    },
    checks: {
      merging: () => workflows?.merging ?? [],
      answering: () => workflows?.answering ?? [],
      approving: () => workflows?.approving ?? [],
    },
    projects: {
      list: () => projects,
      enabled: () => new Set(projects.map((p) => p.sourceId)),
      checkoutsOf: () => [],
    },
    stars: { list: () => [] },
    lessons: { weekly: () => [] },
    garden: { starts: () => [] },
    compass: {
      pathsOf: () => ({ principles: "a.md", goals: "b.md" }),
    },
    ownBots: { paused: () => [] },
    plans: { paused: () => false },
    services: {
      readPlaces: async () => ({
        places: [
          { id: "1", name: "Home" },
          { id: "2", name: "Work" },
        ],
        ...{ chosen: "1", fixed: false },
      }),
    },
    ...more,
  } as unknown as Context;
}

export const placeIn = (sourceId = "", given: Partial<Invented> = {}) =>
  atPlace(invented({ places: first(), ...given }), sourceId);
