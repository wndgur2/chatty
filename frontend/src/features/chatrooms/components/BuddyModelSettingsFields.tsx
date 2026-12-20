import { Cpu } from 'lucide-react'
import SegmentedControl, { type SegmentedOption } from '../../../shared/ui/SegmentedControl'
import { useChatModels } from '../hooks/useChatModels'
import { Link } from 'react-router'
import { useAuthStore } from '../../../shared/stores/authStore'
import { useBilling } from '../../billing/hooks/useBilling'
import { formatWon, wonPerReply } from '../../billing/lib/format'
import { ROUTES } from '../../../routes/paths'
import type { BuddyModelSettings, ChatModel, ReplyLength } from '../../../types/api'
import { CREATIVITY, creativityLevel, type CreativityLevel } from '../lib/modelSettings'

const CREATIVITY_OPTIONS: SegmentedOption<CreativityLevel>[] = [
  { value: 'precise', label: 'Precise', hint: 'Sticks to facts, varies little' },
  { value: 'balanced', label: 'Balanced', hint: 'Default' },
  { value: 'creative', label: 'Creative', hint: 'More playful and varied' },
]

const LENGTH_OPTIONS: SegmentedOption<ReplyLength>[] = [
  { value: 'short', label: 'Short', hint: 'One to three sentences' },
  { value: 'normal', label: 'Normal' },
  { value: 'long', label: 'Detailed', hint: 'Thorough answers with examples' },
]

function formatSize(bytes?: number) {
  if (!bytes) return ''
  const gb = bytes / 1024 ** 3
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`
}

const PROVIDER_LABELS: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
}

function formatUsd(n: number) {
  return `$${Number(n.toFixed(3))}`
}

function optionLabel(model: ChatModel, wonPerUsd?: number) {
  if (model.tier === 'paid') {
    const price = model.pricePerMillion
    return price && wonPerUsd
      ? `${model.label} · ${formatUsd(price.input)} / ${formatUsd(price.output)} per 1M tokens (about ${formatWon(wonPerReply(price, wonPerUsd))} a reply)`
      : price
        ? `${model.label} · ${formatUsd(price.input)} / ${formatUsd(price.output)} per 1M tokens`
        : model.label
  }
  const size = formatSize(model.sizeBytes)
  return size ? `${model.label} · ${size}` : model.label
}

function modelHint({
  isError,
  missing,
  selected,
  signedIn,
  hasPaid,
  balanceWon,
}: {
  isError: boolean
  missing: boolean
  selected?: ChatModel
  signedIn: boolean
  hasPaid: boolean
  balanceWon?: number
}) {
  if (isError) return 'Could not load the model list. The buddy keeps its current model.'
  if (missing)
    return 'This model is no longer available. Replies use the default until you pick another.'
  if (selected?.tier === 'paid') {
    if (balanceWon === undefined) return 'Paid model: each reply uses credit.'
    return balanceWon > 0
      ? `Paid model: each reply uses credit. Balance ${formatWon(balanceWon)}.`
      : 'No credit left: the buddy answers with the free model until you add credit.'
  }
  if (selected?.supportsTools === false) return 'This model cannot use connected apps.'
  if (hasPaid && !signedIn) return 'Sign in to use paid models from OpenAI, Anthropic and Google.'
  return 'Free models run on the Chatty server. Paid models answer better.'
}

interface BuddyModelSettingsFieldsProps {
  idPrefix: string
  value: BuddyModelSettings
  onChange: (value: BuddyModelSettings) => void
  disabled?: boolean
}

export default function BuddyModelSettingsFields({
  idPrefix,
  value,
  onChange,
  disabled,
}: BuddyModelSettingsFieldsProps) {
  const { data, isLoading, isError } = useChatModels()
  const signedIn = useAuthStore((s) => Boolean(s.user))
  const { data: billing } = useBilling()
  const models = data?.models ?? []
  const freeModels = models.filter((m) => m.tier !== 'paid')
  const paidModels = models.filter((m) => m.tier === 'paid')
  const providers = [...new Set(paidModels.map((m) => m.provider ?? 'other'))]
  const defaultLabel = models.find((m) => m.id === data?.defaultModel)?.label
  const selected = models.find((m) => m.id === value.chatModel)
  // A model removed from the server still shows, so the choice is not lost silently.
  const missing = value.chatModel && !isLoading && !selected
  const modelId = `${idPrefix}-model`

  return (
    <fieldset
      className="border border-gray-200 rounded-xl p-4 bg-gray-50/50 flex flex-col gap-4"
      disabled={disabled}
    >
      <legend className="sr-only">Model</legend>
      <div className="flex items-center gap-2 text-sm font-medium text-gray-700">
        <Cpu className="h-4 w-4 text-gray-500" aria-hidden="true" />
        Model
      </div>

      <div>
        <label htmlFor={modelId} className="block text-xs font-medium text-gray-600 mb-1">
          Brain
        </label>
        <select
          id={modelId}
          value={value.chatModel ?? ''}
          onChange={(e) => onChange({ ...value, chatModel: e.target.value || null })}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          <optgroup label="Free">
            <option value="">
              {defaultLabel ? `Server default (${defaultLabel})` : 'Server default'}
            </option>
            {freeModels.map((model) => (
              <option key={model.id} value={model.id}>
                {optionLabel(model, data?.wonPerUsd)}
              </option>
            ))}
          </optgroup>
          {providers.map((provider) => (
            <optgroup
              key={provider}
              label={`Paid · ${PROVIDER_LABELS[provider] ?? provider}${signedIn ? '' : ' (sign in)'}`}
            >
              {paidModels
                .filter((m) => (m.provider ?? 'other') === provider)
                .map((model) => (
                  <option
                    key={model.id}
                    value={model.id}
                    disabled={!signedIn && model.id !== value.chatModel}
                  >
                    {optionLabel(model, data?.wonPerUsd)}
                  </option>
                ))}
            </optgroup>
          ))}
          {missing ? (
            <option value={value.chatModel ?? ''}>{value.chatModel} (not available)</option>
          ) : null}
        </select>
        <p className="mt-1 text-xs text-gray-500">
          {modelHint({
            isError,
            missing: Boolean(missing),
            selected,
            signedIn,
            hasPaid: paidModels.length > 0,
            balanceWon: billing?.balanceWon,
          })}
          {selected?.tier === 'paid' && signedIn ? (
            <>
              {' '}
              <Link to={ROUTES.CREDITS} className="font-medium text-brand-700 hover:underline">
                Add credit
              </Link>
            </>
          ) : null}
        </p>
      </div>

      <div>
        <span className="block text-xs font-medium text-gray-600 mb-1">Creativity</span>
        <SegmentedControl
          label="Creativity"
          options={CREATIVITY_OPTIONS}
          value={creativityLevel(value.creativity)}
          onChange={(level) => onChange({ ...value, creativity: CREATIVITY[level] })}
          disabled={disabled}
        />
      </div>

      <div>
        <span className="block text-xs font-medium text-gray-600 mb-1">Reply length</span>
        <SegmentedControl
          label="Reply length"
          options={LENGTH_OPTIONS}
          value={value.replyLength ?? 'normal'}
          onChange={(length) =>
            onChange({ ...value, replyLength: length === 'normal' ? null : length })
          }
          disabled={disabled}
        />
      </div>
    </fieldset>
  )
}
