<template>
  <UApp :locale="ja">
    <NuxtLayout>
      <UContainer class="flex items-center justify-between gap-4 py-8">
        <div>
          <h1 class="mb-2 text-xl font-bold">{{ title }}</h1>
          <p class="text-muted">{{ description }}</p>
        </div>
        <!-- エラーが発生したアプリの状態を引き継がないよう、external を指定 -->
        <UButton
          class="shrink-0"
          color="neutral"
          external
          label="ホームに戻る"
          to="/"
          variant="outline"
        />
      </UContainer>
    </NuxtLayout>
  </UApp>
</template>

<script setup lang="ts">
  import type { NuxtError } from "#app"
  import { ja } from "@nuxt/ui/locale"

  const { error } = defineProps<{ error: NuxtError }>()

  const isNotFound = computed(() => error.status === 404)

  // error.message には内部の情報が含まれる場合があるため、画面には表示しない
  const title = computed(() =>
    isNotFound.value ? "ページが見つかりません" : "エラーが発生しました",
  )
  const description = computed(() =>
    isNotFound.value
      ? "URL が正しいか確認してください"
      : "時間をおいて再度アクセスしてください",
  )
</script>
