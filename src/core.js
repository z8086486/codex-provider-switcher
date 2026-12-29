const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  crypto = require("node:crypto"),
  https = require("node:https"),
  assert = require("node:assert/strict");
const { parse, stringify } = require("smol-toml");
const provider = "cps_gateway",
  prefix = "# cps.saved: ",
  keys = [
    "model",
    "model_provider",
    "model_reasoning_effort",
    "service_tier",
    "model_catalog_json",
    "web_search",
  ];
function target(override, env = process.env, home = os.homedir()) {
  return (
    override ||
    path.join(env.CODEX_HOME || path.join(home, ".codex"), "config.toml")
  );
}
function validate(p) {
  if (
    !p ||
    typeof p.name !== "string" ||
    !p.name.trim() ||
    p.name.length > 64 ||
    /[\x00-\x1f$]/.test(p.name) ||
    !/^[a-zA-Z0-9_./:-]{1,120}$/.test(p.model || "")
  )
    throw Error("공급자 이름과 모델 ID를 확인하세요.");
  const u = new URL(p.url);
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash)
    throw Error("인증 정보가 없는 HTTPS 기본 URL이 필요합니다.");
  if (p.certificate) {
    const cert = new crypto.X509Certificate(p.certificate);
    if (
      cert.ca ||
      cert.toString().trim() !== p.certificate.trim().replaceAll("\r", "") ||
      Date.parse(cert.validTo) <= Date.now()
    )
      throw Error("유효한 서버 공개 인증서 한 개만 사용할 수 있습니다.");
  }
  return {
    name: p.name,
    model: p.model,
    url: u.href.replace(/\/$/, ""),
    certificate: p.certificate || "",
  };
}
function catalog(p) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      p.url + "/catalog",
      { ca: p.certificate || undefined, agent: false },
      (res) => {
        let data = "";
        res.on("data", (part) => {
          data += part;
          if (data.length > 2000000) req.destroy(Error("모델 목록 크기 초과"));
        });
        res.on("error", reject);
        res.on("end", () => {
          try {
            if (
              res.statusCode !== 200 ||
              !JSON.parse(data).models?.some((m) => m.slug === p.model)
            )
              throw Error();
            resolve(JSON.parse(data).models.find((m) => m.slug === p.model));
          } catch {
            reject(Error("Codex 모델 목록에서 지정된 모델을 찾지 못했습니다."));
          }
        });
      },
    );
    req.setTimeout(8000, () => req.destroy(Error("연결 시간 초과")));
    req.on("error", reject);
  });
}
function change(input, p, catalogFile, effort = "none") {
  const before = parse(input),
    active = before.model_provider === provider;
  if (!active && (before.model_provider || "openai") !== "openai")
    throw Error(
      "다른 사용자 지정 공급자가 이미 활성화되어 있습니다. 설정을 확인하세요.",
    );
  if (active === !!p) throw Error("이미 선택한 공급자입니다.");
  if (p && (before.model_providers?.[provider] || input.includes(prefix)))
    throw Error("기존 전환 설정과 충돌합니다.");
  const nl = input.includes("\r\n") ? "\r\n" : "\n";
  const lines = input.split(nl);
  const header = lines.findIndex((l) => /^\s*\[/.test(l));
  const top = lines.slice(0, header < 0 ? lines.length : header);
  let rest = lines.slice(top.length);
  const match = (l) => l.match(/^\s*([a-z_]+)\s*=/)?.[1];
  const keep = (l) => !keys.includes(match(l));
  const expected = structuredClone({ ...before });
  for (const k of keys) delete expected[k];
  const section = "[model_providers." + provider + "]";
  let result;
  if (p) {
    const settings = {
      model_provider: provider,
      model: p.model,
      model_reasoning_effort: effort,
      web_search: "disabled",
    };
    if (catalogFile) settings.model_catalog_json = catalogFile;
    const spec = {
      name: p.name,
      base_url: p.url,
      ...(!catalogFile ? { model_catalog_url: p.url + "/catalog" } : {}),
      wire_api: "responses",
      requires_openai_auth: false,
      supports_websockets: false,
    };
    Object.assign(expected, settings);
    expected.model_providers = {
      ...expected.model_providers,
      [provider]: spec,
    };
    result = [
      ...stringify(settings).trim().split("\n"),
      ...top.map((l) => (keep(l) ? l : prefix + l)),
      ...rest,
      section,
      ...stringify(spec).trim().split("\n"),
      "",
    ].join(nl);
  } else {
    const start = rest.indexOf(section);
    if (start < 0) throw Error("전환 설정을 찾을 수 없습니다.");
    const following = rest.findIndex((l, i) => i > start && /^\s*\[/.test(l));
    const saved = top
      .filter((l) => l.startsWith(prefix))
      .map((l) => l.slice(prefix.length));
    if (saved.some(keep)) throw Error("복원할 설정이 변경되었습니다.");
    Object.assign(expected, parse(saved.join(nl)));
    delete expected.model_providers[provider];
    if (!Object.keys(expected.model_providers).length)
      delete expected.model_providers;
    result = [
      ...top
        .filter(keep)
        .map((l) => (l.startsWith(prefix) ? l.slice(prefix.length) : l)),
      ...rest.slice(0, start),
      ...(following < 0 ? [] : rest.slice(following)),
    ].join(nl);
  }
  try {
    assert.deepStrictEqual(
      structuredClone({ ...parse(result) }),
      structuredClone(expected),
    );
  } catch {
    throw Error("다른 TOML 설정에 영향을 줄 수 있어 변경을 중단했습니다.");
  }
  return result;
}
function read(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}
function commit(file, original, output) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink())
    throw Error("심볼릭 링크의 실제 설정 파일을 선택하세요.");
  const tmp = file + "." + crypto.randomUUID();
  try {
    fs.writeFileSync(tmp, output, { flag: "wx", mode: 0o600 });
    if (read(file) !== original)
      throw Error("설정 파일이 변경됐습니다. 다시 시도하세요.");
    fs.writeFileSync(file + ".cps-backup", original, {
      mode: 0o600,
      flag: "w",
    });
    fs.renameSync(tmp, file);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}
module.exports = {
  target,
  provider,
  validate,
  catalog,
  change,
  commit,
  read,
  parse,
};
