// 原稿作法のチェック。仕様書 16章。vscode に依存しない
// 応募原稿でよく指摘される書き方の決まりを見つける。直すかどうかは書き手が決める

export type StyleRule = "ellipsis" | "spaceAfterMark" | "periodBeforeBracket" | "indent" | "halfWidth";

export const STYLE_RULES: { id: StyleRule; label: string }[] = [
  { id: "ellipsis", label: "「…」「―」が偶数個になっていない" },
  { id: "spaceAfterMark", label: "「！」「？」の後に全角スペースがない" },
  { id: "periodBeforeBracket", label: "閉じ括弧の直前の「。」" },
  { id: "indent", label: "段落の頭の一字下げ漏れ" },
  { id: "halfWidth", label: "半角の「!」「?」「...」" },
];

export interface StyleIssue {
  rule: StyleRule;
  /** 0始まりの行 */
  line: number;
  /** 行の中の位置（start〜end） */
  start: number;
  end: number;
  message: string;
  /** 直すときに置き換える文字列（直し方が一つに決まるときだけ） */
  fix?: string;
}

/** 「！」「？」の後に続いてよいもの（閉じ括弧・全角スペース） */
const AFTER_MARK_OK = new Set([..."」』）〉》】〕”’)　！？!?"]);
/** 段落の頭が一字下げでなくてよいもの（会話文などの括弧・ダッシュ・三点リーダー） */
const INDENT_FREE = new Set([..."「『（〈《【〔“‘(―—…"]);
/** シーンの区切りとして一行だけで置く記号 */
const SEPARATOR = /^[\s　]*[＊*◇◆□■◎☆★○●◯♢♦※・]+(?:[\s　]*[＊*◇◆□■◎☆★○●◯♢♦※・]+)*[\s　]*$/;

/** 「（了）」「＜完＞」「終」のような、原稿の終わりの印だけの行 */
export function isEndMarkLine(line: string): boolean {
  return /^[\s\u3000]*[（(〈＜<《【［\[「『〔]?[了完終][）)〉＞>》】］\]」』〕]?[\s\u3000]*$/.test(line);
}

export function isSeparatorLine(line: string): boolean {
  return SEPARATOR.test(line);
}

export function checkStyle(text: string, enabled: ReadonlySet<StyleRule>): StyleIssue[] {
  const issues: StyleIssue[] = [];
  const lines = text.split(/\r\n|\r|\n/);
  lines.forEach((line, n) => {
    if (enabled.has("ellipsis")) {
      for (const m of line.matchAll(/…+|―+|—+/g)) {
        if (m[0].length % 2 === 1) {
          const c = m[0][0];
          issues.push({
            rule: "ellipsis",
            line: n,
            start: m.index!,
            end: m.index! + m[0].length,
            message: `「${c}」は2つ続けて「${c}${c}」のように偶数個で書くのが一般的です`,
            fix: c.repeat(m[0].length + 1),
          });
        }
      }
    }
    if (enabled.has("spaceAfterMark")) {
      for (const m of line.matchAll(/[！？]+/g)) {
        const end = m.index! + m[0].length;
        if (end >= line.length || AFTER_MARK_OK.has(line[end])) continue;
        issues.push({
          rule: "spaceAfterMark",
          line: n,
          start: m.index!,
          end,
          message: `「${m[0]}」の後には全角スペースを入れるのが一般的です`,
          fix: `${m[0]}　`,
        });
      }
    }
    if (enabled.has("periodBeforeBracket")) {
      for (const m of line.matchAll(/。(?=[」』])/g)) {
        issues.push({
          rule: "periodBeforeBracket",
          line: n,
          start: m.index!,
          end: m.index! + 1,
          message: "閉じ括弧の直前の「。」は付けないのが一般的です",
          fix: "",
        });
      }
    }
    if (enabled.has("indent")) {
      const first = line[0];
      if (line.trim() !== "" && first !== "　" && !INDENT_FREE.has(first) && !isSeparatorLine(line) && !isEndMarkLine(line)) {
        issues.push({
          rule: "indent",
          line: n,
          start: 0,
          end: Math.min(1, line.length),
          message: "段落の頭は一字下げ（全角スペース）にするのが一般的です",
          fix: first === " " ? "　" : `　${first}`,
        });
      }
    }
    if (enabled.has("halfWidth")) {
      for (const m of line.matchAll(/\.{2,}|[!?]+/g)) {
        const s = m[0];
        const isDots = s[0] === ".";
        issues.push({
          rule: "halfWidth",
          line: n,
          start: m.index!,
          end: m.index! + s.length,
          message: isDots ? `半角の「${s}」は「……」と書くのが一般的です` : `半角の「${s}」は全角で書くのが一般的です`,
          fix: isDots ? "……" : s.replace(/!/g, "！").replace(/\?/g, "？"),
        });
      }
    }
  });
  return issues;
}
