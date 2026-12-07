import { describe, expect, it } from 'vitest'

import { buildTemplateSavePayload } from './appearance-save'

const currentUi = {
  glass_preset: 'custom',
  glass_custom: { dark: ['#111', '1', '2px', '#222', '#333'], light: ['#444', '4', '5px', '#555', '#666'] },
  custom_head: '<meta name="keep" />',
  provider_aliases: { 商家: 'Display' },
  admin_dashboard_layout: { columns: 3 },
}

// 模拟 TemplateView 实际可编辑的字段；custom_head / provider_aliases / admin_dashboard_layout
// 不在模板设置表单里，必须由 currentUi 原样带回。
const form = {
  glass_preset: 'midnight',
  glass_custom: { dark: ['#999'], light: ['#999'] },
  background_dark: { enabled: false },
}

describe('buildTemplateSavePayload', () => {
  it('预设模式：选择预设生效，glass_custom 保留服务器原值', () => {
    const payload = buildTemplateSavePayload(currentUi, form, 'preset')

    expect(payload.glass_preset).toBe('midnight')
    expect(payload.glass_custom).toEqual(currentUi.glass_custom)
  })

  it('预设模式：表单未包含的字段随 currentUi 原样保留', () => {
    const payload = buildTemplateSavePayload(currentUi, form, 'preset')

    expect(payload.custom_head).toBe(currentUi.custom_head)
    expect(payload.provider_aliases).toEqual(currentUi.provider_aliases)
    expect(payload.admin_dashboard_layout).toEqual(currentUi.admin_dashboard_layout)
  })

  it('自定义模式：写入表单 glass_custom，并固定 glass_preset=custom', () => {
    const payload = buildTemplateSavePayload(currentUi, form, 'custom')

    expect(payload.glass_preset).toBe('custom')
    expect(payload.glass_custom).toEqual(form.glass_custom)
  })

  it('currentUi 没有 glass_custom 时预设模式保持 undefined，不注入表单默认值', () => {
    const payload = buildTemplateSavePayload({ custom_head: 'x' }, form, 'preset')

    expect(payload.glass_preset).toBe('midnight')
    expect(payload.glass_custom).toBeUndefined()
  })
})
