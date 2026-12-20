import type { ConnectorHttp } from '../http/connector-http';

export type ConnectorCategory =
  | 'developer'
  | 'productivity'
  | 'communication'
  | 'search'
  | 'knowledge'
  | 'business'
  | 'lifestyle'
  | 'design';

export type ConnectorAuthField = {
  /** Key under which the value is stored and handed to tools. */
  key: string;
  label: string;
  /** Secret values are never returned to the client after they are stored. */
  secret: boolean;
  placeholder?: string;
  optional?: boolean;
  helpText?: string;
};

export type JsonSchemaProperty = {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: string[];
  items?: { type: string };
};

export type ToolParameters = {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
};

export type ToolAccess = 'read' | 'write';

export type ToolArgs = Record<string, unknown>;

export interface ToolExecutionContext {
  credentials: Readonly<Record<string, string>>;
  http: ConnectorHttp;
}

export interface ConnectorTool {
  /** Unique within its connector; letters, digits and underscores only. */
  name: string;
  description: string;
  access: ToolAccess;
  parameters: ToolParameters;
  execute(args: ToolArgs, ctx: ToolExecutionContext): Promise<unknown>;
}

/** What the provider's token endpoint returned. */
export type OAuthTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number | string;
  [key: string]: unknown;
};

export interface OAuthFinishContext {
  token: OAuthTokenResponse;
  /** Values the user typed before sign-in (e.g. a Shopify store). */
  pre: Readonly<Record<string, string>>;
  /** Query parameters of the provider's redirect. */
  query: Readonly<Record<string, string>>;
  http: ConnectorHttp;
}

/**
 * Sign in with the provider instead of pasting a key. The app's client id and
 * secret come from env: `${clientEnv}_CLIENT_ID` / `${clientEnv}_CLIENT_SECRET`.
 */
export interface ConnectorOAuthConfig {
  clientEnv: string;
  /** Token response style; 'fragment' = token comes back in the URL hash (Trello). */
  flow?: 'code' | 'fragment';
  authorizeUrl: string | ((pre: Record<string, string>) => string);
  tokenUrl?: string | ((pre: Record<string, string>) => string);
  scopes?: string[];
  scopeParam?: string;
  scopeSeparator?: string;
  authorizeParams?: Record<string, string>;
  /** Name of the client-id parameter on the authorize URL (default client_id). */
  clientIdParam?: string;
  pkce?: boolean;
  /** How the token request is sent. Default: form body with client id and secret. */
  tokenRequest?: 'form' | 'form-basic' | 'json' | 'json-basic' | 'query';
  /** Fields asked before sign-in, e.g. a Shopify store name. */
  preFields?: ConnectorAuthField[];
  /**
   * Turns the token response into the credentials the tools read. Return
   * `account` for a label shown in the UI (a login, workspace or site).
   */
  finish(ctx: OAuthFinishContext): Promise<{
    credentials: Record<string, string>;
    account?: string;
  }>;
  /** Credential key that holds the access token (updated on refresh). Default token. */
  tokenField?: string;
}

export interface ConnectorDefinition {
  /** Stable id; letters, digits and underscores only. */
  id: string;
  name: string;
  category: ConnectorCategory;
  description: string;
  /** Where to create the key or token. */
  docsUrl: string;
  /** Empty when the service needs no credentials. */
  authFields: ConnectorAuthField[];
  tools: ConnectorTool[];
  /** Sign in with the provider. Used when the server has the app's client id. */
  oauth?: ConnectorOAuthConfig;
  /**
   * Keys the operator can set once for everyone (public-data APIs such as
   * search or maps): credential key -> env variable name.
   */
  serverKeys?: Record<string, string>;
}
