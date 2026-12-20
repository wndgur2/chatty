import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

const VERSION = 'v1';
const MIN_SECRET_LENGTH = 16;

/**
 * Encrypts connector credentials at rest with AES-256-GCM.
 * The key comes from CONNECTOR_SECRET_KEY; without it, connectors that need
 * credentials cannot be connected (keyless connectors still work).
 */
@Injectable()
export class ConnectorCryptoService {
  private readonly logger = new Logger(ConnectorCryptoService.name);
  private readonly key: Buffer | null;

  constructor(configService: ConfigService) {
    const secret = configService.get<string>('CONNECTOR_SECRET_KEY')?.trim();
    if (secret && secret.length >= MIN_SECRET_LENGTH) {
      this.key = createHash('sha256').update(secret).digest();
    } else {
      if (secret) {
        this.logger.warn(
          `CONNECTOR_SECRET_KEY must be at least ${MIN_SECRET_LENGTH} characters; credential connectors are disabled.`,
        );
      }
      this.key = null;
    }
  }

  isConfigured(): boolean {
    return this.key !== null;
  }

  encrypt(values: Record<string, string>): string {
    const key = this.requireKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(values), 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv, tag, ciphertext]
      .map((part) =>
        typeof part === 'string' ? part : part.toString('base64'),
      )
      .join(':');
  }

  decrypt(payload: string): Record<string, string> {
    const key = this.requireKey();
    const [version, iv, tag, ciphertext] = payload.split(':');
    if (version !== VERSION || !iv || !tag || !ciphertext) {
      throw new Error('Unsupported connector credential format.');
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    return JSON.parse(plain) as Record<string, string>;
  }

  private requireKey(): Buffer {
    if (!this.key) {
      throw new ServiceUnavailableException(
        'Connector credentials are disabled: CONNECTOR_SECRET_KEY is not set on the server.',
      );
    }
    return this.key;
  }
}
