import type { ConnectorDefinition } from '../types/connector.types';
import { businessConnectors } from './business.connectors';
import { communicationConnectors } from './communication.connectors';
import { developerConnectors } from './developer.connectors';
import { designConnectors, lifestyleConnectors } from './lifestyle.connectors';
import { OAUTH_CONFIGS, SERVER_KEYS } from './oauth';
import { productivityConnectors } from './productivity.connectors';
import { searchConnectors } from './search.connectors';

const BASE_CATALOG: readonly ConnectorDefinition[] = [
  ...searchConnectors,
  ...productivityConnectors,
  ...developerConnectors,
  ...communicationConnectors,
  ...businessConnectors,
  ...lifestyleConnectors,
  ...designConnectors,
];

export const CONNECTOR_CATALOG: readonly ConnectorDefinition[] =
  BASE_CATALOG.map((def) => ({
    ...def,
    oauth: def.oauth ?? OAUTH_CONFIGS[def.id],
    serverKeys: def.serverKeys ?? SERVER_KEYS[def.id],
  }));
