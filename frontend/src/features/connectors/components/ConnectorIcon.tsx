import type { LucideIcon } from 'lucide-react'
import { ArrowLeftRight, CloudSun, Plug, Webhook } from 'lucide-react'
import {
  siAirtable,
  siAsana,
  siBrave,
  siCalendly,
  siClickup,
  siCloudflare,
  siConfluence,
  siDiscord,
  siFigma,
  siGithub,
  siGitlab,
  siGooglemaps,
  siHubspot,
  siIntercom,
  siJira,
  siKakaotalk,
  siLinear,
  siMailchimp,
  siNaver,
  siNotion,
  siPagerduty,
  siReddit,
  siSentry,
  siShopify,
  siStripe,
  siTelegram,
  siThemoviedatabase,
  siTodoist,
  siTrello,
  siVercel,
  siWikipedia,
  siYcombinator,
  siYoutube,
  siZendesk,
} from 'simple-icons'

type BrandIcon = { path: string; hex: string }
type Glyph =
  | { kind: 'brand'; icon: BrandIcon }
  | { kind: 'letter'; text: string; hex: string }
  | { kind: 'lucide'; icon: LucideIcon; hex: string }

// Brand marks from Simple Icons (CC0). Brands it does not ship get a monogram
// in their brand color.
const GLYPHS: Record<string, Glyph> = {
  brave_search: { kind: 'brand', icon: siBrave },
  tavily: { kind: 'letter', text: 'T', hex: '2B59C3' },
  naver_search: { kind: 'brand', icon: siNaver },
  kakao: { kind: 'brand', icon: siKakaotalk },
  youtube: { kind: 'brand', icon: siYoutube },
  newsapi: { kind: 'letter', text: 'N', hex: '1F2937' },
  wikipedia: { kind: 'brand', icon: siWikipedia },
  hacker_news: { kind: 'brand', icon: siYcombinator },
  reddit: { kind: 'brand', icon: siReddit },
  notion: { kind: 'brand', icon: siNotion },
  linear: { kind: 'brand', icon: siLinear },
  jira: { kind: 'brand', icon: siJira },
  confluence: { kind: 'brand', icon: siConfluence },
  trello: { kind: 'brand', icon: siTrello },
  asana: { kind: 'brand', icon: siAsana },
  todoist: { kind: 'brand', icon: siTodoist },
  clickup: { kind: 'brand', icon: siClickup },
  airtable: { kind: 'brand', icon: siAirtable },
  monday: { kind: 'letter', text: 'm', hex: 'FF3D57' },
  calendly: { kind: 'brand', icon: siCalendly },
  github: { kind: 'brand', icon: siGithub },
  gitlab: { kind: 'brand', icon: siGitlab },
  sentry: { kind: 'brand', icon: siSentry },
  vercel: { kind: 'brand', icon: siVercel },
  cloudflare: { kind: 'brand', icon: siCloudflare },
  pagerduty: { kind: 'brand', icon: siPagerduty },
  slack: { kind: 'letter', text: 'S', hex: '4A154B' },
  discord: { kind: 'brand', icon: siDiscord },
  telegram: { kind: 'brand', icon: siTelegram },
  twilio: { kind: 'letter', text: 'T', hex: 'F22F46' },
  sendgrid: { kind: 'letter', text: 'S', hex: '1A82E2' },
  webhook: { kind: 'lucide', icon: Webhook, hex: '6D28D9' },
  stripe: { kind: 'brand', icon: siStripe },
  shopify: { kind: 'brand', icon: siShopify },
  hubspot: { kind: 'brand', icon: siHubspot },
  zendesk: { kind: 'brand', icon: siZendesk },
  intercom: { kind: 'brand', icon: siIntercom },
  mailchimp: { kind: 'brand', icon: siMailchimp },
  pipedrive: { kind: 'letter', text: 'p', hex: '017737' },
  weather: { kind: 'lucide', icon: CloudSun, hex: '0EA5E9' },
  exchange_rates: { kind: 'lucide', icon: ArrowLeftRight, hex: '059669' },
  coingecko: { kind: 'letter', text: 'C', hex: '4BCC00' },
  tmdb: { kind: 'brand', icon: siThemoviedatabase },
  google_maps: { kind: 'brand', icon: siGooglemaps },
  figma: { kind: 'brand', icon: siFigma },
}

/** White on dark brand colors, near-black on light ones. */
function foregroundFor(hex: string): string {
  const n = parseInt(hex, 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return luminance > 0.55 ? '#111827' : '#ffffff'
}

export interface ConnectorIconProps {
  connectorId: string
  name: string
  size?: 'sm' | 'md'
}

export default function ConnectorIcon({ connectorId, name, size = 'md' }: ConnectorIconProps) {
  const glyph: Glyph = GLYPHS[connectorId] ?? {
    kind: 'lucide',
    icon: Plug,
    hex: '6B7280',
  }
  const hex = glyph.kind === 'brand' ? glyph.icon.hex : glyph.hex
  const fg = foregroundFor(hex)
  const box = size === 'sm' ? 'h-6 w-6 rounded-md' : 'h-10 w-10 rounded-xl'
  const inner = size === 'sm' ? 'h-3.5 w-3.5' : 'h-5 w-5'

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center shadow-sm ${box}`}
      style={{ backgroundColor: `#${hex}`, color: fg }}
      data-testid={`connector-icon-${connectorId}`}
      aria-hidden="true"
      title={name}
    >
      {glyph.kind === 'brand' ? (
        <svg viewBox="0 0 24 24" className={inner} fill="currentColor" role="img">
          <path d={glyph.icon.path} />
        </svg>
      ) : glyph.kind === 'lucide' ? (
        <glyph.icon className={inner} strokeWidth={2.2} />
      ) : (
        <span className={size === 'sm' ? 'text-[11px] font-bold' : 'text-base font-bold'}>
          {glyph.text}
        </span>
      )}
    </span>
  )
}
