const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { windowConfig } = require("../src/window");
const { parse } = require("../src/core");
const p = { name: "test", url: "https://example.org/v1", model: "demo" };
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cps-window-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const original = path.join(root, "config.toml");
  fs.writeFileSync(original, 'model="standard"\nprivate_data="never copy"\n');
  return {
    original,
    window: (id) => windowConfig(root, id, original, undefined, "same-folder"),
  };
}
test("only selected workbench session switches even for the same folder", (t) => {
  const { window, original } = setup(t),
    env = { CODEX_HOME: path.dirname(original) };
  const before = fs.readFileSync(original);
  const a = window("existing"),
    b = window("selected");
  b.enable(p, { slug: p.model });
  assert.equal(a.load(env), null);
  const selected = { ...env };
  window("selected").load(selected);
  assert.equal(selected.CODEX_HOME, b.home);
  assert.equal(selected.CODEX_SQLITE_HOME, path.dirname(original));
  const conf = parse(fs.readFileSync(b.file, "utf8"));
  assert.equal(conf.model, p.model);
  assert.equal(conf.private_data, undefined);
  assert.equal(window("new").load(env), null);
  assert.deepEqual(env, { CODEX_HOME: path.dirname(original) });
  b.disable();
  assert.equal(window("selected").load(env), null);
  assert.deepEqual(fs.readFileSync(original), before);
});
test("reject a changed window destination before assigning environment", (t) => {
  const { window } = setup(t),
    win = window("selected"),
    env = {};
  win.enable(p, { slug: p.model });
  fs.writeFileSync(
    win.file,
    fs.readFileSync(win.file, "utf8").replace("example.org", "other.example"),
  );
  assert.throws(() => win.load(env), /불일치/);
  assert.deepEqual(env, {});
});
test("reload handoff applies once and expires before a future window", () => {
  const { claimWindow } = require("../src/window");
  const s = new Map();
  s.update = (k, v) => s.set(k, v);
  s.set("nextWindow", { from: "A", at: 100 });
  assert.equal(claimWindow(s, "B", 101), "A");
  assert.equal(claimWindow(s, "B", 102), "A");
  assert.equal(claimWindow(s, "C", 103), "C");
  s.set("nextWindow", { from: "A", at: 100 });
  assert.equal(claimWindow(s, "D", 31000), "D");
});
test("window honors an advertised reasoning default without changing the original", (t) => {
  const { window, original } = setup(t),
    win = window("target");
  win.enable(p, {
    slug: p.model,
    default_reasoning_level: "high",
    supported_reasoning_levels: [{ effort: "high" }],
  });
  assert.equal(
    parse(fs.readFileSync(win.file, "utf8")).model_reasoning_effort,
    "high",
  );
  assert.equal(
    parse(fs.readFileSync(original, "utf8")).model_reasoning_effort,
    undefined,
  );
  win.enable(p, {
    slug: p.model,
    default_reasoning_level: "xhigh",
    supported_reasoning_levels: [],
  });
  assert.equal(
    parse(fs.readFileSync(win.file, "utf8")).model_reasoning_effort,
    "none",
  );
});
test("Qwen4 100K limits tool history only in the selected window", (t) => {
  const { window, original } = setup(t);
  const baseline =
    'model = "gpt-6.3-astra"\nmodel_auto_compact_token_limit = 220000\n';
  fs.writeFileSync(original, baseline);
  const target = window("selected"),
    sibling = window("other");
  const qwen = { ...p, model: "qwen4-35b-a3b" };
  sibling.enable(p, { slug: p.model });
  const before = fs.readFileSync(sibling.file);
  target.enable(qwen, {
    slug: qwen.model,
    context_window: 102400,
    default_reasoning_level: "high",
    supported_reasoning_levels: [{ effort: "high" }],
  });
  const env = {};
  window("selected").load(env);
  const read = () =>
    parse(fs.readFileSync(path.join(env.CODEX_HOME, "config.toml"), "utf8"));
  assert.equal(read().model_auto_compact_token_limit, 90000);
  assert.equal(read().tool_output_token_limit, 2048);
  assert.match(read().developer_instructions, /completed ranges/);
  const model = JSON.parse(fs.readFileSync(read().model_catalog_json)).models[0];
  assert.equal(model.truncation_policy.limit, 2048);
  assert.equal(model.context_window, 102400);
  assert.equal(read().model_reasoning_effort, "high");
  assert.equal(read().model_context_window, undefined);
  assert.deepEqual(fs.readFileSync(sibling.file), before);
  assert.equal(window("new").load({}), null);
  target.disable();
  assert.equal(target.load({}), null);
  assert.equal(fs.readFileSync(original, "utf8"), baseline);
  target.enable({ ...p, name: "Qwen4" }, { slug: p.model });
  assert.equal(read().model_auto_compact_token_limit, undefined);
});

test("do not apply 100K profile to a smaller server", (t) => {
  const { window } = setup(t);
  const w = window("smaller");
  const q = { ...p, model: "qwen4-35b-a3b" };
  w.enable(q, {slug:q.model, context_window:32768});
  const c = parse(fs.readFileSync(w.file, "utf8"));
  assert.equal(c.model_auto_compact_token_limit, undefined);
  assert.equal(c.tool_output_token_limit, undefined);
  assert.equal(c.developer_instructions, undefined);
});
