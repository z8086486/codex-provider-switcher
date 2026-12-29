const { test } = require("node:test");
const assert = require("node:assert/strict");
const { history, context } = require("../src/context");
const { fork } = require("../src/continue");
const turn = (n) => ({
  items: [
    {
      type: "userMessage",
      content: [
        { type: "text", text: "ask" + n },
        { type: "image", url: "private" },
      ],
    },
    { type: "agentMessage", phase: "commentary", text: "hidden" },
    { type: "commandExecution", text: "hidden" },
    { type: "agentMessage", text: "reply" + n },
  ],
});
test("recent messages across pages retain order without images, logs or commentary", async () => {
  const msgs = await history(
    async (_, p) =>
      p.cursor
        ? { data: [turn(2), turn(1)] }
        : { data: [turn(3)], nextCursor: "page" },
    "id",
    4,
  );
  assert.deepEqual(
    msgs.map((m) => m.text),
    ["ask2", "reply2", "ask3", "reply3"],
  );
  assert.doesNotMatch(context(msgs, 4), /hidden|private/);
});
test("summary bounds long inputs and retains goals, decisions, progress and latest request", () => {
  const texts = [
    "초기 요청",
    "기존 기록 유지 결정",
    "배포 완료",
    ...Array(10).fill("x".repeat(20000)),
    "최근 질문",
  ];
  const s = context(texts.map((text) => ({ text, role: "user" })));
  for (const t of [
    "초기 요청",
    "기존 기록 유지 결정",
    "배포 완료",
    "최근 질문",
  ])
    assert.ok(s.includes(t));
  assert.ok(s.length < 6000);
  assert.throws(
    () => context([{ role: "user", text: "한".repeat(17000) }], 10),
    /48KB/,
  );
  assert.throws(() => context([]), /텍스트/);
});
test("short transfer creates an independent target and never invokes inference or full fork", async () => {
  const calls = [];
  const id = await fork(
    async (method, p) => {
      calls.push(method);
      if (method === "thread/start")
        return {
          thread: { id: "new", modelProvider: "openai" },
          modelProvider: "openai",
        };
      assert.equal(p.threadId, "new");
      if (p.items) assert.equal(p.items[0].content[0].text, "selected");
    },
    "source",
    {},
    { cwd: "project", text: "selected", name: "title" },
  );
  assert.equal(id, "new");
  assert.deepEqual(calls, [
    "thread/start",
    "thread/inject_items",
    "thread/name/set",
  ]);
});
