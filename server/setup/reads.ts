// What `GET /api/setup/:part` gives: one function for each part. Nothing here changes anything.
import { taskServices } from "../../services/index.ts";
import { botsOf } from "../../shared/bots.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { noSsh, toolsOn, wayName } from "../../shared/schema/computers.ts";
import {
  notificationChoices,
  notificationNames,
} from "../../shared/schema/notifications.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  type SetupAnswer,
  type SetupPart,
  type SetupRow,
  type SetupSection,
  type SetupValue,
} from "../../shared/schema/setup.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { writerNames } from "../../shared/schema/task-commands.ts";
import { teamNameOf } from "../../shared/team.ts";
import { sourceLink } from "../../shared/tasks.ts";
import { toolName } from "../../shared/tool-names.ts";
import { usesTool } from "../../shared/services.ts";
import { named } from "../actions/common.ts";
import { type Context } from "../context.ts";
import { readAccounts } from "../launch-accounts.ts";
import { runsOn } from "../located.ts";
import { Refusal } from "../refusal.ts";
import { errorIn } from "../route.ts";
import { startFacts } from "../start-facts.ts";
import { botLine, fieldsOf } from "./bot-fields.ts";
import { readLearned } from "./learned.ts";
import { atPlace, none, onOff, type At, type Setting } from "./setting.ts";
import { settingsAt } from "./settings.ts";
import { computerName } from "./settings-project.ts";

// What the command asks about: a project, or a team by its name or ID.
export type Place = { sourceId: string; name: string; project?: DuckyProject };

const noPlace = "Choose a project with --project, or a team with --team.";

export function placeAsked(
  { team }: Pick<Context, "team">,
  project?: DuckyProject,
  wanted?: string,
): Place {
  if (wanted !== undefined) {
    const { id, name } = named(team.teams(), wanted, "team");
    return { sourceId: id, name };
  }
  if (!project) throw new Refusal(409, noPlace);
  return { sourceId: project.sourceId, name: project.name, project };
}

type Asked = { project?: DuckyProject; team?: string; name?: string };

const at = (ducky: Context, { name: _, ...place }: Place) =>
  atPlace(ducky, place.sourceId, place.project);

const row = (key: string, name: string, value: SetupValue): SetupRow => ({
  ...{ key, name, value },
});

const unread = "Ducky could not read it now.";

// A service that does not answer hides one value, and not the whole list.
export async function settingRow(
  setting: Setting,
  place: At,
): Promise<SetupRow> {
  const { changedBy, first, key, name } = setting;
  const shown = { key, name, first, change: changedBy };
  try {
    const [value, allowed] = await Promise.all([
      setting.read(place),
      setting.allowed(place),
    ]);
    return { ...shown, value, allowed };
  } catch {
    return { ...shown, value: unread };
  }
}

async function settings(ducky: Context, asked: Asked): Promise<SetupAnswer> {
  const { name: wanted, project, team } = asked;
  const place =
    project || team !== undefined
      ? placeAsked(ducky, project, team)
      : undefined;
  const all = settingsAt(place ? at(ducky, place) : atPlace(ducky));
  const groups = [...new Set(all.map((s) => s.group))].map((id) => ({
    ...{ id, name: id },
  }));
  const chosen =
    wanted === undefined ? groups : [named(groups, wanted, "group")];
  const now = place ? at(ducky, place) : atPlace(ducky);
  return {
    title: place ? `Settings of ${place.name}` : "Settings of Ducky",
    sections: await Promise.all(
      chosen.map(async ({ id }) => {
        const rows = await Promise.all(
          all.filter((s) => s.group === id).map((s) => settingRow(s, now)),
        );
        const lost = rows.filter((r) => r.value === unread).map((r) => r.name);
        return {
          title: id,
          ...(lost.length && {
            note: `Ducky could not read this now: ${lost.join(", ")}.`,
          }),
          rows,
        };
      }),
    ),
  };
}

function projectLine(ducky: Context, project: DuckyProject) {
  const { computer } = runsOn(ducky.projects, project);
  return [
    project.repository,
    sourceLink(project).label,
    ...(computer ? ["runs on " + computerName(ducky, computer)] : []),
  ];
}

async function projects(ducky: Context, { name }: Asked): Promise<SetupAnswer> {
  const all = ducky.projects.list();
  if (name === undefined)
    return {
      title: "Projects",
      sections: [
        {
          ...(!all.length && { note: "Ducky has no project yet." }),
          rows: all.map((p) => row(p.id, p.name, projectLine(ducky, p))),
        },
      ],
    };
  const project = named(all, name, "project");
  const place = atPlace(ducky, project.sourceId, project);
  const team = linkOf(place.places, project.sourceId)?.team;
  return {
    title: project.name,
    sections: [
      {
        rows: [
          row("id", "ID", project.id),
          row("folder", "Folder", project.sourceId),
          row("repository", "Repository", project.repository),
          row("list", "Task list", sourceLink(project).label),
          row("team", "Team", team ? teamNameOf(place.places, team) : none),
        ],
      },
      {
        title: "Settings",
        rows: await Promise.all(
          settingsAt(place)
            .filter((s) => s.group === "project")
            .map((s) => settingRow(s, place)),
        ),
      },
    ],
  };
}

async function bots(ducky: Context, asked: Asked): Promise<SetupAnswer> {
  const place = placeAsked(ducky, asked.project, asked.team);
  const now = at(ducky, place);
  const all = botsOf(now.places.bots, place.sourceId);
  if (asked.name === undefined)
    return {
      title: `Bots of ${place.name}`,
      sections: [
        {
          ...(!all.length && { note: "There is no bot here." }),
          rows: all.map((b) => row(b.id, b.name, botLine(b))),
        },
      ],
    };
  const bot = named(all, asked.name, "bot");
  return {
    title: bot.name,
    sections: [
      {
        rows: await Promise.all(
          fieldsOf(bot).map(async (field) => ({
            ...row(field.key, field.name, field.read(bot, now)),
            allowed: await field.allowed(now, bot),
          })),
        ),
      },
    ],
  };
}

const followersOf = ({ projects, team }: Context, id: string) =>
  team
    .follows()
    .filter((f) => f.team === id)
    .map(
      ({ sourceId }) =>
        projects.list().find((p) => p.sourceId === sourceId)?.name ?? sourceId,
    );

function teams(ducky: Context, { name }: Asked): SetupAnswer {
  const all = ducky.team.teams();
  if (name === undefined)
    return {
      title: "Teams",
      sections: [
        {
          ...(!all.length && { note: "Ducky has no team yet." }),
          rows: all.map((t) => row(t.id, t.name, followersOf(ducky, t.id))),
        },
      ],
    };
  const team = named(all, name, "team");
  return {
    title: team.name,
    sections: [
      {
        rows: [
          row("id", "ID", team.id),
          row("projects", "Projects", followersOf(ducky, team.id)),
        ],
      },
      {
        title: "Bots",
        rows: botsOf(ducky.bots.list(), team.id).map((b) =>
          row(b.id, b.name, botLine(b)),
        ),
      },
    ],
  };
}

const date = (at?: string) => at ?? "never";

async function computers(
  { services }: Context,
  { name }: Asked,
): Promise<SetupAnswer> {
  const { checks, relay } = services;
  const all = services.computers?.saved() ?? [];
  const shown = services.computers?.shown() ?? [];
  const pairings = relay?.look().pairings ?? [];
  const state = ({ id, on }: (typeof all)[number]) =>
    on ? (shown.find((c) => c.id === id)?.state ?? "connecting") : "off";
  if (name !== undefined) {
    const computer = named(all, name, "computer");
    const { id, pairing, ssh } = computer;
    const reason = shown.find((c) => c.id === id)?.reason;
    const items = (await checks?.last(id)) ?? [];
    return {
      title: computer.name,
      sections: [
        {
          rows: [
            row("id", "ID", id),
            row("state", "State", state(computer)),
            ...(reason ? [row("reason", "Reason", reason)] : []),
            row("way", "Reached by", wayName(computer)),
            ...(!pairing && ssh !== noSsh ? [row("ssh", "SSH name", ssh)] : []),
            row(
              ...(["tools", "Agent tools"] as const),
              toolsOn(computer).map((t) => orchestratorNames[t]),
            ),
          ],
        },
        {
          title: "Last check",
          rows: items.map(({ help, ok, what }) =>
            row(what, what, ok ? "ready" : (help ?? "missing")),
          ),
        },
      ].filter(({ rows }) => rows.length),
    };
  }
  const isUsed = (id: string) => all.some((c) => c.pairing === id);
  return {
    title: "Computers",
    sections: [
      {
        ...(!all.length && { note: "Ducky uses no other computer." }),
        rows: all.map((c) =>
          row(c.id, c.name, [
            state(c),
            ...toolsOn(c).map((t) => orchestratorNames[t]),
          ]),
        ),
      },
      {
        title: "Paired through the relay",
        rows: pairings.map(({ id, kind, lastAt, name }) =>
          row(id, name, [
            kind === "use"
              ? "uses Ducky"
              : isUsed(id)
                ? "runs agents"
                : "can run agents, and is not in Ducky yet",
            "last here: " + date(lastAt),
          ]),
        ),
      },
    ].filter(({ rows }, i) => !i || rows.length),
  };
}

function devices(
  { devices: store, publicOrigin }: Context,
  { name }: Asked,
): SetupAnswer {
  const all = store.list();
  const choices = (id: string) =>
    store.subscriptions().find((s) => s.deviceId === id)?.choices;
  if (name !== undefined) {
    const { id, name: title, pairedAt } = named(all, name, "device");
    const now = choices(id);
    return {
      title,
      sections: [
        { rows: [row("id", "ID", id), row("paired", "Paired", pairedAt)] },
        {
          title: "Notifications",
          ...(!now && {
            note: "This device receives nothing. Only its own page can turn them on.",
          }),
          rows: now
            ? notificationChoices
                .keyof()
                .options.map((key) =>
                  row(key, notificationNames[key], onOff(now[key])),
                )
            : [],
        },
      ],
    };
  }
  return {
    title: "Devices",
    sections: [
      {
        ...(publicOrigin
          ? !all.length && { note: "No device is paired." }
          : { note: "Remote access is off." }),
        rows: all.map((d) =>
          row(d.id, d.name, [
            "paired " + d.pairedAt,
            choices(d.id) ? "gets notifications" : "gets no notification",
          ]),
        ),
      },
    ],
  };
}

async function accounts(ducky: Context, asked: Asked): Promise<SetupAnswer> {
  const { projects, services, standIns } = ducky;
  const { name, project } = asked;
  // A tool that the project does not use has nothing to say here.
  const tools = services.orchestrators.filter(
    ({ id }) => !project || usesTool(project, id),
  );
  const found = await Promise.all(
    tools.map(async (orchestrator): Promise<SetupSection[]> => {
      const { id } = orchestrator;
      const title = orchestratorNames[id];
      const answer = await startFacts(ducky)
        .tools({ orchestrator: id })
        .catch(() => undefined);
      if (!answer) return [{ title, note: unread, rows: [] }];
      return Promise.all(
        answer.tools
          .filter((t) => !t.problem && !t.unread)
          .map(async (tool) => {
            const ref = { orchestrator: id, provider: tool.id };
            const chosen =
              project && projects.preferredAccount(project.sourceId, ref);
            const reads = await readAccounts(
              services.tools,
              orchestrator,
              tool.id,
            );
            return {
              title: `${title} · ${tool.name} (${id} ${tool.id})`,
              ...(!Array.isArray(reads) && { note: errorIn(reads) }),
              rows: (Array.isArray(reads) ? reads : [])
                .filter((a) => a.usable)
                .map((a) =>
                  row(a.id, a.name, [
                    a.id,
                    a.id === chosen ? "default of the project" : "can be used",
                  ]),
                ),
            };
          }),
      );
    }),
  );
  const isIt = ({ key, name: label }: SetupRow) =>
    name === undefined ||
    [key, label].some((v) => v.toLowerCase() === name.toLowerCase());
  const sections = found.flat().flatMap((section) => {
    const rows = section.rows.filter(isIt);
    return rows.length || (section.note && name === undefined)
      ? { ...section, rows }
      : [];
  });
  if (name !== undefined && !sections.length)
    named(
      found.flatMap((list) =>
        list.flatMap(({ rows }) =>
          rows.map((r) => ({ id: r.key, name: r.name })),
        ),
      ),
      ...([name, "account"] as const),
    );
  const allowed = standIns
    .list()
    .filter((s) => name === undefined || s.account === name)
    .map((s) =>
      row(
        `${s.computer} ${s.orchestrator} ${s.provider} ${s.account}`,
        `${s.account} of ${toolName(s)} on ${computerName(ducky, s.computer)}`,
        s.other,
      ),
    );
  return {
    title: project ? `Accounts for ${project.name}` : "Accounts",
    sections: [
      ...sections,
      ...(allowed.length
        ? [{ title: "Allowed on other computers", rows: allowed }]
        : []),
    ],
  };
}

function lists({ taskCommands }: Context, { name }: Asked): SetupAnswer {
  const all = taskCommands.all();
  const label =
    taskServices().find((s) => s.commands)?.commands?.label ?? "Task lists";
  if (name === undefined)
    return {
      title: label,
      sections: [
        {
          ...(!all.length && { note: "Ducky has no list of yours yet." }),
          rows: all.map((l) => row(l.id, l.name, writerNames[l.writers])),
        },
      ],
    };
  const list = named(all, name, "list");
  return {
    title: list.name,
    sections: [
      {
        rows: [
          row("id", "ID", list.id),
          row("list", "Command that lists the tasks", list.list),
          row("done", "Command that marks one as done", list.done ?? none),
          row("writers", "Who can write in it", writerNames[list.writers]),
        ],
      },
    ],
  };
}

const short = (commit: string) => commit.slice(0, 7);

async function update({ services }: Context): Promise<SetupAnswer> {
  const now = await services.updates?.status();
  const title = "Version of Ducky";
  if (!now)
    return {
      title,
      sections: [
        {
          note: "This copy of Ducky does not run from a release, so it cannot update itself.",
          rows: [],
        },
      ],
    };
  const { held, live, offer, previous, problem, repository, run } = now;
  const version = ({ commit, date }: { commit: string; date?: string }) =>
    short(commit) + (date ? ", from " + date : "");
  return {
    title,
    sections: [
      {
        note: problem,
        rows: [
          row("live", "Live", version(live)),
          row("repository", "Updates come from", repository ?? none),
          ...(run
            ? [
                row(...(["run", run.active ? "Now" : "Last update"] as const), [
                  short(run.commit),
                  run.step,
                  ...(run.message ? [run.message] : []),
                ]),
              ]
            : []),
          row("offer", "Update", offer ? version(offer) : none),
          ...(held
            ? [row("held", "Newer, not ready", [short(held.commit), held.ci])]
            : []),
          row("previous", "Before", previous ? version(previous) : none),
        ],
      },
      ...(offer
        ? [
            {
              title: "What the update changes",
              rows: offer.changes.map(({ title, url }, i) =>
                row(String(i + 1), title, url ?? ""),
              ),
            },
          ]
        : []),
    ],
  };
}

const parts: Record<
  SetupPart,
  (ducky: Context, asked: Asked) => SetupAnswer | Promise<SetupAnswer>
> = {
  ...{ settings, projects, bots, teams, computers },
  ...{ devices, accounts, lists, update },
  learned(ducky, { project }) {
    if (!project) throw new Refusal(409, "Choose a project with --project.");
    return readLearned(ducky, project);
  },
};

export const readSetup = (ducky: Context, part: SetupPart, asked: Asked) =>
  parts[part](ducky, asked);
