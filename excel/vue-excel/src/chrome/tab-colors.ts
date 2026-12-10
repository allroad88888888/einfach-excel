import type { UiLocale } from '../i18n/types'

export interface TabColorSwatch {
  readonly value: string
  readonly en: string
  readonly zh: string
}

export const TAB_COLORS: readonly TabColorSwatch[] = [
  { value: '#D93025', en: 'Red', zh: '红色' },
  { value: '#E37400', en: 'Orange', zh: '橙色' },
  { value: '#F9AB00', en: 'Yellow', zh: '黄色' },
  { value: '#1E8E3E', en: 'Green', zh: '绿色' },
  { value: '#00897B', en: 'Teal', zh: '蓝绿色' },
  { value: '#1A73E8', en: 'Blue', zh: '蓝色' },
  { value: '#3F51B5', en: 'Indigo', zh: '靛蓝' },
  { value: '#8E24AA', en: 'Purple', zh: '紫色' },
  { value: '#D81B60', en: 'Pink', zh: '粉色' },
  { value: '#5F6368', en: 'Gray', zh: '灰色' },
]

export function tabColorLabel(swatch: TabColorSwatch, locale: UiLocale): string {
  return locale === 'zh' ? swatch.zh : swatch.en
}
