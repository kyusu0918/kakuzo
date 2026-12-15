// 書式（何文字×何行）での折り返し。Word の禁則処理に合わせる。仕様書 13.1。vscode に依存しない
//
// Word 2019 で、試験用の文書を開いて確かめた動きに合わせる。
// 動きは設定（LayoutRules）で変わる。プリセットは Word の既定の設定、応募用フォーマットはそのファイルの設定を使う。
// - 約物が続くときの詰め：閉じ括弧と始め括弧が並ぶ「」「」などは、間の空きを半分詰める
// - 句読点を詰める設定：行に収めるため、約物（、。「」など）を少しずつ詰める
// - ぶら下げ（既定はオン）：行が埋まったところに「、」「。」が来たら行の外へ出し、閉じ括弧はその行に押し込む
// - 行頭禁則の追い出し：行頭禁則文字（？！ など）が行頭に来るなら、前の字を次の行へ送る。
//   送った結果、行頭が全角スペースや行頭禁則文字になるなら、さらに前の字まで送る
// - 分離禁止（既定の設定のときだけ）：「……」「――」のように同じ記号が続くところでは改行しない
// - 行末禁則：行末に来てはいけない文字（「（ など）で終わったら、その字を次の行へ送る
// - ルビ付きの親文字は途中で分けない
import { parseRuby } from "./text";

/** 行末にぶら下げる句読点 */
export const HANGING = new Set([..."、。，．"]);

/** 行頭禁則（Word の「標準」） */
export const STANDARD_NO_START = [..."!%),.:;?]}¢°’”‰′″℃、。々〉》」』】〕゛゜ゝゞ・ヽヾ！％），．：；？］｝｡｣､･ﾞﾟ￠"].join("");

/** 行末禁則（Word の「標準」） */
export const STANDARD_NO_END = "$([\\{£¥‘“〈《「『【〔＄（［｛｢￡￥";

/** ぶら下げがオンのとき、行が埋まったところに来たらその行に押し込む閉じ括弧 */
const CLOSING = new Set([..."」』）〉》】〕］｝)]}｣"]);

/** 右側に空きのある約物（閉じ括弧・句読点） */
const CLOSE_LIKE = new Set([..."」』）〉》】〕］｝”’、。，．"]);
/** 左側に空きのある約物（始め括弧） */
const OPEN_LIKE = new Set([..."「『（〈《【〔［｛“‘"]);

/** 続けて並ぶと、その間では改行しない記号 */
const INSEPARABLE = new Set([..."…‥―—"]);

/**
 * 「句読点を詰める」設定のとき、行に収めるために閉じ括弧・句読点（、。」など）1つを詰められる最大の割合（その字の幅に対して）。
 * Word 2019 で作った PDF の字の位置から求めた。試験の144行のうち137行が Word と同じになる値
 */
export const PUNCT_SQUEEZE = 0.15;

/** 同じく、始め括弧（「『（ など）を詰められる最大の割合。試験では詰めないほうが Word に近かった */
export const OPEN_SQUEEZE = 0;
/** 行数だけのグリッドで句読点を詰める設定のとき、閉じ括弧・句読点1つで詰められる幅（字） */
export const LINES_GRID_SQUEEZE = 0.3;
/** 行数だけのグリッドで、1行で詰められる幅の上限（字）。句読点が多くてもこれ以上は詰めない */
export const LINES_GRID_SQUEEZE_MAX = 2.5;
/** ぶら下げなしで句読点を詰める設定のとき、行頭禁則の字を追い込むために閉じ括弧・句読点1つで詰められる幅（字） */
export const PUSH_IN_SQUEEZE = 0.5;

/** 折り返しの決まり。Word の段落・文書の設定に当たる */
export interface LayoutRules {
  /** 句読点のぶら下げ（Word の段落の「句読点のぶら下げを行う」） */
  hang: boolean;
  /** 文字間隔の調整が「句読点を詰める」か */
  compressPunct: boolean;
  /** 行頭禁則文字 */
  noStart: string;
  /** 行末禁則文字 */
  noEnd: string;
  /** 文字数も指定するグリッド（Word の「文字数と行数を指定する」）か。行数だけのグリッドなら false */
  charGrid?: boolean;
  /** 文字数も指定するグリッドで、字送りのうち文字の大きさを超える分の割合（約物のまわりでは詰められる） */
  gridExtra?: number;
}

/** Word で新しく作った文書と同じ設定（プリセットで使う） */
export const WORD_DEFAULT: LayoutRules = {
  hang: true,
  compressPunct: false,
  noStart: STANDARD_NO_START,
  noEnd: STANDARD_NO_END,
};

/** 折り返しの条件。chars は1行の字数、capacity は1行に入る全角の幅（字送りの端数を含む） */
export interface Wrap {
  chars: number;
  capacity?: number;
  rules?: LayoutRules;
}

function toWrap(w: number | Wrap): Required<Wrap> {
  if (typeof w === "number") return { chars: w, capacity: w, rules: WORD_DEFAULT };
  return { chars: w.chars, capacity: w.capacity ?? w.chars, rules: w.rules ?? WORD_DEFAULT };
}

/** 折り返しの単位。ふつうは1文字、ルビ付きの親文字はまとめて1つ */
export interface Unit {
  /** マス数 */
  len: number;
  first: string;
  last: string;
}

/** 1行（段落）を折り返しの単位に分ける */
export function unitsOf(line: string): Unit[] {
  const out: Unit[] = [];
  for (const s of parseRuby(line)) {
    if ("text" in s) {
      for (const ch of s.text) out.push({ len: 1, first: ch, last: ch });
    } else {
      const chars = [...s.base];
      out.push({ len: chars.length, first: chars[0], last: chars[chars.length - 1] });
    }
  }
  return out;
}

/** 折り返した各行の、最初の単位の位置。空の行なら [0]（1行） */
export function breakUnits(units: { len: number; first: string; last: string }[], wrap: number | Wrap): number[] {
  const { capacity, rules } = toWrap(wrap);
  const noStart = new Set([...rules.noStart]);
  const noEnd = new Set([...rules.noEnd]);
  const keepTogether = !rules.compressPunct && rules.noStart === STANDARD_NO_START;
  const single = (u: { len: number; first: string }) => (u.len === 1 ? u.first : "");
  const isPunct = (c: string) => CLOSE_LIKE.has(c) || OPEN_LIKE.has(c);
  const pair = (a: string, b: string) => (CLOSE_LIKE.has(a) && isPunct(b)) || (OPEN_LIKE.has(a) && OPEN_LIKE.has(b));
  // 約物が続くときの詰め。既定の設定では後ろの約物を、行数だけのグリッドで句読点を詰める設定では前の約物を半分にする。
  // 文字数も指定するグリッドで句読点を詰める設定では、半分にはしない（その代わり行に収めるときに少しずつ詰める）
  const halved = (i: number, lineStart: number): boolean => {
    const ch = single(units[i]);
    if (!isPunct(ch)) return false;
    if (!rules.compressPunct) return i > lineStart && pair(single(units[i - 1]), ch);
    if (rules.charGrid) return false;
    return i + 1 < units.length && pair(ch, single(units[i + 1]));
  };
  const width = (i: number, lineStart: number): number => units[i].len - (halved(i, lineStart) ? 0.5 : 0);
  // 句読点を詰める設定で、行に収めるために詰められる幅（閉じ括弧・句読点だけ。始め括弧は詰めない）
  const extra = rules.charGrid ? rules.gridExtra ?? 0 : 0;
  const squeezable = (i: number, lineStart: number): number => {
    if (!rules.compressPunct) return 0;
    const ch = single(units[i]);
    if (CLOSE_LIKE.has(ch)) return width(i, lineStart) * (rules.charGrid ? PUNCT_SQUEEZE : LINES_GRID_SQUEEZE) * (1 - extra) + extra;
    if (OPEN_LIKE.has(ch)) return width(i, lineStart) * OPEN_SQUEEZE * (1 - extra) + extra;
    return 0;
  };
  // 文字数も指定するグリッドで句読点を詰める設定では、行末の「。」」のように続く閉じ括弧・句読点は、どちらも半分にする
  const endPair = (last: number, lineStart: number): number =>
    rules.compressPunct && rules.charGrid && last > lineStart && CLOSE_LIKE.has(single(units[last])) && CLOSE_LIKE.has(single(units[last - 1]))
      ? 1
      : 0;
  const eps = 1e-9;
  // 追い込み：start から last までを、閉じ括弧・句読点を詰めて1行に収められるか
  const fitsPushedIn = (lineStart: number, last: number): boolean => {
    let total = 0;
    let room = 0;
    for (let k = lineStart; k <= last; k++) {
      const w = width(k, lineStart);
      total += w;
      if (CLOSE_LIKE.has(single(units[k]))) room += w * PUSH_IN_SQUEEZE;
    }
    return total - room <= capacity + eps;
  };
  const starts: number[] = [];
  let start = 0;
  const n = units.length;
  if (n === 0) return [0];
  while (start < n) {
    starts.push(start);
    // 入るだけ詰める（最低1単位）
    let i = start;
    let used = 0;
    let squeeze = 0;
    while (i < n) {
      const w = width(i, start);
      const sq = squeezable(i, start);
      if (i > start && used + w - (rules.charGrid ? squeeze + sq : Math.min(squeeze + sq, LINES_GRID_SQUEEZE_MAX)) - endPair(i, start) > capacity + eps) break;
      used += w;
      squeeze += sq;
      i++;
    }
    if (i < n) {
      const next = units[i].first;
      const after = i + 1 < n ? units[i + 1].first : "";
      // ぶら下げ・押し込みは、約物を詰めずに行が埋まっているときだけ
      if (rules.hang && used <= capacity + eps && (HANGING.has(next) || CLOSING.has(next)) && !noStart.has(after)) {
        // 句読点はぶら下げ、閉じ括弧は押し込む（1字だけ。続く字も行頭禁則なら追い出しにする）
        i++;
      } else if (!rules.hang && rules.compressPunct && noStart.has(next) && !noStart.has(after) && fitsPushedIn(start, i)) {
        // ぶら下げなしで句読点を詰める設定では、行頭禁則の字を句読点を詰めて前の行に追い込む
        i++;
      } else {
        // 分離禁止：「……」の間で分かれるなら、まとめて次の行へ
        if (keepTogether) {
          while (i - 1 > start && i < n && INSEPARABLE.has(units[i].first) && units[i - 1].last === units[i].first) i--;
        }
        // 行頭禁則：次の行の頭が禁則文字（または送った結果の全角スペース）なら、前の行の最後を送る
        let moved = false;
        while (i - 1 > start && i < n && (noStart.has(units[i].first) || (moved && units[i].first === "\u3000"))) {
          i--;
          moved = true;
        }
        // 行末禁則：行の最後が始め括弧などなら、次の行へ送る
        while (i - 1 > start && noEnd.has(units[i - 1].last)) i--;
      }
    }
    start = i;
  }
  return starts;
}

/** 1行（段落）を書式で折り返したときの行数 */
export function wrappedRows(line: string, wrap: number | Wrap): number {
  return breakUnits(unitsOf(line), wrap).length;
}

/** 複数の行を書式で折り返したときの行数の合計 */
export function countFormatLines(lines: string[], wrap: number | Wrap): number {
  let total = 0;
  for (const l of lines) total += wrappedRows(l, wrap);
  return total;
}
