// 応募規定との比較（仕様書 10.6）。vscode に依存しない
import { formatGenko, formatNumber, GENKO_LINES } from "./count";

export type RuleStatus = "ok" | "near" | "over" | "under";

export interface RuleResult {
  status: RuleStatus;
  /** 棒グラフの長さ（0〜1） */
  ratio: number;
  /** 例：「あと12枚」「上限を3枚超過」「下限まであと8枚」 */
  message: string;
}

/** 上限の何割を超えたら注意にするか */
const NEAR = 0.95;

function judge(
  value: number,
  min: number | undefined,
  max: number | undefined,
  fmt: (n: number) => string
): RuleResult {
  const scale = max ?? (min !== undefined ? min * 1.25 : value);
  const ratio = scale > 0 ? Math.min(1, value / scale) : 0;
  if (max !== undefined && value > max) {
    return { status: "over", ratio, message: `上限を${fmt(value - max)}超過` };
  }
  if (min !== undefined && value < min) {
    return { status: "under", ratio, message: `下限まであと${fmt(min - value)}` };
  }
  if (max !== undefined && value > max * NEAR) {
    return { status: "near", ratio, message: `上限まであと${fmt(max - value)}` };
  }
  return { status: "ok", ratio, message: "規定内" };
}

/** 枚数の規定（400字詰換算）。genkoLines は原稿用紙換算の行数 */
export function judgePages(genkoLines: number, minPages?: number, maxPages?: number): RuleResult {
  const minLines = minPages !== undefined ? minPages * GENKO_LINES : undefined;
  const maxLines = maxPages !== undefined ? maxPages * GENKO_LINES : undefined;
  return judge(genkoLines, minLines, maxLines, (n) => formatGenko(n).replace(/^0枚/, "").replace(/(\d+枚)0行$/, "$1"));
}

export interface CharsRuleResult extends RuleResult {
  /** スペースを含める数で比べたときに、規定を外れるか（含めない数では規定内のときだけ） */
  withSpacesWarning?: string;
}

/** 文字数の規定。スペースを含めない数で比べ、含める数で外れる場合は注意を足す */
export function judgeChars(chars: number, charsWithSpaces: number, minChars?: number, maxChars?: number): CharsRuleResult {
  const fmt = (n: number) => `${formatNumber(n)}字`;
  const result: CharsRuleResult = judge(chars, minChars, maxChars, fmt);
  if (result.status === "ok" || result.status === "near") {
    if (maxChars !== undefined && charsWithSpaces > maxChars) {
      result.withSpacesWarning = `スペースを含めると上限を${fmt(charsWithSpaces - maxChars)}超えます`;
      result.status = "near";
    }
  }
  return result;
}

/** 規定の範囲の表示。例：「70〜250枚」「〜21,000字」 */
export function rangeText(min: number | undefined, max: number | undefined, unit: string): string {
  const f = (n: number) => formatNumber(n);
  if (min !== undefined && max !== undefined) return `${f(min)}〜${f(max)}${unit}`;
  if (max !== undefined) return `${f(max)}${unit}以内`;
  if (min !== undefined) return `${f(min)}${unit}以上`;
  return "";
}

export interface RuleSet {
  minPages?: number;
  maxPages?: number;
  minChars?: number;
  maxChars?: number;
}

export function hasRules(r: RuleSet): boolean {
  return [r.minPages, r.maxPages, r.minChars, r.maxChars].some((v) => v !== undefined);
}

export interface RuleSummary {
  /** いちばん悪い状態 */
  status: RuleStatus;
  /** ステータスバー用の短い文（いちばん悪い規定のもの） */
  message: string;
  /** 規定ごとの説明（ツールチップ用） */
  lines: string[];
}

const RANK: Record<RuleStatus, number> = { ok: 0, near: 1, under: 2, over: 2 };

/** 枚数・文字数の規定をまとめて判定する（ステータスバー用） */
export function summarizeRules(
  m: { genkoLines: number; chars: number; charsWithSpaces: number },
  r: RuleSet
): RuleSummary | undefined {
  const results: { label: string; value: string; range: string; res: CharsRuleResult }[] = [];
  if (r.minPages !== undefined || r.maxPages !== undefined) {
    results.push({
      label: "枚数",
      value: formatGenko(m.genkoLines),
      range: rangeText(r.minPages, r.maxPages, "枚"),
      res: judgePages(m.genkoLines, r.minPages, r.maxPages),
    });
  }
  if (r.minChars !== undefined || r.maxChars !== undefined) {
    results.push({
      label: "文字数",
      value: `${formatNumber(m.chars)}字`,
      range: rangeText(r.minChars, r.maxChars, "字"),
      res: judgeChars(m.chars, m.charsWithSpaces, r.minChars, r.maxChars),
    });
  }
  if (results.length === 0) return undefined;
  const worst = results.reduce((a, b) => (RANK[b.res.status] > RANK[a.res.status] ? b : a));
  const status = worst.res.status;
  const message =
    status === "ok"
      ? "規定内"
      : `${worst.label}：${worst.res.withSpacesWarning && worst.res.message === "規定内" ? worst.res.withSpacesWarning : worst.res.message}`;
  const lines = results.map(
    (x) => `${x.label} ${x.value} ／ ${x.range}：${x.res.message}${x.res.withSpacesWarning ? `（${x.res.withSpacesWarning}）` : ""}`
  );
  return { status, message, lines };
}
