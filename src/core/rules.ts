// 応募規定との比較。仕様書 10.6。vscode に依存しない
import { formatGenko, formatNumber, formatPages, GENKO_LINES } from "./count";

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

/** 400字詰換算の枚数の規定。genkoLines は原稿用紙換算の行数 */
export function judgePages(genkoLines: number, minPages?: number, maxPages?: number): RuleResult {
  const minLines = minPages !== undefined ? minPages * GENKO_LINES : undefined;
  const maxLines = maxPages !== undefined ? maxPages * GENKO_LINES : undefined;
  return judge(genkoLines, minLines, maxLines, (n) => formatGenko(n).replace(/^0枚/, "").replace(/(\d+枚)0行$/, "$1"));
}

/** 選んでいる書式の頁数の規定。lines はその書式で折り返した行数 */
export function judgeFormatPages(lines: number, linesPerPage: number, minPages?: number, maxPages?: number): RuleResult {
  const minLines = minPages !== undefined ? minPages * linesPerPage : undefined;
  const maxLines = maxPages !== undefined ? maxPages * linesPerPage : undefined;
  return judge(lines, minLines, maxLines, (n) => formatPages(n, linesPerPage).replace(/^0頁/, "").replace(/(\d+頁)0行$/, "$1"));
}

/** 書式の1行の文字数・1頁の行数 */
export interface Grid {
  chars: number;
  lines: number;
}

/** 枚数の規定を、規定の単位（400字詰換算の枚数／この書式の頁数）で判定する */
export function judgePageRule(
  m: { genkoLines: number; formatLines?: number },
  r: RuleSet,
  grid: Grid | undefined
): { value: string; range: string; label: string; res: RuleResult } | undefined {
  if (r.minPages === undefined && r.maxPages === undefined) return undefined;
  if (r.pageUnit === "format" && grid && m.formatLines !== undefined) {
    const lines = m.formatLines;
    return {
      label: "頁数",
      value: formatPages(lines, grid.lines),
      range: rangeText(r.minPages, r.maxPages, "頁"),
      res: judgeFormatPages(lines, grid.lines, r.minPages, r.maxPages),
    };
  }
  return {
    label: "枚数",
    value: formatGenko(m.genkoLines),
    range: rangeText(r.minPages, r.maxPages, "枚"),
    res: judgePages(m.genkoLines, r.minPages, r.maxPages),
  };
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
  /** 枚数の規定の単位。format：選んでいる書式の頁数／genko（省略時）：400字詰換算の枚数 */
  pageUnit?: "format" | "genko";
  /** 締切（YYYY-MM-DD、時刻があれば YYYY-MM-DDTHH:MM） */
  deadline?: string;
}

export function hasRules(r: RuleSet): boolean {
  return [r.minPages, r.maxPages, r.minChars, r.maxChars, r.deadline].some((v) => v !== undefined);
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
  m: { genkoLines: number; chars: number; charsWithSpaces: number; formatLines?: number },
  r: RuleSet,
  grid?: Grid
): RuleSummary | undefined {
  const results: { label: string; value: string; range: string; res: CharsRuleResult }[] = [];
  const pages = judgePageRule(m, r, grid);
  if (pages) results.push(pages);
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

export interface DeadlineInfo {
  /** 締切まであと何日か（当日は0、過ぎたら負。日付はカレンダーどおりに数える） */
  days: number;
  /** 例：「あと106日」「今日が締切」「締切を過ぎました」 */
  message: string;
  /** ok：まだ先／near：7日以内（当日を含む）／over：過ぎた */
  status: "ok" | "near" | "over";
  /** 例：「2027年3月31日（水）17:00」（時刻がなければ日付だけ） */
  dateText: string;
  /** 例：「3月31日（水）17:00」（ステータスバー用） */
  shortText: string;
  /** ステータスバーに出す文。例：「3月31日（水）17:00締切・あと6日」「今日 17:00締切」 */
  statusText: string;
}

/** 何日前から目立たせるか */
const DEADLINE_NEAR_DAYS = 7;
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

/** 締切（YYYY-MM-DD、時刻があれば YYYY-MM-DDTHH:MM）の判定。時刻がなければその日いっぱいを締切とする */
export function deadlineInfo(deadline: string | undefined, now: Date = new Date()): DeadlineInfo | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(deadline ?? "");
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (d.getMonth() !== Number(m[2]) - 1) return undefined;
  const hasTime = m[4] !== undefined;
  if (hasTime && (Number(m[4]) > 23 || Number(m[5]) > 59)) return undefined;
  const time = hasTime ? `${Number(m[4])}:${m[5]}` : "";
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((d.getTime() - today.getTime()) / 86400000);
  const end = hasTime
    ? new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(m[4]), Number(m[5]))
    : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  const passed = now.getTime() >= end.getTime();
  const message = passed ? "締切を過ぎました" : days > 0 ? `あと${days}日` : "今日が締切";
  const status = passed ? "over" : days <= DEADLINE_NEAR_DAYS ? "near" : "ok";
  const md = `${d.getMonth() + 1}月${d.getDate()}日（${WEEKDAYS[d.getDay()]}）`;
  const dateText = `${d.getFullYear()}年${md}${time}`;
  const shortText = `${md}${time}`;
  const statusText = passed
    ? `締切を過ぎました（${shortText}）`
    : days > 0
      ? `${shortText}締切・あと${days}日`
      : time
        ? `今日 ${time}締切`
        : "今日が締切";
  return { days, message, status, dateText, shortText, statusText };
}
