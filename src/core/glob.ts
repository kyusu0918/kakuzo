// 対象フォルダ判定用の簡易glob（vscode に依存しない）
//   **  … 0個以上のフォルダ
//   *   … フォルダ区切り以外の0文字以上
//   ?   … フォルダ区切り以外の1文字

export function globToRegExp(glob: string): RegExp {
  const g = glob.replace(/\\/g, "/");
  let re = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      if (g[i + 1] === "*") {
        const prevSlash = i === 0 || g[i - 1] === "/";
        const nextSlash = g[i + 2] === "/";
        if (prevSlash && nextSlash) {
          re += "(?:.*/)?"; // 「**/」は0個以上のフォルダ
          i += 2;
        } else if (prevSlash && i + 2 === g.length) {
          re += ".*"; // 末尾の「/**」
          i += 1;
        } else {
          re += ".*";
          i += 1;
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`, "i");
}

/** 相対パス（区切りは / でも \ でも可）がどれかのglobに合うか */
export function matchesAny(relativePath: string, globs: string[]): boolean {
  const p = relativePath.replace(/\\/g, "/");
  return globs.some((g) => globToRegExp(g).test(p));
}

/** 「HH:MM」と日時から「今日」の日付キー（YYYY-MM-DD）を返す。区切り時刻より前は前日扱い */
export function dayKey(now: Date, boundary: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(boundary.trim());
  const minutes = m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  const shifted = new Date(now.getTime() - minutes * 60 * 1000);
  const y = shifted.getFullYear();
  const mo = String(shifted.getMonth() + 1).padStart(2, "0");
  const d = String(shifted.getDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

/** 今日の始まりの時刻（ミリ秒） */
export function dayStart(now: Date, boundary: string): number {
  const key = dayKey(now, boundary);
  const [y, mo, d] = key.split("-").map(Number);
  const m = /^(\d{1,2}):(\d{2})$/.exec(boundary.trim());
  const h = m ? Number(m[1]) : 0;
  const mi = m ? Number(m[2]) : 0;
  return new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
}
