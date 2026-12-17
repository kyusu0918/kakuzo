// 計数エンジン。仕様書 13章。ステータスバー・今日の進捗・Word出力の試算がすべてこれを使う

import { countFormatLines, HANGING, type Wrap } from "./linebreak";
import { charLength, splitLines, splitLinesKeepTrailing, stripRuby } from "./text";

/** 原稿用紙換算の1行の文字数・1枚の行数 */
export const GENKO_CHARS = 20;
export const GENKO_LINES = 20;

export interface Metrics {
  /** 本文の文字数（ルビ記法を除いた親文字。改行・空白（一字下げの全角スペースを含む）は数えない） */
  chars: number;
  /** 20字詰めで折り返したときの行数。空行も1行、一字下げも1マス、末尾の空行も数える。禁則は考えない */
  genkoLines: number;
  /** 20字詰めで、書式と同じ禁則処理をして折り返したときの行数 */
  genkoKinsoku: number;
  /** 末尾の空行も含めた、各行の親文字の文字数。選んでいる書式の頁数を数えるのに使う */
  lengths: number[];
  /** 各行のぶら下げ句読点の位置。選んでいる書式の頁数を、Word と同じくぶら下げて数えるのに使う */
  hangs: number[][];
}

/**
 * 1行の文字数ごとの行数。空行も1行
 * hangs（各行のぶら下げ句読点の位置）を渡すと、行頭に来る句読点を前の行にぶら下げて数える。
 * 渡さなければ禁則を考えない。
 * 書式での頁数は linebreak.ts の countFormatLines で Word と同じ禁則処理をして数える。
 * これは、今日の進捗の頁数の増減を、記録しておいた各行の文字数から概算するためのもの
 */
export function countWrappedLines(lineLengths: number[], charsPerLine: number, hangs?: number[][]): number {
  let total = 0;
  lineLengths.forEach((n, i) => {
    const h = hangs?.[i];
    if (!h || h.length === 0) {
      total += Math.max(1, Math.ceil(n / charsPerLine));
      return;
    }
    const at = new Set(h);
    let pos = 0;
    let rows = 0;
    while (pos < n) {
      rows++;
      let end = pos + charsPerLine;
      if (end < n && at.has(end)) end++;
      pos = end;
    }
    total += Math.max(1, rows);
  });
  return total;
}

/** 1行の中のぶら下げ句読点の位置（ルビの記法を除いた親文字で数える） */
export function hangPositions(line: string): number[] {
  const out: number[] = [];
  let i = 0;
  for (const ch of stripRuby(line)) {
    if (HANGING.has(ch)) out.push(i);
    i++;
  }
  return out;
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

/** 空白も含めた文字数。改行は数えない。Word の画面左下や「スペースを含める」と同じ */
export function countCharsWithSpaces(text: string): number {
  let n = 0;
  for (const line of splitLines(text)) {
    n += charLength(stripRuby(line));
  }
  return n;
}

/**
 * ステータスバー・今日の進捗用。枚数は末尾の空行も数える
 * （ファイル最後の改行のあとの「空の行」だけは数えない）
 */
export function measure(text: string): Metrics {
  const rows = splitLinesKeepTrailing(text);
  const lengths = rows.map((l) => charLength(stripRuby(l)));
  return {
    chars: countChars(text),
    genkoLines: countWrappedLines(lengths, GENKO_CHARS),
    genkoKinsoku: countFormatLines(rows, GENKO_CHARS),
    lengths,
    hangs: rows.map(hangPositions),
  };
}

/**
 * 何枚目（何頁目）まで使っているか。「20枚1行」は21枚目に1行入っているので21。
 * ちょうど割り切れるとき（「20枚0行」）は20
 */
export function sheetNumber(lines: number, linesPerPage: number): number {
  return Math.max(1, Math.ceil(lines / linesPerPage));
}

/** 書式（何文字×何行）での頁数。例：242行・30行/頁 → 「8頁2行」 */
export function formatPages(lines: number, linesPerPage: number): string {
  return `${Math.floor(lines / linesPerPage)}頁${lines % linesPerPage}行`;
}

export function formatSignedPages(diffLines: number, linesPerPage: number): string {
  return (diffLines < 0 ? "−" : "+") + formatPages(Math.abs(diffLines), linesPerPage);
}

/**
 * 400字詰換算の行数。kinsoku が true なら禁則処理をした数（記録が古くてなければ、禁則を考えない数）
 */
export function genkoOf(m: { genkoLines: number; genkoKinsoku?: number }, kinsoku: boolean): number {
  return kinsoku && m.genkoKinsoku !== undefined ? m.genkoKinsoku : m.genkoLines;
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

/**
 * 3桁区切りの数を、width 桁の数と同じ幅になるよう左を空白で埋めて右寄せにする。
 * 等幅でないフォントでもそろうように、数字1文字分の空白（U+2007）と
 * カンマと同じ幅の空白（U+2008）で埋める。width 桁を超える数はそのまま返す。
 */
export function alignNumber(n: number, width: number): string {
  const text = formatNumber(n);
  const digits = text.replace(/[^0-9]/g, "").length;
  const commas = text.length - digits;
  const wantCommas = Math.floor((width - 1) / 3);
  return "\u2008".repeat(Math.max(0, wantCommas - commas)) + "\u2007".repeat(Math.max(0, width - digits)) + text;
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
  /** この書式で折り返した行数（ステータスバーと同じく末尾の空行も数える。formatPages で「8頁2行」の形にする） */
  formatLines: number;
}

/** 書式（何文字×何行）での試算。wrap は1行の字数と折り返しの決まり、kinsoku は 400字詰換算にも禁則処理をするか */
export function estimate(text: string, wrap: number | Wrap, linesPerPage: number, kinsoku = false): Estimate {
  const lines = countFormatLines(splitLines(text), wrap);
  const m = measure(text);
  return {
    chars: countChars(text),
    charsWithSpaces: countCharsWithSpaces(text),
    lines,
    pages: Math.ceil(lines / linesPerPage),
    genkoLines: genkoOf(m, kinsoku),
    formatLines: countFormatLines(splitLinesKeepTrailing(text), wrap),
  };
}
