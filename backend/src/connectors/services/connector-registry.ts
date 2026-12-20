import { CONNECTOR_CATALOG } from '../catalog';
import type { ConnectorDefinition } from '../types/connector.types';

const BY_ID = new Map(CONNECTOR_CATALOG.map((c) => [c.id, c]));

export function findConnector(id: string): ConnectorDefinition | undefined {
  return BY_ID.get(id);
}

export function listConnectors(): readonly ConnectorDefinition[] {
  return CONNECTOR_CATALOG;
}

/** A connector needs a stored connection when any credential field is required. */
export function requiresCredentials(def: ConnectorDefinition): boolean {
  return def.authFields.some((f) => !f.optional);
}

export function hasWriteTools(def: ConnectorDefinition): boolean {
  return def.tools.some((t) => t.access === 'write');
}

export const TOOL_NAME_SEPARATOR = '__';

export function qualifiedToolName(connectorId: string, toolName: string) {
  return `${connectorId}${TOOL_NAME_SEPARATOR}${toolName}`;
}
