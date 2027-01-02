// `ducky run`: an agent without a task, as the form of the Overview starts it.
import { createHash } from "node:crypto";
import { z } from "zod";
import { botsOf } from "../../shared/bots.ts";
import { lacksInstructions } from "../../shared/launch.ts";
import { quotaWarnings, usedAccounts } from "../../shared/quotas.ts";
import { firstLimits } from "../../shared/limits.ts";
import { botUse } from "../../shared/schema/kinds.ts";
import { instructionLimit, instructions } from "../../shared/schema/launch.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type Action as RunRequest } from "../../shared/schema/runs.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { usesFor, usualComputer } from "../../shared/start-build.ts";
import {
  formProblem,
  toolsAt,
  whereName,
} from "../../shared/state/computers.ts";
import { standard } from "../../shared/first-bot.ts";
import { mostUseful, outsideUses } from "../../shared/uses.ts";
import { define } from "../confirmations.ts";
import { promptsFor } from "../prompts.ts";
import { Refusal } from "../refusal.ts";
import { errorIn } from "../route.ts";
import { startRun } from "../runs.ts";
import { startFacts } from "../start-facts.ts";
import { computerLine, named } from "./common.ts";
import { madeDraft, wrong } from "./doing.ts";
import { computerAsked, setupOf } from "./start-setup.ts";
import { checkLength, startInput, useOf } from "./start.ts";

const path = "/api/action";

const input = startInput
  .pick({
    ...{ bot: true, tool: true, account: true, model: true },
    ...{ reasoning: true, computer: true, use: true },
  })
  .extend({ text: instructions.trim().min(1).max(instructionLimit.global) });

type Input = z.infer<typeof input>;
type Run = Extract<RunRequest, { type: "start" }>;

export const run = define<Input>({
  ...{ name: "run", command: "run", values: ["text"], needsCode: true },
  ...{ path, input },
  about: "Starts an agent without a task.",
  async draft(ducky, project, asked, id) {
    const reads = startFacts(ducky);
    const overview = await reads.overview();
    const off = formProblem(project, overview);
    if (off) throw wrong(off);
    // The form asks for no bot, and so does this.
    const bot = asked.bot
      ? named(botsOf(overview.bots, project.sourceId), asked.bot, "bot")
      : undefined;
    const uses = bot ? usesFor(bot.kind, {}) : outsideUses;
    const use = useOf(asked.use);
    const profile = use ?? (bot ? mostUseful(uses) : "auto");
    if (!profile || !uses.includes(profile))
      throw wrong(
        `${bot?.name ?? "An agent without a task"} can only do this: ${uses.map((one) => profileOf(one).use).join(", ")}.`,
      );
    const computer = usualComputer(overview, project.sourceId);
    // It goes where the project runs, so the form offers no other one.
    if (
      asked.computer &&
      computerAsked(overview, project, asked.computer) !== computer
    )
      throw wrong(
        `An agent without a task only runs where the project runs: ${whereName(overview, computer)}.`,
      );
    const tools = toolsAt(overview, project, computer);
    if (!bot && !tools.length)
      throw wrong("No agent tool is available for this project there.");
    const settings = bot ?? {
      settings: { ...standard, orchestrator: tools[0] },
    };
    const { account, line, value } = await setupOf(
      ...([reads, project, settings, asked, computer] as const),
    );
    if (!tools.includes(value.orchestrator))
      throw wrong(
        `${orchestratorNames[value.orchestrator]} is not available for this project there.`,
      );
    const chosen = {
      ...{ ...value, profile, instructions: asked.text },
      bot: bot && { id: bot.id, instructions: bot.instructions },
    };
    if (lacksInstructions(chosen)) throw wrong("Write what it must do.");
    const { call, prompts } = await promptsFor(ducky, {
      ...{ kind: "run", computer },
      request: {
        ...{ ...chosen, type: "start", requestId: id("run") },
        sourceId: project.sourceId,
      },
    });
    checkLength(prompts, "the text");
    const request = call!.request as Run;
    const answer = await startRun(
      ...([ducky, await ducky.directory(), request] as const),
      new Date().toISOString(),
      { look: true },
    );
    if (answer.status !== 200)
      throw new Refusal(
        answer.status,
        errorIn(answer) ?? "Ducky would refuse this start.",
      );
    const quotas = await reads.quotas();
    return {
      ...madeDraft(path, {
        request,
        prompts: prompts.map(({ name, text }) => ({ name, text })),
        title: `Starts ${bot?.name ?? "an agent"} without a task: ${profileOf(profile).use}.`,
        lines: [
          `Agent: ${bot ? botUse(bot, profile) : profileOf(profile).use} · ${line}`,
          ...(computer ? [computerLine(overview, computer)] : []),
          `It works in a new worktree of ${project.name}.`,
          "Your text: " + asked.text,
        ],
        seen: { account: (answer.body as { account: string }).account },
        target: `run ${project.id} ${createHash("sha256").update(asked.text).digest("hex")}`,
        done: "The agent started.",
      }),
      passing: quotas
        ? quotaWarnings(
            usedAccounts([
              { accounts: { ...value, account }, computer, value },
            ]),
            {
              ...{ quotas, later: false },
              limit: (overview.limits ?? firstLimits).account,
            },
          ).map(({ text }) => text)
        : [],
    };
  },
  async happened({ projects }, { ids }) {
    const found = projects.globalRun(ids.run);
    return !found ? "nothing" : found.agentId ? "done" : undefined;
  },
  result({ ids }, answer) {
    const { id } = (answer?.body ?? {}) as { id?: string };
    return { launch: ids.run, ...(id && { agent: id }) };
  },
});
