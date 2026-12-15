// 対象ファイルの判定（仕様書 4章）
import * as vscode from "vscode";
import { matchesAny } from "./core/glob";
import { targetFolders } from "./config";

export function isTargetUri(uri: vscode.Uri): boolean {
  if (uri.scheme !== "file" && uri.scheme !== "untitled") return false;
  if (uri.scheme === "untitled") return false;
  if (!uri.path.toLowerCase().endsWith(".txt")) return false;
  const relative = vscode.workspace.asRelativePath(uri, false);
  return matchesAny(relative, targetFolders());
}

export function isTargetDocument(doc: vscode.TextDocument | undefined): doc is vscode.TextDocument {
  return !!doc && isTargetUri(doc.uri);
}

/** ワークスペース内の対象ファイルをすべて探す */
export async function findTargetFiles(): Promise<vscode.Uri[]> {
  const uris = await vscode.workspace.findFiles("**/*.txt");
  return uris.filter(isTargetUri);
}
