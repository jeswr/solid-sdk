// AUTHORED-BY Claude Opus 5.6
/**
 * A small pod for unit tests: container listings, strong versions, create-only and If-Match
 * writes, and access documents found through the `acl` link. It answers like a WAC server and
 * refuses any PUT or DELETE without a precondition.
 */
import { DataFactory, Parser, Writer } from 'n3';

const LDP = 'http://www.w3.org/ns/ldp#';
const TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const { literal, namedNode, quad } = DataFactory;

export const POD = 'https://pod.example/alex/';
export const WEBID = `${POD}profile/card#me`;

export class MemoryPod {
  readonly files = new Map<string, { body: string; version: number }>();
  readonly requests: { method: string; url: string; headers: Headers }[] = [];
  /** Answer a request before the pod does. */
  intercept?: (request: Request) => Response | undefined;

  constructor() {
    this.files.set(POD, { body: '', version: 1 });
    this.put(
      `${POD}profile/card`,
      `<${WEBID}> <http://www.w3.org/ns/pim/space#storage> <${POD}> .`,
    );
    this.put(
      `${POD}.acl`,
      `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization; acl:agent <${WEBID}>; acl:accessTo <${POD}>;
  acl:default <${POD}>; acl:mode acl:Read, acl:Write, acl:Control.`,
    );
  }

  put(url: string, body: string): void {
    this.files.set(url, { body, version: (this.files.get(url)?.version ?? 0) + 1 });
  }

  /** Give `url` its own access document: the owner in full, plus `extra` rules. */
  share(url: string, extra = ''): void {
    const target = `acl:accessTo <${url}>${url.endsWith('/') ? `; acl:default <${url}>` : ''}`;
    this.put(
      `${url}.acl`,
      `@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#owner> a acl:Authorization; acl:agent <${WEBID}>; ${target}; acl:mode acl:Read, acl:Write, acl:Control.
${extra && `<#other> a acl:Authorization; ${extra}; ${target}; acl:mode acl:Read.`}`,
    );
  }

  /** Every resource that is neither a folder nor an access document. */
  documents(): string[] {
    return [...this.files.keys()].filter((url) => !url.endsWith('/') && !url.endsWith('.acl'));
  }

  private folder(url: string): string {
    const writer = new Writer();
    writer.addQuad(quad(namedNode(url), namedNode(TYPE), namedNode(`${LDP}BasicContainer`)));
    for (const child of this.files.keys()) {
      const rest = child.startsWith(url) ? child.slice(url.length) : '';
      if (rest && !rest.replace(/\/$/, '').includes('/') && !rest.endsWith('.acl')) {
        writer.addQuad(quad(namedNode(url), namedNode(`${LDP}contains`), namedNode(child)));
        // One second per version, as a server's modified times would move on.
        writer.addQuad(
          quad(
            namedNode(child),
            namedNode('http://purl.org/dc/terms/modified'),
            literal(
              new Date(
                1_800_000_000_000 + (this.files.get(child)?.version ?? 0) * 1000,
              ).toISOString(),
              namedNode('http://www.w3.org/2001/XMLSchema#dateTime'),
            ),
          ),
        );
      }
    }
    let text = '';
    writer.end((_error, result) => {
      text = result;
    });
    return text;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const { method } = request;
    const url = request.url.split('#')[0];
    this.requests.push({ method, url, headers: request.headers });
    const early = this.intercept?.(request);
    if (early) return early;
    const file = this.files.get(url);
    const etag = file ? `"${file.version}"` : undefined;
    const headers = new Headers({
      'content-type': 'text/turtle',
      'updates-via': 'wss://pod.example/',
      ...(etag ? { etag } : {}),
      ...(url.endsWith('.acl') ? {} : { 'wac-allow': 'user="read write append control"' }),
    });
    headers.append('link', `<${url.endsWith('.acl') ? url : `${url}.acl`}>; rel="acl"`);
    if (url.endsWith('/'))
      headers.append('link', `<${LDP}BasicContainer>; rel="type", <${LDP}Container>; rel="type"`);
    if (url === POD) headers.append('link', '<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
    if (method === 'GET' || method === 'HEAD') {
      if (!file) return new Response(null, { status: 404, headers });
      const body = url.endsWith('/') ? this.folder(url) : file.body;
      return new Response(method === 'HEAD' ? null : body, { headers });
    }
    if (method === 'POST') {
      // The server names the new resource, so a POST can never replace one.
      const made = `${url}${crypto.randomUUID()}.ttl`;
      const text = await request.text();
      new Parser({ baseIRI: made }).parse(text);
      this.put(made, text);
      return new Response(null, { status: 201, headers: { location: made, etag: '"1"' } });
    }
    const match = request.headers.get('if-match');
    if (match === null && request.headers.get('if-none-match') !== '*')
      return new Response(null, { status: 428 });
    // Community Solid Server refuses any PUT to an existing folder before it reads the precondition.
    if (method === 'PUT' && url.endsWith('/') && file) return new Response(null, { status: 409 });
    if (match === null ? file : match !== etag) return new Response(null, { status: 412 });
    if (method === 'DELETE') {
      this.files.delete(url);
      return new Response(null, { status: 204 });
    }
    if (method !== 'PUT') return new Response(null, { status: 405 });
    const body = await request.text();
    new Parser({ baseIRI: url }).parse(body);
    for (let at = url.indexOf('/', POD.length); at !== -1; at = url.indexOf('/', at + 1)) {
      const parent = url.slice(0, at + 1);
      if (parent !== url && !this.files.has(parent)) this.put(parent, '');
    }
    this.put(url, body);
    headers.set('etag', `"${this.files.get(url)?.version}"`);
    return new Response(null, { status: 201, headers });
  };
}
