# blue-thunder

Qiita と Zenn の人気記事を集めて表示する、自分用の Web アプリです（開発中）。アプリ本体は `web/`（Nuxt）にあります。

## 必要なもの

- Docker が動く環境（OrbStack など）と、ホストの bash
- 空白を含まないフォルダへのクローン（開発コンテナのスクリプトが、空白を含むパスに対応していないため）
- VS Code と Dev Containers 拡張機能
- ホストの `~/.zsh_history`
  - 開発コンテナがこのファイルをマウントするため、ないとコンテナを作れません。ない場合は `touch ~/.zsh_history` で作ってください。

## はじめに動かすまで

クローンしただけでは動きません。次の手順で準備します。

### 1. 開発コンテナを開く

クローンしたフォルダを VS Code で開き、コマンドパレットから「Dev Containers: Reopen in Container」（日本語表示では「開発コンテナー: コンテナーで再度開く」）を実行します。

コンテナの作成と起動のときに、次のことが自動で行われます。

- Node.js（mise）と、Claude Code・Codex CLI のインストール
- `web/` の依存パッケージのインストール（`npm ci`）
- ローカルの DB を置く `web/.data` フォルダの作成
- `.env` がなければ、サンプル（`.env.example`）からのコピー（`.devcontainer/.env` と `web/.env`。すでにあれば書き換えません）

### 2. `web/.env` を確認する

ここからは、開発コンテナ内のターミナルで実行します。

接続先の DB は `web/.env` の `NUXT_DATABASE_URL` で指定します。コンテナの起動時にコピーされたままなら、接続先はローカルの SQLite（`file:.data/db.sqlite`）です。`web/.env` が前からあった場合は書き換えられないので、`NUXT_DATABASE_URL` が開発用の DB を指しているか確認してから次へ進んでください。

シェルにすでに `NUXT_DATABASE_URL` が設定されていると、`.env` よりそちらが優先されます。本番の値を設定したシェルでは、以降の手順を実行しないでください。

### 3. DB にテーブルを作る

マイグレーションを当てて、テーブルと初期データ（取得先の Qiita・Zenn）を作ります。drizzle-kit は `web/` で実行してください。

```bash
cd web
npx drizzle-kit migrate
```

### 4. 開発サーバーを起動する

```bash
npm run dev
```

http://localhost:3000 で開けます。記事の表示はまだ作っていないので、今は Nuxt の初期画面が出ます。

## Claude Code の MCP

Claude Code から GitHub・Turso・Vercel を操作できるように、`.mcp.json` に MCP サーバーを登録しています。使うときは次の準備をします。

### GitHub

GitHub の PAT（Personal access token）を渡します。

1. GitHub の Settings → Developer settings → Personal access tokens → Fine-grained tokens で、このリポジトリだけを対象に、使う分の権限で PAT を作ります。
2. `.devcontainer/.env` に `GITHUB_PERSONAL_ACCESS_TOKEN=<PAT>` の行を書きます。サンプルからコピーされていれば、`GITHUB_PERSONAL_ACCESS_TOKEN=` のあとに PAT を書くだけです（このファイルは `.gitignore` の対象です。強制的に追加したりコミットしたりしないでください）。
3. コンテナをリビルドします。`.devcontainer/.env` はコンテナを作るときに読まれるため、書き換えたらリビルドが要ります。

### Turso・Vercel

OAuth で認証します。開発コンテナ内で Claude Code を開き、`.mcp.json` のサーバーを使うか聞かれたら許可します。そのあと `/mcp` で turso と vercel をそれぞれ選んで認証します。

- Turso は、承認画面でグループに絞って読み取り専用にするのがおすすめです（本番の DB を書き換えられるため）。
- ブラウザがエラーで戻れなかったら、Claude Code に出る URL の入力欄に、ブラウザのアドレス欄の URL を全部貼ります。

## よく使うコマンド

`web/` で実行します。

| コマンド                                          | 内容                                                                  |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| `npm run dev`                                     | 開発サーバーを起動する                                                |
| `npm run lint`                                    | ESLint でチェックする                                                 |
| `npm run format`                                  | Prettier で整形する                                                   |
| `npm run typecheck`                               | 型チェックする                                                        |
| `npm test`                                        | テストを実行する                                                      |
| `npx drizzle-kit generate`                        | スキーマ（`server/database/schema/`）の変更からマイグレーションを作る |
| `npx drizzle-kit migrate`                         | マイグレーションを DB に当てる                                        |
| `node --env-file=.env scripts/import-articles.ts` | Qiita・Zenn のフィードから記事を取得して DB に保存する                |

## 本番環境

本番の DB には Turso を使います。`.env` は使わず、実行環境の環境変数で接続先を渡します。

| 環境変数                   | 内容                           |
| -------------------------- | ------------------------------ |
| `NUXT_DATABASE_URL`        | Turso の URL（`libsql://...`） |
| `NUXT_DATABASE_AUTH_TOKEN` | Turso の認証トークン           |

### マイグレーション

本番の DB へのマイグレーションは、GitHub Actions（`.github/workflows/migrate-database.yml`）で `npx drizzle-kit migrate` を実行して当てます。本番の DB を変えるため、手動の実行（Actions の画面・GitHub CLI・API）のときだけ動きます。Actions の画面からは main ブランチを選んで実行してください（ほかのブランチを選ぶとジョブは飛ばされます）。

- リポジトリの Secrets に、上の 2 つの環境変数を登録してください（記事の定期取得と同じものです）。
- 新しいマイグレーションを main に入れたら、実行してください。
- 本番の DB を作ったばかりのときは、記事の定期取得より先に実行してください。テーブルや取得先のデータがないと、記事の取得が失敗します。
- 記事の定期取得と同時には走りません。片方が走っている間、もう片方は待ちます。待っている間にさらに実行されると、待っていた方は取り消されるので、そのときは実行し直してください。

### 記事の定期取得

GitHub Actions（`.github/workflows/import-articles.yml`）で、毎日 9:13 と 21:13（日本時間）に `scripts/import-articles.ts` を実行します。Actions の画面から手で実行することもできます。

- リポジトリの Secrets に、上の 2 つの環境変数を登録してください。
- 定期実行は、ワークフローがデフォルトブランチ（main）にあるときだけ動きます。
