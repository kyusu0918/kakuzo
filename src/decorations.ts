// セリフの色分け・ルビ記法・全角スペースの表示（仕様書 6章・6.5）
import * as vscode from "vscode";
import { BracketKind, dialogueSpans, fullWidthSpaceSpans, rubyNotationSpans, Span } from "./core/dialogue";
import { color, showDialogueColor, showFullWidthSpace } from "./config";
import { isTargetDocument } from "./target";

/** 設定が空のときの色（ライトテーマ／ダークテーマ） */
const DEFAULTS = {
  kagikakko: { light: "#2e7d32", dark: "#7fca84" }, // 緑
  nijuKagikakko: { light: "#1565c0", dark: "#6cb4f0" }, // 青
  yamakakko: { light: "#8d5524", dark: "#d4a373" }, // 茶色
  rubyNotation: { light: "#8a8a8a", dark: "#8f8f8f" }, // 灰色（ルビも校正するので、読める濃さにする）
  fullWidthSpace: { light: "rgba(120, 120, 120, 0.55)", dark: "rgba(160, 160, 160, 0.45)" },
};

type ColorKey = keyof typeof DEFAULTS;

/** パネルの色の欄に見本として出す既定の色（全角スペースの枠は半透明なので、近い不透明の色にする） */
export const SWATCH: Record<ColorKey, { light: string; dark: string }> = {
  kagikakko: DEFAULTS.kagikakko,
  nijuKagikakko: DEFAULTS.nijuKagikakko,
  yamakakko: DEFAULTS.yamakakko,
  rubyNotation: DEFAULTS.rubyNotation,
  fullWidthSpace: { light: "#a6a6a6", dark: "#6e6e6e" },
};

function themed(key: ColorKey, make: (c: string) => vscode.ThemableDecorationRenderOptions): vscode.DecorationRenderOptions {
  const custom = color(key);
  if (custom) return make(custom);
  return { light: make(DEFAULTS[key].light), dark: make(DEFAULTS[key].dark) };
}

export class Decorator implements vscode.Disposable {
  private types: Record<BracketKind | "rubyNotation" | "fullWidthSpace", vscode.TextEditorDecorationType> | undefined;
  private timers = new Map<vscode.TextEditor, NodeJS.Timeout>();

  constructor() {
    this.createTypes();
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.disposeTypes();
  }

  private createTypes(): void {
    this.types = {
      kagikakko: vscode.window.createTextEditorDecorationType(themed("kagikakko", (c) => ({ color: c }))),
      nijuKagikakko: vscode.window.createTextEditorDecorationType(themed("nijuKagikakko", (c) => ({ color: c }))),
      yamakakko: vscode.window.createTextEditorDecorationType(themed("yamakakko", (c) => ({ color: c }))),
      rubyNotation: vscode.window.createTextEditorDecorationType(themed("rubyNotation", (c) => ({ color: c }))),
      fullWidthSpace: vscode.window.createTextEditorDecorationType(
        themed("fullWidthSpace", (c) => ({ border: `1px solid ${c}`, borderRadius: "2px" }))
      ),
    };
  }

  private disposeTypes(): void {
    if (!this.types) return;
    for (const t of Object.values(this.types)) t.dispose();
    this.types = undefined;
  }

  /** 色の設定が変わったときに作り直す */
  rebuild(): void {
    this.disposeTypes();
    this.createTypes();
    this.updateAll();
  }

  updateAll(): void {
    for (const editor of vscode.window.visibleTextEditors) this.update(editor);
  }

  /** 入力のたびではなく、少し間を置いてまとめて更新する */
  schedule(doc: vscode.TextDocument): void {
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document !== doc) continue;
      const t = this.timers.get(editor);
      if (t) clearTimeout(t);
      this.timers.set(
        editor,
        setTimeout(() => {
          this.timers.delete(editor);
          this.update(editor);
        }, 150)
      );
    }
  }

  update(editor: vscode.TextEditor): void {
    const types = this.types;
    if (!types) return;
    const target = isTargetDocument(editor.document);
    const dialogue = target && showDialogueColor();
    const space = target && showFullWidthSpace();

    const ranges: Record<keyof typeof types, vscode.Range[]> = {
      kagikakko: [],
      nijuKagikakko: [],
      yamakakko: [],
      rubyNotation: [],
      fullWidthSpace: [],
    };
    if (dialogue || space) {
      const doc = editor.document;
      const toRange = (line: number, s: Span) => new vscode.Range(line, s.start, line, s.end);
      for (let i = 0; i < doc.lineCount; i++) {
        const text = doc.lineAt(i).text;
        if (text.length === 0) continue;
        if (dialogue) {
          for (const s of dialogueSpans(text)) ranges[s.kind].push(toRange(i, s));
          for (const s of rubyNotationSpans(text)) ranges.rubyNotation.push(toRange(i, s));
        }
        if (space) {
          for (const s of fullWidthSpaceSpans(text)) ranges.fullWidthSpace.push(toRange(i, s));
        }
      }
    }
    for (const key of Object.keys(types) as (keyof typeof types)[]) {
      editor.setDecorations(types[key], ranges[key]);
    }
  }
}
