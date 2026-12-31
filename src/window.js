const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const core = require("./core");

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
      write(catalog, JSON.stringify({ models: [model] }));
      // Do not copy account secrets, MCP settings or provider credentials.
      const effort = model.default_reasoning_level;
      const supported =
        ["none", "minimal", "low", "medium", "high", "xhigh"].includes(
          effort,
        ) &&
        model.supported_reasoning_levels?.some(
          (level) => level.effort === effort,
        );
      const config = core.change("", p, catalog, supported ? effort : "none");
      // Leave headroom for summary generation in the 100K Qwen4 window.
      // This is a top-level Codex setting, never part of the provider table.
      const compact =
        p.model === "qwen4-35b-a3b"
          ? "model_auto_compact_token_limit = 65536\n"
          : "";
      write(file, compact + config);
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
module.exports = { windowConfig, claimWindow };
