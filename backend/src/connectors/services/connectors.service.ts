import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { OwnerScope } from '../../auth/utils/owner-scope.util';
import type { UpdateChatroomConnectorsDto } from '../dto/update-chatroom-connectors.dto';
import { ConnectorsRepository } from '../repositories/connectors.repository';
import type { ConnectorDefinition } from '../types/connector.types';
import { ConnectorCryptoService } from './connector-crypto.service';
import {
  ConnectorOAuthService,
  OAUTH_META,
  type ConnectorAuthType,
} from './connector-oauth.service';
import {
  findConnector,
  hasWriteTools,
  listConnectors,
} from './connector-registry';

const MAX_CREDENTIAL_LENGTH = 4096;

export type ConnectorView = {
  id: string;
  name: string;
  category: string;
  description: string;
  docsUrl: string;
  requiresCredentials: boolean;
  /** none: ready to use; oauth: sign in with the provider; key: paste a key. */
  authType: ConnectorAuthType;
  /** Fields asked before the provider sign-in (e.g. a Shopify store). */
  preFields: ConnectorDefinition['authFields'];
  /** How the user signed in: oauth or key. */
  connectedVia: 'oauth' | 'key' | null;
  /** Account, workspace or site the connection belongs to. */
  account: string | null;
  hasWriteTools: boolean;
  authFields: ConnectorDefinition['authFields'];
  tools: { name: string; description: string; access: string }[];
  connected: boolean;
  /** Saved credentials can no longer be decrypted (secret key changed or unset). */
  needsReconnect: boolean;
  connectedAt: string | null;
  /** Stored values of non-secret fields, so the form can show them. */
  values: Record<string, string>;
};

@Injectable()
export class ConnectorsService {
  private readonly logger = new Logger(ConnectorsService.name);

  constructor(
    private readonly repository: ConnectorsRepository,
    private readonly crypto: ConnectorCryptoService,
    private readonly oauth: ConnectorOAuthService,
  ) {}

  async list(scope: OwnerScope) {
    const connections = await this.repository.listConnections(scope);
    const byId = new Map(connections.map((c) => [c.connectorId, c]));
    const connectors = listConnectors().map((def) => {
      const connection = byId.get(def.id);
      const decrypted = connection
        ? this.tryDecrypt(connection.credentials)
        : null;
      return this.toView(
        def,
        connection
          ? {
              updatedAt: connection.updatedAt,
              values: this.publicValues(def, decrypted ?? {}),
              needsReconnect: decrypted === null,
              stored: decrypted ?? {},
            }
          : null,
      );
    });
    return {
      credentialsEnabled: this.crypto.isConfigured(),
      connectors,
    };
  }

  async connect(
    scope: OwnerScope,
    connectorId: string,
    input: Record<string, unknown>,
  ) {
    const def = this.getConnectorOrThrow(connectorId);
    if (def.authFields.length === 0) {
      throw new BadRequestException(`${def.name} does not need credentials.`);
    }
    const existing = await this.repository.findConnection(scope, connectorId);
    const previous = existing ? this.safeDecrypt(existing.credentials) : {};
    // A stored secret is reused only while every non-secret field (such as a
    // self-hosted URL) is unchanged, so a saved token cannot be pointed at a
    // different host without typing it again.
    const targetChanged = def.authFields.some((field) => {
      if (field.secret) return false;
      const next = input[field.key];
      const nextValue = typeof next === 'string' ? next.trim() : '';
      return nextValue !== (previous[field.key] ?? '');
    });

    const allowed = new Set(def.authFields.map((f) => f.key));
    const unknown = Object.keys(input).filter((k) => !allowed.has(k));
    if (unknown.length) {
      throw new BadRequestException(`Unknown fields: ${unknown.join(', ')}`);
    }

    const values: Record<string, string> = {};
    for (const field of def.authFields) {
      const raw = input[field.key];
      if (raw !== undefined && raw !== null && typeof raw !== 'string') {
        throw new BadRequestException(`${field.label} must be text.`);
      }
      let value = (raw ?? '').trim();
      // A blank secret on an existing connection keeps the stored value.
      if (!value && field.secret && previous[field.key]) {
        if (targetChanged && !field.optional) {
          throw new BadRequestException(
            `Enter ${field.label} again: other connection details changed.`,
          );
        }
        if (!targetChanged) value = previous[field.key];
      }
      if (value.length > MAX_CREDENTIAL_LENGTH) {
        throw new BadRequestException(`${field.label} is too long.`);
      }
      if (!value && !field.optional) {
        throw new BadRequestException(`${field.label} is required.`);
      }
      if (value) values[field.key] = value;
    }

    const saved = await this.repository.upsertConnection(
      scope,
      connectorId,
      this.crypto.encrypt(values),
    );
    return this.toView(def, {
      updatedAt: saved.updatedAt,
      values: this.publicValues(def, values),
      needsReconnect: false,
      stored: values,
    });
  }

  async disconnect(scope: OwnerScope, connectorId: string) {
    this.getConnectorOrThrow(connectorId);
    await this.repository.deleteConnection(scope, connectorId);
    return { success: true as const };
  }

  async getChatroomConnectors(scope: OwnerScope, chatroomId: number) {
    await this.getOwnedChatroomOrThrow(scope, chatroomId);
    const rows = await this.repository.listChatroomConnectors(
      BigInt(chatroomId),
    );
    return this.toRoomView(scope, rows);
  }

  async updateChatroomConnectors(
    scope: OwnerScope,
    chatroomId: number,
    dto: UpdateChatroomConnectorsDto,
  ) {
    await this.getOwnedChatroomOrThrow(scope, chatroomId);
    const seen = new Set<string>();
    const entries: { connectorId: string; allowWrite: boolean }[] = [];
    for (const item of dto.connectors) {
      const def = this.getConnectorOrThrow(item.connectorId);
      if (seen.has(def.id)) continue;
      seen.add(def.id);
      entries.push({
        connectorId: def.id,
        allowWrite: hasWriteTools(def) && item.allowWrite === true,
      });
    }
    await this.repository.replaceChatroomConnectors(
      BigInt(chatroomId),
      entries,
    );
    const rows = await this.repository.listChatroomConnectors(
      BigInt(chatroomId),
    );
    return this.toRoomView(scope, rows);
  }

  private async toRoomView(
    scope: OwnerScope,
    rows: { connectorId: string; allowWrite: boolean }[],
  ) {
    const connections = await this.repository.listConnections(scope);
    const connected = new Set(
      connections
        .filter((c) => this.tryDecrypt(c.credentials) !== null)
        .map((c) => c.connectorId),
    );
    return {
      connectors: rows
        .map((row) => {
          const def = findConnector(row.connectorId);
          if (!def) return null;
          return {
            connectorId: def.id,
            name: def.name,
            allowWrite: row.allowWrite,
            ready:
              this.oauth.missingFields(def).length === 0 ||
              connected.has(def.id),
          };
        })
        .filter((v): v is NonNullable<typeof v> => v !== null),
    };
  }

  private toView(
    def: ConnectorDefinition,
    connection: {
      updatedAt: Date;
      values: Record<string, string>;
      needsReconnect: boolean;
      stored: Record<string, string>;
    } | null,
  ): ConnectorView {
    const authType = this.oauth.authType(def);
    const stored = connection?.stored ?? {};
    return {
      id: def.id,
      name: def.name,
      category: def.category,
      description: def.description,
      docsUrl: def.docsUrl,
      requiresCredentials: authType !== 'none',
      authType,
      preFields: authType === 'oauth' ? (def.oauth?.preFields ?? []) : [],
      connectedVia: connection
        ? stored[OAUTH_META.auth] === 'oauth'
          ? 'oauth'
          : 'key'
        : null,
      account:
        stored[OAUTH_META.account] ||
        (connection ? this.keyAccountLabel(def, stored) : '') ||
        null,
      hasWriteTools: hasWriteTools(def),
      authFields: def.authFields,
      tools: def.tools.map((t) => ({
        name: t.name,
        description: t.description,
        access: t.access,
      })),
      connected: connection !== null,
      needsReconnect: connection?.needsReconnect ?? false,
      connectedAt: connection?.updatedAt.toISOString() ?? null,
      values: connection?.values ?? {},
    };
  }

  /** A readable label for key-based connections, from non-secret fields. */
  private keyAccountLabel(
    def: ConnectorDefinition,
    stored: Record<string, string>,
  ): string {
    for (const key of [
      'site',
      'shop',
      'subdomain',
      'organization',
      'email',
      'from_email',
      'base_url',
    ]) {
      const field = def.authFields.find((f) => f.key === key && !f.secret);
      if (field && stored[key]) return stored[key];
    }
    return '';
  }

  private publicValues(
    def: ConnectorDefinition,
    stored: string | Record<string, string>,
  ): Record<string, string> {
    const values =
      typeof stored === 'string' ? this.safeDecrypt(stored) : stored;
    const result: Record<string, string> = {};
    for (const field of def.authFields) {
      if (!field.secret && values[field.key]) {
        result[field.key] = values[field.key];
      }
    }
    return result;
  }

  private tryDecrypt(payload: string): Record<string, string> | null {
    if (!this.crypto.isConfigured()) return null;
    try {
      return this.crypto.decrypt(payload);
    } catch {
      return null;
    }
  }

  private safeDecrypt(payload: string): Record<string, string> {
    if (!this.crypto.isConfigured()) return {};
    try {
      return this.crypto.decrypt(payload);
    } catch (err) {
      this.logger.warn(
        `Could not decrypt connector credentials: ${String(err)}`,
      );
      return {};
    }
  }

  private getConnectorOrThrow(id: string): ConnectorDefinition {
    const def = findConnector(id);
    if (!def) throw new NotFoundException(`Unknown connector: ${id}`);
    return def;
  }

  private async getOwnedChatroomOrThrow(scope: OwnerScope, chatroomId: number) {
    const room = await this.repository.findOwnedChatroom(
      scope,
      BigInt(chatroomId),
    );
    if (!room) throw new NotFoundException('Chatroom not found');
    return room;
  }
}
