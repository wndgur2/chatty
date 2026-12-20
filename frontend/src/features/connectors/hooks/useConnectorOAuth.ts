import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { startConnectorOAuth } from '../../../api/connectors'
import { connectorKeys } from '../queryKeys'
import { apiErrorMessage } from '../lib/connectorUi'

export const CONNECTOR_MESSAGE_SOURCE = 'chatty-connector'

export type OAuthOutcome =
  | { status: 'connected'; account: string }
  | { status: 'cancelled' }
  | { status: 'failed'; error: string }

type ConnectorMessage = {
  source: typeof CONNECTOR_MESSAGE_SOURCE
  ok: boolean
  connectorId: string | null
  account?: string
  error?: string
}

function isConnectorMessage(data: unknown): data is ConnectorMessage {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { source?: unknown }).source === CONNECTOR_MESSAGE_SOURCE
  )
}

/** Origins allowed to report a sign-in result: this app, and its API host. */
function trustedOrigins(): Set<string> {
  const origins = new Set([window.location.origin])
  const api = import.meta.env.VITE_API_URL?.trim()
  if (api) {
    try {
      origins.add(new URL(api).origin)
    } catch {
      // ignore a malformed value
    }
  }
  return origins
}

const POPUP_WIDTH = 520
const POPUP_HEIGHT = 720

function openPopup(name: string): Window | null {
  const left = window.screenX + Math.max(0, (window.outerWidth - POPUP_WIDTH) / 2)
  const top = window.screenY + Math.max(0, (window.outerHeight - POPUP_HEIGHT) / 2)
  const popup = window.open(
    '',
    `chatty-connect-${name}`,
    `popup=yes,width=${POPUP_WIDTH},height=${POPUP_HEIGHT},left=${Math.round(left)},top=${Math.round(top)}`,
  )
  if (popup) {
    try {
      popup.document.title = 'Connecting…'
      popup.document.body.style.cssText =
        'font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0;color:#475569'
      popup.document.body.textContent = 'Opening sign-in…'
    } catch {
      // A reused window may already be on another origin.
    }
  }
  return popup
}

/**
 * Opens the service's sign-in page in a popup and resolves when it reports
 * back (or the user closes it). The popup is opened before the network call so
 * browsers treat it as a direct result of the click.
 */
export function useConnectorOAuth() {
  const queryClient = useQueryClient()
  const [pendingId, setPendingId] = useState<string | null>(null)
  const cleanupRef = useRef<(() => void) | null>(null)

  useEffect(() => () => cleanupRef.current?.(), [])

  const connect = useCallback(
    async (connectorId: string, fields?: Record<string, string>): Promise<OAuthOutcome> => {
      cleanupRef.current?.()
      const popup = openPopup(connectorId)
      if (!popup) {
        return {
          status: 'failed',
          error: 'Your browser blocked the sign-in window. Allow pop-ups for Chatty and try again.',
        }
      }
      setPendingId(connectorId)

      let url: string
      try {
        url = (await startConnectorOAuth({ connectorId, fields })).url
      } catch (err) {
        popup.close()
        setPendingId(null)
        return { status: 'failed', error: apiErrorMessage(err, 'Could not start sign-in.') }
      }
      popup.location.href = url

      const outcome = await new Promise<OAuthOutcome>((resolve) => {
        const origins = trustedOrigins()
        let done = false
        const finish = (value: OAuthOutcome) => {
          if (done) return
          done = true
          window.removeEventListener('message', onMessage)
          window.clearInterval(timer)
          cleanupRef.current = null
          resolve(value)
        }
        const onMessage = (event: MessageEvent) => {
          if (!origins.has(event.origin) || !isConnectorMessage(event.data)) return
          if (event.data.connectorId && event.data.connectorId !== connectorId) return
          finish(
            event.data.ok
              ? { status: 'connected', account: event.data.account ?? '' }
              : { status: 'failed', error: event.data.error || 'Sign-in did not finish.' },
          )
        }
        // When the window closes without a message the user gave up, or the
        // page could not reach us; the catalog refetch below shows the truth.
        const timer = window.setInterval(() => {
          if (popup.closed) finish({ status: 'cancelled' })
        }, 500)
        window.addEventListener('message', onMessage)
        cleanupRef.current = () => finish({ status: 'cancelled' })
      })

      setPendingId(null)
      await queryClient.invalidateQueries({ queryKey: connectorKeys.all })
      return outcome
    },
    [queryClient],
  )

  return { connect, pendingId }
}
