<template>
  <div class="flex min-h-dvh flex-col">
    <!--
      画面が 1 つのみのため、メニューを開くボタンは表示しない。
      UHeader は既定で画面の上端に固定されるため、static を指定して固定を解除する
    -->
    <UHeader
      class="static"
      title="blue-thunder"
      :toggle="false"
      :ui="{ title: 'items-center text-2xl' }"
    >
      <template #title>
        <UIcon
          class="size-7"
          name="i-fluent-emoji-flat-cloud-with-lightning-and-rain"
        />
        blue-thunder
        <UIcon
          class="size-7"
          name="i-fluent-emoji-flat-cloud-with-lightning-and-rain"
        />
      </template>
      <template #right>
        <!--
          UColorModeButton はシステムを選択できないため、UColorModeSelect をアイコンのみで表示する。
          aria-label では選択中のテーマ名が読み上げられないため、aria-labelledby で「テーマ」と選択欄自身の文字の両方を参照する
        -->
        <span
          id="theme-label"
          class="sr-only"
        >
          テーマ
        </span>
        <UColorModeSelect
          id="theme-select"
          aria-labelledby="theme-label theme-select"
          class="size-8 p-0"
          :content="{ align: 'end' }"
          :ui="{
            leading: 'ps-1',
            leadingIcon: 'size-6',
            value: 'sr-only',
            trailing: 'hidden',
            content: 'w-36',
          }"
          variant="ghost"
        />
      </template>
    </UHeader>
    <!-- 記事が少ない場合もフッターを画面の下端に表示するため、本文の領域を画面の高さまで広げる -->
    <main class="flex-1">
      <slot />
    </main>
    <!--
      狭い画面では、UFooter の既定の余白によってフッターの上下の余白がヘッダーより広くなる。
      ヘッダーと統一するため、left と center の余白を 0 にする
    -->
    <UFooter
      class="border-t border-default"
      :ui="{ container: 'py-4', left: 'mt-0', center: 'mt-0' }"
    >
      <div class="flex flex-col items-center gap-y-1 text-sm text-muted">
        <p class="flex">
          <span class="me-1">出典:</span>
          <ULink
            class="underline"
            rel="noopener noreferrer"
            target="_blank"
            to="https://qiita.com/"
          >
            Qiita
          </ULink>
          ・
          <ULink
            class="underline"
            rel="noopener noreferrer"
            target="_blank"
            to="https://zenn.dev/"
          >
            Zenn
          </ULink>
        </p>
        <p class="flex">
          <span class="me-1">リポジトリ:</span>
          <ULink
            class="underline"
            rel="noopener noreferrer"
            target="_blank"
            to="https://github.com/zen96k/blue-thunder"
          >
            GitHub
          </ULink>
        </p>
      </div>
    </UFooter>
  </div>
</template>
