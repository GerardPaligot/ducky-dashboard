import { explain } from "../../server/sources/problems.ts";
import { type Adapter } from "../../server/sources/roles.ts";
import { checkApp, issues, summary } from "./api.ts";

export default {
  create: ({ read }) => ({
    crashes: {
      reports: (app, kind) => issues(read, app, kind),
      trace: (report) => summary(read, report.app, report),
      check: (app) => checkApp(read, app),
      explain: (error, what, readAt) =>
        explain("Play Console", error, { readAt, what }),
    },
  }),
} satisfies Adapter;
