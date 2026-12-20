import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import Modal from '../../../shared/ui/Modal'
import Button from '../../../shared/ui/Button'
import Input from '../../../shared/ui/Input'
import ModalFooter from '../../../shared/ui/ModalFooter'
import type { ChatroomConnector, Connector, ConnectorCategory } from '../../../types/api'
import {
  useChatroomConnectors,
  useConnectorCatalog,
  useUpdateChatroomConnectors,
} from '../hooks/useConnectors'
import { useConnectorOAuth } from '../hooks/useConnectorOAuth'
import { apiErrorMessage, CATEGORY_LABELS, CATEGORY_ORDER } from '../lib/connectorUi'
import ConnectorRow from './ConnectorRow'

export interface ChatroomConnectorsModalProps {
  chatroomId: number
  isOpen: boolean
  onClose: () => void
}

type Selection = Record<string, { allowWrite: boolean }>
type Filter = 'all' | 'connected' | ConnectorCategory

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
  const { connect: signIn, pendingId } = useConnectorOAuth()
  const [draft, setDraft] = useState<Selection | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [notices, setNotices] = useState<Record<string, string>>({})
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

  const categories = useMemo(
    () => CATEGORY_ORDER.filter((c) => connectors.some((x) => x.category === c)),
    [connectors],
  )

  const grouped = useMemo(() => {
    const q = query.trim()
    const visible = connectors.filter(
      (c) =>
        matches(c, q) &&
        (filter === 'all' ||
          (filter === 'connected' ? c.connected || c.id in selection : c.category === filter)),
    )
    return CATEGORY_ORDER.map((category) => ({
      category,
      items: visible.filter((c) => c.category === category),
    })).filter((g) => g.items.length > 0)
  }, [connectors, query, filter, selection])

  const handleClose = () => {
    setDraft(null)
    setQuery('')
    setFilter('all')
    setExpandedId(null)
    setNotices({})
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

  const handleSignIn = async (connector: Connector, fields?: Record<string, string>) => {
    setNotices((prev) => ({ ...prev, [connector.id]: '' }))
    const preFields =
      fields ??
      Object.fromEntries(
        connector.preFields
          .filter((f) => connector.values[f.key])
          .map((f) => [f.key, connector.values[f.key]]),
      )
    const outcome = await signIn(connector.id, preFields)
    if (outcome.status === 'failed') {
      setNotices((prev) => ({ ...prev, [connector.id]: outcome.error }))
      return
    }
    if (outcome.status === 'connected') {
      setExpandedId(null)
      // A service you just connected is most likely one you want here.
      setEnabled(connector.id, true)
    }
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

  const chip = (value: Filter, label: string) => (
    <button
      key={value}
      type="button"
      onClick={() => setFilter(value)}
      aria-pressed={filter === value}
      className={`shrink-0 rounded-full border px-3 py-1 text-xs transition-colors ${
        filter === value
          ? 'border-gray-900 bg-gray-900 text-white'
          : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
      }`}
    >
      {label}
    </button>
  )

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Connectors" size="lg">
      <div className="flex flex-col gap-4">
        <p className="text-sm text-gray-600">
          Let this buddy look things up and get things done in the apps you use. Sign in once, then
          turn apps on for this chat.
        </p>

        {!isLoading && !credentialsEnabled ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            This server cannot store sign-ins yet, so only apps that need no account are available.
          </p>
        ) : null}

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <Input
            aria-label="Search connectors"
            placeholder={`Search ${connectors.length || ''} apps`.replace('  ', ' ')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
          />
        </div>

        <div
          className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1"
          role="toolbar"
          aria-label="Filter"
        >
          {chip('all', 'All')}
          {chip('connected', 'Connected')}
          {categories.map((c) => chip(c, CATEGORY_LABELS[c]))}
        </div>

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
              <ul className="grid grid-cols-1 gap-2">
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
                    onSignIn={(c, fields) => void handleSignIn(c, fields)}
                    signingIn={pendingId === connector.id}
                    notice={notices[connector.id] || undefined}
                    locked={!roomLoaded}
                  />
                ))}
              </ul>
            </section>
          ))}
          {!isLoading && grouped.length === 0 && connectors.length > 0 ? (
            <p className="text-sm text-gray-500">
              {query.trim() ? `No apps match “${query}”.` : 'Nothing here yet.'}
            </p>
          ) : null}
        </div>

        {error ? <p className="text-sm text-red-600">{error}</p> : null}

        <div
          className="sticky -bottom-6 -mx-6 -mb-6 border-t bg-white px-6 py-4"
          style={{ borderColor: 'var(--border-color)' }}
        >
          <ModalFooter
            className="mt-0 items-center"
            leftSlot={
              <span className="text-xs text-gray-500">
                {enabledCount === 0 ? 'No apps on' : `${enabledCount} on in this chat`}
              </span>
            }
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
