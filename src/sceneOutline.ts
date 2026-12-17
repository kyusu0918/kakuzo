// シーンの一覧を、VS Code の「アウトライン」とパンくずリストに出す（仕様書 17章）
import * as vscode from "vscode";
import { alignNumber } from "./core/count";
import { splitScenes } from "./core/scenes";
import { isTargetDocument } from "./target";

export class SceneOutline implements vscode.DocumentSymbolProvider {
  static readonly selector: vscode.DocumentSelector = [{ scheme: "file", language: "plaintext" }];

  provideDocumentSymbols(doc: vscode.TextDocument): vscode.DocumentSymbol[] {
    if (!isTargetDocument(doc)) return [];
    const scenes = splitScenes(doc.getText());
    // 番号はシーン数の桁数に、字数は5桁（99,999字）にそろえて右寄せにする
    const numWidth = String(scenes.length).length;
    return scenes.map((s, i) => {
      const last = doc.lineAt(s.endLine);
      const range = new vscode.Range(s.startLine, 0, s.endLine, last.text.length);
      // クリックしたとき、行を選択せずにシーンの先頭へカーソルを置く
      const selection = new vscode.Range(s.startLine, 0, s.startLine, 0);
      // 字数は名前の先頭側に入れる。補足（detail）に置くと、幅が狭いとき「…」で切れて見えないため
      return new vscode.DocumentSymbol(
        `${alignNumber(i + 1, numWidth)}　${alignNumber(s.chars, 5)}字　${s.head || "（記号のみ）"}`,
        "",
        vscode.SymbolKind.String,
        range,
        selection
      );
    });
  }
}
