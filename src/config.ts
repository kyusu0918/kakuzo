import { STYLE_RULES, type StyleRule } from "./core/style";
import * as vscode from "vscode";
import type { RubyAlign } from "./core/docx";
import { DEFAULT_ENTRY, parseEntries, type Entry } from "./core/entries";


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

/** 応募先の一覧（1件もなければ「汎用」だけ） */
export function entries(): Entry[] {
  return parseEntries(cfg().get<unknown[]>("entries", []));
}

/** 新しいフォルダを開いたときに最初に選ぶ応募先の名前 */
export function defaultEntryName(): string {
  return cfg().get<string>("defaultEntry", DEFAULT_ENTRY.name);
}

/** 応募先の一覧をそのまま保存する */
export async function saveEntries(list: Entry[]): Promise<void> {
  await updateSetting("entries", list);
}

export async function setDefaultEntryName(name: string): Promise<void> {
  await updateSetting("defaultEntry", name);
}

export function overwriteMode(): "ask" | "always" {
  return cfg().get<"ask" | "always">("overwrite", "ask");
}

export function rubyAlign(): RubyAlign {
  return cfg().get<RubyAlign>("rubyAlign", "distributeSpace");
}


export function previewFont(): string {
  const v = cfg().get<string>("preview.font", "").trim();
  return v === "" ? `"游明朝", "Yu Mincho", YuMincho, "Hiragino Mincho ProN", "ＭＳ 明朝", "MS Mincho", serif` : v;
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
