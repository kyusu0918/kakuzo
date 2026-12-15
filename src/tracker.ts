// 対象ファイルの枚数・文字数と、今日の進捗の管理（仕様書 7・8章）
import * as vscode from "vscode";
import { measure } from "./core/count";
import { dayKey, dayStart } from "./core/glob";
import { COUNT_VERSION, ProgressBook, ProgressState, Snapshot } from "./core/progress";
import { dayBoundary } from "./config";
import { findTargetFiles, isTargetUri } from "./target";

const STATE_KEY = "kakuzo.progress";

export class Tracker implements vscode.Disposable {
  /** ファイルごとの現在の値（キーは fsPath。エディタで開いているものは未保存分を含む） */
  private readonly metrics = new Map<string, Snapshot>();
  private readonly book: ProgressBook;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private saveTimer: NodeJS.Timeout | undefined;
  private dayTimer: NodeJS.Timeout | undefined;

  constructor(private readonly context: vscode.ExtensionContext) {
    const saved = context.workspaceState.get<ProgressState>(STATE_KEY);
    // 数え方が変わる前に記録した基準値は使わない（今日の分がずれるため）
    const usable = saved && saved.version === COUNT_VERSION ? saved : undefined;
    this.book = new ProgressBook(usable ?? { version: COUNT_VERSION, day: "", base: {} });
    // 区切り時刻を跨いだかを1分ごとに確かめる
    this.dayTimer = setInterval(() => void this.checkDay(), 60 * 1000);
  }

  dispose(): void {
    if (this.dayTimer) clearInterval(this.dayTimer);
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      void this.saveNow();
    }
    this.changed.dispose();
  }

  private today(): string {
    return dayKey(new Date(), dayBoundary());
  }

  /** 日付が変わっていたら、すべての対象ファイルの基準値を取り直す */
  async checkDay(): Promise<void> {
    if (this.book.ensureDay(this.today())) {
      await this.scanAll();
      this.scheduleSave();
    }
  }

  /** ワークスペース内の対象ファイルをすべて数え直す（起動時・日付変更時・設定変更時） */
  async scanAll(): Promise<void> {
    this.book.ensureDay(this.today());
    const uris = await findTargetFiles();
    const alive = new Set<string>();
    for (const uri of uris) {
      alive.add(uri.fsPath);
      const open = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === uri.fsPath);
      if (open) {
        await this.record(uri, measure(open.getText()));
      } else {
        await this.recordFromDisk(uri);
      }
    }
    // 対象から外れたファイル・消えたファイルは集計から外す
    for (const path of [...this.metrics.keys()]) {
      if (!alive.has(path)) this.metrics.delete(path);
    }
    this.changed.fire();
  }

  /** エディタ上の内容（未保存分を含む）で数え直す */
  async updateDocument(doc: vscode.TextDocument): Promise<void> {
    if (!isTargetUri(doc.uri)) return;
    await this.record(doc.uri, measure(doc.getText()));
    this.changed.fire();
  }

  /** ディスク上の内容で数え直す（保存せずに閉じた・外部で変更された・新しく作られた） */
  async updateFromDisk(uri: vscode.Uri): Promise<void> {
    if (!isTargetUri(uri)) return;
    const open = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === uri.fsPath && !d.isClosed);
    if (open) return; // 開いているものはエディタ側の内容を優先
    await this.recordFromDisk(uri);
    this.changed.fire();
  }

  removed(uri: vscode.Uri): void {
    this.metrics.delete(uri.fsPath);
    this.book.forget(uri.fsPath);
    this.scheduleSave();
    this.changed.fire();
  }

  private async recordFromDisk(uri: vscode.Uri): Promise<void> {
    try {
      const bytes = await vscode.workspace.fs.readFile(uri);
      const text = new TextDecoder("utf-8").decode(bytes);
      await this.record(uri, measure(text));
    } catch {
      // 読めないファイルは数えない
    }
  }

  private async record(uri: vscode.Uri, current: Snapshot): Promise<void> {
    await this.checkDayQuiet();
    this.metrics.set(uri.fsPath, current);
    if (!this.book.hasBaseline(uri.fsPath)) {
      const createdToday = await this.isCreatedToday(uri);
      const { recorded } = this.book.baseline(uri.fsPath, current, createdToday);
      if (recorded) this.scheduleSave();
    }
  }

  /** record の途中で日付が変わった場合に、基準値を捨てる（数え直しは次の checkDay に任せる） */
  private async checkDayQuiet(): Promise<void> {
    if (this.book.ensureDay(this.today())) this.scheduleSave();
  }

  private async isCreatedToday(uri: vscode.Uri): Promise<boolean> {
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      return stat.ctime >= dayStart(new Date(), dayBoundary());
    } catch {
      return false;
    }
  }

  get(uri: vscode.Uri): Snapshot | undefined {
    return this.metrics.get(uri.fsPath);
  }

  /** 1ファイルの今日の増減 */
  diff(uri: vscode.Uri): Snapshot | undefined {
    const cur = this.metrics.get(uri.fsPath);
    return cur ? this.book.diff(uri.fsPath, cur) : undefined;
  }

  /** 1ファイルの今日の、書式（1行の文字数）での行数の増減 */
  formatDiff(uri: vscode.Uri, charsPerLine: number): number | undefined {
    const cur = this.metrics.get(uri.fsPath);
    return cur ? this.book.formatDiff(uri.fsPath, cur, charsPerLine) : undefined;
  }

  /** 対象ファイル全体の今日の増減 */
  total(): Snapshot {
    return this.book.total(this.metrics);
  }

  /** ファイルごとの今日の増減（全ファイル集計の内訳） */
  entries(): { path: string; diff: Snapshot }[] {
    return [...this.metrics].map(([path, cur]) => ({ path, diff: this.book.diff(path, cur) }));
  }

  fileCount(): number {
    return this.metrics.size;
  }

  /** 今日の基準値を現在の値で取り直す。uri を省略すると全ファイル */
  reset(uri?: vscode.Uri): void {
    const targets = uri ? [uri.fsPath] : [...this.metrics.keys()];
    for (const path of targets) {
      const cur = this.metrics.get(path);
      if (cur) this.book.reset(path, cur);
    }
    this.scheduleSave();
    this.changed.fire();
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.saveNow(), 2000);
  }

  private async saveNow(): Promise<void> {
    this.saveTimer = undefined;
    await this.context.workspaceState.update(STATE_KEY, this.book.state);
  }
}
