// AUTHORED-BY Claude Opus 5.6
/** One burst of subscriptions and checks asks a storage once how it works. */
import { expect, it, vi } from 'vitest';
import { createDiscoveryMemo, DISCOVERY_MS } from '../src/discovery-memo.js';

const root = 'https://pod.example/alice/';
const description = 'https://pod.example/.well-known/solid';

function memo() {
  let at = 0;
  const transport = vi.fn<typeof fetch>(async () => new Response('answer'));
  const fetch = createDiscoveryMemo(transport, () => at, new AbortController().signal);
  const pass = (ms: number) => {
    at += ms;
  };
  return { transport, fetch, pass };
}

it('shares the answers for a while, each readable in full, and sends everything else', async () => {
  const { transport, fetch, pass } = memo();
  const both = await Promise.all([fetch(description), fetch(description)]);
  expect(await Promise.all(both.map((response) => response.text()))).toEqual(['answer', 'answer']);
  await fetch(root, { method: 'HEAD' });
  await fetch(root, { method: 'HEAD' });
  await fetch(root, { method: 'OPTIONS' });
  await fetch(root, { method: 'OPTIONS' });
  expect(transport).toHaveBeenCalledTimes(3);
  // Another form of the answer is another answer.
  await fetch(description, { headers: { accept: 'text/turtle' } });
  expect(transport).toHaveBeenCalledTimes(4);
  // A stream or a subscription is never shared.
  await fetch(root);
  await fetch(root);
  await fetch(root, { method: 'POST', body: 'x' });
  await fetch(root, { method: 'POST', body: 'x' });
  expect(transport).toHaveBeenCalledTimes(8);
  pass(DISCOVERY_MS);
  await fetch(description);
  expect(transport).toHaveBeenCalledTimes(9);
});

it('keeps "there is none", and never a failure', async () => {
  const { transport, fetch } = memo();
  transport.mockResolvedValueOnce(new Response(null, { status: 404 }));
  expect((await fetch(description)).status).toBe(404);
  expect((await fetch(description)).status).toBe(404);
  expect(transport).toHaveBeenCalledOnce();
  transport.mockResolvedValueOnce(new Response(null, { status: 500 }));
  expect((await fetch(root, { method: 'HEAD' })).status).toBe(500);
  expect((await fetch(root, { method: 'HEAD' })).status).toBe(200);
  transport.mockRejectedValueOnce(new TypeError('Lost'));
  await expect(fetch(root, { method: 'OPTIONS' })).rejects.toThrow('Lost');
  expect((await fetch(root, { method: 'OPTIONS' })).status).toBe(200);
});

it('lets one caller give up without failing the others, and an old failure forget only itself', async () => {
  const { transport, fetch, pass } = memo();
  const answers: ((response: Response) => void)[] = [];
  transport.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
  const leaving = new AbortController();
  const gone = fetch(description, { signal: leaving.signal });
  const waiting = fetch(description);
  leaving.abort(new Error('Left'));
  pass(DISCOVERY_MS);
  const later = fetch(description);
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[0]?.(new Response(null, { status: 503 }));
  answers[1]?.(new Response('new'));
  await expect(gone).rejects.toThrow('Left');
  expect((await waiting).status).toBe(503);
  expect(await (await later).text()).toBe('new');
  expect(await (await fetch(description)).text()).toBe('new');
  expect(transport).toHaveBeenCalledTimes(2);
  await expect(fetch(description, { signal: leaving.signal })).rejects.toThrow('Left');
});
