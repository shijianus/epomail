// Independent, test-only producer for the A1 reader in both Node and workerd.
// Keep the literal AAD independent of the Worker's encoder.
export async function protectedAttachment({ userId, accountId, backend, size }) {
	const random = n => crypto.getRandomValues(new Uint8Array(n));
	const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
	const objectRef = crypto.randomUUID(), kid = crypto.randomUUID(), generation = 7;
	const physicalKey = `attachment-objects/v1/${crypto.randomUUID()}`;
	const kekBytes = random(32), iv = random(12);
	const registry = [{ kid: crypto.randomUUID(), kekB64: b64(random(32)) }, { kid, kekB64: b64(kekBytes) }];
	const plaintext = new Uint8Array(size);
	for (let offset = 0; offset < size; offset += 65536) crypto.getRandomValues(plaintext.subarray(offset, offset + 65536));
	const kek = await crypto.subtle.importKey('raw', kekBytes, 'AES-KW', false, ['wrapKey']);
	const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
	const wrappedDek = b64(await crypto.subtle.wrapKey('raw', dek, kek, 'AES-KW'));
	const additionalData = new TextEncoder().encode(`["epomail:attachment:v1","${objectRef}",${generation},${userId},${accountId}]`);
	const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData, tagLength: 128 }, dek, plaintext));
	const object = { objectRef, generation, userId, accountId, backend, physicalKey, format: 'aead_v1', kid,
		wrappedDek, iv: b64(iv), plainBytes: size, storedBytes: size + 16, state: 'active' };
	return { object, registry, plaintext, ciphertext };
}
