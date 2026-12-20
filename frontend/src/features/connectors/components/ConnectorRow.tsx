import { useState } from 'react'
import { Loader2, Settings2 } from 'lucide-react'
import Button from '../../../shared/ui/Button'
import type { Connector } from '../../../types/api'
import ConnectorCredentialsForm from './ConnectorCredentialsForm'
import ConnectorIcon from './ConnectorIcon'
import ConnectorManagePanel from './ConnectorManagePanel'

export interface ConnectorRowProps {
  connector: Connector
  credentialsEnabled: boolean
  enabled: boolean
  allowWrite: boolean
  expanded: boolean
  onToggleExpanded: () => void
  onEnabledChange: (enabled: boolean) => void
  onAllowWriteChange: (allowWrite: boolean) => void
  /** Opens the service's sign-in window. */
  onSignIn: (connector: Connector, fields?: Record<string, string>) => void
  /** True while this connector's sign-in window is open. */
  signingIn?: boolean
  /** Last sign-in problem for this connector. */
  notice?: string
  /** True until the room's saved selection has loaded. */
  locked?: boolean
}

function Switch({
  checked,
  disabled,
  label,
  onChange,
  size = 'md',
}: {
  checked: boolean
  disabled?: boolean
  label: string
  onChange: (checked: boolean) => void
  size?: 'sm' | 'md'
}) {
  const track = size === 'sm' ? 'h-4 w-7 after:h-3 after:w-3' : 'h-5 w-9 after:h-4 after:w-4'
  const shift =
    size === 'sm' ? 'peer-checked:after:translate-x-3' : 'peer-checked:after:translate-x-4'
  return (
    <label className="relative inline-flex shrink-0 cursor-pointer items-center">
      <input
        type="checkbox"
        role="switch"
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span
        className={`${track} ${shift} rounded-full bg-gray-200 transition-colors peer-checked:bg-brand-600 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500 peer-focus-visible:ring-offset-2 peer-disabled:cursor-not-allowed peer-disabled:opacity-40 after:absolute after:left-0.5 after:top-0.5 after:rounded-full after:bg-white after:shadow after:transition-transform after:content-['']`}
      />
    </label>
  )
}

function subtitle(connector: Connector): string {
  if (connector.connected && connector.needsReconnect) return 'Sign in again to keep using it.'
  if (connector.connected) {
    return connector.account ? `Connected as ${connector.account}` : 'Connected'
  }
  return connector.description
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
  onSignIn,
  signingIn = false,
  notice,
  locked = false,
}: ConnectorRowProps) {
  const [showKeyForm, setShowKeyForm] = useState(false)
  const [showPreForm, setShowPreForm] = useState(false)
  const toggle = () => {
    if (expanded) {
      setShowKeyForm(false)
      setShowPreForm(false)
    }
    onToggleExpanded()
  }
  // Self-hosted servers (e.g. GitLab with base_url) cannot use the cloud sign-in.
  const keyAlternative =
    connector.authType === 'oauth' && connector.authFields.some((f) => f.key === 'base_url')
  // No account needed, but the user may still add their own (optional) key.
  const optionalKey = connector.authType === 'none' && connector.authFields.length > 0
  const needsConnection = connector.authType !== 'none'
  const usable = !needsConnection || (connector.connected && !connector.needsReconnect)
  const stranded = enabled && !usable
  const signInDirect = connector.authType === 'oauth' && connector.preFields.length === 0
  const connectedOk = connector.connected && !connector.needsReconnect

  const handleConnect = () => {
    if (signInDirect) onSignIn(connector)
    else toggle()
  }

  return (
    <li
      className="rounded-xl border bg-white px-3 py-3 transition-colors hover:border-gray-300"
      style={{ borderColor: 'var(--border-color)' }}
    >
      <div className="flex items-center gap-3">
        <ConnectorIcon connectorId={connector.id} name={connector.name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold text-gray-900">{connector.name}</span>
            {connector.connected && connector.needsReconnect ? (
              <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] text-amber-700">
                Reconnect needed
              </span>
            ) : null}
          </div>
          <p
            className={`truncate text-xs ${connectedOk ? 'text-green-700' : 'text-gray-500'}`}
            title={subtitle(connector)}
          >
            {subtitle(connector)}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {(needsConnection && connector.connected) || optionalKey ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 w-8 px-0"
              aria-label={`Manage ${connector.name}`}
              aria-expanded={expanded}
              onClick={toggle}
            >
              <Settings2 className="h-4 w-4" />
            </Button>
          ) : null}

          {stranded ? (
            <Switch
              checked
              disabled={locked}
              label={`Use ${connector.name}`}
              onChange={onEnabledChange}
            />
          ) : null}
          {usable ? (
            <Switch
              checked={enabled}
              disabled={locked}
              label={`Use ${connector.name}`}
              onChange={onEnabledChange}
            />
          ) : (
            <Button
              type="button"
              size="sm"
              variant={connector.needsReconnect ? 'secondary' : 'primary'}
              disabled={!credentialsEnabled || signingIn}
              onClick={handleConnect}
              aria-expanded={signInDirect ? undefined : expanded}
            >
              {signingIn ? (
                <>
                  <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> Connecting
                </>
              ) : connector.needsReconnect ? (
                'Reconnect'
              ) : (
                'Connect'
              )}
            </Button>
          )}
        </div>
      </div>

      {stranded ? (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          On in this chat, but not connected. Connect it, or turn it off.
        </p>
      ) : null}

      {keyAlternative && !connector.connected && !expanded ? (
        <button
          type="button"
          className="mt-1 ml-[52px] text-xs text-gray-500 hover:text-gray-700 hover:underline"
          onClick={() => {
            setShowKeyForm(true)
            onToggleExpanded()
          }}
        >
          Self-hosted? Use an access token instead
        </button>
      ) : null}

      {notice ? (
        <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700" role="alert">
          {notice}
        </p>
      ) : null}

      {enabled && usable && connector.hasWriteTools ? (
        <div className="mt-2 flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2">
          <span className="text-xs text-gray-600">
            Let the AI send, create or change things in {connector.name}
          </span>
          <Switch
            size="sm"
            checked={allowWrite}
            disabled={locked}
            label={`Allow actions in ${connector.name}`}
            onChange={onAllowWriteChange}
          />
        </div>
      ) : null}

      {expanded ? (
        <div className="mt-3 border-t pt-3" style={{ borderColor: 'var(--border-color)' }}>
          {connector.connected && !showKeyForm && !showPreForm ? (
            <ConnectorManagePanel
              connector={connector}
              reconnectVia={
                connector.authType === 'oauth' && connector.connectedVia !== 'key'
                  ? 'sign-in'
                  : 'key'
              }
              onReconnect={() => {
                if (connector.authType !== 'oauth' || connector.connectedVia === 'key') {
                  setShowKeyForm(true)
                } else if (
                  connector.preFields.every((f) => f.optional || connector.values[f.key])
                ) {
                  onSignIn(connector)
                } else {
                  // e.g. a Shopify store that can no longer be read: ask again.
                  setShowPreForm(true)
                }
              }}
              onDone={toggle}
            />
          ) : connector.authType === 'oauth' && !showKeyForm ? (
            <ConnectorCredentialsForm
              connector={connector}
              credentialsEnabled={credentialsEnabled}
              mode="pre-sign-in"
              onSignIn={(fields) => onSignIn(connector, fields)}
              onDone={toggle}
            />
          ) : (
            <ConnectorCredentialsForm
              connector={connector}
              credentialsEnabled={credentialsEnabled}
              mode="key"
              optional={optionalKey}
              onDone={toggle}
            />
          )}
        </div>
      ) : null}
    </li>
  )
}
