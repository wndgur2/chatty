import { ChevronDown, ChevronUp } from 'lucide-react'
import type { Connector } from '../../../types/api'
import ConnectorCredentialsForm from './ConnectorCredentialsForm'

export interface ConnectorRowProps {
  connector: Connector
  credentialsEnabled: boolean
  enabled: boolean
  allowWrite: boolean
  expanded: boolean
  onToggleExpanded: () => void
  onEnabledChange: (enabled: boolean) => void
  onAllowWriteChange: (allowWrite: boolean) => void
  /** True until the room's saved selection has loaded. */
  locked?: boolean
}

function statusLabel(connector: Connector): {
  text: string
  className: string
} {
  if (!connector.requiresCredentials) {
    return { text: 'No key needed', className: 'bg-gray-100 text-gray-600' }
  }
  if (connector.connected && connector.needsReconnect) {
    return { text: 'Reconnect needed', className: 'bg-amber-50 text-amber-700' }
  }
  if (connector.connected) {
    return { text: 'Connected', className: 'bg-green-50 text-green-700' }
  }
  return { text: 'Not connected', className: 'bg-gray-100 text-gray-500' }
}

export default function ConnectorRow({
  connector,
  credentialsEnabled,
  enabled,
  allowWrite,
  expanded,
  onToggleExpanded,
  onEnabledChange,
  onAllowWriteChange,
  locked = false,
}: ConnectorRowProps) {
  const usable =
    !connector.requiresCredentials || (connector.connected && !connector.needsReconnect)
  const status = statusLabel(connector)
  const checkboxId = `connector-use-${connector.id}`
  const hasSettings = connector.authFields.length > 0

  return (
    <li className="rounded-lg border px-3 py-2" style={{ borderColor: 'var(--border-color)' }}>
      <div className="flex items-start gap-3">
        <input
          id={checkboxId}
          type="checkbox"
          className="mt-1 h-4 w-4 accent-brand-600"
          checked={enabled}
          disabled={locked || (!usable && !enabled)}
          onChange={(e) => onEnabledChange(e.target.checked)}
          aria-label={`Use ${connector.name}`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={checkboxId} className="text-sm font-medium text-gray-900">
              {connector.name}
            </label>
            <span className={`rounded-full px-2 py-0.5 text-[11px] ${status.className}`}>
              {status.text}
            </span>
          </div>
          <p className="text-xs text-gray-500">{connector.description}</p>

          {enabled && connector.hasWriteTools ? (
            <label className="mt-2 flex items-center gap-2 text-xs text-gray-700">
              <input
                type="checkbox"
                className="h-3.5 w-3.5 accent-brand-600"
                checked={allowWrite}
                disabled={locked}
                onChange={(e) => onAllowWriteChange(e.target.checked)}
              />
              Allow actions (send, create or change things)
            </label>
          ) : null}
          {enabled && !usable ? (
            <p className="mt-1 text-xs text-amber-700">Connect it so the buddy can use it.</p>
          ) : null}
        </div>
        {hasSettings ? (
          <button
            type="button"
            className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-brand-600 hover:bg-gray-50"
            onClick={onToggleExpanded}
            aria-expanded={expanded}
          >
            {connector.connected ? 'Manage' : 'Connect'}
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        ) : null}
      </div>

      {expanded && hasSettings ? (
        <div className="mt-3 border-t pt-3" style={{ borderColor: 'var(--border-color)' }}>
          <ConnectorCredentialsForm
            connector={connector}
            credentialsEnabled={credentialsEnabled}
            onDone={onToggleExpanded}
          />
        </div>
      ) : null}
    </li>
  )
}
