// パネルで選んでいる書式（仕様書 10.5・12章・14章）
import * as vscode from "vscode";
import { presetCapacity, type Preset } from "./core/docx";
import type { LayoutRules } from "./core/linebreak";
import type { RuleSet } from "./core/rules";
import { defaultPresetName, presets, rulesByName } from "./config";
import { FormatEntry, FormatLibrary } from "./formats";

const KEY = "kakuzo.selected";
const COVER_KEY = "kakuzo.fillCover";
const TITLES_KEY = "kakuzo.titles";

export type Output =
  | { kind: "preset"; name: string; preset: Preset; rules: RuleSet }
  | { kind: "format"; name: string; format: FormatEntry; rules: RuleSet };

/** 試算・プレビューに使う「何文字×何行」 */
export interface Grid {
  chars: number;
  lines: number;
  vertical: boolean;
  /** 1行に入る全角の幅（字送りの端数を含む） */
  capacity: number;
  /** 折り返しの決まり。プリセットは Word の既定、応募用フォーマットはそのファイルの設定 */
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

/** 書式の名前に付いている応募規定 */
function rulesFor(name: string): RuleSet {
  const r = rulesByName()[name] ?? {};
  return { minPages: r.minPages, maxPages: r.maxPages, minChars: r.minChars, maxChars: r.maxChars, deadline: r.deadline };
}

export class Selection {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    readonly formats: FormatLibrary
  ) {}

  dispose(): void {
    this.changed.dispose();
  }

  private stored(): { kind: "preset" | "format"; name: string } | undefined {
    return this.context.workspaceState.get<{ kind: "preset" | "format"; name: string }>(KEY);
  }

  private basePreset(name?: string): Preset | undefined {
    const list = presets();
    return (
      (name ? list.find((p) => p.name === name) : undefined) ??
      list.find((p) => p.name === defaultPresetName()) ??
      list[0]
    );
  }

  /** 選んでいる書式 */
  current(): Output | undefined {
    const s = this.stored();
    if (s?.kind === "format") {
      const f = this.formats.get(s.name);
      if (f) return { kind: "format", name: f.name, format: f, rules: rulesFor(f.name) };
    }
    const b = this.basePreset(s?.kind === "preset" ? s.name : undefined);
    if (!b) return undefined;
    const preset: Preset = {
      ...b,
      vertical: b.vertical ?? true,
      font: b.font ?? "ＭＳ 明朝",
      marginMm: b.marginMm ?? 25,
    };
    const rules = rulesFor(b.name);
    return { kind: "preset", name: b.name, preset, rules };
  }

  async select(kind: "preset" | "format", name: string): Promise<void> {
    await this.context.workspaceState.update(KEY, { kind, name });
    this.changed.fire();
  }

  /** プリセットの名前が変わったとき、選んでいる書式も引き継ぐ */
  async renamePreset(oldName: string, newName: string): Promise<void> {
    const s = this.stored();
    if (s?.kind === "preset" && s.name === oldName) await this.context.workspaceState.update(KEY, { kind: "preset", name: newName });
  }

  /** プリセットが消されたとき、選んでいたなら既定のプリセットに戻す */
  async presetDeleted(name: string): Promise<void> {
    const s = this.stored();
    if (s?.kind === "preset" && s.name === name) await this.context.workspaceState.update(KEY, undefined);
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
