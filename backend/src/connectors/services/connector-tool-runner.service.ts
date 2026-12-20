import { Injectable, Logger } from '@nestjs/common';
import type { OwnerScope } from '../../auth/utils/owner-scope.util';
import type { ToolDefinition } from '../../inference/ports/chat-completion.port';
import {
  ConnectorRequestError,
  createConnectorHttp,
  type ConnectorHttp,
} from '../http/connector-http';
import { ToolArgumentError } from '../catalog/helpers';
import { ConnectorsRepository } from '../repositories/connectors.repository';
import type {
  ConnectorDefinition,
  ConnectorTool,
  ToolArgs,
} from '../types/connector.types';
import { ConnectorCryptoService } from './connector-crypto.service';
import { ConnectorOAuthService } from './connector-oauth.service';
import { findConnector, qualifiedToolName } from './connector-registry';
import { toolCallView, type ToolCallView } from './tool-call-view';

const MAX_RESULT_CHARS = 6000;

export type ToolCallRecord = {
  id: string;
  connectorId: string;
  tool: string;
  ok: boolean;
};

/** Tools a chatroom's AI may call during one reply. */
export interface ConnectorToolkit {
  definitions: ToolDefinition[];
  /** Human-readable names of the connectors behind the tools. */
  connectorNames: string[];
  /** onEvent hears each call start and finish, for live UI. */
  execute(
    name: string,
    args: ToolArgs,
    onEvent?: (view: ToolCallView) => void,
  ): Promise<string>;
  calls: ToolCallRecord[];
}

type BoundTool = {
  connector: ConnectorDefinition;
  tool: ConnectorTool;
  credentials: Record<string, string>;
};

@Injectable()
export class ConnectorToolRunnerService {
  private readonly logger = new Logger(ConnectorToolRunnerService.name);
  private readonly http: ConnectorHttp;

  constructor(
    private readonly repository: ConnectorsRepository,
    private readonly crypto: ConnectorCryptoService,
    private readonly oauth: ConnectorOAuthService,
  ) {
    this.http = createConnectorHttp();
  }

  async buildForChatroom(chatroomId: number): Promise<ConnectorToolkit | null> {
    const room = await this.repository.findChatroom(BigInt(chatroomId));
    if (!room) return null;
    const rows = await this.repository.listChatroomConnectors(room.id);
    if (rows.length === 0) return null;

    const scope: OwnerScope | null =
      room.userId !== null
        ? { kind: 'user', userId: room.userId }
        : room.guestSessionId !== null
          ? { kind: 'guest', guestSessionId: room.guestSessionId }
          : null;
    if (!scope) return null;

    const connections = await this.repository.listConnections(scope);
    const credentialsById = new Map<string, Record<string, string>>();
    for (const connection of connections) {
      if (!this.crypto.isConfigured()) break;
      try {
        credentialsById.set(
          connection.connectorId,
          this.crypto.decrypt(connection.credentials),
        );
      } catch (err) {
        this.logger.warn(
          `Skipping ${connection.connectorId}: cannot decrypt credentials (${String(err)})`,
        );
      }
    }

    const bound = new Map<string, BoundTool>();
    const definitions: ToolDefinition[] = [];
    const connectorNames: string[] = [];

    for (const row of rows) {
      const connector = findConnector(row.connectorId);
      if (!connector) continue;
      const missing = this.oauth.missingFields(connector);
      if (missing.length > 0 && !credentialsById.has(connector.id)) continue;
      let credentials: Record<string, string>;
      try {
        credentials = await this.oauth.prepareCredentials(
          connector,
          scope,
          credentialsById.get(connector.id),
        );
      } catch (err) {
        this.logger.warn(
          `Skipping ${connector.id}: could not refresh sign-in (${(err as Error).message})`,
        );
        continue;
      }

      const note = connector.authFields.some(
        (f) => f.key === 'description' && !f.secret,
      )
        ? credentials.description
        : undefined;
      let added = false;
      for (const tool of connector.tools) {
        if (tool.access === 'write' && !row.allowWrite) continue;
        const name = qualifiedToolName(connector.id, tool.name);
        bound.set(name, { connector, tool, credentials });
        definitions.push({
          name,
          description: `[${connector.name}] ${tool.description}${note ? ` Purpose: ${note}` : ''}`,
          inputSchema: tool.parameters,
        });
        added = true;
      }
      if (added) connectorNames.push(connector.name);
    }

    if (definitions.length === 0) return null;

    const calls: ToolCallRecord[] = [];
    return {
      definitions,
      connectorNames,
      calls,
      execute: async (name, args, onEvent) => {
        const target = bound.get(name);
        if (!target) {
          return JSON.stringify({ error: `Unknown tool "${name}".` });
        }
        const call = {
          id: `${calls.length + 1}`,
          connectorId: target.connector.id,
          tool: target.tool.name,
        };
        const notify = (status: ToolCallView['status']) => {
          try {
            onEvent?.(toolCallView(call, status));
          } catch {
            // The UI hook must never break a tool call.
          }
        };
        notify('running');
        const started = Date.now();
        try {
          const result = await target.tool.execute(args ?? {}, {
            credentials: target.credentials,
            http: this.http,
          });
          calls.push({ ...call, ok: true });
          notify('done');
          this.logger.debug(`Tool ${name} ok in ${Date.now() - started}ms`);
          // An empty list reads as "nothing exists" to small models; say how to retry.
          if (Array.isArray(result) && result.length === 0) {
            return JSON.stringify({
              results: [],
              note: 'Nothing matched. Try other words, a different spelling or language before telling the user nothing was found.',
            });
          }
          return clip(JSON.stringify(result ?? { ok: true }));
        } catch (err) {
          calls.push({ ...call, ok: false });
          notify('failed');
          const message =
            err instanceof ConnectorRequestError ||
            err instanceof ToolArgumentError ||
            err instanceof Error
              ? err.message
              : String(err);
          this.logger.warn(
            `Tool ${name} failed in ${Date.now() - started}ms: ${message}`,
          );
          return JSON.stringify({ error: message });
        }
      },
    };
  }
}

function clip(text: string): string {
  return text.length > MAX_RESULT_CHARS
    ? `${text.slice(0, MAX_RESULT_CHARS)}...(truncated)`
    : text;
}
