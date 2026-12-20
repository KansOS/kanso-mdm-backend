import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import {Injectable} from '@nestjs/common';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const ACTIVE_KEY_VERSION = 'v1';

const deriveSpaceKey = (
  masterKey: Buffer,
  spaceId: string,
  version: string,
  purpose: string,
): Buffer =>
  Buffer.from(
    hkdfSync(
      'sha256',
      masterKey,
      Buffer.from(spaceId),
      `contact-${purpose}-${version}`,
      KEY_BYTES,
    ),
  );

@Injectable()
export class ContactCryptoService {
  private readonly masterKeyV1: Buffer;

  constructor() {
    this.masterKeyV1 = Buffer.from(
      process.env.CONTACT_MASTER_KEY_V1 ?? '',
      'base64',
    );
    if (this.masterKeyV1.length !== KEY_BYTES) {
      throw new Error(
        'CONTACT_MASTER_KEY_V1 must be 32 bytes encoded in base64 (openssl rand -base64 32).',
      );
    }
  }

  encryptNumber(spaceId: string, number: string) {
    const encryptionKey = deriveSpaceKey(
      this.masterKeyV1,
      spaceId,
      ACTIVE_KEY_VERSION,
      'encryption',
    );
    const hmacKey = deriveSpaceKey(
      this.masterKeyV1,
      spaceId,
      ACTIVE_KEY_VERSION,
      'hmac',
    );
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
    const ciphertext = Buffer.concat([
      cipher.update(number, 'utf8'),
      cipher.final(),
    ]);

    return {
      phoneEncrypted: [
        ACTIVE_KEY_VERSION,
        iv.toString('base64'),
        cipher.getAuthTag().toString('base64'),
        ciphertext.toString('base64'),
      ].join(':'),
      phoneHmac: createHmac('sha256', hmacKey).update(number).digest('hex'),
      hmacKeyVersion: ACTIVE_KEY_VERSION,
    };
  }

  decryptNumber(
    spaceId: string,
    encryptedNumber: string,
    keyVersion: string,
  ): string {
    const masterKey = this.getMasterKey(keyVersion);
    const [formatVersion, iv, authTag, ciphertext] = encryptedNumber.split(':');
    if (formatVersion !== keyVersion || !iv || !authTag || !ciphertext) {
      throw new Error('Unsupported encrypted contact number format.');
    }

    const encryptionKey = deriveSpaceKey(
      masterKey,
      spaceId,
      keyVersion,
      'encryption',
    );
    const decipher = createDecipheriv(
      'aes-256-gcm',
      encryptionKey,
      Buffer.from(iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(authTag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  }

  private getMasterKey(version: string): Buffer {
    if (version === 'v1') {
      return this.masterKeyV1;
    }
    throw new Error(`Unsupported contact key version: ${version}.`);
  }
}
