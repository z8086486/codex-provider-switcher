# Codex Provider Switcher

VS Code 상태 표시줄에서 OpenAI와 연구실의 Codex 호환 모델을 전환합니다. 이전 모델, 추론 수준, 서비스 등급은 OpenAI로 돌아갈 때 복원합니다.

[최신 VSIX 다운로드](https://github.com/z8086486/codex-provider-switcher/releases/latest/download/codex-provider-switcher.vsix) · [릴리스 및 체크섬](https://github.com/z8086486/codex-provider-switcher/releases/latest)

## 설치

macOS, Windows, Linux에서 같은 VSIX를 사용합니다. 로컬 VS Code 1.95 이상과 [OpenAI Codex 확장](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt)이 필요합니다. AccountDock은 선택 사항입니다.

1. VS Code 확장 보기에서 **… → Install from VSIX…** 를 선택하고 다운로드한 파일을 엽니다.
2. 하단 **Codex · OpenAI** 를 클릭하고 **사용자 지정 공급자 등록**을 선택합니다. 관리자가 전달한 연결 JSON을 열고 주소와 인증서를 확인합니다. 공급자가 포함된 연구실 설치본은 이 단계를 건너뜁니다.
3. 작업을 저장하고 **전환 후 창 다시 로드**를 선택합니다. 기존 대화 이어가기 또는 새 Codex 대화를 선택합니다.
4. 돌아올 때는 같은 버튼에서 **OpenAI**를 선택합니다.

명령 팔레트에서도 **Codex: Switch Provider**를 실행할 수 있습니다. **Codex: Test Provider Connection**은 모델 목록을 조회하고 고정된 테스트 문구로 실제 응답과 모델 ID를 확인합니다. 전환 시에도 같은 검사를 실행합니다. 작업 폴더의 파일이나 대화 내용은 이 검사에 포함하지 않습니다.

## 기존 대화 이어가기

하단 Codex 버튼 → **기존 대화 이어가기** → 현재 폴더에서 대화 선택 → **분기하고 열기**. 명령 팔레트의 `Codex: Continue Existing Conversation`으로도 실행할 수 있습니다.

Codex는 같은 대화 ID에서 공급자를 바꿀 수 없습니다. 공급자가 다르면 공식 `thread/fork`로 저장된 대화 맥락을 이어받으며, 원본은 그대로 남습니다. 같은 공급자면 선택한 대화를 그대로 엽니다. 진행 중인 응답이 끝난 후 실행하세요. 다음 요청에는 이전 대화와 코드가 포함될 수 있습니다. 폴더가 없으면 현재 계정의 전체 로컬 대화를 표시합니다. 여러 폴더를 연 경우 해당 폴더들을 함께 검색하며 **모든 프로젝트에서 찾기**로 범위를 넓힐 수 있습니다. 분기에는 원본 대화의 작업 폴더를 사용합니다.

## 전환 확인

하단 버튼 → **공급자와 최근 대화 확인**에서 설정, 서버 응답 점검, 이 폴더의 최근 VS Code 대화 기록을 확인하세요. 기존 대화는 **기존 대화 이어가기**로 전환하세요.

- **새 대화 미확인**은 최근 기록이 없거나 전환 전 기록만 있는 상태입니다.
- **최근 기록 불일치**는 최근 대화의 모델 또는 공급자가 설정과 다른 상태입니다. 기존 대화를 이어가면 이전 모델을 사용할 수 있습니다.
- **최근 기록 일치**는 해당 폴더에서 최근 사용한 모델과 공급자가 설정과 같은 상태입니다. 여러 창이나 계정에서 같은 폴더를 열었다면 현재 탭과 다를 수 있습니다.

상태 표시는 Codex 로컬 SQLite에서 공급자, 모델, 시각만 읽습니다. 단일 폴더와 호환되는 Codex DB 및 VS Code의 내장 node:sqlite가 필요합니다. 서버 응답 점검은 별도 요청이며 현재 탭을 검증하지 않습니다. 사용자 지정 공급자 전환 시 선택한 모델 하나의 카탈로그를 확장 저장소에 저장해 사용합니다. 삭제 전 OpenAI로 먼저 복원하세요.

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
