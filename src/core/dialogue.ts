// セリフの色分け・ルビ記法・全角スペースの位置を求める（仕様書 6章・6.5）。vscode に依存しない
import { rubyHits } from "./text";

// 位置はすべて UTF-16 のオフセット（VS Code の Position と同じ単位）

export type BracketKind = "kagikakko" | "nijuKagikakko" | "yamakakko";

export interface Span {
  start: number;
  end: number; // 含まない
}

export interface ColoredSpan extends Span {
  kind: BracketKind;
}

const OPEN: Record<string, BracketKind> = { "「": "kagikakko", "『": "nijuKagikakko", "〈": "yamakakko" };
const CLOSE: Record<string, BracketKind> = { "」": "kagikakko", "』": "nijuKagikakko", "〉": "yamakakko" };

/**
 * 1行（1段落）の中の括弧の範囲を、括弧ごと種類別に返す。
 * - 入れ子は内側の括弧の色を優先する
 * - 閉じ括弧のない開き括弧は、行の終わりまでを範囲とする
 * - 対応する開き括弧のない閉じ括弧は無視する
 */
export function dialogueSpans(line: string): ColoredSpan[] {
  const n = line.length;
  // 各文字の、いちばん内側の括弧の種類
  const kindAt: (BracketKind | undefined)[] = new Array(n);
  const stack: { kind: BracketKind; start: number }[] = [];
  const closed: { kind: BracketKind; start: number; end: number; depth: number }[] = [];

  for (let i = 0; i < n; i++) {
    const c = line[i];
    const open = OPEN[c];
    if (open) {
      stack.push({ kind: open, start: i });
      continue;
    }
    const close = CLOSE[c];
    if (close) {
      // いちばん近い同じ種類の開き括弧まで閉じる（間に閉じ忘れた括弧があれば、それもここで閉じる）
      let k = stack.length - 1;
      while (k >= 0 && stack[k].kind !== close) k--;
      if (k < 0) continue;
      while (stack.length > k) {
        const top = stack.pop()!;
        // 閉じ忘れた内側の括弧は、この閉じ括弧の手前まで
        const end = stack.length === k ? i + 1 : i;
        closed.push({ kind: top.kind, start: top.start, end, depth: stack.length });
      }
    }
  }
  // 閉じていない括弧は行末まで
  while (stack.length > 0) {
    const top = stack.pop()!;
    closed.push({ kind: top.kind, start: top.start, end: n, depth: stack.length });
  }

  // 外側から順に塗り、内側で上書きする
  closed.sort((a, b) => a.depth - b.depth);
  for (const s of closed) {
    for (let i = s.start; i < s.end; i++) kindAt[i] = s.kind;
  }

  // 同じ種類が続く部分をまとめる
  const spans: ColoredSpan[] = [];
  let i = 0;
  while (i < n) {
    const kind = kindAt[i];
    if (!kind) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < n && kindAt[j] === kind) j++;
    spans.push({ kind, start: i, end: j });
    i = j;
  }
  return spans;
}

/** ルビの記法の部分（｜ と 《…》）の範囲。親文字は含めない（text.ts の parseRuby と同じ規則） */
export function rubyNotationSpans(line: string): Span[] {
  const spans: Span[] = [];
  for (const h of rubyHits(line)) {
    if (h.explicit) spans.push({ start: h.start, end: h.start + 1 });
    spans.push({ start: h.end - h.ruby.length - 2, end: h.end });
  }
  return spans;
}

/** 全角スペース（U+3000）の位置 */
export function fullWidthSpaceSpans(line: string): Span[] {
  const spans: Span[] = [];
  for (let i = line.indexOf("　"); i >= 0; i = line.indexOf("　", i + 1)) {
    spans.push({ start: i, end: i + 1 });
  }
  return spans;
}
