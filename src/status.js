const fs = require("node:fs"),
  path = require("node:path"),
  https = require("node:https");
const { provider } = require("./core");

// Read just the newest Codex IDE thread metadata for the isolated window or default project, never messages.
function recent(
  file,
  cwd,
  dbRoot = process.env.CODEX_SQLITE_HOME || path.dirname(file),
  windowHome,
) {
  if (!cwd && !windowHome) return null;
  let db;
  try {
    const { DatabaseSync } = require("node:sqlite");
    const dbFile = fs
      .readdirSync(dbRoot)
      .filter((x) => /^state_\d+\.sqlite$/.test(x))
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0];
    if (!dbFile) return null;
    db = new DatabaseSync(path.join(dbRoot, dbFile), { readOnly: true });
    // A fork may keep its original cwd. Its rollout belongs to the target window.
    let scope = "cwd=? AND model_provider<>?";
    let params = [cwd, provider];
    if (windowHome) {
      const roots = new Set([path.resolve(windowHome)]);
      if (fs.existsSync(windowHome))
        roots.add(fs.realpathSync.native(windowHome));
      const normalize = (s) =>
        process.platform === "win32"
          ? s
              .replaceAll("\\", "/")
              .replace(/^\/\/\?\//, "")
              .toLowerCase()
          : s;
      params = Array.from(roots, (root) =>
        normalize(path.join(root, "sessions") + path.sep),
      );
      const column =
        process.platform === "win32"
          ? "lower(replace(replace(rollout_path, char(92), '/'), '//?/', ''))"
          : "rollout_path";
      scope =
        "(" + params.map(() => "instr(" + column + ", ?)=1").join(" OR ") + ")";
    }
    return (
      db
        .prepare(
          `SELECT model_provider AS provider, model, created_at_ms AS created, updated_at_ms AS updated
 FROM threads WHERE archived=0 AND source='vscode'
 AND originator IN ('codex_vscode','codex_provider_switcher')
 AND ${scope} AND tokens_used>0 AND model IS NOT NULL
 ORDER BY updated_at_ms DESC LIMIT 1`,
        )
        .get(...params) || null
    );
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

function status(conf, record, checkpoint, health) {
  const id = conf.model_provider || "openai";
  const model = conf.model;
  const name =
    id === "openai" ? "OpenAI" : conf.model_providers?.[id]?.name || id;
  const label = name + " · " + (model || "기본 모델");
  const details = ["설정  " + label];
  const relevant = record && record.updated > checkpoint;
  if (record) {
    details.push(
      (id === provider
        ? "이 창의 최근 Codex 기록  "
        : "이 폴더의 최근 기본 공급자 기록  ") +
        record.provider +
        " / " +
        record.model +
        " · " +
        new Date(record.updated).toLocaleString(),
    );
    if (checkpoint)
      details.push(
        !relevant
          ? "전환 전 기록"
          : record.created >= checkpoint
            ? "전환 후 새 대화"
            : "전환 전에 만든 대화",
      );
  } else details.push("최근 VS Code 대화 기록을 확인하지 못했습니다.");
  if (id === provider) details.push("서버 응답 점검  " + health);
  const mismatch =
    relevant && (record.provider !== id || (model && record.model !== model));
  const failure = id === provider && health === "실패";
  const warning = mismatch || failure;
  const tag = mismatch
    ? "최근 기록 불일치"
    : failure
      ? "연결 실패"
      : !relevant
        ? "사용 기록 대기"
        : id === provider && health === "정상"
          ? "연결 확인"
          : checkpoint && record.created < checkpoint
            ? "기존 대화 기록"
            : "최근 기록 일치";
  return { warning, tag, details, text: "Codex 설정 · " + name + " · " + tag };
}

// Independent inference check; do not send any workspace, user or chat content.
function probe(p) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: p.model,
      input: "Reply only OK.",
      max_output_tokens: 32,
      stream: false,
      store: false,
    });
    const req = https.request(
      p.url + "/responses",
      {
        method: "POST",
        ca: p.certificate || undefined,
        agent: false,
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          data += chunk;
          if (data.length > 256000) req.destroy(Error("응답 크기 초과"));
        });
        res.on("error", reject);
        res.on("end", () => {
          try {
            const r = JSON.parse(data);
            if (
              res.statusCode !== 200 ||
              r.model !== p.model ||
              r.status !== "completed" ||
              !r.output.some(
                (i) =>
                  i.type === "message" &&
                  i.content.some(
                    (c) => c.type === "output_text" && c.text.trim(),
                  ),
              )
            )
              throw Error();
            resolve(true);
          } catch {
            reject(
              Error(
                "모델 ID 또는 생성 결과 확인 실패 (HTTP " +
                  res.statusCode +
                  ")",
              ),
            );
          }
        });
      },
    );
    req.setTimeout(30000, () => req.destroy(Error("모델 응답 시간 초과")));
    req.on("error", reject);
    req.end(body);
  });
}
module.exports = { recent, status, probe };
