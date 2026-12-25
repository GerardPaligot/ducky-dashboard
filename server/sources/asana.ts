import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import {
  type AsanaKind,
  type Relation,
  type Task,
} from "../../shared/schema/tasks.ts";
import { Refusal } from "../refusal.ts";
import { inBatches } from "./cache.ts";
import { type Read } from "./run.ts";

export const asana = join(
  homedir(),
  ".agents/skills/asana-cli/scripts/asana-agent",
);

export const gid = z.string().regex(/^\d+$/);

export const namedResource = z.object({ gid, name: z.string() });

export const taskFields =
  "name,due_on,completed,is_rendered_as_separator,memberships.project.gid,memberships.section.name,permalink_url,projects.gid,projects.name,parent.gid,parent.projects.gid,parent.projects.name,html_notes,workspace.gid,dependencies.gid,dependents.gid,subtasks.name,subtasks.completed,subtasks.is_rendered_as_separator";

export const projects = z.array(namedResource).nullish();

const subtask = z.object({
  gid,
  name: z.string(),
  completed: z.boolean(),
  is_rendered_as_separator: z.boolean().optional(),
});

const references = z.array(z.object({ gid })).nullish();

export const taskSchema = z.object({
  gid,
  name: z.string(),
  permalink_url: z.string().regex(/^https:\/\/app\.asana\.com\//),
  due_on: z.string().nullish(),
  projects,
  parent: z.object({ gid: gid.optional(), projects }).nullish(),
  html_notes: z.string().nullish(),
  notes: z.string().nullish(),
  completed: z.boolean().optional(),
  is_rendered_as_separator: z.boolean().optional(),
  num_subtasks: z.number().int().nonnegative().optional(),
  memberships: z
    .array(
      z.object({
        project: z.object({ gid }).nullish(),
        section: z.object({ name: z.string() }).nullish(),
      }),
    )
    .nullish(),
  workspace: z.object({ gid }).optional(),
  dependencies: references,
  dependents: references,
  subtasks: z.array(subtask).nullish(),
});

export function isMissing(error: unknown) {
  return (
    error instanceof Error &&
    "stderr" in error &&
    typeof error.stderr === "string" &&
    /Asana API returned HTTP (403|404)\b/.test(error.stderr)
  );
}

export class RestrictedTask extends Refusal {
  constructor(message: string) {
    super(403, message);
  }
}

export class InvalidAsanaQuery extends Refusal {
  constructor() {
    super(400, "Enter a project name or a valid Asana project or task link.");
  }
}

export class UnknownAsanaSource extends Refusal {
  constructor() {
    super(
      404,
      "This Asana project or task could not be found in your workspace.",
    );
  }
}

export function asanaReference(
  q: string,
): { id: string; kind?: AsanaKind } | undefined {
  if (gid.safeParse(q).success) return { id: q };
  if (!/^https?:/i.test(q)) return;
  const path = q.match(/^https:\/\/app\.asana\.com(\/[^?#]*)/i)?.[1] ?? "";
  const task = path.match(
    /^\/(?:1\/\d+\/(?:project\/\d+\/)?task|0\/\d+)\/(\d+)(?:\/|$)/i,
  );
  if (task) return { id: task[1], kind: "task" };
  const project = path.match(/^\/(?:1\/\d+\/project|0)\/(\d+)(?:\/|$)/i);
  if (project && !/\/task(?:\/|$)/i.test(path))
    return { id: project[1], kind: "project" };
  throw new InvalidAsanaQuery();
}

export async function asanaWorkspace(read: Read) {
  let id = process.env.DUCKY_ASANA_WORKSPACE;
  if (!id) {
    const { data } = z
      .object({ data: z.array(namedResource) })
      .parse(await read(asana, ["workspaces", "list", "--opt-fields", "name"]));
    const matches =
      data.length === 1
        ? data
        : data.filter((x) => /^(duckduckgo|duckduckgo\.com)$/i.test(x.name));
    if (matches.length !== 1)
      throw new Refusal(
        409,
        "Ducky cannot tell which Asana workspace to read. Set DUCKY_ASANA_WORKSPACE.",
      );
    id = matches[0].gid;
  }
  return gid.parse(id);
}

export async function myTasks(read: Read, id: string, repo?: string) {
  const { data } = z
    .object({ data: z.array(taskSchema) })
    .parse(
      await read(asana, [
        "tasks",
        "list",
        "--workspace",
        id,
        "--assignee",
        "me",
        "--completed-since",
        "now",
        "--opt-fields",
        taskFields,
      ]),
    );
  let partial = false;
  const siblings = new Map<string, Promise<Set<string>>>();
  const underMeta = async (parent: string) => {
    if (!siblings.has(parent))
      siblings.set(
        parent,
        read(asana, [
          "tasks",
          "show",
          "--task",
          parent,
          "--subtasks",
          "--opt-fields",
          taskFields,
        ])
          .then((raw) =>
            metaRows(
              z
                .object({ data: z.array(taskSchema) })
                .parse(raw)
                .data.filter((t) => t.parent?.gid === parent),
            ),
          )
          .catch(() => {
            partial = true;
            return new Set<string>();
          }),
      );
    return siblings.get(parent)!;
  };
  const rows: AsanaRow[] = [];
  const candidates = data.filter(
    (t) => !t.is_rendered_as_separator && !inMeta(t),
  );
  const parents = candidates.flatMap((t) => t.parent?.gid ?? []);
  await inBatches([...new Set(parents)], async (parent) => {
    await underMeta(parent);
  });
  for (const t of candidates) {
    const parent = t.parent?.gid;
    if (parent && (await underMeta(parent)).has(t.gid)) continue;
    rows.push(t);
  }
  return {
    workspaceId: id,
    repository: repo,
    listed: rows.map((row) => toListed(row, repo)),
    partial,
  };
}

export function checkSensitivity(names: string[], notes = "") {
  const triggers = ["SILO", "ACP", "attorney-client privilege", "M&A"].filter(
    (trigger) => {
      const pattern = new RegExp(
        "\\b" + trigger.replace("-", "[ -]") + "\\b",
        "i",
      );
      return (
        names.some((name) => pattern.test(name)) ||
        (trigger !== "SILO" && pattern.test(notes.replaceAll("&amp;", "&")))
      );
    },
  );
  if (triggers.length) {
    const categories = [
      ...new Set(triggers.map((t) => (t === "M&A" ? "Finance" : "Legal"))),
    ];
    throw new RestrictedTask(
      `⚠️  SENSITIVE DATA: ${categories.join(", ")} - may be privileged/confidential. ${triggers.join(", ")}. Asana tasks withheld.`,
    );
  }
}

export function checkTask(
  t: Pick<
    z.infer<typeof taskSchema>,
    "name" | "projects" | "parent" | "html_notes" | "notes"
  >,
) {
  const names = [
    t.name,
    ...(t.projects ?? []).map((p) => p.name),
    ...(t.parent?.projects ?? []).map((p) => p.name),
  ];
  const notes = [t.html_notes, t.notes].join("\n");
  checkSensitivity(names, notes);
  return notes;
}

export function toTask(t: z.infer<typeof taskSchema>, repo?: string): Task {
  const notes = checkTask(t);
  const projects = t.projects?.length
    ? t.projects.map((p) => ({ id: p.gid, name: p.name }))
    : (t.parent?.projects ?? []).map((p) => ({
        id: p.gid,
        name: p.name,
        inherited: true,
      }));
  const prUrls = new Set<string>();
  for (const [url, path] of notes.matchAll(
    /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\b/gi,
  ))
    if (path.toLowerCase() === repo?.toLowerCase())
      prUrls.add(url.toLowerCase());
  return {
    id: t.gid,
    openSubtasks: t.subtasks ? countOpen(t.subtasks) : undefined,
    parentId: t.parent?.gid,
    title: t.name,
    url: t.permalink_url,
    project: projects[0]?.name,
    projects,
    prUrls: [...prUrls],
    completed: t.completed,
    due: t.due_on ?? undefined,
  };
}

type AsanaRow = z.infer<typeof taskSchema>;

export type Related = Relation["tasks"][number];

// A task with the IDs of the related ones, which is all that Asana gives.
export type Listed = {
  task: Task;
  row?: Pick<AsanaRow, "dependencies" | "dependents">;
};

export const toListed = (row: AsanaRow, repo?: string): Listed => ({
  task: toTask(row, repo),
  row,
});

const relatedLimit = 64;

// Undefined when this account cannot see the task.
export async function readRelated(
  read: Read,
  id: string,
): Promise<Related | undefined> {
  const raw = await read(asana, [
    "tasks",
    "get",
    "--task",
    id,
    "--opt-fields",
    taskFields,
  ]).catch((error: unknown) => {
    if (!isMissing(error)) throw error;
  });
  if (raw === undefined) return;
  const { data } = z
    .object({ data: taskSchema.extend({ completed: z.boolean() }) })
    .parse(raw);
  if (data.gid !== id) throw Error("Another task answered");
  let title = data.name;
  try {
    checkTask(data);
  } catch (error) {
    if (!(error instanceof RestrictedTask)) throw error;
    title = "Sensitive task · Title withheld";
  }
  return { id, title, url: data.permalink_url, completed: data.completed };
}

// `related` reads a task that is not among these ones.
export async function withRelations(
  related: (id: string) => Promise<Related | undefined>,
  listed: Listed[],
  others: Task[] = [],
): Promise<Task[]> {
  const known = new Map<string, Related>(
    [...others, ...listed.map(({ task }) => task)].map(
      ({ id, title, url, completed }) => [
        id,
        { id, title, url, completed: !!completed },
      ],
    ),
  );
  // What decides the state of an open task comes first, in case of the limit.
  const wanted = new Set(
    [
      ...listed.flatMap(({ task, row }) =>
        task.completed ? [] : (row?.dependencies ?? []),
      ),
      ...listed.flatMap(({ row }) => [
        ...(row?.dependencies ?? []),
        ...(row?.dependents ?? []),
      ]),
    ].map((r) => r.gid),
  );
  const ids = [...wanted].filter((id) => !known.has(id)).slice(0, relatedLimit);
  await inBatches(ids, async (id) => {
    const found = await related(id).catch(() => undefined);
    if (found) known.set(id, found);
  });
  const relation = (references: { gid: string }[]): Relation => {
    const found = references.flatMap((r) => known.get(r.gid) ?? []);
    return { tasks: found, unchecked: references.length - found.length };
  };
  return listed.map(({ task, row }) =>
    row?.dependencies && row.dependents
      ? {
          ...task,
          relations: {
            blockedBy: relation(row.dependencies),
            blocking: relation(row.dependents),
          },
        }
      : task,
  );
}

function isMeta(name: string) {
  return /^meta\s*:?$/i.test(name.trim());
}

// Asana represents sections within a subtask list as ordered sibling separators.
function metaRows(
  rows: Pick<AsanaRow, "gid" | "name" | "is_rendered_as_separator">[],
) {
  const ids = new Set<string>();
  let meta = false;
  for (const row of rows) {
    if (row.is_rendered_as_separator) meta = isMeta(row.name);
    else if (meta) ids.add(row.gid);
  }
  return ids;
}

function countOpen(subtasks: z.infer<typeof subtask>[]) {
  const underMeta = metaRows(subtasks);
  return subtasks.filter(
    (s) => !s.completed && !s.is_rendered_as_separator && !underMeta.has(s.gid),
  ).length;
}

export function inMeta(row: AsanaRow, projectId?: string) {
  const memberships = (row.memberships ?? []).filter(
    (m) => !projectId || m.project?.gid === projectId,
  );
  return (
    memberships.length > 0 &&
    memberships.every((m) => isMeta(m.section?.name ?? ""))
  );
}

export async function readTree(
  read: Read,
  kind: AsanaKind,
  id: string,
  workspaceId: string,
  repository: string,
) {
  const projectId = kind === "project" ? id : undefined;
  const rows = new Map<string, AsanaRow>();
  const hidden = new Set<string>();
  const pending: string[] = [];
  let partial = false;

  async function load(parentId?: string) {
    const args = parentId
      ? ["show", "--task", parentId, "--subtasks"]
      : ["list", "--project", id];
    const { data } = z
      .object({ data: z.array(taskSchema) })
      .parse(
        await read(asana, [
          "tasks",
          ...args,
          "--opt-fields",
          taskFields + ",num_subtasks",
        ]),
      );
    const valid = (row: AsanaRow) =>
      parentId
        ? row.parent?.gid === parentId && row.workspace?.gid === workspaceId
        : (!row.workspace || row.workspace.gid === workspaceId) &&
          !!row.projects?.some((p) => p.gid === id);
    const underMeta = metaRows(data.filter(valid));
    for (const row of data) {
      if (!valid(row) || row.is_rendered_as_separator) continue;
      if (underMeta.has(row.gid) || inMeta(row, projectId)) {
        hidden.add(row.gid);
        continue;
      }
      if (rows.has(row.gid)) continue;
      rows.set(row.gid, row);
      if (row.num_subtasks) pending.push(row.gid);
    }
  }

  await load(kind === "task" ? id : undefined);
  while (pending.length) {
    const batch = pending.splice(0, 4);
    await Promise.all(
      batch.map((parent) =>
        load(parent).catch(() => {
          partial = true;
        }),
      ),
    );
  }

  const children = new Map<string, AsanaRow[]>();
  const roots: AsanaRow[] = [];
  for (const row of rows.values()) {
    const parent = row.parent?.gid;
    if (hidden.has(row.gid) || (parent && hidden.has(parent))) continue;
    if (!parent || !rows.has(parent)) roots.push(row);
    else {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(row);
    }
  }
  const listed: Listed[] = [];
  function append(row: AsanaRow) {
    listed.push(toListed(row, repository));
    for (const child of children.get(row.gid) ?? []) append(child);
  }
  for (const root of roots) append(root);
  return { listed, partial };
}
