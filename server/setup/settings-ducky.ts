// The settings that count for all of Ducky.
import { taskServices } from "../../services/index.ts";
import { firstLimits, runningName, runningOn } from "../../shared/limits.ts";
import { mostRunning, type Limits } from "../../shared/schema/limits.ts";
import { quotaLimit } from "../../shared/schema/quotas.ts";
import { type Allowed } from "../../shared/schema/setup.ts";
import { settingNames } from "../../shared/setting-names.ts";
import { type Context } from "../context.ts";
import { Refusal } from "../refusal.ts";
import { none, switched, onOff, choice, type Setting } from "./setting.ts";

const [percent] = quotaLimit.options;

const ofDucky = { ...({ place: "ducky", inFile: false } as const) };

const agents = { ...ofDucky, group: "limits" };

const running: Pick<Setting, "first" | "allowed"> = {
  first: String(firstLimits.running),
  allowed: (): Allowed => ({
    ...{ kind: "number", min: 1, max: mostRunning },
    words: [none],
  }),
};

const limitsNow = (at: { places: { limits?: Limits } }) =>
  at.places.limits ?? firstLimits;

const usual: Setting[] = [
  {
    ...{ ...agents, ...running, key: "limits.agents", name: runningName },
    read: (at) => String(limitsNow(at).running),
  },
  {
    ...{ ...agents, key: "limits.account", name: settingNames.account },
    first: String(firstLimits.account),
    allowed: () => ({
      ...{ kind: "number", min: percent.minValue!, max: percent.maxValue! },
      words: [none],
    }),
    read: (at) => String(limitsNow(at).account),
  },
  {
    ...{ ...ofDucky, key: "ducky.paused", name: "Pause the planned starts" },
    ...{ group: "ducky", changedBy: "ducky pause, or ducky continue" },
    first: "off",
    allowed: () => switched(),
    read: (at) => onOff(at.ducky.plans.paused()),
  },
  {
    ...{ ...ofDucky, key: "relay.address", name: settingNames.relay },
    ...{ group: "relay", first: none },
    allowed: () => ({
      ...{ kind: "text", most: 300 },
      form: `https://relay.example.com without a path, or ${none}`,
    }),
    read: (at) => at.ducky.services.relay?.look().url ?? none,
  },
  {
    ...{ ...ofDucky, key: "updates.repository", name: settingNames.updates },
    group: "updates",
    allowed: () => ({
      ...{ kind: "text", most: 140 },
      form: "owner/name, or usual for the repository of Ducky",
    }),
    async read(at) {
      const status = await at.ducky.services.updates?.status();
      return status?.repository ?? none;
    },
  },
];

const ofComputers = ({ services }: Context): Setting[] =>
  (services.computers?.saved() ?? []).map(({ id, name }) => ({
    ...{ ...agents, ...running, key: "limits.agents." + name },
    name: `${runningName} on ${name}`,
    read: (at) => String(runningOn(limitsNow(at), id)),
  }));

// The places that an account has at a task service.
async function placesAt({ services }: Context, tracker: string) {
  const found = await services.readPlaces(tracker);
  if (found) return found;
  throw new Refusal(409, "This service has no places.");
}

const ofTrackers = (): Setting[] =>
  taskServices().flatMap(({ lists, tracker }) =>
    lists?.places
      ? {
          ...{ ...ofDucky, key: "tasks.place." + tracker, group: "tasks" },
          name: lists.places,
          allowed: async ({ ducky }) => {
            const { places } = await placesAt(ducky, tracker);
            return choice(
              Object.fromEntries(places.map((p) => [p.name, p.name])),
            );
          },
          read: async ({ ducky }) => {
            const { chosen, places } = await placesAt(ducky, tracker);
            return places.find((p) => p.id === chosen)?.name ?? none;
          },
          request: async ({ ducky }, value) => {
            const { fixed, places } = await placesAt(ducky, tracker);
            if (fixed)
              throw new Refusal(
                409,
                "A project uses this place, so it cannot change.",
              );
            const { id } = places.find((p) => p.name === value)!;
            return { path: "/api/task-places", request: { tracker, id } };
          },
        }
      : [],
  );

export const duckySettings = (ducky: Context): Setting[] => [
  ...[usual[0], ...ofComputers(ducky)],
  ...usual.slice(1),
  ...ofTrackers(),
];
