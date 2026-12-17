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
import { deadlineInfo, hasRules, judgeChars, judgePageRule, rangeText, RuleSet } from "./core/rules";
import { STYLE_RULES, type StyleRule } from "./core/style";
import {
  color,
  dayBoundary,
  defaultPresetName,
  overwriteSetting,
  previewFontRaw,
  rubyAlign,
  targetFoldersRaw,
  formatFolder,
  presets,
  renameRules,
  savePresets,
  setDefaultPresetName,
  setRules,
  showDialogueColor,
  showFullWidthSpace,
  enabledStyleRules,
  genkoKinsoku,
  setTxtSuggestOff,
  txtSuggestOff,
  updateSetting,
} from "./config";
import type { Preset } from "./core/docx";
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
  | { type: "select"; kind: "preset" | "format"; name: string }
  | { type: "rules"; rules: RuleSet }
  | { type: "title"; value: string }
  | { type: "cover"; value: boolean }
  | { type: "savePreset"; original?: string; preset: Preset }
  | { type: "deletePreset"; name: string }
  | { type: "setDefaultPreset"; name: string }
  | { type: "setColor"; key: string; value: string }
  | { type: "pickFormatFolder" }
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
        await this.selection.select(m.kind, m.name);
        break;
      case "rules": {
        const out = this.selection.current();
        if (out) await setRules(out.name, clean(m.rules));
        break;
      }
      case "title":
        if (this.target) await this.selection.setTitle(this.target.uri.fsPath, m.value);
        break;
      case "cover":
        await this.selection.setFillCover(m.value);
        break;
      case "savePreset":
        await this.savePreset(m.original, m.preset);
        break;
      case "deletePreset":
        await this.deletePreset(m.name);
        break;
      case "setDefaultPreset":
        await setDefaultPresetName(m.name);
        break;
      case "setColor":
        if (/^(kagikakko|nijuKagikakko|yamakakko|rubyNotation|fullWidthSpace)$/.test(m.key))
          await updateSetting(`color.${m.key}`, m.value);
        break;
      case "pickFormatFolder":
        await this.pickFormatFolder();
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

  /** プリセットを追加・変更して保存する。名前を変えたら、応募規定と選択も引き継ぐ */
  private async savePreset(original: string | undefined, p: Preset): Promise<void> {
    const name = (p.name ?? "").trim();
    const chars = Math.floor(Number(p.chars));
    const lines = Math.floor(Number(p.lines));
    const margin = Number(p.marginMm);
    const list = presets();
    if (name === "") return void vscode.window.showWarningMessage("プリセットの名前を入れてください。");
    if (!(chars > 0 && lines > 0)) return void vscode.window.showWarningMessage("字数と行数は1以上の数を入れてください。");
    if (!(margin >= 5 && margin <= 60)) return void vscode.window.showWarningMessage("余白は5〜60mmの間で入れてください。");
    if (name !== original && list.some((x) => x.name === name))
      return void vscode.window.showWarningMessage(`「${name}」という名前のプリセットはすでにあります。`);
    if (name !== original && this.selection.formats.get(name))
      return void vscode.window.showWarningMessage(`「${name}」は応募用フォーマットと同じ名前です。別の名前にしてください。`);

    const old = original !== undefined ? list.find((x) => x.name === original) : undefined;
    const next: Preset = {
      name,
      chars,
      lines,
      vertical: p.vertical !== false,
      font: (p.font ?? "").trim() || "ＭＳ 明朝",
      marginMm: margin,
    };
    const description = (p.description ?? "").trim();
    if (description !== "") next.description = description;
    const updated = old ? list.map((x) => (x.name === original ? next : x)) : [...list, next];
    await savePresets(updated);
    if (old && original !== name) {
      await renameRules(original!, name);
      await this.selection.renamePreset(original!, name);
      if (defaultPresetName() === original) await setDefaultPresetName(name);
    }
    if (!old) await this.selection.select("preset", name);
  }

  /** フォルダ選択画面で、応募用フォーマットのフォルダを選ぶ */
  private async pickFormatFolder(): Promise<void> {
    const current = this.selection.formats.folderUri();
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      defaultUri: current,
      openLabel: "このフォルダを使う",
      title: "応募用フォーマット（.docx）を置いたフォルダを選んでください",
    });
    if (picked && picked[0]) await updateSetting("formatFolder", picked[0].fsPath);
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

  private async deletePreset(name: string): Promise<void> {
    const list = presets();
    if (list.length <= 1) return void vscode.window.showWarningMessage("プリセットは最低1つ必要です。");
    const answer = await vscode.window.showWarningMessage(
      `プリセット「${name}」を削除しますか？（このプリセットの応募規定も消えます）`,
      { modal: true },
      "削除"
    );
    if (answer !== "削除") return;
    const rest = list.filter((x) => x.name !== name);
    await savePresets(rest);
    await renameRules(name, undefined);
    if (defaultPresetName() === name) await setDefaultPresetName(rest[0].name);
    await this.selection.presetDeleted(name);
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
        size = `プリセット・${describePreset(out.preset)}`;
      } else if (out.format.info) {
        const i = out.format.info;
        size = `応募用フォーマット・推定 ${i.chars}字×${i.lines}行・${i.vertical ? "縦書き" : "横書き"}`;
        const notes: string[] = [];
        if (i.placeholder === "end") notes.push("本文の目印が見つからないため、文書の末尾に追加します");
        warning = notes.join("\n");
      } else {
        size = "応募用フォーマット";
        warning = out.format.error ? `読み取れません（${out.format.error}）` : "読み取り中…";
      }

      const formats = this.selection.formats.list();
      format = {
        presets: presets().map((p) => p.name),
        formats: formats.map((f) => f.name),
        selected: { kind: out.kind, name: out.name },
        size,
        description: out.kind === "preset" ? out.preset.description ?? "" : "",
        warning,
        rules: out.rules,
        hasRules: hasRules(out.rules),
        deadline: deadlineInfo(out.rules.deadline),
        // 規定の枚数を「この書式の頁数」で入れられるか（20字×20行の書式では選ばせない）
        gridName: pageGrid ? `${pageGrid.chars}字×${pageGrid.lines}行` : "",
        judged,
        estimate: est,
        folder: formatFolder() ? (formats.length > 0 ? `${formats.length}件` : "見つかりません") : "未設定",
        folderPath: this.selection.formats.folderUri()?.fsPath ?? "",
      };

      const stem = doc ? path.basename(doc.uri.fsPath, path.extname(doc.uri.fsPath)) : "";
      word = {
        kind: out.kind,
        fileName: doc
          ? out.kind === "preset"
            ? `${stem}_${out.preset.chars}x${out.preset.lines}.docx`
            : `${stem}_${out.name}.docx`
          : "",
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
      presetList: presets().map((p) => ({
        name: p.name,
        chars: p.chars,
        lines: p.lines,
        vertical: p.vertical !== false,
        font: p.font ?? "ＭＳ 明朝",
        marginMm: p.marginMm ?? 25,
        description: p.description ?? "",
      })),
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
        defaultPreset: defaultPresetName(),
        formatFolder: this.selection.formats.folderUri()?.fsPath ?? "",
        formatCount: this.selection.formats.list().length,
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
  if (!out || !g) return "書式を読み取れないため、表示できません";
  const size = `${g.chars}字×${g.lines}行・${g.vertical ? "縦書き" : "横書き"}`;
  const head = out.name === `${g.chars}字×${g.lines}行` ? size : `${out.name}（${size}）`;
  return `${head}で、ページを区切って表示します`;
}

/** 入力欄の値を規定にする（空や0以下は「なし」） */
function clean(r: RuleSet): RuleSet {
  const v = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined);
  const out: RuleSet = {};
  if (v(r.minPages) !== undefined) out.minPages = v(r.minPages);
  if (v(r.maxPages) !== undefined) out.maxPages = v(r.maxPages);
  if (v(r.minChars) !== undefined) out.minChars = v(r.minChars);
  if (v(r.maxChars) !== undefined) out.maxChars = v(r.maxChars);
  if ((out.minPages !== undefined || out.maxPages !== undefined) && r.pageUnit === "format") out.pageUnit = "format";
  if (typeof r.deadline === "string" && deadlineInfo(r.deadline)) out.deadline = r.deadline;
  return out;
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
</style>
</head>
<body>
  <div id="target" class="target none">原稿を開いてください</div>

  <details open id="secToday">
    <summary>今日の進捗</summary>
    <div class="big" id="today">—</div>
    <button class="secondary" id="reset">今日の進捗をリセット</button>
  </details>

  <details open id="secFormat">
    <summary>応募先・書式</summary>
    <div class="row"><select id="format"></select></div>
    <div class="note" id="size"></div>
    <div class="note" id="description"></div>
    <div class="note warn hidden" id="warning" style="white-space: pre-line"></div>
    <div class="note hidden" id="folderHint"><span id="folderHintText"></span> <a class="open" id="folderHintLink">フォルダを選ぶ…</a></div>

    <div class="sub">応募規定</div>
    <div class="note" id="noRules">なし</div>
    <div class="rule" id="rulePages"></div>
    <div class="rule" id="ruleChars"></div>
    <div class="note hidden" id="rulesNote">※ 数え方は賞によって異なるため目安です</div>
    <div class="rule" id="ruleDeadline"></div>
    <a class="open" id="editRules">規定を編集…</a>
    <div class="edit hidden" id="ruleEditor">
      <div class="row"><span class="k" id="pageRowLabel">枚数</span><input type="number" id="minPages" min="0" placeholder="下限"> 〜 <input type="number" id="maxPages" min="0" placeholder="上限"> <span id="pageUnitLabel">枚</span></div>
      <div class="row" id="pageUnitRow" style="margin-left:3.5em">
        <label><input type="radio" name="pageUnit" value="genko" id="unitGenko"> 400字詰換算の枚数</label>
        <label><input type="radio" name="pageUnit" value="format" id="unitFormat"> <span id="unitFormatLabel">この書式の頁数</span></label>
      </div>
      <div class="row"><span class="k">文字数</span><input type="number" id="minChars" min="0" placeholder="下限"> 〜 <input type="number" id="maxChars" min="0" placeholder="上限"> 字</div>
      <div class="row"><span class="k">締切</span><input type="date" id="deadline"><input type="time" id="deadlineTime"></div>
      <div class="note" style="margin-left:3.5em">時刻は省略できます（その日いっぱいが締切になります）</div>
      <div class="note">枚数は空行込み、文字数はスペースを含めない数で比べます。空欄は「なし」です</div>
      <div class="row"><button class="small" id="saveRules">保存</button><button class="small secondary" id="cancelRules">やめる</button></div>
    </div>

    <div class="sub">この書式での試算</div>
    <div id="estBody" class="note">原稿を開くと表示します</div>
  </details>

  <details open id="secPreview">
    <summary>プレビュー</summary>
    <div class="note" id="previewNote"></div>
    <button class="secondary" id="openPreview">プレビューを開く</button>
  </details>

  <details open id="secWord">
    <summary>Word出力</summary>
    <div class="row note file" id="fileName"></div>
    <div id="formatFields" class="hidden">
      <div class="row"><span class="k">作品名</span><input type="text" id="title"></div>
      <div class="row"><label><input type="checkbox" id="cover"> 表紙に作品名と枚数を入れる</label></div>
      <div class="note">本名・住所などの個人情報は入れません。出力後にWordで記入してください</div>
    </div>
    <button id="convert">Wordに出力</button>
  </details>

  <details id="secSettings">
    <summary>設定</summary>

    <div class="sub">表示</div>
    <div class="row"><label><input type="checkbox" id="dialogue"> セリフの色分け</label></div>
    <div class="colors" id="dialogueColors">
      <div class="crow"><span>「」</span><input type="color" data-color="kagikakko"><a class="open" data-reset="kagikakko">既定に戻す</a></div>
      <div class="crow"><span>『』</span><input type="color" data-color="nijuKagikakko"><a class="open" data-reset="nijuKagikakko">既定に戻す</a></div>
      <div class="crow"><span>〈〉</span><input type="color" data-color="yamakakko"><a class="open" data-reset="yamakakko">既定に戻す</a></div>
      <div class="crow"><span>ルビの記法</span><input type="color" data-color="rubyNotation"><a class="open" data-reset="rubyNotation">既定に戻す</a></div>
    </div>
    <div class="row"><label><input type="checkbox" id="space"> 全角スペースの表示</label></div>
    <div class="colors" id="spaceColors">
      <div class="crow"><span>枠の色</span><input type="color" data-color="fullWidthSpace"><a class="open" data-reset="fullWidthSpace">既定に戻す</a></div>
    </div>
    <div class="note">プレビューのフォント</div>
    <div class="row"><select id="previewFontSel" class="fontsel"></select></div>
    <div class="row hidden" id="previewFontOtherRow"><input type="text" id="previewFontOther" placeholder="フォント名を入力"></div>

    <div class="sub">数え方</div>
    <div class="row"><label><input type="checkbox" id="genkoKinsoku"> 400字詰換算でも禁則処理をする</label></div>
    <div class="note">オンにすると、行頭の句読点を前の行にぶら下げるなど、原稿用紙の書き方に近い数え方になります。オフのときは禁則処理をせず、20字ごとに機械的に折り返して数えます。選んでいる書式での頁数は、Word と同じく常に禁則処理をして数えます</div>

    <div class="sub">入力</div>
    <div class="row"><label><input type="checkbox" id="txtSuggestOff"> .txt で単語の補完を出さない</label></div>
    <div class="note">原稿以外の .txt にも効きます</div>

    <div class="sub">原稿作法チェック</div>
    <div id="checkList"></div>
    <div class="note">引っかかった箇所に波線を引き、「問題」パネルにも出します。直し方が決まっているものは、電球（Ctrl+.）から直せます</div>

    <div class="sub">プリセット</div>
    <div id="presetList"></div>
    <a class="open" id="addPreset">＋ プリセットを追加…</a>
    <div class="edit hidden" id="presetForm">
      <div class="row"><span class="k">名前</span><input type="text" id="pName"></div>
      <div class="row"><span class="k">書式</span><input type="number" id="pChars" min="1"> 字 × <input type="number" id="pLines" min="1"> 行</div>
      <div class="row"><span class="k">向き</span><select id="pVertical"><option value="1">縦書き</option><option value="0">横書き</option></select></div>
      <div class="row"><span class="k">フォント</span><select id="pFontSel" class="fontsel"></select></div>
      <div class="row hidden" id="pFontOtherRow"><span class="k"></span><input type="text" id="pFontOther" placeholder="フォント名を入力"></div>
      <div class="note">Wordで開く人のパソコンにないフォントは、別のフォントで表示されます。ＭＳ 明朝・游明朝はWindowsに標準で入っています</div>
      <div class="row"><span class="k">余白</span><input type="number" id="pMargin" min="5" max="60"> mm</div>
      <div class="row"><span class="k">説明</span><input type="text" id="pDesc" placeholder="（省略可）書式を選んだときに出します"></div>
      <div class="row"><button class="small" id="pSave">保存</button><button class="small secondary" id="pCancel">やめる</button></div>
    </div>
    <div class="note">「既定」は、新しい小説のフォルダを開いたときに最初に選ばれるプリセットです</div>

    <div class="sub">応募用フォーマットのフォルダ</div>
    <div class="note file" id="folderPath"></div>
    <div class="row"><button class="small secondary" id="pickFolder">フォルダを選ぶ…</button><span class="note" id="folderCount"></span></div>

    <div class="sub">原稿のフォルダ名</div>
    <div id="targetList"></div>
    <a class="open" id="addTarget">＋ 追加</a>
    <div class="note">この名前のフォルダの中の .txt が対象になります</div>

    <div class="sub">「今日」の区切り時刻</div>
    <div class="row"><input type="time" id="boundary"><span class="note">この時刻で日付が変わります</span></div>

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
  $("format").addEventListener("change", (e) => {
    const v = e.target.value, i = v.indexOf(":");
    closeEditor();
    send({ type: "select", kind: v.slice(0, i), name: v.slice(i + 1) });
  });

  // 応募規定の編集
  const ruleKeys = ["minPages", "maxPages", "minChars", "maxChars"];
  function closeEditor() { $("ruleEditor").classList.add("hidden"); $("editRules").classList.remove("hidden"); }
  $("editRules").addEventListener("click", () => {
    const r = (current && current.format && current.format.rules) || {};
    for (const k of ruleKeys) $(k).value = r[k] === undefined ? "" : r[k];
    const dl = (r.deadline || "").split("T");
    $("deadline").value = dl[0] || "";
    $("deadlineTime").value = dl[1] || "";
    // 頁数で入れられるのは、20字×20行以外の書式のとき。既定は400字詰換算の枚数
    const gridName = current.format.gridName;
    $("pageUnitRow").classList.toggle("hidden", !gridName);
    $("unitFormatLabel").textContent = "この書式（" + gridName + "）の頁数";
    const unit = gridName && r.pageUnit === "format" ? "format" : "genko";
    $("unitFormat").checked = unit === "format";
    $("unitGenko").checked = unit !== "format";
    syncUnitLabel();
    $("ruleEditor").classList.remove("hidden");
    $("editRules").classList.add("hidden");
    $("minPages").focus();
  });
  $("cancelRules").addEventListener("click", closeEditor);
  function syncUnitLabel() {
    const pages = $("unitFormat").checked && current.format.gridName;
    $("pageUnitLabel").textContent = pages ? "頁" : "枚";
    $("pageRowLabel").textContent = pages ? "頁数" : "枚数";
  }
  $("unitFormat").addEventListener("change", syncUnitLabel);
  $("unitGenko").addEventListener("change", syncUnitLabel);
  $("saveRules").addEventListener("click", () => {
    const rules = {};
    for (const k of ruleKeys) { const v = $(k).value.trim(); if (v !== "") rules[k] = Number(v); }
    if ($("deadline").value) rules.deadline = $("deadline").value + ($("deadlineTime").value ? "T" + $("deadlineTime").value : "");
    if ($("unitFormat").checked && current.format.gridName) rules.pageUnit = "format";
    closeEditor();
    send({ type: "rules", rules });
  });

  // 設定の欄（開閉を覚えておく）
  const saved = vscode.getState() || {};
  if (saved.settingsOpen) $("secSettings").open = true;
  $("secSettings").addEventListener("toggle", () => vscode.setState({ ...(vscode.getState() || {}), settingsOpen: $("secSettings").open }));
  $("pickFolder").addEventListener("click", () => send({ type: "pickFormatFolder" }));
  $("folderHintLink").addEventListener("click", () => send({ type: "pickFormatFolder" }));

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
  const presetFont = fontPicker("pFontSel", "pFontOtherRow", "pFontOther", WORD_FONTS, null);
  const previewFont = fontPicker("previewFontSel", "previewFontOtherRow", "previewFontOther", PREVIEW_FONTS,
    (v) => send({ type: "setPreviewFont", value: v }));

  // プリセットの編集
  let editing = undefined; // 編集中のプリセット名（追加のときは null）
  function openForm(p) {
    editing = p ? p.name : null;
    $("pName").value = p ? p.name : "";
    $("pChars").value = p ? p.chars : 40;
    $("pLines").value = p ? p.lines : 30;
    $("pVertical").value = !p || p.vertical ? "1" : "0";
    presetFont.set(p ? p.font : "ＭＳ 明朝");
    $("pMargin").value = p ? p.marginMm : 25;
    $("pDesc").value = (p && p.description) || "";
    $("presetForm").classList.remove("hidden");
    $("addPreset").classList.add("hidden");
    $("pName").focus();
  }
  function closeForm() { editing = undefined; $("presetForm").classList.add("hidden"); $("addPreset").classList.remove("hidden"); }
  $("addPreset").addEventListener("click", () => openForm(null));
  $("pCancel").addEventListener("click", closeForm);
  $("pSave").addEventListener("click", () => {
    send({ type: "savePreset", original: editing === null ? undefined : editing, preset: {
      name: $("pName").value, chars: Number($("pChars").value), lines: Number($("pLines").value),
      vertical: $("pVertical").value === "1", font: presetFont.get(), marginMm: Number($("pMargin").value),
      description: $("pDesc").value } });
    closeForm();
  });
  $("presetList").addEventListener("click", (e) => {
    const a = e.target.closest("a[data-act]");
    if (!a) return;
    const p = (current.presetList || []).find((x) => x.name === a.dataset.name);
    if (a.dataset.act === "edit" && p) openForm(p);
    if (a.dataset.act === "delete") send({ type: "deletePreset", name: a.dataset.name });
    if (a.dataset.act === "default") send({ type: "setDefaultPreset", name: a.dataset.name });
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
    else { t.textContent = "原稿フォルダの .txt をエディタで開いてください"; t.classList.add("none"); }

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
      const opt = (kind, n) => '<option value="' + kind + ":" + esc(n) + '">' + esc(n) + "</option>";
      let opts = '<optgroup label="プリセット">' + f.presets.map((n) => opt("preset", n)).join("") + "</optgroup>";
      if (f.formats.length > 0)
        opts += '<optgroup label="応募用フォーマット">' + f.formats.map((n) => opt("format", n)).join("") + "</optgroup>";
      if (sel.dataset.opts !== opts) { sel.innerHTML = opts; sel.dataset.opts = opts; }
      sel.value = f.selected.kind + ":" + f.selected.name;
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
      if (hasCount && !j) $("rulePages").innerHTML = '<div class="note">原稿を開くと判定します</div>';
      const d = f.deadline;
      $("ruleDeadline").innerHTML = d
        ? '<div class="' + (d.status === "ok" ? "ok" : d.status) + '"><div>締切　' + esc(d.dateText) + '</div><div class="msg">' + esc(d.message) + '</div></div>'
        : "";

      const e = f.estimate;
      $("estBody").innerHTML = e
        ? '<div>この書式で ' + esc(e.pages) + '・400字詰換算 ' + esc(e.genko) + '</div>' +
          '<div>本文 ' + esc(e.chars) + '字（スペースを含めると ' + esc(e.charsWithSpaces) + '字）</div>' +
          '<div>文字の大きさ 約' + esc(e.fontPt) + 'pt' + (e.small ? '（かなり小さくなります）' : '') + '</div>'
        : "原稿を開くと表示します";

      // 応募用フォーマットが使えないときだけ、プルダウンの下に案内を出す
      const hint = f.folder === "未設定" ? "応募用フォーマットのフォルダが未設定です" : f.folder === "見つかりません" ? "応募用フォーマットのフォルダに .docx が見つかりません" : "";
      $("folderHintText").textContent = hint;
      $("folderHint").classList.toggle("hidden", !hint);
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
    const defName = st.defaultPreset;
    $("presetList").innerHTML = (s.presetList || []).map((p) =>
      '<div class="plist"><span class="n" title="' + esc(p.chars + "字×" + p.lines + "行・" + (p.vertical ? "縦書き" : "横書き") + "・" + p.font + "・余白" + p.marginMm + "mm") + '">' + esc(p.name) +
      (p.name === defName ? ' <span class="note">（既定）</span>' : '') + '</span>' +
      '<span class="a"><a class="open" data-act="edit" data-name="' + esc(p.name) + '">編集</a>　<a class="open" data-act="delete" data-name="' + esc(p.name) + '">削除</a>' +
      (p.name === defName ? '' : '　<a class="open" data-act="default" data-name="' + esc(p.name) + '">既定にする</a>') + '</span></div>'
    ).join("");
    $("folderPath").textContent = st.formatFolder || "未設定";
    $("folderCount").textContent = st.formatFolder ? (st.formatCount > 0 ? "（" + st.formatCount + "件）" : "（.docx が見つかりません）") : "";
    $("folderCount").classList.toggle("warn", !!st.formatFolder && st.formatCount === 0);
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

  window.addEventListener("message", (e) => { if (e.data.type === "state") render(e.data.state); });
  send({ type: "ready" });
</script>
</body>
</html>`;
}
