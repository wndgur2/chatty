import { useState } from 'react'
import { Check, ChevronDown, CircleAlert, Loader2 } from 'lucide-react'
import ConnectorIcon from '../../connectors/components/ConnectorIcon'
import type { ToolCall } from '../../../types/api'

const COLLAPSE_AFTER = 3

function StatusIcon({ status }: { status: ToolCall['status'] }) {
  if (status === 'running')
    return <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" aria-hidden="true" />
  if (status === 'failed')
    return <CircleAlert className="h-3.5 w-3.5 text-red-500" aria-hidden="true" />
  return <Check className="h-3.5 w-3.5 text-green-600" aria-hidden="true" />
}

function statusText(call: ToolCall): string {
  if (call.status === 'running') return 'in progress'
  if (call.status === 'failed') return 'failed'
  return 'done'
}

/** The connector tools an AI reply used: which app, what it did, how it went. */
export default function ToolCallList({ calls }: { calls: ToolCall[] }) {
  const running = calls.some((c) => c.status === 'running')
  const [open, setOpen] = useState(false)
  const collapsible =
    !running && calls.filter((c, i) => i >= COLLAPSE_AFTER && c.status !== 'failed').length > 0
  // Failures always stay visible, even when the list is folded.
  const shown =
    collapsible && !open
      ? calls.filter((c, i) => i < COLLAPSE_AFTER || c.status === 'failed')
      : calls
  const hidden = calls.length - shown.length
  const apps = [...new Set(calls.map((c) => c.connectorName))]

  return (
    <div className="mb-1.5 flex max-w-full flex-col gap-1">
      <ul className="flex flex-wrap gap-1.5" aria-label={running ? 'Using apps' : 'Apps used'}>
        {shown.map((call) => (
          <li
            key={call.id}
            className={`inline-flex max-w-full items-center gap-1.5 rounded-full border bg-white py-0.5 pl-0.5 pr-2.5 text-xs shadow-sm ${
              call.status === 'failed' ? 'border-red-100' : 'border-gray-100'
            }`}
            aria-label={`${call.connectorName}: ${call.title}, ${statusText(call)}`}
          >
            <ConnectorIcon connectorId={call.connectorId} name={call.connectorName} size="sm" />
            <span className="truncate text-gray-700">
              <span className="font-medium text-gray-900">{call.connectorName}</span>
              <span className="text-gray-400"> · </span>
              {call.title}
            </span>
            <StatusIcon status={call.status} />
          </li>
        ))}
        {collapsible ? (
          <li>
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs text-gray-500 hover:bg-gray-100"
            >
              {open ? 'Show less' : `+${hidden} more`}
              <ChevronDown className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
          </li>
        ) : null}
      </ul>
      {running ? (
        <span className="px-1 text-[11px] text-gray-400" role="status">
          Working in {apps.join(', ')}…
        </span>
      ) : null}
    </div>
  )
}
