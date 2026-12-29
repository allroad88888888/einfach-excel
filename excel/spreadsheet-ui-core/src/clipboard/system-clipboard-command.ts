import { atom } from '@einfach/core'
import { selectionStructureFeedbackAtom } from '../toolbar/selection-structure-state'
import { selectionMergeFeedbackAtom } from '../toolbar/selection-merge-state'
import { editingSessionAtom } from '../editing/session-atoms'
import { resolveContentMutationAtom } from '../editing/mutation-gateway'
import {
  applyVisibleProjectionAtom,
  createVisibleProjectionRequest,
  issueProjectionRequestIdAtom,
  projectionSnapshotAtom,
} from '../projection'
import { sheetProtectionAtom } from '../protection'
import { rustWorkbookConnectionAtom } from '../runtime/workbook-connection'
import { activeWorkbookSheetAtom } from '../runtime/workbook-document'
import type {
  RustClipboardCapture,
  RustClipboardPasteMode,
  RustClipboardExport,
  RustClipboardExportFormat,
  RustClipboardPasteRequest,
} from '../rust-workbook/clipboard-commands'
import { selectionSnapshotAtom, selectionAuthorityWitnessAtom, selectionRangesAtom } from '../selection'
import { validateProjectionResult } from '../projection/contracts'
import { applyProjectionSizes } from '../projection/projection-sizes'
import { offerNativeValidationConfirmationAtom } from '../data-validation/advanced/confirmation-state'
import type { RustWorkbookCommands, RustWorkbookConnection } from '../rust-workbook/commands'
import type { ProjectionSnapshot } from '../projection'
import { clipboardErrorMessage } from './error-messages'
import { beginSystemCopySource, clearSystemCopySourceAtom } from './system-copy-source'
import { hasBeforePasteHooks, runBeforePasteHooks } from '../host/hooks'

export { clipboardErrorMessage }

export interface SystemClipboardData {
  readonly painter?: boolean
  readonly text: string
  readonly token?: string
}

export type SystemClipboardOperation =
  | {
      readonly operation: 'copy-as'
      readonly format: RustClipboardExportFormat
      readonly write: (data: Promise<RustClipboardExport>) => Promise<void>
    }
  | {
      readonly operation: 'copy' | 'cut'
      // Promise 交给浏览器立即创建 ClipboardItem，保留用户手势权限。
      readonly write: (data: Promise<RustClipboardCapture>) => Promise<void>
    }
  | {
      readonly operation: 'paste'
      readonly mode?: RustClipboardPasteMode
      readonly arithmetic?: RustClipboardPasteRequest['arithmetic']
      readonly transpose?: boolean
      readonly skipBlanks?: boolean
      readonly read: () => Promise<SystemClipboardData>
    }

interface SystemClipboardFeedback {
  readonly busy: boolean
  readonly error: boolean
  readonly message: string
}
const feedbackAtom = atom<SystemClipboardFeedback>({ busy: false, error: false, message: '' })
export const systemClipboardFeedbackAtom = atom((get) => get(feedbackAtom))

/** 一个入口处理系统剪贴板手势；工作簿数据只有 Rust 快照一份。 */
export const runSystemClipboardAtom = atom(
  null,
  async (get, set, input: SystemClipboardOperation): Promise<boolean> => {
    if (
      get(feedbackAtom).busy ||
      get(editingSessionAtom).source !== null ||
      get(selectionStructureFeedbackAtom).busy || get(selectionMergeFeedbackAtom).busy
    )
      return false
    const sheet = get(activeWorkbookSheetAtom)
    const connection = get(rustWorkbookConnectionAtom)
    const selection = get(selectionSnapshotAtom)
    const selectionAuthority = get(selectionAuthorityWitnessAtom)
    if (!sheet || !connection || selection.selection.sheetId !== sheet.id) return false
    const ranges = input.operation === 'copy' || input.operation === 'cut' ? get(selectionRangesAtom) : []
    const blocks = ranges.length > 1 ? ranges : undefined
    set(feedbackAtom, { busy: true, error: false, message: `${input.operation}…` })
    const finishCopy = input.operation === 'copy' || input.operation === 'copy-as'
      ? beginSystemCopySource(get, set, { sheetId: sheet.id, ranges: blocks ?? [selection.range] })
      : undefined
    try {
      if (input.operation === 'copy-as') {
        if (
          set(resolveContentMutationAtom, {
            kind: 'clear-range',
            sheetId: sheet.id,
            range: selection.range,
            protectionGate: false,
          }).status === 'blocked'
        )
          throw new Error('CLIPBOARD_INVALID_RANGE')
        const exported = connection.request('clipboard.export', {
          sheetId: sheet.id,
          range: selection.range,
          format: input.format,
        })
        // 与普通复制一样同步启动浏览器写入；不刷新屏幕投影，也不改变剪切快照。
        const written = new Promise<void>((resolve) => resolve(input.write(exported)))
        const [data] = await Promise.all([exported, written])
        finishCopy?.(true)
        set(feedbackAtom, {
          busy: false,
          error: false,
          message: `Copied ${data.rows} × ${data.cols} cells as ${input.format}.`,
        })
        return true
      }
      if (input.operation !== 'paste') {
        if (
          set(resolveContentMutationAtom, {
            kind: 'clear-range',
            sheetId: sheet.id,
            range: selection.range,
            protectionGate: input.operation === 'cut',
          }).status === 'blocked'
        )
          throw new Error('CLIPBOARD_LOCKED')
        const captured = connection.request('clipboard.capture', {
          sheetId: sheet.id,
          range: selection.range,
          // 多块选区交给 Rust 判定同列/同行；剪切会被明确拒绝。
          ...(blocks ? { blocks } : {}),
          cut: input.operation === 'cut',
        })
        // 浏览器写入与 Rust 响应一起结算，即使权限同步失败也接住 RPC 拒绝。
        const written = new Promise<void>((resolve) => resolve(input.write(captured)))
        const [captureResult, writeResult] = await Promise.allSettled([captured, written])
        if (captureResult.status === 'rejected') throw captureResult.reason
        const data = captureResult.value
        // 浏览器拒绝权限时丢弃暂存快照，保留上一次复制的公式、样式与剪切身份。
        await connection.request('clipboard.finishCapture', {
          token: data.token, commit: writeResult.status === 'fulfilled',
        })
        if (writeResult.status === 'rejected') throw writeResult.reason
        if (input.operation === 'cut') set(clearSystemCopySourceAtom)
        else finishCopy?.(true)
        set(feedbackAtom, {
          busy: false,
          error: false,
          message:
            input.operation === 'cut'
              ? `${data.rows} × ${data.cols} cells ready to move. Paste to finish.`
              : `Copied ${data.rows} × ${data.cols} cells.`,
        })
        return true
      }

      const data = await input.read()
      const stale = () => get(selectionAuthorityWitnessAtom) !== selectionAuthority ||
        get(rustWorkbookConnectionAtom) !== connection || get(editingSessionAtom).source !== null
      if (stale()) throw new Error('Selection changed. Paste again.')
      const { rowStart: row, colStart: col } = selection.range
      let pasteData = data
      if (hasBeforePasteHooks(get)) {
        const outcome = await runBeforePasteHooks(get, {
          sheetId: sheet.id, row, col, selection: selection.range, text: data.text,
          token: data.token, mode: input.mode ?? 'all',
          transpose: input.transpose ?? false, skipBlanks: input.skipBlanks ?? false,
        })
        if (outcome.cancelled) {
          set(feedbackAtom, { busy: false, error: false, message: '' })
          return false
        }
        if (stale()) throw new Error('Selection changed. Paste again.')
        const { token: _dropped, ...rest } = data
        pasteData = {
          ...rest, text: outcome.text,
          ...(outcome.token !== undefined ? { token: outcome.token } : {}),
        }
      }
      const witness = get(projectionSnapshotAtom)
      const visible = witness.request
      if (visible?.kind !== 'visible-window' || visible.sheetId !== sheet.id)
        throw new Error('Wait for the selected sheet to load.')
      if (
        set(resolveContentMutationAtom, {
          kind: input.mode === 'formats' ? 'set-format-range' : 'paste-range',
          sheetId: sheet.id,
          cell: { row, col },
          // 首格也可能被跳过；实际写入哪些格只有 Rust 快照知道，保护交给它完整检查。
          protectionGate: input.skipBlanks !== true,
        }).status === 'blocked'
      )
        throw new Error('CLIPBOARD_LOCKED')
      const protection = get(sheetProtectionAtom)[sheet.id]
      const requestId = set(issueProjectionRequestIdAtom)
      if (requestId === null) throw new Error('The workbook is unavailable.')
      const projection = createVisibleProjectionRequest({
        sheetId: sheet.id,
        window: visible.window,
        viewport: visible.viewport,
        requestId,
        reason: 'toolbar',
      })
      const payload = {
        request: {
          sheetId: sheet.id,
          requestId,
          row,
          col,
          ...pasteData,
          mode: input.mode ?? 'all',
          ...(input.arithmetic ? { arithmetic: input.arithmetic } : {}),
          transpose: input.transpose ?? false,
          skipBlanks: input.skipBlanks ?? false,
          selection: selection.range,
          rowCount: sheet.rowCount,
          colCount: sheet.colCount,
          // Rust 校验整个实际粘贴范围，不只检查左上角。
          unlockedRanges: protection?.mode === 'protected' ? protection.unlockedRanges : undefined,
        },
        projection,
      }
      return await set(resumeValidatedPasteAtom, { connection, witness, payload })
    } catch (error) {
      finishCopy?.(false)
      set(feedbackAtom, { busy: false, error: true, message: clipboardErrorMessage(error) })
      return false
    }
  },
)

/** 原始粘贴和确认继续只共享这条成功/失败链，不重新读取剪贴板或选区。 */
export const resumeValidatedPasteAtom = atom(null, async (get, set, input: {
  readonly connection: RustWorkbookConnection
  readonly witness: ProjectionSnapshot
  readonly payload: RustWorkbookCommands['clipboard.paste']['payload']
}): Promise<boolean> => {
  const { connection, witness, payload } = input
  const { request, projection } = payload
  const { row, col, sheetId, requestId } = request
  if (get(rustWorkbookConnectionAtom) !== connection) return false
  const busy = { busy: true, error: false, message: 'paste…' }
  set(feedbackAtom, busy)
  try {
      const pending = connection.request('clipboard.paste', payload)
      await Promise.resolve()
      if (get(feedbackAtom) === busy) set(feedbackAtom, busy)
      const result = await pending
      if (get(rustWorkbookConnectionAtom) !== connection) return false
      const ack = result.acknowledgement
      if (
        ack.sheetId !== sheetId ||
        ack.requestId !== requestId ||
        ack.revision !== result.projection.revision
      )
        throw new Error('Invalid paste acknowledgement.')
      if (request.mode === 'column-widths') {
        if (get(rustWorkbookConnectionAtom) !== connection)
          throw new Error('The workbook changed. Paste again.')
        const range = ack.affectedRange
        if (
          !range ||
          !result.colWidths ||
          !validateProjectionResult(result.projection, { request: projection }).ok ||
          !Object.values(range).every(Number.isSafeInteger) ||
          range.rowStart !== row ||
          range.rowEnd < row ||
          range.rowEnd >= request.rowCount ||
          range.colStart !== col ||
          range.colEnd < col ||
          range.colEnd >= request.colCount
        )
          throw new Error('Invalid column width result.')
        // 合并整个粘贴目标的列宽，屏幕外列也参与滚动定位；不再发第二次刷新。
        applyProjectionSizes(get, set, {
          ...result.projection,
          window: range,
          rowHeights: undefined,
          colWidths: result.colWidths,
        })
      }
      set(applyVisibleProjectionAtom, { witness, request: projection, result: result.projection })
      if (!request.painter) set(clearSystemCopySourceAtom)
      set(feedbackAtom, { busy: false, error: false, message: request.painter ? '' : 'Pasted cells.' })
      return true
    } catch (error) {
      if (!request.validationConfirmation && get(rustWorkbookConnectionAtom) === connection)
        set(offerNativeValidationConfirmationAtom, {
          error, operation: { command: 'clipboard.paste', payload }, witness,
        })
      set(feedbackAtom, { busy: false, error: true, message: clipboardErrorMessage(error) })
      if (request.validationConfirmation === 'continue') throw error
      return false
  } finally {
    if (get(feedbackAtom) === busy) set(feedbackAtom, { busy: false, error: false, message: '' })
  }
})
runSystemClipboardAtom.debugLabel = 'spreadsheet.clipboard.runSystemClipboard'
systemClipboardFeedbackAtom.debugLabel = 'spreadsheet.clipboard.systemFeedback'
