import { useState, type FormEvent } from 'react'
import { ExternalLink, Lock } from 'lucide-react'
import Button from '../../../shared/ui/Button'
import Input from '../../../shared/ui/Input'
import type { Connector } from '../../../types/api'
import { useConnectConnector } from '../hooks/useConnectors'
import { apiErrorMessage } from '../lib/connectorUi'

export interface ConnectorCredentialsFormProps {
  connector: Connector
  credentialsEnabled: boolean
  /** key: paste an API key; pre-sign-in: details asked before the sign-in page. */
  mode: 'key' | 'pre-sign-in'
  /** The key is optional: the app already works without one. */
  optional?: boolean
  onSignIn?: (fields: Record<string, string>) => void
  onDone: () => void
}

export default function ConnectorCredentialsForm({
  connector,
  credentialsEnabled,
  mode,
  optional = false,
  onSignIn,
  onDone,
}: ConnectorCredentialsFormProps) {
  const fields = mode === 'key' ? connector.authFields : connector.preFields
  const [values, setValues] = useState<Record<string, string>>(() => ({
    ...connector.values,
  }))
  const [error, setError] = useState('')
  const connectMutation = useConnectConnector()
  const isBusy = connectMutation.isPending

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (mode === 'pre-sign-in') {
      const picked = Object.fromEntries(fields.map((f) => [f.key, values[f.key] ?? '']))
      onSignIn?.(picked)
      return
    }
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

  if (!credentialsEnabled) {
    return (
      <p className="text-xs text-gray-500">Connecting accounts is turned off on this server.</p>
    )
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={handleSubmit}
      aria-label={`${connector.name} credentials`}
    >
      {mode === 'key' ? (
        <p className="text-xs text-gray-600">
          {optional
            ? `${connector.name} works without a key. Add your own for higher limits.`
            : `Paste an API key or access token from your ${connector.name} account.`}{' '}
          <a
            href={connector.docsUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-0.5 text-brand-600 hover:underline"
          >
            Get a key <ExternalLink className="h-3 w-3" />
          </a>
        </p>
      ) : (
        <p className="text-xs text-gray-600">
          Tell us which {connector.name} account to open, then sign in there.
        </p>
      )}

      {fields.map((field) => {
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
              autoComplete="off"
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

      {error ? <p className="text-xs text-red-600">{error}</p> : null}

      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-[11px] text-gray-400">
          <Lock className="h-3 w-3" /> Stored encrypted
        </span>
        <Button type="submit" size="sm" disabled={isBusy}>
          {mode === 'pre-sign-in'
            ? `Continue to ${connector.name}`
            : connectMutation.isPending
              ? 'Saving...'
              : connector.connected
                ? 'Update'
                : 'Connect'}
        </Button>
      </div>
    </form>
  )
}
