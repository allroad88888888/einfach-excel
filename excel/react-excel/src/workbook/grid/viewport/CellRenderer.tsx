import { useAtomValue } from '@einfach/react'
import { projectionSnapshotAtom, type DisplayCell } from '@einfach-excel/spreadsheet-ui-core'
import { SpreadsheetGrid, MergedCells, type SpreadsheetGridProps } from '@einfach-excel/react-cells'
import { CanvasCells } from './CanvasCells'
import { useLingui } from '@lingui/react/macro'
import { useContext, useMemo } from 'react'
import { WorkbookPresentationContext } from '../../../page/WorkbookPresentationProvider'
import { CopiedRangeHighlight } from '../../clipboard/CopiedRangeHighlight'

/** Select the display backend while preserving the host's viewport and interaction commands. */
export function CellRenderer(props: SpreadsheetGridProps & {
  anchors?: readonly DisplayCell[]
  interactive?: boolean
}) {
  const { t } = useLingui()
  const note = t`Cell has a note`, comment = t`Cell has comments`
  const metadataLabels = useMemo(() => ({ note, comment }), [note, comment])
  const projection = useAtomValue(projectionSnapshotAtom).result
  const anchors = props.anchors ?? (projection?.kind === 'visible-window' ? projection.mergeAnchors : undefined)
  const { renderer } = useContext(WorkbookPresentationContext)
  return <>
    {renderer === 'canvas' ? <CanvasCells {...props} mergeAnchors={anchors} /> : <>
      <SpreadsheetGrid {...props} metadataLabels={metadataLabels} />
      <MergedCells window={props.window} anchors={props.anchors} metadataLabels={metadataLabels} />
    </>}
    <CopiedRangeHighlight window={props.window} />
  </>
}
