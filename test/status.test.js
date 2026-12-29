const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { status, recent } = require("../src/status"),
  { change, parse, provider } = require("../src/core");
const p = { model: "small", name: "Example", url: "https://example.org/v1" };
const original = 'model="gpt"\nmodel_catalog_json="/previous"\n';
const updated = change(original, p, "/my files/models.json");
const cfg = parse(updated);
const existing = { model: "gpt", provider: "openai", created: 1, updated: 20 };
test("use only local model catalog, then restore original settings", () => {
  assert.equal(cfg.model_catalog_json, "/my files/models.json");
  assert.equal(cfg.model_providers[provider].model_catalog_url, undefined);
  assert.equal(change(updated, null), original);
});
test("successful probe is not proof of session switch", () => {
  assert.equal(status(cfg, null, 10, "정상").tag, "새 대화 미확인");
  assert.equal(status(cfg, existing, 30, "정상").tag, "새 대화 미확인");
  assert.equal(status(cfg, existing, 10, "정상").tag, "최근 기록 불일치");
  assert.equal(status(cfg, null, 10, "실패").warning, true);
});
test("distinguish new threads, resumed threads, incorrect model and incorrect provider", () => {
  const next = { provider, model: p.model, created: 15, updated: 18 };
  assert.equal(status(cfg, next, 10, "정상").tag, "최근 기록 일치");
  assert.equal(
    status(cfg, { ...next, created: 1 }, 10, "정상").tag,
    "기존 대화 기록",
  );
  for (const edit of [{ provider: "openai" }, { model: "gpt" }])
    assert.ok(status(cfg, { ...next, ...edit }, 10, "정상").warning);
});
test("only read metadata of matching VS Code project", (t) => {
  let DatabaseSync;
  try {
    DatabaseSync = require("node:sqlite").DatabaseSync;
  } catch {
    return t.skip("requires node:sqlite");
  }
  const fs = require("node:fs"),
    path = require("node:path");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "cps-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(dir, "state_5.sqlite"));
  db.exec(
    "CREATE TABLE threads(model_provider,model,created_at_ms,updated_at_ms,archived,source,originator,cwd,tokens_used);INSERT INTO threads VALUES('openai','gpt',1,20,0,'vscode','codex_vscode','folder',100),('another','other',1,25,0,'vscode','codex_work_desktop','folder',100)",
  );
  db.close();
  assert.equal(recent("", "folder", dir).model, "gpt");
  assert.equal(recent("", "another", dir), null);
});
