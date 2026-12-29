const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const path = require("node:path");
const fs = require("node:fs");
function binary(root) {
  const dir = path.join(root, "bin");
  const name = process.platform === "win32" ? "codex.exe" : "codex";
  const bins = fs
    .readdirSync(dir)
    .map((d) => path.join(dir, d, name))
    .filter((f) => fs.existsSync(f));
  if (bins.length !== 1)
    throw Error("Codex 확장의 실행 파일을 확인할 수 없습니다.");
  return bins[0];
}
async function session(exe, home, cwd, fn) {
  const proc = spawn(exe, ["app-server"], {
    cwd,
    env: { ...process.env, CODEX_HOME: home },
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  });
  let id = 0,
    pending;
  const fail = () =>
    pending?.reject(
      Error(
        "Codex 요청을 완료하지 못했습니다. 다시 시도하기 전에 대화 목록을 확인하세요.",
      ),
    );
  proc.on("error", fail);
  proc.on("exit", fail);
  proc.stdin.on("error", fail);
  const lines = createInterface({ input: proc.stdout });
  lines.on("line", (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (!pending || msg.id !== id || msg.method) return;
    if (msg.error) fail();
    else pending.resolve(msg.result);
  });
  const call = async (method, params) => {
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        pending = { resolve, reject };
        timer = setTimeout(fail, 30000);
        proc.stdin.write(JSON.stringify({ id: ++id, method, params }) + "\n");
      });
    } finally {
      clearTimeout(timer);
      pending = null;
    }
  };
  try {
    await call("initialize", {
      clientInfo: {
        name: "codex_provider_switcher",
        title: "Codex Provider Switcher",
        version: require("../package.json").version,
      },
      capabilities: { experimentalApi: true },
    });
    proc.stdin.write('{"method":"initialized"}\n');
    return await fn(call);
  } finally {
    lines.close();
    proc.stdin.end();
    proc.kill();
  }
}
async function fork(call, threadId, conf, handoff) {
  const modelProvider = conf.model_provider || "openai";
  const r = await call(handoff ? "thread/start" : "thread/fork", {
    ...(handoff ? { cwd: handoff.cwd } : { threadId, excludeTurns: true }),
    modelProvider,
    model: conf.model || null,
    ephemeral: false,
    config: conf.model_reasoning_effort
      ? { model_reasoning_effort: conf.model_reasoning_effort }
      : null,
  });
  if (
    !r?.thread?.id ||
    r.thread.id === threadId ||
    r.modelProvider !== modelProvider ||
    r.thread.modelProvider !== modelProvider ||
    (conf.model && r.model !== conf.model)
  )
    throw Error(
      "분기 결과의 모델 또는 공급자를 확인하지 못했습니다. 대화 목록을 확인하세요.",
    );
  if (handoff) {
    await call("thread/inject_items", {
      threadId: r.thread.id,
      items: [
        {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: handoff.text }],
        },
      ],
    });
    await call("thread/name/set", {
      threadId: r.thread.id,
      name: handoff.name,
    });
  }
  return r.thread.id;
}
function localFolders(folders = []) {
  return folders
    .filter((f) => f.uri.scheme === "file")
    .map((f) => f.uri.fsPath);
}
module.exports = { binary, session, fork, localFolders };
