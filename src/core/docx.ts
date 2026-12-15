// プリセット書式での Word ファイル .docx の生成。仕様書 11章。vscode に依存しない
// OOXML を直接組み立てて zip にする（docGrid・textDirection・ruby を確実に制御するため）

import JSZip from "jszip";
import { parseRuby } from "./text";

export interface Preset {
  name: string;
  /** 1行の文字数 */
  chars: number;
  /** 1ページの行数 */
  lines: number;
  /** 縦書き（A4横）なら true */
  vertical?: boolean;
  font?: string;
  marginMm?: number;
  /** パネルで書式を選んだときに出す説明（例：「純文学系の新人賞に多い書式です」） */
  description?: string;
}

export type RubyAlign = "distributeSpace" | "distributeLetter" | "center" | "left" | "right";

export interface Layout {
  vertical: boolean;
  /** 用紙（twip = 1/20pt） */
  pageWidth: number;
  pageHeight: number;
  margin: number;
  /** フォントサイズ（pt、0.5刻み） */
  fontPt: number;
  /** 字送り・行送り（pt） */
  charPitch: number;
  linePitch: number;
}

const A4_SHORT = 11906; // 210mm
const A4_LONG = 16838; // 297mm
const TWIP_PER_MM = 1440 / 25.4;

/** 書式から用紙・フォントサイズ・字送り・行送りを決める（11.3・11.4） */
export function computeLayout(preset: Preset): Layout {
  const vertical = preset.vertical !== false;
  const pageWidth = vertical ? A4_LONG : A4_SHORT;
  const pageHeight = vertical ? A4_SHORT : A4_LONG;
  const margin = Math.round((preset.marginMm ?? 25) * TWIP_PER_MM);

  const areaWidthPt = (pageWidth - margin * 2) / 20;
  const areaHeightPt = (pageHeight - margin * 2) / 20;
  // 縦書きなら1行の長さは縦方向、行は横方向に並ぶ
  const lineLengthPt = vertical ? areaHeightPt : areaWidthPt;
  const lineSpanPt = vertical ? areaWidthPt : areaHeightPt;

  // 字送り・行送りは twip（1/20pt）の整数に切り捨てる。
  // 割り切れない値のまま、または切り上げて渡すと、Word が「1行に入る文字数」を1つ少なく数えてしまう
  // （例：40字で 11.34pt → 字送りがわずかに大きくなり、1行39字になる）
  const charPitch = Math.floor((lineLengthPt * 20) / preset.chars) / 20;
  const linePitch = Math.floor((lineSpanPt * 20) / preset.lines) / 20;

  let fontPt = Math.floor(charPitch * 0.95 * 2) / 2;
  if (fontPt > linePitch * 0.9) {
    fontPt = Math.floor(linePitch * 0.9 * 2) / 2;
  }
  return { vertical, pageWidth, pageHeight, margin, fontPt, charPitch, linePitch };
}

/**
 * 1行に入る全角の幅。Word が字送りを twip の整数に丸めて並べるのに合わせる（書式での折り返しに使う）
 */
export function presetCapacity(preset: Preset): number {
  const l = computeLayout(preset);
  const lineLengthTw = (l.vertical ? l.pageHeight : l.pageWidth) - l.margin * 2;
  const pitchTw = l.fontPt * 20 + (Math.floor((l.charPitch - l.fontPt) * 4096) * 20) / 4096;
  return lineLengthTw / Math.round(pitchTw);
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function run(text: string, halfPoints?: number): string {
  const rPr = halfPoints ? `<w:rPr><w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/></w:rPr>` : "";
  return `<w:r>${rPr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}

function rubyRun(base: string, ruby: string, fontPt: number, align: RubyAlign): string {
  const baseHp = Math.round(fontPt * 2); // 半ポイント
  const rubyHp = Math.max(2, Math.round(fontPt)); // 本文の半分
  return (
    `<w:r><w:ruby>` +
    `<w:rubyPr><w:rubyAlign w:val="${align}"/><w:hps w:val="${rubyHp}"/>` +
    `<w:hpsRaise w:val="${baseHp}"/><w:hpsBaseText w:val="${baseHp}"/><w:lid w:val="ja-JP"/></w:rubyPr>` +
    `<w:rt>${run(ruby, rubyHp)}</w:rt>` +
    `<w:rubyBase>${run(base, baseHp)}</w:rubyBase>` +
    `</w:ruby></w:r>`
  );
}

/** 1行（段落）を w:p にする */
export function paragraphXml(line: string, fontPt: number, align: RubyAlign): string {
  if (line === "") return "<w:p/>";
  const body = parseRuby(line)
    .map((s) => ("text" in s ? run(s.text) : rubyRun(s.base, s.ruby, fontPt, align)))
    .join("");
  return `<w:p>${body}</w:p>`;
}

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function documentXml(lines: string[], layout: Layout, align: RubyAlign): string {
  const body = lines.map((l) => paragraphXml(l, layout.fontPt, align)).join("");
  const orient = layout.vertical ? ` w:orient="landscape"` : "";
  const textDirection = layout.vertical ? `<w:textDirection w:val="tbRl"/>` : "";
  const linePitch = Math.round(layout.linePitch * 20);
  // charSpace は「字送り − 文字サイズ」を 1/4096pt で表したもの。切り捨てて、字送りが計算より大きくならないようにする
  const charSpace = Math.floor((layout.charPitch - layout.fontPt) * 4096);
  const m = layout.margin;
  const sectPr =
    `<w:sectPr>` +
    `<w:pgSz w:w="${layout.pageWidth}" w:h="${layout.pageHeight}"${orient}/>` +
    `<w:pgMar w:top="${m}" w:right="${m}" w:bottom="${m}" w:left="${m}" w:header="851" w:footer="992" w:gutter="0"/>` +
    `<w:cols w:space="425"/>` +
    textDirection +
    `<w:docGrid w:type="linesAndChars" w:linePitch="${linePitch}" w:charSpace="${charSpace}"/>` +
    `</w:sectPr>`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document ${NS}><w:body>${body}${sectPr}</w:body></w:document>`
  );
}

function stylesXml(font: string, fontPt: number): string {
  const f = esc(font);
  const hp = Math.round(fontPt * 2);
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles ${NS}>` +
    `<w:docDefaults><w:rPrDefault><w:rPr>` +
    `<w:rFonts w:ascii="${f}" w:eastAsia="${f}" w:hAnsi="${f}" w:cs="${f}"/>` +
    `<w:kern w:val="2"/><w:sz w:val="${hp}"/><w:szCs w:val="${hp}"/>` +
    `<w:lang w:val="en-US" w:eastAsia="ja-JP" w:bidi="ar-SA"/>` +
    `</w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/><w:qFormat/>` +
    `<w:pPr>` +
    // 泣き別れ防止を切る（どのページも指定どおりの行数で埋める）／禁則・グリッド吸着はオン
    `<w:widowControl w:val="0"/><w:kinsoku w:val="1"/><w:snapToGrid w:val="1"/>` +
    `<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>` +
    `<w:jc w:val="both"/>` +
    `</w:pPr>` +
    `<w:rPr><w:rFonts w:ascii="${f}" w:eastAsia="${f}" w:hAnsi="${f}" w:cs="${f}"/><w:sz w:val="${hp}"/><w:szCs w:val="${hp}"/></w:rPr>` +
    `</w:style>` +
    `</w:styles>`
  );
}

const SETTINGS_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<w:settings ${NS}>` +
  `<w:defaultTabStop w:val="840"/>` +
  `<w:characterSpacingControl w:val="doNotCompress"/>` +
  `<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>` +
  `<w:themeFontLang w:val="en-US" w:eastAsia="ja-JP"/>` +
  `</w:settings>`;

const CONTENT_TYPES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
  `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
  `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>` +
  `</Types>`;

const ROOT_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
  `</Relationships>`;

const DOCUMENT_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>` +
  `</Relationships>`;

export interface BuildResult {
  data: Uint8Array;
  layout: Layout;
}

/** 原稿の行（段落）から .docx を作る */
export async function buildDocx(lines: string[], preset: Preset, rubyAlign: RubyAlign = "distributeSpace"): Promise<BuildResult> {
  const layout = computeLayout(preset);
  const zip = new JSZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES);
  zip.file("_rels/.rels", ROOT_RELS);
  zip.file("word/_rels/document.xml.rels", DOCUMENT_RELS);
  zip.file("word/document.xml", documentXml(lines, layout, rubyAlign));
  zip.file("word/styles.xml", stylesXml(preset.font ?? "ＭＳ 明朝", layout.fontPt));
  zip.file("word/settings.xml", SETTINGS_XML);
  const data = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return { data, layout };
}
