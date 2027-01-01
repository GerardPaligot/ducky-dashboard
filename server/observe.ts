import { decidedLately } from "./lists.ts";
import { needsLook } from "../shared/workflows-runs.ts";
import { runItem } from "../shared/workflows-words.ts";
import { compare } from "./activity.ts";
import { type Context } from "./context.ts";
import { messageFor, type WentBack } from "./push.ts";
import { forgetTexts } from "./reviews.ts";
import { why } from "./refreshes.ts";
import { waits } from "./sources/cache.ts";

// Finds what changed since the last time, and tells the paired devices.
export const observe = (ducky: Context) =>
  why.run({ kind: "decision" }, () => check(ducky));

async function check(ducky: Context) {
  const {
    activity,
    approvalEngine,
    backups,
    compass,
    compassEngine,
    costEngine,
    designs,
    devices,
    garden,
    gardenEngine,
    images,
    bugTestEngine,
    bugTests,
    lessonEngine,
    lessons,
    over,
    overIn,
    reviewedOnly,
    planner,
    plans,
    projects,
    quotaReader,
    resultEngine,
    roadmapEngine,
    roadmaps,
    services,
    work,
    splitEngine,
    splits,
    workflowEngine,
    workflows,
  } = ducky;
  backups.keepDaily();
  for (const line of services.limits.hourly()) services.failures?.note(line);
  // In the background, because nothing waits for it.
  void images
    .clean()
    .catch(() =>
      process.stderr.write("Ducky could not delete old images of tests.\n"),
    );
  // Each record of what Ducky started, with the project that it belongs to.
  const started = () =>
    new Map(
      [
        bugTests.running(),
        compass.proposals.list(),
        compass.tests.list(),
        designs.latest(),
        garden.looks.list(),
        lessons.list(),
        plans.list(),
        projects.unattended(),
        roadmaps.list(),
        splits.list(),
        workflows.runs(),
      ]
        .flatMap((list): object[] => list)
        .map((record) => [
          JSON.stringify(record),
          (record as { projectId?: string }).projectId,
        ]),
    );
  // The engines go over their records, and `readProject` names the project of each read.
  ducky.readProject.newCheck();
  const listed = ducky.listedOnce();
  const known = started();
  await (async () => {
    // Before any start, which can depend on it.
    await Promise.all([quotaReader.ready(), services.tools?.ready()]);
    // These can start something, so they wait longer for a slow computer.
    const patiently = <T>(check: () => T) =>
      waits.run({ patient: true }, check);
    await patiently(() => services.unclear?.settle())?.catch(() =>
      process.stderr.write("Ducky could not look for an agent elsewhere.\n"),
    );
    // First, so that a step starts in the check that sees the merge it waits for. It sees
    // what the workflows do below at the next check.
    await patiently(() => roadmapEngine.tick(listed)).catch(() =>
      process.stderr.write("Ducky could not check the plans of the leads.\n"),
    );
    await patiently(() => splitEngine.tick(listed)).catch(() =>
      process.stderr.write("Ducky could not check the split tasks.\n"),
    );
    // Before the snapshot, so that what it starts or stops is in this refresh. A source
    // that fails below must not hold it back either.
    await patiently(() => planner.tick(listed)).catch(() =>
      process.stderr.write("Ducky could not check the planned agents.\n"),
    );
    // Before the workflows, which wait while a design comes back.
    await patiently(() => approvalEngine.tick(listed)).catch(() =>
      process.stderr.write("Ducky could not check the designs.\n"),
    );
    await patiently(() => workflowEngine.tick(listed)).catch(() =>
      process.stderr.write("Ducky could not check the workflows.\n"),
    );
    // After the workflows, which can end a key.
    await ducky
      .removeEndedKeys(ducky, listed)
      .catch(() =>
        process.stderr.write(
          "Ducky could not remove the old keys of the agents.\n",
        ),
      );
    try {
      forgetTexts(ducky);
    } catch {
      process.stderr.write("Ducky could not remove the old findings.\n");
    }
    // Last, because nothing waits for what it finds.
    await lessonEngine
      .tick()
      .catch(() =>
        process.stderr.write("Ducky could not check what the reviews teach.\n"),
      );
    await gardenEngine
      .tick()
      .catch(() =>
        process.stderr.write("Ducky could not check what there is to clean.\n"),
      );
    await bugTestEngine
      .tick()
      .catch(() =>
        process.stderr.write(
          "Ducky could not check the tests on known bugs.\n",
        ),
      );
    await compassEngine
      .tick()
      .catch(() =>
        process.stderr.write("Ducky could not check the principles.\n"),
      );
  })();
  // They can wait for days, and pages keep their result meanwhile.
  const now = started();
  const changed = [...now, ...known].filter(
    ([record]) => !(now.has(record) && known.has(record)),
  );
  for (const [, projectId] of changed)
    ducky.changed(ducky.touchOf({ path: "" }, { value: { projectId } }));
  let data = await work.recent();
  // This refresh may have found lists that expired. The news is in the new ones.
  if (await services.arrived("work")) data = await work.next();
  const before = activity.seen();
  const { seen, found } = await compare(
    before,
    data,
    services.readPRState,
    projects.inDoubt(),
    {
      open: ducky.openNews(),
      merged: decidedLately(ducky),
      reviewed: reviewedOnly(data),
    },
  );
  try {
    // Before the news is saved, because it comes once.
    costEngine.follow(found, data);
    costEngine.refresh(data.tasks);
  } catch {
    process.stderr.write("Ducky could not note the merged tasks.\n");
  }
  // In the background, because it can read the code. The last points of the hour are for work
  // that somebody waits for.
  if (services.limits.level() !== "reserve") void resultEngine.follow(data);
  const update = services.updates?.lastRun();
  // This version may not stay. What is new now still is when the update ended.
  if (update?.active && update.step === "restart") return;
  const failedAt = update?.wentBack ? update.at : before?.update;
  activity.save({ ...seen, update: failedAt }, found);
  // Only now, so that the check that sees the end of an agent has it.
  over.add(overIn(data));
  if (!ducky.publicOrigin) return;
  const back: WentBack | undefined =
    failedAt === before?.update
      ? undefined
      : {
          stopped: (data.workflows?.runs ?? [])
            .filter(
              (run) =>
                run.unsure && run.state.kind === "stopped" && needsLook(run),
            )
            .map((run) => runItem(run.id)),
          paused: !!data.plans?.reason,
        };
  await Promise.all(
    devices.subscriptions().map(async ({ deviceId, to, choices }) => {
      const message = messageFor(found, choices, back);
      if (!message) return;
      try {
        if (!(await ducky.notify(to, message))) devices.unsubscribe(deviceId);
      } catch {
        process.stderr.write("A notification could not be sent.\n");
      }
    }),
  );
}
