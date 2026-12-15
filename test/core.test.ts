import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRuby, splitLines, stripRuby, charLength } from "../src/core/text";
import { measure, formatGenko, formatSignedGenko, estimate, countWrappedLines } from "../src/core/count";
import { computeLayout, paragraphXml, buildDocx } from "../src/core/docx";
import JSZip from "jszip";

test("splitLines: 改行コードとBOM、末尾の空行", () => {
  assert.deepEqual(splitLines("﻿あ\r\nい\rう\n\n\n"), ["あ", "い", "う"]);
  assert.deepEqual(splitLines("あ\n\nい"), ["あ", "", "い"]);
  assert.deepEqual(splitLines(""), []);
});

test("parseRuby: 縦棒指定と漢字ルビ", () => {
  assert.deepEqual(parseRuby("僕が｜東武《あずま たけし》だ"), [
    { text: "僕が" },
    { base: "東武", ruby: "あずま たけし" },
    { text: "だ" },
  ]);
  assert.deepEqual(parseRuby("寄居《よりい》さん"), [{ base: "寄居", ruby: "よりい" }, { text: "さん" }]);
  // 半角縦棒、ひらがな混じりの親文字
  assert.deepEqual(parseRuby("|あの人《ひと》"), [{ base: "あの人", ruby: "ひと" }]);
  // 縦棒指定の中の漢字ルビは二重に拾わない
  assert.equal(stripRuby("｜東京都《とうきょうと》と大阪《おおさか》"), "東京都と大阪");
});

test("charLength: サロゲートペアは1文字", () => {
  assert.equal(charLength("𠮷野家"), 3);
});

test("measure: 原稿用紙換算（空行込み）", () => {
  // 一字下げ込み25字の段落 → 2行、空行 → 1行、5字 → 1行
  const text = "　" + "あ".repeat(24) + "\n\n" + "いいいいい";
  const m = measure(text);
  assert.equal(m.chars, 29); // 全角スペースは数えない
  assert.equal(m.genkoLines, 4);
  // 末尾の空行は数える（最後の改行のあとの空の行は数えない）
  assert.equal(measure("あ\n\n").genkoLines, 2);
  assert.equal(measure("あ\n").genkoLines, 1);
  assert.equal(measure("あ").genkoLines, 1);
  assert.equal(measure("あ\r\n\r\n\r\n").genkoLines, 3);
  assert.equal(measure("　あ い\t").chars, 2);
  assert.equal(formatGenko(425), "21枚5行");
  assert.equal(formatGenko(20), "1枚0行");
  assert.equal(formatSignedGenko(65), "+3枚5行");
  assert.equal(formatSignedGenko(-3), "−0枚3行");
});

test("measure: ルビ記法は数えない", () => {
  assert.equal(measure("｜東武《あずま たけし》").chars, 2);
});

test("estimate: 書式での試算", () => {
  const text = ("あ".repeat(85) + "\n").repeat(10); // 各段落 85字
  const e = estimate(text, 40, 30);
  assert.equal(e.lines, 30); // 85/40 → 3行 ×10
  assert.equal(e.pages, 1);
  assert.equal(estimate("　あい\n　う", 40, 30).chars, 3);
  assert.equal(estimate("　あい\n　う", 40, 30).charsWithSpaces, 5);
  assert.equal(e.genkoLines, 5 * 10); // 85/20 → 5行 ×10（ステータスバーと同じ数え方）
  assert.equal(estimate("あ\n\n", 40, 30).genkoLines, 2); // 末尾の空行も数える
  assert.equal(countWrappedLines([0, 40, 41], 40), 1 + 1 + 2);
});

test("computeLayout: Python試作版と同じ値", () => {
  const v = computeLayout({ name: "40x30", chars: 40, lines: 30 });
  assert.equal(v.vertical, true);
  assert.equal(v.pageWidth, 16838);
  assert.equal(v.fontPt, 10.5);
  assert.ok(Math.abs(v.charPitch - 11.3) < 0.1, `charPitch ${v.charPitch}`);
  assert.ok(Math.abs(v.linePitch - 23.3) < 0.1, `linePitch ${v.linePitch}`);
  const g = computeLayout({ name: "20x20", chars: 20, lines: 20 });
  assert.equal(g.fontPt, 21.5);
  const y = computeLayout({ name: "yoko", chars: 40, lines: 40, vertical: false });
  assert.equal(y.vertical, false);
  assert.equal(y.pageWidth, 11906);
});

test("paragraphXml: エスケープと空行", () => {
  assert.equal(paragraphXml("", 10.5, "distributeSpace"), "<w:p/>");
  assert.match(paragraphXml("A<B&C", 10.5, "center"), /A&lt;B&amp;C/);
  assert.match(paragraphXml("寄居《よりい》", 10.5, "center"), /<w:rubyAlign w:val="center"\/>/);
});

test("buildDocx: 必要な部品がそろっている", async () => {
  const { data } = await buildDocx(["　本文", "", "｜東武《あずま》"], { name: "t", chars: 40, lines: 30 });
  const zip = await JSZip.loadAsync(data);
  for (const p of ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/settings.xml", "word/_rels/document.xml.rels"]) {
    assert.ok(zip.file(p), p);
  }
  const doc = await zip.file("word/document.xml")!.async("string");
  assert.match(doc, /<w:textDirection w:val="tbRl"\/>/);
  assert.match(doc, /<w:docGrid w:type="linesAndChars" w:linePitch="\d+" w:charSpace="\d+"\/>/);
  assert.equal((doc.match(/<w:p[ >\/]/g) || []).length, 3);
});

import { globToRegExp, matchesAny, dayKey, dayStart } from "../src/core/glob";
import { ProgressBook } from "../src/core/progress";

test("glob: 対象フォルダの判定", () => {
  const g = ["**/原稿/**"];
  assert.ok(matchesAny("作品A/原稿/作品A.txt", g));
  assert.ok(matchesAny("原稿/作品B.txt", g));
  assert.ok(matchesAny("Novel\\作品C\\原稿\\作品C.txt", g));
  assert.ok(!matchesAny("作品C/資料/メモ.txt", g));
  assert.ok(!matchesAny("原稿メモ.txt", g));
  assert.ok(globToRegExp("*.txt").test("a.txt"));
  assert.ok(!globToRegExp("*.txt").test("dir/a.txt"));
});

test("dayKey: 区切り時刻", () => {
  const t = new Date(2026, 11, 15, 3, 30);
  assert.equal(dayKey(t, "00:00"), "2026-12-15");
  assert.equal(dayKey(t, "04:00"), "2026-12-14");
  assert.equal(dayKey(new Date(2026, 11, 15, 4, 0), "04:00"), "2026-12-15");
  assert.equal(dayStart(t, "04:00"), new Date(2026, 11, 14, 4, 0).getTime());
});

test("ProgressBook: 基準値と増減", () => {
  const book = new ProgressBook({ day: "2026-12-14", base: { a: { chars: 100, genkoLines: 10 } } });
  assert.equal(book.ensureDay("2026-12-15"), true);
  // 既存ファイル：初めて数えた値が基準
  book.baseline("a", { chars: 100, genkoLines: 10 }, false);
  assert.deepEqual(book.diff("a", { chars: 150, genkoLines: 13 }), { chars: 50, genkoLines: 3 });
  // 今日作ったファイル：0から
  book.baseline("b", { chars: 40, genkoLines: 2 }, true);
  assert.deepEqual(book.diff("b", { chars: 40, genkoLines: 2 }), { chars: 40, genkoLines: 2 });
  // 削った分はマイナス
  assert.deepEqual(book.diff("a", { chars: 90, genkoLines: 9 }), { chars: -10, genkoLines: -1 });
  const total = book.total(new Map([["a", { chars: 150, genkoLines: 13 }], ["b", { chars: 40, genkoLines: 2 }]]));
  assert.deepEqual(total, { chars: 90, genkoLines: 5 });
  book.reset("a", { chars: 150, genkoLines: 13 });
  assert.deepEqual(book.diff("a", { chars: 150, genkoLines: 13 }), { chars: 0, genkoLines: 0 });
  assert.equal(book.ensureDay("2026-12-15"), false);
});

import { dialogueSpans, rubyNotationSpans, fullWidthSpaceSpans } from "../src/core/dialogue";

test("dialogueSpans: 括弧ごと、内側の色を優先", () => {
  const line = "　彼は「あれは『ペスト』だ」と言った";
  const spans = dialogueSpans(line);
  const t = spans.map((s) => [s.kind, line.slice(s.start, s.end)]);
  assert.deepEqual(t, [
    ["kagikakko", "「あれは"],
    ["nijuKagikakko", "『ペスト』"],
    ["kagikakko", "だ」"],
  ]);
});

test("dialogueSpans: 閉じていない括弧は行末まで、余分な閉じ括弧は無視", () => {
  const line = "」前「途中まで";
  const spans = dialogueSpans(line);
  assert.deepEqual(spans.map((s) => [s.kind, line.slice(s.start, s.end)]), [["kagikakko", "「途中まで"]]);
  const line2 = "〈題〉と「台詞『閉じ忘れ」";
  assert.deepEqual(dialogueSpans(line2).map((s) => [s.kind, line2.slice(s.start, s.end)]), [
    ["yamakakko", "〈題〉"],
    ["kagikakko", "「台詞"],
    ["nijuKagikakko", "『閉じ忘れ"],
    ["kagikakko", "」"],
  ]);
});

test("rubyNotationSpans と全角スペース", () => {
  const line = "｜東武《あずま》と漢字《かんじ》";
  const r = rubyNotationSpans(line).map((s) => line.slice(s.start, s.end));
  assert.deepEqual(r, ["｜", "《あずま》", "《かんじ》"]);
  assert.deepEqual(fullWidthSpaceSpans("　あ　い"), [{ start: 0, end: 1 }, { start: 2, end: 3 }]);
});

import { judgePages, judgeChars, rangeText } from "../src/core/rules";

test("judgePages: 枚数の規定", () => {
  assert.equal(judgePages(176 * 20, 70, 250).status, "ok");
  assert.equal(judgePages(240 * 20, 70, 250).status, "near");
  assert.equal(judgePages(240 * 20, 70, 250).message, "上限まであと10枚");
  assert.deepEqual(
    [judgePages(253 * 20, 70, 250).status, judgePages(253 * 20, 70, 250).message],
    ["over", "上限を3枚超過"]
  );
  assert.equal(judgePages(62 * 20 + 5, 70, 250).message, "下限まであと7枚15行");
  assert.equal(judgePages(100, undefined, 250).status, "ok");
});

test("judgeChars: スペースを含める数で外れるとき", () => {
  const r = judgeChars(20900, 21100, 18000, 21000);
  assert.equal(r.status, "near");
  assert.equal(r.withSpacesWarning, "スペースを含めると上限を100字超えます");
  assert.equal(judgeChars(17000, 17300, 18000, 21000).message, "下限まであと1,000字");
  assert.equal(rangeText(18000, 21000, "字"), "18,000〜21,000字");
  assert.equal(rangeText(undefined, 100, "枚"), "100枚以内");
});

import { summarizeRules } from "../src/core/rules";

test("summarizeRules: いちばん悪い規定を出す", () => {
  const s = summarizeRules({ genkoLines: 407, chars: 6782, charsWithSpaces: 6885 }, { maxPages: 60, minChars: 18000, maxChars: 21000 })!;
  assert.equal(s.status, "under");
  assert.equal(s.message, "文字数：下限まであと11,218字");
  assert.equal(s.lines.length, 2);
  const ok = summarizeRules({ genkoLines: 1000, chars: 19000, charsWithSpaces: 19500 }, { maxPages: 60, minChars: 18000, maxChars: 21000 })!;
  assert.equal(ok.message, "規定内");
  const near = summarizeRules({ genkoLines: 1195, chars: 19000, charsWithSpaces: 19500 }, { maxPages: 60 })!;
  assert.equal(near.message, "枚数：上限まであと5行");
  assert.equal(summarizeRules({ genkoLines: 1, chars: 1, charsWithSpaces: 1 }, {}), undefined);
});

import { lineHtml, manuscriptPages } from "../src/core/preview";
import { gridFromSection, findPlaceholder } from "../src/core/format";
import { DOMParser } from "@xmldom/xmldom";

test("preview: ルビと色分け", () => {
  assert.equal(lineHtml("「｜東武《あずま》だ」", true), '<span class="k1">「</span><span class="k1"><ruby>東武<rt>あずま</rt></ruby></span><span class="k1">だ</span><span class="k1">」</span>');
  assert.equal(lineHtml("a<b", false), "a&lt;b");
});

test("preview: 応募書式表示のページ分け", () => {
  const text = ["あ".repeat(25), "", "い".repeat(5)].join("\n"); // 25字→2行、空行→1行、5字→1行 = 4行
  const pages = manuscriptPages(text, 20, 3, false);
  assert.equal(pages.length, 2);
  assert.equal((pages[0].html.match(/class="vl"/g) || []).length, 3);
  assert.equal(pages[1].firstLine, 2);
});

test("format: 書式の推定（群像・すばる・文學界の値）", () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const sect = (s: string) => new DOMParser().parseFromString(`<w:sectPr ${W}>${s}</w:sectPr>`, "text/xml").documentElement;
  const gunzo = sect('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1701" w:right="1985" w:bottom="1701" w:left="1701"/><w:textDirection w:val="tbRl"/><w:docGrid w:type="lines" w:linePitch="360"/>');
  assert.deepEqual(gridFromSection(gunzo as any, 10.5), { chars: 40, lines: 36, vertical: true, fontPt: 10.5 });
  const subaru = sect('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="2608" w:right="1418" w:bottom="2608" w:left="1418"/><w:textDirection w:val="tbRl"/><w:docGrid w:type="linesAndChars" w:linePitch="349" w:charSpace="409"/>');
  assert.deepEqual(gridFromSection(subaru as any, 11), { chars: 30, lines: 40, vertical: true, fontPt: 11 });
  const bungakukai = sect('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="2041" w:right="1236" w:bottom="1236" w:left="1418"/><w:textDirection w:val="tbRl"/><w:docGrid w:type="linesAndChars" w:linePitch="472" w:charSpace="1172"/>');
  assert.deepEqual(gridFromSection(bungakukai as any, 10.5), { chars: 40, lines: 30, vertical: true, fontPt: 10.5 });
});

test("format: 本文の目印", () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const doc = new DOMParser().parseFromString(
    `<w:body ${W}><w:p><w:r><w:t>題名</w:t></w:r></w:p><w:p/><w:p><w:r><w:t>（ここから小説の本文を開始してください。投稿の際、この文章は削除してください）</w:t></w:r></w:p></w:body>`,
    "text/xml"
  );
  const ps = Array.from(doc.getElementsByTagNameNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", "p") as any) as any[];
  assert.deepEqual(findPlaceholder(ps), { index: 2, kind: "guide" });
});
