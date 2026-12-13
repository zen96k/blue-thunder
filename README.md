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

### 2. `.env` を作る

ここからは、開発コンテナ内のターミナルで実行します。

接続先の DB は環境変数で指定します。未設定のままだと、drizzle-kit がエラーで止まります。開発用のサンプルをコピーしてください。接続先はローカルの SQLite（`file:.data/db.sqlite`）になります。

シェルにすでに `NUXT_DATABASE_URL` が設定されていると、`.env` よりそちらが優先されます。本番の値を設定したシェルでは、以降の手順を実行しないでください。

```bash
cd web
cp .env.example .env
```

### 3. DB にテーブルを作る

マイグレーションを当てて、テーブルと初期データ（取得先の Qiita・Zenn）を作ります。drizzle-kit は `web/` で実行してください。

```bash
npx drizzle-kit migrate
```

### 4. 開発サーバーを起動する

```bash
npm run dev
```

http://localhost:3000 で開けます。記事の表示はまだ作っていないので、今は Nuxt の初期画面が出ます。

## よく使うコマンド

`web/` で実行します。

| コマンド                                         | 内容                                                                  |
| ------------------------------------------------ | --------------------------------------------------------------------- |
| `npm run dev`                                    | 開発サーバーを起動する                                                |
| `npm run lint`                                   | ESLint でチェックする                                                 |
| `npm run format`                                 | Prettier で整形する                                                   |
| `npm run typecheck`                              | 型チェックする                                                        |
| `npm test`                                       | テストを実行する                                                      |
| `npx drizzle-kit generate`                       | スキーマ（`server/database/schema/`）の変更からマイグレーションを作る |
| `npx drizzle-kit migrate`                        | マイグレーションを DB に当てる                                        |
| `node --env-file=.env scripts/fetch-articles.ts` | Qiita・Zenn のフィードから記事を取得して DB に保存する                |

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

GitHub Actions（`.github/workflows/fetch-articles.yml`）で、毎日 9:13 と 21:13（日本時間）に `scripts/fetch-articles.ts` を実行します。Actions の画面から手で実行することもできます。

- リポジトリの Secrets に、上の 2 つの環境変数を登録してください。
- 定期実行は、ワークフローがデフォルトブランチ（main）にあるときだけ動きます。
