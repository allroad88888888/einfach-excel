import type { HostControls } from './types'
import { operationCommands, type WorkbookOperation } from './operation-types'

export const DEFAULT_HOST_CONTROLS: HostControls = Object.freeze({
  readOnly: false, busy: false, allowSheetStructure: true,
})

// 白名单只读命令；新命令默认视作持久写入，防止新增功能旁路宿主策略。
const NON_PERSISTENT = new Set([
  'host.refresh', 'host.calculation',
  'host.configure', 'host.readRanges', 'workbook.initialize', 'workbook.openFile',
  'workbook.importCells', 'workbook.installColumnar', 'formula.catalog', 'formula.awaitAsync', 'formula.recalculate', 'formula.setCalculationMode', 'formula.setIterativeCalculation',
  'customFormula.read', 'notes.read', 'drawings.read', 'media.read', 'media.put', 'comments.read', 'protection.read', 'formula.inspectSpill',
  'workbook.exportFile', 'validation.read', 'validation.listInvalid', 'formula.suggest', 'duplicates.preview',
  'textColumns.preview', 'subtotal.inspect', 'consolidate.preview', 'advancedFilter.previewCopy', 'format.preview', 'sheet.filterValues', 'selection.aggregate',
  'workbook.locate', 'workbook.find', 'workbook.sampleBaseFormat', 'selection.visibleBlocks', 'selection.currentRegion', 'clipboard.export', 'clipboard.capture',
  'clipboard.finishCapture', 'projection.readVisible',
  'formulaAuditing.trace', 'formulaAuditing.evaluate', 'formulaAuditing.watch',
])
const STRUCTURAL = new Set([
  'sheet.editStructure', 'subtotal.change', 'workbook.changeSheets', 'workbook.editSheet',
  'workbook.duplicateSheet', 'workbook.setSheetHidden', 'workbook.setSheetTabColor',
])
export const isPersistentHostCommand = (command: string): boolean => !NON_PERSISTENT.has(command)

export function validateHostControls(input: HostControls): HostControls {
  if (typeof input?.readOnly !== 'boolean' || typeof input.busy !== 'boolean' ||
      typeof input.allowSheetStructure !== 'boolean' ||
      (input.dateInputOrder !== undefined &&
        input.dateInputOrder !== 'YMD' &&
        input.dateInputOrder !== 'MDY' &&
        input.dateInputOrder !== 'DMY')) throw new Error('Invalid host controls.')
  return Object.freeze({ readOnly: input.readOnly, busy: input.busy,
    allowSheetStructure: input.allowSheetStructure,
    ...(input.dateInputOrder ? { dateInputOrder: input.dateInputOrder } : {}) })
}

export function assertHostCommandAllowed(controls: HostControls, command: string): void {
  if (NON_PERSISTENT.has(command)) return
  const code = controls.readOnly ? 'HOST_READ_ONLY' :
    controls.busy && command !== 'host.writeCells' && command !== 'host.execute' ? 'HOST_BUSY' :
    !controls.allowSheetStructure && STRUCTURAL.has(command) ? 'HOST_STRUCTURE_DISABLED' : null
  if (code) throw Object.assign(new Error(code), { code })
}

export function assertHostOperationAllowed(controls: HostControls, input: WorkbookOperation): void {
  if (!input || !Object.hasOwn(operationCommands, input.type)) throw new Error('INVALID_HOST_OPERATION')
  // An explicit API command may run while the host locks user interaction with busy.
  assertHostCommandAllowed({ ...controls, busy: false }, operationCommands[input.type])
}
