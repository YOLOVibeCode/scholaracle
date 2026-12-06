import { randomBytes } from 'node:crypto';
import { SHORT_LINK_CODE_ALPHABET, SHORT_LINK_CODE_LENGTH } from '@scholaracle/contracts';

/**
 * The largest multiple of the alphabet size that fits in a byte (62 × 4 = 248). Bytes at or
 * above it are thrown away, so every character is equally likely (no modulo bias).
 */
const UNBIASED_LIMIT = 256 - (256 % SHORT_LINK_CODE_ALPHABET.length);

/**
 * A new short-link code: SHORT_LINK_CODE_LENGTH characters from the base62 alphabet, drawn
 * from the operating system's cryptographic random source (62^10 ≈ 8 × 10^17 codes).
 */
export function generateShortLinkCode(random: (size: number) => Buffer = randomBytes): string {
  let code = '';
  while (code.length < SHORT_LINK_CODE_LENGTH) {
    for (const byte of random(SHORT_LINK_CODE_LENGTH * 2)) {
      if (byte < UNBIASED_LIMIT && code.length < SHORT_LINK_CODE_LENGTH) {
        code += SHORT_LINK_CODE_ALPHABET[byte % SHORT_LINK_CODE_ALPHABET.length];
      }
    }
  }
  return code;
}
