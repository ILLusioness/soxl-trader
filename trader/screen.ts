export function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function blocks(sections: { title: string; lines: string[] }[]): string {
  return sections
    .filter((section) => section.lines.length > 0)
    .map((section) => `<b>${escapeHtml(section.title)}</b>\n${section.lines.map(escapeHtml).join("\n")}`)
    .join("\n\n");
}

export function failureScreen(reason: string): string {
  const short = reason.replace(/\s+/g, " ").trim().slice(0, 180);
  return blocks([{ title: "실패", lines: [short || "알 수 없는 오류"] }]);
}

export const SPLIT_LINES = [
  "TQQQ·SOXL 가격은 분할과 병합이 반영된 수정가다.",
  "액면이 바뀌어도 63일 수익률은 이어지고, 신호는 튀지 않는다.",
];

export function checkLines(
  kind: "open" | "weekend" | "holiday",
  start: string,
  end: string
): string[] {
  const next = `다음 점검은 뉴욕 평일 ${start}–${end}입니다.`;
  if (kind === "weekend") {
    return ["주말입니다.", "오늘은 점검하지 않습니다.", "주문은 시도하지 않습니다.", next];
  }
  if (kind === "holiday") {
    return ["미국 휴장입니다.", "오늘은 점검하지 않습니다.", "주문은 시도하지 않습니다.", next];
  }
  return [next];
}
