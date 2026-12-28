const CURRENT_KEY = 'library:current';
const PREV_KEY = 'library:prev';
const MAX_BYTES = 15 * 1024 * 1024;
const DAILY_TTL_SECONDS = 30 * 24 * 60 * 60;

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const encoder = new TextEncoder();
  const ab = encoder.encode(a);
  const bb = encoder.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function isAuthorized(request, env) {
  const secret = env.SYNC_SECRET;
  if (!secret || typeof secret !== 'string') return false;
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) return false;
  return timingSafeEqual(header.slice(7).trim(), secret);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, service: 'futurecontext-sync' });
    }

    if (url.pathname !== '/sync') {
      return json({ error: 'Not found' }, 404);
    }

    if (!isAuthorized(request, env)) {
      return json({ error: 'Unauthorized' }, 401);
    }

    if (request.method === 'GET') {
      const { value, metadata } = await env.SYNC_KV.getWithMetadata(CURRENT_KEY, 'text');
      if (value === null) {
        return json({ error: 'Not initialized' }, 404);
      }
      return json({
        etag: metadata?.etag ?? (await sha256Hex(value)),
        updatedAt: metadata?.updatedAt ?? null,
        document: JSON.parse(value),
      });
    }

    if (request.method === 'PUT') {
      const rawBody = await request.text();
      if (new TextEncoder().encode(rawBody).length > MAX_BYTES + 4096) {
        return json({ error: 'Payload too large' }, 413);
      }

      let parsed;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return json({ error: 'Invalid JSON' }, 400);
      }

      const document = parsed?.document;
      const expectedEtag = parsed?.expectedEtag ?? null;
      if (!document || document.format !== 'futurecontext.library-sync' || document.version !== 1 || !document.records || typeof document.records !== 'object') {
        return json({ error: 'Invalid sync document' }, 400);
      }

      const serialized = JSON.stringify(document);
      if (new TextEncoder().encode(serialized).length > MAX_BYTES) {
        return json({ error: 'Sync document exceeds 15 MiB limit' }, 413);
      }

      const existing = await env.SYNC_KV.getWithMetadata(CURRENT_KEY, 'text');
      const currentEtag = existing.value === null ? null : (existing.metadata?.etag ?? (await sha256Hex(existing.value)));
      if (currentEtag !== null && expectedEtag !== currentEtag) {
        return json({ error: 'Conflict', etag: currentEtag }, 409);
      }

      const nextEtag = await sha256Hex(serialized);
      const updatedAt = Date.now();

      if (existing.value !== null && currentEtag !== nextEtag) {
        await env.SYNC_KV.put(PREV_KEY, existing.value, {
          metadata: { etag: currentEtag, updatedAt: existing.metadata?.updatedAt ?? null },
        });
      }

      await env.SYNC_KV.put(CURRENT_KEY, serialized, {
        metadata: { etag: nextEtag, updatedAt },
      });

      const day = new Date(updatedAt).toISOString().slice(0, 10);
      await env.SYNC_KV.put(`library:daily:${day}`, serialized, {
        expirationTtl: DAILY_TTL_SECONDS,
        metadata: { etag: nextEtag, updatedAt },
      });

      return json({ etag: nextEtag, updatedAt });
    }

    return json({ error: 'Method not allowed' }, 405);
  },
};
