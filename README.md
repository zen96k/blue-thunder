# blue-thunder

Qiita と Zenn の人気記事を収集して表示する、個人用の Web アプリです（開発中）。アプリ本体は `web/`（Nuxt）にあります。

## 前提条件

- Docker が動作する環境（OrbStack など）と、ホストの bash
- 空白を含まないフォルダへのクローン（開発コンテナのスクリプトが、空白を含むパスに対応していないため）
- VS Code と Dev Containers 拡張機能
- ホストの `~/.zsh_history`
  - 開発コンテナがこのファイルをマウントするため、存在しないとコンテナを作成できません。存在しない場合は `touch ~/.zsh_history` で作成してください。

## 初回起動の手順

クローンしただけでは動作しません。次の手順で準備します。

### 1. 開発コンテナを開く

クローンしたフォルダを VS Code で開き、コマンドパレットから「Dev Containers: Reopen in Container」（日本語表示では「開発コンテナー: コンテナーで再度開く」）を実行します。

コンテナの作成時と起動時に、次の処理が自動で実行されます。

- Node.js（mise）と、Claude Code・Codex CLI のインストール
- `web/` の依存パッケージのインストール（`npm ci`）
- ローカルの DB を格納する `web/.data` フォルダの作成
- `.env` が存在しなければ、サンプル（`.env.example`）からのコピー（`.devcontainer/.env` と `web/.env`。既に存在する場合は上書きしません）
- e2e テストで使用する Chromium のインストール

### 2. `web/.env` を確認する

以降は、開発コンテナ内のターミナルで実行します。

接続先の DB は `web/.env` の `NUXT_DATABASE_URL` で指定します。コンテナの起動時にコピーされたままであれば、接続先はローカルの SQLite（`file:.data/db.sqlite`）です。`web/.env` が以前から存在した場合は上書きされないため、`NUXT_DATABASE_URL` が開発用の DB を指定しているか確認してから次の手順へ進んでください。

シェルに既に `NUXT_DATABASE_URL` が設定されていると、`.env` よりそちらが優先されます。本番の値を設定したシェルでは、以降の手順を実行しないでください。

### 3. DB にテーブルを作成する

マイグレーションを適用して、テーブルと初期データ（取得先の Qiita・Zenn）を作成します。drizzle-kit は `web/` で実行してください。

```bash
cd web
npx drizzle-kit migrate
```

### 4. 記事を取得する

Qiita・Zenn のフィードから記事を取得して、DB に保存します。DB に記事がない場合、画面には「記事がありません」と表示されます。

```bash
node --env-file=.env scripts/import-articles.ts
```

### 5. 開発サーバーを起動する

```bash
npm run dev
```

http://localhost:3000 で記事一覧を閲覧できます。

## Claude Code の MCP

Claude Code から GitHub・Turso・Vercel を操作できるように、`.mcp.json` に MCP サーバーを登録しています。使用する際は、次の準備を行います。

### GitHub

GitHub の PAT（Personal access token）を指定します。

1. GitHub の Settings → Developer settings → Personal access tokens → Fine-grained tokens で、このリポジトリのみを対象に、必要最小限の権限で PAT を作成します。
2. `.devcontainer/.env` に `GITHUB_PERSONAL_ACCESS_TOKEN=<PAT>` の行を記載します。サンプルからコピーされていれば、`GITHUB_PERSONAL_ACCESS_TOKEN=` の後に PAT を記載するだけです（このファイルは `.gitignore` の対象です。強制的に追加したりコミットしたりしないでください）。
3. コンテナをリビルドします。`.devcontainer/.env` はコンテナの作成時に読み込まれるため、変更した場合はリビルドが必要です。

### Turso・Vercel

OAuth で認証します。開発コンテナ内で Claude Code を開き、`.mcp.json` のサーバーの使用可否を問われたら許可します。その後、`/mcp` で turso と vercel をそれぞれ選択して認証します。

- Turso は、承認画面で対象をグループに限定し、読み取り専用にすることを推奨します（本番の DB を変更できるため）。
- ブラウザがエラーで戻れない場合は、Claude Code に表示される URL の入力欄に、ブラウザのアドレス欄の URL を全て貼り付けます。

## 用語

コードやドキュメントで使用する用語は、[用語の一覧](docs/glossary.md)を参照してください。

## よく使用するコマンド

`web/` で実行します。

| コマンド                                             | 内容                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| `npm run dev`                                        | 開発サーバーを起動する                                                    |
| `npm run lint`                                       | ESLint で検査する                                                         |
| `npm run format`                                     | Prettier で整形する                                                       |
| `npm run typecheck`                                  | 型を検査する                                                              |
| `npm test`                                           | 全てのテスト（単体テスト・e2e テスト）を実行し、網羅率を計測する          |
| `npx vitest run --project unit`                      | 単体テストのみを実行する                                                  |
| `npx vitest run --project e2e`                       | e2e テストのみを実行する                                                  |
| `npx drizzle-kit generate`                           | スキーマ（`server/database/schema/`）の変更からマイグレーションを作成する |
| `npx drizzle-kit migrate`                            | マイグレーションを DB に適用する                                          |
| `node --env-file=.env scripts/import-articles.ts`    | Qiita・Zenn のフィードから記事を取得して DB に保存する                    |
| `node --env-file=.env scripts/refresh-articles.ts`   | 保存済みの記事のページを確認し、リンク切れの判定と記事の情報を更新する    |
| `node --env-file=.env scripts/fill-search-titles.ts` | 保存済みの記事に検索用のタイトルを保存する                                |

### テスト

- 単体テスト（`test/unit/`）は、サーバー側の処理と、画面の処理のうち `app/utils/` の関数を個別に確認します。
- e2e テスト（`test/e2e/`）は、アプリをビルドして起動し、ホーム画面とエラー画面をブラウザ（Chromium）で確認します。DB にはテスト専用の一時的な SQLite を使用し、`web/.env` や環境変数で指定した DB には接続しません。
- 単体テストの網羅率は、原則として 100% を目標とします。100% を下回ると `npm test` は失敗します。e2e テストで確認する処理や、処理を含まない宣言は、`vitest.config.ts` で計測の対象から除外します。
- Chromium が存在せず e2e テストが失敗する場合は、`npx playwright-core install --with-deps chromium` を実行してください。

## PR の検査

main への PR を作成または更新すると、GitHub Actions（`.github/workflows/check-code.yml`）が、単体テスト・e2e テスト・単体テストの網羅率・ESLint・型チェックを実行します。

- 検査に成功していない PR は、main にマージできません。
- 同じ PR に続けて push した場合、古いコミットの検査は中止されます。

## 本番環境

本番環境には Vercel、本番の DB には Turso を使用します。URL は https://blue-thunder.zen96k.vercel.app/ です。DB の接続先は `.env` を使用せず、環境変数で指定します（Vercel ではプロジェクトの環境変数〔Production〕、GitHub Actions ではリポジトリの Secrets に登録します）。

| 環境変数                   | 内容                           |
| -------------------------- | ------------------------------ |
| `NUXT_DATABASE_URL`        | Turso の URL（`libsql://...`） |
| `NUXT_DATABASE_AUTH_TOKEN` | Turso の認証トークン           |

### デプロイ

`web/`、またはデプロイ・マイグレーションのワークフローの変更を main に push すると、GitHub Actions（`.github/workflows/deploy-production.yml`）が次の処理を順に実行します。前の処理が失敗した場合、以降の処理は実行されません。

1. 検査（PR の検査のワークフローを呼び出す）
2. 本番の DB へのマイグレーション（下記のワークフローを呼び出す）
3. Vercel の本番環境へのデプロイ（Vercel CLI）

- リポジトリの Secrets に、上の 2 つの環境変数と、`VERCEL_TOKEN`・`VERCEL_ORG_ID`・`VERCEL_PROJECT_ID` を登録してください。
- Vercel の Git 連携によるデプロイは、`web/vercel.json` で無効にしています。
- README や開発コンテナなどのみの変更では実行されません。デプロイに失敗した後も、これらのみの push では再度デプロイされないため、手動で実行してください。
- 手動（Actions の画面・GitHub CLI・API）でも実行できます。手動で実行する場合は main ブランチを選択してください（他のブランチを選択するとジョブはスキップされます）。
- デプロイのワークフローは同時に実行されません。また、デプロイのジョブの冒頭で main の最新コミットと比較し、`web/`、またはデプロイ・マイグレーションのワークフローに差分がある場合は、デプロイを中止します。

### マイグレーション

本番の DB へのマイグレーションは、GitHub Actions（`.github/workflows/migrate-database.yml`）で `npx drizzle-kit migrate` を実行して適用します。デプロイのワークフローから呼び出されて自動で適用されるほか、手動（Actions の画面・GitHub CLI・API）でも実行できます。手動で実行する場合は main ブランチを選択してください（他のブランチを選択するとジョブはスキップされます）。

- リポジトリの Secrets に、上の 2 つの環境変数を登録してください（記事の定期取得と同じものです）。
- 本番の DB を新規作成した場合は、記事の定期取得が始まる前に、デプロイまたは手動実行でマイグレーションを適用してください。テーブルや取得先のデータが存在しないと、記事の取得が失敗します。
- 記事の定期取得・記事の定期確認・検索用のタイトルの保存と同時には実行されません。いずれかの実行中は、他が待機します。

### 記事の定期取得

GitHub Actions（`.github/workflows/import-articles.yml`）で、毎日 9:13 と 21:13（日本時間）に `scripts/import-articles.ts` を実行します。Actions の画面から手動で実行することも可能です。

- リポジトリの Secrets に、上の 2 つの環境変数を登録してください。
- 定期実行は、ワークフローがデフォルトブランチ（main）にある場合のみ動作します。

### 記事の定期確認

GitHub Actions（`.github/workflows/refresh-articles.yml`）で、毎日 3:43 と 15:43（日本時間）に `scripts/refresh-articles.ts` を実行し、保存済みの記事のページを確認します。手動（Actions の画面・GitHub CLI・API）でも実行できます。手動で実行する場合は main ブランチを選択してください（他のブランチを選択するとジョブはスキップされます）。

- ページが 404 または 410 を返した記事はリンク切れと判定し、一覧に表示しません。その後の確認で 200 を返すと、再び表示します。
- ページのタイトル・著者・投稿日時が保存した値と異なる場合は、ページの値に更新します。
- 1 回に確認する記事は、取得先ごとに最大 1,000 件です。確認していない期間が長い記事から順に確認します。
- アクセスの回数の超過（429）や 5 件連続の失敗で確認を中止した場合と、ページの形式が変更された可能性がある場合は、ワークフローが失敗します。
- リポジトリの Secrets に、上の 2 つの環境変数を登録してください。

### 検索用のタイトルの保存

記事の検索には、全角と半角などの表記の違いを統一した検索用のタイトル（`articles` の `search_title`）を使用します。記事の取得時に保存されますが、次の場合は、保存済みの記事にも保存するため、GitHub Actions（`.github/workflows/fill-search-titles.yml`）を手動（Actions の画面・GitHub CLI・API）で実行してください。手動で実行する場合は main ブランチを選択してください（他のブランチを選択するとジョブはスキップされます）。

- `search_title` の列を追加するマイグレーションを適用した後（実行するまで、保存済みの記事は検索結果に表示されません）
- 表記の違いを統一する規則（`server/articles/domain/search-text.ts`）を変更した後

リポジトリの Secrets に、上の 2 つの環境変数を登録してください。
