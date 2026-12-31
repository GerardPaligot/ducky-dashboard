import { z } from "zod";
import { hasCode } from "../../shared/tasks.ts";
import { codeOf, toolOf } from "../../services/index.ts";
import { repositoryAt } from "../../shared/links.ts";
import {
  type ComputerId,
  computerOf,
  pathOf,
  placeOn,
} from "../../shared/places.ts";
import { type SavedComputer, toolsOn } from "../../shared/schema/computers.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import {
  chooserOn,
  examine,
  openMain,
  register,
  toolsFor,
} from "../folders.ts";
import {
  readOrigin,
  repositoryIn,
  type Catalog,
} from "../orchestrators/index.ts";
import { Refusal } from "../refusal.ts";
import { type Projects, type Services } from "../services.ts";
import { isAway } from "./away.ts";
import { type Checks } from "./check.ts";
import { codeOf as failureOf, infoOf, isMissing, readText } from "./disk.ts";
import { type Link } from "./link.ts";
import { noAnswer } from "./words.ts";

// Brings a project to another computer: its clone there, the tools that know the clone, and
// only then the row that says where it is.

const patience = 900_000;

const started = z.object({ startedAt: z.number() });

export function createClones(
  services: Services,
  projects: Projects,
  checks: Checks,
  directory: () => Promise<Catalog>,
) {
  const { disk, git } = services;

  const isThere = (place: string) =>
    infoOf(disk, place).then(
      () => true,
      (error) => {
        if (isMissing(error)) return false;
        throw error;
      },
    );

  // The repository of a folder. Undefined for one that is no whole clone.
  const repositoryOf = async (place: string) => {
    try {
      const { folder, shared } = await git.checkoutOf(place);
      // A clone that is not finished has no commit yet.
      await git.head(place);
      return folder === shared
        ? repositoryIn(await readOrigin(git, place))
        : undefined;
    } catch (error) {
      if (isAway(error)) throw error;
      return;
    }
  };

  // The new clone, or the one that an earlier try made.
  async function clone(
    { repository }: DuckyProject,
    { id, name }: SavedComputer,
    link: Link,
    home: string,
  ) {
    const service = codeOf(repository);
    const command = checks.partOf(service)?.clone;
    const [last] = repository.split("/").slice(-1);
    if (!command || !/^(?!\.{1,2}$)[\w.-]+$/.test(last))
      throw new Refusal(409, `Ducky cannot clone this repository on ${name}.`);
    const isSame = (found?: string) =>
      found?.toLowerCase() === repository.toLowerCase();
    const folder = placeOn(id, `${home}/ducky/${last}`);
    const part = folder + ".ducky-part";
    // It says that Ducky made the part, and when.
    const mark = part + ".json";
    if (await isThere(folder)) {
      if (isSame(await repositoryOf(folder))) return folder;
      throw new Refusal(
        409,
        `${name} already has another folder at ~/ducky/${last}. Move it, or choose the folder of a clone there.`,
      );
    }
    const clear = async () => {
      await disk.remove(part);
      await disk.remove(mark);
    };
    const take = async () => {
      await link.rename(pathOf(part), pathOf(folder)).catch((error) => {
        if (failureOf(error) !== "EEXIST") throw error;
        throw new Refusal(
          409,
          `Another folder came at ~/ducky/${last} on ${name} meanwhile. Try again.`,
        );
      });
      await disk.remove(mark);
      return folder;
    };
    if (await isThere(mark)) {
      const { startedAt } = started.parse(
        JSON.parse(await readText(disk, mark)),
      );
      // The answer got lost, and not the clone.
      if (
        isSame(await repositoryOf(part)) &&
        !(await git.uncommitted(part).catch(() => "unknown"))
      )
        return take();
      // The command goes on there after a lost connection.
      const left = startedAt + patience + 60_000 - Date.now();
      if (left > 0)
        throw new Refusal(
          409,
          `The clone of before can still be running on ${name}. Try again in ${Math.ceil(left / 60_000)} min.`,
        );
      await clear();
    } else if (await isThere(part))
      throw new Refusal(
        409,
        `Ducky did not make the folder ~/ducky/${last}.ducky-part on ${name}. Look at it there, and move it.`,
      );
    await disk.makeFolder(placeOn(id, home + "/ducky"));
    await disk.write(mark, JSON.stringify({ startedAt: Date.now() }));
    try {
      await link.run({
        argv: command(repository, pathOf(part)),
        // Nobody is there to answer a question.
        set: { GIT_TERMINAL_PROMPT: "0" },
        timeout: patience,
      });
    } catch (error) {
      if (isAway(error))
        throw new Refusal(
          502,
          `${name} stopped to answer during the clone. It can go on there. Try again in some minutes.`,
        );
      await clear();
      throw new Refusal(
        502,
        `${service.name} did not clone ${repository} on ${name}. Check that the account there can read it, and that the disk has room.`,
      );
    }
    if (!isSame(await repositoryOf(part))) {
      await clear();
      throw new Refusal(
        502,
        `The clone on ${name} is not the one of ${repository}. It was removed.`,
      );
    }
    return take();
  }

  // Lets each tool that is on there know the folder.
  async function join(saved: SavedComputer, root: string, repository?: string) {
    const { id, name } = saved;
    const catalog = await directory();
    const source = catalog.sources.find((s) => s.project.id === root);
    const on = toolsFor(
      catalog,
      services.orchestrators,
      { root, moved: undefined, repository, source },
      { id, name, tools: toolsOn(saved) },
    ).filter((t) => toolsOn(saved).includes(t.id));
    const problem = on.find((t) => !t.known && t.problem)?.problem;
    if (problem) throw new Refusal(409, problem);
    const missing = on.filter((t) => !t.known).map((t) => t.id);
    const listed =
      missing.length || !source
        ? await register(directory, services.orchestrators, root, missing)
        : { catalog, source };
    for (const tool of services.orchestrators) {
      if (!on.some((t) => t.id === tool.id)) continue;
      const { originOf } = checks.partOf(toolOf(tool.id)) ?? {};
      if (!originOf || !repository) continue;
      const seen = repositoryAt((await originOf(saved, pathOf(root))) ?? "");
      // The same path on two computers would send the agents to the wrong one.
      if (seen?.toLowerCase() !== repository.toLowerCase())
        throw new Refusal(
          409,
          `${orchestratorNames[tool.id]} does not show this repository in the same folder. Its pairing and the SSH name of ${name} can be two different computers. Check both in Settings.`,
        );
    }
    if (!listed.catalog.workspaces.has(root))
      await openMain(
        services.orchestrators.filter((o) => on.some((t) => t.id === o.id)),
        listed.source,
        directory,
      );
  }

  const turnedOn = (computer: ComputerId, device: boolean) => {
    const chooser = chooserOn(
      services,
      { device, added: projects.enabled() },
      computer,
    );
    const saved = services.computers!.on().find((c) => c.id === computer)!;
    const link = services.computers!.link(computer)!;
    return { chooser, link, saved };
  };

  async function bring(
    project: DuckyProject,
    computer: ComputerId,
    folder?: string,
  ) {
    const { sourceId } = project;
    const { chooser, link, saved } = turnedOn(computer, false);
    if (computerOf(sourceId) === computer)
      throw new Refusal(409, `This project is already on ${saved.name}.`);
    const known = projects
      .checkoutsOf(sourceId)
      .find((c) => c.computer === computer);
    const isKnown =
      !folder && known && (await isThere(known.root)) ? known.root : undefined;
    let root = isKnown;
    if (!root && folder) {
      const found = await examine(services, await directory(), folder, chooser);
      if (
        hasCode(project) &&
        found.repository?.toLowerCase() !== project.repository.toLowerCase()
      )
        throw new Refusal(
          409,
          `This folder is not a clone of ${project.repository}.`,
        );
      root = found.root;
    }
    if (!root) {
      if (!hasCode(project))
        throw new Refusal(
          409,
          `Ducky cannot clone this project, because it has no service for its code. Choose its folder on ${saved.name}.`,
        );
      root = await clone(project, saved, link, pathOf(chooser.home));
    }
    const other = projects
      .checkouts()
      .find((c) => c.root === root && c.home !== sourceId);
    if (other)
      throw new Refusal(
        409,
        "This folder is already the one of another project in Ducky.",
      );
    await join(saved, root, hasCode(project) ? project.repository : undefined);
    projects.saveCheckout({
      ...{ home: sourceId, computer, root, workspaceId: root },
    });
    return root;
  }

  return {
    // Also for a project that is there already, whose tools can lack its folder.
    bring: (project: DuckyProject, computer: ComputerId, folder?: string) =>
      bring(project, computer, folder).catch((error: unknown) => {
        if (!isAway(error)) throw error;
        // Each step can be done again, so nothing has to be checked first.
        throw new Refusal(
          502,
          `${noAnswer(services.computers!.nameOf(computer), error)} Try again.`,
        );
      }),
    // Each project there, for a tool that was turned on later. Answers what went wrong.
    async joinAll(computer: ComputerId) {
      const { saved } = turnedOn(computer, false);
      const enabled = projects.enabled();
      const problems: string[] = [];
      // One after the other, because a tool can write its list at each one.
      for (const { computer: at, home, root } of projects.checkouts()) {
        const project = projects.list().find((p) => p.sourceId === home);
        if (at !== computer || !enabled.has(home) || !project) continue;
        await join(
          saved,
          root,
          hasCode(project) ? project.repository : undefined,
        ).catch((error: unknown) => {
          if (!(error instanceof Refusal)) throw error;
          problems.push(`${project.name}: ${error.message}`);
        });
      }
      return problems;
    },
  };
}
