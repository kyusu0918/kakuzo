// ステータスバーの表示（仕様書 7・8章）
import * as vscode from "vscode";
import { countCharsWithSpaces, formatGenko, formatNumber, formatSignedGenko, formatSignedNumber } from "./core/count";
import { summarizeRules } from "./core/rules";
import { dayBoundary } from "./config";
import { isTargetDocument } from "./target";
import { Selection } from "./selection";
import { Tracker } from "./tracker";

export class StatusView implements vscode.Disposable {
  private readonly count: vscode.StatusBarItem;
  private readonly today: vscode.StatusBarItem;
  private readonly rules: vscode.StatusBarItem;

  constructor(
    private readonly tracker: Tracker,
    private readonly selection: Selection
  ) {
    // 優先度を付けず、エラー・警告の数の右に並べる（作った順に、枚数→今日）
    this.count = vscode.window.createStatusBarItem("kakuzo.count", vscode.StatusBarAlignment.Left);
    this.count.name = "kakuzo：枚数・文字数";
    this.count.command = "kakuzo.openPreview";
    this.today = vscode.window.createStatusBarItem("kakuzo.today", vscode.StatusBarAlignment.Left);
    this.today.name = "kakuzo：今日の進捗";
    this.rules = vscode.window.createStatusBarItem("kakuzo.rules", vscode.StatusBarAlignment.Left);
    this.rules.name = "kakuzo：応募規定";
    this.rules.command = "kakuzo.panel.focus";
  }

  dispose(): void {
    this.count.dispose();
    this.today.dispose();
    this.rules.dispose();
  }

  update(): void {
    const doc = vscode.window.activeTextEditor?.document;
    const active = isTargetDocument(doc) ? doc : undefined;

    // 枚数・文字数（開いている対象ファイルのみ）
    const m = active ? this.tracker.get(active.uri) : undefined;
    if (active && m) {
      this.count.text = `$(file-text) ${formatGenko(m.genkoLines)}（${formatNumber(m.chars)}字）`;
      this.count.tooltip = "原稿用紙換算（20字×20行・空行込み）と本文の文字数（スペースを含めない）。クリックでプレビューを開きます";
      this.count.show();
    } else {
      this.count.hide();
    }

    // 今日の進捗
    const diff = active ? this.tracker.diff(active.uri) : undefined;
    if (diff) {
      const label = "今日";
      this.today.text = `$(edit) ${label} ${formatSignedGenko(diff.genkoLines)}（${formatSignedNumber(diff.chars)}字）`;
      this.today.tooltip = new vscode.MarkdownString(
        `**今日の進捗**\n\n開いている原稿の、今日最初に数えたときからの増減\n\n区切り時刻：${dayBoundary()}`
      );
      this.today.show();
    } else {
      this.today.hide();
    }
    // 応募規定（パネルで選んでいる書式に規定があるときだけ）
    const base = this.selection.current();
    const summary =
      active && m && base
        ? summarizeRules({ ...m, charsWithSpaces: countCharsWithSpaces(active.getText()) }, base.rules)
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
  }
}
