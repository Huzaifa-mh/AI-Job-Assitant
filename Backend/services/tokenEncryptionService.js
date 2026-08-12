const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';

// Derives a 32-byte key from TOKEN_ENCRYPTION_KEY (accepts a 64-char hex string or any
// passphrase — hashed with SHA-256 either way so the cipher always gets exactly 32 bytes).
const getKey = () => {
  const secret = process.env.TOKEN_ENCRYPTION_KEY;
  if (!secret) throw new Error('TOKEN_ENCRYPTION_KEY is not set — cannot encrypt/decrypt OAuth tokens.');
  return crypto.createHash('sha256').update(secret).digest();
};

// Encrypts a string into `iv:authTag:ciphertext` (all base64) for storage in a single
// NVARCHAR column. Returns null for null/undefined input so optional tokens (e.g. a
// missing refresh_token on re-consent) don't get coerced into an encrypted empty string.
const encrypt = (plainText) => {
  if (plainText == null) return null;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [iv.toString('base64'), authTag.toString('base64'), ciphertext.toString('base64')].join(':');
};

const decrypt = (stored) => {
  if (stored == null) return null;

  const [ivB64, authTagB64, ciphertextB64] = stored.split(':');
  if (!ivB64 || !authTagB64 || !ciphertextB64) {
    throw new Error('Malformed encrypted token value.');
  }

  const decipher = crypto.createDecipheriv(ALGORITHM, getKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(authTagB64, 'base64'));

  const plainText = Buffer.concat([
    decipher.update(Buffer.from(ciphertextB64, 'base64')),
    decipher.final(),
  ]);

  return plainText.toString('utf8');
};

module.exports = { encrypt, decrypt };
