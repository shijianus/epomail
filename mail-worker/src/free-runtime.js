import { DurableObject } from 'cloudflare:workers';
import application, { withSecurityHeaders } from './index.js';

// Opt-in Free deployment entrypoint. SQLite Durable Objects are supported on
// Workers Free with a different documented CPU budget. Keep the existing
// application, password contract, D1/KV storage and authorization unchanged.
// One fixed object bounds idle duration and prevents attacker-chosen fanout.
const runtime = env => env.FREE_MAIL_RUNTIME.get(env.FREE_MAIL_RUNTIME.idFromName('mail-api-v1'));

export function usesFreeRuntime(pathname) {
  // This endpoint must observe the actual client-edge TLS metadata. A request
  // forwarded to a Durable Object represents a different network boundary.
  if (pathname === '/api/my/transport-security' || pathname === '/api/version') return false;
  return pathname.startsWith('/api/') || pathname === '/webhooks' || pathname.startsWith('/webhooks/')
    || pathname.startsWith('/.well-known/') || pathname.startsWith('/oauth/')
    || pathname.startsWith('/oss/') || pathname.startsWith('/attachments/')
    || pathname.startsWith('/cdn-cgi/handler/scheduled');
}

export class FreeMailRuntime extends DurableObject {
  async ready() { return { ready: true }; }
  async fetch(request) {
    // No credentials, mail, session tokens or cryptographic state are written
    // to object storage. The original application owns every auth decision.
    return application.fetch(request, this.env, this.ctx);
  }
  async runScheduled(event) {
    return application.scheduled(event, this.env, this.ctx);
  }
}

export default {
  async fetch(request, env, ctx) {
    if (!env.FREE_MAIL_RUNTIME) {
      return withSecurityHeaders(Response.json({ code: 503, errorCode: 'free_runtime_unavailable' }, {
        status: 503, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
      }), request);
    }
    if (usesFreeRuntime(new URL(request.url).pathname)) {
      try { return await runtime(env).fetch(request); }
      catch {
        // An overloaded/restarting object must not leak a platform exception,
        // trigger an edge fallback, or encourage immediate client retries.
        return withSecurityHeaders(Response.json({ code: 503, errorCode: 'free_runtime_unavailable' }, {
          status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '5' }
        }), request);
      }
    }
    return application.fetch(request, env, ctx);
  },
  // Inbound SMTP remains on the existing handler until its forwarding and
  // rejection semantics have their own full cloud acceptance. Do not claim
  // whole-product Free acceptance from the API architecture alone.
  email: application.email,
  async scheduled(event, env) {
    if (!env.FREE_MAIL_RUNTIME) throw Error('Free runtime binding unavailable');
    await runtime(env).runScheduled({ cron: event.cron, scheduledTime: event.scheduledTime, type: event.type });
  }
};
