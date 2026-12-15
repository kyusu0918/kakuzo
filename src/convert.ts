// Word出力（仕様書 11章・12章）
import { spawn } from "node:child_process";
import * as path from "node:path";
import * as vscode from "vscode";
import { estimate, formatGenko, formatNumber, genkoOf, GENKO_LINES, measure } from "./core/count";
import { buildDocx, computeLayout, Preset } from "./core/docx";
import { fillFormat } from "./core/format";
import { splitLines } from "./core/text";
import { genkoKinsoku, overwriteMode, presets, rubyAlign } from "./config";
import { gridOf, Output, Selection } from "./selection";
import { isTargetDocument } from "./target";
import { log } from "./log";

function activeManuscript(): vscode.TextDocument | undefined {
  const doc = vscode.window.activeTextEditor?.document;
  if (!doc) {
    void vscode.window.showWarningMessage("変換する原稿をエディタで開いてください。");
    return undefined;
  }
  if (!isTargetDocument(doc)) {
    void vscode.window.showWarningMessage(
      "開いているファイルは対象フォルダ外です。設定「kakuzo.targetFolders」で対象フォルダを確認してください。"
    );
    return undefined;
  }
  return doc;
}

export function describePreset(p: Preset): string {
  return `${p.chars}字×${p.lines}行・${p.vertical === false ? "横書き" : "縦書き"}`;
}

/** 数字を全角にする（縦書きの表紙で数字が横倒しにならないように） */
export function toFullWidthDigits(s: string): string {
  return s.replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0));
}

/** 表紙に入れる枚数（空行込みの換算を切り上げた整数＋「枚」） */
export function coverPages(text: string): string {
  return toFullWidthDigits(`${Math.ceil(genkoOf(measure(text), genkoKinsoku()) / GENKO_LINES)}`) + "枚";
}

/** パネルで選んでいる書式で変換（パネルを使っていなければ既定のプリセット） */
export async function convertWithSelection(selection: Selection): Promise<void> {
  const doc = activeManuscript();
  if (!doc) return;
  const output = selection.current();
  if (!output) {
    void vscode.window.showErrorMessage("書式プリセットがありません。設定「kakuzo.presets」を確認してください。");
    return;
  }
  await convertDocument(doc, output, selection);
}

/** 書式を選んで変換（プリセットと応募用フォーマット） */
export async function convertWithPick(selection: Selection): Promise<void> {
  const doc = activeManuscript();
  if (!doc) return;
  type Item = vscode.QuickPickItem & { output?: Output };
  const items: Item[] = [{ label: "プリセット", kind: vscode.QuickPickItemKind.Separator }];
  for (const p of presets()) {
    items.push({
      label: p.name,
      description: describePreset(p),
      output: { kind: "preset", name: p.name, preset: p, rules: {} },
    });
  }
  const formats = selection.formats.list();
  if (formats.length > 0) {
    items.push({ label: "応募用フォーマット", kind: vscode.QuickPickItemKind.Separator });
    for (const f of formats) {
      items.push({
        label: f.name,
        description: f.info ? `推定 ${f.info.chars}字×${f.info.lines}行` : f.error ? "読み取れません" : "",
        output: { kind: "format", name: f.name, format: f, rules: {} },
      });
    }
  }
  const picked = await vscode.window.showQuickPick(items, { placeHolder: "Wordに出力する書式を選んでください" });
  if (picked?.output) await convertDocument(doc, picked.output, selection);
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

/** 指定した原稿を、指定した書式で変換する（パネル・コマンド共通） */
export async function convertDocument(doc: vscode.TextDocument, output: Output, selection: Selection): Promise<void> {
  // 未保存の変更も含めて、エディタ上の内容を使う
  const text = doc.getText();
  const lines = splitLines(text);
  const src = doc.uri.fsPath;
  const stem = path.basename(src, path.extname(src));
  const fileName =
    output.kind === "preset" ? `${stem}_${output.preset.chars}x${output.preset.lines}.docx` : `${stem}_${output.name}.docx`;
  const out = vscode.Uri.file(path.join(path.dirname(src), fileName));

  if (output.kind === "format" && !output.format.info) {
    void vscode.window.showErrorMessage(
      `応募用フォーマット「${output.name}」を読み取れませんでした。${output.format.error ? `（${output.format.error}）` : ""}`
    );
    return;
  }

  if (overwriteMode() === "ask" && (await exists(out))) {
    const answer = await vscode.window.showWarningMessage(
      `${fileName} はすでにあります。上書きしますか？`,
      { modal: true },
      "上書き"
    );
    if (answer !== "上書き") return;
  }

  // Wordファイルを作る
  let data: Uint8Array;
  let small = "";
  let extra = "";
  try {
    if (output.kind === "preset") {
      const built = await buildDocx(lines, output.preset, rubyAlign());
      data = built.data;
      if (built.layout.charPitch < 9) small = "　※文字がかなり小さくなっています";
    } else {
      const formatData = await vscode.workspace.fs.readFile(output.format.uri);
      const cover = selection.fillCover() ? { title: selection.title(src, stem), pages: coverPages(text) } : undefined;
      const r = await fillFormat(formatData, { lines, rubyAlign: rubyAlign(), cover });
      data = r.data;
      if (r.placeholder === "end") extra += "。本文の目印が見つからなかったため、文書の末尾に追加しました";
      if (cover) {
        const missing = ["作品名", "枚数"].filter((k) => !r.filled.includes(k));
        if (r.filled.length > 0) extra += `。表紙に${r.filled.join("と")}を入れました`;
        if (missing.length > 0) extra += `（${missing.join("・")}の欄は見つからなかったので入れていません）`;
      }
    }
  } catch (e) {
    log(`失敗  ${fileName}  ${(e as Error).message}`);
    void vscode.window.showErrorMessage(`${fileName} を作れませんでした。（${(e as Error).message}）`);
    return;
  }

  try {
    await vscode.workspace.fs.writeFile(out, data);
  } catch (e) {
    log(`失敗  ${fileName}  ${(e as Error).message}`);
    void vscode.window.showErrorMessage(
      `${fileName} を書き込めませんでした。Wordで開いたままになっていないか確認してください。（${(e as Error).message}）`
    );
    return;
  }

  const grid = gridOf(output)!;
  const est = estimate(text, grid, grid.lines, genkoKinsoku());
  const head =
    output.kind === "preset" ? describePreset(output.preset) : `${output.name}（推定 ${grid.chars}字×${grid.lines}行）`;
  const summary =
    `${head}・約${est.pages}ページ・400字詰換算 ${formatGenko(est.genkoLines)}・` +
    `本文${formatNumber(est.chars)}字・スペースを含めると${formatNumber(est.charsWithSpaces)}字`;
  // パスを書くと VS Code がリンクにして、クリックで docx をテキストとして開こうとするため、ファイル名だけにする
  log(`出力  ${fileName}  ${summary}${extra}`);
  const action = await vscode.window.showInformationMessage(
    `${fileName} を出力しました。${summary}（Wordの画面左下に出る数）${extra}${small}`,
    "ファイルを開く",
    "フォルダを開く"
  );
  if (action === "ファイルを開く") {
    openWithDefaultApp(out.fsPath);
  } else if (action === "フォルダを開く") {
    await vscode.commands.executeCommand("revealFileInOS", out);
  }
}

/** プリセットの文字の大きさ（パネルの試算用） */
export function presetFontPt(p: Preset): { fontPt: number; small: boolean } {
  const l = computeLayout(p);
  return { fontPt: l.fontPt, small: l.charPitch < 9 };
}

/**
 * 既定のアプリ（.docx なら Word）でファイルを開く。
 * vscode.env.openExternal は、日本語を含むパスを Windows で開けない（「ファイルが見つかりません」になる）ため使わない
 */
function openWithDefaultApp(filePath: string): void {
  const [command, args] =
    process.platform === "win32"
      ? ["explorer.exe", [filePath]]
      : process.platform === "darwin"
        ? ["open", [filePath]]
        : ["xdg-open", [filePath]];
  try {
    const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: false });
    child.on("error", (e) => {
      log(`失敗  ${path.basename(filePath)} を開けませんでした  ${e.message}`);
      void vscode.window.showErrorMessage(`${path.basename(filePath)} を開けませんでした。（${e.message}）`);
    });
    child.unref();
  } catch (e) {
    void vscode.window.showErrorMessage(`${path.basename(filePath)} を開けませんでした。（${(e as Error).message}）`);
  }
}
