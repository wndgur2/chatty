import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { AuthService, usernameBase } from '../../services/auth.service';
import { GoogleIdentityService } from '../../services/google-identity.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { LoginDto } from '../../dto/login.dto';
import {
  JWT_CLAIM_TYP_GUEST,
  JWT_CLAIM_TYP_USER,
} from '../../constants/jwt-claims.constants';

describe('AuthService', () => {
  let service: AuthService;
  const mockPrisma = {
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    guestSession: {
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  const mockJwtService = {
    signAsync: jest.fn(),
    verifyAsync: jest.fn(),
  };
  const mockGoogle = {
    enabled: false,
    clientId: undefined as string | undefined,
    verify: jest.fn(),
  };
  let env: Record<string, string> = {};

  const build = async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: JwtService, useValue: mockJwtService },
        { provide: GoogleIdentityService, useValue: mockGoogle },
        { provide: ConfigService, useValue: { get: (k: string) => env[k] } },
      ],
    }).compile();
    return module.get<AuthService>(AuthService);
  };

  beforeEach(async () => {
    env = {};
    mockGoogle.enabled = false;
    mockGoogle.clientId = undefined;
    service = await build();
  });

  describe('with Google sign-in set up', () => {
    beforeEach(async () => {
      mockGoogle.enabled = true;
      mockGoogle.clientId = 'cid.apps.googleusercontent.com';
      mockJwtService.signAsync.mockResolvedValue('jwt');
      service = await build();
    });

    it('turns username sign-in off and says so in the config', async () => {
      expect(service.config()).toEqual({
        googleClientId: 'cid.apps.googleusercontent.com',
        usernameLogin: false,
      });
      await expect(service.login({ username: 'alice' })).rejects.toThrow(
        'Sign in with Google.',
      );
      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('keeps username sign-in when turned on, but never for a Google account', async () => {
      env.AUTH_USERNAME_LOGIN = 'true';
      service = await build();
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 1n,
        username: 'alice',
        googleSub: 'g-1',
      });
      await expect(service.login({ username: 'alice' })).rejects.toThrow(
        'Sign in with Google.',
      );
    });

    it('signs in the account tied to the Google id', async () => {
      mockGoogle.verify.mockResolvedValue({ sub: 'g-1', email: 'a@x.com' });
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 5n,
        username: 'a',
        googleSub: 'g-1',
        email: 'a@x.com',
      });
      const result = await service.loginWithGoogle('token');
      expect(mockGoogle.verify).toHaveBeenCalledWith('token');
      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
        where: { googleSub: 'g-1' },
      });
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
      expect(result).toEqual({
        accessToken: 'jwt',
        user: { id: '5', username: 'a' },
      });
    });

    it('creates a new account and never takes over a username', async () => {
      mockGoogle.verify.mockResolvedValue({ sub: 'g-2', email: 'sam@x.com' });
      mockPrisma.user.findUnique
        .mockResolvedValueOnce(null) // no account for this Google id
        .mockResolvedValueOnce({ id: 1n }) // "sam" is taken
        .mockResolvedValueOnce(null); // "sam-xxxxxx" is free
      mockPrisma.user.create.mockImplementation(
        (args: { data: { username: string } }) =>
          Promise.resolve({ id: 9n, ...args.data }),
      );
      const result = await service.loginWithGoogle('token');
      const data = (
        mockPrisma.user.create.mock.calls[0] as [
          { data: { username: string; googleSub: string; email: string } },
        ]
      )[0].data;
      expect(data.username).toMatch(/^sam-[0-9a-f]{6}$/);
      expect(data).toMatchObject({ googleSub: 'g-2', email: 'sam@x.com' });
      expect(result.user.id).toBe('9');
    });

    it('rejects a token Google does not vouch for', async () => {
      mockGoogle.verify.mockRejectedValue(
        new UnauthorizedException('Google sign-in failed. Try again.'),
      );
      await expect(service.loginWithGoogle('forged')).rejects.toThrow(
        'Google sign-in failed',
      );
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
    });
  });

  it('makes usernames from a Google profile', () => {
    expect(usernameBase('Sam.Lee+x@gmail.com')).toBe('sam.lee-x');
    expect(usernameBase(undefined, '이 정혁')).toBe('user');
    expect(usernameBase(undefined, 'Jung Lee')).toBe('jung-lee');
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should login existing user and return token and user', async () => {
    const dto: LoginDto = { username: 'alice' };
    const user = { id: 42n, username: 'alice' };
    mockPrisma.user.findUnique.mockResolvedValue(user);
    mockJwtService.signAsync.mockResolvedValue('jwt-token');

    const result = await service.login(dto);

    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
      where: { username: 'alice' },
    });
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
    expect(mockJwtService.signAsync).toHaveBeenCalledWith({
      sub: '42',
      username: 'alice',
      typ: JWT_CLAIM_TYP_USER,
    });
    expect(result).toEqual({
      accessToken: 'jwt-token',
      user: { id: '42', username: 'alice' },
    });
  });

  it('should create user when missing then return token and user', async () => {
    const dto: LoginDto = { username: 'bob' };
    const created = { id: 7n, username: 'bob' };
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.user.create.mockResolvedValue(created);
    mockJwtService.signAsync.mockResolvedValue('new-jwt');

    const result = await service.login(dto);

    expect(mockPrisma.user.create).toHaveBeenCalledWith({
      data: { username: 'bob' },
    });
    expect(mockJwtService.signAsync).toHaveBeenCalledWith({
      sub: '7',
      username: 'bob',
      typ: JWT_CLAIM_TYP_USER,
    });
    expect(result).toEqual({
      accessToken: 'new-jwt',
      user: { id: '7', username: 'bob' },
    });
  });

  it('should create guest session and return guest token', async () => {
    type GuestSessionCreateArgs = { data: { id: string } };
    mockPrisma.guestSession.create.mockImplementation(
      (args: GuestSessionCreateArgs) => Promise.resolve({ id: args.data.id }),
    );
    mockJwtService.signAsync.mockResolvedValue('guest-jwt');

    const result = await service.createGuestSession();

    const calls = mockPrisma.guestSession.create.mock.calls as unknown as [
      GuestSessionCreateArgs,
    ][];
    const createArg = calls[0][0];
    const createdId = createArg.data.id;
    expect(createdId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(result.guestSessionId).toBe(createdId);
    expect(mockJwtService.signAsync).toHaveBeenCalledWith({
      sub: createdId,
      typ: JWT_CLAIM_TYP_GUEST,
    });
    expect(result.accessToken).toBe('guest-jwt');
  });

  it('should merge guest data into member user', async () => {
    const txMocks = {
      guestSession: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'g1',
          mergedAt: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      chatroom: {
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      memory: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      userDevice: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      connectorConnection: {
        findMany: jest.fn().mockResolvedValue([{ connectorId: 'github' }]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    mockPrisma.$transaction.mockImplementation(
      async (fn: (tx: typeof txMocks) => Promise<unknown>) => fn(txMocks),
    );
    mockJwtService.verifyAsync.mockResolvedValue({
      sub: 'g1',
      typ: JWT_CLAIM_TYP_GUEST,
    });

    const result = await service.mergeGuestIntoUser(
      { mode: 'user', userId: '99' },
      'guest-raw-token',
    );

    expect(mockJwtService.verifyAsync).toHaveBeenCalled();
    expect(txMocks.chatroom.updateMany).toHaveBeenCalledWith({
      where: { guestSessionId: 'g1' },
      data: { userId: 99n, guestSessionId: null },
    });
    expect(txMocks.memory.updateMany).toHaveBeenCalledWith({
      where: { guestSessionId: 'g1' },
      data: { userId: 99n, guestSessionId: null },
    });
    expect(txMocks.userDevice.updateMany).toHaveBeenCalledWith({
      where: { guestSessionId: 'g1' },
      data: { userId: 99n, guestSessionId: null },
    });
    expect(txMocks.connectorConnection.deleteMany).toHaveBeenCalledWith({
      where: { guestSessionId: 'g1', connectorId: { in: ['github'] } },
    });
    expect(txMocks.connectorConnection.updateMany).toHaveBeenCalledWith({
      where: { guestSessionId: 'g1' },
      data: { userId: 99n, guestSessionId: null },
    });
    expect(result).toEqual({ success: true });
  });
});
