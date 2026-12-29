<template>
  <UContainer class="py-8">
    <h1 class="mb-6 text-xl font-bold">記事一覧</h1>

    <UAlert
      v-if="error"
      :actions="[
        {
          label: '再試行',
          color: 'neutral',
          variant: 'outline',
          size: 'sm',
          loading: status === 'pending',
          onClick: retryFetch,
        },
      ]"
      color="error"
      description="時間をおいて再試行してください"
      orientation="horizontal"
      title="記事を取得できませんでした"
      variant="subtle"
    />

    <p
      v-else-if="data && data.total === 0"
      class="text-muted"
    >
      記事がありません
    </p>

    <template v-else-if="data">
      <!-- 狭い画面では左右の余白の分も使用し、なお画面の幅を超える場合は折り返す -->
      <UPagination
        aria-label="ページ選択（上）"
        class="-mx-4 mb-2 flex justify-center"
        :items-per-page="data.pageSize"
        :page="data.page"
        :to="buildPageRoute"
        :total="data.total"
        :ui="{ list: 'flex-wrap justify-center' }"
      />

      <ul class="divide-y divide-default">
        <li
          v-for="article in data.articles"
          :key="article.id"
          class="py-4"
        >
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <UBadge
              v-bind="getSourceBadgeProps({ sourceName: article.sourceName })"
              :label="article.sourceName"
              variant="subtle"
            />
            <span
              v-if="article.author"
              class="text-muted"
            >
              {{ article.author }}
            </span>
            <!-- 利用者のブラウザのタイムゾーンで表示する。NuxtTime はハイドレーション前にブラウザ側で文字列を更新するため、SSR の HTML との不一致が発生しない -->
            <NuxtTime
              v-if="article.publishedAt"
              class="text-muted"
              date-style="long"
              :datetime="article.publishedAt"
              locale="ja-JP"
              time-style="short"
            />
          </div>
          <ULink
            class="mt-1 block text-lg font-semibold text-highlighted hover:underline"
            rel="noopener noreferrer"
            target="_blank"
            :to="article.url"
          >
            {{ article.title }}
          </ULink>
        </li>
      </ul>

      <UPagination
        aria-label="ページ選択（下）"
        class="-mx-4 mt-6 flex justify-center"
        :items-per-page="data.pageSize"
        :page="data.page"
        :to="buildPageRoute"
        :total="data.total"
        :ui="{ list: 'flex-wrap justify-center' }"
      />
    </template>
  </UContainer>
</template>

<script setup lang="ts">
  import type { BadgeProps } from "@nuxt/ui"

  // 既定の文字色は、ライトでは背景とのコントラスト比が 4.5 未満のため、濃い色を指定する
  const SOURCE_BADGE_PROPS: Record<string, BadgeProps> = {
    Qiita: { color: "success", class: "text-green-800 dark:text-success" },
    Zenn: { color: "info", class: "text-blue-700 dark:text-info" },
  }

  const route = useRoute()

  // ページ番号の検証はサーバーに委ね、URL の値をそのまま受け渡す。画面は応答のページ番号を正として表示する
  const { data, error, status, refresh } = await useFetch("/api/articles", {
    query: { page: computed(() => route.query.page) },
    // 再試行の時機は利用者に委ねるため、既定で有効な自動の再送を無効にする
    retry: false,
  })

  // 取得に失敗しても画面は描画できるため、既定では 200 を返す。画面の外からも失敗を判別できるよう、API のステータスコードを引き継ぐ
  const event = useRequestEvent()
  if (event && error.value) {
    setResponseStatus(event, error.value.status)
  }

  /** 取得先を区別するためのバッジの配色を返す。配色が未定義の取得先は灰色とする。 */
  const getSourceBadgeProps = ({
    sourceName,
  }: {
    sourceName: string
  }): BadgeProps => SOURCE_BADGE_PROPS[sourceName] ?? { color: "neutral" }

  /** URL のページ番号の記事を再度取得する。取得に成功するまで、エラーの表示は継続する。 */
  const retryFetch = async () => {
    await refresh()
  }

  /**
   * UPagination の各ページのリンク先として、page クエリを付与したルートを返す。
   *
   * ページの切り替えを URL の遷移として実装し、再読み込みやブラウザの戻る操作で同一のページに復帰できるようにする。
   * UPagination が page を引数として呼び出すため、オブジェクトでは受け取らない。
   */
  const buildPageRoute = (page: number) => ({ query: { page } })

  // Nuxt の既定ではクエリのみの遷移でスクロール位置が保持され、一覧の下部のページ番号を選択すると新しいページの末尾が表示される。新しい記事の取得後に先頭までスクロールする
  watch(
    () => data.value?.page,
    () => {
      window.scrollTo({ top: 0 })
    },
  )
</script>
