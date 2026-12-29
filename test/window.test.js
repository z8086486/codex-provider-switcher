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
