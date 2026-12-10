import type { WorkerLike } from '@einfach-excel/spreadsheet-ui-core/rust-worker'

/** Creates one dedicated module Worker per mounted workbook; UI Core owns termination. */
export function createDefaultWorkbookWorker(): WorkerLike {
  return new Worker(new URL('./workbook.worker.ts', import.meta.url), { type: 'module' })
}
