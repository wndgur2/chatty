export const MODEL_CATALOG_PORT = Symbol('ModelCatalogPort');

export type ChatModelInfo = {
  /** Model id to pass to the provider, e.g. qwen2.5:1.5b. */
  id: string;
  /** Short readable name, e.g. "Qwen2.5 1.5B". */
  label: string;
  /** Download size in bytes, when known. */
  sizeBytes?: number;
  /** Whether the model can call connector tools; undefined when unknown. */
  supportsTools?: boolean;
  /** free: runs on this server. paid: billed per token to the operator. */
  tier?: 'free' | 'paid';
  /** Company behind a paid model: openai, anthropic or google. */
  provider?: string;
  /** US dollars per million tokens, when known. */
  pricePerMillion?: { input: number; output: number };
};

export interface ModelCatalogPort {
  /** Chat models installed on the provider (embedding-only models left out). */
  listChatModels(): Promise<ChatModelInfo[]>;
  /** Model used when a buddy has none set. */
  defaultChatModel(): string;
}
