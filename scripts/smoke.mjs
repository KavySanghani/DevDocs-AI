import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const target = new URL(process.argv[2] ?? 'http://127.0.0.1:4000');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname), 'Use a disposable loopback deployment.');
let token;
async function request(path, { body, method = 'GET', status = 200 } = {}) {
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (body && !(body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(body);
  }
  const response = await fetch(new URL(`/api${path}`, target), {
    method, headers, body, signal: AbortSignal.timeout(7500),
  });
  assert.equal(response.status, status, `${method} ${path} returned HTTP ${response.status}`);
  return response.json();
}

async function until(probe, test, label) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (test(await probe())) return;
    await delay(350);
  }
  assert.fail(`Timed out waiting for ${label}`);
}

await until(() => request('/health/ready').catch(() => null),
  (result) => result?.ready && result.checks.redis === 'ok', 'database and Redis readiness');

const suffix = randomUUID();
const credentials = { email: `smoke-${suffix}@example.test`, password: randomUUID() };
await request('/auth/register', { method: 'POST', body: credentials, status: 201 });
({ token } = await request('/auth/login', { method: 'POST', body: credentials }));
const { organization } = await request('/organizations', {
  method: 'POST', body: { name: `Smoke ${suffix}` }, status: 201,
});

const form = new FormData();
form.append('organizationId', organization.id);
form.append('file', new Blob(['The AuroraLedger workflow uses checkpoint rollover for green deployments.'], { type: 'text/plain' }), 'smoke.txt');
const upload = await request('/documents?async=true', { method: 'POST', body: form, status: 202 });
await until(() => request(`/jobs/${upload.jobId}`), ({ job }) => {
  assert.notEqual(job.status, 'failed', 'Worker failed the fixture ingestion');
  return job.status === 'ready';
}, 'BullMQ worker ingestion');

const session = await request('/chat/sessions', {
  method: 'POST', body: { organizationId: organization.id, title: 'Smoke chat' }, status: 201,
});
const body = { requestId: randomUUID(), content: 'What does AuroraLedger use for deployment?', mode: 'keyword' };
const chatPath = `/chat/sessions/${session.id}/messages`;
const turn = await request(chatPath, { method: 'POST', body });
const replay = await request(chatPath, { method: 'POST', body });
assert.equal(replay.assistantMessage.id, turn.assistantMessage.id);
assert.ok(turn.citations.length > 0, 'Expected a grounded citation for the fixture');
const source = await request(`/chat/sources/${turn.citations[0].chunkId}?organizationId=${organization.id}`);
assert.match(source.content, /checkpoint rollover/);
await request(`/messages/${turn.assistantMessage.id}/feedback`, {
  method: 'POST', body: { organizationId: organization.id, rating: 'helpful' },
});
const analytics = await request(`/organizations/${organization.id}/analytics?days=1`);
assert.equal(analytics.activeChunks, 1);
assert.equal(analytics.feedback.find((entry) => entry.rating === 'helpful')?.count, 1);
console.log('Smoke passed: readiness, authentication, workspace, real queue ingestion, chat replay, citation, feedback and analytics.');
