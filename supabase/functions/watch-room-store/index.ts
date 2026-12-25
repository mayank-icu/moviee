import { timingSafeEqual } from 'node:crypto';

const expectedDigest = '__WATCH_ROOM_SHA256__';
const roomCode = 'shared-watch-room';

function fail(status: number) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

Deno.serve(async (request) => {
  const token = request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token || !/^[a-f0-9]{64}$/.test(expectedDigest)) return fail(401);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  const expected = Uint8Array.from(expectedDigest.match(/../g)!, (part) => parseInt(part, 16));
  if (!timingSafeEqual(digest, expected)) return fail(401);

  const projectUrl = Deno.env.get('SUPABASE_URL');
  const secretKeys: Record<string, string> = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
  const serviceKey = secretKeys.default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!projectUrl || !serviceKey) return fail(503);
  const url = new URL('/rest/v1/watch_rooms', projectUrl);
  const headers = new Headers({ apikey: serviceKey });
  if (!serviceKey.startsWith('sb_secret_')) headers.set('Authorization', 'Bearer ' + serviceKey);
  let body: string | undefined;

  if (request.method === 'GET') {
    url.searchParams.set('code', 'eq.' + roomCode);
    url.searchParams.set('select', 'revision,state');
  } else if (request.method === 'POST' || request.method === 'PATCH') {
    const input = await request.json().catch(() => null);
    if (!input || !input.state || typeof input.state !== 'object' || Array.isArray(input.state)) return fail(400);
    headers.set('Content-Type', 'application/json');
    headers.set('Prefer', 'return=representation');
    if (request.method === 'POST') {
      const revision = input.revision ?? 0;
      if (!Number.isSafeInteger(revision) || revision < 0 || revision > 2147483647) return fail(400);
      body = JSON.stringify({ code: roomCode, revision, state: input.state });
    } else {
      const revision = input.revision;
      if (!Number.isSafeInteger(revision) || revision < 1 || revision > 2147483647) return fail(400);
      url.searchParams.set('code', 'eq.' + roomCode);
      url.searchParams.set('revision', 'eq.' + (revision - 1));
      body = JSON.stringify({ revision, state: input.state });
    }
  } else return fail(405);

  try {
    const response = await fetch(url, { method: request.method, headers, body, signal: AbortSignal.timeout(4000) });
    return new Response(response.body, {
      status: response.status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
  } catch {
    return fail(502);
  }
});
