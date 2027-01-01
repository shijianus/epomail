// Isolated E0 feasibility adapter. This module is not imported by the mail UI or
// the production Worker. All OpenPGP operations belong to the pinned library.
export const PQC_PROFILE = 'epm-openpgp-pq-v1';
export const PQC_LIMITS = Object.freeze({ certificate: 65536, backup: 131072, message: 8 * 1024 * 1024 });

export class PqcProfileError extends Error {
  constructor(code) { super(code); this.name = 'PqcProfileError'; this.code = code; }
}
const fail = code => { throw new PqcProfileError(code); };
const fingerprint = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
function boundedBytes(value, limit) {
  if (!(value instanceof Uint8Array) || !value.byteLength || value.byteLength > limit) fail('INVALID_BYTES');
  return value;
}
function passphrase(value) {
  if (typeof value !== 'string' || value.length < 16 || value.length > 1024) fail('INVALID_PASSPHRASE');
}

export function createPqcProfile(pgp) {
  if (pgp?.config?.versionString !== 'OpenPGP.js 6.4.0' || pgp.enums?.publicKey?.mldsa65Ed25519 !== 30
    || pgp.enums?.publicKey?.mlkem768X25519 !== 35) fail('UNSUPPORTED_IMPLEMENTATION');
  const unlocked = new WeakMap();
  // Per-call options: never change OpenPGP.js global configuration. These S2K
  // parameters are an E0 test budget, pending actual mobile and security review.
  const config = () => ({
    v6Keys: true, aeadProtect: true,
    preferredHashAlgorithm: pgp.enums.hash.sha512,
    preferredSymmetricAlgorithm: pgp.enums.symmetric.aes256,
    preferredAEADAlgorithm: pgp.enums.aead.gcm,
    preferredCompressionAlgorithm: pgp.enums.compression.uncompressed,
    s2kType: pgp.enums.s2k.argon2,
    s2kArgon2Params: { passes: 3, parallelism: 1, memoryExponent: 16 },
    maxArgon2MemoryExponent: 16,
    allowUnauthenticatedMessages: false, allowUnauthenticatedStream: false,
    ignoreUnsupportedPackets: false, ignoreMalformedPackets: false,
    enforceGrammar: true, maxDecompressedMessageSize: PQC_LIMITS.message,
    showVersion: false, showComment: false
  });
  async function guarded(code, operation) {
    try { return await operation(); }
    catch (error) { if (error instanceof PqcProfileError) throw error; fail(code); }
  }
  async function certificate(key, expected) {
    if (!fingerprint(expected) || key.getFingerprint() !== expected) fail('FINGERPRINT_MISMATCH');
    if (key.keyPacket.version !== 6 || key.keyPacket.algorithm !== 30 || key.subkeys.length !== 1
      || key.subkeys[0].keyPacket.version !== 6 || key.subkeys[0].keyPacket.algorithm !== 35) fail('UNSUPPORTED_CERTIFICATE');
    const options = { ...pgp.config, ...config() };
    const now = new Date();
    await key.verifyPrimaryKey(now, undefined, options);
    await key.getSigningKey(undefined, now, undefined, options);
    const encryption = await key.getEncryptionKey(undefined, now, undefined, options);
    if (encryption.getFingerprint() !== key.subkeys[0].getFingerprint()) fail('UNSUPPORTED_CERTIFICATE');
    await key.subkeys[0].verify(now, options);
    // In v6 the authenticated direct-key signature, rather than a User ID's
    // certification, carries preferences. Let the library validate that sig.
    const self = await key.getPrimarySelfSignature(now, undefined, options);
    if (!self.preferredCipherSuites?.some(([cipher, aead]) => cipher === 9 && aead === 3)
      || !self.preferredCompressionAlgorithms?.includes(0)) fail('UNSUPPORTED_PREFERENCES');
    return key;
  }
  async function readCertificate(bytes, expected) {
    return guarded('INVALID_CERTIFICATE', async () => {
      boundedBytes(bytes, PQC_LIMITS.certificate);
      const keys = await pgp.readKeys({ binaryKeys: bytes, config: config() });
      if (keys.length !== 1 || keys[0].isPrivate()) fail('INVALID_CERTIFICATE');
      return certificate(keys[0], expected);
    });
  }
  function secret(handle) {
    const value = handle && unlocked.get(handle);
    if (!value) fail('KEY_LOCKED');
    return value;
  }
  function protectedBackup(key) {
    if (!key.isPrivate() || key.isDecrypted()) fail('UNPROTECTED_BACKUP');
    for (const part of key.getKeys()) {
      const packet = part.keyPacket;
      if (packet.isDecrypted() || packet.s2kUsage !== 253 || packet.symmetric !== 9 || packet.aead !== 3
        || packet.s2k?.type !== 'argon2' || packet.s2k.t !== 3
        || packet.s2k.p !== 1 || packet.s2k.encodedM !== 16) fail('UNSUPPORTED_BACKUP');
    }
  }
  function outer(message) {
    const packets = [...message.packets];
    if (packets.length !== 3 || packets.slice(0, 2).some(p => !(p instanceof pgp.PublicKeyEncryptedSessionKeyPacket)
      || p.version !== 6 || p.publicKeyAlgorithm !== 35)
      || !(packets[2] instanceof pgp.SymEncryptedIntegrityProtectedDataPacket)
      || packets[2].version !== 2 || packets[2].cipherAlgorithm !== 9 || packets[2].aeadAlgorithm !== 3) fail('UNSUPPORTED_MESSAGE');
  }
  function signaturePackets(signature) {
    if (signature.packets.length !== 1 || signature.packets[0].version !== 6
      || signature.packets[0].publicKeyAlgorithm !== 30 || signature.packets[0].hashAlgorithm !== 10
      || signature.packets[0].signatureType !== pgp.enums.signature.binary) fail('UNSUPPORTED_SIGNATURE');
  }
  return Object.freeze({
    async generate(backupPassphrase) {
      passphrase(backupPassphrase);
      return guarded('KEY_GENERATION_FAILED', async () => {
        const generated = await pgp.generateKey({ type: 'pqc', passphrase: backupPassphrase,
          keyExpirationTime: 365 * 86400, format: 'object', config: config() });
        protectedBackup(generated.privateKey);
        const publicCertificate = generated.publicKey.write();
        const fp = generated.publicKey.getFingerprint();
        await readCertificate(publicCertificate, fp);
        return { profile: PQC_PROFILE, fingerprint: fp, publicCertificate,
          backup: generated.privateKey.write(), revocationCertificate: generated.revocationCertificate };
      });
    },
    async inspectCertificate(bytes, expected) {
      const key = await readCertificate(bytes, expected);
      return { profile: PQC_PROFILE, fingerprint: key.getFingerprint(), primaryAlgorithm: 30,
        encryptionAlgorithm: 35, version: 6 };
    },
    async restore(backup, backupPassphrase, expected) {
      boundedBytes(backup, PQC_LIMITS.backup); passphrase(backupPassphrase);
      return guarded('BACKUP_RESTORE_FAILED', async () => {
        const keys = await pgp.readPrivateKeys({ binaryKeys: backup, config: config() });
        if (keys.length !== 1) fail('INVALID_BACKUP');
        const encrypted = keys[0];
        // Check the resource ceiling before doing Argon2 work.
        protectedBackup(encrypted);
        await certificate(encrypted.toPublic(), expected);
        const key = await pgp.decryptKey({ privateKey: encrypted, passphrase: backupPassphrase, config: config() });
        const handle = Object.freeze({ fingerprint: expected });
        unlocked.set(handle, key);
        return handle;
      });
    },
    lock(handle) { return unlocked.delete(handle); },
    async sign(bytes, handle) {
      boundedBytes(bytes, PQC_LIMITS.message);
      const signingKeys = secret(handle);
      return guarded('SIGN_FAILED', async () => pgp.sign({ message: await pgp.createMessage({ binary: bytes, filename: '' }),
        signingKeys, detached: true, format: 'binary', config: config() }));
    },
    async verify(bytes, binarySignature, publicCertificate, expected) {
      boundedBytes(bytes, PQC_LIMITS.message); boundedBytes(binarySignature, PQC_LIMITS.certificate);
      const verificationKeys = await readCertificate(publicCertificate, expected);
      return guarded('SIGNATURE_INVALID', async () => {
        const signature = await pgp.readSignature({ binarySignature, config: config() });
        signaturePackets(signature);
        const result = await pgp.verify({ message: await pgp.createMessage({ binary: bytes, filename: '' }),
          signature, verificationKeys, format: 'binary', config: config() });
        if (result.signatures.length !== 1) fail('SIGNATURE_INVALID');
        await result.signatures[0].verified;
        return true;
      });
    },
    async encrypt(bytes, handle, recipientCertificate, recipientFingerprint) {
      boundedBytes(bytes, PQC_LIMITS.message);
      const signingKeys = secret(handle);
      const sender = await certificate(signingKeys.toPublic(), handle.fingerprint);
      const recipient = await readCertificate(recipientCertificate, recipientFingerprint);
      if (handle.fingerprint === recipientFingerprint) fail('SELF_RECIPIENT');
      return guarded('ENCRYPT_FAILED', async () => {
        const ciphertext = await pgp.encrypt({ message: await pgp.createMessage({ binary: bytes, filename: '' }),
          signingKeys, encryptionKeys: [sender, recipient], format: 'binary', config: config() });
        boundedBytes(ciphertext, PQC_LIMITS.message);
        outer(await pgp.readMessage({ binaryMessage: ciphertext, config: config() }));
        return ciphertext;
      });
    },
    async decrypt(ciphertext, handle, senderCertificate, senderFingerprint) {
      boundedBytes(ciphertext, PQC_LIMITS.message);
      const decryptionKeys = secret(handle);
      const verificationKeys = await readCertificate(senderCertificate, senderFingerprint);
      return guarded('DECRYPT_OR_VERIFY_FAILED', async () => {
        const message = await pgp.readMessage({ binaryMessage: ciphertext, config: config() });
        outer(message);
        // Inspect the library's authenticated plaintext packet list so that a
        // compressed or extra-packet message cannot bypass our fixed profile.
        const clear = await message.decrypt([decryptionKeys], undefined, undefined, undefined, { ...pgp.config, ...config() });
        if ([...clear.packets].some(packet => packet instanceof pgp.CompressedDataPacket)
          || !(clear.packets[0] instanceof pgp.OnePassSignaturePacket)
          || !(clear.packets[1] instanceof pgp.LiteralDataPacket)
          || clear.packets[1].format !== pgp.enums.literal.binary || clear.getFilename()) fail('UNSUPPORTED_MESSAGE');
        // The final signature may be lazily parsed. The high-level verifier
        // consumes and authenticates the entire library-managed packet stream.
        const result = await pgp.verify({ message: clear, verificationKeys, expectSigned: true,
          format: 'binary', config: config() });
        if (result.signatures.length !== 1) fail('SIGNATURE_INVALID');
        await result.signatures[0].verified;
        signaturePackets(await result.signatures[0].signature);
        if (message.packets.stream) {
          const reader = message.packets.stream.getReader();
          try { if (!(await reader.read()).done) fail('UNSUPPORTED_MESSAGE'); }
          finally { reader.releaseLock?.(); }
        }
        const bytes = boundedBytes(result.data, PQC_LIMITS.message);
        return { bytes, signerFingerprint: senderFingerprint, profile: PQC_PROFILE };
      });
    }
  });
}
