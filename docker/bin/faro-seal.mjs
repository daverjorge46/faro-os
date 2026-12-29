#!/usr/bin/env node
/**
 * faro-seal: encrypts and decrypts Faro's backup copies (the Google Drive copy), as a stream.
 *
 *   faro-seal.mjs seal <key file>            < plain  > sealed
 *   faro-seal.mjs open <key file | code>     < sealed > plain
 *
 * Format: "FAROBK1\n" (8 bytes), a 12-byte nonce, the AES-256-GCM ciphertext, its 16-byte tag.
 * The key is 32 random bytes: on the Faro in a file (hex), for the owner as a recovery code
 * (base32, groups of four, as Settings shows it). With the code alone, on any computer with
 * Node.js, the copy opens: `node faro-seal.mjs open ABCD-EFGH-... < copy.faro > copy.tar.gz`.
 * No dependencies, so it can be copied anywhere and read in one sitting.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MAGIC = Buffer.from('FAROBK1\n');
const NONCE = 12;
const TAG = 16;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1: easy to read back from paper

/** 32 bytes as the recovery code: base32 in groups of four (ABCD-EFGH-…). */
export function codeOf(key) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of key) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g).join('-');
}

/** The recovery code back to the 32-byte key (spaces, dashes and case do not matter). */
export function keyOfCode(code) {
  const clean = String(code).toUpperCase().replace(/[\s-]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('That is not a recovery code');
    value = ((value << 5) | i) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (bytes.length !== 32) throw new Error('That recovery code is incomplete');
  return Buffer.from(bytes);
}

export function readKey(arg) {
  if (fs.existsSync(arg)) {
    const hex = fs.readFileSync(arg, 'utf8').trim();
    if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('The key file does not hold a key');
    return Buffer.from(hex, 'hex');
  }
  return keyOfCode(arg);
}

/** Encrypts a stream into another. */
export async function seal(key, input, output) {
  const nonce = randomBytes(NONCE);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  await write(output, Buffer.concat([MAGIC, nonce]));
  for await (const chunk of input) await write(output, cipher.update(chunk));
  await write(output, cipher.final());
  await write(output, cipher.getAuthTag());
}

/** Decrypts; fails (and says so) when the key is wrong or the copy was changed or cut. */
export async function open(key, input, output) {
  let head = Buffer.alloc(0);
  let decipher = null;
  let tail = Buffer.alloc(0);
  for await (const chunk of input) {
    let data = chunk;
    if (!decipher) {
      head = Buffer.concat([head, data]);
      if (head.length < MAGIC.length + NONCE) continue;
      if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('This is not a Faro copy');
      decipher = createDecipheriv('aes-256-gcm', key, head.subarray(MAGIC.length, MAGIC.length + NONCE));
      data = head.subarray(MAGIC.length + NONCE);
    }
    // The last 16 bytes are the tag: always hold them back.
    tail = Buffer.concat([tail, data]);
    if (tail.length > TAG) {
      await write(output, decipher.update(tail.subarray(0, tail.length - TAG)));
      tail = tail.subarray(tail.length - TAG);
    }
  }
  if (!decipher || tail.length !== TAG) throw new Error('This copy is incomplete');
  decipher.setAuthTag(tail);
  try {
    await write(output, decipher.final());
  } catch {
    throw new Error('Wrong recovery code, or the copy was changed');
  }
}

function write(stream, data) {
  return new Promise((resolve, reject) => {
    if (!data.length) return resolve();
    stream.write(data, (error) => (error ? reject(error) : resolve()));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [verb, keyArg] = process.argv.slice(2);
  if (!['seal', 'open'].includes(verb) || !keyArg) {
    process.stderr.write('usage: faro-seal.mjs seal <key file> | open <key file or recovery code>  (stdin to stdout)\n');
    process.exit(2);
  }
  try {
    const key = readKey(keyArg);
    await (verb === 'seal' ? seal : open)(key, process.stdin, process.stdout);
  } catch (error) {
    process.stderr.write(`faro-seal: ${error instanceof Error ? error.message : error}\n`);
    process.exit(1);
  }
}
