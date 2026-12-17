// 応募先の Word ファイル（各賞が配布する応募用 Word ファイル）の読み取り結果の保持（仕様書 12.1・12.6）
import * as path from "node:path";
import * as vscode from "vscode";
import { analyzeFormat, FormatInfo } from "./core/format";

export interface FormatEntry {
  /** 応募先の名前 */
  name: string;
  uri: vscode.Uri;
  /** 読み取り結果（読み取り中・失敗したときは undefined） */
  info?: FormatInfo;
  /** 読み取りに失敗したときの理由 */
  error?: string;
  /** 読み取り中なら true */
  loading?: boolean;
}

interface Cached {
  info?: FormatInfo;
  error?: string;
}

/**
 * 応募先で選んだ Word ファイルを読み、結果を覚えておく。
 * 初めて頼まれたファイルは裏で読み始め、読み終わったら onDidChange で知らせる。
 * ファイルが書き換わったり消えたりしたら、読み直す
 */
export class WordFormats implements vscode.Disposable {
  private readonly cache = new Map<string, Cached>();
  private readonly pending = new Set<string>();
  private readonly watchers = new Map<string, vscode.FileSystemWatcher>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  dispose(): void {
    for (const w of this.watchers.values()) w.dispose();
    this.watchers.clear();
    this.changed.dispose();
  }

  /** 応募先の Word ファイルの読み取り結果 */
  get(name: string, file: string): FormatEntry {
    const uri = vscode.Uri.file(file);
    const hit = this.cache.get(uri.fsPath);
    if (!hit) {
      void this.load(uri);
      return { name, uri, loading: true };
    }
    return { name, uri, info: hit.info, error: hit.error };
  }

  /** 使っている Word ファイルの一覧が変わったとき、使われなくなったファイルの監視をやめる */
  sync(files: string[]): void {
    const keep = new Set(files.map((f) => vscode.Uri.file(f).fsPath));
    for (const [key, w] of this.watchers) {
      if (keep.has(key)) continue;
      w.dispose();
      this.watchers.delete(key);
      this.cache.delete(key);
    }
  }

  private async load(uri: vscode.Uri): Promise<void> {
    const key = uri.fsPath;
    if (this.pending.has(key)) return;
    this.pending.add(key);
    const result: Cached = {};
    try {
      const data = await vscode.workspace.fs.readFile(uri);
      try {
        result.info = await analyzeFormat(data);
      } catch (e) {
        result.error = `Word ファイルを読み取れません（${(e as Error).message}）`;
      }
    } catch {
      result.error = "Word ファイルが見つかりません";
    }
    this.cache.set(key, result);
    this.pending.delete(key);
    this.watch(uri);
    this.changed.fire();
  }

  /** ファイルの変更・作成・削除を見張り、あれば読み直す */
  private watch(uri: vscode.Uri): void {
    const key = uri.fsPath;
    if (this.watchers.has(key)) return;
    const w = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(path.dirname(key)), path.basename(key))
    );
    const again = () => {
      this.cache.delete(key);
      void this.load(uri);
    };
    w.onDidChange(again);
    w.onDidCreate(again);
    w.onDidDelete(again);
    this.watchers.set(key, w);
  }
}
