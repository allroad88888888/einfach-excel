import { createApp, nextTick, type Component } from 'vue'

export interface MountedView {
  readonly container: HTMLElement
  readonly root: Document | ShadowRoot
  readonly host?: HTMLElement
  unmount(): void
}

const cleanups: Array<() => void> = []

export function cleanupMounted(): void {
  while (cleanups.length > 0) cleanups.pop()?.()
}

export function mountVue(component: Component, options?: { shadow?: boolean }): MountedView {
  if (options?.shadow) {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const shadow = host.attachShadow({ mode: 'open' })
    const container = document.createElement('div')
    shadow.appendChild(container)
    const app = createApp(component)
    app.mount(container)
    const unmount = () => {
      app.unmount()
      host.remove()
    }
    cleanups.push(unmount)
    return { container, root: shadow, host, unmount }
  }
  const container = document.createElement('div')
  document.body.appendChild(container)
  const app = createApp(component)
  app.mount(container)
  const unmount = () => {
    app.unmount()
    container.remove()
  }
  cleanups.push(unmount)
  return { container, root: document, unmount }
}

export async function flushAsync(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await nextTick()
    await Promise.resolve()
  }
}
