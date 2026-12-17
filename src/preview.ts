// プレビュー（仕様書 9章）
import * as path from "node:path";
import * as vscode from "vscode";
import { manuscriptPages } from "./core/preview";
import { color, previewFont, showDialogueColor } from "./config";
import { gridOf, Selection } from "./selection";
import { isTargetDocument } from "./target";

/** プレビューの括弧の色（紙の色の背景なので、ライトテーマ向けの色を使う） */
const PAPER_COLORS = { kagikakko: "#2e7d32", nijuKagikakko: "#1565c0", yamakakko: "#8d5524", rt: "#555" };

/** プレビューの種類の名前（VS Code を開き直したときの復元にも使う） */
export const PREVIEW_VIEW_TYPE = "kakuzo.preview";

/** 今開いているタブの原稿（アクティブなタブが原稿でなければ、見えている原稿のタブ） */
function currentManuscript(): vscode.TextDocument | undefined {
  const active = vscode.window.activeTextEditor?.document;
  if (isTargetDocument(active)) return active;
  return vscode.window.visibleTextEditors.map((e) => e.document).find((d) => isTargetDocument(d));
}

export class Preview implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private doc: vscode.TextDocument | undefined;
  private timer: NodeJS.Timeout | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly selection: Selection) {}

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.panel?.dispose();
    for (const d of this.disposables) d.dispose();
  }

  isOpen(): boolean {
    return !!this.panel;
  }

  /** 開いている原稿のプレビューを横に開く（開いていれば、その原稿に切り替える） */
  open(doc: vscode.TextDocument | undefined): void {
    if (!isTargetDocument(doc)) {
      void vscode.window.showWarningMessage("プレビューする原稿（原稿フォルダの .txt）をエディタで開いてください。");
      return;
    }
    this.doc = doc;
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Beside, true);
    } else {
      this.attach(
        vscode.window.createWebviewPanel(
          PREVIEW_VIEW_TYPE,
          "プレビュー",
          { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
          { enableScripts: true, retainContextWhenHidden: true }
        )
      );
    }
    this.render(0);
  }

  /**
   * VS Code を開き直したとき、前に開いていたプレビューを作り直す。
   * 表示するのは、その時点で開いているタブの原稿（原稿のタブがなければ、開いたときに表示する）
   */
  restore(panel: vscode.WebviewPanel): void {
    if (this.panel) {
      // すでにプレビューがあるなら、2つ目は作らない
      panel.dispose();
      return;
    }
    panel.webview.options = { enableScripts: true };
    this.attach(panel);
    this.doc = currentManuscript();
    this.render(0);
  }

  private attach(panel: vscode.WebviewPanel): void {
    this.panel = panel;
    panel.webview.html = shell(panel.webview);
    panel.webview.onDidReceiveMessage((m) => void this.onMessage(m), undefined, this.disposables);
    panel.onDidDispose(() => (this.panel = undefined), undefined, this.disposables);
  }

  /** エディタが切り替わったとき、対象の原稿ならプレビューも切り替える */
  follow(editor: vscode.TextEditor | undefined): void {
    if (!this.panel || !editor || !isTargetDocument(editor.document) || editor.document === this.doc) return;
    this.doc = editor.document;
    this.render(0);
  }

  /** 見えているタブが変わったとき、まだ原稿を表示していなければ表示する（復元の直後など） */
  adopt(): void {
    if (!this.panel || (this.doc && !this.doc.isClosed)) return;
    const doc = currentManuscript();
    if (!doc) return;
    this.doc = doc;
    this.render(0);
  }

  /** 原稿が変わったとき（少し間を置いてまとめて更新する） */
  changed(doc: vscode.TextDocument): void {
    if (this.panel && doc === this.doc) this.render(400);
  }

  /** 設定や書式が変わったとき */
  refresh(): void {
    if (this.panel) this.render(0);
  }

  /** エディタのカーソル位置に合わせてスクロールする */
  reveal(editor: vscode.TextEditor): void {
    if (!this.panel || editor.document !== this.doc) return;
    void this.panel.webview.postMessage({ type: "reveal", line: editor.selection.active.line });
  }

  private render(delay: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.post();
    }, delay);
  }

  private async post(): Promise<void> {
    const panel = this.panel;
    if (!panel) return;
    const doc = this.doc;
    if (!doc) {
      panel.title = "プレビュー";
      void panel.webview.postMessage({ type: "render", body: "", note: "原稿のタブを開くと表示します", mode: "manuscript" });
      return;
    }
    if (doc.isClosed) {
      void panel.webview.postMessage({ type: "render", body: "", note: "原稿が閉じられました", mode: "manuscript" });
      return;
    }
    const text = doc.getText();
    const colorOn = showDialogueColor();
    const name = path.basename(doc.uri.fsPath);

    // 選んでいる書式（何文字×何行・縦横）で、ページを区切って表示する
    const out = this.selection.current();
    const grid = out ? gridOf(out) : undefined;
    if (!out || !grid) {
      panel.title = `プレビュー：${name}`;
      const reason =
        out.kind === "format"
          ? out.format.loading
            ? `応募先「${out.name}」の Word ファイルを読み取り中です`
            : `応募先「${out.name}」の Word ファイルを使えません（${out.format.error ?? "読み取れません"}）`
          : "書式がありません";
      void panel.webview.postMessage({ type: "render", body: "", note: `${name}　${reason}`, mode: "manuscript" });
      return;
    }
    const { chars, lines, vertical } = grid;
    panel.title = `プレビュー：${name}`;
    const pages = manuscriptPages(text, grid, lines, colorOn);
    const body = pages
      .map((p, i) => `<section class="page"><div class="sheet">${p.html}</div><div class="no">${i + 1}</div></section>`)
      .join("");
    // 書式の名前が「40字×30行」のように中身そのものなら、繰り返さない
    const size = `${chars}字×${lines}行・${vertical ? "縦書き" : "横書き"}`;
    const head = out.name === `${chars}字×${lines}行` ? size : `${out.name}（${size}）`;
    const note = `${name}　${head}・全${pages.length}ページ`;
    const colors = {
      k1: color("kagikakko") ?? PAPER_COLORS.kagikakko,
      k2: color("nijuKagikakko") ?? PAPER_COLORS.nijuKagikakko,
      k3: color("yamakakko") ?? PAPER_COLORS.yamakakko,
    };
    await panel.webview.postMessage({
      type: "render",
      body,
      note,
      mode: "manuscript",
      vertical,
      chars,
      lines,
      font: previewFont(),
      colors,
    });
    const editor = vscode.window.visibleTextEditors.find((e) => e.document === doc);
    if (editor) this.reveal(editor);
  }

  private async onMessage(m: { type: string; line?: number }): Promise<void> {
    if (m.type === "ready") {
      this.render(0);
    } else if (m.type === "goto" && typeof m.line === "number" && this.doc && !this.doc.isClosed) {
      // プレビューをクリックした段落の先頭へカーソルを移す
      const visible = vscode.window.visibleTextEditors.find((e) => e.document === this.doc);
      const editor = await vscode.window.showTextDocument(this.doc, {
        viewColumn: visible?.viewColumn ?? vscode.ViewColumn.One,
        preserveFocus: false,
      });
      const pos = new vscode.Position(Math.min(m.line, this.doc.lineCount - 1), 0);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }
  }
}

function nonce(): string {
  let s = "";
  const c = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 32; i++) s += c[Math.floor(Math.random() * c.length)];
  return s;
}

function shell(webview: vscode.Webview): string {
  const n = nonce();
  return /* html */ `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${n}';">
<style>
  html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; }
  body { background: #e9e5dc; color: #222; display: flex; flex-direction: column; }
  header { flex: none; padding: 4px 10px; font: 12px sans-serif; color: #555; background: #dcd7cc; border-bottom: 1px solid #c8c2b5; }
  #scroll { flex: 1; overflow: auto; }
  .k1 { color: var(--k1); } .k2 { color: var(--k2); } .k3 { color: var(--k3); }
  rt { color: #555; font-size: 0.5em; }

  /* ページはWordと同じく上から下へ並べ、下へスクロールして読む */
  .manuscript #doc { display: flex; flex-direction: column; align-items: center; gap: 24px; padding: 24px; min-width: max-content; box-sizing: border-box; }
  .page { display: flex; flex-direction: column; align-items: center; gap: 6px; }
  .sheet { background: #fbf8f1; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25); padding: 28px; font-size: 15px; line-height: 1.75;
    writing-mode: vertical-rl; height: calc(var(--chars) * 1em); width: calc(var(--lines) * 1.75em); box-sizing: content-box; }
  .horizontal .sheet { writing-mode: horizontal-tb; width: calc(var(--chars) * 1em); height: calc(var(--lines) * 1.75em); }
  .vl { white-space: nowrap; cursor: pointer; }
  .vl:hover { background: rgba(0, 0, 0, 0.04); }
  .no { font: 12px sans-serif; color: #666; }
  .flash { background: rgba(255, 200, 0, 0.25) !important; transition: background 0.8s; }
</style>
</head>
<body class="manuscript">
  <header id="note">読み込み中…</header>
  <div id="scroll"><div id="doc"></div></div>
<script nonce="${n}">
  const vscode = acquireVsCodeApi();
  const scroll = document.getElementById("scroll");
  const doc = document.getElementById("doc");
  let lastLine = -1;

  function render(m) {
    const keepLeft = scroll.scrollLeft, keepTop = scroll.scrollTop;
    const sameMode = document.body.classList.contains(m.mode);
    document.body.className = m.mode + (m.vertical === false ? " horizontal" : "");
    document.getElementById("note").textContent = m.note;
    if (m.font) doc.style.fontFamily = m.font;
    if (m.colors) for (const k of Object.keys(m.colors)) document.body.style.setProperty("--" + k, m.colors[k]);
    doc.style.setProperty("--chars", m.chars || 40);
    doc.style.setProperty("--lines", m.lines || 30);
    doc.innerHTML = m.body;
    if (sameMode) { scroll.scrollLeft = keepLeft; scroll.scrollTop = keepTop; }
    // 縦書きでページが横に収まらないときは、行の始まる右端から見せる
    else if (m.vertical !== false) scroll.scrollLeft = scroll.scrollWidth;
    if (lastLine >= 0) reveal(lastLine, false);
  }

  function reveal(line, flash) {
    lastLine = line;
    let el = null;
    // その段落の要素（なければ手前の段落）
    for (let l = line; l >= 0 && !el; l--) el = doc.querySelector('[data-line="' + l + '"]');
    if (!el) return;
    const r = el.getBoundingClientRect(), v = scroll.getBoundingClientRect();
    const visible = r.right > v.left && r.left < v.right && r.bottom > v.top && r.top < v.bottom;
    if (!visible) el.scrollIntoView({ block: "center", inline: "nearest" });
    if (flash) { el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 600); }
  }

  doc.addEventListener("click", (e) => {
    const el = e.target.closest("[data-line]");
    if (el) vscode.postMessage({ type: "goto", line: Number(el.dataset.line) });
  });

  window.addEventListener("message", (e) => {
    const m = e.data;
    if (m.type === "render") render(m);
    else if (m.type === "reveal") { if (m.line !== lastLine) reveal(m.line, false); }
  });
  vscode.postMessage({ type: "ready" });
</script>
</body>
</html>`;
}
