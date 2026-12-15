// 計数エンジン（仕様書 13章）。ステータスバー・今日の進捗・Word出力の試算がすべてこれを使う

import { charLength, splitLines, splitLinesKeepTrailing, stripRuby } from "./text";

/** 原稿用紙換算の1行の文字数・1枚の行数 */
export const GENKO_CHARS = 20;
export const GENKO_LINES = 20;

export interface Metrics {
  /** 本文の文字数（ルビ記法を除いた親文字。改行・空白（一字下げの全角スペースを含む）は数えない） */
  chars: number;
  /** 20字詰めで折り返したときの行数（空行も1行。一字下げも1マス。末尾の空行も数える） */
  genkoLines: number;
}

/** 1行の文字数ごとの行数（空行も1行。禁則は考慮しない） */
export function countWrappedLines(lineLengths: number[], charsPerLine: number): number {
  let total = 0;
  for (const n of lineLengths) {
    total += Math.max(1, Math.ceil(n / charsPerLine));
  }
  return total;
}

/** 各行の親文字の文字数 */
export function lineLengths(text: string): number[] {
  return splitLines(text).map((l) => charLength(stripRuby(l)));
}

/** 空白（半角・全角スペース、タブ）を除いた文字数。応募要項の「文字数」に合わせる */
export function countChars(text: string): number {
  let n = 0;
  for (const line of splitLines(text)) {
    n += charLength(stripRuby(line).replace(/\s/g, ""));
  }
  return n;
}

/** 空白も含めた文字数（改行は数えない）。Word の画面左下・「スペースを含める」と同じ */
export function countCharsWithSpaces(text: string): number {
  let n = 0;
  for (const line of splitLines(text)) {
    n += charLength(stripRuby(line));
  }
  return n;
}

/**
 * ステータスバー・今日の進捗用。枚数は novel-writer に合わせ、末尾の空行も数える
 * （ファイル最後の改行のあとの「空の行」だけは数えない）
 */
export function measure(text: string): Metrics {
  const lengths = splitLinesKeepTrailing(text).map((l) => charLength(stripRuby(l)));
  return {
    chars: countChars(text),
    genkoLines: countWrappedLines(lengths, GENKO_CHARS),
  };
}

/** 例：425行 → 「21枚5行」 */
export function formatGenko(genkoLines: number): string {
  const pages = Math.floor(genkoLines / GENKO_LINES);
  const rest = genkoLines % GENKO_LINES;
  return `${pages}枚${rest}行`;
}

/** 増減を符号付きで表す。例：+65行 → 「+3枚5行」、-3行 → 「−0枚3行」 */
export function formatSignedGenko(diffLines: number): string {
  const sign = diffLines < 0 ? "−" : "+";
  return sign + formatGenko(Math.abs(diffLines));
}

export function formatNumber(n: number): string {
  return n.toLocaleString("ja-JP");
}

export function formatSignedNumber(n: number): string {
  return (n < 0 ? "−" : "+") + formatNumber(Math.abs(n));
}

/** 原稿用紙換算の枚数（小数） */
export function genkoPages(genkoLines: number): number {
  return genkoLines / GENKO_LINES;
}

export interface Estimate {
  /** スペースを含めない文字数 */
  chars: number;
  /** スペースを含める文字数（Word の画面左下の表示と同じ） */
  charsWithSpaces: number;
  /** 書式の文字数で折り返した行数 */
  lines: number;
  /** 書式でのページ数 */
  pages: number;
  /** 400字詰換算の行数（ステータスバーと同じ数え方。formatGenko で「20枚7行」の形にする） */
  genkoLines: number;
}

/** 書式（何文字×何行）での試算 */
export function estimate(text: string, charsPerLine: number, linesPerPage: number): Estimate {
  const lengths = lineLengths(text);
  const lines = countWrappedLines(lengths, charsPerLine);
  return {
    chars: countChars(text),
    charsWithSpaces: countCharsWithSpaces(text),
    lines,
    pages: Math.ceil(lines / linesPerPage),
    genkoLines: measure(text).genkoLines,
  };
}
