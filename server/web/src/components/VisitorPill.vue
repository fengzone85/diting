<script setup lang="ts">
// 访客信息胶囊（对齐 Komari Glassmorphism：底部居中、圆角、毛玻璃、地球图标）。
// 只在公开页显示；后台不渲染。
import { t } from '../composables/useI18n';

defineProps<{
  ip: string;
  browser: string;
}>();
</script>

<template>
  <div
    class="fixed bottom-3 left-1/2 z-50 flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 select-none items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] shadow-lg backdrop-blur-md md:bottom-4 md:gap-2 md:px-4 md:text-[13px]"
    style="background: color-mix(in srgb, var(--bg-primary) 50%, transparent); border: 1px solid var(--glass-border);"
  >
    <svg
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      role="img"
      class="h-3.5 w-3.5 shrink-0 text-[var(--info)]"
      viewBox="0 0 48 48"
    >
      <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="4">
        <path d="M24 44c11.046 0 20-8.954 20-20S35.046 4 24 4S4 12.954 4 24s8.954 20 20 20" clip-rule="evenodd" />
        <path d="M4 24h40" />
        <path d="M24 44c4.418 0 8-8.954 8-20S28.418 4 24 4s-8 8.954-8 20s3.582 20 8 20" clip-rule="evenodd" />
        <path d="M9.858 10.142A19.94 19.94 0 0 0 24 16a19.94 19.94 0 0 0 14.142-5.858m0 27.716A19.94 19.94 0 0 0 24 32a19.94 19.94 0 0 0-14.142 5.858" />
      </g>
    </svg>
    <span class="hidden text-secondary sm:inline">{{ t('footer.visitorIp') }}:</span>
    <span class="min-w-0 truncate font-semibold text-content">{{ ip }}</span>
    <span class="shrink-0 text-muted opacity-40">|</span>
    <span class="max-w-20 shrink-0 truncate text-secondary sm:max-w-none">{{ browser }}</span>
  </div>
</template>
