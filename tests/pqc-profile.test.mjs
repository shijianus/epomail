import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as pgp from 'openpgp';
import { createPqcProfile, PQC_LIMITS, PQC_PROFILE } from '../scripts/lib/pqc-profile.mjs';

const a = createPqcProfile(pgp), b = createPqcProfile(pgp);
const passwordA = randomBytes(32).toString('base64url'), passwordB = randomBytes(32).toString('base64url');
const bytes = new TextEncoder().encode('From: alice@example.invalid\r\nTo: bob@example.invalid\r\nSubject: 合成测试 / café\r\n\r\nE0 only\0\u00ff');
let alice, bob, handleA, handleB, ciphertext;
const code = expected => error => error?.code === expected && error.message === expected;

before(async () => {
  alice = await a.generate(passwordA); bob = await b.generate(passwordB);
  handleA = await a.restore(alice.backup, passwordA, alice.fingerprint);
  handleB = await b.restore(bob.backup, passwordB, bob.fingerprint);
  ciphertext = await a.encrypt(bytes, handleA, bob.publicCertificate, bob.fingerprint);
});
after(() => {
  a.lock(handleA); b.lock(handleB);
  for (const value of [alice?.backup, bob?.backup, ciphertext, bytes]) value?.fill(0);
});

test('E0 pins the maintained implementation and never mutates global crypto options', () => {
  assert.throws(() => createPqcProfile({}), code('UNSUPPORTED_IMPLEMENTATION'));
  assert.equal(pgp.config.v6Keys, false);
  assert.equal(pgp.config.s2kType, pgp.enums.s2k.iterated);
  assert.equal(alice.profile, PQC_PROFILE);
});

test('generated v6 certificate uses algorithm 30/35 and every private packet has Argon2id plus AES-256-GCM', async () => {
  const inspected = await a.inspectCertificate(alice.publicCertificate, alice.fingerprint);
  assert.deepEqual(inspected, { profile: PQC_PROFILE, fingerprint: alice.fingerprint, primaryAlgorithm: 30, encryptionAlgorithm: 35, version: 6 });
  const key = await pgp.readPrivateKey({ binaryKey: alice.backup });
  assert.equal(key.isDecrypted(), false);
  for (const { keyPacket: p } of key.getKeys()) {
    assert.equal(p.version, 6); assert.equal(p.s2kUsage, 253);
    assert.equal(p.symmetric, 9); assert.equal(p.aead, 3);
    assert.equal(p.s2k.type, 'argon2'); assert.equal(p.s2k.encodedM, 16);
  }
  assert.equal(Object.keys(handleA).join(','), 'fingerprint');
  assert.equal(JSON.stringify(handleA).includes('private'), false);
});

test('one signed ciphertext is readable by both peers and a freshly restored isolated client', async () => {
  for (const [client, handle] of [[a, handleA], [b, handleB]]) {
    const result = await client.decrypt(ciphertext, handle, alice.publicCertificate, alice.fingerprint);
    assert.deepEqual(result.bytes, bytes); assert.equal(result.signerFingerprint, alice.fingerprint);
  }
  const recovered = createPqcProfile(pgp);
  const handle = await recovered.restore(bob.backup, passwordB, bob.fingerprint);
  try { assert.deepEqual((await recovered.decrypt(ciphertext, handle, alice.publicCertificate, alice.fingerprint)).bytes, bytes); }
  finally { recovered.lock(handle); }
  const message = await pgp.readMessage({ binaryMessage: ciphertext });
  assert.deepEqual(Array.from(message.packets, p => [p.constructor.tag, p.version]), [[1, 6], [1, 6], [18, 2]]);
  assert.equal(message.packets[2].cipherAlgorithm, 9); assert.equal(message.packets[2].aeadAlgorithm, 3);
});

test('backup restoration checks the full fingerprint, passphrase and protected export format', async () => {
  await assert.rejects(a.restore(alice.backup, passwordA, bob.fingerprint), code('FINGERPRINT_MISMATCH'));
  await assert.rejects(a.restore(alice.backup, passwordB, alice.fingerprint), code('BACKUP_RESTORE_FAILED'));
  const unlocked = await pgp.decryptKey({ privateKey: await pgp.readPrivateKey({ binaryKey: alice.backup }), passphrase: passwordA });
  await assert.rejects(a.restore(unlocked.write(), passwordA, alice.fingerprint), code('UNPROTECTED_BACKUP'));
  await assert.rejects(a.generate('short'), code('INVALID_PASSPHRASE'));
});

test('detached mailbox challenges require a complete composite signature and the pinned signer', async () => {
  const challenge = randomBytes(32);
  const signature = await a.sign(challenge, handleA);
  assert.equal(await b.verify(challenge, signature, alice.publicCertificate, alice.fingerprint), true);
  await assert.rejects(b.verify(challenge, signature, bob.publicCertificate, bob.fingerprint), code('SIGNATURE_INVALID'));
  const altered = challenge.slice(); altered[0] ^= 1;
  await assert.rejects(b.verify(altered, signature, alice.publicCertificate, alice.fingerprint), code('SIGNATURE_INVALID'));
});

test('a corrupt or truncated package never releases plaintext, nor does an unrelated signer verify', async () => {
  const altered = ciphertext.slice(); altered[altered.length - 1] ^= 1;
  const trailing = (await pgp.createMessage({ binary: bytes })).write();
  const appended = new Uint8Array(ciphertext.length + trailing.length);
  appended.set(ciphertext); appended.set(trailing, ciphertext.length);
  for (const input of [altered, ciphertext.slice(0, -17), appended]) {
    await assert.rejects(b.decrypt(input, handleB, alice.publicCertificate, alice.fingerprint), code('DECRYPT_OR_VERIFY_FAILED'));
  }
  await assert.rejects(b.decrypt(ciphertext, handleB, bob.publicCertificate, bob.fingerprint), code('DECRYPT_OR_VERIFY_FAILED'));
});

test('traditional keys, private certificates, wrong fingerprints and self recipients fail closed', async () => {
  const traditional = await pgp.generateKey({ type: 'curve25519', format: 'object', config: { v6Keys: true } });
  await assert.rejects(a.encrypt(bytes, handleA, traditional.publicKey.write(), traditional.publicKey.getFingerprint()), code('UNSUPPORTED_CERTIFICATE'));
  await assert.rejects(a.inspectCertificate(alice.backup, alice.fingerprint), code('INVALID_CERTIFICATE'));
  await assert.rejects(a.encrypt(bytes, handleA, bob.publicCertificate, alice.fingerprint), code('FINGERPRINT_MISMATCH'));
  await assert.rejects(a.encrypt(bytes, handleA, alice.publicCertificate, alice.fingerprint), code('SELF_RECIPIENT'));
});

test('unsigned or compressed library messages are outside the fixed profile', async () => {
  const sender = await pgp.decryptKey({ privateKey: await pgp.readPrivateKey({ binaryKey: alice.backup }), passphrase: passwordA });
  const recipient = await pgp.readKey({ binaryKey: bob.publicCertificate });
  const options = { v6Keys: true, aeadProtect: true, preferredSymmetricAlgorithm: 9, preferredAEADAlgorithm: 3 };
  for (const compressed of [false, true]) {
    const input = await pgp.encrypt({ message: await pgp.createMessage({ binary: bytes, filename: '' }),
      encryptionKeys: [sender.toPublic(), recipient], ...(compressed ? { signingKeys: sender } : {}),
      format: 'binary', config: { ...options, preferredCompressionAlgorithm: compressed ? 2 : 0 } });
    await assert.rejects(b.decrypt(input, handleB, alice.publicCertificate, alice.fingerprint), code('UNSUPPORTED_MESSAGE'));
  }
});

test('revoked and expired certificates cannot become new recipients', async () => {
  const publicKey = await pgp.readKey({ binaryKey: bob.publicCertificate });
  const revoked = await pgp.revokeKey({ key: publicKey, revocationCertificate: bob.revocationCertificate, format: 'object' });
  await assert.rejects(a.encrypt(bytes, handleA, revoked.publicKey.write(), bob.fingerprint), code('INVALID_CERTIFICATE'));
  const old = await pgp.generateKey({ type: 'pqc', date: new Date(Date.now() - 86400000), keyExpirationTime: 60,
    format: 'object', config: { v6Keys: true, aeadProtect: true, preferredAEADAlgorithm: 3 } });
  await assert.rejects(a.inspectCertificate(old.publicKey.write(), old.publicKey.getFingerprint()), code('INVALID_CERTIFICATE'));
});

test('oversized, missing and malformed inputs are bounded before expensive operations', async () => {
  await assert.rejects(a.encrypt(new Uint8Array(PQC_LIMITS.message + 1), handleA, bob.publicCertificate, bob.fingerprint), code('INVALID_BYTES'));
  await assert.rejects(a.restore(new Uint8Array(PQC_LIMITS.backup + 1), passwordA, alice.fingerprint), code('INVALID_BYTES'));
  await assert.rejects(a.inspectCertificate(new Uint8Array([0]), alice.fingerprint), code('INVALID_CERTIFICATE'));
});

test('locking invalidates handles, including attempts to reuse them in another client', async () => {
  const fresh = await a.restore(alice.backup, passwordA, alice.fingerprint);
  await assert.rejects(b.sign(bytes, fresh), code('KEY_LOCKED'));
  assert.equal(a.lock(fresh), true); assert.equal(a.lock(fresh), false);
  await assert.rejects(a.sign(bytes, fresh), code('KEY_LOCKED'));
});

test('RFC 9980 Appendix A.3.2/A.3.4 public certificate and detached signature verify offline', async () => {
  const vector = JSON.parse(readFileSync(new URL('./fixtures/pqc/rfc9980-a3-public.json', import.meta.url)));
  const key = await pgp.readKey({ armoredKey: vector.publicKey });
  assert.equal(key.getFingerprint(), vector.fingerprint);
  const signature = await pgp.readSignature({ armoredSignature: vector.signature });
  const input = new TextEncoder().encode(vector.plaintext);
  assert.equal(key.keyPacket.version, 6); assert.equal(key.keyPacket.algorithm, 30);
  assert.equal(key.subkeys[0].keyPacket.algorithm, 35);
  // The RFC certificate's AEAD preferences differ from the product's GCM-only
  // profile. Check the applicable official signature with the library itself;
  // do not relax profile negotiation to make an unrelated suite pass.
  await key.verifyPrimaryKey();
  const result = await pgp.verify({ message: await pgp.createMessage({ binary: input }), signature,
    verificationKeys: key, format: 'binary' });
  assert.equal(result.signatures.length, 1); await result.signatures[0].verified;
  assert.equal(signature.packets[0].version, 6); assert.equal(signature.packets[0].publicKeyAlgorithm, 30);
});
