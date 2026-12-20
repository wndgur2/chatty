import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes, randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { DEV_JWT_SECRET_FALLBACK } from '../constants/auth.constants';
import {
  JWT_CLAIM_TYP_GUEST,
  JWT_CLAIM_TYP_USER,
} from '../constants/jwt-claims.constants';
import { LoginDto } from '../dto/login.dto';
import type { AuthPrincipal } from '../types/auth-principal.type';
import { isUserPrincipal } from '../types/auth-principal.type';
import { GoogleIdentityService } from './google-identity.service';

export type AuthConfig = {
  /** Google Sign-In client id, when Google sign-in is on. */
  googleClientId: string | null;
  /** Whether a bare username can sign in (off once Google sign-in is set up). */
  usernameLogin: boolean;
};

/** A readable, unused username from a Google profile. */
export function usernameBase(email?: string, name?: string): string {
  const raw = (email?.split('@')[0] ?? name ?? '').toLowerCase();
  const cleaned = raw
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned || 'user';
}

@Injectable()
export class AuthService {
  readonly usernameLogin: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly google: GoogleIdentityService,
    config: ConfigService,
  ) {
    const flag = String(config.get('AUTH_USERNAME_LOGIN') ?? '')
      .trim()
      .toLowerCase();
    // Username-only sign-in is for local development and previews: once Google
    // sign-in is set up it is off unless turned on explicitly.
    this.usernameLogin = ['true', '1', 'yes', 'on'].includes(flag)
      ? true
      : ['false', '0', 'no', 'off'].includes(flag)
        ? false
        : !google.enabled;
  }

  config(): AuthConfig {
    return {
      googleClientId: this.google.clientId ?? null,
      usernameLogin: this.usernameLogin,
    };
  }

  async loginWithGoogle(credential: string) {
    const identity = await this.google.verify(credential);
    const existing = await this.prisma.user.findUnique({
      where: { googleSub: identity.sub },
    });
    const user =
      existing ??
      (await this.createGoogleUser(
        identity.sub,
        identity.email,
        identity.name,
      ));
    if (existing && identity.email && existing.email !== identity.email) {
      await this.prisma.user.update({
        where: { id: existing.id },
        data: { email: identity.email },
      });
    }
    return this.issueUserToken(user);
  }

  /** A new account; never takes over an existing username. */
  private async createGoogleUser(sub: string, email?: string, name?: string) {
    const base = usernameBase(email, name);
    for (let attempt = 0; attempt < 6; attempt++) {
      const username =
        attempt === 0 ? base : `${base}-${randomBytes(3).toString('hex')}`;
      const taken = await this.prisma.user.findUnique({
        where: { username },
        select: { id: true },
      });
      if (taken) continue;
      try {
        return await this.prisma.user.create({
          data: { username, googleSub: sub, email: email ?? null },
        });
      } catch (err) {
        if ((err as { code?: string }).code !== 'P2002') throw err;
        // Same Google account signing in twice at once: use the other row.
        const raced = await this.prisma.user.findUnique({
          where: { googleSub: sub },
        });
        if (raced) return raced;
        if (attempt === 5) throw err;
      }
    }
    throw new BadRequestException('Could not create the account. Try again.');
  }

  private async issueUserToken(user: { id: bigint; username: string }) {
    const accessToken = await this.jwtService.signAsync({
      sub: user.id.toString(),
      username: user.username,
      typ: JWT_CLAIM_TYP_USER,
    });
    return {
      accessToken,
      user: { id: user.id.toString(), username: user.username },
    };
  }

  private jwtSecret(): string {
    return process.env.JWT_SECRET ?? DEV_JWT_SECRET_FALLBACK;
  }

  async login(dto: LoginDto) {
    if (!this.usernameLogin)
      throw new ForbiddenException('Sign in with Google.');
    const existing = await this.prisma.user.findUnique({
      where: { username: dto.username },
    });
    // An account tied to Google opens only through Google.
    if (existing?.googleSub)
      throw new ForbiddenException('Sign in with Google.');

    const user =
      existing ??
      (await this.prisma.user.create({
        data: { username: dto.username },
      }));
    return this.issueUserToken(user);
  }

  async createGuestSession() {
    const id = randomUUID();
    await this.prisma.guestSession.create({
      data: { id },
    });

    const accessToken = await this.jwtService.signAsync({
      sub: id,
      typ: JWT_CLAIM_TYP_GUEST,
    });

    return {
      accessToken,
      guestSessionId: id,
    };
  }

  async mergeGuestIntoUser(member: AuthPrincipal, guestToken: string) {
    if (!isUserPrincipal(member)) {
      throw new ForbiddenException();
    }

    let guestPayload: { sub: string; typ?: string };
    try {
      guestPayload = await this.jwtService.verifyAsync<{
        sub: string;
        typ?: string;
      }>(guestToken, { secret: this.jwtSecret() });
    } catch {
      throw new BadRequestException('Invalid guest token.');
    }

    if (guestPayload.typ !== JWT_CLAIM_TYP_GUEST) {
      throw new BadRequestException('Guest token required.');
    }

    const guestSessionId = guestPayload.sub;
    const userIdBigInt = BigInt(member.userId);

    await this.prisma.$transaction(async (tx) => {
      const guestSession = await tx.guestSession.findUnique({
        where: { id: guestSessionId },
      });
      if (!guestSession || guestSession.mergedAt !== null) {
        throw new BadRequestException(
          'Guest session not found or already merged.',
        );
      }

      await tx.chatroom.updateMany({
        where: { guestSessionId },
        data: { userId: userIdBigInt, guestSessionId: null },
      });

      await tx.memory.updateMany({
        where: { guestSessionId },
        data: { userId: userIdBigInt, guestSessionId: null },
      });

      await tx.userDevice.updateMany({
        where: { guestSessionId },
        data: { userId: userIdBigInt, guestSessionId: null },
      });

      // The member's own connection wins when both connected the same service.
      const memberConnections = await tx.connectorConnection.findMany({
        where: { userId: userIdBigInt },
        select: { connectorId: true },
      });
      if (memberConnections.length > 0) {
        await tx.connectorConnection.deleteMany({
          where: {
            guestSessionId,
            connectorId: { in: memberConnections.map((c) => c.connectorId) },
          },
        });
      }
      await tx.connectorConnection.updateMany({
        where: { guestSessionId },
        data: { userId: userIdBigInt, guestSessionId: null },
      });

      await tx.guestSession.update({
        where: { id: guestSessionId },
        data: {
          mergedAt: new Date(),
          mergedIntoUserId: userIdBigInt,
        },
      });
    });

    return { success: true as const };
  }
}
