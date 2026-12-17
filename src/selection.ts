// パネルで選んでいる応募先（仕様書 10.4・12章・14章）
import * as vscode from "vscode";
import { presetCapacity, type Preset } from "./core/docx";
import type { LayoutRules } from "./core/linebreak";
import type { RuleSet } from "./core/rules";
import { defaultEntryName, entries } from "./config";
import { isWordFormat, presetOf, type Entry } from "./core/entries";
import { FormatEntry, WordFormats } from "./formats";

const KEY = "kakuzo.selectedEntry";
const COVER_KEY = "kakuzo.fillCover";
const TITLES_KEY = "kakuzo.titles";

/** 選んでいる応募先。書式が字数×行数なら preset、Word ファイルなら format */
export type Output =
  | { kind: "preset"; name: string; preset: Preset; rules: RuleSet; entry: Entry }
  | { kind: "format"; name: string; format: FormatEntry; rules: RuleSet; entry: Entry };

/** 試算・プレビューに使う「何文字×何行」 */
export interface Grid {
  chars: number;
  lines: number;
  vertical: boolean;
  /** 1行に入る全角の幅（字送りの端数を含む） */
  capacity: number;
  /** 折り返しの決まり。字数×行数の書式は Word の既定、Word ファイルはそのファイルの設定 */
  rules?: LayoutRules;
}

export function gridOf(o: Output): Grid | undefined {
  if (o.kind === "preset")
    return {
      chars: o.preset.chars,
      lines: o.preset.lines,
      vertical: o.preset.vertical !== false,
      capacity: presetCapacity(o.preset),
    };
  const i = o.format.info;
  return i ? { chars: i.chars, lines: i.lines, vertical: i.vertical, capacity: i.capacity, rules: i.rules } : undefined;
}

export class Selection {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    readonly words: WordFormats
  ) {}

  dispose(): void {
    this.changed.dispose();
  }

  /** 応募先から、試算・プレビュー・Word 出力に使う形を作る */
  outputOf(e: Entry): Output {
    const rules = e.rules ?? {};
    if (isWordFormat(e.format)) return { kind: "format", name: e.name, format: this.words.get(e.name, e.format.wordFile), rules, entry: e };
    return { kind: "preset", name: e.name, preset: presetOf(e.name, e.format, e.description), rules, entry: e };
  }

  /** 選んでいる応募先（このフォルダで選んだもの → 既定の応募先 → 一覧の先頭） */
  current(): Output {
    const list = entries();
    const name = this.context.workspaceState.get<string>(KEY);
    const e = list.find((x) => x.name === name) ?? list.find((x) => x.name === defaultEntryName()) ?? list[0];
    return this.outputOf(e);
  }

  async select(name: string): Promise<void> {
    await this.context.workspaceState.update(KEY, name);
    this.changed.fire();
  }

  /** 応募先の名前が変わったとき、選んでいる応募先も引き継ぐ */
  async renameEntry(oldName: string, newName: string): Promise<void> {
    if (this.context.workspaceState.get<string>(KEY) === oldName) await this.context.workspaceState.update(KEY, newName);
  }

  /** 応募先が消されたとき、選んでいたなら既定の応募先に戻す */
  async entryDeleted(name: string): Promise<void> {
    if (this.context.workspaceState.get<string>(KEY) === name) await this.context.workspaceState.update(KEY, undefined);
  }

  /** 表紙に作品名と枚数を入れるか */
  fillCover(): boolean {
    return this.context.workspaceState.get<boolean>(COVER_KEY, true);
  }

  async setFillCover(v: boolean): Promise<void> {
    await this.context.workspaceState.update(COVER_KEY, v);
    this.changed.fire();
  }

  /** 原稿ごとの作品名（既定はファイル名） */
  title(fsPath: string, fallback: string): string {
    return this.context.workspaceState.get<Record<string, string>>(TITLES_KEY, {})[fsPath] ?? fallback;
  }

  async setTitle(fsPath: string, title: string): Promise<void> {
    const all = { ...this.context.workspaceState.get<Record<string, string>>(TITLES_KEY, {}) };
    if (title.trim() === "") delete all[fsPath];
    else all[fsPath] = title.trim();
    await this.context.workspaceState.update(TITLES_KEY, all);
    this.changed.fire();
  }
}
