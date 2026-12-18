import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

/**
 * Encryption at rest for the tokens of a cTrader account saved in the app (AES-256-GCM).
 *
 * The key is derived from API_KEY, the one secret every installation already has: it is required at
 * start-up, at least 32 characters, and never the placeholder (config/env.validation.ts). No new
 * environment variable is needed for it. The price: when API_KEY is replaced, the saved tokens can
 * no longer be read and have to be entered again (the account then says so; nothing is guessed).
 *
 * A sealed value is bound to its record and field (`bind`), so a value copied onto another account
 * or into the other field does not open.
 */
const VERSION = 'v1';
const KEY_INFO = 'ztrader/ctrader-accounts/tokens/v1';
const KEY_SALT = 'ztrader/ctrader-accounts';
const IV_BYTES = 12;

/** a sealed value that cannot be opened: wrong key (API_KEY changed), another record, or damaged */
export class SecretUnreadable extends Error {
    override readonly name = 'SecretUnreadable';
}

export function deriveAccountKey(serverSecret: string): Buffer {
    if (typeof serverSecret !== 'string' || serverSecret.length < 32) {
        throw new Error('API_KEY is missing or too short to protect the saved cTrader tokens');
    }
    return Buffer.from(hkdfSync('sha256', serverSecret, KEY_SALT, KEY_INFO, 32));
}

export function sealSecret(plain: string, key: Buffer, bind: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(bind, 'utf8'));
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return [VERSION, iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join(':');
}

export function openSecret(sealed: string, key: Buffer, bind: string): string {
    const [version, iv, tag, body] = String(sealed ?? '').split(':');
    if (version !== VERSION || !iv || !tag || body === undefined) throw new SecretUnreadable('not a sealed value');
    try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
        decipher.setAAD(Buffer.from(bind, 'utf8'));
        decipher.setAuthTag(Buffer.from(tag, 'base64'));
        return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8');
    } catch {
        // the cause is not passed on: it says nothing useful and must never carry key material
        throw new SecretUnreadable('the sealed value does not open with this key');
    }
}
