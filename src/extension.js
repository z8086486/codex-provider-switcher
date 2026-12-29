const vscode = require("vscode");
const path = require("node:path"),
  fs = require("node:fs"),
  crypto = require("node:crypto");
const core = require("./core");
const { window: w, commands, Uri } = vscode;
function activate(ctx) {
  const state = ctx.globalState;
  const file = () => core.target(state.get("configFile"));
  const bundled = path.join(__dirname, "provider.local.json");
  const profile = () => {
    const v = state.get("profile") || JSON.parse(core.read(bundled) || "null");
    return v && core.validate(v);
  };
  const bar = w.createStatusBarItem(vscode.StatusBarAlignment.Left, 30);
  bar.command = "cps.switch";
  ctx.subscriptions.push(bar);
  const ca = path.join(ctx.globalStorageUri.fsPath, "server.crt");
  function trust(p) {
    if (!p?.certificate) return;
    const existing = process.env.CODEX_CA_CERTIFICATE;
    if (existing && existing !== ca) {
      if (
        !core.read(existing).replaceAll("\r", "").includes(p.certificate.trim())
      )
        throw Error(
          "기존 CODEX_CA_CERTIFICATE를 유지했습니다. 서버 인증서를 기존 PEM 묶음에 추가하세요.",
        );
      return;
    }
    fs.mkdirSync(path.dirname(ca), { recursive: true, mode: 0o700 });
    if (core.read(ca) !== p.certificate)
      fs.writeFileSync(ca, p.certificate, { mode: 0o600 });
    process.env.CODEX_CA_CERTIFICATE = ca;
  }
  function update() {
    let name = "설정 확인";
    try {
      const conf = core.parse(core.read(file()));
      const id = conf.model_provider || "openai";
      name =
        id === "openai" ? "OpenAI" : conf.model_providers?.[id]?.name || id;
    } catch {}
    bar.text = "$(arrow-swap) Codex · " + name.replaceAll("$", "");
    bar.tooltip = "공급자 전환 · " + file();
    bar.show();
  }
  update();
  try {
    trust(profile());
  } catch (e) {
    w.showWarningMessage(e.message);
  }
  let running = false;
  function cmd(name, fn) {
    ctx.subscriptions.push(
      commands.registerCommand("cps." + name, async () => {
        if (running) return;
        running = true;
        try {
          await fn();
        } catch (e) {
          w.showErrorMessage("Codex Provider Switcher · " + e.message);
        } finally {
          running = false;
          update();
        }
      }),
    );
  }
  const pickFile = async (ext) =>
    (
      await w.showOpenDialog({ canSelectMany: false, filters: { File: [ext] } })
    )?.[0]?.fsPath;
  async function configure() {
    const f = await pickFile("json");
    if (!f) return;
    const p = core.validate(JSON.parse(core.read(f)));
    const fp = p.certificate
      ? "\n서버 인증서 SHA-256 · " +
        new crypto.X509Certificate(p.certificate).fingerprint256
      : "";
    if (
      (await w.showWarningMessage(
        "이 공급자를 등록할까요?",
        {
          modal: true,
          detail:
            p.name +
            " · " +
            p.model +
            "\n" +
            p.url +
            fp +
            "\n신뢰하는 연결 파일만 등록하세요.",
        },
        "등록",
      )) !== "등록"
    )
      return;
    await core.catalog(p);
    trust(p);
    await state.update("profile", p);
    return p;
  }
  cmd("import", async () => {
    if (await configure())
      w.showInformationMessage(
        "등록했습니다. 하단 Codex 버튼에서 공급자를 선택하세요.",
      );
  });
  cmd("test", async () => {
    const p = profile() || (await configure());
    if (p) {
      await core.catalog(p);
      w.showInformationMessage(
        p.name + " · " + p.model + " 모델 목록 확인 완료",
      );
    }
  });
  cmd("config", async () => {
    const opt = await w.showQuickPick(
      ["자동 경로 사용", "config.toml 직접 선택"],
      { title: file() },
    );
    if (!opt) return;
    const f = opt === "자동 경로 사용" ? undefined : await pickFile("toml");
    if (!f && opt !== "자동 경로 사용") return;
    if (f && path.basename(f) !== "config.toml")
      throw Error("config.toml 파일을 선택하세요.");
    await state.update("configFile", f);
  });
  cmd("switch", async () => {
    if (!vscode.extensions.getExtension("openai.chatgpt"))
      throw Error("먼저 OpenAI Codex 확장을 설치하세요.");
    if (
      vscode.env.remoteName ||
      vscode.workspace
        .getConfiguration("chatgpt")
        .get("runCodexInWindowsSubsystemForLinux", false)
    )
      throw Error(
        "로컬 VS Code 창에서 실행하세요. WSL 및 원격 환경은 지원하지 않습니다.",
      );
    const f = file();
    const orig = core.read(f);
    const active = core.parse(orig).model_provider === core.provider;
    let p;
    try {
      p = profile();
    } catch (e) {
      if (!active) throw e;
    }
    const option = await w.showQuickPick(
      [
        {
          label: "OpenAI",
          description: active ? "이전 설정 복원" : "현재 설정",
          key: "openai",
        },
        {
          label: p?.name || "사용자 지정 공급자 등록",
          description: p?.model || "연결 JSON 선택",
          key: "gateway",
        },
        {
          label: "$(file) 설정 경로 확인 및 변경",
          description: f,
          key: "path",
        },
      ],
      { title: "Codex 공급자 전환", placeHolder: f },
    );
    if (!option) return;
    if (option.key === "path") {
      running = false;
      return commands.executeCommand("cps.config");
    }
    if ((option.key === "gateway") === active) {
      w.showInformationMessage("이미 선택한 공급자입니다.");
      return;
    }
    if (!active) {
      p = p || (await configure());
      if (!p) return;
    }
    if (
      vscode.workspace.textDocuments.some(
        (d) => d.uri.fsPath === f && d.isDirty,
      )
    )
      throw Error("열려 있는 config.toml을 먼저 저장하세요.");
    const output = core.change(orig, active ? null : p);
    const detail =
      (active
        ? "이전에 사용한 OpenAI 설정을 복원합니다."
        : p.url +
          "\n새 대화의 요청과 포함된 파일 내용이 이 서버로 전달됩니다.") +
      "\n\n" +
      f +
      "\n이 설정을 공유하는 다른 앱과 창에도 적용될 수 있습니다. 실행 중인 작업을 마친 뒤 전환하세요.";
    if (
      (await w.showWarningMessage(
        (active ? "OpenAI" : p.name) + "로 전환할까요?",
        { modal: true, detail },
        "전환 후 창 다시 로드",
      )) !== "전환 후 창 다시 로드"
    )
      return;
    if (!active) {
      await core.catalog(p);
      trust(p);
    }
    core.commit(f, orig, output);
    await commands.executeCommand("workbench.action.reloadWindow");
  });
}
module.exports = { activate };
