// サイドバーパネル（仕様書 10章）
// 並び：書いている間に見る欄（表示・今日の進捗）→ 応募の準備の流れ（応募先・書式 → プレビュー → Word出力）
// 操作の決まり：ボタン＝その場で何かが起きる操作、「…」付きのリンク＝設定画面や入力欄を開くだけ
import * as path from "node:path";
import * as vscode from "vscode";
import {
  estimate,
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
  measure,
} from "./core/count";
import { deadlineInfo, hasRules, judgeChars, judgePageRule, rangeText } from "./core/rules";
import { isWordFormat, outputFileName, parseEntry, validateEntry, type Entry } from "./core/entries";
import { STYLE_RULES, type StyleRule } from "./core/style";
import {
  color,
  dayBoundary,
  defaultEntryName,
  entries,
  overwriteSetting,
  previewFontRaw,
  rubyAlign,
  targetFoldersRaw,
  saveEntries,
  setDefaultEntryName,
  showDialogueColor,
  showFullWidthSpace,
  enabledStyleRules,
  genkoKinsoku,
  setTxtSuggestOff,
  txtSuggestOff,
  updateSetting,
} from "./config";
import { SWATCH } from "./decorations";
import { convertDocument, describePreset, presetFontPt } from "./convert";
import { Preview } from "./preview";
import { gridOf, Selection } from "./selection";
import { isTargetDocument } from "./target";
import { Tracker } from "./tracker";

type Msg =
  | { type: "ready" }
  | { type: "toggle"; key: "showDialogueColor" | "showFullWidthSpace" | "genkoKinsoku"; value: boolean }
  | { type: "txtSuggestOff"; value: boolean }
  | { type: "reset" }
  | { type: "select"; name: string }
  | { type: "title"; value: string }
  | { type: "cover"; value: boolean }
  | { type: "saveEntry"; original?: string; entry: unknown; makeDefault: boolean }
  | { type: "deleteEntry"; name: string }
  | { type: "pickWordFile"; current?: string }
  | { type: "setColor"; key: string; value: string }
  | { type: "setTargetFolders"; items: string[] }
  | { type: "setDayBoundary"; value: string }
  | { type: "setRubyAlign"; value: string }
  | { type: "setOverwrite"; value: string }
  | { type: "setPreviewFont"; value: string }
  | { type: "setCheck"; key: StyleRule; value: boolean }
  | { type: "openPreview" }
  | { type: "convert" }
  ;

export class PanelProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewId = "kakuzo.panel";
  private view: vscode.WebviewView | undefined;
  /** パネルの対象。サイドバーを操作している間も、直前の原稿を対象のままにする */
  private target: vscode.TextDocument | undefined;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly tracker: Tracker,
    private readonly selection: Selection,
    private readonly preview: Preview
  ) {
    this.followEditor(vscode.window.activeTextEditor);
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  /** アクティブなエディタが変わったとき */
  followEditor(editor: vscode.TextEditor | undefined): void {
    if (editor) {
      this.target = isTargetDocument(editor.document) ? editor.document : undefined;
    } else if (this.target?.isClosed) {
      this.target = undefined;
    }
    this.refresh();
  }

  /** 少し間を置いてまとめて更新する */
  refresh(delay = 200): void {
    if (!this.view) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.post();
    }, delay);
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = html(view.webview);
    view.webview.onDidReceiveMessage((m: Msg) => void this.onMessage(m));
    view.onDidChangeVisibility(() => view.visible && this.refresh(0));
    view.onDidDispose(() => (this.view = undefined));
  }

  private async onMessage(m: Msg): Promise<void> {
    switch (m.type) {
      case "ready":
        break;
      case "toggle":
        await updateSetting(m.key, m.value);
        break;
      case "txtSuggestOff":
        await setTxtSuggestOff(m.value);
        break;
      case "reset":
        await vscode.commands.executeCommand("kakuzo.resetProgress", this.target?.uri);
        break;
      case "select":
        await this.selection.select(m.name);
        break;
      case "title":
        if (this.target) await this.selection.setTitle(this.target.uri.fsPath, m.value);
        break;
      case "cover":
        await this.selection.setFillCover(m.value);
        break;
      case "saveEntry": {
        const error = await this.saveEntry(m.original, m.entry, m.makeDefault);
        await this.view?.webview.postMessage({ type: "entrySaved", ok: error === undefined, error });
        break;
      }
      case "deleteEntry":
        if (await this.deleteEntry(m.name)) await this.view?.webview.postMessage({ type: "entryDeleted" });
        break;
      case "pickWordFile":
        await this.pickWordFile(m.current);
        break;
      case "setColor":
        if (/^(kagikakko|nijuKagikakko|yamakakko|rubyNotation|fullWidthSpace)$/.test(m.key))
          await updateSetting(`color.${m.key}`, m.value);
        break;
      case "setTargetFolders":
        await this.setTargetFolders(m.items);
        break;
      case "setDayBoundary":
        if (/^([01]?\d|2[0-3]):[0-5]\d$/.test(m.value)) await updateSetting("dayBoundary", m.value);
        break;
      case "setRubyAlign":
        await updateSetting("rubyAlign", m.value);
        break;
      case "setOverwrite":
        await updateSetting("overwrite", m.value);
        break;
      case "setPreviewFont": {
        // フォント名だけを入れたら、CSS の書き方にする
        const v = m.value.trim();
        await updateSetting("preview.font", v === "" || /[,"']/.test(v) ? v : `"${v}", serif`);
        break;
      }
      case "setCheck":
        if (STYLE_RULES.some((r) => r.id === m.key)) await updateSetting(`check.${m.key}`, m.value);
        break;
      case "openPreview":
        this.preview.open(this.target);
        break;
      case "convert": {
        const output = this.selection.current();
        if (!this.target || this.target.isClosed) {
          void vscode.window.showWarningMessage("変換する原稿をエディタで開いてください。");
        } else if (output) {
          await convertDocument(this.target, output, this.selection);
        }
        break;
      }
    }
    this.refresh(0);
  }

  /**
   * 応募先を追加・変更して保存する。問題があれば、入力欄に出す文を返す。
   * 名前を変えたら、選んでいる応募先と既定の応募先も引き継ぐ。追加したら、その応募先を選ぶ
   */
  private async saveEntry(original: string | undefined, raw: unknown, makeDefault: boolean): Promise<string | undefined> {
    const list = entries();
    const r = (raw ?? {}) as Record<string, unknown>;
    // 字数・行数などは、確かめの前に数にしておく（空欄は確かめで引っかかる）
    const draft = { ...r, name: typeof r.name === "string" ? r.name.trim() : "" } as Entry;
    const others = list.filter((e) => e.name !== original);
    const error = validateEntry(draft, others, original);
    if (error) return error;
    const next = parseEntry(draft);
    if (!next) return "入力を読み取れませんでした。";

    const old = original !== undefined ? list.find((e) => e.name === original) : undefined;
    const updated = old ? list.map((e) => (e.name === original ? next : e)) : [...list, next];
    await saveEntries(updated);
    if (old && original !== next.name) {
      await this.selection.renameEntry(original!, next.name);
      if (defaultEntryName() === original) await setDefaultEntryName(next.name);
    }
    if (makeDefault && defaultEntryName() !== next.name) await setDefaultEntryName(next.name);
    if (!old) await this.selection.select(next.name);
    return undefined;
  }

  /** ファイル選択画面で、応募先の Word ファイルを選ぶ。選んだら入力欄に渡す */
  private async pickWordFile(current?: string): Promise<void> {
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      defaultUri: current ? vscode.Uri.file(path.dirname(current)) : undefined,
      filters: { "Word ファイル": ["docx"] },
      openLabel: "この Word ファイルを使う",
      title: "各賞が配布する応募用の Word ファイル（.docx）を選んでください",
    });
    if (picked && picked[0]) await this.view?.webview.postMessage({ type: "pickedWordFile", path: picked[0].fsPath });
  }

  /** 原稿のフォルダ名を保存する。名前だけなら「**\/名前/**」にする */
  private async setTargetFolders(items: string[]): Promise<void> {
    const globs = items
      .map((x) => x.trim())
      .filter((x) => x !== "")
      .map((x) => (/[\\/*?]/.test(x) ? x : `**/${x}/**`));
    if (globs.length === 0) {
      void vscode.window.showWarningMessage("原稿のフォルダ名を1つ以上入れてください。");
      return;
    }
    await updateSetting("targetFolders", [...new Set(globs)]);
  }

  /** 応募先を消す。消したら true */
  private async deleteEntry(name: string): Promise<boolean> {
    const list = entries();
    if (list.length <= 1) {
      void vscode.window.showWarningMessage("応募先は最低1つ必要です。");
      return false;
    }
    const answer = await vscode.window.showWarningMessage(
      `応募先「${name}」を削除しますか？（書式と規定も消えます。Word ファイルは消しません）`,
      { modal: true },
      "削除"
    );
    if (answer !== "削除") return false;
    const rest = list.filter((e) => e.name !== name);
    await saveEntries(rest);
    if (defaultEntryName() === name) await setDefaultEntryName(rest[0].name);
    await this.selection.entryDeleted(name);
    return true;
  }

  private async post(): Promise<void> {
    if (!this.view) return;
    await this.view.webview.postMessage({ type: "state", state: this.state() });
  }

  private state() {
    const doc = this.target && !this.target.isClosed ? this.target : undefined;

    // 応募先・書式
    const out = this.selection.current();
    const g = out ? gridOf(out) : undefined;
    // 20字×20行の書式は原稿用紙換算と同じなので、頁数を別に出さない
    const pageGrid = g && !(g.chars === GENKO_CHARS && g.lines === GENKO_LINES) ? g : undefined;

    // 今日の進捗（開いている原稿だけ）
    const diff = doc ? this.tracker.diff(doc.uri) : undefined;
    const fd = doc && pageGrid ? this.tracker.formatDiff(doc.uri, pageGrid.chars) : undefined;
    const today = diff
      ? {
          genko: formatSignedGenko(genkoOf(diff, genkoKinsoku())),
          pages: pageGrid && fd !== undefined ? formatSignedPages(fd, pageGrid.lines) : "",
          chars: formatSignedNumber(diff.chars),
          minus: diff.chars < 0,
        }
      : undefined;

    let format: unknown = undefined;
    let word: unknown = undefined;
    if (out) {
      const grid = gridOf(out);
      let est: unknown = undefined;
      let judged: unknown = undefined;
      if (doc && grid) {
        const e = estimate(doc.getText(), grid, grid.lines, genkoKinsoku());
        const font = out.kind === "preset" ? presetFontPt(out.preset) : { fontPt: out.format.info!.fontPt, small: false };
        est = {
          pages: `${formatPages(e.formatLines, grid.lines)}（${sheetNumber(e.formatLines, grid.lines)}頁目）`,
          genko: `${formatGenko(e.genkoLines)}（${sheetNumber(e.genkoLines, GENKO_LINES)}枚目）`,
          chars: formatNumber(e.chars),
          charsWithSpaces: formatNumber(e.charsWithSpaces),
          fontPt: font.fontPt,
          small: font.small,
        };
        const r = out.rules;
        const j: Record<string, unknown> = {};
        const pr = judgePageRule({ genkoLines: e.genkoLines, formatLines: e.formatLines }, r, grid);
        if (pr) j.pages = { value: pr.value, range: pr.range, label: pr.label, ...pr.res };
        if (r.minChars !== undefined || r.maxChars !== undefined) {
          j.chars = {
            value: `${formatNumber(e.chars)}字`,
            withSpaces: `${formatNumber(e.charsWithSpaces)}字`,
            range: rangeText(r.minChars, r.maxChars, "字"),
            ...judgeChars(e.chars, e.charsWithSpaces, r.minChars, r.maxChars),
          };
        }
        judged = Object.keys(j).length > 0 ? j : undefined;
      }

      let size: string;
      let warning = "";
      if (out.kind === "preset") {
        size = describePreset(out.preset);
      } else {
        const file = path.basename(out.format.uri.fsPath);
        const i = out.format.info;
        size = i ? `Word ファイル（${file}）・推定 ${i.chars}字×${i.lines}行・${i.vertical ? "縦書き" : "横書き"}` : `Word ファイル（${file}）`;
        if (i?.placeholder === "end") warning = "本文の目印が見つからないため、文書の末尾に追加します。";
        else if (!i) warning = out.format.error ? `${out.format.error}。` : "読み取り中…";
      }

      const e = out.entry;
      format = {
        entries: entries().map((x) => x.name),
        selected: out.name,
        isDefault: defaultEntryName() === out.name,
        // 編集の入力欄に入れる値
        entry: {
          name: e.name,
          type: isWordFormat(e.format) ? "word" : "grid",
          grid: isWordFormat(e.format) ? undefined : e.format,
          wordFile: isWordFormat(e.format) ? e.format.wordFile : "",
          rules: e.rules ?? {},
          description: e.description ?? "",
        },
        size,
        description: e.description ?? "",
        warning,
        rules: out.rules,
        hasRules: hasRules(out.rules),
        deadline: deadlineInfo(out.rules.deadline),
        judged,
        estimate: est,
      };

      const stem = doc ? path.basename(doc.uri.fsPath, path.extname(doc.uri.fsPath)) : "";
      word = {
        kind: out.kind,
        fileName: doc ? outputFileName(stem, out.name) : "",
        title: doc ? this.selection.title(doc.uri.fsPath, stem) : "",
        cover: this.selection.fillCover(),
        canConvert: out.kind === "preset" || !!out.format.info,
      };
    }

    return {
      target: doc ? { name: path.basename(doc.uri.fsPath) } : undefined,
      today,
      format,
      vertical: out ? gridOf(out)?.vertical !== false : true,
      previewNote: previewNote(out),
      previewOpen: this.preview.isOpen(),
      word,
      settings: {
        dialogue: showDialogueColor(),
        space: showFullWidthSpace(),
        genkoKinsoku: genkoKinsoku(),
        txtSuggestOff: txtSuggestOff(),
        colors: {
          kagikakko: color("kagikakko") ?? "",
          nijuKagikakko: color("nijuKagikakko") ?? "",
          yamakakko: color("yamakakko") ?? "",
          rubyNotation: color("rubyNotation") ?? "",
          fullWidthSpace: color("fullWidthSpace") ?? "",
        },
        swatch: SWATCH,
        targetFolders: targetFoldersRaw().map((g) => {
          const m = /^\*\*\/([^*?/\\]+)\/\*\*$/.exec(g);
          return m ? m[1] : g;
        }),
        dayBoundary: dayBoundary(),
        rubyAlign: rubyAlign(),
        overwrite: overwriteSetting(),
        previewFont: previewFontRaw(),
        checks: (() => {
          const on = enabledStyleRules();
          return STYLE_RULES.map((r) => ({ id: r.id, label: r.label, on: on.has(r.id) }));
        })(),
      },
    };
  }
}

/** プレビューの欄の説明（例：「40字×30行・縦書きで、ページを区切って表示します」） */
function previewNote(out: ReturnType<Selection["current"]>): string {
  const g = out ? gridOf(out) : undefined;
  if (!out || !g) return "書式を読み取れないため、表示できません。";
  const size = `${g.chars}字×${g.lines}行・${g.vertical ? "縦書き" : "横書き"}`;
  const head = out.name === `${g.chars}字×${g.lines}行` ? size : `${out.name}（${size}）`;
  return `${head}で、ページを区切って表示します。`;
}

function nonce(): string {
  let s = "";
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 32; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function html(webview: vscode.Webview): string {
  const n = nonce();
  return /* html */ `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${n}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
  body { padding: 0 12px 16px; font-size: var(--vscode-font-size); color: var(--vscode-foreground); }
  .target { margin: 10px 0 6px; padding: 6px 8px; background: var(--vscode-textBlockQuote-background); border-left: 3px solid var(--vscode-textLink-foreground); word-break: break-all; }
  .target.none { border-left-color: var(--vscode-disabledForeground); color: var(--vscode-descriptionForeground); }
  details { margin-top: 10px; }
  summary { cursor: pointer; font-weight: 600; padding: 4px 0; user-select: none; }
  .row { margin: 6px 0; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  label { cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
  .big { font-size: 1.15em; font-weight: 600; margin: 6px 0; }
  .minus { color: var(--vscode-editorWarning-foreground); }
  .note { color: var(--vscode-descriptionForeground); font-size: 0.92em; }
  .warn { color: var(--vscode-editorWarning-foreground); }
  .sub { margin: 12px 0 4px; color: var(--vscode-descriptionForeground); font-size: 0.92em; border-bottom: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); }
  button { width: 100%; margin: 6px 0 2px; padding: 5px 8px; border: 1px solid var(--vscode-button-border, transparent); background: var(--vscode-button-background); color: var(--vscode-button-foreground); cursor: pointer; border-radius: 2px; font-family: inherit; }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  button.small { width: auto; margin: 0; padding: 2px 10px; }
  button:disabled { opacity: 0.5; cursor: default; }
  /* 設定画面や入力欄を開くだけのもの */
  a.open { color: var(--vscode-textLink-foreground); cursor: pointer; text-decoration: none; font-size: 0.92em; }
  a.open:hover { text-decoration: underline; }
  .links { display: flex; flex-direction: column; gap: 3px; margin-top: 8px; }
  select, input[type=text], input[type=number] { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, transparent)); padding: 3px 4px; font-family: inherit; }
  select { flex: 1; min-width: 0; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border-color: var(--vscode-dropdown-border); }
  input[type=text] { flex: 1; min-width: 0; }
  input[type=number] { width: 5.5em; }
  .k { min-width: 3.5em; color: var(--vscode-descriptionForeground); }
  .bar { height: 8px; background: var(--vscode-input-background); border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); margin: 4px 0 2px; }
  .bar > div { height: 100%; background: var(--vscode-progressBar-background); }
  .rule { margin: 8px 0; }
  .rule .msg { font-size: 0.92em; }
  .near .bar > div { background: var(--vscode-editorWarning-foreground); }
  .near .msg { color: var(--vscode-editorWarning-foreground); }
  .over .bar > div, .under .bar > div { background: var(--vscode-editorError-foreground); }
  .over .msg, .under .msg { color: var(--vscode-editorError-foreground); }
  .edit { margin: 6px 0; padding: 6px 8px; border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); }
  .edit .row span.k { min-width: 3em; }
  .file { word-break: break-all; }
  .colors { margin: 0 0 6px 22px; }
  .crow { display: flex; align-items: center; gap: 8px; margin: 3px 0; }
  .crow span { min-width: 5em; color: var(--vscode-descriptionForeground); }
  input[type=color] { width: 36px; height: 20px; padding: 0; border: 1px solid var(--vscode-widget-border, transparent); background: none; cursor: pointer; }
  .k2 { min-width: 8em; color: var(--vscode-descriptionForeground); }
  .trow { display: flex; align-items: center; gap: 6px; margin: 3px 0; }
  .muted { opacity: 0.45; pointer-events: none; }
  .plist { display: flex; justify-content: space-between; gap: 6px; padding: 2px 0; }
  .plist span.n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .plist span.a { white-space: nowrap; }
  .disabled { opacity: 0.5; pointer-events: none; }
  .hidden { display: none !important; }
  optgroup { font-style: normal; }
  /* 応募先の入力欄：左に項目名、右に中身。中身が2行になっても右の列の頭にそろえる */
  .fr { display: grid; grid-template-columns: 4.5em minmax(0, 1fr); column-gap: 6px; align-items: center; margin: 6px 0; }
  .fr > .k { min-width: 0; }
  .fr > .v { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; min-width: 0; }
  .fr > .v.nw { flex-wrap: nowrap; }
  .fr > .v.col { flex-direction: column; align-items: flex-start; gap: 3px; }
  .fr > .v > input[type=number] { flex: 1 1 0; width: auto; min-width: 2.5em; }
  .fr > .v > input[type=number].short { flex: 0 1 5em; }
  .fr > .v > input[type=date] { flex: 1 1 8.5em; min-width: 0; }
  .fr > .v > input[type=time] { flex: 1 1 5.5em; min-width: 0; }
  .fr > .v > .u { flex: none; }
  .fnote { margin: 2px 0 6px calc(4.5em + 6px); }
  /* 見出しの中の小見出し（前の説明文と離す） */
  .lbl { margin-top: 12px; }
</style>
</head>
<body>
  <div id="target" class="target none">原稿を開いてください。</div>

  <details open id="secToday">
    <summary>今日の進捗</summary>
    <div class="big" id="today">—</div>
    <button class="secondary" id="reset">今日の進捗をリセット</button>
  </details>

  <details open id="secFormat">
    <summary>応募先・書式</summary>
    <div class="row"><select id="format"></select><a class="open" id="editEntry">編集…</a></div>
    <div id="formatHead">
      <div class="note" id="size"></div>
      <div class="note" id="description"></div>
      <div class="note warn hidden" id="warning" style="white-space: pre-line"></div>
    </div>

    <div class="edit hidden" id="entryForm">
      <div class="fr"><span class="k">名前</span><div class="v"><input type="text" id="eName" placeholder="例：〇〇小説賞"></div></div>
      <div class="fr"><span class="k">書式</span><div class="v col">
        <label><input type="radio" name="eType" value="grid" id="eTypeGrid"> 字数×行数を指定</label>
        <label><input type="radio" name="eType" value="word" id="eTypeWord"> Word ファイル</label></div></div>
      <div id="eGrid">
        <div class="fr"><span class="k"></span><div class="v nw"><input type="number" id="eChars" min="1"><span class="u">字 ×</span><input type="number" id="eLines" min="1"><span class="u">行</span></div></div>
        <div class="fr"><span class="k">向き</span><div class="v"><select id="eVertical"><option value="1">縦書き</option><option value="0">横書き</option></select></div></div>
        <div class="fr"><span class="k">フォント</span><div class="v"><select id="eFontSel" class="fontsel"></select></div></div>
        <div class="fr hidden" id="eFontOtherRow"><span class="k"></span><div class="v"><input type="text" id="eFontOther" placeholder="フォント名を入力"></div></div>
        <div class="note fnote">Wordで開く人のパソコンにないフォントは、別のフォントで表示されます。ＭＳ 明朝・游明朝はWindowsに標準で入っています。</div>
        <div class="fr"><span class="k">余白</span><div class="v nw"><input type="number" class="short" id="eMargin" min="5" max="60"><span class="u">mm</span></div></div>
      </div>
      <div id="eWord" class="hidden">
        <div class="fr"><span class="k"></span><div class="v"><span class="note file" id="eWordFile"></span></div></div>
        <div class="fr"><span class="k"></span><div class="v"><button class="small secondary" id="ePickWord">ファイルを選ぶ…</button></div></div>
        <div class="note fnote">各賞が配布する応募用の Word ファイル（.docx）を選びます。字数や行数は、このファイルから読み取ります。</div>
      </div>

      <div class="sub">規定</div>
      <div class="fr"><span class="k" id="pageRowLabel">枚数</span><div class="v nw"><input type="number" id="minPages" min="0" placeholder="下限"><span class="u">〜</span><input type="number" id="maxPages" min="0" placeholder="上限"><span class="u" id="pageUnitLabel">枚</span></div></div>
      <div class="fr" id="pageUnitRow"><span class="k"></span><div class="v col">
        <label><input type="radio" name="pageUnit" value="genko" id="unitGenko"> 400字詰換算の枚数</label>
        <label><input type="radio" name="pageUnit" value="format" id="unitFormat"> この書式の頁数</label></div></div>
      <div class="fr"><span class="k">文字数</span><div class="v nw"><input type="number" id="minChars" min="0" placeholder="下限"><span class="u">〜</span><input type="number" id="maxChars" min="0" placeholder="上限"><span class="u">字</span></div></div>
      <div class="fr"><span class="k">締切</span><div class="v"><input type="date" id="deadline"><input type="time" id="deadlineTime"></div></div>
      <div class="note fnote">時刻は省略できます。省略すると、その日いっぱいが締切になります。</div>
      <div class="note fnote">枚数は空行込み、文字数はスペースを含めない数で比べます。空欄は「なし」です。</div>

      <div class="sub">その他</div>
      <div class="fr"><span class="k">説明</span><div class="v"><input type="text" id="eDesc" placeholder="（省略可）選んだときに出します"></div></div>
      <div class="fr"><span class="k"></span><div class="v"><label><input type="checkbox" id="eDefault"> 新しいフォルダで最初に選ぶ</label></div></div>
      <div class="note warn hidden" id="eError"></div>
      <div class="row"><button class="small" id="eSave">保存</button><button class="small secondary" id="eCancel">やめる</button><span style="flex:1"></span><a class="open" id="eDelete">この応募先を削除</a></div>
    </div>

    <div id="formatView">
    <div class="sub">応募規定</div>
    <div class="note" id="noRules">なし</div>
    <div class="rule" id="rulePages"></div>
    <div class="rule" id="ruleChars"></div>
    <div class="note hidden" id="rulesNote">※ 数え方は賞によって異なるため目安です。</div>
    <div class="rule" id="ruleDeadline"></div>

    <div class="sub">この書式での試算</div>
    <div id="estBody" class="note">原稿を開くと表示します。</div>
    </div>
  </details>

  <details open id="secPreview">
    <summary>プレビュー</summary>
    <div class="note" id="previewNote"></div>
    <button id="openPreview">プレビューを開く</button>
  </details>

  <details open id="secWord">
    <summary>Word出力</summary>
    <div class="row note file" id="fileName"></div>
    <div id="formatFields" class="hidden">
      <div class="row"><span class="k">作品名</span><input type="text" id="title"></div>
      <div class="row"><label><input type="checkbox" id="cover"> 表紙に作品名と枚数を入れる</label></div>
      <div class="note">本名・住所などの個人情報は入れません。出力後にWordで記入してください。</div>
    </div>
    <button id="convert">Wordに出力</button>
  </details>

  <details id="secSettings">
    <summary>設定</summary>

    <div class="sub">原稿のフォルダ名</div>
    <div id="targetList"></div>
    <a class="open" id="addTarget">＋ 追加</a>
    <div class="note">この名前のフォルダの中の .txt が対象になります。</div>

    <div class="sub">エディタ</div>
    <div class="row"><label><input type="checkbox" id="space"> 全角スペースの表示</label></div>
    <div class="colors" id="spaceColors">
      <div class="crow"><span>枠の色</span><input type="color" data-color="fullWidthSpace"><a class="open" data-reset="fullWidthSpace">既定に戻す</a></div>
    </div>
    <div class="row"><label><input type="checkbox" id="dialogue"> セリフの色分け</label></div>
    <div class="colors" id="dialogueColors">
      <div class="crow"><span>「」</span><input type="color" data-color="kagikakko"><a class="open" data-reset="kagikakko">既定に戻す</a></div>
      <div class="crow"><span>『』</span><input type="color" data-color="nijuKagikakko"><a class="open" data-reset="nijuKagikakko">既定に戻す</a></div>
      <div class="crow"><span>〈〉</span><input type="color" data-color="yamakakko"><a class="open" data-reset="yamakakko">既定に戻す</a></div>
      <div class="crow"><span>ルビの記法</span><input type="color" data-color="rubyNotation"><a class="open" data-reset="rubyNotation">既定に戻す</a></div>
    </div>
    <div class="row"><label><input type="checkbox" id="txtSuggestOff"> .txt で単語の補完を出さない</label></div>
    <div class="note">原稿以外の .txt にも効きます。</div>
    <div class="note lbl">原稿作法チェック</div>
    <div id="checkList"></div>
    <div class="note">引っかかった箇所に波線を引き、「問題」パネルにも表示します。直し方が決まっているものは、電球（Ctrl+.）から直せます。</div>

    <div class="sub">数え方・今日の進捗</div>
    <div class="row"><label><input type="checkbox" id="genkoKinsoku"> 400字詰換算でも禁則処理をする</label></div>
    <div class="note">オンにすると、行頭の句読点を前の行にぶら下げるなど、原稿用紙の書き方に近い数え方になります。オフのときは禁則処理をせず、20字ごとに機械的に折り返して数えます。選んでいる書式での頁数は、Word と同じく常に禁則処理をして数えます。</div>
    <div class="note lbl">「今日」の区切り時刻</div>
    <div class="row"><input type="time" id="boundary"><span class="note">この時刻で日付が変わります。</span></div>

    <div class="sub">プレビュー</div>
    <div class="note">フォント</div>
    <div class="row"><select id="previewFontSel" class="fontsel"></select></div>
    <div class="row hidden" id="previewFontOtherRow"><input type="text" id="previewFontOther" placeholder="フォント名を入力"></div>

    <div class="sub">Word出力</div>
    <div class="note">ルビの揃え方</div>
    <div class="row">
      <select id="rubyAlign">
        <option value="distributeSpace">均等割り付け（両端に空き）</option>
        <option value="distributeLetter">均等割り付け</option>
        <option value="center">中央</option>
        <option value="left">左（上）</option>
        <option value="right">右（下）</option>
      </select></div>
    <div class="note">同じ名前のファイルがあるとき</div>
    <div class="row">
      <select id="overwrite"><option value="ask">上書きする前に確認する</option><option value="always">確認せずに上書きする</option></select></div>
  </details>

<script nonce="${n}">
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const send = (m) => vscode.postMessage(m);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  let current = null;

  $("dialogue").addEventListener("change", (e) => send({ type: "toggle", key: "showDialogueColor", value: e.target.checked }));
  $("space").addEventListener("change", (e) => send({ type: "toggle", key: "showFullWidthSpace", value: e.target.checked }));
  $("genkoKinsoku").addEventListener("change", (e) => send({ type: "toggle", key: "genkoKinsoku", value: e.target.checked }));
  $("txtSuggestOff").addEventListener("change", (e) => send({ type: "txtSuggestOff", value: e.target.checked }));
  $("reset").addEventListener("click", () => send({ type: "reset" }));
  // 設定の欄（開閉を覚えておく）
  const saved = vscode.getState() || {};
  if (saved.settingsOpen) $("secSettings").open = true;
  $("secSettings").addEventListener("toggle", () => vscode.setState({ ...(vscode.getState() || {}), settingsOpen: $("secSettings").open }));

  // 色
  const isDark = () => document.body.classList.contains("vscode-dark") || document.body.classList.contains("vscode-high-contrast");
  document.querySelectorAll("input[data-color]").forEach((el) =>
    el.addEventListener("change", (e) => send({ type: "setColor", key: e.target.dataset.color, value: e.target.value }))
  );
  document.querySelectorAll("a[data-reset]").forEach((a) =>
    a.addEventListener("click", () => send({ type: "setColor", key: a.dataset.reset, value: "" }))
  );

  // 原稿のフォルダ名
  function targetItems() { return Array.from(document.querySelectorAll("#targetList input")).map((i) => i.value); }
  $("targetList").addEventListener("change", () => send({ type: "setTargetFolders", items: targetItems() }));
  $("targetList").addEventListener("click", (e) => {
    const a = e.target.closest("a[data-remove]");
    if (!a) return;
    const items = targetItems();
    items.splice(Number(a.dataset.remove), 1);
    send({ type: "setTargetFolders", items });
  });
  $("addTarget").addEventListener("click", () => {
    const div = document.createElement("div");
    div.className = "trow";
    div.innerHTML = '<input type="text" placeholder="フォルダ名">';
    $("targetList").appendChild(div);
    div.querySelector("input").focus();
  });

  $("checkList").addEventListener("change", (e) => {
    const el = e.target.closest("input[data-check]");
    if (el) send({ type: "setCheck", key: el.dataset.check, value: el.checked });
  });
  $("boundary").addEventListener("change", (e) => e.target.value && send({ type: "setDayBoundary", value: e.target.value }));
  $("rubyAlign").addEventListener("change", (e) => send({ type: "setRubyAlign", value: e.target.value }));
  $("overwrite").addEventListener("change", (e) => send({ type: "setOverwrite", value: e.target.value }));
  // フォントの選択（よく使うものから選び、ないものは「その他」で入力する）
  const OTHER = "\u0000other";
  function fontPicker(selId, rowId, inputId, choices, onChange) {
    const sel = $(selId), row = $(rowId), input = $(inputId);
    sel.innerHTML = choices.map(([v, label]) => '<option value="' + esc(v) + '">' + esc(label) + "</option>").join("") +
      '<option value="' + OTHER + '">その他（入力する）</option>';
    sel.addEventListener("change", () => {
      const other = sel.value === OTHER;
      row.classList.toggle("hidden", !other);
      if (other) input.focus(); else if (onChange) onChange(sel.value);
    });
    input.addEventListener("change", () => { if (onChange && input.value.trim()) onChange(input.value.trim()); });
    return {
      get: () => (sel.value === OTHER ? input.value.trim() : sel.value),
      set: (v) => {
        if (document.activeElement === sel || document.activeElement === input) return;
        const known = choices.some(([c]) => c === v);
        sel.value = known ? v : OTHER;
        row.classList.toggle("hidden", known);
        if (!known) input.value = v;
      },
    };
  }
  const WORD_FONTS = [["ＭＳ 明朝", "ＭＳ 明朝"], ["游明朝", "游明朝"], ["BIZ UD明朝 Medium", "BIZ UD明朝"], ["ＭＳ ゴシック", "ＭＳ ゴシック"], ["游ゴシック", "游ゴシック"], ["BIZ UDゴシック", "BIZ UDゴシック"]];
  const PREVIEW_FONTS = [["", "明朝体（既定）"], ["游明朝", "游明朝"], ["ＭＳ 明朝", "ＭＳ 明朝"], ["BIZ UD明朝 Medium", "BIZ UD明朝"], ["ヒラギノ明朝 ProN", "ヒラギノ明朝"], ["游ゴシック", "游ゴシック"]];
  const entryFont = fontPicker("eFontSel", "eFontOtherRow", "eFontOther", WORD_FONTS, null);
  const previewFont = fontPicker("previewFontSel", "previewFontOtherRow", "previewFontOther", PREVIEW_FONTS,
    (v) => send({ type: "setPreviewFont", value: v }));

  // 応募先の追加・編集（コンボの「＋ 応募先を追加…」と「編集…」から開く）
  const ADD = "\u0000add";
  const ruleKeys = ["minPages", "maxPages", "minChars", "maxChars"];
  let editing = undefined; // 編集中の応募先の名前（追加のときは null、閉じているときは undefined）
  let wordFile = "";
  function syncUnit() {
    // 20字×20行の書式は400字詰換算と同じなので、頁数では入れさせない
    const genkoGrid = !$("eTypeWord").checked && Number($("eChars").value) === 20 && Number($("eLines").value) === 20;
    $("pageUnitRow").classList.toggle("hidden", genkoGrid);
    if (genkoGrid) $("unitGenko").checked = true;
    const pages = $("unitFormat").checked;
    $("pageUnitLabel").textContent = pages ? "頁" : "枚";
    $("pageRowLabel").textContent = pages ? "頁数" : "枚数";
  }
  function showType() {
    const word = $("eTypeWord").checked;
    $("eGrid").classList.toggle("hidden", word);
    $("eWord").classList.toggle("hidden", !word);
    $("eWordFile").textContent = wordFile || "（まだ選んでいません）";
    syncUnit();
  }
  function openEntryForm(e, isDefault) {
    editing = e ? e.name : null;
    const g = (e && e.grid) || { chars: 40, lines: 30, vertical: true, font: "ＭＳ 明朝", marginMm: 25 };
    $("eName").value = e ? e.name : "";
    $("eTypeWord").checked = !!e && e.type === "word";
    $("eTypeGrid").checked = !$("eTypeWord").checked;
    $("eChars").value = g.chars;
    $("eLines").value = g.lines;
    $("eVertical").value = g.vertical === false ? "0" : "1";
    entryFont.set(g.font || "ＭＳ 明朝");
    $("eMargin").value = g.marginMm === undefined ? 25 : g.marginMm;
    wordFile = (e && e.wordFile) || "";
    const r = (e && e.rules) || {};
    for (const k of ruleKeys) $(k).value = r[k] === undefined ? "" : r[k];
    const dl = (r.deadline || "").split("T");
    $("deadline").value = dl[0] || "";
    $("deadlineTime").value = dl[1] || "";
    $("unitFormat").checked = r.pageUnit === "format";
    $("unitGenko").checked = r.pageUnit !== "format";
    $("eDesc").value = (e && e.description) || "";
    // 既定はいつも1つあるので、既定の応募先ではチェックを外せない（ほかの応募先でチェックすると変わる）
    $("eDefault").checked = !!isDefault;
    $("eDefault").disabled = !!isDefault;
    $("eDelete").classList.toggle("hidden", !e);
    $("eError").classList.add("hidden");
    showType();
    setEditing(true);
    $("eName").focus();
  }
  // 入力欄を開いている間は、保存前の規定や試算を隠し、応募先も切り替えられないようにする
  function setEditing(on) {
    $("entryForm").classList.toggle("hidden", !on);
    $("editEntry").classList.toggle("hidden", on);
    $("formatHead").classList.toggle("hidden", on);
    $("formatView").classList.toggle("hidden", on);
    $("format").disabled = on;
  }
  function closeEntryForm() {
    editing = undefined;
    setEditing(false);
  }
  $("format").addEventListener("change", (e) => {
    const v = e.target.value;
    if (v === ADD) {
      e.target.value = current.format.selected;
      openEntryForm(null, false);
      return;
    }
    closeEntryForm();
    send({ type: "select", name: v });
  });
  $("editEntry").addEventListener("click", () => openEntryForm(current.format.entry, current.format.isDefault));
  $("eTypeGrid").addEventListener("change", showType);
  $("eTypeWord").addEventListener("change", showType);
  $("eChars").addEventListener("input", syncUnit);
  $("eLines").addEventListener("input", syncUnit);
  $("unitFormat").addEventListener("change", syncUnit);
  $("unitGenko").addEventListener("change", syncUnit);
  $("ePickWord").addEventListener("click", () => send({ type: "pickWordFile", current: wordFile || undefined }));
  $("eCancel").addEventListener("click", closeEntryForm);
  $("eDelete").addEventListener("click", () => { if (editing) send({ type: "deleteEntry", name: editing }); });
  $("eSave").addEventListener("click", () => {
    const rules = {};
    for (const k of ruleKeys) { const v = $(k).value.trim(); if (v !== "") rules[k] = Number(v); }
    if ($("deadline").value) rules.deadline = $("deadline").value + ($("deadlineTime").value ? "T" + $("deadlineTime").value : "");
    if ($("unitFormat").checked && !$("pageUnitRow").classList.contains("hidden")) rules.pageUnit = "format";
    const format = $("eTypeWord").checked
      ? { wordFile }
      : { chars: Number($("eChars").value), lines: Number($("eLines").value), vertical: $("eVertical").value === "1", font: entryFont.get(), marginMm: Number($("eMargin").value) };
    send({ type: "saveEntry", original: editing === null ? undefined : editing,
      entry: { name: $("eName").value, format, rules, description: $("eDesc").value }, makeDefault: $("eDefault").checked });
  });

  $("openPreview").addEventListener("click", () => send({ type: "openPreview" }));
  $("title").addEventListener("change", (e) => send({ type: "title", value: e.target.value }));
  $("cover").addEventListener("change", (e) => send({ type: "cover", value: e.target.checked }));
  $("convert").addEventListener("click", () => send({ type: "convert" }));

  function setValue(el, v) { if (document.activeElement !== el) el.value = v; }

  function ruleHtml(r, label, extra) {
    return '<div class="' + r.status + '">' +
      '<div>' + label + '　' + esc(r.value) + ' ／ ' + esc(r.range) + '</div>' +
      '<div class="bar"><div style="width:' + Math.round(r.ratio * 100) + '%"></div></div>' +
      '<div class="msg">' + esc(r.message) + '</div>' + (extra || '') + '</div>';
  }

  function render(s) {
    current = s;
    const t = $("target");
    if (s.target) { t.textContent = "対象：" + s.target.name; t.classList.remove("none"); }
    else { t.textContent = "原稿フォルダの .txt をエディタで開いてください。"; t.classList.add("none"); }

    // 表示

    // 今日の進捗
    $("secToday").classList.toggle("disabled", !s.target);
    const today = $("today");
    if (s.today) { today.textContent = "今日 " + s.today.genko + (s.today.pages ? "｜" + s.today.pages : "") + "（" + s.today.chars + "字）"; today.classList.toggle("minus", s.today.minus); }
    else { today.textContent = "—"; today.classList.remove("minus"); }

    // 応募先・書式
    const f = s.format;
    $("secFormat").classList.toggle("disabled", !f);
    if (f) {
      const sel = $("format");
      const opts = f.entries.map((n) => '<option value="' + esc(n) + '">' + esc(n) + "</option>").join("") +
        '<option value="' + ADD + '">＋ 応募先を追加…</option>';
      if (sel.dataset.opts !== opts) { sel.innerHTML = opts; sel.dataset.opts = opts; }
      sel.value = f.selected;
      $("size").textContent = f.size;
      $("description").textContent = f.description;
      $("description").classList.toggle("hidden", !f.description);
      $("warning").textContent = f.warning;
      $("warning").classList.toggle("hidden", !f.warning);

      const j = f.judged;
      $("noRules").classList.toggle("hidden", f.hasRules);
      $("rulesNote").classList.toggle("hidden", !j);
      $("rulePages").innerHTML = j && j.pages ? ruleHtml(j.pages, j.pages.label) : "";
      $("ruleChars").innerHTML = j && j.chars
        ? ruleHtml(j.chars, "文字数",
            '<div class="note">スペースを含める：' + esc(j.chars.withSpaces) + '（Wordの画面左下に出る数）</div>' +
            (j.chars.withSpacesWarning ? '<div class="msg">' + esc(j.chars.withSpacesWarning) + '</div>' : ''))
        : "";
      const hasCount = ruleKeys.some((k) => f.rules[k] !== undefined);
      if (hasCount && !j) $("rulePages").innerHTML = '<div class="note">原稿を開くと判定します。</div>';
      const d = f.deadline;
      $("ruleDeadline").innerHTML = d
        ? '<div class="' + (d.status === "ok" ? "ok" : d.status) + '"><div>締切　' + esc(d.dateText) + '</div><div class="msg">' + esc(d.message) + '</div></div>'
        : "";

      const e = f.estimate;
      $("estBody").innerHTML = e
        ? '<div>この書式で ' + esc(e.pages) + '・400字詰換算 ' + esc(e.genko) + '</div>' +
          '<div>本文 ' + esc(e.chars) + '字（スペースを含めると ' + esc(e.charsWithSpaces) + '字）</div>' +
          '<div>文字の大きさ 約' + esc(e.fontPt) + 'pt' + (e.small ? '（かなり小さくなります）' : '') + '</div>'
        : "原稿を開くと表示します。";

    }

    // 設定
    const st = s.settings;
    $("dialogue").checked = st.dialogue;
    $("space").checked = st.space;
    $("genkoKinsoku").checked = st.genkoKinsoku;
    $("txtSuggestOff").checked = st.txtSuggestOff;
    $("dialogueColors").classList.toggle("muted", !st.dialogue);
    $("spaceColors").classList.toggle("muted", !st.space);
    $("checkList").innerHTML = st.checks.map((c) =>
      '<div class="row"><label><input type="checkbox" data-check="' + esc(c.id) + '"' + (c.on ? " checked" : "") + '> ' + esc(c.label) + '</label></div>').join("");
    document.querySelectorAll("input[data-color]").forEach((el) => {
      const k = el.dataset.color, custom = st.colors[k];
      const fallback = isDark() ? st.swatch[k].dark : st.swatch[k].light;
      setValue(el, /^#[0-9a-fA-F]{6}$/.test(custom) ? custom : fallback);
      const reset = document.querySelector('a[data-reset="' + k + '"]');
      reset.classList.toggle("hidden", !custom);
    });
    const tl = $("targetList");
    if (!tl.contains(document.activeElement)) {
      tl.innerHTML = st.targetFolders.map((t, i) =>
        '<div class="trow"><input type="text" value="' + esc(t) + '"><a class="open" data-remove="' + i + '" title="削除">×</a></div>'
      ).join("");
    }
    setValue($("boundary"), st.dayBoundary.padStart(5, "0"));
    $("rubyAlign").value = st.rubyAlign;
    $("overwrite").value = st.overwrite;
    previewFont.set(st.previewFont);

    // プレビュー
    $("secPreview").classList.toggle("disabled", !s.target || !f);
    $("previewNote").textContent = s.previewNote || "";
    $("openPreview").textContent = "プレビューを" + (s.previewOpen ? "表示" : "開く");

    // Word出力
    const w = s.word;
    $("secWord").classList.toggle("disabled", !s.target || !w);
    if (w) {
      $("fileName").textContent = w.fileName ? "出力先：" + w.fileName : "";
      const isPreset = w.kind === "preset";
      $("formatFields").classList.toggle("hidden", isPreset);
      if (!isPreset) {
        setValue($("title"), w.title);
        $("cover").checked = w.cover;
      }
      $("convert").disabled = !w.canConvert;
    }
  }

  window.addEventListener("message", (e) => {
    const m = e.data;
    if (m.type === "state") render(m.state);
    else if (m.type === "entrySaved") {
      if (m.ok) closeEntryForm();
      else { $("eError").textContent = m.error; $("eError").classList.remove("hidden"); }
    } else if (m.type === "entryDeleted") closeEntryForm();
    else if (m.type === "pickedWordFile") {
      wordFile = m.path;
      $("eWordFile").textContent = wordFile;
      // 名前が空なら、ファイル名を名前の候補にする
      if (!$("eName").value.trim()) $("eName").value = wordFile.replace(/^.*[\\\\/]/, "").replace(/\\.docx$/i, "");
    }
  });
  send({ type: "ready" });
</script>
</body>
</html>`;
}
