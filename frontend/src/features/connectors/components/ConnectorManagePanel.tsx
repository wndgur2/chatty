import { useState } from 'react'
import Button from '../../../shared/ui/Button'
import type { Connector } from '../../../types/api'
import { useDisconnectConnector } from '../hooks/useConnectors'
import { apiErrorMessage } from '../lib/connectorUi'

export interface ConnectorManagePanelProps {
  connector: Connector
  /** How onReconnect renews the connection. */
  reconnectVia: 'sign-in' | 'key'
  /** Sign in again (OAuth) or replace the key. */
  onReconnect?: () => void
  onDone: () => void
}

export default function ConnectorManagePanel({
  connector,
  reconnectVia,
  onReconnect,
  onDone,
}: ConnectorManagePanelProps) {
  const disconnectMutation = useDisconnectConnector()
  const [error, setError] = useState('')
  const viaSignIn = connector.connectedVia === 'oauth'

  const handleDisconnect = async () => {
    setError('')
    try {
      await disconnectMutation.mutateAsync(connector.id)
      onDone()
    } catch (err) {
      setError(apiErrorMessage(err, `Could not disconnect ${connector.name}.`))
    }
  }

  return (
    <div className="flex flex-col gap-3" aria-label={`${connector.name} connection`} role="group">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-gray-500">Account</dt>
        <dd className="truncate text-gray-900">{connector.account || '—'}</dd>
        <dt className="text-gray-500">Connected with</dt>
        <dd className="text-gray-900">{viaSignIn ? `${connector.name} sign-in` : 'API key'}</dd>
        <dt className="text-gray-500">Can do</dt>
        <dd className="text-gray-900">
          {connector.tools.map((t) => t.description.replace(/\.$/, '')).join(' · ')}
        </dd>
      </dl>
      {error ? <p className="text-xs text-red-600">{error}</p> : null}
      <div className="flex justify-end gap-2">
        {onReconnect ? (
          <Button type="button" variant="secondary" size="sm" onClick={onReconnect}>
            {reconnectVia === 'sign-in' ? 'Sign in again' : 'Update key'}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="danger"
          size="sm"
          onClick={handleDisconnect}
          disabled={disconnectMutation.isPending}
        >
          {disconnectMutation.isPending ? 'Disconnecting...' : 'Disconnect'}
        </Button>
      </div>
    </div>
  )
}
