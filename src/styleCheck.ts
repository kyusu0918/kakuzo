// 原稿作法のチェックを、エディタの波線と「問題」パネルに出す（仕様書 16章）
import * as vscode from "vscode";
import { enabledStyleRules } from "./config";
import { checkStyle, StyleIssue, StyleRule } from "./core/style";
import { isTargetDocument } from "./target";

const SOURCE = "kakuzo";

export class StyleChecker implements vscode.Disposable, vscode.CodeActionProvider {
  static readonly kinds = [vscode.CodeActionKind.QuickFix];
  private readonly diagnostics = vscode.languages.createDiagnosticCollection(SOURCE);
  private readonly timers = new Map<string, NodeJS.Timeout>();

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.diagnostics.dispose();
  }

  /** 入力のたびではなく、少し間を置いて調べ直す */
  schedule(doc: vscode.TextDocument): void {
    const key = doc.uri.toString();
    const t = this.timers.get(key);
    if (t) clearTimeout(t);
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        this.check(doc);
      }, 400)
    );
  }

  check(doc: vscode.TextDocument): void {
    if (doc.isClosed || !isTargetDocument(doc)) {
      this.diagnostics.delete(doc.uri);
      return;
    }
    const rules = enabledStyleRules();
    const list = rules.size === 0 ? [] : checkStyle(doc.getText(), rules).map(toDiagnostic);
    this.diagnostics.set(doc.uri, list);
  }

  /** 開いている原稿をすべて調べ直す（設定を変えたときなど） */
  checkAll(): void {
    this.diagnostics.clear();
    for (const doc of vscode.workspace.textDocuments) this.check(doc);
  }

  forget(doc: vscode.TextDocument): void {
    this.diagnostics.delete(doc.uri);
  }

  provideCodeActions(doc: vscode.TextDocument, _range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
    const actions: vscode.CodeAction[] = [];
    for (const d of context.diagnostics) {
      if (d.source !== SOURCE) continue;
      // その行だけを調べ直して、同じ箇所の直し方を探す
      const line = d.range.start.line;
      const issue = checkStyle(doc.lineAt(line).text, new Set([d.code as StyleRule])).find(
        (i) => i.start === d.range.start.character
      );
      if (!issue || issue.fix === undefined) continue;
      const action = new vscode.CodeAction(fixTitle(issue), vscode.CodeActionKind.QuickFix);
      action.edit = new vscode.WorkspaceEdit();
      action.edit.replace(doc.uri, new vscode.Range(line, issue.start, line, issue.end), issue.fix);
      action.diagnostics = [d];
      action.isPreferred = true;
      actions.push(action);
    }
    return actions;
  }
}

function fixTitle(i: StyleIssue): string {
  switch (i.rule) {
    case "spaceAfterMark":
      return "後に全角スペースを入れる";
    case "periodBeforeBracket":
      return "「。」を消す";
    case "indent":
      return "一字下げにする";
    default:
      return `「${i.fix}」にする`;
  }
}

function toDiagnostic(i: StyleIssue): vscode.Diagnostic {
  const range = new vscode.Range(i.line, i.start, i.line, Math.max(i.end, i.start + 1));
  const d = new vscode.Diagnostic(range, i.message, vscode.DiagnosticSeverity.Information);
  d.source = SOURCE;
  d.code = i.rule;
  return d;
}
