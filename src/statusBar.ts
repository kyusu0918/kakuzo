// ステータスバーの表示（仕様書 7・8章・7.2）
import * as vscode from "vscode";
import {
  countCharsWithSpaces,
  formatGenko,
  formatNumber,
  formatPages,
  genkoOf,
  sheetNumber,
  formatSignedGenko,
  formatSignedNumber,
  formatSignedPages,
  GENKO_CHARS,
  GENKO_LINES,
} from "./core/count";
import { countFormatLines } from "./core/linebreak";
import { splitLinesKeepTrailing } from "./core/text";
import { deadlineInfo, summarizeRules } from "./core/rules";
import { dayBoundary, genkoKinsoku } from "./config";
import { isTargetDocument } from "./target";
import { gridOf, Selection } from "./selection";
import { Tracker } from "./tracker";

/** VS Code のエラー・警告の数の表示は、左寄せで優先度50。その少し下にする */
const PRIORITY = 49.9;

export class StatusView implements vscode.Disposable {
  private readonly count: vscode.StatusBarItem;
  private readonly today: vscode.StatusBarItem;
  private readonly rules: vscode.StatusBarItem;
  private readonly deadline: vscode.StatusBarItem;

  constructor(
    private readonly tracker: Tracker,
    private readonly selection: Selection
  ) {
    // エラー・警告の数（優先度50）のすぐ右に、枚数→今日→応募規定→締切の順で並べる。
    // 優先度が同じだと、先に表示されたものが左に来て並びが変わるため、少しずつ下げた値を付ける
    this.count = vscode.window.createStatusBarItem("kakuzo.count", vscode.StatusBarAlignment.Left, PRIORITY);
    this.count.name = "kakuzo：枚数・文字数";
    this.count.command = "kakuzo.openPreview";
    this.today = vscode.window.createStatusBarItem("kakuzo.today", vscode.StatusBarAlignment.Left, PRIORITY - 0.1);
    this.today.name = "kakuzo：今日の進捗";
    this.today.command = "kakuzo.panel.focus";
    this.rules = vscode.window.createStatusBarItem("kakuzo.rules", vscode.StatusBarAlignment.Left, PRIORITY - 0.2);
    this.rules.name = "kakuzo：応募規定";
    this.rules.command = "kakuzo.panel.focus";
    this.deadline = vscode.window.createStatusBarItem("kakuzo.deadline", vscode.StatusBarAlignment.Left, PRIORITY - 0.3);
    this.deadline.name = "kakuzo：締切";
    this.deadline.command = "kakuzo.panel.focus";
  }

  dispose(): void {
    this.count.dispose();
    this.today.dispose();
    this.rules.dispose();
    this.deadline.dispose();
  }

  update(): void {
    const doc = vscode.window.activeTextEditor?.document;
    const kinsoku = genkoKinsoku();
    const active = isTargetDocument(doc) ? doc : undefined;

    // 選んでいる書式（20字×20行なら原稿用紙換算と同じなので、頁数は出さない）
    const base = this.selection.current();
    const g = base ? gridOf(base) : undefined;
    const grid = g && !(g.chars === GENKO_CHARS && g.lines === GENKO_LINES) ? g : undefined;
    const gridName = grid ? `${grid.chars}字×${grid.lines}行` : "";

    // 枚数・文字数（開いている対象ファイルのみ）
    const m = active ? this.tracker.get(active.uri) : undefined;
    if (active && m) {
      const text = active.getText();
      const fl = grid ? countFormatLines(splitLinesKeepTrailing(text), grid) : undefined;
      const genko = genkoOf(m, kinsoku);
      const sheets = sheetNumber(genko, GENKO_LINES);
      const pages = grid && fl !== undefined ? `｜${formatPages(fl, grid.lines)}（${sheetNumber(fl, grid.lines)}頁目）` : "";
      this.count.text = `$(file-text) ${formatGenko(genko)}（${sheets}枚目）${pages}（${formatNumber(m.chars)}字）`;
      this.count.tooltip =
        `「枚」は20字×20行の原稿用紙換算で、空行も数えます。${kinsoku ? "句読点のぶら下げなどの禁則処理もします" : "禁則処理はしません"}。原稿用紙${sheets}枚目まで使っています` +
        (grid && fl !== undefined ? `\n「頁」は選んでいる書式の${gridName}での枚数です。${sheetNumber(fl, grid.lines)}頁目まで使っています` : "") +
        "\n最後のかっこ内は、スペースを含めない本文の文字数です。クリックでプレビューを開きます";
      this.count.show();
    } else {
      this.count.hide();
    }

    // 今日の進捗
    const diff = active ? this.tracker.diff(active.uri) : undefined;
    if (diff) {
      const label = "今日";
      const fd = grid ? this.tracker.formatDiff(active!.uri, grid.chars) : undefined;
      const pages = grid && fd !== undefined ? `｜${formatSignedPages(fd, grid.lines)}` : "";
      this.today.text = `$(edit) ${label} ${formatSignedGenko(genkoOf(diff, kinsoku))}${pages}（${formatSignedNumber(diff.chars)}字）`;
      this.today.tooltip = new vscode.MarkdownString(
        `**今日の進捗**\n\n開いている原稿の、今日最初に数えたときからの増減` +
          (pages ? `（「頁」は ${gridName} での増減）` : "") +
          `\n\n区切り時刻：${dayBoundary()}\n\nクリックでパネルを開きます`
      );
      this.today.show();
    } else {
      this.today.hide();
    }
    // 応募規定（パネルで選んでいる書式に規定があるときだけ）
    const summary =
      active && m && base
        ? summarizeRules(
            {
              ...m,
              genkoLines: genkoOf(m, kinsoku),
              charsWithSpaces: countCharsWithSpaces(active.getText()),
              formatLines: g ? countFormatLines(splitLinesKeepTrailing(active.getText()), g) : undefined,
            },
            base.rules,
            g
          )
        : undefined;
    if (summary && base) {
      // 書いている途中は下限に届かないのが普通なので、下限未満では背景色を付けない（超過・上限間近だけ目立たせる）
      const icon =
        summary.status === "ok" ? "$(pass)" : summary.status === "under" ? "$(info)" : summary.status === "near" ? "$(warning)" : "$(error)";
      this.rules.text = `${icon} ${base.name}：${summary.message}`;
      this.rules.backgroundColor =
        summary.status === "over"
          ? new vscode.ThemeColor("statusBarItem.errorBackground")
          : summary.status === "near"
            ? new vscode.ThemeColor("statusBarItem.warningBackground")
            : undefined;
      this.rules.tooltip = new vscode.MarkdownString(
        `**応募規定（${base.kind === "preset" ? "プリセット" : "応募用フォーマット"}：${base.name}）**\n\n${summary.lines.map((l) => `- ${l}`).join("\n")}\n\n数え方は賞によって異なるため目安です。クリックでパネルを開きます`
      );
      this.rules.show();
    } else {
      this.rules.hide();
    }

    // 締切（パネルで選んでいる書式に締切日があるときだけ）
    const dl = active && base ? deadlineInfo(base.rules.deadline) : undefined;
    if (dl && base) {
      this.deadline.text = `$(calendar) ${dl.statusText}`;
      this.deadline.backgroundColor =
        dl.status === "over"
          ? new vscode.ThemeColor("statusBarItem.errorBackground")
          : dl.status === "near"
            ? new vscode.ThemeColor("statusBarItem.warningBackground")
            : undefined;
      this.deadline.tooltip = `${base.name}の締切：${dl.dateText}。クリックでパネルを開きます`;
      this.deadline.show();
    } else {
      this.deadline.hide();
    }
  }
}
