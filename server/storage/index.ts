import { Database } from "./database.ts";
import { openActivity } from "./activity.ts";
import { openAftermath } from "./aftermath.ts";
import { openAnswers } from "./answers.ts";
import { openBackups } from "./backups.ts";
import { openBots } from "./bots.ts";
import { openBranches } from "./branches.ts";
import { openBugTests } from "./bug-tests.ts";
import { openChats } from "./chats.ts";
import { openChecks } from "./checks.ts";
import { openChoices } from "./choices.ts";
import { openCleared } from "./cleared.ts";
import { openCompass } from "./compass.ts";
import { openCompletions } from "./completions.ts";
import { openComputerStates } from "./computer-states.ts";
import { openConfirmations } from "./confirmations.ts";
import { openCorrections } from "./corrections.ts";
import { openCosts } from "./costs.ts";
import { openDesigns } from "./designs.ts";
import { openDevices } from "./devices.ts";
import { openEvents } from "./events.ts";
import { openGarden } from "./garden.ts";
import { openHarnesses } from "./harnesses.ts";
import { openKept } from "./kept.ts";
import { openLessons } from "./lessons.ts";
import { openLimits } from "./limits.ts";
import { openLocal } from "./local.ts";
import { openMerges } from "./merges.ts";
import { openOutside } from "./outside.ts";
import { openOver } from "./over.ts";
import { openOwnBots } from "./own-bots.ts";
import { openPlans } from "./plans.ts";
import { openProgress } from "./progress.ts";
import { openProjects } from "./projects.ts";
import { openPulls } from "./pulls.ts";
import { openQuotas } from "./quotas.ts";
import { openReading } from "./reading.ts";
import { openRefusals } from "./refusals.ts";
import { openReminders } from "./reminders.ts";
import { openRemovals } from "./removals.ts";
import { openResults } from "./results.ts";
import { openRoadmaps } from "./roadmaps.ts";
import { openPages } from "./pages.ts";
import { openScreenshots } from "./screenshots.ts";
import { openSetups } from "./setups.ts";
import { openSplits } from "./splits.ts";
import { openStandIns } from "./stand-ins.ts";
import { openStars } from "./stars.ts";
import { openTalks } from "./talks.ts";
import { openTaskCommands } from "./task-commands.ts";
import { openTaskEnds } from "./task-ends.ts";
import { openTeam } from "./team.ts";
import { openToolList } from "./tool-list.ts";
import { openTools } from "./tools.ts";
import { openWorkflows } from "./workflows.ts";
import { openWritten } from "./written.ts";

// Without a path, nothing outlives the server.
export function openStores(dbPath?: string) {
  const path = new Database(dbPath ?? ":memory:");
  // One line for each, in alphabetical order.
  const stores = {
    activity: openActivity(path),
    aftermath: openAftermath(path),
    answers: openAnswers(path),
    backups: openBackups(dbPath),
    bots: openBots(path),
    branches: openBranches(path),
    bugTests: openBugTests(path),
    chats: openChats(path),
    checks: openChecks(path),
    choices: openChoices(path),
    cleared: openCleared(path),
    compass: openCompass(path),
    completions: openCompletions(path),
    computerStates: openComputerStates(path),
    confirmations: openConfirmations(path),
    corrections: openCorrections(path),
    costs: openCosts(path),
    designs: openDesigns(path),
    devices: openDevices(path),
    events: openEvents(path),
    garden: openGarden(path),
    harnesses: openHarnesses(path),
    kept: openKept(path),
    lessons: openLessons(path),
    limits: openLimits(path),
    local: openLocal(path),
    merges: openMerges(path),
    outside: openOutside(path),
    over: openOver(path),
    ownBots: openOwnBots(path),
    plans: openPlans(path),
    progress: openProgress(path),
    projects: openProjects(path),
    pulls: openPulls(path),
    quotas: openQuotas(path),
    reading: openReading(path),
    refusals: openRefusals(path),
    reminders: openReminders(path),
    removals: openRemovals(path),
    results: openResults(path),
    roadmaps: openRoadmaps(path),
    screenshots: openScreenshots(dbPath),
    setups: openSetups(path),
    pages: openPages(dbPath),
    splits: openSplits(path),
    standIns: openStandIns(path),
    stars: openStars(path),
    talks: openTalks(path),
    taskCommands: openTaskCommands(path),
    taskEnds: openTaskEnds(path),
    team: openTeam(path),
    toolList: openToolList(path),
    tools: openTools(path),
    workflows: openWorkflows(path),
    written: openWritten(path),
  };
  stores.team.repair();
  stores.team.relink(stores.bots.list());
  // Before the next one, because both ask if this installation was used.
  stores.ownBots.adopt();
  stores.harnesses.adopt();
  return {
    ...stores,
    close: () => Object.values(stores).forEach((store) => store.close()),
  };
}

export type Stores = ReturnType<typeof openStores>;
