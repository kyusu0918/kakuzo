// 原稿テキストの読み取りとルビの扱い（vscode に依存しない）

/** ｜親文字《ルビ》（縦棒は全角・半角どちらも可） */
const RUBY_EXPLICIT = /[｜|]([^｜|《》\n]+)《([^《》\n]+)》/g;
/** 漢字《ルビ》 */
const RUBY_KANJI = /([一-龥々〆ヵヶ仝〇]+)《([^《》\n]+)》/g;

export type Segment = { text: string } | { base: string; ruby: string };

/**
 * 原稿を行（＝段落）の配列にする。
 * 改行コードは CRLF／LF／CR のどれでもよく、BOM は取り除く。
 * 末尾の連続した空行だけを落とす。
 */
export function splitLines(text: string): string[] {
  const lines = text
    .replace(/^﻿/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

/** 行に分ける。ファイル最後の改行のあとの空の1行だけを落とし、末尾の空行は残す（novel-writer と同じ数え方） */
export function splitLinesKeepTrailing(text: string): string[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export interface RubyHit {
  start: number;
  end: number;
  base: string;
  ruby: string;
  /** ｜で親文字を指定した書き方なら true */
  explicit: boolean;
}

/** 1行の中のルビ記法の位置。縦棒指定を優先し、重なる漢字ルビは無視する */
export function rubyHits(line: string): RubyHit[] {
  const hits: RubyHit[] = [];
  for (const m of line.matchAll(RUBY_EXPLICIT)) {
    hits.push({ start: m.index!, end: m.index! + m[0].length, base: m[1], ruby: m[2], explicit: true });
  }
  for (const m of line.matchAll(RUBY_KANJI)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (!hits.some((h) => start < h.end && end > h.start)) {
      hits.push({ start, end, base: m[1], ruby: m[2], explicit: false });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

/** 1行を、地の文とルビの区切りに分ける */
export function parseRuby(line: string): Segment[] {
  const hits = rubyHits(line);
  const segments: Segment[] = [];
  let pos = 0;
  for (const h of hits) {
    if (h.start > pos) segments.push({ text: line.slice(pos, h.start) });
    segments.push({ base: h.base, ruby: h.ruby });
    pos = h.end;
  }
  if (pos < line.length) segments.push({ text: line.slice(pos) });
  return segments;
}

/** ルビ記法を取り除いて親文字だけにする */
export function stripRuby(line: string): string {
  return parseRuby(line)
    .map((s) => ("text" in s ? s.text : s.base))
    .join("");
}

/** サロゲートペアを1文字として数える */
export function charLength(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}
