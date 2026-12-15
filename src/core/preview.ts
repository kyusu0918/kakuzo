// プレビューの本文HTMLを作る（仕様書 9章）。vscode に依存しない
import { BracketKind, dialogueSpans } from "./dialogue";
import { rubyHits, splitLines } from "./text";

const CLASS: Record<BracketKind, string> = { kagikakko: "k1", nijuKagikakko: "k2", yamakakko: "k3" };

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 1行を、文字（またはルビ付きのかたまり）ごとの小片に分ける。len は原稿用紙で使うマス数 */
interface Piece {
  html: string;
  len: number;
}

function pieces(line: string, color: boolean): Piece[] {
  const kindAt: (BracketKind | undefined)[] = new Array(line.length);
  if (color) for (const s of dialogueSpans(line)) for (let i = s.start; i < s.end; i++) kindAt[i] = s.kind;
  const wrap = (html: string, kind: BracketKind | undefined) => (kind ? `<span class="${CLASS[kind]}">${html}</span>` : html);

  const out: Piece[] = [];
  const hits = rubyHits(line);
  let pos = 0;
  const pushText = (from: number, to: number) => {
    let i = from;
    while (i < to) {
      const cp = line.codePointAt(i)!;
      const ch = String.fromCodePoint(cp);
      out.push({ html: wrap(esc(ch), kindAt[i]), len: 1 });
      i += ch.length;
    }
  };
  for (const h of hits) {
    pushText(pos, h.start);
    const baseStart = h.explicit ? h.start + 1 : h.start;
    const html = `<ruby>${esc(h.base)}<rt>${esc(h.ruby)}</rt></ruby>`;
    out.push({ html: wrap(html, kindAt[baseStart]), len: [...h.base].length });
    pos = h.end;
  }
  pushText(pos, line.length);
  return out;
}

/** 1行をHTMLにする */
export function lineHtml(line: string, color: boolean): string {
  return pieces(line, color)
    .map((p) => p.html)
    .join("");
}

export interface ManuscriptPage {
  /** そのページに入る見た目の行（各行は data-line 付きの div） */
  html: string;
  /** そのページの最初の段落の番号 */
  firstLine: number;
}

/**
 * 応募書式表示：N字で折り返し、M行ごとにページを分ける。
 * 折り返しは計数エンジンと同じく禁則を考えない。ルビ付きのかたまりは途中で分けない
 */
export function manuscriptPages(text: string, chars: number, lines: number, color: boolean): ManuscriptPage[] {
  const visual: { line: number; html: string }[] = [];
  splitLines(text).forEach((l, i) => {
    if (l === "") {
      visual.push({ line: i, html: "" });
      return;
    }
    let cur = "";
    let used = 0;
    for (const p of pieces(l, color)) {
      if (used > 0 && used + p.len > chars) {
        visual.push({ line: i, html: cur });
        cur = "";
        used = 0;
      }
      cur += p.html;
      used += p.len;
    }
    visual.push({ line: i, html: cur });
  });
  const pages: ManuscriptPage[] = [];
  for (let k = 0; k < visual.length; k += lines) {
    const slice = visual.slice(k, k + lines);
    pages.push({
      firstLine: slice[0].line,
      html: slice.map((v) => `<div class="vl" data-line="${v.line}">${v.html || "&#8203;"}</div>`).join(""),
    });
  }
  if (pages.length === 0) pages.push({ firstLine: 0, html: "" });
  return pages;
}
