import { STYLE_RULES, type StyleRule } from "./core/style";
import * as vscode from "vscode";
import type { Preset, RubyAlign } from "./core/docx";


function cfg() {
  return vscode.workspace.getConfiguration("kakuzo");
}

export function targetFolders(): string[] {
  return cfg().get<string[]>("targetFolders", ["**/原稿/**"]);
}

export function dayBoundary(): string {
  return cfg().get<string>("dayBoundary", "00:00");
}

/**
 * 設定を変える。ユーザー設定（VS Code 全体）に保存する。
 * ワークスペース設定に書くと、原稿のフォルダに .vscode/settings.json ができてしまうため。
 * 利用者が自分でワークスペース設定に書いている場合だけ、そちらを更新する
 */
export async function updateSetting(key: string, value: unknown): Promise<void> {
  const inspected = cfg().inspect(key);
  const target =
    inspected?.workspaceFolderValue !== undefined
      ? vscode.ConfigurationTarget.WorkspaceFolder
      : inspected?.workspaceValue !== undefined
        ? vscode.ConfigurationTarget.Workspace
        : vscode.ConfigurationTarget.Global;
  await cfg().update(key, value, target);
}

/** .txt（プレーンテキスト）で単語の補完を出さないための設定。ユーザー設定の [plaintext] に書く */
const TXT_SUGGEST_OFF: Record<string, unknown> = {
  "editor.wordBasedSuggestions": "off",
  "editor.quickSuggestions": { other: "off", comments: "off", strings: "off" },
  "editor.suggestOnTriggerCharacters": false,
};

function plaintextConfig() {
  return vscode.workspace.getConfiguration(undefined, { languageId: "plaintext" });
}

/** ユーザー設定の [plaintext] で、単語の補完を出さない設定になっているか（3つともそろっているときだけ true） */
export function txtSuggestOff(): boolean {
  const c = plaintextConfig();
  return Object.entries(TXT_SUGGEST_OFF).every(
    ([key, value]) => JSON.stringify(c.inspect(key)?.globalLanguageValue) === JSON.stringify(value)
  );
}

/**
 * .txt で単語の補完を出さないかを切り替える。ユーザー設定（今のプロファイル）の [plaintext] に書く。
 * オフにするときは書いた値を消して、VS Code の既定に戻す
 */
export async function setTxtSuggestOff(on: boolean): Promise<void> {
  const c = plaintextConfig();
  for (const [key, value] of Object.entries(TXT_SUGGEST_OFF)) {
    await c.update(key, on ? value : undefined, vscode.ConfigurationTarget.Global, true);
  }
}

export function showDialogueColor(): boolean {
  return cfg().get<boolean>("showDialogueColor", true);
}

/** 400字詰換算にも禁則処理をするか。既定はしない */
export function genkoKinsoku(): boolean {
  return cfg().get<boolean>("genkoKinsoku", false);
}

export function showFullWidthSpace(): boolean {
  return cfg().get<boolean>("showFullWidthSpace", true);
}

/** 色の設定。空なら undefined（テーマに合わせた既定の色を使う） */
export function color(key: "kagikakko" | "nijuKagikakko" | "yamakakko" | "rubyNotation" | "fullWidthSpace"): string | undefined {
  const v = cfg().get<string>(`color.${key}`, "").trim();
  return v === "" ? undefined : v;
}

export function presets(): Preset[] {
  const list = cfg().get<Preset[]>("presets", []);
  return list.filter((p) => p && p.name && p.chars > 0 && p.lines > 0);
}

export function defaultPresetName(): string {
  return cfg().get<string>("defaultPreset", "40字×30行");
}

export function overwriteMode(): "ask" | "always" {
  return cfg().get<"ask" | "always">("overwrite", "ask");
}

export function rubyAlign(): RubyAlign {
  return cfg().get<RubyAlign>("rubyAlign", "distributeSpace");
}

/** 応募用フォーマットを置くフォルダの、絶対パスまたはワークスペースからの相対パス。未設定なら undefined */
export function formatFolder(): string | undefined {
  const v = cfg().get<string>("formatFolder", "").trim();
  return v === "" ? undefined : v;
}

export interface FormatRule {
  minPages?: number;
  maxPages?: number;
  minChars?: number;
  maxChars?: number;
  /** 締切日（YYYY-MM-DD） */
  deadline?: string;
}

export function previewFont(): string {
  const v = cfg().get<string>("preview.font", "").trim();
  return v === "" ? `"游明朝", "Yu Mincho", YuMincho, "Hiragino Mincho ProN", "ＭＳ 明朝", "MS Mincho", serif` : v;
}

/** 書式の名前ごとの応募規定（パネルの「規定を編集…」で入力したもの） */
export function rulesByName(): Record<string, FormatRule> {
  return cfg().get<Record<string, FormatRule>>("rules", {}) ?? {};
}

export async function setRules(name: string, rule: FormatRule): Promise<void> {
  const all = { ...rulesByName() };
  if (Object.keys(rule).length === 0) delete all[name];
  else all[name] = rule;
  await updateSetting("rules", all);
}

/** プリセットの一覧をそのまま保存する */
export async function savePresets(list: Preset[]): Promise<void> {
  await updateSetting("presets", list);
}

export async function setDefaultPresetName(name: string): Promise<void> {
  await updateSetting("defaultPreset", name);
}

/** プリセットの名前を変えたときに、応募規定の名前を付け替える。newName が undefined なら消す */
export async function renameRules(oldName: string, newName: string | undefined): Promise<void> {
  const all = { ...rulesByName() };
  if (!Object.prototype.hasOwnProperty.call(all, oldName)) return;
  const r = all[oldName];
  delete all[oldName];
  if (newName !== undefined) all[newName] = r;
  await updateSetting("rules", all);
}

export function targetFoldersRaw(): string[] {
  return cfg().get<string[]>("targetFolders", ["**/原稿/**"]);
}

export function overwriteSetting(): "ask" | "always" {
  return cfg().get<"ask" | "always">("overwrite", "ask");
}

/** プレビューのフォントの設定値（表示用。「"游明朝", serif」なら「游明朝」） */
export function previewFontRaw(): string {
  const v = cfg().get<string>("preview.font", "").trim();
  const m = /^"([^"]+)",\s*serif$/.exec(v);
  return m ? m[1] : v;
}

/** 原稿作法チェックで使う項目（既定はすべてオン） */
export function enabledStyleRules(): Set<StyleRule> {
  const c = cfg();
  return new Set(STYLE_RULES.map((r) => r.id).filter((id) => c.get<boolean>(`check.${id}`, true)));
}
