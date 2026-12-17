import { DEFAULT_ENTRY, isWordFormat, outputFileName, parseEntries, presetOf, validateEntry } from "../src/core/entries";
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRuby, splitLines, stripRuby, charLength } from "../src/core/text";
import { measure, formatGenko, formatSignedGenko, estimate, countWrappedLines, alignNumber } from "../src/core/count";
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

test("format: 書式の推定（実在の3つの応募用 Word ファイルの値）", () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const sect = (s: string) => new DOMParser().parseFromString(`<w:sectPr ${W}>${s}</w:sectPr>`, "text/xml").documentElement;
  const fmtA = sect('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1701" w:right="1985" w:bottom="1701" w:left="1701"/><w:textDirection w:val="tbRl"/><w:docGrid w:type="lines" w:linePitch="360"/>');
  const pick = (g: any) => ({ chars: g.chars, setChars: g.setChars, lines: g.lines, vertical: g.vertical, fontPt: g.fontPt });
  assert.deepEqual(pick(gridFromSection(fmtA as any, 10.5)), { chars: 40, setChars: undefined, lines: 36, vertical: true, fontPt: 10.5 });
  const fmtB = sect('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="2608" w:right="1418" w:bottom="2608" w:left="1418"/><w:textDirection w:val="tbRl"/><w:docGrid w:type="linesAndChars" w:linePitch="349" w:charSpace="409"/>');
  assert.deepEqual(pick(gridFromSection(fmtB as any, 11)), { chars: 30, setChars: undefined, lines: 40, vertical: true, fontPt: 11 });
  const fmtC = sect('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="2041" w:right="1236" w:bottom="1236" w:left="1418"/><w:textDirection w:val="tbRl"/><w:docGrid w:type="linesAndChars" w:linePitch="472" w:charSpace="1172"/>');
  // 書式Cは字送り 215.72twip で、Word 2019 でも1行40字が入る（PDF で確かめた）
  assert.deepEqual(pick(gridFromSection(fmtC as any, 10.5)), { chars: 40, setChars: undefined, lines: 30, vertical: true, fontPt: 10.5 });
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

import { deadlineInfo, judgePageRule } from "../src/core/rules";
import { formatPages, formatSignedPages, sheetNumber, genkoOf } from "../src/core/count";
import { isEndMarkLine, checkStyle, STYLE_RULES } from "../src/core/style";
import { splitScenes } from "../src/core/scenes";

test("deadlineInfo: 締切までの日数", () => {
  const now = new Date(2027, 2, 25, 16, 30); // 2027-03-25 16:30
  assert.equal(deadlineInfo("2027-03-31", now)!.message, "あと6日");
  assert.equal(deadlineInfo("2027-03-31", now)!.status, "near");
  assert.equal(deadlineInfo("2027-03-31", now)!.statusText, "3月31日（水）締切・あと6日");
  assert.equal(deadlineInfo("2027-03-31T17:00", now)!.statusText, "3月31日（水）17:00締切・あと6日");
  assert.equal(deadlineInfo("2027-03-31T17:00", now)!.dateText, "2027年3月31日（水）17:00");
  assert.equal(deadlineInfo("2027-03-25", now)!.statusText, "今日が締切");
  assert.equal(deadlineInfo("2027-03-25T17:00", now)!.statusText, "今日 17:00締切");
  assert.equal(deadlineInfo("2027-03-25T16:00", now)!.message, "締切を過ぎました");
  assert.equal(deadlineInfo("2027-03-25T16:00", now)!.status, "over");
  assert.equal(deadlineInfo("2027-03-24", now)!.statusText, "締切を過ぎました（3月24日（水））");
  assert.equal(deadlineInfo("2027-04-30", now)!.status, "ok");
  assert.equal(deadlineInfo("2027-02-30", now), undefined);
  assert.equal(deadlineInfo("2027-03-31T25:00", now), undefined);
  assert.equal(deadlineInfo(undefined, now), undefined);
});

test("頁数：書式での枚数と規定", () => {
  assert.equal(formatPages(242, 30), "8頁2行");
  assert.equal(sheetNumber(401, 20), 21);
  assert.equal(sheetNumber(400, 20), 20);
  assert.equal(sheetNumber(0, 20), 1);
  assert.equal(formatSignedPages(-12, 34), "−0頁12行");
  // 40字の行を100行 → 40字×30行で3頁10行、400字詰では200行＝10枚
  const m = { genkoLines: 200, formatLines: 100 };
  const fmt = judgePageRule(m, { minPages: 4, pageUnit: "format" }, { chars: 40, lines: 30 })!;
  assert.deepEqual([fmt.label, fmt.value, fmt.range, fmt.res.message], ["頁数", "3頁10行", "4頁以上", "下限まであと20行"]);
  const genko = judgePageRule(m, { minPages: 4 }, { chars: 40, lines: 30 })!;
  assert.deepEqual([genko.label, genko.value, genko.res.status], ["枚数", "10枚0行", "ok"]);
  assert.equal(judgePageRule(m, {}, undefined), undefined);
});

test("今日の進捗：書式での増減", () => {
  const book = new ProgressBook({ version: 2, day: "2027-03-25", base: {} });
  book.baseline("a", { chars: 80, genkoLines: 4, lengths: [40, 40] }, false);
  // 40字の行が2行 → 5行に（40字×30行で+3行）
  assert.equal(book.formatDiff("a", { chars: 200, genkoLines: 10, lengths: [40, 40, 40, 40, 40] }, 40), 3);
  // 古い基準値（各行の文字数がない）では出さない
  book.reset("b", { chars: 0, genkoLines: 0 });
  assert.equal(book.formatDiff("b", { chars: 1, genkoLines: 1, lengths: [1] }, 40), undefined);
});

test("checkStyle: 原稿作法", () => {
  const all = new Set(STYLE_RULES.map((r) => r.id));
  const rules = (t: string) => checkStyle(t, all).map((i) => i.rule);
  // 問題のない文
  assert.deepEqual(rules("　そうか……と思った――。"), []);
  assert.deepEqual(rules("「本当？　嘘でしょ！」"), []);
  assert.deepEqual(rules("「え！？」"), []);
  assert.deepEqual(rules("　何だって？"), []);
  assert.deepEqual(rules("＊"), []);
  assert.deepEqual(rules(""), []);
  // 引っかかる文
  assert.deepEqual(rules("　そうか…と思った"), ["ellipsis"]);
  assert.deepEqual(rules("　あ―――"), ["ellipsis"]);
  assert.deepEqual(rules("「本当？嘘でしょ」"), ["spaceAfterMark"]);
  assert.deepEqual(rules("「行こう。」"), ["periodBeforeBracket"]);
  assert.deepEqual(rules("今日は晴れ。"), ["indent"]);
  assert.deepEqual(rules("　本当!?"), ["halfWidth"]);
  assert.deepEqual(rules("　まあ..."), ["halfWidth"]);
  // 直し方
  const fix = (t: string) => checkStyle(t, all)[0].fix;
  assert.equal(fix("　そうか…と"), "……");
  assert.equal(fix("「本当？嘘」"), "？　");
  assert.equal(fix("「行こう。」"), "");
  assert.equal(fix("今日"), "　今");
  assert.equal(fix("　本当!?"), "！？");
  // 選んだ項目だけ
  assert.deepEqual(checkStyle("今日は…", new Set(["ellipsis"] as const)).map((i) => i.rule), ["ellipsis"]);
});

test("splitScenes: 空行と記号の行で区切る", () => {
  const text = "　一つ目の文。続き。\n　二行目\n\n\n「二つ目」\n＊\n　｜漢字《かんじ》で始まる三つ目の場面がとても長い文章になっている場合。\n";
  const s = splitScenes(text);
  assert.equal(s.length, 3);
  assert.deepEqual([s[0].startLine, s[0].endLine, s[0].head], [0, 1, "一つ目の文。"]);
  assert.equal(s[0].chars, 12);
  assert.deepEqual([s[1].startLine, s[1].endLine, s[1].head], [4, 4, "「二つ目」"]);
  assert.equal(s[2].startLine, 6);
  assert.equal(s[2].head, "漢字で始まる三つ目の場面がとても長い文章になって…");
});

import { countWrappedLines as cwl, hangPositions } from "../src/core/count";
import { wrappedRows, breakUnits, unitsOf, STANDARD_NO_START, STANDARD_NO_END } from "../src/core/linebreak";

test("禁則処理：Word の既定に合わせる", () => {
  const rows = (line: string, n: number) => {
    const u = unitsOf(line);
    const st = breakUnits(u, n);
    return st.map((from, k) => u.slice(from, st[k + 1] ?? u.length).map((x) => x.first).join(""));
  };
  // 句読点のぶら下げ
  assert.deepEqual(rows("あいうえお。かきくけこ、", 5), ["あいうえお。", "かきくけこ、"]);
  assert.equal(wrappedRows("あいうえお。", 5), 1);
  // ぶら下げは1字だけ。2つ目の句読点は追い出しで前の字ごと次の行へ
  assert.deepEqual(rows("あいうえお。。", 5), ["あいうえ", "お。。"]);
  // 行頭禁則：「？」「」」が行頭に来るなら、前の字を送る
  assert.deepEqual(rows("あいうえおか？", 6), ["あいうえお", "か？"]);
  // 閉じ括弧は、ちょうど埋まった行に追い込む
  assert.deepEqual(rows("「あいうえ」と", 5), ["「あいうえ」", "と"]);
  // 行末禁則：始め括弧で終わらない
  assert.deepEqual(rows("あいうえ「お」", 5), ["あいうえ", "「お」"]);
  // ルビ付きの親文字は分けない
  assert.deepEqual(rows("あいう｜漢字《かんじ》え", 4), ["あいう", "漢え"]);
  // 古い数え方（今日の進捗の概算）：ぶら下げだけ
  assert.equal(cwl([12], 5), 3);
  assert.equal(cwl([12], 5, [hangPositions("あいうえお。かきくけこ、")]), 2);
});

test("プレビューも同じ禁則処理で折り返す", () => {
  const html = manuscriptPages("あいうえおか？きく", 6, 10, false)[0].html;
  assert.equal((html.match(/class="vl"/g) || []).length, 2);
  const hang = manuscriptPages("あいうえお。", 5, 10, false)[0].html;
  assert.match(hang, /<span class="hang">。<\/span>/);
});

test("400字詰換算の禁則処理（設定でオン・オフ）", () => {
  // 20字でちょうど埋まった後の「。」：禁則なしなら2行、ぶら下げると1行
  const text = "あ".repeat(20) + "。";
  const m = measure(text);
  assert.equal(m.genkoLines, 2);
  assert.equal(m.genkoKinsoku, 1);
  assert.equal(genkoOf(m, false), 2);
  assert.equal(genkoOf(m, true), 1);
  // 古い記録（禁則処理の数がない）では禁則なしの数を使う
  assert.equal(genkoOf({ genkoLines: 5 }, true), 5);
  assert.equal(estimate(text, 40, 30, true).genkoLines, 1);
});

test("禁則処理：Word 2019 の試験結果（42字×34行）と同じになる", () => {
  const F = (k: number) => "あ".repeat(k);
  const P = (u: string, k: number) => [...u.repeat(k)].slice(0, k).join("");
  const lens = (line: string) => {
    const u = unitsOf(line);
    const st = breakUnits(u, 42);
    return st.map((from, k) => (st[k + 1] ?? u.length) - from);
  };
  assert.deepEqual(lens(F(42) + "」"), [43]); // 1 閉じ括弧は追い込み
  assert.deepEqual(lens("「" + F(41) + "」"), [43]); // 2
  assert.deepEqual(lens("「" + P("ああああ、", 41) + "」"), [43]); // 3
  assert.deepEqual(lens(F(42) + "？"), [41, 2]); // 4 ？は追い出し
  assert.deepEqual(lens(P("ああああ、", 42) + "？"), [41, 2]); // 5
  assert.deepEqual(lens(F(42) + "！"), [41, 2]); // 6
  assert.deepEqual(lens(F(42) + "』"), [43]); // 7
  assert.deepEqual(lens(F(42) + "）"), [43]); // 8
  assert.deepEqual(lens(F(41) + "。」"), [43]); // 9
  assert.deepEqual(lens(F(42) + "、" + F(5)), [43, 5]); // 10 ぶら下げ
  assert.deepEqual(lens(F(42) + "、、" + F(5)), [41, 8]); // 11
  assert.deepEqual(lens(F(42) + "ょう" + F(3)), [42, 5]); // 12 小さい字は行頭に来てよい
  assert.deepEqual(lens(F(42) + "ーー" + F(3)), [42, 5]); // 13
  assert.deepEqual(lens(F(41) + "……" + F(3)), [41, 5]); // 14 ……は分けない
  assert.deepEqual(lens(F(41) + "「" + F(3) + "」"), [41, 5]); // 15
  assert.deepEqual(lens("「" + P("ああああ？　", 41) + "」"), [43]); // 16
  assert.deepEqual(lens(P("ああああ？　", 42) + "？"), [39, 4]); // 17 「あ？　？」が次の行へ
});

test("禁則処理：フォーマットの設定ごとの動き（Word 2019 の PDF で確かめた結果）", () => {
  const F = (k: number) => "あ".repeat(k);
  const P = (u: string, k: number) => [...u.repeat(k)].slice(0, k).join("");
  const lens = (line: string, wrap: any) => {
    const u = unitsOf(line);
    const st = breakUnits(u, wrap);
    return st.map((from, k) => (st[k + 1] ?? u.length) - from);
  };
  // 書式A：行数だけのグリッド、句読点を詰める、ぶら下げあり
  const fmtA = {
    chars: 40,
    capacity: 8504 / 210,
    rules: { hang: true, compressPunct: true, charGrid: false, gridExtra: 0, noStart: STANDARD_NO_START, noEnd: STANDARD_NO_END },
  };
  assert.deepEqual(lens(F(40) + "」", fmtA), [41]);
  assert.deepEqual(lens(P("あ、", 46), fmtA), [42, 4]); // 、を詰めて42字。ぶら下げはしない
  assert.deepEqual(lens(F(39) + "……" + F(3), fmtA), [40, 4]); // ……は分かれる
  // 書式B：文字数も指定するグリッド、句読点を詰める、ぶら下げなし、独自の禁則文字
  const fmtB = {
    chars: 30,
    capacity: 6690 / 222,
    rules: {
      hang: false,
      compressPunct: true,
      charGrid: true,
      gridExtra: 2 / 222,
      noStart: "!),.?]}、。〉》」』】〕！），．？］｝｡｣､ﾞﾟ",
      noEnd: "([{〈《「『【〔（［｛｢",
    },
  };
  assert.deepEqual(lens(F(30) + "」", fmtB), [29, 2]); // ぶら下げも押し込みもしない
  assert.deepEqual(lens(F(30) + "、" + F(5), fmtB), [29, 7]);
  assert.deepEqual(lens(F(29) + "。」", fmtB), [31]); // 行末の「。」」は詰めて入る
  assert.deepEqual(lens(P("あ、", 36), fmtB), [32, 4]);
});

test("終わりの印の行は一字下げのチェックから外す", () => {
  for (const l of ["（了）", "<了>", "＜了＞", "〈完〉", "了", "　（終）", "(完)"]) assert.ok(isEndMarkLine(l), l);
  for (const l of ["了解した。", "（了）と書いた", "完全", ""]) assert.ok(!isEndMarkLine(l), l);
  const issues = checkStyle("　本文。\n（了）\n<了>\n＜完＞", new Set(["indent"]) as any);
  assert.equal(issues.filter((i: any) => i.rule === "indent").length, 0);
});

test("応募先：設定の読み取り", () => {
  // 1件もなければ「汎用」（40字×30行・縦書き）だけ
  assert.deepEqual(parseEntries(undefined), [DEFAULT_ENTRY]);
  assert.deepEqual(parseEntries([]), [DEFAULT_ENTRY]);
  const list = parseEntries([
    { name: " 〇〇賞 ", format: { chars: 39, lines: 16 }, rules: { minChars: 10000, maxChars: 30000, deadline: "2027-01-31", bad: 1 } },
    { name: "応募先A", format: { wordFile: "C:\\応募\\応募先フォーマット.docx" }, rules: { maxPages: 250, pageUnit: "format" }, description: "説明" },
    { name: "〇〇賞", format: { chars: 20, lines: 20 } }, // 名前が重なる2件目は捨てる
    { name: "壊れた", format: { chars: 0, lines: 20 } }, // 字数が正しくない
    { name: "", format: { chars: 20, lines: 20 } }, // 名前がない
    { name: "規定が変", format: { chars: 20, lines: 20 }, rules: { minPages: -1, deadline: "1月31日", pageUnit: "format" } },
  ]);
  assert.deepEqual(
    list.map((e) => e.name),
    ["〇〇賞", "応募先A", "規定が変"]
  );
  assert.deepEqual(list[0].format, { chars: 39, lines: 16, vertical: true, font: "ＭＳ 明朝", marginMm: 25 });
  assert.deepEqual(list[0].rules, { minChars: 10000, maxChars: 30000, deadline: "2027-01-31" });
  assert.deepEqual(list[1].format, { wordFile: "C:\\応募\\応募先フォーマット.docx" });
  assert.deepEqual(list[1].rules, { maxPages: 250, pageUnit: "format" });
  assert.equal(list[1].description, "説明");
  assert.equal(list[2].rules, undefined); // 正しい値が1つもなければ規定なし
  assert.ok(isWordFormat(list[1].format) && !isWordFormat(list[0].format));
});

test("応募先：保存する前の確かめ", () => {
  const others = parseEntries([{ name: "汎用", format: { chars: 40, lines: 30 } }, { name: "応募先A", format: { wordFile: "C:\\a.docx" } }]);
  const grid = (chars: number, lines: number, marginMm = 25) => ({ name: "新しい賞", format: { chars, lines, marginMm } });
  assert.equal(validateEntry(grid(40, 30), others), undefined);
  assert.equal(validateEntry({ ...grid(40, 30), name: "　" }, others), "名前を入れてください。");
  assert.equal(validateEntry({ ...grid(40, 30), name: "応募先A" }, others), "「応募先A」という応募先はもうあります。");
  assert.equal(validateEntry({ ...grid(40, 30), name: "応募先A" }, others, "応募先A"), undefined); // 名前を変えずに編集
  assert.equal(validateEntry(grid(0, 30), others), "字数と行数は1以上の整数で入れてください。");
  assert.equal(validateEntry(grid(40, 30, 70), others), "余白は5〜60mmで入れてください。");
  assert.equal(validateEntry({ name: "W", format: { wordFile: "" } }, others), "Word ファイルを選んでください。");
  assert.equal(validateEntry({ name: "W", format: { wordFile: "C:\\a.doc" } }, others), "Word ファイルは .docx を選んでください。");
  assert.equal(validateEntry({ ...grid(40, 30), rules: { minChars: 5, maxChars: 1 } }, others), "文字数の下限が上限より大きくなっています。");
  assert.deepEqual(presetOf("新しい賞", { chars: 39, lines: 16 }), { name: "新しい賞", chars: 39, lines: 16, vertical: true, font: "ＭＳ 明朝", marginMm: 25, description: undefined });
});

test("Word 出力のファイル名：原稿のファイル名_応募先の名前", () => {
  assert.equal(outputFileName("原稿", "汎用"), "原稿_汎用.docx");
  assert.equal(outputFileName("原稿", "〇〇小説賞"), "原稿_〇〇小説賞.docx");
  // Windows のファイル名に使えない文字は全角にする
  assert.equal(outputFileName("原稿", 'A/B\\C:D*E?F"G<H>I|J'), "原稿_A／B＼C：D＊E？F＂G＜H＞I｜J.docx");
  // 最後の空白とピリオドは取り除く。何も残らなければ「応募先」
  assert.equal(outputFileName("原稿", "賞 ..."), "原稿_賞.docx");
  assert.equal(outputFileName("原稿", "..."), "原稿_応募先.docx");
});

test("alignNumber：数字幅とカンマ幅の空白で右寄せにする", () => {
  const F = "\u2007", P = "\u2008";
  assert.equal(alignNumber(819, 5), P + F + F + "819");
  assert.equal(alignNumber(1164, 5), F + "1,164");
  assert.equal(alignNumber(12345, 5), "12,345");
  assert.equal(alignNumber(123456, 5), "123,456");
  assert.equal(alignNumber(9, 2), F + "9");
  assert.equal(alignNumber(10, 2), "10");
  assert.equal(alignNumber(5, 1), "5");
});
