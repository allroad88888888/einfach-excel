/** Root-aware DOM helpers that work across light DOM, open/closed ShadowRoot, and iframes. */

export type DomRoot = Document | ShadowRoot

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && typeof (value as Node).nodeType === 'number'
}

function isElement(value: unknown): value is Element {
  return isNode(value) && value.nodeType === 1
}

function isShadowRoot(value: unknown): value is ShadowRoot {
  return isNode(value) && value.nodeType === 11 && 'host' in value
}

function isDocument(value: unknown): value is Document {
  return isNode(value) && value.nodeType === 9
}

/** Returns the owning ShadowRoot or Document for a node, including cross-realm iframes. */
export function getDomRoot(node?: Node | null): DomRoot | null {
  if (node) {
    const root = typeof node.getRootNode === 'function' ? node.getRootNode() : null
    if (isShadowRoot(root) || isDocument(root)) return root
    if (node.ownerDocument) return node.ownerDocument
  }
  return typeof document !== 'undefined' ? document : null
}

/** Resolves the top element at viewport coordinates within the node's own DOM root. */
export function elementFromRootPoint(
  node: Node | null | undefined,
  clientX: number,
  clientY: number,
): Element | null {
  const root = getDomRoot(node)
  if (root && typeof root.elementFromPoint === 'function') {
    return root.elementFromPoint(clientX, clientY)
  }
  const owner = node?.ownerDocument ?? (typeof document !== 'undefined' ? document : null)
  return owner?.elementFromPoint?.(clientX, clientY) ?? null
}

/** Resolves the full hit-test element stack at viewport coordinates within the node's own root. */
export function elementsFromRootPoint(
  node: Node | null | undefined,
  clientX: number,
  clientY: number,
): Element[] {
  const root = getDomRoot(node)
  if (root && typeof root.elementsFromPoint === 'function') {
    return root.elementsFromPoint(clientX, clientY)
  }
  const owner = node?.ownerDocument ?? (typeof document !== 'undefined' ? document : null)
  return owner?.elementsFromPoint?.(clientX, clientY) ?? []
}

/** Returns the active element inside the node's owning ShadowRoot or Document. */
export function getActiveElement(node?: Node | null): Element | null {
  const root = getDomRoot(node)
  if (root && 'activeElement' in root) return root.activeElement
  return typeof document !== 'undefined' ? document.activeElement : null
}

/** True when focus is idle (null/body/root) or remains on the expected element, without stealing external focus. */
export function isFocusIdleOrOn(
  node: Node | null | undefined,
  expected: Element | null,
): boolean {
  const root = getDomRoot(node)
  const active = getActiveElement(node)
  const doc = node?.ownerDocument ?? (typeof document !== 'undefined' ? document : null)
  const body = doc?.body ?? null
  const docElement = doc?.documentElement ?? null
  if (expected !== null && active === expected) return true
  if (active !== null && active !== body && active !== docElement) return false
  if (isShadowRoot(root)) {
    const host = root.host
    const docActive = doc?.activeElement ?? null
    if (
      docActive !== null
      && docActive !== body
      && docActive !== docElement
      && docActive !== host
    ) {
      return false
    }
    return isFocusIdleOrOn(host, host)
  }
  return true
}

/** Extracts the deepest inner target element across open and closed shadow boundaries. */
export function eventTargetElement(event: Event): Element | null {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : []
  const first = path[0]
  if (isElement(first)) return first
  return isElement(event.target) ? event.target : null
}

/** True when an event originated inside (or directly on) container, including closed Shadow DOM. */
export function eventInContainer(event: Event, container: Element | null | undefined): boolean {
  if (!container) return false
  const path = typeof event.composedPath === 'function' ? event.composedPath() : []
  if (path.length > 0 && path.includes(container)) return true
  return isNode(event.target) && container.contains(event.target)
}

/**
 * Listens on the local DOM root (ShadowRoot) and ownerDocument while preserving un-retargeted
 * paths inside closed ShadowRoots and still catching outside light-DOM interactions.
 */
export function addRootEventListener<K extends keyof DocumentEventMap>(
  node: Node,
  type: K,
  listener: (event: DocumentEventMap[K]) => void,
  capture = true,
): () => void {
  const root = getDomRoot(node)
  const doc = node.ownerDocument
  if (isShadowRoot(root) && doc) {
    const seen = new WeakSet<Event>()
    const invoke = (event: Event) => {
      if (seen.has(event)) return
      seen.add(event)
      listener(event as DocumentEventMap[K])
    }
    const onDocCapture = (event: Event) => {
      // Defer events targeting the shadow host so the ShadowRoot listener sees the inner path first.
      if (seen.has(event) || eventInContainer(event, root.host)) return
      invoke(event)
    }
    root.addEventListener(type, invoke, capture)
    doc.addEventListener(type, onDocCapture, true)
    doc.addEventListener(type, invoke, false)
    return () => {
      root.removeEventListener(type, invoke, capture)
      doc.removeEventListener(type, onDocCapture, true)
      doc.removeEventListener(type, invoke, false)
    }
  }
  const target: EventTarget | null = root ?? doc
  if (!target) return () => {}
  const wrapped = (event: Event) => listener(event as DocumentEventMap[K])
  target.addEventListener(type, wrapped, capture)
  return () => {
    target.removeEventListener(type, wrapped, capture)
  }
}
