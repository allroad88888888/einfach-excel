import { getCurrentInstance } from 'vue'

const instanceCounters = new WeakMap<object, number>()
let fallbackCounter = 0

/** Generates a Vue 3.3+-compatible unique element ID without relying on Vue 3.5's useId(). */
export function useElementId(prefix = 'einfach'): string {
  const instance = getCurrentInstance()
  if (instance) {
    const next = (instanceCounters.get(instance) ?? 0) + 1
    instanceCounters.set(instance, next)
    return `${prefix}-${instance.uid}-${next}`
  }
  fallbackCounter += 1
  return `${prefix}-${fallbackCounter}`
}
