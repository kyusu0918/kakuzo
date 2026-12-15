// 今日の進捗の基準値の管理。仕様書 8章。vscode に依存しない
import { countWrappedLines } from "./count";

export interface Snapshot {
  chars: number;
  genkoLines: number;
  /** 禁則処理をした400字詰換算の行数（この項目がない古い基準値では、禁則処理をしない数で増減を出す） */
  genkoKinsoku?: number;
  /** 各行の文字数。選んでいる書式での増減を数えるのに使う（この項目がない古い基準値では、書式での増減を出さない） */
  lengths?: number[];
  /** 各行のぶら下げ句読点の位置 */
  hangs?: number[][];
}

/**
 * 数え方の版。計数エンジンの数え方を変えたら上げる。
 * 版が違う基準値は比べられないので、読み込み時に捨てる
 */
export const COUNT_VERSION = 2;

export interface ProgressState {
  /** 基準値を数えたときの数え方の版 */
  version?: number;
  /** 「今日」の日付キー（YYYY-MM-DD） */
  day: string;
  /** ファイルごとの基準値（キーはファイルパス） */
  base: Record<string, Snapshot>;
}

export const ZERO: Snapshot = { chars: 0, genkoLines: 0, genkoKinsoku: 0, lengths: [], hangs: [] };

export function sub(a: Snapshot, b: Snapshot): Snapshot {
  const s: Snapshot = { chars: a.chars - b.chars, genkoLines: a.genkoLines - b.genkoLines };
  if (a.genkoKinsoku !== undefined && b.genkoKinsoku !== undefined) s.genkoKinsoku = a.genkoKinsoku - b.genkoKinsoku;
  return s;
}

export function add(a: Snapshot, b: Snapshot): Snapshot {
  const s: Snapshot = { chars: a.chars + b.chars, genkoLines: a.genkoLines + b.genkoLines };
  if (a.genkoKinsoku !== undefined && b.genkoKinsoku !== undefined) s.genkoKinsoku = a.genkoKinsoku + b.genkoKinsoku;
  return s;
}

export class ProgressBook {
  constructor(public state: ProgressState) {}

  /** 日付が変わっていたら基準値を捨てる。変わったら true */
  ensureDay(day: string): boolean {
    if (this.state.day === day) return false;
    this.state = { version: COUNT_VERSION, day, base: {} };
    return true;
  }

  /**
   * そのファイルの基準値を返す。今日初めて数えるファイルなら、ここで基準値を記録する
   * （今日作られたファイルは 0 から数える）
   */
  baseline(path: string, current: Snapshot, createdToday: boolean): { base: Snapshot; recorded: boolean } {
    const existing = this.state.base[path];
    if (existing) return { base: existing, recorded: false };
    const base = createdToday ? { ...ZERO, lengths: [], hangs: [] } : { ...current };
    this.state.base[path] = base;
    return { base, recorded: true };
  }

  hasBaseline(path: string): boolean {
    return path in this.state.base;
  }

  /** 基準値を現在の値で取り直す */
  reset(path: string, current: Snapshot): void {
    this.state.base[path] = { ...current };
  }

  /** 削除されたファイルの基準値を外す */
  forget(path: string): void {
    delete this.state.base[path];
  }

  /** 1ファイルの今日の、書式（1行の文字数）での行数の増減。基準値に各行の文字数がなければ undefined */
  formatDiff(path: string, current: Snapshot, charsPerLine: number): number | undefined {
    const base = this.state.base[path] ?? current;
    if (!base.lengths || !current.lengths) return undefined;
    // ぶら下げの位置がない基準値（記録した版が古い）なら、両方ともぶら下げずに数えて差を出す
    const both = !!base.hangs && !!current.hangs;
    return (
      countWrappedLines(current.lengths, charsPerLine, both ? current.hangs : undefined) -
      countWrappedLines(base.lengths, charsPerLine, both ? base.hangs : undefined)
    );
  }

  /** 1ファイルの今日の増減 */
  diff(path: string, current: Snapshot): Snapshot {
    const base = this.state.base[path] ?? current;
    return sub(current, base);
  }

  /** 複数ファイルの今日の増減の合計（基準値のないファイルは増減0として扱う） */
  total(currents: Map<string, Snapshot>): Snapshot {
    let t = { ...ZERO };
    for (const [path, cur] of currents) {
      t = add(t, this.diff(path, cur));
    }
    return t;
  }
}
