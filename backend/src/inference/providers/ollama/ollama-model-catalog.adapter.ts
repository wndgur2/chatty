import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Ollama } from 'ollama';
import { OLLAMA_CLIENT } from './ollama-client.provider';
import type {
  ChatModelInfo,
  ModelCatalogPort,
} from '../../ports/model-catalog.port';
import { DEFAULT_OLLAMA_CHAT_MODEL } from './ollama-chat-completion.adapter';

const EMBEDDING_FAMILIES = new Set(['bert', 'nomic-bert']);

/** "qwen2.5:1.5b" → "Qwen2.5 1.5B"; "hf.co/org/Name-GGUF:Q4" → "Name-GGUF Q4". */
export function modelLabel(id: string): string {
  const base = id.split('/').pop() ?? id;
  const [name, tag] = base.split(':');
  const pretty = name.charAt(0).toUpperCase() + name.slice(1);
  return tag && tag !== 'latest' ? `${pretty} ${tag.toUpperCase()}` : pretty;
}

@Injectable()
export class OllamaModelCatalogAdapter implements ModelCatalogPort {
  constructor(
    @Inject(OLLAMA_CLIENT) private readonly ollama: Ollama,
    private readonly configService: ConfigService,
  ) {}

  defaultChatModel(): string {
    return this.configService.get<string>(
      'OLLAMA_CHAT_MODEL',
      DEFAULT_OLLAMA_CHAT_MODEL,
    );
  }

  async listChatModels(): Promise<ChatModelInfo[]> {
    const embedModel = this.configService.get<string>('OLLAMA_EMBED_MODEL');
    const { models } = await this.ollama.list();
    return models
      .filter((m) => {
        const caps = (m as { capabilities?: string[] }).capabilities;
        if (caps?.length) return caps.includes('completion');
        if (embedModel && m.name.split(':')[0] === embedModel.split(':')[0])
          return false;
        return !EMBEDDING_FAMILIES.has(m.details?.family ?? '');
      })
      .map((m) => {
        const caps = (m as { capabilities?: string[] }).capabilities;
        return {
          id: m.name,
          label: modelLabel(m.name),
          sizeBytes: m.size,
          ...(caps?.length ? { supportsTools: caps.includes('tools') } : {}),
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }
}
