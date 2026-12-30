import { lastGoal, withCorrection } from "../../../shared/goals.ts";
import {
  type GoalRequest,
  type ShownGoal,
} from "../../../shared/schema/goals.ts";
import { ago } from "../data/basics.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";

const update = (id: string, next: (goal: ShownGoal) => ShownGoal) =>
  change((data) => ({
    ...data,
    goals: data.goals?.map((g) => (g.id === id ? next(g) : g)),
  }));

export const goals: Route[] = [
  {
    method: "POST",
    path: "/api/goals",
    answer({ value }: Call<GoalRequest>) {
      const known = read().goals?.find((g) => g.id === value.id);
      if (!known?.open || lastGoal(known).at !== value.at)
        throw new Refusal(
          409,
          "The bot changed its goal since. Read it, then send your text again.",
        );
      change((data) => ({
        ...data,
        goals: withCorrection(data.goals, value, ago(0)),
      }));
      // The bot ends its turn and gets the words, then says its new goal.
      setTimeout(() => {
        update(value.id, (g) => ({
          ...g,
          corrections: g.corrections.map(({ at, given = ago(0), text }) => ({
            ...{ at, given, text },
          })),
        }));
        setTimeout(
          () =>
            update(value.id, (g) => ({
              ...g,
              open: true,
              goals: [
                ...g.goals,
                {
                  ...lastGoal(g),
                  at: ago(0),
                  goal: "The page of the garden shows the rain of this week in the town of the reader.",
                },
              ],
            })),
          4000,
        );
      }, 4000);
    },
  },
];
