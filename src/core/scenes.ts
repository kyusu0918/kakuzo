// シーンの一覧。仕様書 17章。vscode に依存しない
// 空行（または「＊」「◇」などの記号だけの行）で区切られた塊を、1つのシーンとする
import { countChars } from "./count";
import { isSeparatorLine } from "./style";

export interface Scene {
  /** 0始まりの行（最初と最後の、空行でない行） */
  startLine: number;
  endLine: number;
  /** 冒頭の一文（長ければ途中で切る） */
  head: string;
  /** 文字数（スペースを含めない） */
  chars: number;
}

/** 冒頭の一文を、この文字数までにする */
const HEAD_MAX = 24;

function isBreak(line: string): boolean {
  return line.trim() === "" || isSeparatorLine(line);
}

export function splitScenes(text: string): Scene[] {
  const lines = text.split(/\r\n|\r|\n/);
  const scenes: Scene[] = [];
  let i = 0;
  while (i < lines.length) {
    if (isBreak(lines[i])) {
      i++;
      continue;
    }
    const start = i;
    while (i < lines.length && !isBreak(lines[i])) i++;
    const body = lines.slice(start, i);
    scenes.push({
      startLine: start,
      endLine: i - 1,
      head: headOf(body[0]),
      chars: countChars(body.join("\n")),
    });
  }
  return scenes;
}

/** 「。！？」までの最初の文。ルビの記法は親文字だけにする */
export function headOf(line: string): string {
  const s = line
    .replace(/^[\s　]+/, "")
    .replace(/｜([^《\n]+)《[^》\n]*》/g, "$1")
    .replace(/《[^》\n]*》/g, "");
  const m = /^.*?[。！？!?](?:[」』）]*)/.exec(s);
  const first = m ? m[0] : s;
  return first.length > HEAD_MAX ? `${first.slice(0, HEAD_MAX)}…` : first;
}
