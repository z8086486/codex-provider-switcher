const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const c = require("../src/core");
const p = { name: "Local", url: "https://example.org/v1", model: "sample" };
test("default, CODEX_HOME and override", () => {
  assert.equal(
    c.target(null, {}, "home"),
    path.join("home", ".codex", "config.toml"),
  );
  assert.equal(
    c.target(null, { CODEX_HOME: "account" }),
    path.join("account", "config.toml"),
  );
  assert.equal(c.target("manual"), "manual");
});
for (const nl of ["\n", "\r\n"])
  test("round trip " + JSON.stringify(nl), () => {
    for (const s of [
      "",
      "# comment",
      'model="gpt" # preserve\nservice_tier="priority"\nmodel_reasoning_effort="medium"\n[projects.foo]\nmodel="x"\n',
      '[model_providers.other]\nname="Other"',
    ]) {
      const orig = s.replaceAll("\n", nl),
        sw = c.change(orig, p);
      assert.equal(c.parse(sw).model_provider, c.provider);
      assert.equal(c.change(sw, null), orig);
    }
  });
test("preserve edits to other tables", () => {
  const s = c.change('model="gpt"\n[foo]\nx=1', p).replace("x=1", "x=2");
  assert.equal(c.parse(c.change(s, null)).foo.x, 2);
});
test("reject malformed, unsupported and conflicting configuration", () => {
  for (const s of [
    "bad==",
    'model_provider="other"',
    "[model_providers.cps_gateway]",
  ])
    assert.throws(() => c.change(s, p));
  for (const url of [
    "http://example.org",
    "https://user:pass@example.org",
    "https://example.org/?token=x",
  ])
    assert.throws(() => c.validate({ ...p, url }));
});
test("create file, back up and detect conflicting writes", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "switch-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, "config.toml");
  c.commit(f, "", 'model="x"');
  assert.throws(() => c.commit(f, "", ""));
  c.commit(f, 'model="x"', "");
  assert.equal(c.read(f + ".cps-backup"), 'model="x"');
});
