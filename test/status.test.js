const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { status, recent, indicator } = require("../src/status"),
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
  assert.equal(status(cfg, null, 10, "정상").tag, "사용 기록 대기");
  assert.equal(status(cfg, existing, 30, "정상").tag, "사용 기록 대기");
  assert.equal(status(cfg, existing, 10, "정상").tag, "최근 기록 불일치");
  assert.equal(status(cfg, null, 10, "실패").warning, true);
});
test("distinguish new threads, resumed threads, incorrect model and incorrect provider", () => {
  const next = { provider, model: p.model, created: 15, updated: 18 };
  assert.equal(status(cfg, next, 10, "정상").tag, "연결 확인");
  assert.equal(
    status(cfg, { ...next, created: 1 }, 10, "정상").tag,
    "연결 확인",
  );
  for (const edit of [{ provider: "openai" }, { model: "gpt" }])
    assert.equal(status(cfg, { ...next, ...edit }, 10, "정상").warning, false);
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
test("window isolates switcher-created summaries and regular chats even with identical workspace paths", (t) => {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require("node:sqlite"));
  } catch {
    return t.skip("requires node:sqlite");
  }
  const fs = require("node:fs"),
    path = require("node:path");
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "cps-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(root, "state_5.sqlite"));
  db.exec(
    "CREATE TABLE threads(model_provider,model,created_at_ms,updated_at_ms,archived,source,originator,cwd,tokens_used,rollout_path)",
  );
  const add = (dir, origin, ts, tokens = 50) =>
    db
      .prepare("INSERT INTO threads VALUES(?,?,?,?,0,?,?,?,?,?)")
      .run(
        dir ? provider : "openai",
        dir ? p.model : "gpt",
        ts,
        ts,
        "vscode",
        origin,
        "project",
        tokens,
        path.join(root, dir, "sessions", "date", "record.jsonl"),
      );
  add("", "codex_vscode", 10);
  add("A", "codex_provider_switcher", 20);
  add("AB", "codex_vscode", 30);
  add("A", "codex_vscode", 35, 0);
  add("A", "codex_work_desktop", 40);
  db.close();
  const latest = (dir) => recent("", "project", root, path.join(root, dir));
  assert.equal(latest("A").updated, 20);
  assert.equal(latest("AB").updated, 30);
  assert.equal(latest("B"), null);
  assert.equal(recent("", "project", root).updated, 10);
  assert.equal(recent("", null, root, path.join(root, "A")).updated, 20);
  assert.equal(recent("", "different", root, path.join(root, "A")).updated, 20);
  assert.equal(status(cfg, latest("A"), 15, "정상").tag, "연결 확인");
  assert.equal(status(cfg, latest("A"), 15, "실패").tag, "연결 실패");
});
test("server health and local usage remain independent when history cannot be read", () => {
  const view = status(cfg, { issue: "DB unavailable" }, 0, "정상");
  assert.equal(view.tag, "기록 조회 불가");
  assert.equal(view.health, "정상");
  assert.equal(view.note, "DB unavailable");
  assert.equal(view.scope, "이 창");
  assert.equal(status(cfg, null, 0, "정상").usage, "기록 대기");
  assert.equal(
    status(cfg, { provider, model: p.model, updated: 22 }, 10, "정상").usage,
    "모델 일치",
  );
});
test("folderless OpenAI status keeps history diagnostics in details only", () => {
  const view = status({}, recent("", null), 0, "미확인");
  assert.equal(view.tag, "기록 조회 불가");
  assert.match(view.note, /폴더/);
  assert.equal(indicator(view).text, "🟢 OpenAI");
});
test("missing DB, pending and mismatching records never change provider indicator", () => {
  for (const record of [null, existing, { issue: "unavailable" }]) {
    const v = status(cfg, record, 0, "정상");
    assert.deepEqual(indicator(v), { text: "🟢 Example" });
    assert.equal(v.warning, false);
  }
});
test("transition, check, configuration and network failures are distinct", () => {
  const v = (h) => status(cfg, null, 0, h);
  assert.equal(indicator(v("정상"), true).text, "🟡 전환 중");
  assert.match(indicator(v("점검 중")).text, /점검 중/);
  assert.equal(indicator(v("설정 오류")).level, "warning");
  assert.equal(indicator(v("정상"), false, true).level, "warning");
  assert.deepEqual(indicator(v("실패")), {
    text: "🔴 Example · 연결 실패",
    level: "error",
  });
});
