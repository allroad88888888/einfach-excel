export type UiLocale = 'en' | 'zh'

export function isUiLocale(value: unknown): value is UiLocale {
  return value === 'en' || value === 'zh'
}
