// What the owner decides about the principles and the goals of a project.
import { z } from "zod";
import { compassKinds } from "../../shared/compass.ts";
import { resourceId, text } from "../../shared/schema/basics.ts";
import { words } from "../../shared/schema/checks.ts";
import {
  compassKind,
  compassView,
  goalFields,
  principleFields,
  type Compass,
  type CompassRequest,
} from "../../shared/schema/compass.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { compassNotice } from "../../shared/state/compass.ts";
import { type Context } from "../context.ts";
import { digest } from "../roadmaps-shape.ts";
import {
  beganIn,
  bodyOf,
  checkStart,
  doing,
  doneIf,
  idIn,
  oneOf,
  quoted,
  wrong,
} from "./doing.ts";

const compass = (request: CompassRequest) => ({
  request,
  done: compassNotice(request),
});

const ofCompass = doing<CompassRequest>("/api/compass");

const viewOf = async (ducky: Context, { id }: Pick<DuckyProject, "id">) =>
  bodyOf(await ducky.compassEngine.view(id), compassView);

async function proposalOf(ducky: Context, project: DuckyProject) {
  const { proposal } = await viewOf(ducky, project);
  if (proposal) return proposal;
  throw wrong("This project has no proposal for its principles and goals.");
}

const linesOf = (value: Compass) =>
  compassKinds.flatMap((kind) =>
    value[kind].map((line) => ({ ...line, kind })),
  );

const fieldLines = (fields: Record<string, string>) =>
  Object.entries(fields).map(([name, value]) => `${name}: ${value}`);

export const compassActions = [
  ofCompass({
    name: "compass-propose",
    about: "Looks for principles and goals in what you decided.",
    input: {},
    async make({ ducky, ...place }) {
      checkStart(place);
      const { project } = place;
      const { proposal } = await viewOf(ducky, project);
      const kind = proposal?.state.kind;
      if (kind === "waiting" || kind === "working")
        throw wrong("An agent already looks for proposals.");
      return {
        ...compass({ type: "propose", projectId: project.id }),
        title: "Starts an agent that reads what you decided.",
        lines: ["It proposes principles and goals. You decide about each one."],
        target: "compass " + project.id,
      };
    },
    happened: async ({ compass }, record) =>
      beganIn(compass.proposals.of(record.projectId), record),
  }),
  ofCompass({
    name: "compass-decide",
    about:
      "Accepts or refuses a principle or a goal. JSON with fields changes its text.",
    input: {
      line: resourceId,
      answer: z.enum(["accepted", "refused"]).optional(),
      fields: z.union([principleFields, goalFields]).optional(),
    },
    values: ["line", "answer"],
    async make({ ducky, input, project }) {
      const proposal = await proposalOf(ducky, project);
      const { answer, fields } = input;
      const line = oneOf(
        linesOf(proposal).filter((l) => l.change !== "kept"),
        input.line,
        { nameOf: (l) => l.name, what: "proposal" },
      );
      return {
        ...compass({
          ...{ type: "decide", id: proposal.id, line: line.id },
          ...{ answer, fields },
        }),
        title:
          answer === "accepted"
            ? `Accepts ${quoted(line.name)}.`
            : answer === "refused"
              ? `Refuses ${quoted(line.name)}.`
              : `Takes your decision about ${quoted(line.name)} back.`,
        lines: [
          `${line.kind === "goals" ? "Goal" : "Principle"}, ${line.change}`,
          ...fieldLines(fields ?? line.fields),
        ],
        seen: {
          ...{ proposal: proposal.id, answer: answer ?? "" },
          ...(fields && { fields: digest(fields) }),
        },
        target: "line " + line.id,
      };
    },
    happened: async ({ compass }, { seen, target }) => {
      const proposal = compass.proposals.get(seen.proposal);
      const line =
        proposal && linesOf(proposal).find((l) => "line " + l.id === target);
      return doneIf(
        line &&
          (line.answer ?? "") === seen.answer &&
          (!seen.fields || digest(line.fields) === seen.fields),
      );
    },
  }),
  ofCompass({
    name: "compass-answer",
    about: "Answers a question about your principles and goals.",
    input: { question: resourceId, text: words },
    async make({ ducky, input, project }) {
      const { id, questions } = await proposalOf(ducky, project);
      const asked = oneOf(
        questions.filter((q) => !q.answer),
        input.question,
        { nameOf: (q) => quoted(q.situation), what: "question" },
      );
      return {
        ...compass({
          ...{ type: "answer", id, question: asked.id, text: input.text },
        }),
        title: "Answers this question.",
        lines: [
          asked.situation,
          ...asked.options.map((o) => "- " + o),
          "Your answer: " + input.text,
        ],
        ...{ seen: { proposal: id }, target: "question " + asked.id },
      };
    },
    // Ducky takes one answer only.
    happened: async ({ compass }, { seen, target }) =>
      doneIf(
        compass.proposals
          .get(seen.proposal)
          ?.questions.find((q) => "question " + q.id === target)?.answer,
      ),
  }),
  ofCompass({
    name: "compass-test",
    about:
      "Tests whether the bots choose like you, with the accepted principles that no file has yet, or else with the file.",
    input: {},
    async make({ ducky, ...place }) {
      checkStart(place);
      const { project } = place;
      const { proposal, test, testable } = await viewOf(ducky, project);
      if (test && ["writing", "testing"].includes(test.state.kind))
        throw wrong("A test runs already.");
      return {
        ...compass({
          ...{ type: "test", projectId: project.id },
          ...(testable && proposal && { proposal: proposal.id }),
        }),
        title: "Starts agents that test whether the bots choose like you.",
        lines: [
          testable
            ? "They read the principles that you accepted, before the pull request."
            : "They read the principles of the default branch.",
        ],
        target: "compass " + project.id,
      };
    },
    happened: async ({ compass }, record) =>
      beganIn(compass.tests.of(record.projectId), record),
  }),
  ofCompass({
    name: "compass-judge",
    about:
      "Says what was wrong where a bot chose something else: the principle, or your old answer.",
    input: { case: resourceId, wrong: z.enum(["principle", "answer"]) },
    async make({ ducky, input, project }) {
      const { test } = await viewOf(ducky, project);
      const one = oneOf(test?.cases ?? [], input.case, {
        nameOf: (c) => quoted(c.situation),
        what: "situation where a bot chose something else",
      });
      return {
        ...compass({
          ...{ type: "judge", test: test!.id, case: one.id },
          wrong: input.wrong,
        }),
        title:
          input.wrong === "principle"
            ? "Says that the principle is wrong here."
            : "Says that your old answer is wrong here.",
        lines: [
          one.situation,
          "You chose: " + one.owner,
          "The bot chose: " + one.bot,
          ...(one.principle ? ["Principle: " + one.principle] : []),
        ],
        seen: { test: test!.id, wrong: input.wrong },
        target: "case " + one.id,
      };
    },
    happened: async ({ compass }, { seen, target }) =>
      doneIf(
        compass.tests
          .get(seen.test)
          ?.cases.some(
            (c) => "case " + c.id === target && c.judged === seen.wrong,
          ),
      ),
  }),
  ofCompass({
    name: "compass-close",
    about: "Closes the proposals for the principles and goals.",
    input: {},
    async make({ ducky, project }) {
      const value = await proposalOf(ducky, project);
      const left = linesOf(value).filter(
        (l) => l.change !== "kept" && !l.answer,
      ).length;
      return {
        ...compass({ type: "close", id: value.id }),
        title: "Closes these proposals.",
        lines: left ? [`${left} wait for your decision.`] : [],
        target: "proposal " + value.id,
      };
    },
    happened: async ({ compass }, record) =>
      doneIf(compass.proposals.get(idIn(record))?.state.kind === "closed"),
  }),
  ofCompass({
    name: "compass-order",
    about:
      "Changes the order of the principles or the goals. JSON with lines, every ID in its new place.",
    needsCode: false,
    input: {
      kind: compassKind,
      lines: z.array(z.uuid()).min(1).max(100),
    },
    values: ["kind"],
    async make({ ducky, input, project }) {
      const { id } = await proposalOf(ducky, project);
      return {
        ...compass({ type: "order", id, ...input }),
        ...{ title: "Changes the order.", target: "proposal " + id },
      };
    },
  }),
  ofCompass({
    name: "compass-paths",
    about: "Chooses the files of the principles and the goals.",
    needsCode: false,
    input: { principles: text.min(1).max(300), goals: text.min(1).max(300) },
    make: ({ input, project }) => ({
      ...compass({ type: "paths", projectId: project.id, ...input }),
      ...{ title: "Chooses these files.", target: "compass " + project.id },
    }),
  }),
  ofCompass({
    name: "compass-reopen",
    about: "Shows the proposals again when no pull request has them.",
    needsCode: false,
    input: {},
    async make({ ducky, project }) {
      const { id } = await proposalOf(ducky, project);
      return {
        ...compass({ type: "reopen", id }),
        ...{ title: "Shows these proposals again.", target: "proposal " + id },
      };
    },
  }),
];
