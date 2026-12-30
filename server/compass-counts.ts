// How often the bots named each principle, and how often the owner then decided otherwise.
// Nothing here is stored.
import { principleIn } from "../shared/compass.ts";
import { sameWords } from "../shared/lessons.ts";
import { type CompassCounts } from "../shared/schema/compass.ts";
import { type ChoiceEngine } from "./choices.ts";
import { type Stores } from "./storage/index.ts";

// What a bot wrote about one check, block or design, and how the ID of an answer to it begins.
type Said = {
  work: string;
  texts: (string | undefined)[];
  at: string;
  of: string;
};

export function countsOf(
  {
    completions,
    designs,
    local,
    workflows,
  }: Pick<Stores, "completions" | "designs" | "local" | "workflows">,
  choices: Pick<ChoiceEngine, "written">,
  projectId: string,
  // The principles of the file. One that is not there any more is left out.
  names: string[],
): CompassCounts {
  const isOwn = (item: { projectId: string }) => item.projectId === projectId;
  const runs = workflows.since("").filter(isOwn);
  const own = designs.all().filter(isOwn);
  const blocksOf = (work: string, blocks: (typeof runs)[number]["blocks"]) =>
    (blocks ?? []).flatMap(({ answer, id }): Said[] =>
      answer
        ? answer.answers.map(({ message, reason }) => ({
            ...{ work, at: answer.at, of: `block:${id}:` },
            texts: [message, reason],
          }))
        : [],
    );
  const said: Said[] = [
    ...runs.flatMap(({ blocks, checks = [], id }) => [
      ...checks.flatMap(({ answer, requestId }): Said[] =>
        answer && !answer.talk
          ? [
              {
                ...{ work: id, at: answer.at, of: `check:${requestId}:` },
                texts: [answer.reason, answer.question],
              },
              ...(answer.decisions ?? []).map((text) => ({
                ...{ work: id, at: answer.at, of: `check:${requestId}:` },
                texts: [text],
              })),
            ]
          : [],
      ),
      ...blocksOf(id, blocks),
    ]),
    ...own.flatMap(({ blocks, build, checks = [], id: designId }) => [
      ...checks.flatMap(({ answer }): Said[] =>
        answer
          ? [
              {
                ...{ work: build.requestId, at: answer.at },
                of: `design:${designId}`,
                texts: [answer.reason, answer.question, answer.message],
              },
              ...(answer.decisions ?? []).map((text) => ({
                ...{ work: build.requestId, at: answer.at },
                ...{ of: `design:${designId}`, texts: [text] },
              })),
            ]
          : [],
      ),
      ...blocksOf(build.requestId, blocks),
    ]),
    ...completions.list().flatMap(({ events, id, projectId: of }) =>
      of === projectId
        ? events.flatMap((e): Said[] =>
            e.kind === "judged"
              ? [
                  {
                    ...{ work: id, at: e.at, of: `completion:${id}:` },
                    texts: [e.reason],
                  },
                ]
              : e.kind === "evaluated"
                ? [
                    {
                      ...{ work: id, at: e.at, of: `evaluation:${id}:` },
                      // One decision, which can name its principle in both.
                      texts: [
                        [e.reason, e.principles.note].findLast(principleIn),
                      ],
                    },
                  ]
                : [],
          )
        : [],
    ),
  ];
  const named = said.flatMap(({ texts, ...where }) =>
    texts.flatMap((text) => {
      const name = principleIn(text);
      return name ? [{ ...where, name }] : [];
    }),
  );
  const reported = runs.flatMap(({ id }) =>
    local
      .reports(id)
      .flatMap((r) => (r.principles ?? []).map((name) => ({ work: id, name }))),
  );
  const isNone = ({ name }: { name: string }) => name === "none";
  const answers = named.length ? choices.written(projectId) : [];
  const isOtherwise = ({ at, of }: { at: string; of: string }) =>
    answers.some(
      (a) => a.of.startsWith(of) && Date.parse(a.at) > Date.parse(at),
    );
  return {
    principles: names.map((name) => {
      const is = (item: { name: string }) => sameWords(item.name, name);
      const found = named.filter(is);
      const works = (list: { work: string }[]) =>
        new Set(list.map((n) => n.work)).size;
      return {
        name,
        named: works([...found, ...reported.filter(is)]),
        otherwise: works(found.filter(isOtherwise)),
      };
    }),
    none: named.filter(isNone).length + reported.filter(isNone).length,
  };
}
