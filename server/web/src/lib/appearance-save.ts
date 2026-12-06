export type AppearanceSaveMode = 'preset' | 'custom'

/**
 * 构造模板设置页最终提交的完整 UI payload。
 *
 * 服务端 PUT /api/settings 是整体覆盖写，因此这里必须基于 currentUi 展开，
 * 只覆盖表单实际编辑的字段。预设模式下保留服务器上的 glass_custom 原值，
 * 避免把表单里未使用的自定义玻璃默认值写回；自定义模式才写表单值。
 */
export function buildTemplateSavePayload<T extends object>(
  currentUi: T,
  form: T,
  mode: AppearanceSaveMode,
): T {
  const formRecord = form as Record<string, unknown>
  const currentRecord = currentUi as Record<string, unknown>
  const { glass_custom, ...rest } = formRecord

  const next = mode === 'preset'
    ? {
        ...rest,
        glass_preset: formRecord.glass_preset,
        glass_custom: currentRecord.glass_custom,
      }
    : {
        ...rest,
        glass_preset: 'custom',
        glass_custom,
      }

  return { ...currentUi, ...next } as T
}
