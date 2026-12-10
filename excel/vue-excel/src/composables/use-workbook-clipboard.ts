import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  clearSystemCopySourceAtom,
  runSystemClipboardAtom,
  systemClipboardFeedbackAtom,
  systemCopySourceAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import type { ShallowRef } from 'vue'
import { readBrowserClipboard, writeBrowserClipboard } from '../clipboard/browser-clipboard'

export interface WorkbookClipboardComposable {
  readonly feedback: Readonly<ShallowRef<ReturnType<typeof useAtomValue<typeof systemClipboardFeedbackAtom>>['value']>>
  readonly copySource: Readonly<ShallowRef<ReturnType<typeof useAtomValue<typeof systemCopySourceAtom>>['value']>>
  readonly runClipboard: ReturnType<typeof useSetAtom<typeof runSystemClipboardAtom>>
  readonly clearCopySource: ReturnType<typeof useSetAtom<typeof clearSystemCopySourceAtom>>
  copy(): Promise<boolean>
  cut(): Promise<boolean>
  paste(): Promise<boolean>
}

/** Exposes reactive clipboard feedback, copy highlight source, and system clipboard actions. */
export function useWorkbookClipboard(): WorkbookClipboardComposable {
  const feedback = useAtomValue(systemClipboardFeedbackAtom)
  const copySource = useAtomValue(systemCopySourceAtom)
  const runClipboard = useSetAtom(runSystemClipboardAtom)
  const clearCopySource = useSetAtom(clearSystemCopySourceAtom)

  return {
    feedback,
    copySource,
    runClipboard,
    clearCopySource,
    copy: () => runClipboard({ operation: 'copy', write: writeBrowserClipboard }),
    cut: () => runClipboard({ operation: 'cut', write: writeBrowserClipboard }),
    paste: () => runClipboard({ operation: 'paste', read: readBrowserClipboard }),
  }
}
