import { useMemo, useState } from 'react'
import Modal from '../../../shared/ui/Modal'
import Button from '../../../shared/ui/Button'
import Input from '../../../shared/ui/Input'
import ModalFooter from '../../../shared/ui/ModalFooter'
import type { ChatroomConnector, Connector } from '../../../types/api'
import {
  useChatroomConnectors,
  useConnectorCatalog,
  useUpdateChatroomConnectors,
} from '../hooks/useConnectors'
import { apiErrorMessage, CATEGORY_LABELS, CATEGORY_ORDER } from '../lib/connectorUi'
import ConnectorRow from './ConnectorRow'

export interface ChatroomConnectorsModalProps {
  chatroomId: number
  isOpen: boolean
  onClose: () => void
}

type Selection = Record<string, { allowWrite: boolean }>

function toSelection(rows: ChatroomConnector[]): Selection {
  return Object.fromEntries(rows.map((r) => [r.connectorId, { allowWrite: r.allowWrite }]))
}

function matches(connector: Connector, query: string): boolean {
  if (!query) return true
  const q = query.toLowerCase()
  return (
    connector.name.toLowerCase().includes(q) ||
    connector.description.toLowerCase().includes(q) ||
    connector.category.includes(q)
  )
}

export default function ChatroomConnectorsModal({
  chatroomId,
  isOpen,
  onClose,
}: ChatroomConnectorsModalProps) {
  const catalogQuery = useConnectorCatalog(isOpen)
  const roomQuery = useChatroomConnectors(chatroomId, isOpen)
  const updateMutation = useUpdateChatroomConnectors(chatroomId)
  const [draft, setDraft] = useState<Selection | null>(null)
  const [query, setQuery] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const saved = useMemo(() => toSelection(roomQuery.data?.connectors ?? []), [roomQuery.data])
  const selection = draft ?? saved
  const connectors = useMemo(() => catalogQuery.data?.connectors ?? [], [catalogQuery.data])
  const credentialsEnabled = catalogQuery.data?.credentialsEnabled ?? false
  const isLoading = catalogQuery.isLoading || roomQuery.isLoading
  // Edits start only from the room's real saved list, never from a placeholder.
  const roomLoaded = roomQuery.isSuccess
  const isDirty = roomLoaded && draft !== null && JSON.stringify(draft) !== JSON.stringify(saved)
  const enabledCount = Object.keys(selection).length

  const grouped = useMemo(
    () =>
      CATEGORY_ORDER.map((category) => ({
        category,
        items: connectors.filter((c) => c.category === category && matches(c, query.trim())),
      })).filter((g) => g.items.length > 0),
    [connectors, query],
  )

  const handleClose = () => {
    setDraft(null)
    setQuery('')
    setExpandedId(null)
    setError('')
    onClose()
  }

  const setEnabled = (connectorId: string, enabled: boolean) => {
    if (!roomLoaded) return
    setDraft((prev) => {
      const next = { ...(prev ?? saved) }
      if (enabled)
        next[connectorId] = {
          allowWrite: next[connectorId]?.allowWrite ?? false,
        }
      else delete next[connectorId]
      return next
    })
  }

  const setAllowWrite = (connectorId: string, allowWrite: boolean) => {
    if (!roomLoaded) return
    setDraft((prev) => ({ ...(prev ?? saved), [connectorId]: { allowWrite } }))
  }

  const handleSave = async () => {
    if (!roomLoaded) return
    setError('')
    try {
      await updateMutation.mutateAsync({
        chatroomId,
        connectors: Object.entries(selection).map(([connectorId, v]) => ({
          connectorId,
          allowWrite: v.allowWrite,
        })),
      })
      setDraft(null)
      handleClose()
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not save connectors.'))
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Connectors">
      <div className="flex flex-col gap-4">
        <p className="text-sm text-gray-600">
          Pick the services this buddy can use while it replies. It only reads from them unless you
          allow actions.
        </p>

        {!isLoading && !credentialsEnabled ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            This server cannot store keys yet, so only services that need no key can be turned on.
          </p>
        ) : null}

        <Input
          aria-label="Search connectors"
          placeholder={`Search ${connectors.length || ''} services`}
          className="h-9 text-sm"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        {isLoading ? <p className="text-sm text-gray-500">Loading...</p> : null}
        {catalogQuery.isError || roomQuery.isError ? (
          <p className="text-sm text-red-600">Could not load connectors.</p>
        ) : null}

        <div className="flex flex-col gap-5">
          {grouped.map(({ category, items }) => (
            <section key={category} aria-label={CATEGORY_LABELS[category]}>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
                {CATEGORY_LABELS[category]}
              </h4>
              <ul className="flex flex-col gap-2">
                {items.map((connector) => (
                  <ConnectorRow
                    key={connector.id}
                    connector={connector}
                    credentialsEnabled={credentialsEnabled}
                    enabled={connector.id in selection}
                    allowWrite={selection[connector.id]?.allowWrite ?? false}
                    expanded={expandedId === connector.id}
                    onToggleExpanded={() =>
                      setExpandedId((id) => (id === connector.id ? null : connector.id))
                    }
                    onEnabledChange={(enabled) => setEnabled(connector.id, enabled)}
                    onAllowWriteChange={(allow) => setAllowWrite(connector.id, allow)}
                    locked={!roomLoaded}
                  />
                ))}
              </ul>
            </section>
          ))}
          {!isLoading && grouped.length === 0 && connectors.length > 0 ? (
            <p className="text-sm text-gray-500">No services match “{query}”.</p>
          ) : null}
        </div>

        {error ? <p className="text-sm text-red-600">{error}</p> : null}

        <div
          className="sticky -bottom-6 -mx-6 -mb-6 border-t bg-white px-6 py-4"
          style={{ borderColor: 'var(--border-color)' }}
        >
          <ModalFooter
            className="mt-0 items-center"
            leftSlot={<span className="text-xs text-gray-500">{enabledCount} on</span>}
          >
            <Button type="button" variant="secondary" onClick={handleClose}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              disabled={!isDirty || updateMutation.isPending}
            >
              {updateMutation.isPending ? 'Saving...' : 'Save'}
            </Button>
          </ModalFooter>
        </div>
      </div>
    </Modal>
  )
}
