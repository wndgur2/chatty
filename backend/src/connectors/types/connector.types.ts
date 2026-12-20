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
}
