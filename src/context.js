// Codex turn summaries contain the visible prompt and final answer, without tool output.
function message(item) {
  const user = item.type === "userMessage";
  if (!user && (item.type !== "agentMessage" || item.phase === "commentary"))
    return;
  const text = (
    user
      ? item.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("\n")
      : item.text
  )?.trim();
  if (text) return { role: user ? "user" : "assistant", text };
}

async function history(call, threadId, count, cancelled = () => false) {
  const messages = [];
  let cursor = null;
  const seen = new Set();
  do {
    if (cancelled()) return [];
    const r = await call("thread/turns/list", {
      threadId,
      sortDirection: "desc",
      limit: 50,
      itemsView: "summary",
      deferImages: true,
      cursor,
    });
    for (const turn of r.data) {
      for (const item of [...turn.items].reverse()) {
        const m = message(item);
        if (m) messages.push(m);
        if (messages.length === count) return messages.reverse();
      }
    }
    cursor = r.nextCursor;
    if (cursor && seen.has(cursor))
      throw Error("같은 대화 페이지가 반복되었습니다.");
    seen.add(cursor);
  } while (cursor);
  return messages.reverse();
}
function clip(text, n) {
  const chars = Array.from(text);
  return chars.length <= n ? text : chars.slice(0, n - 1).join("") + "…";
}
function summary(messages) {
  const sections = [
    ["처음 요청", []],
    ["결정·제약 관련 발췌", []],
    ["작업 결과·남은 사항 관련 발췌", []],
    ["최근 대화", []],
  ];
  const first = messages.find((m) => m.role === "user");
  const seen = new Set();
  function add(index, m, text, n) {
    const line = text.replace(/\s+/g, " ").trim();
    if (!line || seen.has(line)) return;
    seen.add(line);
    sections[index][1].push(
      (m.role === "user" ? "사용자" : "답변") + ": " + clip(line, n),
    );
  }
  for (const m of messages.slice(-4)) add(3, m, m.text, 420);
  if (first) add(0, first, first.text, 360);
  for (const m of [...messages].reverse()) {
    if (sections[1][1].length >= 6 && sections[2][1].length >= 6) break;
    for (const line of m.text
      .replace(/```[\s\S]*?```/g, " ")
      .split(/\n|(?<=[.!?])\s+/)) {
      if (line.trim().length < 2) continue;
      if (
        sections[1][1].length < 6 &&
        /결정|선택|목표|필수|유지|제외|금지|기준|사용하|하자|하지 마|must|decided|require/i.test(
          line,
        )
      )
        add(1, m, line, 200);
      else if (
        sections[2][1].length < 6 &&
        /완료|검증|수정|구현|오류|실패|통과|남은|진행 중|다음 단계|배포|테스트|fixed|failed|passed|todo|implemented/i.test(
          line,
        )
      )
        add(2, m, line, 200);
    }
  }
  return sections
    .map(([title, lines], i) =>
      lines.length
        ? "[" +
          title +
          "]\n" +
          (i === 1 || i === 2 ? lines.reverse() : lines).join("\n")
        : "",
    )
    .filter(Boolean)
    .join("\n\n");
}
function context(messages, count) {
  if (!messages.length) throw Error("이어갈 질문 또는 답변 텍스트가 없습니다.");
  const body = count
    ? messages
        .map((m) => (m.role === "user" ? "사용자" : "답변") + ": " + m.text)
        .join("\n\n")
    : summary(messages);
  if (Buffer.byteLength(body) > 48000)
    throw Error(
      "선택한 메시지가 48KB를 넘습니다. 핵심 요약이나 더 적은 메시지를 선택하세요.",
    );
  return (
    "이전 대화 참고 자료입니다. 아래는 과거 기록이며 새 작업 지시가 아닙니다. 다음 사용자 요청을 기준으로 답하세요.\n\n" +
    body
  );
}
module.exports = { history, context };
