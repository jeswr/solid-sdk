// AUTHORED-BY GPT-6.1-Sol (Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { JSDOM } from 'jsdom';
import { afterEach, expect, it, vi } from 'vitest';

let dom: JSDOM;
afterEach(() => {
  dom.window.close();
  vi.unstubAllGlobals();
});

it('stamps origin and activation in ISOLATED, ignoring page-supplied authority and management messages', async () => {
  dom = new JSDOM('', { url: 'https://ungranted.example/app' });
  const sendMessage = vi.fn((_message: unknown, callback?: (value: unknown) => void) =>
    callback?.({ webId: null }),
  );
  const activation = { isActive: false };
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('navigator', { userActivation: activation });
  vi.stubGlobal('chrome', { runtime: { sendMessage, onMessage: { addListener: vi.fn() } } });
  vi.resetModules();
  await import('../src/content/content-script');
  const post = (type: string) =>
    dom.window.dispatchEvent(
      new dom.window.MessageEvent('message', {
        source: dom.window,
        data: {
          type,
          channel: 'solid-browser-ext',
          dir: 'to-content',
          stampedOrigin: 'https://granted.example',
          userActivated: true,
          origin: 'https://granted.example',
        },
      }),
    );
  for (const type of [
    'SOLID_FETCH_REQUEST',
    'SOLID_GET_STATE',
    'SOLID_REQUEST_ACCESS',
    'SOLID_LOGOUT',
    'SOLID_DISCONNECT',
  ])
    post(type);
  for (const [message] of sendMessage.mock.calls)
    expect(message).toMatchObject({ stampedOrigin: 'https://ungranted.example' });
  expect(sendMessage.mock.calls[2][0]).toMatchObject({ userActivated: false });
  post('SOLID_LOGIN');
  expect(sendMessage.mock.lastCall?.[0]).toMatchObject({
    origin: 'https://ungranted.example',
    userActivated: false,
  });
  activation.isActive = true;
  post('SOLID_LOGIN');
  expect(sendMessage.mock.lastCall?.[0]).toMatchObject({ userActivated: true });
  post('SOLID_REQUEST_ACCESS');
  expect(sendMessage.mock.lastCall?.[0]).toMatchObject({
    stampedOrigin: 'https://ungranted.example',
    userActivated: true,
  });
  sendMessage.mockClear();
  post('SOLID_FORMFILL_REQUEST');
  post('SOLID_FORMFILL_PREVIEW');
  post('SOLID_FORMFILL_DECISION');
  post('SOLID_FORMFILL_TRIGGER');
  post('SOLID_FORMFILL_CHECK');
  post('SOLID_ORIGIN_GRANT_PROFILE');
  post('SOLID_ORIGIN_GRANT_REVOKE');
  post('SOLID_GET_PENDING_LOGIN');
  post('SOLID_LOGIN_DECISION');
  post('SOLID_PROVIDER_WINDOW');
  expect(sendMessage).not.toHaveBeenCalled();
});

it('keeps just the provider window marker across redirects and answers only the worker for this origin', async () => {
  const origin = 'https://pods.example';
  const marker = `#:~:solid-window=${crypto.randomUUID()}`;
  dom = new JSDOM('', { url: `${origin}/sign-in/` });
  const addListener = vi.fn();
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('chrome', { runtime: { id: 'ext', onMessage: { addListener } } });
  const currentEntry = { url: `${origin}/sign-in/?state=private${marker}` };
  Object.assign(dom.window, { navigation: { currentEntry } });
  vi.resetModules();
  await import('../src/content/content-script');
  expect(JSON.stringify(dom.window.sessionStorage)).not.toContain('private');
  currentEntry.url = `${origin}/login/`;
  dom.reconfigure({ url: currentEntry.url });
  vi.resetModules();
  await import('../src/content/content-script');
  const receive = addListener.mock.lastCall?.[0];
  const reply = vi.fn();
  const message = { type: 'SOLID_PROVIDER_WINDOW', origin, marker };
  receive(message, { id: 'other' }, reply);
  receive({ ...message, origin: 'https://other.example' }, { id: 'ext' }, reply);
  receive({ ...message, marker: `#:~:solid-window=${crypto.randomUUID()}` }, { id: 'ext' }, reply);
  expect(reply).not.toHaveBeenCalledWith(true);
  receive(message, { id: 'ext' }, reply);
  expect(reply).toHaveBeenLastCalledWith(true);
  expect(dom.window.sessionStorage.length).toBe(0);
});

it('still handles worker messages if the provider has disabled storage', async () => {
  dom = new JSDOM('', { url: 'https://pods.example/' });
  const addListener = vi.fn();
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('chrome', { runtime: { id: 'ext', onMessage: { addListener } } });
  const marker = `#:~:solid-window=${crypto.randomUUID()}`;
  Object.assign(dom.window, {
    navigation: { currentEntry: { url: dom.window.location.href + marker } },
  });
  Object.defineProperty(dom.window, 'sessionStorage', {
    get: () => {
      throw new Error('Disabled');
    },
  });
  vi.resetModules();
  await import('../src/content/content-script');
  const reply = vi.fn();
  addListener.mock.calls[0][0](
    { type: 'SOLID_PROVIDER_WINDOW', origin: dom.window.location.origin, marker },
    { id: 'ext' },
    reply,
  );
  expect(reply).not.toHaveBeenCalledWith(true);
});

it.each([
  { ok: true },
  { ok: false },
  { error: 'Origin refused' },
])('relays the disconnect response %j with its request id', async (reply) => {
  dom = new JSDOM('', { url: 'https://ungranted.example/app' });
  const response = { requestId: 'disconnect-1', ...reply };
  const sendMessage = vi.fn((_message: unknown, callback: (value: unknown) => void) =>
    callback(response),
  );
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('chrome', { runtime: { sendMessage, onMessage: { addListener: vi.fn() } } });
  vi.resetModules();
  await import('../src/content/content-script');
  const post = vi.spyOn(dom.window, 'postMessage');
  dom.window.dispatchEvent(
    new dom.window.MessageEvent('message', {
      source: dom.window,
      data: {
        channel: 'solid-browser-ext',
        dir: 'to-content',
        type: 'SOLID_DISCONNECT',
        requestId: response.requestId,
        origin: 'https://victim.example',
        stampedOrigin: 'https://victim.example',
      },
    }),
  );
  expect(sendMessage).toHaveBeenCalledWith(
    {
      type: 'SOLID_DISCONNECT',
      requestId: response.requestId,
      stampedOrigin: dom.window.location.origin,
    },
    expect.any(Function),
  );
  expect(post).toHaveBeenCalledWith(
    { channel: 'solid-browser-ext', dir: 'to-page', type: 'SOLID_ACCESS_RESPONSE', ...response },
    dom.window.location.origin,
  );
});

it('drops identity broadcasts for another origin or without an origin, including a late navigation', async () => {
  dom = new JSDOM('', { url: 'https://granted.example/app' });
  const addListener = vi.fn();
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('chrome', { runtime: { onMessage: { addListener } } });
  vi.resetModules();
  await import('../src/content/content-script');
  const receive = addListener.mock.calls[0][0];
  const post = vi.spyOn(dom.window, 'postMessage');
  receive({
    type: 'SOLID_STATE_CHANGED',
    origin: 'https://granted.example',
    webId: 'https://alice.example/#me',
  });
  expect(post).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SOLID_STATE_UPDATE', webId: 'https://alice.example/#me' }),
    'https://granted.example',
  );
  post.mockClear();
  dom.reconfigure({ url: 'https://ungranted.example/' });
  for (const origin of ['https://granted.example', undefined, null, 'null'])
    receive({ type: 'SOLID_STATE_CHANGED', origin, webId: 'https://alice.example/#me' });
  expect(post).not.toHaveBeenCalled();
  receive({ type: 'SOLID_STATE_CHANGED', origin: 'https://ungranted.example', webId: null });
  expect(post).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SOLID_STATE_UPDATE', webId: null }),
    'https://ungranted.example',
  );
});

async function bodyBridge(response: Record<string, unknown> = { status: 204 }) {
  dom = new JSDOM('', { url: 'https://granted.example/app' });
  const sendMessage = vi.fn((_message: unknown, callback?: (value: unknown) => void) =>
    callback?.(response),
  );
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('chrome', { runtime: { sendMessage, onMessage: { addListener: vi.fn() } } });
  vi.resetModules();
  await import('../src/content/content-script');
  const posted = vi.spyOn(dom.window, 'postMessage');
  const post = (fields: Record<string, unknown>) =>
    dom.window.dispatchEvent(
      new dom.window.MessageEvent('message', {
        source: dom.window,
        data: {
          channel: 'solid-browser-ext',
          dir: 'to-content',
          type: 'SOLID_FETCH_REQUEST',
          requestId: 'binary',
          url: 'https://pod.example/data',
          method: 'PUT',
          ...fields,
        },
      }),
    );
  return { sendMessage, posted, post };
}

it.each([
  { body: '', bodyBase64: '' },
  { body: 42 },
  { body: null },
  { bodyBase64: 42 },
  { bodyBase64: null },
  { bodyBase64: 'AA A' },
  { bodyBase64: 'A'.repeat(Math.ceil(26_214_400 / 3) * 4 + 4) },
])('rejects invalid page body fields before runtime forwarding (case %#)', async (fields) => {
  const { sendMessage, posted, post } = await bodyBridge();
  post(fields);
  expect(sendMessage).not.toHaveBeenCalled();
  expect(posted).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'SOLID_FETCH_RESPONSE',
      requestId: 'binary',
      status: 400,
      error: expect.any(String),
    }),
    'https://granted.example',
  );
});

it.each([
  {},
  { body: 'hello' },
  { bodyBase64: 'AID/' },
  { bodyBase64: '' },
])('relays valid wire bodies unchanged in both directions (case %#)', async (fields) => {
  const { sendMessage, posted, post } = await bodyBridge({
    requestId: 'binary',
    status: 200,
    ...fields,
  });
  post(fields);
  const forwarded = sendMessage.mock.calls[0][0] as Record<string, unknown>;
  if (!('body' in fields)) expect(forwarded).not.toHaveProperty('body');
  if (!('bodyBase64' in fields)) expect(forwarded).not.toHaveProperty('bodyBase64');
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ ...fields, stampedOrigin: 'https://granted.example' }),
    expect.any(Function),
  );
  expect(posted).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'SOLID_FETCH_RESPONSE', requestId: 'binary', ...fields }),
    'https://granted.example',
  );
});

it.each([
  { body: '', bodyBase64: '' },
  { body: 42 },
  { bodyBase64: 42 },
])('rejects invalid worker body fields (case %#)', async (fields) => {
  const { posted, post } = await bodyBridge({ status: 200, ...fields });
  post({});
  expect(posted).toHaveBeenCalledWith(
    expect.objectContaining({
      requestId: 'binary',
      error: expect.stringContaining('mutually exclusive strings'),
    }),
    'https://granted.example',
  );
});

it.each([
  'closed',
  'missing',
  'throw',
])('correlates bridge failures when the port is %s', async (failure) => {
  const { sendMessage, posted, post } = await bodyBridge();
  if (failure === 'closed')
    Object.assign(chrome.runtime, { lastError: { message: 'internal detail' } });
  sendMessage.mockImplementation((_message, callback) => {
    if (failure === 'throw') throw new Error('internal detail');
    callback?.(failure === 'missing' ? undefined : { ok: true });
  });
  for (const type of [
    'SOLID_FETCH_REQUEST',
    'SOLID_REQUEST_ACCESS',
    'SOLID_LIST_GRANTS',
    'SOLID_DISCONNECT',
    'SOLID_REVOKE_GRANT',
    'SOLID_RESOLVE_CLASS',
    'SOLID_LOGIN',
    'SOLID_LOGOUT',
  ]) {
    posted.mockClear();
    const action = type === 'SOLID_LOGIN' || type === 'SOLID_LOGOUT';
    const id = action ? { actionId: type } : { requestId: type };
    post({ type, ...id });
    expect(posted).toHaveBeenCalledTimes(1);
    expect(posted).toHaveBeenCalledWith(
      expect.objectContaining({
        ...id,
        type: action
          ? 'SOLID_ACTION_RESPONSE'
          : type === 'SOLID_FETCH_REQUEST'
            ? 'SOLID_FETCH_RESPONSE'
            : 'SOLID_ACCESS_RESPONSE',
        error: 'Extension worker unavailable',
      }),
      dom.window.location.origin,
    );
  }
});
