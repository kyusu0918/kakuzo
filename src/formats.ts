// 応募用フォーマットの一覧と、書式の読み取り結果の保持（仕様書 12.1・12.6）
import * as path from "node:path";
import * as vscode from "vscode";
import { analyzeFormat, FormatInfo } from "./core/format";
import { formatFolder } from "./config";

export interface FormatEntry {
  /** 表示名（ファイル名から拡張子を除いたもの） */
  name: string;
  uri: vscode.Uri;
  /** 読み取り結果（読み取り中は undefined） */
  info?: FormatInfo;
  /** 読み取りに失敗したときの理由 */
  error?: string;
}

export class FormatLibrary implements vscode.Disposable {
  private entries: FormatEntry[] = [];
  private cache = new Map<string, { mtime: number; info?: FormatInfo; error?: string }>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private watcher: vscode.FileSystemWatcher | undefined;

  dispose(): void {
    this.watcher?.dispose();
    this.changed.dispose();
  }

  list(): FormatEntry[] {
    return this.entries;
  }

  get(name: string): FormatEntry | undefined {
    return this.entries.find((e) => e.name === name);
  }

  /** 設定されたフォルダの場所（見つからなければ undefined） */
  folderUri(): vscode.Uri | undefined {
    const f = formatFolder();
    if (!f) return undefined;
    if (path.isAbsolute(f)) return vscode.Uri.file(f);
    const ws = vscode.workspace.workspaceFolders?.[0];
    return ws ? vscode.Uri.joinPath(ws.uri, f) : undefined;
  }

  /** フォルダを読み直す（設定が変わったとき・ファイルが増減したとき） */
  async reload(): Promise<void> {
    this.watcher?.dispose();
    this.watcher = undefined;
    const folder = this.folderUri();
    if (!folder) {
      this.entries = [];
      this.changed.fire();
      return;
    }
    this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, "*.docx"));
    const again = () => void this.reload();
    this.watcher.onDidCreate(again);
    this.watcher.onDidChange(again);
    this.watcher.onDidDelete(again);

    let names: string[] = [];
    try {
      const items = await vscode.workspace.fs.readDirectory(folder);
      names = items
        .filter(([n, t]) => t === vscode.FileType.File && n.toLowerCase().endsWith(".docx") && !n.startsWith("~$"))
        .map(([n]) => n)
        .sort((a, b) => a.localeCompare(b, "ja"));
    } catch {
      names = [];
    }

    const entries: FormatEntry[] = [];
    for (const n of names) {
      const uri = vscode.Uri.joinPath(folder, n);
      const entry: FormatEntry = { name: n.replace(/\.docx$/i, ""), uri };
      try {
        const stat = await vscode.workspace.fs.stat(uri);
        const hit = this.cache.get(uri.fsPath);
        if (hit && hit.mtime === stat.mtime) {
          entry.info = hit.info;
          entry.error = hit.error;
        } else {
          try {
            entry.info = await analyzeFormat(await vscode.workspace.fs.readFile(uri));
          } catch (e) {
            entry.error = (e as Error).message;
          }
          this.cache.set(uri.fsPath, { mtime: stat.mtime, info: entry.info, error: entry.error });
        }
      } catch (e) {
        entry.error = (e as Error).message;
      }
      entries.push(entry);
    }
    this.entries = entries;
    this.changed.fire();
  }
}
