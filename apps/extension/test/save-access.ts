// AUTHORED-BY Codex GPT-6
import { ownerPolicy, writeWac } from '@jeswr/pod-access';

/** The same access rules on the local test server and the in-memory pod. */
export function saveAccess(
  target: string,
  webId: string,
  readers: 'owner' | 'public' | 'folder-only',
): Promise<string> {
  const url = `${target}.acl`;
  const folder = target.endsWith('/');
  const owner = ownerPolicy(webId, folder && readers !== 'folder-only');
  if (readers !== 'public') return writeWac(owner, target, url);
  return writeWac(
    {
      denials: [],
      grants: [
        ...owner.grants,
        {
          modes: new Set(['read']),
          who: [[{ kind: 'public' }]],
          except: [],
          appliesTo: folder ? 'both' : 'resource',
          source: { url, node: `${url}#readers` },
        },
      ],
    },
    target,
    url,
  );
}
