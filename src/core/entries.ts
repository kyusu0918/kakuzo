// 応募先（仕様書 10.4・14章）。vscode に依存しない
import type { Preset } from "./docx";
import type { RuleSet } from "./rules";

/** 字数×行数を自分で指定する書式 */
export interface GridFormat {
  chars: number;
  lines: number;
  /** 縦書き（A4横）なら true。省略時は縦書き */
  vertical?: boolean;
  font?: string;
  marginMm?: number;
}

/** 各賞が配布する Word ファイルを使う書式 */
export interface WordFormat {
  /** Word ファイルの絶対パス */
  wordFile: string;
}

export type EntryFormat = GridFormat | WordFormat;

/** 応募先。名前・書式・規定・説明を持つ */
export interface Entry {
  /** コンボに出す名前（利用者が付ける） */
  name: string;
  format: EntryFormat;
  /** 応募規定と締切（どれも省略できる） */
  rules?: RuleSet;
  /** 応募先を選んだときに出す説明 */
  description?: string;
}

export const DEFAULT_FONT = "ＭＳ 明朝";
export const DEFAULT_MARGIN_MM = 25;

/** 応募先が1つもないときに使う応募先 */
export const DEFAULT_ENTRY: Entry = {
  name: "汎用",
  format: { chars: 40, lines: 30, vertical: true, font: DEFAULT_FONT, marginMm: DEFAULT_MARGIN_MM },
};

export function isWordFormat(f: EntryFormat): f is WordFormat {
  return typeof (f as WordFormat).wordFile === "string";
}

const positiveInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1;
const nonNegative = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const DEADLINE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

/** 規定のうち、正しい値だけを残す（空なら undefined） */
export function cleanRules(raw: unknown): RuleSet | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const out: RuleSet = {};
  for (const k of ["minPages", "maxPages", "minChars", "maxChars"] as const) if (nonNegative(r[k])) out[k] = r[k] as number;
  if ((out.minPages !== undefined || out.maxPages !== undefined) && r.pageUnit === "format") out.pageUnit = "format";
  if (typeof r.deadline === "string" && DEADLINE.test(r.deadline)) out.deadline = r.deadline;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 設定に書かれた1件を読み取る。書式が読めないものは undefined */
export function parseEntry(raw: unknown): Entry | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (name === "") return undefined;
  const f = r.format as Record<string, unknown> | undefined;
  if (!f || typeof f !== "object") return undefined;
  let format: EntryFormat;
  if (typeof f.wordFile === "string" && f.wordFile.trim() !== "") {
    format = { wordFile: f.wordFile.trim() };
  } else if (positiveInt(f.chars) && positiveInt(f.lines)) {
    format = {
      chars: f.chars,
      lines: f.lines,
      vertical: f.vertical !== false,
      font: typeof f.font === "string" && f.font.trim() !== "" ? f.font.trim() : DEFAULT_FONT,
      marginMm: typeof f.marginMm === "number" && Number.isFinite(f.marginMm) ? f.marginMm : DEFAULT_MARGIN_MM,
    };
  } else {
    return undefined;
  }
  const entry: Entry = { name, format };
  const rules = cleanRules(r.rules);
  if (rules) entry.rules = rules;
  if (typeof r.description === "string" && r.description.trim() !== "") entry.description = r.description.trim();
  return entry;
}

/** 設定の一覧を読み取る。読めないものと、名前が重なる2件目以降は捨てる。1件もなければ「汎用」だけにする */
export function parseEntries(raw: unknown): Entry[] {
  const list: Entry[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const e = parseEntry(item);
      if (e && !list.some((x) => x.name === e.name)) list.push(e);
    }
  }
  return list.length > 0 ? list : [DEFAULT_ENTRY];
}

/**
 * 保存する前の確かめ。問題があれば利用者に見せる文を返す（なければ undefined）。
 * original は編集前の名前（追加なら undefined）
 */
export function validateEntry(entry: Entry, others: Entry[], original?: string): string | undefined {
  const name = entry.name.trim();
  if (name === "") return "名前を入れてください。";
  if (name !== original && others.some((e) => e.name === name)) return `「${name}」という応募先はもうあります。`;
  const f = entry.format;
  if (isWordFormat(f)) {
    if (f.wordFile.trim() === "") return "Word ファイルを選んでください。";
    if (!/\.docx$/i.test(f.wordFile.trim())) return "Word ファイルは .docx を選んでください。";
  } else {
    if (!positiveInt(f.chars) || !positiveInt(f.lines)) return "字数と行数は1以上の整数で入れてください。";
    const m = f.marginMm ?? DEFAULT_MARGIN_MM;
    if (!(m >= 5 && m <= 60)) return "余白は5〜60mmで入れてください。";
  }
  const r = entry.rules ?? {};
  if (r.minPages !== undefined && r.maxPages !== undefined && r.minPages > r.maxPages) return "枚数の下限が上限より大きくなっています。";
  if (r.minChars !== undefined && r.maxChars !== undefined && r.minChars > r.maxChars) return "文字数の下限が上限より大きくなっています。";
  return undefined;
}

/** 字数×行数の書式を、Word 出力などで使うプリセットの形にする */
export function presetOf(name: string, f: GridFormat, description?: string): Preset {
  return {
    name,
    chars: f.chars,
    lines: f.lines,
    vertical: f.vertical !== false,
    font: f.font ?? DEFAULT_FONT,
    marginMm: f.marginMm ?? DEFAULT_MARGIN_MM,
    description,
  };
}

/** Windows のファイル名に使えない半角の文字と、置き換える全角の文字 */
const FILE_NAME_CHARS: Record<string, string> = {
  "\\": "＼",
  "/": "／",
  ":": "：",
  "*": "＊",
  "?": "？",
  '"': "＂",
  "<": "＜",
  ">": "＞",
  "|": "｜",
};

/**
 * Word 出力のファイル名（「原稿のファイル名_応募先の名前.docx」）。
 * 応募先の名前に Windows のファイル名に使えない文字があれば、全角に置き換える。
 * 名前の最後の空白とピリオドも Windows では使えないので取り除く
 */
export function outputFileName(stem: string, entryName: string): string {
  const safe = entryName
    .replace(/[\\/:*?"<>|]/g, (c) => FILE_NAME_CHARS[c])
    .replace(/[\u0000-\u001f]/g, "")
    .replace(/[ .]+$/, "");
  return `${stem}_${safe || "応募先"}.docx`;
}
