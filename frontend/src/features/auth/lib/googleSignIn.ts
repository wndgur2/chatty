const GSI_URL = 'https://accounts.google.com/gsi/client'

type GoogleId = {
  initialize: (opts: {
    client_id: string
    callback: (response: { credential?: string }) => void
    ux_mode?: 'popup'
  }) => void
  renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleId } }
  }
}

let loading: Promise<GoogleId> | undefined

/** Loads Google Identity Services once. */
export function loadGoogleSignIn(): Promise<GoogleId> {
  const ready = window.google?.accounts?.id
  if (ready) return Promise.resolve(ready)
  loading ??= new Promise<GoogleId>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = GSI_URL
    script.async = true
    script.onload = () => {
      const id = window.google?.accounts?.id
      if (id) return resolve(id)
      loading = undefined
      reject(new Error('Google sign-in did not load.'))
    }
    script.onerror = () => {
      loading = undefined
      reject(new Error('Google sign-in did not load. Check your connection.'))
    }
    document.head.appendChild(script)
  })
  return loading
}
