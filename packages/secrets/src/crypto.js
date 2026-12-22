'use strict';

const crypto = require('node:crypto');

// Envelope: [1-byte format version][12-byte IV][16-byte auth tag][ciphertext]
const FORMAT_VERSION = 0x01;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Validates and decodes the base64 master key. Must be exactly 32 bytes (AES-256).
 * Errors never include the key material.
 * @param {string} base64Key
 * @returns {Buffer}
 */
function loadMasterKey(base64Key) {
  if (!base64Key || base64Key === 'REPLACE_ME') {
    throw new Error('SECRETS_MASTER_KEY is not configured');
  }
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== 32) {
    throw new Error('SECRETS_MASTER_KEY must decode to exactly 32 bytes');
  }
  return key;
}

/**
 * Encrypts one environment value. The associated data binds the ciphertext to a
 * specific deployment and key, so a value cannot be copied to another slot.
 * @param {string} plaintext
 * @param {Buffer} key 32-byte master key
 * @param {string} associatedData for example `${deploymentId}:${envKey}`
 * @returns {Buffer}
 */
function encryptValue(plaintext, key, associatedData) {
  if (typeof plaintext !== 'string') throw new TypeError('plaintext must be a string');
  if (!associatedData) throw new Error('associatedData is required');
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(associatedData, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([FORMAT_VERSION]), iv, cipher.getAuthTag(), body]);
}

/**
 * Decrypts and verifies a value. Throws if the data, the key or the associated data differ.
 * @param {Buffer} envelope
 * @param {Buffer} key
 * @param {string} associatedData
 * @returns {string}
 */
function decryptValue(envelope, key, associatedData) {
  if (!Buffer.isBuffer(envelope) || envelope.length < 1 + IV_BYTES + TAG_BYTES) {
    throw new Error('ciphertext envelope is malformed');
  }
  if (envelope[0] !== FORMAT_VERSION) throw new Error('unsupported ciphertext format');
  const iv = envelope.subarray(1, 1 + IV_BYTES);
  const tag = envelope.subarray(1 + IV_BYTES, 1 + IV_BYTES + TAG_BYTES);
  const body = envelope.subarray(1 + IV_BYTES + TAG_BYTES);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(associatedData, 'utf8'));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    // Do not reveal which check failed.
    throw new Error('ciphertext failed verification');
  }
}

/**
 * Display form for an environment value. Secrets are never partially shown.
 * @param {string} value
 * @param {boolean} isSecret
 */
function maskValue(value, isSecret) {
  if (isSecret) return '••••••••';
  if (value.length <= 4) return '••••';
  return value.length > 40 ? `${value.slice(0, 36)}…` : value;
}

module.exports = { loadMasterKey, encryptValue, decryptValue, maskValue, FORMAT_VERSION };
