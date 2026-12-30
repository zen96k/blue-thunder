<template>
  <UContainer class="py-8">
    <div class="mb-6 flex flex-wrap items-center justify-between gap-2">
      <h1 class="text-xl font-bold">記事一覧</h1>
      <!-- 選択中の判定には応答の取得先と件数を使用し、取得中は一覧と同じく前の表示を維持する -->
      <div
        v-if="data && !error"
        class="flex flex-wrap items-center gap-2"
      >
        <UFieldGroup
          aria-label="取得先"
          role="group"
        >
          <UButton
            v-for="option in sourceOptions"
            :key="option.label"
            v-bind="getSourceButtonProps({ isSelected: option.isSelected })"
            :aria-current="option.isSelected ? 'true' : undefined"
            color="neutral"
            :label="option.label"
            :to="option.to"
          />
        </UFieldGroup>
        <USelect
          aria-label="表示件数"
          :items="PAGE_SIZE_ITEMS"
          :model-value="data.pageSize"
          @update:model-value="selectPageSize"
        />
      </div>
    </div>

    <UAlert
      v-if="error"
      :actions="errorActions"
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
        <!-- wrap-break-word では長い著者名が折り返されず、画面が横方向にスクロールするため、wrap-anywhere を指定する -->
        <li
          v-for="article in data.articles"
          :key="article.id"
          class="py-4 wrap-anywhere"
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
            <!--
              利用者のブラウザのタイムゾーンで表示する。
              NuxtTime はハイドレーション前にブラウザ側で文字列を更新するため、SSR の HTML との不一致が発生しない
            -->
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
        class="-mx-4 mt-2 flex justify-center"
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
  import type { BadgeProps, ButtonProps } from "@nuxt/ui"

  // 既定の文字色は、ライトでは背景とのコントラスト比が 4.5 未満のため、濃い色を指定する
  const SOURCE_BADGE_PROPS: Record<string, BadgeProps> = {
    Qiita: { color: "success", class: "text-green-800 dark:text-success" },
    Zenn: { color: "info", class: "text-blue-700 dark:text-info" },
  }

  const PAGE_SIZE_ITEMS = PAGE_SIZES.map((pageSize) => ({
    label: `${pageSize}件`,
    value: pageSize,
  }))

  // OGP の URL と画像には絶対 URL が必要なため、本番の URL を指定する
  const SITE_URL = "https://blue-thunder.zen96k.vercel.app"

  // エラー画面には出力しないよう、nuxt.config.ts ではなくホーム画面で設定する
  useSeoMeta({
    ogTitle: "blue-thunder",
    ogDescription: "それは儚い夏の夢",
    ogType: "website",
    // ページ番号や取得先などの指定があっても、共有先で同じページとして扱われるよう固定する
    ogUrl: SITE_URL,
    ogImage: `${SITE_URL}/og-image.png`,
    ogImageAlt: "blue-thunder それは儚い夏の夢",
    ogImageWidth: 1200,
    ogImageHeight: 630,
    twitterCard: "summary_large_image",
  })

  const route = useRoute()

  // 取得先・ページ番号・件数の検証はサーバーに委ね、URL の値をそのまま受け渡す。
  // 画面は応答の値を正として表示する
  const { data, error, status, refresh } = await useFetch("/api/articles", {
    query: {
      source: computed(() => route.query.source),
      page: computed(() => route.query.page),
      pageSize: computed(() => route.query.pageSize),
    },
    // 再試行の時機は利用者に委ねるため、既定で有効な自動の再送を無効にする
    retry: false,
  })

  // 取得に失敗しても画面は描画できるため、既定では 200 を返す。
  // 画面の外からも失敗を判別できるよう、API のステータスコードを引き継ぐ
  const event = useRequestEvent()
  if (event && error.value) {
    setResponseStatus(event, error.value.status)
  }

  /**
   * URL に適用されなかった取得先・ページ番号・件数の指定があれば、その指定だけを除いた URL に置き換える。
   * 表示と URL を一致させるため、記事の取得に成功した場合に限り、応答の値と比較して判定する。
   */
  const removeInvalidQuery = async () => {
    if (status.value !== "success" || !data.value) {
      return
    }
    const { source, page, pageSize, ...validQuery } = route.query
    // 値のない指定（?source）は null になる。
    // 応答の「絞り込みなし」の null と一致させないよう、文字列に限定する
    const isSourceValid =
      typeof source === "string" && source === data.value.source
    // 02 のような表記は API でも有効なため、整数に変換して比較する
    const isPageValid =
      typeof page === "string" &&
      PAGE_NUMBER_PATTERN.test(page) &&
      Number(page) === data.value.page
    const isPageSizeValid =
      typeof pageSize === "string" && pageSize === String(data.value.pageSize)
    if (
      (source === undefined || isSourceValid) &&
      (page === undefined || isPageValid) &&
      (pageSize === undefined || isPageSizeValid)
    ) {
      return
    }
    if (isSourceValid) {
      validQuery.source = source
    }
    if (isPageValid) {
      validQuery.page = page
    }
    if (isPageSizeValid) {
      validQuery.pageSize = pageSize
    }
    await navigateTo({ query: validQuery, hash: route.hash }, { replace: true })
  }

  await removeInvalidQuery()
  // 再試行など、ブラウザでの取得にも適用する。
  // データは取得中も前の内容を保持するため、データではなく取得の状態を監視する
  watch(status, removeInvalidQuery)

  // 取得先やページを切り替える URL に含める件数。
  // URL に指定がない場合は追加しない
  // 件数を変更した直後に切り替えても選択した件数を維持するため、取得中は前の値を保持する応答ではなく、URL の値を使用する
  const inheritedPageSize = computed(() =>
    PAGE_SIZES.find((value) => String(value) === route.query.pageSize),
  )

  const sourceOptions = computed(() =>
    [{ slug: null, name: "全て" }, ...(data.value?.sources ?? [])].map(
      ({ slug, name }) => ({
        label: name,
        to: {
          query: {
            source: slug ?? undefined,
            pageSize: inheritedPageSize.value,
          },
        },
        isSelected: slug === data.value?.source,
      }),
    ),
  )

  /** 取得先を選択するボタンの外観を返す。 */
  const getSourceButtonProps = ({
    isSelected,
  }: {
    isSelected: boolean
  }): ButtonProps =>
    // subtle の既定の背景は未選択のボタンとの差が小さいため、一段濃い灰色を指定する
    isSelected
      ? { variant: "subtle", class: "bg-accented" }
      : { variant: "outline" }

  /**
   * 取得先を区別するためのバッジの配色を返す。
   * 配色が未定義の取得先は灰色とする。
   */
  const getSourceBadgeProps = ({
    sourceName,
  }: {
    sourceName: string
  }): BadgeProps => SOURCE_BADGE_PROPS[sourceName] ?? { color: "neutral" }

  /** 選択中の取得先を維持し、選択した件数の 1 ページ目に遷移する。 */
  const selectPageSize = async (pageSize: number) => {
    await navigateTo({
      query: { source: data.value?.source ?? undefined, pageSize },
    })
  }

  /**
   * URL の指定に応じた記事を再度取得する。
   * 取得に成功するまで、エラーの表示は継続する。
   */
  const retryFetch = async () => {
    await refresh()
  }

  const errorActions = computed(() => {
    const actions: ButtonProps[] = [
      {
        label: "再試行",
        color: "neutral",
        variant: "outline",
        size: "sm",
        loading: status.value === "pending",
        onClick: retryFetch,
      },
    ]
    // 指定がない URL では移動先が現在の URL と同じになり、再試行と区別できないため表示しない
    if (
      route.query.source !== undefined ||
      route.query.page !== undefined ||
      route.query.pageSize !== undefined
    ) {
      actions.unshift({
        label: "ホームに戻る",
        color: "neutral",
        variant: "outline",
        size: "sm",
        to: "/",
      })
    }
    return actions
  })

  /**
   * UPagination の各ページのリンク先として、選択中の取得先と件数を維持し、page クエリを付与したルートを返す。
   *
   * ページの切り替えを URL の遷移として実装し、再読み込みやブラウザの戻る操作で同一のページに復帰できるようにする。
   * UPagination が page を引数として呼び出すため、オブジェクトでは受け取らない。
   */
  const buildPageRoute = (page: number) => ({
    query: {
      source: data.value?.source ?? undefined,
      page,
      pageSize: inheritedPageSize.value,
    },
  })

  // Nuxt の既定ではクエリのみの遷移でスクロール位置が保持され、一覧の下部のページ番号を選択すると新しいページの末尾が表示される。
  // 新しい記事の取得後に先頭までスクロールする
  watch(
    [
      () => data.value?.source,
      () => data.value?.page,
      () => data.value?.pageSize,
    ],
    () => {
      window.scrollTo({ top: 0 })
    },
  )
</script>
