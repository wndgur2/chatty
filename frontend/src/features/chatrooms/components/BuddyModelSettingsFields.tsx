import { Cpu } from 'lucide-react'
import SegmentedControl, { type SegmentedOption } from '../../../shared/ui/SegmentedControl'
import { useChatModels } from '../hooks/useChatModels'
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

function optionLabel(model: ChatModel) {
  const size = formatSize(model.sizeBytes)
  return size ? `${model.label} · ${size}` : model.label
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
  const models = data?.models ?? []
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
          <option value="">
            {defaultLabel ? `Server default (${defaultLabel})` : 'Server default'}
          </option>
          {models.map((model) => (
            <option key={model.id} value={model.id}>
              {optionLabel(model)}
            </option>
          ))}
          {missing ? (
            <option value={value.chatModel ?? ''}>{value.chatModel} (not installed)</option>
          ) : null}
        </select>
        <p className="mt-1 text-xs text-gray-500">
          {isError
            ? 'Could not load the model list. The buddy keeps its current model.'
            : missing
              ? 'This model was removed from the server. Replies use the default until you pick another.'
              : selected?.supportsTools === false
                ? 'This model cannot use connected apps.'
                : 'Bigger models answer better but reply more slowly.'}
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
