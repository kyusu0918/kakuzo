// kakuzo（書くぞ）— 新人賞・公募のための原稿ツール
import * as vscode from "vscode";
import { entries, showDialogueColor, showFullWidthSpace, updateSetting } from "./config";
import { isWordFormat } from "./core/entries";
import { convertWithPick, convertWithSelection } from "./convert";
import { Decorator } from "./decorations";
import { initLog } from "./log";
import { PanelProvider } from "./panel";
import { WordFormats } from "./formats";
import { Preview, PREVIEW_VIEW_TYPE } from "./preview";
import { SceneOutline } from "./sceneOutline";
import { Selection } from "./selection";
import { StatusView } from "./statusBar";
import { StyleChecker } from "./styleCheck";
import { isTargetDocument, isTargetUri } from "./target";
import { Tracker } from "./tracker";

export function activate(context: vscode.ExtensionContext): void {
  initLog(context);
  const tracker = new Tracker(context);
  const words = new WordFormats();
  const selection = new Selection(context, words);
  const status = new StatusView(tracker, selection);
  const decorator = new Decorator();
  const preview = new Preview(selection);
  const panel = new PanelProvider(tracker, selection, preview);
  const checker = new StyleChecker();
  context.subscriptions.push(tracker, status, decorator, words, selection, preview, panel, checker);
  // VS Code を開き直したとき、開いたままだったプレビューを作り直す
  context.subscriptions.push(
    vscode.window.registerWebviewPanelSerializer(PREVIEW_VIEW_TYPE, {
      deserializeWebviewPanel: async (webviewPanel) => preview.restore(webviewPanel),
    })
  );
  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider({ scheme: "file", language: "plaintext" }, checker, {
      providedCodeActionKinds: StyleChecker.kinds,
    }),
    vscode.languages.registerDocumentSymbolProvider(SceneOutline.selector, new SceneOutline(), { label: "シーン" })
  );
  context.subscriptions.push(vscode.window.registerWebviewViewProvider(PanelProvider.viewId, panel));

  const refresh = () => {
    status.update();
    panel.refresh();
  };
  context.subscriptions.push(tracker.onDidChange(refresh), selection.onDidChange(() => {
      status.update();
      panel.refresh(0);
      preview.refresh();
    }),
    words.onDidChange(() => {
      status.update();
      panel.refresh(0);
      preview.refresh();
    }));

  // 入力のたびではなく、少し間を置いて数え直す
  const pending = new Map<string, NodeJS.Timeout>();
  const debounceDocument = (doc: vscode.TextDocument) => {
    const key = doc.uri.toString();
    const t = pending.get(key);
    if (t) clearTimeout(t);
    pending.set(
      key,
      setTimeout(() => {
        pending.delete(key);
        void tracker.updateDocument(doc);
      }, 300)
    );
  };

  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (!isTargetDocument(e.document)) return;
      debounceDocument(e.document);
      decorator.schedule(e.document);
      checker.schedule(e.document);
      preview.changed(e.document);
    }),
    vscode.workspace.onDidOpenTextDocument((doc) => {
      void tracker.updateDocument(doc);
      checker.check(doc);
    }),
    // 保存せずに閉じた場合はディスク上の内容に戻す
    vscode.workspace.onDidCloseTextDocument((doc) => {
      void tracker.updateFromDisk(doc.uri);
      checker.forget(doc);
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      status.update();
      panel.followEditor(editor);
      preview.follow(editor);
    }),
    vscode.window.onDidChangeTextEditorSelection((e) => preview.reveal(e.textEditor)),
    vscode.window.onDidChangeVisibleTextEditors(() => {
      decorator.updateAll();
      preview.adopt();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("kakuzo.targetFolders") || e.affectsConfiguration("kakuzo.dayBoundary")) {
        void tracker.checkDay().then(() => tracker.scanAll());
        decorator.updateAll();
        checker.checkAll();
        panel.followEditor(vscode.window.activeTextEditor);
      }
      if (e.affectsConfiguration("kakuzo.check")) checker.checkAll();
      if (e.affectsConfiguration("kakuzo.color")) {
        decorator.rebuild();
      } else if (
        e.affectsConfiguration("kakuzo.showDialogueColor") ||
        e.affectsConfiguration("kakuzo.showFullWidthSpace")
      ) {
        decorator.updateAll();
      }
      // 応募先が変わったら、使わなくなった Word ファイルの見張りをやめる
      if (e.affectsConfiguration("kakuzo.entries")) words.sync(wordFiles());
      if (e.affectsConfiguration("kakuzo")) {
        refresh();
        preview.refresh();
      } else if (e.affectsConfiguration("editor", { languageId: "plaintext" })) {
        // .txt の補完の設定（パネルのチェックボックス）は、設定ファイルを手で書き換えたときも表示を合わせる
        refresh();
      }
    })
  );

  // 外部での作成・変更・削除（エクスプローラーでの追加や、他のエディタでの編集）
  const watcher = vscode.workspace.createFileSystemWatcher("**/*.txt");
  context.subscriptions.push(
    watcher,
    watcher.onDidCreate((uri) => void tracker.updateFromDisk(uri)),
    watcher.onDidChange((uri) => void tracker.updateFromDisk(uri)),
    watcher.onDidDelete((uri) => tracker.removed(uri))
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("kakuzo.convertToWord", () => convertWithSelection(selection)),
    vscode.commands.registerCommand("kakuzo.convertToWordPick", () => convertWithPick(selection)),
    vscode.commands.registerCommand("kakuzo.openPreview", () => {
      const doc = vscode.window.activeTextEditor?.document;
      preview.open(isTargetDocument(doc) ? doc : panelTarget());
    }),
    // 応募先はパネルの「応募先・書式」の欄で追加・編集する
    vscode.commands.registerCommand("kakuzo.editEntries", () => vscode.commands.executeCommand("kakuzo.panel.focus")),
    vscode.commands.registerCommand("kakuzo.toggleDialogueColor", () =>
      updateSetting("showDialogueColor", !showDialogueColor())
    ),
    vscode.commands.registerCommand("kakuzo.toggleFullWidthSpace", () =>
      updateSetting("showFullWidthSpace", !showFullWidthSpace())
    ),
    vscode.commands.registerCommand("kakuzo.resetProgress", async (uri?: vscode.Uri) => {
      // パネルからは対象の原稿が渡される。コマンドパレットからはアクティブなエディタ
      const fileUri =
        uri instanceof vscode.Uri && isTargetUri(uri)
          ? uri
          : isTargetDocument(vscode.window.activeTextEditor?.document)
            ? vscode.window.activeTextEditor!.document.uri
            : undefined;
      if (!fileUri) {
        void vscode.window.showWarningMessage("リセットする原稿をエディタで開いてください。");
        return;
      }
      const answer = await vscode.window.showWarningMessage(
        "開いている原稿の今日の進捗を0に戻しますか？（今の枚数・文字数を今日の基準にします）",
        { modal: true },
        "リセット"
      );
      if (answer !== "リセット") return;
      tracker.reset(fileUri);
    })
  );

  /** 応募先で使っている Word ファイルの一覧 */
  function wordFiles(): string[] {
    return entries().flatMap((e) => (isWordFormat(e.format) ? [e.format.wordFile] : []));
  }

  // パネルを操作中（エディタにフォーカスがない）でも、直前の原稿をプレビューできるように
  function panelTarget(): vscode.TextDocument | undefined {
    return vscode.window.visibleTextEditors.map((e) => e.document).find((d) => isTargetDocument(d));
  }

  // 起動時に対象ファイルをすべて数え、表示を整える
  void tracker.scanAll();
  decorator.updateAll();
  checker.checkAll();

  // 締切の時刻を過ぎたり日付が変わったりしたら、締切までの表示を更新する
  const clock = setInterval(() => {
    status.update();
    panel.refresh();
  }, 60 * 1000);
  context.subscriptions.push({ dispose: () => clearInterval(clock) });
}

export function deactivate(): void {}
