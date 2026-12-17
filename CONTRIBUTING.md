# 開発

kakuzo（書く造）の開発の手順です。使い方は README.md を見てください。

## ビルドとテスト

```
npm install
npm run compile     # dist/extension.js をビルド
npm run typecheck   # 型チェック
npm test            # 計数エンジン・Word生成などのテスト
```

VS Code でこのフォルダを開いて F5 を押すと、拡張機能を読み込んだ別のウィンドウが開きます。起動の設定は `.vscode/launch.json` にあります。

## .vsix を作る

```
npx @vscode/vsce package
```

できた .vsix は、VS Code の拡張機能のビューの「…」→「VSIX からのインストール...」で入れられます。

## ソースの構成

- `src/core/`：計数・折り返し・Word 生成など、VS Code に依存しない処理。`npm test` で確かめられます
- `src/`：サイドバー、ステータスバー、プレビューなど、VS Code とつなぐ部分
