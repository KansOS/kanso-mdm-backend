import {randomBytes} from 'node:crypto';
import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {JwtService} from '@nestjs/jwt';
import * as argon2 from 'argon2';
import {Prisma} from '@prisma/client';
import {PrismaService} from '../prisma/prisma.service';
import {LoginDto} from './dto/login.dto';
import {MfaLoginDto} from './dto/mfa-login.dto';
import {MfaRecoveryDto} from './dto/mfa-recovery.dto';
import {SignupDto} from './dto/signup.dto';
import {SessionService} from './session.service';
import {TokenPayload, TokenPurpose} from './token-purpose';
import {TotpService} from './totp.service';
import {Logger} from 'tslog';

const logger = new Logger();
const PRISMA_UNIQUE_CONSTRAINT_ERROR_CODE = 'P2002';
const MFA_TOKEN_TTL_SECONDS = 5 * 60;
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000;

@Injectable()
export class AuthService {
  // Verified against when the email is unknown, so response time doesn't
  // reveal which emails have an account.
  private readonly dummyHash = argon2.hash(randomBytes(16).toString('hex'), {
    type: argon2.argon2id,
  });

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly totpService: TotpService,
    private readonly sessionService: SessionService,
  ) {}

  async login(dto: LoginDto) {
    const helper = await this.prisma.helper.findUnique({
      where: {email: dto.email},
    });

    // Only an existing account has a budget to spend — an unknown email
    // can never succeed anyway, so there's nothing to protect by locking it.
    if (helper) {
      await this.reserveLoginAttempt(helper.id);
    }

    const passwordHash = helper?.passwordHash ?? (await this.dummyHash);
    const isPasswordValid = await argon2.verify(passwordHash, dto.password);

    if (!helper || !isPasswordValid) {
      logger.warn('Failed login attempt: invalid credentials');
      throw new UnauthorizedException('Invalid email or password.');
    }

    await this.prisma.helper.update({
      where: {id: helper.id},
      data: {loginFailedAttempts: 0, loginLockedUntil: null},
    });

    if (helper.totpEnabled) {
      const mfaToken = await this.jwtService.signAsync(
        {sub: helper.id, purpose: TokenPurpose.MFA},
        {expiresIn: MFA_TOKEN_TTL_SECONDS},
      );
      logger.info('MFA challenge issued for helper: ' + helper.id);
      return {mfaRequired: true as const, mfaToken};
    }

    return this.issueTokens(helper.id);
  }

  async loginWithTotp(dto: MfaLoginDto) {
    const helperId = await this.verifyMfaToken(dto.mfaToken);
    await this.totpService.verifyLoginCode(helperId, dto.code);
    return this.issueTokens(helperId);
  }

  async loginWithRecoveryCode(dto: MfaRecoveryDto) {
    const helperId = await this.verifyMfaToken(dto.mfaToken);
    await this.totpService.verifyRecoveryCode(helperId, dto.recoveryCode);
    return this.issueTokens(helperId);
  }

  async getCurrentHelper(helperId: string) {
    const helper = await this.prisma.helper.findUnique({
      where: {id: helperId},
      select: {
        id: true,
        email: true,
        createdAt: true,
      },
    });

    if (!helper) {
      throw new UnauthorizedException('Unknown account.');
    }

    return helper;
  }

  private async issueTokens(helperId: string) {
    const accessToken = await this.jwtService.signAsync({
      sub: helperId,
      purpose: TokenPurpose.ACCESS,
    });
    const sessionToken = await this.sessionService.create(helperId);
    logger.info('Helper logged in: ' + helperId);
    return {accessToken, sessionToken};
  }

  // Every password attempt is counted before it's verified, atomically, so
  // parallel guesses can't get more than MAX_LOGIN_ATTEMPTS through between
  // two resets — same pattern as TotpService.reserveAttempt, but on its own
  // counter: failing your password doesn't spend your TOTP attempts budget.
  private async reserveLoginAttempt(helperId: string) {
    const now = new Date();
    await this.prisma.helper.updateMany({
      where: {id: helperId, loginLockedUntil: {lte: now}},
      data: {loginLockedUntil: null, loginFailedAttempts: 0},
    });

    const {loginFailedAttempts, loginLockedUntil} =
      await this.prisma.helper.update({
        where: {id: helperId},
        data: {loginFailedAttempts: {increment: 1}},
        select: {loginFailedAttempts: true, loginLockedUntil: true},
      });

    if (loginLockedUntil === null && loginFailedAttempts > MAX_LOGIN_ATTEMPTS) {
      await this.prisma.helper.updateMany({
        where: {id: helperId, loginLockedUntil: null},
        data: {loginLockedUntil: new Date(now.getTime() + LOGIN_LOCK_MS)},
      });
      logger.warn(
        'Login locked after too many attempts for helper: ' + helperId,
      );
    }

    if (loginLockedUntil !== null || loginFailedAttempts > MAX_LOGIN_ATTEMPTS) {
      throw new HttpException(
        'Too many attempts. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async verifyMfaToken(mfaToken: string): Promise<string> {
    const payload = await this.jwtService
      .verifyAsync<TokenPayload>(mfaToken, {algorithms: ['HS256']})
      .catch(() => null);
    if (payload?.purpose !== TokenPurpose.MFA) {
      throw new UnauthorizedException('Invalid or expired MFA token.');
    }
    return payload.sub;
  }

  async signup(dto: SignupDto) {
    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
    });

    try {
      const helper = await this.prisma.helper.create({
        data: {
          email: dto.email,
          passwordHash,
        },
        select: {
          id: true,
          email: true,
          createdAt: true,
        },
      });
      logger.info('Creating a new helper with email: ' + dto.email);
      return helper;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === PRISMA_UNIQUE_CONSTRAINT_ERROR_CODE
      ) {
        logger.error(
          'Conflict error while creating a new helper with email: ' + dto.email,
        );
        throw new ConflictException(
          'An account already exists with this email.',
        );
      }

      throw error;
    }
  }
}
