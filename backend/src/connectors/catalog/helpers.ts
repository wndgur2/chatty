import type {
  ConnectorDefinition,
  JsonSchemaProperty,
  ToolArgs,
  ToolParameters,
} from '../types/connector.types';

export class ToolArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolArgumentError';
  }
}

export function requireString(args: ToolArgs, key: string): string {
  const value = args[key];
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number') return String(value);
  throw new ToolArgumentError(`"${key}" is required.`);
}

export function optionalString(
  args: ToolArgs,
  key: string,
): string | undefined {
  const value = args[key];
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number') return String(value);
  return undefined;
}

export function optionalNumber(
  args: ToolArgs,
  key: string,
): number | undefined {
  const value = args[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

export function requireNumber(args: ToolArgs, key: string): number {
  const value = optionalNumber(args, key);
  if (value === undefined) {
    throw new ToolArgumentError(`"${key}" must be a number.`);
  }
  return value;
}

export function optionalBoolean(
  args: ToolArgs,
  key: string,
): boolean | undefined {
  const value = args[key];
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

/** Result count clamped to [1, max]; defaults to `fallback`. */
export function limitArg(args: ToolArgs, fallback = 5, max = 20): number {
  const value = optionalNumber(args, 'limit');
  if (value === undefined) return fallback;
  return Math.min(Math.max(Math.trunc(value), 1), max);
}

export function params(
  properties: Record<string, JsonSchemaProperty>,
  required: string[] = [],
): ToolParameters {
  return { type: 'object', properties, required };
}

export const LIMIT_PARAM: JsonSchemaProperty = {
  type: 'integer',
  description: 'Maximum number of results (default 5).',
};

export function truncate(text: unknown, max = 500): string | undefined {
  if (typeof text !== 'string') return undefined;
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

export function defineConnector(def: ConnectorDefinition): ConnectorDefinition {
  return def;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<(br|\/p|\/h\d|\/li|\/tr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Encodes one URL path segment. Dot segments are refused because URL parsing
 * would resolve them and move the request to another API path.
 */
export function pathSegment(value: string | number | boolean): string {
  const text = String(value);
  if (text === '.' || text === '..' || /^(%2e|\.){1,2}$/i.test(text)) {
    throw new ToolArgumentError(`Invalid path segment: ${text}`);
  }
  return encodeURIComponent(text);
}
