# Codex Provider Switcher

VS Code 상태 표시줄에서 OpenAI와 연구실의 Codex 호환 모델을 전환합니다. 이전 모델, 추론 수준, 서비스 등급은 OpenAI로 돌아갈 때 복원합니다.

[최신 VSIX 다운로드](https://github.com/z8086486/codex-provider-switcher/releases/latest/download/codex-provider-switcher.vsix) · [릴리스 및 체크섬](https://github.com/z8086486/codex-provider-switcher/releases/latest)

## 설치

macOS, Windows, Linux에서 같은 VSIX를 사용합니다. 로컬 VS Code 1.95 이상과 [OpenAI Codex 확장](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt)이 필요합니다. AccountDock은 선택 사항입니다.

1. VS Code 확장 보기에서 **… → Install from VSIX…** 를 선택하고 다운로드한 파일을 엽니다.
2. 하단 **Codex · OpenAI** 를 클릭하고 **사용자 지정 공급자 등록**을 선택합니다. 관리자가 전달한 연결 JSON을 열고 주소와 인증서를 확인합니다. 공급자가 포함된 연구실 설치본은 이 단계를 건너뜁니다.
3. 작업을 저장하고 **전환 후 창 다시 로드**를 선택합니다. 새 Codex 채팅에서 모델을 확인합니다.
4. 돌아올 때는 같은 버튼에서 **OpenAI**를 선택합니다.

명령 팔레트에서도 **Codex: Switch Provider**를 실행할 수 있습니다. **Codex: Test Provider Connection**은 서버의 모델 목록을 확인합니다.

## 설정과 데이터

- 현재 창의 CODEX_HOME을 우선 사용합니다. 기본값은 macOS·Linux의 ~/.codex/config.toml, Windows의 %USERPROFILE%\\.codex\\config.toml입니다. **Codex: Choose Provider Config File**에서 경로를 바꿀 수 있습니다. Codex 설정에서 연 파일과 일치해야 합니다.
- 선택한 사용자 설정을 공유하는 다른 창과 앱에도 영향을 줄 수 있습니다. 변경 직전 파일을 같은 폴더의 config.toml.cps-backup에 보관합니다. 충돌하거나 다른 사용자 지정 공급자가 활성화돼 있으면 전환을 중단합니다.
- 모델 요청에는 대화와 선택된 코드가 포함될 수 있습니다. 신뢰하는 서버만 등록하세요. 전환해도 기존 대화가 자동으로 이전되지 않습니다.
- 기본 지원 범위는 인증 키 없이 HTTPS Responses API와 /catalog 모델 목록을 제공하는 게이트웨이입니다. SSH 원격 창과 WSL은 지원하지 않습니다. 선택한 공급자의 도구 지원 범위는 다를 수 있습니다.

## 연결 파일 예시

관리자는 아래 구조의 JSON을 별도로 전달합니다. 실제 접속 정보는 이 저장소에 포함하지 않습니다.

```json
{
  "name": "Research Gateway",
  "url": "https://gateway.example.org/v1",
  "model": "research-model"
}
```

자체 서명 서버에는 certificate 필드로 PEM 형식의 공개 서버 인증서를 추가합니다. 개인 키는 넣지 마세요. 인증서 오류가 계속되면 VS Code를 완전히 종료하고 CODEX_CA_CERTIFICATE가 해당 PEM 경로로 설정된 환경에서 실행하세요.
