const vscode = require("vscode");
const path = require("node:path"),
  fs = require("node:fs"),
  crypto = require("node:crypto");
const core = require("./core");
const { window: w, commands } = vscode;
const { status, recent, probe } = require("./status");
function activate(ctx) {
  const state = ctx.globalState;
  const original = core.target(
    ctx.workspaceState.get("configFile") || state.get("configFile"),
  );
  const { windowConfig, claimWindow } = require("./window");
  const binding = claimWindow(ctx.workspaceState, vscode.env.sessionId);
  const win = windowConfig(
    ctx.globalStorageUri.fsPath,
    binding,
    original,
    process.env.CODEX_SQLITE_HOME,
    vscode.workspace.workspaceFile?.toString() ||
      vscode.workspace.workspaceFolders?.[0]?.uri.toString(),
  );
  let local;
  try {
    local = win.load(process.env);
  } catch (e) {
    win.disable();
    w.showErrorMessage("창 전용 설정을 적용하지 못했습니다. " + e.message);
  }
  const file = () => (local ? win.file : original);
  const pendingKey = "pending." + win.key;
  const bundled = path.join(__dirname, "provider.local.json");
  const profile = () => {
    const v =
      local || state.get("profile") || JSON.parse(core.read(bundled) || "null");
    return v && core.validate(v);
  };
  const bar = w.createStatusBarItem(vscode.StatusBarAlignment.Left, 30);
  bar.command = "cps.switch";
  ctx.subscriptions.push(bar);
  let health = "미확인",
    signature,
    warning,
    version = 0;
  const checkpointKey = () => "switch." + win.key;
  const newChat = () => commands.executeCommand("chatgpt.newChat");
  const diagnose = async (p) => {
    const check = ++version;
    health = "점검 중";
    try {
      await core.catalog(p);
      await probe(p);
      if (check === version) health = "정상";
    } catch (e) {
      if (check === version) health = "실패";
      throw e;
    } finally {
      if (check === version) update();
    }
  };
  let snapshot;
  function update() {
    try {
      const f = file(),
        raw = core.read(f),
        conf = core.parse(raw);
      const sig = JSON.stringify([
        f,
        conf.model_provider,
        conf.model,
        conf.model_providers?.[core.provider]?.base_url,
      ]);
      const last = state.get(checkpointKey());
      const checkpoint = last?.sig === sig ? last.ts : 0;
      if (sig !== signature) {
        signature = sig;
        health = "미확인";
        version++;
        if (conf.model_provider === core.provider) {
          const p = profile();
          if (
            p &&
            p.model === conf.model &&
            p.url === conf.model_providers?.[core.provider]?.base_url
          ) {
            void diagnose(p).catch((e) =>
              w.showWarningMessage("공급자 점검 실패 · " + e.message),
            );
          } else health = "실패";
        }
      }
      const folders = vscode.workspace.workspaceFolders || [];
      const record = recent(
        f,
        folders.length === 1 ? folders[0].uri.fsPath : null,
        win.sql,
        local ? win.home : undefined,
      );
      const view = status(conf, record, checkpoint, health);
      if (local && process.env.CODEX_HOME !== win.home)
        throw Error("창 전용 설정 변경 감지");
      const reverted = last && last.sig !== sig && last.ts > Date.now() - 60000;
      const alert = reverted
        ? "전환 후 설정 변경 감지"
        : view.warning
          ? view.tag
          : "";
      bar.text =
        (alert ? "$(warning) " : "$(arrow-swap) ") +
        (reverted
          ? "Codex · " + alert
          : view.text
              .replace("Codex 설정", "Codex · 현재 창")
              .replaceAll("$", ""));
      bar.backgroundColor = alert
        ? new vscode.ThemeColor("statusBarItem.warningBackground")
        : undefined;
      snapshot = view;
      bar.tooltip = view.details.join("\n");
      if (alert && warning !== alert)
        void w
          .showWarningMessage(
            alert + " · " + view.details.slice(0, 2).join(" / "),
            "기존 대화 이어가기",
            "상태 확인",
          )
          .then((x) =>
            x === "기존 대화 이어가기"
              ? commands.executeCommand("cps.continue")
              : x
                ? commands.executeCommand("cps.status")
                : undefined,
          );
      warning = alert;
    } catch {
      bar.text = "$(warning) Codex · 설정 확인 필요";
      snapshot = null;
      bar.tooltip = "설정을 읽을 수 없습니다. 설정 경로를 확인하세요.";
    }
    bar.show();
  }
  update();
  const timer = setInterval(() => {
    if (w.state.focused) update();
  }, 4000);
  ctx.subscriptions.push(
    { dispose: () => clearInterval(timer) },
    w.onDidChangeWindowState((e) => {
      if (e.focused) update();
    }),
  );
  const pending = state.get(pendingKey);
  if (pending && pending.file === file()) {
    void state.update(pendingKey, undefined);
    if (Date.now() - pending.ts < 120000 && signature === pending.sig) {
      void commands.executeCommand("chatgpt.openSidebar");
      void w
        .showInformationMessage(
          "기존 대화는 원래 공급자를 유지합니다. 대화 내용을 이어받아 선택한 모델로 분기할 수 있습니다.",
          "기존 대화 이어가기",
          "상태 확인",
        )
        .then((x) =>
          x === "기존 대화 이어가기"
            ? commands.executeCommand("cps.continue")
            : x
              ? commands.executeCommand("cps.status")
              : undefined,
        );
    }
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

    await state.update("profile", p);
    return p;
  }
  cmd("import", async () => {
    if (local) throw Error("기본 공급자로 돌아간 후 연결 파일을 등록하세요.");
    if (await configure())
      w.showInformationMessage(
        "등록했습니다. 하단 Codex 버튼에서 공급자를 선택하세요.",
      );
  });
  const previews = new Map();
  ctx.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider("cps-preview", {
      provideTextDocumentContent: (uri) => previews.get(uri.path) || "",
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      if (doc.uri.scheme === "cps-preview") previews.delete(doc.uri.path);
    }),
  );
  async function continueChat() {
    const ext = vscode.extensions.getExtension("openai.chatgpt");
    if (!ext) throw Error("이 창에서 OpenAI Codex 확장을 활성화하세요.");
    if (vscode.env.remoteName)
      throw Error(
        "원격 창(" +
          vscode.env.remoteName +
          ")입니다. 로컬 VS Code 창에서 기존 대화 이어가기를 실행하세요.",
      );
    if (
      process.platform === "win32" &&
      vscode.workspace
        .getConfiguration("chatgpt")
        .get("runCodexInWindowsSubsystemForLinux", false)
    )
      throw Error("WSL에 저장된 대화는 지원하지 않습니다.");
    const { binary, session, fork, localFolders } = require("./continue");
    const folders = localFolders(vscode.workspace.workspaceFolders);
    const f = file(),
      raw = core.read(f),
      conf = core.parse(raw),
      target = conf.model_provider || "openai";
    if (!["openai", core.provider].includes(target))
      throw Error("지원하지 않는 공급자입니다.");
    const p = target === core.provider ? profile() : null;
    if (
      target === core.provider &&
      (!p ||
        p.url !== conf.model_providers?.[target]?.base_url ||
        p.model !== conf.model)
    )
      throw Error("등록한 공급자와 현재 설정이 다릅니다.");
    const exe = binary(ext.extensionPath),
      run = (fn, cwd = require("node:os").homedir()) =>
        session(exe, path.dirname(f), cwd, fn);
    const label = p?.name || "OpenAI";
    let scoped = folders.length > 0,
      cursor = null,
      choice;
    do {
      const page = await session(
        exe,
        path.dirname(original),
        require("node:os").homedir(),
        (call) =>
          call("thread/list", {
            ...(scoped ? { cwd: folders } : {}),
            currentAccountOnly: true,
            modelProviders: [],
            sourceKinds: ["vscode"],
            sortKey: "updated_at",
            limit: 100,
            cursor,
          }),
      );
      const items = page.data.map((t) => ({
        label: (t.name || t.preview || "제목 없음")
          .replace(/\s+/g, " ")
          .slice(0, 90),
        description:
          t.modelProvider +
          " · " +
          new Date(t.updatedAt * 1000).toLocaleString(),
        detail: t.cwd,
        thread: t,
      }));
      cursor = page.nextCursor;
      if (cursor) items.push({ label: "이전 대화 더 보기" });
      if (scoped)
        items.push({
          label: "$(folder-opened) 모든 프로젝트에서 찾기",
          all: true,
        });
      if (!items.length)
        throw Error(
          "현재 계정의 로컬 VS Code 대화를 찾지 못했습니다. Codex 설정 경로를 확인하세요.",
        );
      choice = await w.showQuickPick(items, {
        title:
          label +
          "에서 이어갈 대화 선택 · " +
          (scoped ? "현재 작업 영역" : "모든 프로젝트"),
        matchOnDetail: true,
        placeHolder: "원본을 보존하고 대화 내용을 이어받습니다.",
      });
      if (!choice) return;
      if (choice.all) {
        scoped = false;
        cursor = null;
      }
    } while (!choice.thread);
    const t = choice.thread;
    if (
      !t.cwd ||
      !path.isAbsolute(t.cwd) ||
      !fs.statSync(t.cwd, { throwIfNoEntry: false })?.isDirectory()
    )
      throw Error("원본 대화의 작업 폴더를 이 기기에서 찾을 수 없습니다.");
    let id = t.id;
    const modes = [
      {
        label: "핵심 맥락 요약",
        description: "긴 대화에 추천 · 기기에서 주요 문장 발췌",
        mode: "summary",
      },
      {
        label: "최근 메시지만",
        description: "질문·최종 답변 10 / 20 / 30개",
        mode: "recent",
      },
      {
        label: "전체 대화 복제",
        description: "긴 대화는 자동 압축으로 지연될 수 있습니다.",
        mode: "full",
      },
    ];
    if (t.modelProvider === target)
      modes.unshift({ label: "원본 그대로 열기", mode: "open" });
    const selected = await w.showQuickPick(modes, {
      title: label + " · 이어가기 방식",
      placeHolder: choice.label,
    });
    if (!selected) return;
    if (selected.mode !== "open") {
      let handoff;
      if (selected.mode !== "full") {
        let count;
        if (selected.mode === "recent") {
          const size = await w.showQuickPick(
            [10, 20, 30].map((n) => ({ label: "최근 " + n + "개", n })),
            { title: "질문과 최종 답변을 각각 한 개로 계산합니다." },
          );
          if (!size) return;
          count = size.n;
        }
        const { history, context } = require("./context");
        const messages = await w.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: "이전 대화에서 텍스트를 추리는 중",
            cancellable: true,
          },
          async (_, token) => {
            const result = await session(
              exe,
              path.dirname(original),
              require("node:os").homedir(),
              (call) =>
                history(call, t.id, count, () => token.isCancellationRequested),
            );
            if (!token.isCancellationRequested) return result;
          },
        );
        if (!messages) return;
        const text = context(messages, count);
        handoff = {
          cwd: t.cwd,
          text,
          name:
            "[" +
            (count ? "최근 " + messages.length + "개" : "요약") +
            "] " +
            choice.label.slice(0, 60),
        };
      }
      const action = handoff ? "새 대화 열기" : "분기하고 열기";
      const detail = [
        choice.label,
        (p?.url || "OpenAI") + " · " + (conf.model || "기본 모델"),
        handoff
          ? "텍스트 " +
            handoff.text.length +
            "자 · 이미지와 실행 로그 제외. 새 대화의 첫 요청부터 참고 자료로 전달되며 이전 말풍선은 표시되지 않습니다."
          : "이전 대화와 코드가 다음 요청부터 전달됩니다. 긴 대화는 압축이 오래 걸릴 수 있습니다.",
      ].join("\n");
      for (;;) {
        const answer = await w.showWarningMessage(
          label + " · " + selected.label,
          { modal: true, detail },
          action,
          ...(handoff ? ["전달 내용 미리보기"] : []),
        );
        if (answer === action) break;
        if (!answer) return;
        const uri = vscode.Uri.from({
          scheme: "cps-preview",
          path: "/" + crypto.randomUUID() + "/전달 내용.txt",
        });
        previews.set(uri.path, handoff.text);
        const doc = await vscode.workspace.openTextDocument(uri);
        await w.showTextDocument(doc, { preview: true });
        if (
          !(await w.showInformationMessage(
            "읽기 전용 미리보기 · 검토 후 전환을 계속하세요.",
            "전환 계속",
          ))
        )
          return;
      }
      if (p) {
        await probe(p);
      }
      if (file() !== f || core.read(f) !== raw)
        throw Error("설정이 변경되었습니다. 다시 선택하세요.");
      id = await run((call) => fork(call, t.id, conf, handoff), t.cwd);
      if (handoff)
        void w.showInformationMessage(
          "참고 내용을 준비했습니다. 새 대화에서 다음 질문을 입력하세요.",
        );
    }
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw Error("대화 ID 확인 실패");
    const uri = vscode.Uri.parse(
      `${vscode.env.uriScheme}://openai.chatgpt/local/${id}`,
    );
    if (!(await vscode.env.openExternal(uri)))
      throw Error("Codex 대화 목록에서 최근 대화를 열어 주세요.");
  }
  cmd("continue", continueChat);
  cmd("status", async () => {
    for (;;) {
      update();
      const v = snapshot;
      if (!v) throw Error("설정을 읽을 수 없습니다. 설정 경로를 확인하세요.");
      const rows = [
        {
          label: "$(server) " + v.name,
          description: v.model || "기본 모델",
          detail: v.custom ? "현재 창 전용 설정" : "기본 공급자 설정",
          key: "info",
        },
        ...(v.custom
          ? [
              {
                label: "$(pulse) 서버 응답",
                description: v.health,
                detail: "선택하면 테스트 요청으로 연결을 다시 확인합니다.",
                key: "retry",
              },
            ]
          : []),
        {
          label: "$(history) " + v.scope + " 최근 사용",
          description: v.usage,
          detail: v.note,
          key: "info",
        },
        { kind: vscode.QuickPickItemKind.Separator, label: "작업" },
        { label: "$(git-branch) 기존 대화 이어가기", key: "continue" },
        { label: "$(add) 새 Codex 대화", key: "new" },
        { label: "$(folder-opened) 설정 파일 위치 보기", key: "location" },
      ];
      const action = await w.showQuickPick(rows, {
        title: "Codex 공급자 상태 · " + v.tag,
        placeHolder: "최근 사용은 현재 탭과 다를 수 있습니다. Esc로 닫기",
      });
      if (!action) return;
      if (action.key === "continue") return continueChat();
      if (action.key === "new") return newChat();
      if (action.key === "location")
        return commands.executeCommand(
          "revealFileInOS",
          vscode.Uri.file(file()),
        );
      if (action.key === "retry") {
        const p = profile();
        if (!local || !p || p.model !== v.model)
          throw Error("현재 창의 공급자 설정을 확인하세요.");
        await w.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: "서버 응답 확인 중",
          },
          () => diagnose(p),
        );
      }
    }
  });
  cmd("test", async () => {
    const p = profile() || (await configure());
    if (p) {
      await core.catalog(p);
      await probe(p);
      w.showInformationMessage(
        p.name + " · " + p.model + " 모델 목록과 실제 응답 확인 완료",
      );
    }
  });
  cmd("config", async () => {
    if (local) throw Error("먼저 이 창에서 기본 설정으로 돌아가세요.");
    const opt = await w.showQuickPick(
      ["자동 경로 사용", "config.toml 직접 선택"],
      { title: file() },
    );
    if (!opt) return;
    const f = opt === "자동 경로 사용" ? undefined : await pickFile("toml");
    if (!f && opt !== "자동 경로 사용") return;
    if (f && path.basename(f) !== "config.toml")
      throw Error("config.toml 파일을 선택하세요.");
    await ctx.workspaceState.update("configFile", f || core.target());
    await commands.executeCommand("workbench.action.restartExtensionHost");
  });
  cmd("switch", async () => {
    if (!vscode.extensions.getExtension("openai.chatgpt"))
      throw Error("먼저 OpenAI Codex 확장을 설치하세요.");
    if (
      vscode.env.remoteName ||
      (process.platform === "win32" &&
        vscode.workspace
          .getConfiguration("chatgpt")
          .get("runCodexInWindowsSubsystemForLinux", false))
    )
      throw Error(
        "로컬 VS Code 창에서 실행하세요. WSL 및 원격 환경은 지원하지 않습니다.",
      );
    const f = file();
    const orig = core.read(f);
    const active = !!local;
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
          label: "$(pulse) 공급자와 최근 대화 확인",
          key: "status",
        },
        {
          label: "$(git-branch) 기존 대화 이어가기",
          description: "모델 변경 시 원본 보존 후 분기",
          key: "continue",
        },
        { label: "$(add) 새 Codex 대화", key: "new" },
        {
          label: active
            ? "$(folder-opened) 설정 파일 위치 보기"
            : "$(file) 설정 경로 확인 및 변경",
          key: "path",
        },
      ],
      {
        title: "현재 창의 Codex 공급자 전환",
        placeHolder: "공급자 또는 작업 선택",
      },
    );
    if (!option) return;
    if (option.key === "continue") return continueChat();
    if (option.key === "new") return newChat();
    if (option.key === "status") {
      running = false;
      return commands.executeCommand("cps.status");
    }
    if (option.key === "path") {
      if (active)
        return commands.executeCommand("revealFileInOS", vscode.Uri.file(f));
      running = false;
      return commands.executeCommand("cps.config");
    }
    if (!active && (core.parse(orig).model_provider || "openai") !== "openai")
      throw Error(
        "공용 설정에 다른 공급자가 지정되어 있습니다. 기본 설정을 확인하세요.",
      );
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

    const detail =
      (active
        ? "기본 Codex 설정으로 돌아갑니다."
        : p.url + "\n새 대화와 이어받은 내용이 이 서버로 전달될 수 있습니다.") +
      "\n이 창만 다시 로드합니다. 다른 창과 공용 설정 파일은 변경하지 않습니다. 진행 중인 작업을 먼저 마치세요.";
    if (
      !(await w.showWarningMessage(
        (active ? "OpenAI" : p.name) + " · 현재 창만 전환할까요?",
        { modal: true, detail },
        "현재 창 전환",
      ))
    )
      return;
    if (active) win.disable();
    else {
      const model = await core.catalog(p);
      await probe(p);
      win.enable(p, model);
    }
    const next = active ? original : win.file;
    const conf = core.parse(core.read(next));
    const marker = {
      file: next,
      ts: Date.now(),
      sig: JSON.stringify([
        next,
        conf.model_provider,
        conf.model,
        conf.model_providers?.[core.provider]?.base_url,
      ]),
    };
    await state.update(checkpointKey(), marker);
    await state.update(pendingKey, marker);
    await commands.executeCommand("workbench.action.closeAuxiliaryBar");
    if (!active)
      await ctx.workspaceState.update("nextWindow", {
        from: binding,
        at: Date.now(),
      });
    await commands.executeCommand("workbench.action.reloadWindow");
  });
}
module.exports = { activate };
