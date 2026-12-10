import type { WorkerLike } from '@einfach-excel/spreadsheet-ui-core/rust-worker'
import workbookWorkerUrl from './workbook.worker.ts?worker&url'

function createCrossOriginModuleWorker(resolvedHref: string): WorkerLike {
  const bootstrapSource = `import ${JSON.stringify(resolvedHref)};\n`
  const blobUrl = URL.createObjectURL(new Blob([bootstrapSource], { type: 'text/javascript' }))
  const worker = new Worker(blobUrl, { type: 'module' })
  const originalTerminate = worker.terminate.bind(worker)
  worker.terminate = () => {
    URL.revokeObjectURL(blobUrl)
    originalTerminate()
  }
  return worker
}

/** Creates one dedicated module Worker per mounted workbook; UI Core owns termination. */
export function createDefaultWorkbookWorker(): WorkerLike {
  const resolved = new URL(workbookWorkerUrl, import.meta.url)
  const locationOrigin = typeof globalThis.location?.origin === 'string' ? globalThis.location.origin : ''
  if (locationOrigin && locationOrigin !== 'null' && resolved.origin !== locationOrigin) {
    return createCrossOriginModuleWorker(resolved.href)
  }
  try {
    return new Worker(resolved, { type: 'module' })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'SecurityError') {
      return createCrossOriginModuleWorker(resolved.href)
    }
    throw error
  }
}
