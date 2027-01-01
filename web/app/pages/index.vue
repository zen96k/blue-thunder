<template>
  <div>
    <!-- 既定のアニメーションは線が画面の外から始まり、短時間の取得では見えないため、往復するものを指定する -->
    <UProgress
      v-if="status === 'pending'"
      animation="swing"
      class="fixed inset-x-0 top-0 z-50"
      :get-value-label="() => '記事を取得中'"
      size="sm"
    />
    <!-- 取得中は前の表示を維持するため、前の取得先のまま件数やページを選択できないよう、操作をブロックする -->
    <UContainer
      class="py-8"
      :inert="status === 'pending'"
    >
      <div class="mb-6">
        <h1 class="text-xl font-bold">記事一覧</h1>
        <!-- 選択中の判定には応答の取得先と件数を使用し、取得中は一覧と同じく前の表示を維持する -->
        <div
          v-if="data && !error"
          class="mt-4 flex flex-wrap gap-2"
        >
          <!-- 1 行に収まらない場合に検索だけが 1 行目に表示されるよう、検索の最小の幅を指定し、取得先・表示件数・全体の件数は 1 つの要素にまとめる -->
          <form
            class="min-w-60 flex-1"
            role="search"
            @submit.prevent="searchArticles"
          >
            <UFieldGroup class="w-full">
              <UInput
                ref="keywordInput"
                v-model="enteredKeyword"
                aria-label="タイトルのキーワード"
                class="flex-1"
                enterkeyhint="search"
                :maxlength="KEYWORD_MAX_LENGTH"
                placeholder="タイトルを検索"
                type="search"
              />
              <UButton
                color="neutral"
                label="検索"
                type="submit"
                variant="outline"
              />
            </UFieldGroup>
          </form>
          <!-- 幅 320px などの狭い画面で横方向のスクロールが発生しないよう、収まらない場合は全体の件数を折り返す -->
          <div class="flex flex-wrap gap-2">
            <UFieldGroup
              aria-label="取得先"
              role="group"
            >
              <!-- subtle の既定の背景は未選択のボタンとの差が小さいため、選択中のボタンには一段濃い灰色を指定する -->
              <UButton
                v-for="option in sourceOptions"
                :key="option.label"
                :aria-current="option.isSelected ? 'true' : undefined"
                :class="option.isSelected ? 'bg-accented' : undefined"
                color="neutral"
                :label="option.label"
                :to="option.to"
                :variant="option.isSelected ? 'subtle' : 'outline'"
              />
            </UFieldGroup>
            <!--
              選択肢は既定では body の直下に描画され、取得中の操作のブロックが適用されないため、この位置に描画する。
              閉じている間に出力される空の要素の分だけ余白が増えないよう、div で囲む
            -->
            <div class="flex">
              <!-- ページ選択のアイコンは CSS の mask で描画され、重ね順の指定がない選択肢より前面に表示されるため、z-10 を指定する -->
              <USelect
                aria-label="表示件数"
                :items="PAGE_SIZE_ITEMS"
                :model-value="data.pageSize"
                :portal="false"
                :ui="{ content: 'z-10' }"
                @update:model-value="selectPageSize"
              />
            </div>
            <span class="self-center text-sm text-muted">
              全{{ data.total.toLocaleString("ja-JP") }}件
            </span>
          </div>
        </div>
      </div>

      <UAlert
        v-if="error"
        color="error"
        description="時間をおいて再試行してください"
        orientation="horizontal"
        title="記事を取得できませんでした"
        variant="subtle"
      >
        <template #actions>
          <!-- 指定がない URL では移動先が現在の URL と同じになり、再試行と区別できないため表示しない -->
          <UButton
            v-if="hasArticleQuery"
            color="neutral"
            label="ホームに戻る"
            size="sm"
            to="/"
            variant="outline"
          />
          <!-- 取得に成功するまで、エラーの表示は継続する -->
          <UButton
            color="neutral"
            label="再試行"
            :loading="status === 'pending'"
            size="sm"
            variant="outline"
            @click="refresh()"
          />
        </template>
      </UAlert>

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
          <ArticleListItem
            v-for="article in data.articles"
            :key="article.id"
            :article="article"
          />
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
  </div>
</template>

<script setup lang="ts">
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

  // キーワード・取得先・ページ番号・件数の検証はサーバーに委ね、URL の値をそのまま受け渡す。
  // 画面は応答の値を正として表示する
  const { data, error, status, refresh } = await useFetch("/api/articles", {
    query: {
      keyword: computed(() => route.query.keyword),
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
   * URL に適用されなかったキーワード・取得先・ページ番号・件数の指定があれば、その指定だけを除いた URL に置き換える。
   * 表示と URL を一致させるため、記事の取得に成功した場合に限り、応答の値と比較して判定する。
   */
  const removeInvalidQuery = async () => {
    if (status.value !== "success" || !data.value) {
      return
    }
    const { keyword, source, page, pageSize, ...otherQuery } = route.query
    const validQuery = {
      // 値のない指定（?keyword や ?source）は null になる。
      // 応答の「検索なし」「絞り込みなし」の null と一致させないよう、文字列に限定する
      keyword:
        typeof keyword === "string" && keyword === data.value.keyword
          ? keyword
          : undefined,
      source:
        typeof source === "string" && source === data.value.source
          ? source
          : undefined,
      // 02 のような表記は API でも有効なため、整数に変換して比較する
      page:
        typeof page === "string" &&
        PAGE_NUMBER_PATTERN.test(page) &&
        Number(page) === data.value.page
          ? page
          : undefined,
      pageSize: pageSize === String(data.value.pageSize) ? pageSize : undefined,
    }
    if (
      keyword === validQuery.keyword &&
      source === validQuery.source &&
      page === validQuery.page &&
      pageSize === validQuery.pageSize
    ) {
      return
    }
    await navigateTo(
      { query: { ...otherQuery, ...validQuery }, hash: route.hash },
      { replace: true },
    )
  }

  await removeInvalidQuery()
  // 再試行など、ブラウザでの取得にも適用する。
  // データは取得中も前の内容を保持するため、データではなく取得の状態を監視する
  watch(status, removeInvalidQuery)

  // 検索や、取得先・ページの切り替えの URL に含める件数。
  // URL に指定がない場合は追加しないよう、既定の件数を含む応答ではなく、URL の値を使用する
  const inheritedPageSize = computed(() =>
    PAGE_SIZES.find((value) => String(value) === route.query.pageSize),
  )

  /**
   * キーワード・取得先・ページ・件数を指定したルートを返す。
   * キーワード・取得先・件数は、省略すると現在の値を維持する。
   * ページは、省略すると 1 ページ目になる。
   */
  const buildRoute = ({
    keyword = data.value?.keyword,
    source = data.value?.source,
    page,
    pageSize = inheritedPageSize.value,
  }: {
    keyword?: string | null
    source?: string | null
    page?: number
    pageSize?: number
  }) => ({
    // null や空文字のまま渡すと、値のない ?source や ?keyword= が URL に出力される
    query: {
      keyword: keyword || undefined,
      source: source ?? undefined,
      page,
      pageSize,
    },
  })

  const enteredKeyword = ref(data.value?.keyword ?? "")
  // 検索していない入力を残さないよう、記事を取得するたびに、検索中のキーワードに戻す
  watch(data, () => {
    enteredKeyword.value = data.value?.keyword ?? ""
  })

  const keywordInput = useTemplateRef("keywordInput")

  /**
   * 選択中の取得先と件数を維持し、入力したキーワードの検索結果の 1 ページ目に遷移する。
   * 入力が空または空白だけの場合は、検索を解除する。
   */
  const searchArticles = async () => {
    // 同じ条件で検索した場合は記事を取得しないため、入力欄の空白はここで除く
    enteredKeyword.value = enteredKeyword.value.trim()
    // スマートフォンのキーボードで検索結果が隠れないようにする
    keywordInput.value?.inputRef?.blur()
    await navigateTo(buildRoute({ keyword: enteredKeyword.value }))
  }

  const sourceOptions = computed(() =>
    [{ slug: null, name: "全て" }, ...(data.value?.sources ?? [])].map(
      ({ slug, name }) => ({
        label: name,
        to: buildRoute({ source: slug }),
        isSelected: slug === data.value?.source,
      }),
    ),
  )

  /** 検索中のキーワードと選択中の取得先を維持し、選択した件数の 1 ページ目に遷移する。 */
  const selectPageSize = async (pageSize: number) => {
    await navigateTo(buildRoute({ pageSize }))
  }

  const hasArticleQuery = computed(() => {
    const { keyword, source, page, pageSize } = route.query
    return [keyword, source, page, pageSize].some(
      (value) => value !== undefined,
    )
  })

  /**
   * UPagination の各ページのリンク先として、検索中のキーワードと選択中の取得先・件数を維持し、page クエリを付与したルートを返す。
   *
   * ページの切り替えを URL の遷移として実装し、再読み込みやブラウザの戻る操作で同一のページに復帰できるようにする。
   * UPagination が page を引数として呼び出すため、オブジェクトでは受け取らない。
   */
  const buildPageRoute = (page: number) => buildRoute({ page })

  // Nuxt の既定ではクエリのみの遷移でスクロール位置が保持され、一覧の下部のページ番号を選択すると新しいページの末尾が表示される。
  // 表示中のキーワード・取得先・ページ・件数が変更された時点で、先頭までスクロールする
  watch(
    [
      () => data.value?.keyword,
      () => data.value?.source,
      () => data.value?.page,
      () => data.value?.pageSize,
    ],
    () => {
      window.scrollTo({ top: 0 })
    },
  )
</script>
