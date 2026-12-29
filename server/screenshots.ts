import { createHash, randomUUID } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { endOf, launchesOn } from "../shared/launches.ts";
import { pullAt, repositoryOf } from "../shared/links.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import {
  type Screenshot,
  type ScreenshotPair,
  type Screenshots,
} from "../shared/schema/screenshots.ts";
import {
  imageLimit,
  mostPairs,
  screenshotDays,
  screenshotFolder,
  screenshotPath,
} from "../shared/screenshots.ts";
import { testsProduct } from "../shared/testing.ts";
import { imageIn } from "./images.ts";
import { unsureTools } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { codeOf, readReal, type Wrong } from "./real-files.ts";
import { type Services } from "./services.ts";
import { type Kept, type Stored } from "./storage/screenshots.ts";
import { type Stores } from "./storage/index.ts";
import { alone } from "./worktrees.ts";

const kept = screenshotDays * 86_400_000;

// Between two looks at the pull requests whose images are old.
const cleansEvery = 3_600_000;

const sides = ["before", "after"] as const;

type Side = (typeof sides)[number];

const named =
  /^(?<order>\d{1,2})-(?<title>.+)-(?<size>wide|phone)-(?<side>before|after)\.(?:png|jpe?g)$/iu;

// "recipe-list" becomes "Recipe list".
function titleOf(name: string) {
  const words = name.replace(/[-_\s\p{Cc}]+/gu, " ").trim();
  return words.slice(0, 1).toUpperCase() + words.slice(1, 80) || "Screen";
}

type Files = {
  order: number;
  title: string;
  size: ScreenshotPair["size"];
} & Partial<Record<Side, string>>;

// The names of the files say what each one is. The order of the numbers is the one of the
// agent, the most important first. Both images of a pair should have the same number. If
// each has its own, the title and the size say which ones are together.
export function pairsOf(names: string[]) {
  const pairs = new Map<string, Files>();
  const others: string[] = [];
  for (const name of names.toSorted()) {
    const found = named.exec(name)?.groups;
    if (!found) {
      others.push(name);
      continue;
    }
    const size = found.size.toLowerCase() as Files["size"];
    const side = found.side.toLowerCase() as Side;
    const title = titleOf(found.title);
    const order = Number(found.order);
    const key = JSON.stringify([order, title, size]);
    const pair = pairs.get(key) ?? { order, title, size };
    pair[side] ??= name;
    pairs.set(key, pair);
  }
  // The names are in their order already, and a sort keeps it for the same number.
  const sorted = [...pairs.values()].sort((a, b) => a.order - b.order);
  const joined: Files[] = [];
  for (const pair of sorted) {
    const half = joined.find(
      (p) =>
        p.title === pair.title &&
        p.size === pair.size &&
        sides.every((side) => !p[side] !== !pair[side]),
    );
    if (half) Object.assign(half, { ...pair, order: half.order });
    else joined.push(pair);
  }
  return { pairs: joined, others };
}

const wrongs: Record<Wrong, string> = {
  "folder-link": "is in a folder that is a link",
  link: "is a link, and Ducky opens only a real file",
  missing: "is gone",
  "not-file": "is not a file",
  large: `is larger than ${imageLimit / 1024 / 1024} MB`,
  unreadable: "could not be read",
};

const plural = (count: number, one: string, more: string) =>
  `${count} ${count === 1 ? one : more}`;

// What a launch left in the folder. Undefined without a file of its own. A worktree that is
// used again can still have those of an earlier launch.
async function look(worktree: string, since: number) {
  const folder = join(worktree, screenshotFolder);
  try {
    const place = await lstat(folder);
    if (place.isSymbolicLink())
      return place.mtimeMs < since
        ? undefined
        : { version: "link", names: [], link: true };
    const files = await Promise.all(
      (await readdir(folder))
        .filter((name) => !name.startsWith("."))
        .map(async (name) => {
          const { mtimeMs, size } = await lstat(join(folder, name));
          return { name, mtimeMs, size };
        }),
    );
    const own = files.filter(({ mtimeMs }) => mtimeMs >= since);
    if (!own.length) return;
    return {
      names: own.map(({ name }) => name),
      version: createHash("sha256")
        .update(
          JSON.stringify(own.map((f) => [f.name, f.mtimeMs, f.size]).sort()),
        )
        .digest("hex"),
    };
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(codeOf(error) ?? "")) return;
    throw error;
  }
}

async function readPairs(worktree: string, names: string[]) {
  const { pairs, others } = pairsOf(names);
  const images = new Map<string, Kept>();
  const read = async (name: string) => {
    const file = await readReal(
      worktree,
      screenshotFolder,
      join(screenshotFolder, basename(name)),
      imageLimit,
    );
    if ("wrong" in file) return wrongs[file.wrong];
    const image = imageIn(file.bytes);
    if (!image) return "is not a whole PNG or JPEG image of a usual size";
    const { type, width, height } = image;
    const id = randomUUID();
    images.set(id, { type, content: file.bytes });
    return { src: screenshotPath + id, width, height } satisfies Screenshot;
  };
  const shown: ScreenshotPair[] = [];
  for (const { title, size, ...files } of pairs.slice(0, mostPairs)) {
    const pair: ScreenshotPair = { title, size };
    const missing: string[] = [];
    for (const side of sides) {
      const name = files[side];
      const found = name ? await read(name) : "was not taken";
      if (typeof found === "string")
        missing.push(`The image ${side} the change ${found}.`);
      else pair[side] = found;
    }
    if (missing.length) pair.missing = missing.join(" ");
    shown.push(pair);
  }
  const note = [
    pairs.length > mostPairs &&
      `The test has ${pairs.length} pairs. Ducky keeps the first ${mostPairs}.`,
    others.length &&
      `Ducky left out ${plural(others.length, "file", "files")} with another name or format.`,
  ]
    .filter(Boolean)
    .join(" ");
  return { pairs: shown, note: note || undefined, images };
}

// Copies the images that the agents of the tests leave in their worktrees, so that they
// stay when a worktree goes.
export function createScreenshots(
  { readOutcomes }: Pick<Services, "readOutcomes">,
  { projects, screenshots }: Pick<Stores, "projects" | "screenshots">,
) {
  let cleaned = 0;

  // Whether the launch left something new, or what is stored already.
  async function take(url: string, launch: Assignment, known?: Stored) {
    const { createdAt, requestId, revision, workspaceId } = launch;
    const found = await look(workspaceId!, Date.parse(createdAt));
    // Its worktree can be gone, and the copies stay.
    if (!found) return false;
    const { version } = found;
    if (known?.requestId === requestId && known.version === version)
      return true;
    const { images, ...rest } =
      "link" in found
        ? {
            images: new Map<string, Kept>(),
            pairs: [],
            note: `The folder ${screenshotFolder} is a link, and Ducky opens only a real one.`,
          }
        : await readPairs(workspaceId!, found.names);
    if (!images.size && known?.record.pairs.some((p) => p.before || p.after)) {
      const note = `A later test left no image that Ducky can show. ${rest.note ?? ""}`;
      const record = { ...known.record, note: note.trim() };
      screenshots.update({ requestId, version, record });
      return true;
    }
    const record: Screenshots = {
      ...{ url, commit: revision!, outdated: false },
      takenAt: new Date().toISOString(),
      ...rest,
    };
    screenshots.save({ requestId, version, record }, images);
    return true;
  }

  // The latest test that left images counts, once its agent ended.
  const collect = (catalog: Catalog) =>
    alone("screenshots", async () => {
      const work = {
        agents: catalog.agents,
        assignments: projects.allAssignments(),
        projects: projects.list(),
        errors: unsureTools(catalog),
      };
      const tests = work.assignments.filter((a) => testsProduct(a.profile));
      const recent = tests.filter(
        (a) =>
          a.prNumber &&
          a.revision &&
          a.workspaceId &&
          a.status === "started" &&
          // Older images are deleted, and must not come back.
          Date.now() - Date.parse(a.createdAt) < kept,
      );
      const pulls = new Map(
        recent.flatMap(({ prNumber, projectId }) => {
          const project = work.projects.find((p) => p.id === projectId);
          if (!project) return [];
          const url = pullAt(project.repository, prNumber!);
          return [[url.toLowerCase(), { url, number: prNumber! }] as const];
        }),
      );
      // The folder then belongs to that later test, also while it works.
      const isReused = (launch: Assignment) =>
        tests.some(
          (a) =>
            a.workspaceId === launch.workspaceId &&
            Date.parse(a.createdAt) > Date.parse(launch.createdAt),
        );
      for (const pull of pulls.values()) {
        const known = screenshots.of(pull.url);
        for (const launch of launchesOn(pull, ["tester"], {
          ...work,
          assignments: recent,
        })) {
          if (endOf(launch, work) !== undefined && !isReused(launch)) {
            // One folder that cannot be read must not hold back the other pull requests.
            const taken = await take(pull.url, launch, known).catch(() => {
              process.stderr.write(
                "Ducky could not copy the images of a test.\n",
              );
              return true;
            });
            if (taken) break;
          }
          // An earlier test never takes the place of what is stored.
          if (launch.requestId === known?.requestId) break;
        }
      }
    });

  const hasProject = (url: string) =>
    projects
      .list()
      .some((p) => p.repository.toLowerCase() === repositoryOf(url));

  return {
    collect,
    // Those of the projects on the page. `prs` are the open pull requests that the code
    // service listed.
    async shown(
      catalog: Catalog,
      prs: Pick<PR, "url" | "headRefOid">[],
      visible: Pick<LinkedProject, "repository">[],
    ): Promise<Screenshots[]> {
      await collect(catalog);
      const here = new Set(visible.map((p) => p.repository.toLowerCase()));
      return screenshots.all().flatMap((group) => {
        const { record } = group;
        if (!here.has(repositoryOf(record.url)!)) return [];
        const head = prs.find(
          (p) => p.url.toLowerCase() === record.url.toLowerCase(),
        )?.headRefOid;
        // Once it ended, the last answer stays.
        const outdated = head ? head !== record.commit : record.outdated;
        if (outdated !== record.outdated)
          screenshots.update({ ...group, record: { ...record, outdated } });
        return [{ ...record, outdated }];
      });
    },
    // An image of a project that is in Ducky.
    image(id: string): Kept | undefined {
      const found = screenshots.image(id);
      return found && hasProject(found.url) ? found : undefined;
    },
    // Deletes what is no longer needed. Only a sure answer of the code service counts.
    async clean(now = Date.now()) {
      if (now - cleaned < cleansEvery) return;
      cleaned = now;
      // One that ended long ago has old images too, so the others need no question.
      const old = screenshots
        .all()
        .filter(({ record }) => now - Date.parse(record.takenAt) >= kept);
      await Promise.all(
        old.map(async ({ record: { url } }) => {
          // The project left Ducky or its repository has another name. Nothing shows them.
          if (!hasProject(url)) return screenshots.remove(url);
          const number = Number(url.split("/").at(-1));
          const [pull] = await readOutcomes(
            repositoryOf(url)!,
            [number],
            "fresh",
          ).get(number)!;
          if (!pull?.closedAt || pull.state === "OPEN") return;
          if (now - Date.parse(pull.closedAt) >= kept) screenshots.remove(url);
        }),
      );
    },
  };
}
