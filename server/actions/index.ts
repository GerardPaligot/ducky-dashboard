import { type Action } from "../confirmations.ts";
import { chatActions, plan } from "./chat.ts";
import { compassActions } from "./compass.ts";
import { answer, approve, refuse } from "./decide.ts";
import { check, message, resume, retry, stop } from "./follow.ts";
import { clean, complete, endActions, merge } from "./finish.ts";
import { learnedActions } from "./learned.ts";
import { markActions } from "./marks.ts";
import { goOn, pause, planActions } from "./plan.ts";
import { set } from "./set.ts";
import { accountActions } from "./setup-accounts.ts";
import { computerActions } from "./setup-computers.ts";
import { deviceActions } from "./setup-devices.ts";
import { fileActions } from "./setup-file.ts";
import { listActions } from "./setup-lists.ts";
import { updateActions } from "./setup-update.ts";
import { botActions } from "./setup-bots.ts";
import { projectActions } from "./setup-projects.ts";
import { teamActions } from "./setup-teams.ts";
import { testActions } from "./setup-tests.ts";
import { openWork } from "./setup-work.ts";
import { run } from "./run.ts";
import { start } from "./start.ts";
import { windowActions } from "./windows.ts";
import { acceptedActions } from "./write-accepted.ts";

// Every action of the command, each in the file of its part.
export const actions: Action[] = [
  ...[start, run, message, stop, resume, retry, check],
  ...[answer, approve, refuse, plan, pause, goOn],
  ...[...planActions, ...chatActions, ...markActions, ...learnedActions],
  ...[...compassActions, ...acceptedActions, ...windowActions],
  ...[merge, complete, clean, ...endActions],
  ...[...computerActions, ...deviceActions, ...accountActions],
  ...[...listActions, ...updateActions, ...fileActions],
  ...[
    openWork,
    set,
    ...projectActions,
    ...botActions,
    ...teamActions,
    ...testActions,
  ],
];
