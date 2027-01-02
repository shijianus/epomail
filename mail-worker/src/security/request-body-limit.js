import BizError from '../error/biz-error.js';

const MiB = 1024 * 1024;
// These are transport ceilings, applied before JSON/multipart parsing.
// Protected routes authenticate before buffering. Storage quotas still apply.
export function requestBodyLimit(path) {
	if (/^\/(?:login|register|oauth|init)(?:\/|$)/.test(path)) return 64 * 1024;
	if (path === '/my/uploadImage') return 6 * MiB;
	if (path === '/email/send') return 36 * MiB; // 25 MiB attachments + base64/JSON overhead
	if (path === '/setting/setBackground') return 8 * MiB;
	return MiB;
}

// Count actual bytes even with Content-Length: service bindings and synthetic
// Requests need not enforce that header. Use one growing buffer rather than
// retaining an unbounded array of tiny chunks. Keep signed webhook bytes exact.
export async function limitRequestBody(c, next) {
	const request = c.req.raw;
	const limit = requestBodyLimit(c.req.path);
	const length = request.headers.get('content-length');
	const fail = (message, status, code) => {
		// Signal HTTP/1 transports to retire a rejected upload connection.
		// The hosting platform may strip hop-by-hop headers at its boundary.
		c.header('Connection', 'close');
		throw new BizError(message, status, code);
	};
	const reject = () => fail('Request body too large', 413, 'REQUEST_BODY_TOO_LARGE');
	if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))) {
		fail('Invalid Content-Length', 400, 'INVALID_CONTENT_LENGTH');
	}
	if (length !== null && Number(length) > limit) {
		// Do not cancel the untouched incoming body: workerd's HTTP bridge can
		// reset the client socket before it receives the 413. The runtime owns
		// disposal of an unread body once this early response has been sent.
		reject();
	}
	if (!request.body) return next();
	const encoding = request.headers.get('content-encoding');
	if (encoding && encoding.toLowerCase() !== 'identity') {
		fail('Unsupported Content-Encoding', 415, 'UNSUPPORTED_CONTENT_ENCODING');
	}
	const reader = request.body.getReader();
	let size = 0;
	let buffer = new Uint8Array(0);
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			const offset = size;
			size += value.byteLength;
			// Stop reading, but leave disposal to workerd after it sends the
			// response. cancel() here can also reset chunked HTTP uploads.
			if (size > limit) reject();
			if (size > buffer.length) {
				const grown = new Uint8Array(Math.min(limit, Math.max(size, buffer.length * 2)));
				grown.set(buffer.subarray(0, offset));
				buffer = grown;
			}
			buffer.set(value, offset);
		}
	} catch (error) {
		if (error?.name === 'BizError') throw error;
		fail('Invalid request body stream', 400, 'INVALID_REQUEST_BODY');
	} finally {
		reader.releaseLock();
	}
	c.req.raw = new Request(request, { body: buffer.subarray(0, size) });
	return next();
}
