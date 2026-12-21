import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { PasswordHasher } from '../../application/ports/auth.port.js';

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;
const SALT_BYTES = 16;

/**
 * Password hasher built on Node's standard crypto.scrypt (zero native C++ deps).
 * Stored format: "<saltHex>:<hashHex>".
 * Uses timingSafeEqual during verification to prevent timing side-channel leaks.
 */
export class ScryptPasswordHasher implements PasswordHasher {
  async hash(plainPassword: string): Promise<string> {
    const salt = randomBytes(SALT_BYTES).toString('hex');
    const derived = (await scrypt(plainPassword, salt, KEY_LENGTH)) as Buffer;
    return `${salt}:${derived.toString('hex')}`;
  }

  async verify(plainPassword: string, storedHash: string): Promise<boolean> {
    const parts = storedHash.split(':');
    const salt = parts[0];
    const hashHex = parts[1];
    if (!salt || !hashHex || parts.length !== 2) {
      return false;
    }

    const expected = Buffer.from(hashHex, 'hex');
    const actual = (await scrypt(plainPassword, salt, expected.length)) as Buffer;
    if (expected.length !== actual.length) {
      return false;
    }

    return timingSafeEqual(expected, actual);
  }
}
