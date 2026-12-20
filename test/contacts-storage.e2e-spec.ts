import {randomUUID} from 'node:crypto';
import {ContactCryptoService} from '../src/spaces/contact-crypto.service';
import {SpacesService} from '../src/spaces/spaces.service';
import {PrismaService} from '../src/prisma/prisma.service';
import {SecretCipherService} from '../src/auth/secret-cipher.service';

describe('Contact storage (e2e)', () => {
  const originalKey = process.env.CONTACT_MASTER_KEY_V1;
  const prisma = new PrismaService();
  let helperId: string;
  let spaceId: string;
  let spacesService: SpacesService;

  beforeAll(async () => {
    process.env.CONTACT_MASTER_KEY_V1 = Buffer.alloc(32, 9).toString('base64');
    await prisma.$connect();

    const helper = await prisma.helper.create({
      data: {
        email: `${randomUUID()}@contact-storage.test`,
        passwordHash: 'not-used-by-this-test',
      },
      select: {id: true},
    });
    helperId = helper.id;

    const space = await prisma.space.create({
      data: {
        pseudonym: `contact-storage-${randomUUID()}`,
        memberships: {create: {helperId}},
      },
      select: {id: true},
    });
    spaceId = space.id;
    spacesService = new SpacesService(
      prisma,
      {} as SecretCipherService,
      new ContactCryptoService(),
    );
  });

  afterAll(async () => {
    if (spaceId) {
      await prisma.space.deleteMany({where: {id: spaceId}});
    }
    if (helperId) {
      await prisma.helper.deleteMany({where: {id: helperId}});
    }
    await prisma.$disconnect();

    if (originalKey === undefined) {
      delete process.env.CONTACT_MASTER_KEY_V1;
    } else {
      process.env.CONTACT_MASTER_KEY_V1 = originalKey;
    }
  });

  it('persists no plaintext phone and only returns the public contact shape', async () => {
    const phone = '+33612345678';
    const response = await spacesService.createContactForHelper(
      helperId,
      spaceId,
      {libelle: 'Contact de test', numero: phone},
    );
    if (!response) {
      throw new Error('Expected the space member to create a contact.');
    }
    const stored = await prisma.contact.findUniqueOrThrow({
      where: {id: response.id},
    });

    expect(JSON.stringify(stored)).not.toContain(phone);
    expect(stored.phoneEncrypted).not.toBe(phone);
    expect(stored.phoneHmac).not.toBe(phone);
    expect(stored.hmacKeyVersion).toBe('v1');
    expect(response).toEqual({
      id: stored.id,
      libelle: 'Contact de test',
      numero: phone,
      niveau_confiance: 'en_validation',
    });
  });
});
