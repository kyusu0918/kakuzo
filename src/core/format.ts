// 各賞が配布するWordファイルである応募用フォーマットの、読み取りと流し込み。仕様書 12章。vscode に依存しない
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import JSZip from "jszip";
import type { RubyAlign } from "./docx";
import { STANDARD_NO_END, STANDARD_NO_START, WORD_DEFAULT, type LayoutRules } from "./linebreak";
import { parseRuby } from "./text";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

type El = Element;

// ---------------------------------------------------------------- XML の小道具

function children(el: El, local: string): El[] {
  const out: El[] = [];
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (n as El).namespaceURI === W && (n as El).localName === local) out.push(n as El);
  }
  return out;
}

function child(el: El, local: string): El | undefined {
  return children(el, local)[0];
}

function descendants(el: El | Document, local: string): El[] {
  return Array.from(el.getElementsByTagNameNS(W, local) as unknown as ArrayLike<El>);
}

function attr(el: El | undefined, local: string): string | undefined {
  if (!el) return undefined;
  const v = el.getAttributeNS(W, local);
  return v === null || v === "" ? undefined : v;
}

function num(el: El | undefined, local: string): number | undefined {
  const v = attr(el, local);
  return v === undefined ? undefined : Number(v);
}

/** 段落の文字（w:t をつないだもの） */
export function paragraphText(p: El): string {
  return descendants(p, "t")
    .map((t) => t.textContent ?? "")
    .join("");
}

/** 本文の段落（w:body 直下の w:p。表の中は見ない） */
function bodyParagraphs(doc: Document): El[] {
  const body = descendants(doc, "body")[0];
  return body ? children(body, "p") : [];
}

// ---------------------------------------------------------------- 本文を入れる位置

export type PlaceholderKind = "marker" | "guide" | "end";

/** 本文を入れる段落を探す。仕様書 12.3。見つからなければ undefined を返し、末尾に追加する */
export function findPlaceholder(paragraphs: El[]): { index: number; kind: PlaceholderKind } | undefined {
  const texts = paragraphs.map((p) => paragraphText(p).trim());
  const marker = texts.findIndex((t) => t === "{{本文}}");
  if (marker >= 0) return { index: marker, kind: "marker" };
  const guide = texts.findIndex((t) => /^[（(].*[）)]$/.test(t) && t.includes("本文") && t.includes("削除"));
  if (guide >= 0) return { index: guide, kind: "guide" };
  return undefined;
}

// ---------------------------------------------------------------- 書式の読み取り（12.6）

export interface FormatGrid {
  /** 1行の文字数 */
  chars: number;
  /** 1行に入る全角の幅（字送りの端数を含む） */
  capacity: number;
  /** 文字数も指定するグリッドか */
  charGrid?: boolean;
  /** 字送りのうち文字の大きさを超える分の割合 */
  gridExtra?: number;
  /** 1ページの行数 */
  lines: number;
  vertical: boolean;
  /** 既定の文字サイズ（pt） */
  fontPt: number;
}

export interface FormatInfo extends FormatGrid {
  /** 本文を入れる目印が見つかったか */
  placeholder: PlaceholderKind;
  /** 本文の折り返しの決まり（ぶら下げ・句読点を詰めるか・禁則文字） */
  rules: LayoutRules;
}

/** 段落が属するセクションの sectPr（その段落以降で最初に出てくる sectPr） */
function sectionOf(paragraphs: El[], index: number, doc: Document): El | undefined {
  for (let i = Math.max(0, index); i < paragraphs.length; i++) {
    const pPr = child(paragraphs[i], "pPr");
    const s = pPr && child(pPr, "sectPr");
    if (s) return s;
  }
  const body = descendants(doc, "body")[0];
  return body && child(body, "sectPr");
}

/** 標準スタイルの文字サイズを pt で返す。標準スタイル → 既定の書式 → 10pt の順に探す */
function defaultFontPt(styles: Document | undefined): number {
  if (!styles) return 10.5;
  for (const s of descendants(styles, "style")) {
    if (attr(s, "type") === "paragraph" && attr(s, "default") === "1") {
      const rPr = child(s, "rPr");
      const sz = num(rPr && child(rPr, "sz"), "val");
      if (sz) return sz / 2;
    }
  }
  const def = descendants(styles, "rPrDefault")[0];
  const rPr = def && child(def, "rPr");
  const sz = num(rPr && child(rPr, "sz"), "val");
  return sz ? sz / 2 : 10;
}

/** sectPr と文字サイズから、1行の文字数と1ページの行数を計算する */
export function gridFromSection(sectPr: El, fontPt: number): FormatGrid {
  const pgSz = child(sectPr, "pgSz");
  const pgMar = child(sectPr, "pgMar");
  const grid = child(sectPr, "docGrid");
  const width = num(pgSz, "w") ?? 11906;
  const height = num(pgSz, "h") ?? 16838;
  const top = num(pgMar, "top") ?? 1440;
  const bottom = num(pgMar, "bottom") ?? 1440;
  const left = num(pgMar, "left") ?? 1440;
  const right = num(pgMar, "right") ?? 1440;
  const dir = attr(child(sectPr, "textDirection"), "val");
  const vertical = dir === "tbRl" || dir === "tbRlV";

  const type = attr(grid, "type");
  const linePitch = num(grid, "linePitch") ?? Math.round(fontPt * 20 * 1.75);
  const charSpace = num(grid, "charSpace") ?? 0;
  // 文字送りを twip で求める。文字数も指定するグリッドなら、文字サイズに charSpace を足した値
  const charPitch =
    type === "linesAndChars" || type === "snapToChars" ? fontPt * 20 + (charSpace / 4096) * 20 : fontPt * 20;

  const along = vertical ? height - top - bottom : width - left - right; // 1行の長さ
  const across = vertical ? width - left - right : height - top - bottom; // 行を並べる幅
  const eps = 1e-6;
  const chars = Math.max(1, Math.floor(along / charPitch + eps));
  const result: FormatGrid = {
    chars,
    capacity: along / charPitch,
    charGrid: type === "linesAndChars" || type === "snapToChars",
    gridExtra: Math.max(0, 1 - (fontPt * 20) / charPitch),
    lines: Math.max(1, Math.floor(across / linePitch + eps)),
    vertical,
    fontPt,
  };
  return result;
}

/** 真偽の設定（<w:overflowPunct/> は true、w:val="0" や "false" は false） */
function onOff(el: El | undefined): boolean | undefined {
  if (!el) return undefined;
  const v = attr(el, "val");
  return !(v === "0" || v === "false" || v === "off");
}

/** 段落のスタイル（なければ既定の段落スタイル） */
function paragraphStyle(styles: Document | undefined, p: El | undefined): El | undefined {
  if (!styles) return undefined;
  const pPr = p && child(p, "pPr");
  const id = attr(pPr && child(pPr, "pStyle"), "val");
  const all = descendants(styles, "style").filter((s) => attr(s, "type") === "paragraph");
  return (id && all.find((s) => attr(s, "styleId") === id)) || all.find((s) => attr(s, "default") === "1");
}

/**
 * 本文の折り返しの決まりをフォーマットから読む。
 * ぶら下げは本文を入れる段落 → その段落のスタイル → Word の既定（オン）の順に見る。
 * 句読点を詰めるか・独自の禁則文字は、文書の設定（settings.xml）から読む
 */
export function layoutRules(settings: Document | undefined, styles: Document | undefined, p: El | undefined): LayoutRules {
  const pPr = p && child(p, "pPr");
  const ps = paragraphStyle(styles, p);
  const stylePPr = ps && child(ps, "pPr");
  const hang = onOff(pPr && child(pPr, "overflowPunct")) ?? onOff(stylePPr && child(stylePPr, "overflowPunct")) ?? WORD_DEFAULT.hang;
  const root = settings?.documentElement as El | undefined;
  const csc = attr(root && child(root, "characterSpacingControl"), "val");
  const custom = (local: string) => {
    const el = root ? children(root, local).find((e) => (attr(e, "lang") ?? "ja-JP") === "ja-JP") : undefined;
    return attr(el, "val");
  };
  return {
    hang,
    compressPunct: csc === "compressPunctuation" || csc === "compressPunctuationAndJapaneseKana",
    noStart: custom("noLineBreaksBefore") ?? STANDARD_NO_START,
    noEnd: custom("noLineBreaksAfter") ?? STANDARD_NO_END,
  };
}

const parser = () =>
  new DOMParser({
    errorHandler: { warning: () => undefined, error: () => undefined, fatalError: (e: unknown) => { throw e; } },
  });

/** フォーマットを読み、本文が入るセクションの書式を求める */
export async function analyzeFormat(data: Uint8Array): Promise<FormatInfo> {
  const zip = await JSZip.loadAsync(data);
  const docXml = await zip.file("word/document.xml")?.async("string");
  if (!docXml) throw new Error("word/document.xml がありません（Wordのファイルではないようです）");
  const stylesXml = await zip.file("word/styles.xml")?.async("string");
  const doc = parser().parseFromString(docXml, "text/xml");
  const styles = stylesXml ? parser().parseFromString(stylesXml, "text/xml") : undefined;
  const paragraphs = bodyParagraphs(doc);
  const found = findPlaceholder(paragraphs);
  const sect = sectionOf(paragraphs, found ? found.index : paragraphs.length, doc);
  const fontPt = defaultFontPt(styles);
  const grid = sect ? gridFromSection(sect, fontPt) : { chars: 40, capacity: 40, lines: 30, vertical: true, fontPt };
  const settingsXml = await zip.file("word/settings.xml")?.async("string");
  const settings = settingsXml ? parser().parseFromString(settingsXml, "text/xml") : undefined;
  const target = found ? paragraphs[found.index] : paragraphs[paragraphs.length - 1];
  return {
    ...grid,
    placeholder: found ? found.kind : "end",
    rules: { ...layoutRules(settings, styles, target), charGrid: grid.charGrid ?? false, gridExtra: grid.gridExtra ?? 0 },
  };
}

// ---------------------------------------------------------------- 流し込み（12.4・12.5）

export interface FillOptions {
  /** 原稿の行（段落） */
  lines: string[];
  rubyAlign: RubyAlign;
  /** 表紙に入れる値。undefined なら入れない */
  cover?: { title: string; pages: string };
}

export interface FillResult {
  data: Uint8Array;
  placeholder: PlaceholderKind;
  /** 表紙に入れた項目（例：["作品名", "枚数"]） */
  filled: string[];
}

const TITLE_WORDS = /題名|表題|タイトル|作品名/;
const PAGES_WORDS = /枚数/;

function isEmptyParagraph(p: El): boolean {
  return paragraphText(p).trim() === "" && descendants(p, "drawing").length === 0;
}

/** 空の段落に文字を入れる（段落記号の書式を文字の書式として使う） */
function fillEmptyParagraph(doc: Document, p: El, value: string): void {
  const r = doc.createElementNS(W, "w:r");
  const pPr = child(p, "pPr");
  const markRPr = pPr && child(pPr, "rPr");
  if (markRPr) r.appendChild(markRPr.cloneNode(true));
  const t = doc.createElementNS(W, "w:t");
  t.setAttribute("xml:space", "preserve");
  t.appendChild(doc.createTextNode(value));
  r.appendChild(t);
  p.appendChild(r);
}

/** {{作品名}} などの目印を置き換える（1つの w:t の中にあるものだけ） */
function replaceMarker(doc: Document, marker: string, value: string): boolean {
  let done = false;
  for (const t of descendants(doc, "t")) {
    const s = t.textContent ?? "";
    if (s.includes(marker)) {
      t.textContent = s.split(marker).join(value);
      t.setAttribute("xml:space", "preserve");
      done = true;
    }
  }
  return done;
}

/** 見出しの直後の空の段落に値を入れる */
function fillAfterHeading(doc: Document, paragraphs: El[], until: number, words: RegExp, value: string): boolean {
  for (let i = 0; i < until - 1; i++) {
    const text = paragraphText(paragraphs[i]);
    if (!words.test(text) || text.length > 60) continue;
    const next = paragraphs[i + 1];
    if (isEmptyParagraph(next)) {
      fillEmptyParagraph(doc, next, value);
      return true;
    }
    return false; // 直後が空でなければ入れない
  }
  return false;
}

function stripRunOnly(rPr: El): El {
  // 段落専用・目印専用の要素は持ち越さない
  for (const name of ["rStyle", "vanish"]) for (const e of children(rPr, name)) rPr.removeChild(e);
  return rPr;
}

function makeText(doc: Document, text: string): El {
  const t = doc.createElementNS(W, "w:t");
  t.setAttribute("xml:space", "preserve");
  t.appendChild(doc.createTextNode(text));
  return t;
}

function makeRun(doc: Document, rPr: El | undefined, text: string, halfPoints?: number): El {
  const r = doc.createElementNS(W, "w:r");
  if (rPr || halfPoints) {
    const pr = rPr ? (rPr.cloneNode(true) as El) : doc.createElementNS(W, "w:rPr");
    if (halfPoints) {
      for (const name of ["sz", "szCs"]) for (const e of children(pr, name)) pr.removeChild(e);
      for (const name of ["sz", "szCs"]) {
        const e = doc.createElementNS(W, `w:${name}`);
        e.setAttributeNS(W, "w:val", String(halfPoints));
        pr.appendChild(e);
      }
    }
    r.appendChild(pr);
  }
  r.appendChild(makeText(doc, text));
  return r;
}

function makeRubyRun(doc: Document, rPr: El | undefined, base: string, ruby: string, fontPt: number, align: RubyAlign): El {
  const baseHp = Math.round(fontPt * 2);
  const rubyHp = Math.max(2, Math.round(fontPt));
  const r = doc.createElementNS(W, "w:r");
  if (rPr) r.appendChild(rPr.cloneNode(true));
  const rubyEl = doc.createElementNS(W, "w:ruby");
  const pr = doc.createElementNS(W, "w:rubyPr");
  const add = (parent: El, name: string, val: string) => {
    const e = doc.createElementNS(W, `w:${name}`);
    e.setAttributeNS(W, "w:val", val);
    parent.appendChild(e);
  };
  add(pr, "rubyAlign", align);
  add(pr, "hps", String(rubyHp));
  add(pr, "hpsRaise", String(baseHp));
  add(pr, "hpsBaseText", String(baseHp));
  add(pr, "lid", "ja-JP");
  rubyEl.appendChild(pr);
  const rt = doc.createElementNS(W, "w:rt");
  rt.appendChild(makeRun(doc, rPr, ruby, rubyHp));
  rubyEl.appendChild(rt);
  const rb = doc.createElementNS(W, "w:rubyBase");
  rb.appendChild(makeRun(doc, rPr, base, baseHp));
  rubyEl.appendChild(rb);
  r.appendChild(rubyEl);
  return r;
}

/** 流し込む1段落を作る。目印の段落の段落書式・文字書式を使う */
function makeParagraph(doc: Document, pPr: El | undefined, rPr: El | undefined, line: string, fontPt: number, align: RubyAlign): El {
  const p = doc.createElementNS(W, "w:p");
  if (pPr) p.appendChild(pPr.cloneNode(true));
  if (line !== "") {
    for (const s of parseRuby(line)) {
      p.appendChild("text" in s ? makeRun(doc, rPr, s.text) : makeRubyRun(doc, rPr, s.base, s.ruby, fontPt, align));
    }
  }
  return p;
}

/** 目印の段落から段落書式（sectPr は除く）と、最初の文字のかたまりの文字書式を取り出す */
function templateFormats(p: El | undefined): { pPr?: El; rPr?: El } {
  if (!p) return {};
  const pPrSrc = child(p, "pPr");
  let pPr: El | undefined;
  if (pPrSrc) {
    pPr = pPrSrc.cloneNode(true) as El;
    for (const e of children(pPr, "sectPr")) pPr.removeChild(e);
  }
  const firstRun = children(p, "r").find((r) => child(r, "t"));
  const rPrSrc = firstRun && child(firstRun, "rPr");
  const rPr = rPrSrc ? stripRunOnly(rPrSrc.cloneNode(true) as El) : undefined;
  return { pPr, rPr };
}

/** フォーマットを複製し、本文と表紙の作品名・枚数を流し込む */
export async function fillFormat(data: Uint8Array, opts: FillOptions): Promise<FillResult> {
  const zip = await JSZip.loadAsync(data);
  const docXml = await zip.file("word/document.xml")?.async("string");
  if (!docXml) throw new Error("word/document.xml がありません（Wordのファイルではないようです）");
  const stylesXml = await zip.file("word/styles.xml")?.async("string");
  const doc = parser().parseFromString(docXml, "text/xml");
  const styles = stylesXml ? parser().parseFromString(stylesXml, "text/xml") : undefined;
  const fontPt = defaultFontPt(styles);

  const body = descendants(doc, "body")[0];
  if (!body) throw new Error("本文（w:body）がありません");
  const paragraphs = bodyParagraphs(doc);
  const found = findPlaceholder(paragraphs);
  const placeholderP = found ? paragraphs[found.index] : undefined;

  // 表紙（本文の目印より前だけを探す）
  const filled: string[] = [];
  if (opts.cover) {
    const until = found ? found.index : paragraphs.length;
    const title =
      replaceMarker(doc, "{{作品名}}", opts.cover.title) ||
      fillAfterHeading(doc, paragraphs, until, TITLE_WORDS, opts.cover.title);
    if (title) filled.push("作品名");
    const pages =
      replaceMarker(doc, "{{枚数}}", opts.cover.pages) ||
      fillAfterHeading(doc, paragraphs, until, PAGES_WORDS, opts.cover.pages);
    if (pages) filled.push("枚数");
  }

  // 本文
  const { pPr, rPr } = templateFormats(placeholderP);
  const newParagraphs = opts.lines.map((l) => makeParagraph(doc, pPr, rPr, l, fontPt, opts.rubyAlign));
  if (placeholderP) {
    // 目印の段落にセクション区切りがあれば、最後の段落に引き継ぐ
    const sect = child(placeholderP, "pPr") && child(child(placeholderP, "pPr")!, "sectPr");
    for (const np of newParagraphs) body.insertBefore(np, placeholderP);
    if (sect && newParagraphs.length > 0) {
      const last = newParagraphs[newParagraphs.length - 1];
      let lp = child(last, "pPr");
      if (!lp) {
        lp = doc.createElementNS(W, "w:pPr");
        last.insertBefore(lp, last.firstChild);
      }
      lp.appendChild(sect.cloneNode(true));
    }
    body.removeChild(placeholderP);
  } else {
    const finalSect = child(body, "sectPr");
    for (const np of newParagraphs) body.insertBefore(np, finalSect ?? null);
  }

  zip.file("word/document.xml", new XMLSerializer().serializeToString(doc));
  const out = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return { data: out, placeholder: found ? found.kind : "end", filled };
}
