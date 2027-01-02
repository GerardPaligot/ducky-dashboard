import "../testing/setup.ts";
import { describe, test } from "node:test";
import { pretendLinux, skip } from "./linux.fixture.ts";
import {
  comesBack,
  followsTheVersion,
  leavesAnother,
  saysNothing,
  staysAfterAFailure,
} from "./tunnel.fixture.ts";

describe("the tunnel on Linux", { concurrency: 5, skip }, () => {
  test("It ends at the socket, which comes back with the dashboard and follows another database", (t) =>
    comesBack(t, pretendLinux));

  test("It follows an update by an older script, a return and the next update", (t) =>
    followsTheVersion(t, pretendLinux));

  test("An update that fails never touches it", (t) =>
    staysAfterAFailure(t, pretendLinux));

  test("One that somebody else wrote stays, and an update or a setup gives the value to change", (t) =>
    leavesAnother(t, pretendLinux));

  test("Without paired devices, an update says nothing and opens no socket", (t) =>
    saysNothing(t, pretendLinux));
});
