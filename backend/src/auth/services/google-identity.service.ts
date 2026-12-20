import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';

export type GoogleIdentity = {
  /** Stable Google account id. */
  sub: string;
  email?: string;
  name?: string;
};

/** Checks Google Sign-In ID tokens on the server. */
@Injectable()
export class GoogleIdentityService {
  readonly clientId?: string;
  private readonly client = new OAuth2Client();
  private readonly logger = new Logger(GoogleIdentityService.name);

  constructor(config: ConfigService) {
    this.clientId = config.get<string>('GOOGLE_CLIENT_ID')?.trim() || undefined;
  }

  get enabled(): boolean {
    return Boolean(this.clientId);
  }

  /**
   * Verifies the token's Google signature, expiry, issuer and that it was
   * issued for this app's client id. Only a verified email is kept.
   */
  async verify(credential: string): Promise<GoogleIdentity> {
    if (!this.clientId)
      throw new UnauthorizedException('Google sign-in is not set up.');
    let payload;
    try {
      const ticket = await this.client.verifyIdToken({
        idToken: credential,
        audience: this.clientId,
      });
      payload = ticket.getPayload();
    } catch (err) {
      // Wrong client id, clock skew and network trouble all end here.
      this.logger.warn(
        `Google ID token rejected: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new UnauthorizedException('Google sign-in failed. Try again.');
    }
    if (!payload?.sub)
      throw new UnauthorizedException('Google sign-in failed. Try again.');
    return {
      sub: payload.sub,
      ...(payload.email && payload.email_verified
        ? { email: payload.email }
        : {}),
      ...(payload.name ? { name: payload.name } : {}),
    };
  }
}
