<template>
  <UContainer class="py-8">
    <h1 class="mb-6 text-2xl font-bold">記事一覧</h1>

    <UAlert
      v-if="error"
      color="error"
      title="記事を取得できませんでした"
      variant="subtle"
    />

    <p
      v-else-if="data && data.total === 0"
      class="text-muted"
    >
      記事はまだありません
    </p>

    <template v-else-if="data">
      <ul class="divide-y divide-default">
        <li
          v-for="article in data.articles"
          :key="article.id"
          class="py-4"
        >
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <UBadge
              color="neutral"
              :label="article.sourceName"
              variant="subtle"
            />
            <span
              v-if="article.author"
              class="text-muted"
            >
              {{ article.author }}
            </span>
            <!-- 利用者のブラウザのタイムゾーンで表示する。NuxtTime はハイドレーション前にブラウザ側で文字列を書き換えるため、SSR の HTML との不一致が起きない -->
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
        class="mt-6 flex justify-center"
        :items-per-page="data.pageSize"
        :page="data.page"
        :to="buildPageRoute"
        :total="data.total"
      />
    </template>
  </UContainer>
</template>

<script setup lang="ts">
  const route = useRoute()

  // ページ番号の検証はサーバーに任せ、URL の値をそのまま渡す。画面は応答のページ番号を正として表示する
  const { data, error } = await useFetch("/api/articles", {
    query: { page: computed(() => route.query.page) },
  })

  /**
   * UPagination の各ページのリンク先として、page クエリを付けたルートを返す。
   *
   * ページの切り替えを URL の遷移にし、再読み込みやブラウザの戻るで同じページに戻れるようにする。
   * UPagination が page を引数に呼ぶため、オブジェクトでは受けない。
   */
  const buildPageRoute = (page: number) => ({ query: { page } })

  // Nuxt の既定ではクエリだけの遷移でスクロール位置が保たれ、一覧の下のページ番号を選ぶと新しいページの末尾が表示される。新しい記事の取得後に先頭までスクロールする
  watch(
    () => data.value?.page,
    () => {
      window.scrollTo({ top: 0 })
    },
  )
</script>
