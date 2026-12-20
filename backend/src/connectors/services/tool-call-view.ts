import { findConnector } from './connector-registry';

/** One tool call as the chat UI shows it. */
export type ToolCallView = {
  id: string;
  connectorId: string;
  connectorName: string;
  /** Short action label, e.g. "Search issues". */
  title: string;
  access: 'read' | 'write';
  status: 'running' | 'done' | 'failed';
};

function humanize(toolName: string): string {
  const words = toolName.replace(/[_-]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : toolName;
}

/** Builds the UI view of a call from the catalog (names may change later). */
export function toolCallView(
  call: { id?: string; connectorId: string; tool: string },
  status: ToolCallView['status'],
  index = 0,
): ToolCallView {
  const connector = findConnector(call.connectorId);
  const tool = connector?.tools.find((t) => t.name === call.tool);
  return {
    id: call.id ?? `${index}`,
    connectorId: call.connectorId,
    connectorName: connector?.name ?? call.connectorId,
    title: humanize(call.tool),
    access: tool?.access ?? 'read',
    status,
  };
}

/** Reads stored tool calls from an AI message's trigger context. */
export function toolCallsFromContext(context: unknown): ToolCallView[] {
  if (!context || typeof context !== 'object') return [];
  const calls = (context as { toolCalls?: unknown }).toolCalls;
  if (!Array.isArray(calls)) return [];
  const views: ToolCallView[] = [];
  calls.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object') return;
    const c = raw as Record<string, unknown>;
    if (typeof c.connectorId !== 'string' || typeof c.tool !== 'string') return;
    views.push(
      toolCallView(
        {
          id: typeof c.id === 'string' ? c.id : undefined,
          connectorId: c.connectorId,
          tool: c.tool,
        },
        c.ok === false ? 'failed' : 'done',
        index,
      ),
    );
  });
  return views;
}
