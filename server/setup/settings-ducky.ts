// The settings that count for all of Ducky.
import { taskServices } from "../../services/index.ts";
import { firstLimits, runningName, runningOn } from "../../shared/limits.ts";
import {
  mostRunning,
  type LimitRequest,
  type Limits,
} from "../../shared/schema/limits.ts";
import { quotaLimit } from "../../shared/schema/quotas.ts";
import { type Allowed, type SetupValue } from "../../shared/schema/setup.ts";
import { relayUrl } from "../../shared/schema/relay.ts";
import { repositoryName, sameRepository } from "../../shared/schema/updates.ts";
import { settingNames } from "../../shared/setting-names.ts";
import { type Context } from "../context.ts";
import { Refusal } from "../refusal.ts";
import {
  choice,
  isRaised,
  none,
  onOff,
  raised,
  switched,
  wordIn,
  type Setting,
} from "./setting.ts";

const [percent] = quotaLimit.options;

const ofDucky = { ...({ place: "ducky", inFile: false } as const) };

const agents = { ...ofDucky, group: "limits" };

const running: Pick<Setting, "first" | "allowed" | "asks"> = {
  first: String(firstLimits.running),
  allowed: (): Allowed => ({
    ...{ kind: "number", min: 1, max: mostRunning },
    words: [none],
  }),
  asks: raised,
};

const numberIn = (value: SetupValue) => (value === none ? none : Number(value));

const limitFor = (request: LimitRequest) => ({ path: "/api/limits", request });

const limitsNow = (at: { places: { limits?: Limits } }) =>
  at.places.limits ?? firstLimits;

const usual: Setting[] = [
  {
    ...{ ...agents, ...running, key: "limits.agents", name: runningName },
    read: (at) => String(limitsNow(at).running),
    request: (_, value) => limitFor({ type: "mac", running: numberIn(value) }),
  },
  {
    ...{ ...agents, key: "limits.account", name: settingNames.account },
    first: String(firstLimits.account),
    allowed: () => ({
      ...{ kind: "number", min: percent.minValue!, max: percent.maxValue! },
      words: [none],
    }),
    read: (at) => String(limitsNow(at).account),
    request: (_, value) =>
      limitFor({ type: "account", account: numberIn(value) }),
    asks: (_, before, after) =>
      isRaised(before, after)
        ? "What Ducky starts by itself can then use more of each account."
        : undefined,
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
    normal({ ducky }, value) {
      if (!ducky.services.relay)
        throw new Refusal(409, "This Ducky cannot use a relay.");
      const url = wordIn(value).trim().replace(/\/$/, "");
      if (url.toLowerCase() === none) return none;
      if (relayUrl.safeParse(url).success) return url;
      throw new Refusal(
        409,
        "The address must look like https://relay.example.com, without a path.",
      );
    },
    request: (_, value) => ({
      path: "/api/relay",
      request: { url: value === none ? null : value },
    }),
    asks: () =>
      "The computers that are paired reach Ducky only through the relay with this address.",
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
    normal({ ducky }, value) {
      const usual = ducky.services.updates?.usual;
      if (!usual)
        throw new Refusal(
          409,
          "This copy of Ducky does not run from a release, so it cannot update itself.",
        );
      const name = wordIn(value);
      if (name.toLowerCase() === "usual" || sameRepository(name, usual))
        return usual;
      if (repositoryName.safeParse(name).success) return name;
      throw new Refusal(409, "Enter a repository as owner/name.");
    },
    request: ({ ducky }, value) => ({
      path: "/api/update/repository",
      request: {
        repository: value === ducky.services.updates?.usual ? null : value,
      },
    }),
    asks: () =>
      "The code of this repository then runs on this computer. Ducky installs nothing before you confirm its first version.",
  },
];

const ofComputers = ({ services }: Context): Setting[] =>
  (services.computers?.saved() ?? []).map(({ id, name }) => ({
    ...{ ...agents, ...running, key: "limits.agents." + name },
    name: `${runningName} on ${name}`,
    read: (at) => String(runningOn(limitsNow(at), id)),
    request: (_, value) =>
      limitFor({ type: "computer", id, running: numberIn(value) }),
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
