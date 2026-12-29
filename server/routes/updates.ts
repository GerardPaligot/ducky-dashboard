import {
  repositoryRequest,
  updateRequest,
} from "../../shared/schema/updates.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const updates: Routes = ({ services: { updates } }) => [
  {
    method: "GET",
    path: "/api/update",
    answer: async () => ok((await updates?.status()) ?? null),
  },
  {
    method: "POST",
    path: "/api/update",
    duringUpdate: true,
    async answer({ value }) {
      const parsed = updateRequest.safeParse(value);
      if (!parsed.success || !updates)
        return refuse(400, "Choose an offered version.");
      const problem = await updates.begin(parsed.data);
      return problem ? refuse(409, problem) : ok();
    },
  },
  {
    method: "POST",
    path: "/api/update/repository",
    // The code of this repository runs on this Mac.
    access: { only: "mac", refusal: "Change the repository on your Mac." },
    async answer({ value }) {
      const { data } = repositoryRequest.safeParse(value);
      if (!data || !updates)
        return refuse(400, "Enter a repository as owner/name.");
      const problem = await updates.follow(data.repository);
      return problem ? refuse(409, problem) : ok();
    },
  },
];
