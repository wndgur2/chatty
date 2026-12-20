import { useState, type FormEvent } from 'react'
import { ExternalLink } from 'lucide-react'
import Button from '../../../shared/ui/Button'
import Input from '../../../shared/ui/Input'
import type { Connector } from '../../../types/api'
import { useConnectConnector, useDisconnectConnector } from '../hooks/useConnectors'
import { apiErrorMessage } from '../lib/connectorUi'

export interface ConnectorCredentialsFormProps {
  connector: Connector
  credentialsEnabled: boolean
  onDone: () => void
}

export default function ConnectorCredentialsForm({
  connector,
  credentialsEnabled,
  onDone,
}: ConnectorCredentialsFormProps) {
  const [values, setValues] = useState<Record<string, string>>(() => ({
    ...connector.values,
  }))
  const [error, setError] = useState('')
  const connectMutation = useConnectConnector()
  const disconnectMutation = useDisconnectConnector()
  const isBusy = connectMutation.isPending || disconnectMutation.isPending

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      await connectMutation.mutateAsync({
        connectorId: connector.id,
        credentials: values,
      })
      onDone()
    } catch (err) {
      setError(apiErrorMessage(err, `Could not connect ${connector.name}.`))
    }
  }

  const handleDisconnect = async () => {
    setError('')
    try {
      await disconnectMutation.mutateAsync(connector.id)
      onDone()
    } catch (err) {
      setError(apiErrorMessage(err, `Could not disconnect ${connector.name}.`))
    }
  }

  if (!credentialsEnabled) {
    return (
      <p className="text-xs text-gray-500">
        Connecting services that need a key is turned off on this server.
      </p>
    )
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={handleSubmit}
      aria-label={`${connector.name} credentials`}
    >
      {connector.authFields.map((field) => {
        const id = `connector-${connector.id}-${field.key}`
        const keepsStoredSecret = field.secret && connector.connected
        return (
          <div key={field.key} className="flex flex-col gap-1">
            <label htmlFor={id} className="text-xs font-medium text-gray-700">
              {field.label}
              {field.optional ? <span className="text-gray-400"> (optional)</span> : null}
            </label>
            <Input
              id={id}
              type={field.secret ? 'password' : 'text'}
              className="h-9 text-sm"
              placeholder={keepsStoredSecret ? 'Saved. Leave blank to keep it.' : field.placeholder}
              value={values[field.key] ?? ''}
              onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
              disabled={isBusy}
            />
            {field.helpText ? (
              <span className="text-xs text-gray-500">{field.helpText}</span>
            ) : null}
          </div>
        )
      })}

      <a
        href={connector.docsUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-xs text-brand-600 hover:underline"
      >
        Where do I get this? <ExternalLink className="h-3 w-3" />
      </a>

      {error ? <p className="text-xs text-red-600">{error}</p> : null}

      <div className="flex justify-end gap-2">
        {connector.connected ? (
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={handleDisconnect}
            disabled={isBusy}
          >
            Disconnect
          </Button>
        ) : null}
        <Button type="submit" size="sm" disabled={isBusy}>
          {connectMutation.isPending ? 'Saving...' : connector.connected ? 'Update' : 'Connect'}
        </Button>
      </div>
    </form>
  )
}
