// シーンの一覧を、VS Code の「アウトライン」とパンくずリストに出す（仕様書 17章）
import * as vscode from "vscode";
import { formatNumber } from "./core/count";
import { splitScenes } from "./core/scenes";
import { isTargetDocument } from "./target";

export class SceneOutline implements vscode.DocumentSymbolProvider {
  static readonly selector: vscode.DocumentSelector = [{ scheme: "file", language: "plaintext" }];

  provideDocumentSymbols(doc: vscode.TextDocument): vscode.DocumentSymbol[] {
    if (!isTargetDocument(doc)) return [];
    return splitScenes(doc.getText()).map((s, i) => {
      const last = doc.lineAt(s.endLine);
      const range = new vscode.Range(s.startLine, 0, s.endLine, last.text.length);
      // クリックしたとき、行を選択せずにシーンの先頭へカーソルを置く
      const selection = new vscode.Range(s.startLine, 0, s.startLine, 0);
      return new vscode.DocumentSymbol(
        `${i + 1}　${s.head || "（記号のみ）"}`,
        `${formatNumber(s.chars)}字`,
        vscode.SymbolKind.String,
        range,
        selection
      );
    });
  }
}
