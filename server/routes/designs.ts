import { designRequest } from "../../shared/schema/designs.ts";
import { changeOf } from "../choices.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const designs: Routes = ({
  choiceEngine,
  designEngine,
  designs: known,
}) => [
  {
    method: "GET",
    path: "/api/designs/:id",
    answer: async ({ params }) => ok(await designEngine.read(params.id)),
  },
  {
    method: "POST",
    path: "/api/designs",
    async answer({ value }) {
      const { data } = designRequest.safeParse(value);
      if (!data)
        return refuse(
          400,
          "Check the designer and the builder, then try again.",
        );
      const answer = await designEngine.handle(data);
      const design =
        data.type === "change" && answer.status === 200
          ? known.get(data.id)
          : undefined;
      // Nothing else keeps these words.
      if (design && data.type === "change")
        choiceEngine.record(
          changeOf(design, { ...data, at: new Date().toISOString() }),
        );
      return answer;
    },
  },
];
