const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fork } = require("../src/continue");
const config = {
  model_provider: "cps_gateway",
  model: "test-model",
  model_reasoning_effort: "none",
};
test("fork selects both provider and model without starting inference", async () => {
  const calls = [];
  const id = await fork(
    async (method, params) => {
      calls.push(method);
      assert.equal(params.threadId, "source");
      assert.equal(params.config.model_reasoning_effort, "none");
      return {
        ...params,
        thread: { id: "branch", modelProvider: params.modelProvider },
      };
    },
    "source",
    config,
  );
  assert.equal(id, "branch");
  assert.deepEqual(calls, ["thread/fork"]);
});
test("never treat a retained model, provider or original ID as a successful switch", async () => {
  const thread = { id: "branch", modelProvider: "cps_gateway" };
  for (const bad of [
    { model: "previous" },
    { modelProvider: "openai" },
    { thread: { ...thread, id: "source" } },
    { thread: { ...thread, modelProvider: "openai" } },
  ])
    await assert.rejects(
      fork(
        async () => ({
          model: "test-model",
          modelProvider: "cps_gateway",
          thread,
          ...bad,
        }),
        "source",
        config,
      ),
    );
});
test("empty windows and multi-root windows resolve local folders only", () => {
  const { localFolders } = require("../src/continue");
  assert.deepEqual(localFolders(), []);
  assert.deepEqual(
    localFolders(
      ["file", "vscode-remote", "file"].map((scheme, i) => ({
        uri: { scheme, fsPath: `dir${i}` },
      })),
    ),
    ["dir0", "dir2"],
  );
});
