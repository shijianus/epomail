import { describe, it, expect, vi } from 'vitest';
import { pbkdf2Sha256Cooperative } from '../src/utils/pbkdf2-cooperative.js';
describe('deployed-runtime password derivation', () => {
	it('retains the full 210000-round result using the precompiled production module', async () => {
		const encode = value => new TextEncoder().encode(value);
		const NativeInstance = WebAssembly.Instance;
		const spy = vi.spyOn(WebAssembly, 'Instance').mockImplementation(function (module, imports) {
			return new NativeInstance(module, imports);
		});
		let result;
		try {
			result = await pbkdf2Sha256Cooperative(encode('workerd-accelerator-fixture'), encode('synthetic-salt'), 210000);
			expect(spy).toHaveBeenCalledTimes(1);
		} finally { spy.mockRestore(); }
		expect([...result].map(byte => byte.toString(16).padStart(2, '0')).join(''))
			.toBe('3a825c14a61e968e83b344d3c51b3d5e2f25378313595269bae2932fc19ed458');
	});
	it('supports the existing upper bound and independent concurrent requests', async () => {
		const encode = value => new TextEncoder().encode(value);
		const [a, b] = await Promise.all([
			pbkdf2Sha256Cooperative(encode('bound'), encode('salt'), 840000),
			pbkdf2Sha256Cooperative(encode('bound'), encode('salt'), 840000)
		]);
		expect(a).toEqual(b);
		expect(a).not.toBe(b);
	});
});
