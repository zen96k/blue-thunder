<template>
  <li class="py-4 wrap-anywhere">
    <!-- wrap-break-word では長い著者名が折り返されず、画面が横方向にスクロールするため、wrap-anywhere を指定する -->
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <UBadge
        v-bind="SOURCE_BADGE_PROPS[article.sourceName] ?? { color: 'neutral' }"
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
</template>

<script setup lang="ts">
  import type { BadgeProps } from "@nuxt/ui"

  const { article } = defineProps<{
    article: {
      url: string
      title: string
      author: string | null
      publishedAt: string | null
      sourceName: string
    }
  }>()

  // 取得先を区別するためのバッジの配色。
  // 既定の文字色は、ライトでは背景とのコントラスト比が 4.5 未満のため、濃い色を指定する
  const SOURCE_BADGE_PROPS: Record<string, BadgeProps> = {
    Qiita: { color: "success", class: "text-green-800 dark:text-success" },
    Zenn: { color: "info", class: "text-blue-700 dark:text-info" },
  }
</script>
