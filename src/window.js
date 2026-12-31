const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const core = require("./core");

// Only this model profile has been tested with a 102,400-token server budget.
function qwenWindow(p, model, config) {
  if (p.model !== "qwen4-35b-a3b" || model.slug !== p.model ||
      model.context_window !== 102400) return { model, config };
  const instructions = [
    "For large workbooks, logs and datasets, process the complete source locally in chunks. Do not dump raw ranges into the conversation.",
    "Print compact counts, checks, exceptions and pointers to relevant rows. A truncated preview is not proof of full coverage.",
    "When writes are authorized, reuse a task-local intermediate artifact and keep a small progress index with input identity, completed ranges, validation results and the next range. Avoid raw sensitive data in the index. Respect output limits and clean up temporary files when done.",
    "Before compaction or after a substantial batch, briefly state verified progress and the next unfinished step. After resuming, check the index or prior results first. Re-read only missing, stale or unverified ranges. Never repeat a whole dump merely to recover context.",
  ].join(" ");
  return {
    model: { ...model, truncation_policy: { mode: "tokens", limit: 2048 } },
    config: [
      "model_auto_compact_token_limit = 90000",
      "tool_output_token_limit = 2048",
      "developer_instructions = " + JSON.stringify(instructions),
      config,
    ].join("\n"),
  };
}

// A workbench session survives extension-host restarts, unlike a new window.
// Only the extension host for this window inherits the isolated configuration.
function windowConfig(root, sessionId, original, db, workspace) {
  if (!sessionId) throw Error("VS Code 창 식별자가 없습니다.");
  const key = crypto
    .createHash("sha256")
    .update(JSON.stringify([sessionId, original, workspace]))
    .digest("hex");
  const home = path.join(root, "windows", key);
  const marker = path.join(home, "active.json");
  const file = path.join(home, "config.toml");
  const cert = path.join(home, "server.crt");
  const catalog = path.join(home, "catalog.json");
  const sql = db || path.dirname(original);
  return {
    key,
    home,
    file,
    sql,
    load(env) {
      if (!fs.existsSync(marker)) return null;
      const p = core.validate(JSON.parse(core.read(marker)));
      const c = core.parse(core.read(file));
      if (
        c.model_provider !== core.provider ||
        c.model !== p.model ||
        c.model_providers?.[core.provider]?.base_url !== p.url ||
        c.model_catalog_json !== catalog
      )
        throw Error("창 전용 설정 불일치");
      if (p.certificate) {
        if (core.read(cert) !== p.certificate)
          throw Error("창 전용 인증서 불일치");
        env.CODEX_CA_CERTIFICATE = cert;
      }
      env.CODEX_SQLITE_HOME = sql;
      env.CODEX_HOME = home;
      return p;
    },
    enable(p, model) {
      fs.mkdirSync(home, { recursive: true, mode: 0o700 });
      const write = (dest, data) =>
        fs.writeFileSync(dest, data, { mode: 0o600 });
      if (p.certificate) write(cert, p.certificate);

      // Do not copy account secrets, MCP settings or provider credentials.
      const effort = model.default_reasoning_level;
      const supported =
        ["none", "minimal", "low", "medium", "high", "xhigh"].includes(
          effort,
        ) &&
        model.supported_reasoning_levels?.some(
          (level) => level.effort === effort,
        );
      const profile = qwenWindow(p, model, core.change("", p, catalog, supported ? effort : "none"));
      write(catalog, JSON.stringify({ models: [profile.model] }));
      write(file, profile.config);
      write(marker, JSON.stringify(p));
    },
    disable() {
      fs.rmSync(marker, { force: true });
    },
  };
}
function claimWindow(state, session, now = Date.now()) {
  const ticket = state.get("nextWindow");
  if (ticket) {
    void state.update("nextWindow", undefined);
    if (
      ticket.from !== session &&
      ticket.at <= now &&
      now - ticket.at < 30000
    ) {
      void state.update("boundWindow", { session, key: ticket.from });
      return ticket.from;
    }
  }
  const bound = state.get("boundWindow");
  return bound?.session === session ? bound.key : session;
}
module.exports = { windowConfig, claimWindow, qwenWindow };
