import { IsObject } from 'class-validator';

export class ConnectConnectorDto {
  /** Credential field key to value, as listed in the connector's authFields. */
  @IsObject()
  credentials!: Record<string, unknown>;
}
