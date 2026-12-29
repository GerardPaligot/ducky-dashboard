import { type ShownReport } from "../../shared/schema/reports.ts";
import { counted, joined, type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";

export function reportsLine({ run }: Subject): Said {
  const { reports = [] } = run ?? {};
  if (!reports.length) return;
  const having = (state: ShownReport["state"]) =>
    reports.filter((r) => r.state === state).length;
  const [partly, unchecked] = [having("partly"), having("unchecked")];
  const missing = having("missing");
  const sent = reports.length - missing;
  return {
    result: joined([
      !!sent && counted(sent, "report"),
      !!partly && `${partly} not all checked`,
      !!unchecked && `${unchecked} with nothing checked`,
      !!missing && `${missing} without a report`,
    ]),
  };
}
