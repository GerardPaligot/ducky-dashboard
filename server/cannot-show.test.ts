import "../testing/setup.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { createCannotShow } from "./cannot-show.ts";
import { openPage } from "./page.fixture.ts";
import { fakeServices } from "./services.fixture.ts";

type Tools = Parameters<typeof createCannotShow>[0];

async function overview(t: TestContext, tools?: Tools) {
  const { local } = openPage({
    ...fakeServices,
    cannotShow: tools && createCannotShow(tools),
  });
  local.listen(0, "127.0.0.1");
  await once(local, "listening");
  t.after(() => local.close());
  const { port } = local.address() as AddressInfo;
  const answer = await fetch(`http://127.0.0.1:${port}/api/snapshot`);
  assert.equal(answer.status, 200);
  return answer.json();
}

const window = (id: Tools[number]["id"], shown: boolean | Error) => ({
  id,
  adapter: {
    hasWindow: async () => {
      if (shown instanceof Error) throw shown;
      return shown;
    },
  },
});

test("The page hears what this computer cannot show", async (t) => {
  const tools = [window("paseo", true), window("orca", false)];
  assert.deepEqual((await overview(t, tools)).cannotShow, {
    ...{ folder: true, tools: ["orca"] },
  });
});

test("A tool that does not answer brings back no button of the others", async (t) => {
  const tools = [window("paseo", Error("private")), window("orca", false)];
  assert.deepEqual((await overview(t, tools)).cannotShow, {
    ...{ folder: true, tools: ["orca"] },
  });
});

test("A tool that says nothing of a window has one, and a Mac shows everything", async (t) => {
  const tools: Tools = [{ id: "paseo", adapter: {} }];
  assert.deepEqual((await overview(t, tools)).cannotShow, {
    ...{ folder: true, tools: [] },
  });
  assert.equal("cannotShow" in (await overview(t)), false);
});
