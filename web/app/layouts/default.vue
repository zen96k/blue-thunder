<template>
  <div>
    <!-- 画面が 1 つのみのため、メニューを開くボタンは表示しない。UHeader は既定で画面の上端に固定されるため、static を指定して固定を解除する -->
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
        <!-- UColorModeButton はシステムを選択できないため、UColorModeSelect をアイコンのみで表示する。aria-label では選択中のテーマ名が読み上げられないため、aria-labelledby で「テーマ」と選択欄自身の文字の両方を参照する -->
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
    <slot />
  </div>
</template>
