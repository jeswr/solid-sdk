// AUTHORED-BY Claude Opus 5.6
// Access control resources as they are on Inrupt PodSpaces. Unless a line says otherwise, the
// functions of @inrupt/solid-client 4.0.0 named beside each one wrote it, for the owner and
// friends below. Their client adds neither a type nor acp:resource to the ACR.
export const OWNER = "https://id.inrupt.com/owner";
export const FRIEND = "https://id.inrupt.com/friend";
export const COLLEAGUE = "https://id.inrupt.com/colleague";
export const ROOT = "https://storage.inrupt.com/0f6e/";
export const FILE = `${ROOT}notes/today.ttl`;
export const acrUrl = (url: string) => `${url}?ext=acr`;

const PREFIXES = `@prefix acp: <http://www.w3.org/ns/solid/acp#>.
@prefix acl: <http://www.w3.org/ns/auth/acl#>.
`;
const D = "defaultAccessControlAgentMatcher";

/** What the server states about an ACR itself. */
export const typed = (url: string) => `<> a acp:AccessControlResource; acp:resource <${url}>.\n`;

export const essDocuments = {
  /** The owner's first rules on a pod: createResourcePolicyFor and the member and ACR variants. */
  pod: ownerRules("; acp:client acp:PublicClient"),
  /** The same without a condition on the app. */
  podWithoutClient: ownerRules(""),
  /** setAgentAccess(friend, { read: true }) */
  friendReads: `${PREFIXES}<> acp:accessControl <#defaultAccessControl>.
<#defaultAccessControl> acp:apply <#${D}ReadPolicy>.
<#${D}ReadPolicy> acp:allow acl:Read; acp:anyOf <#${D}ReadPolicyMatcher>.
<#${D}ReadPolicyMatcher> acp:agent <${FRIEND}>.`,
  /** setAgentAccess for a friend (read, append, write) and a colleague (read). */
  twoPeople: `${PREFIXES}<> acp:accessControl <#defaultAccessControl>.
<#defaultAccessControl> acp:apply <#${D}ReadPolicy>, <#${D}AppendPolicy>, <#${D}WritePolicy>.
<#${D}ReadPolicy> acp:allow acl:Read; acp:anyOf <#${D}ReadPolicyMatcher>.
<#${D}ReadPolicyMatcher> acp:agent <${FRIEND}>, <${COLLEAGUE}>.
<#${D}AppendPolicy> acp:allow acl:Append; acp:anyOf <#${D}AppendPolicyMatcher>.
<#${D}AppendPolicyMatcher> acp:agent <${FRIEND}>.
<#${D}WritePolicy> acp:allow acl:Write; acp:anyOf <#${D}WritePolicyMatcher>.
<#${D}WritePolicyMatcher> acp:agent <${FRIEND}>.`,
  /** setAgentAccess(friend, { read: true }), then { read: false }: an empty matcher stays. */
  friendRemoved: `${PREFIXES}<> acp:accessControl <#defaultAccessControl>.
<#defaultAccessControl> acp:apply <#${D}ReadPolicy>.
<#${D}ReadPolicy> acp:allow acl:Read; acp:anyOf <#${D}ReadPolicyMatcher>.`,
  /** setPublicAccess({ read: true }) */
  publicReads: `${PREFIXES}<> acp:accessControl <#defaultAccessControl>.
<#defaultAccessControl> acp:apply <#${D}ReadPolicy>.
<#${D}ReadPolicy> acp:allow acl:Read; acp:anyOf <#${D}ReadPolicyMatcher>.
<#${D}ReadPolicyMatcher> acp:agent acp:PublicAgent.`,
  /** setVcAccess({ read: true }), which every access grant for an app needs. */
  accessGrant: `${PREFIXES}<> acp:accessControl <#defaultAccessControl>.
<#defaultAccessControl> acp:apply <#defaultVcPolicy>.
<#defaultVcPolicy> a acp:Policy; acp:anyOf <#defaultVcMatcher>; acp:allow acl:Read.
<#defaultVcMatcher> a acp:Matcher; acp:vc <http://www.w3.org/ns/solid/vc#SolidAccessGrant>.`,
  /** setAgentAccess(friend, { controlRead: true, controlWrite: true }) and only reading rules. */
  friendManages: manages("acl:Read, acl:Write"),
  friendSeesRules: manages("acl:Read"),
  /** Made by hand from Inrupt's guide: a policy for a friend in one app, on a folder's members. */
  friendInOneApp: `${PREFIXES}<> acp:memberAccessControl <#team>.
<#team> acp:apply <#edit>.
<#edit> a acp:Policy; acp:allow acl:Read, acl:Write; acp:allOf <#person>; acp:anyOf <#app>.
<#person> a acp:Matcher; acp:agent <${FRIEND}>.
<#app> a acp:Matcher; acp:agent acp:PublicAgent; acp:client <https://app.example/id>.`,
  /** Made by hand from Inrupt's guide: everyone signed in, except one person. */
  allButOne: `${PREFIXES}<> acp:accessControl <#most>.
<#most> acp:apply <#read>.
<#read> a acp:Policy; acp:allow acl:Read; acp:anyOf <#signedIn>; acp:noneOf <#one>.
<#signedIn> a acp:Matcher; acp:agent acp:AuthenticatedAgent.
<#one> a acp:Matcher; acp:agent <${COLLEAGUE}>.`,
  /** Made by hand: policies kept elsewhere, as older Enterprise Solid Servers allowed. */
  elsewhere: `${PREFIXES}<> acp:accessControl <#shared>.
<#shared> acp:apply <${ROOT}policies/team#read>.`,
};

function ownerRules(client: string): string {
  return `${PREFIXES}<> acp:accessControl <#defaultAccessControl>, <#defaultAcrAccessControl>;
    acp:memberAccessControl <#defaultMemberAccessControl>, <#defaultMemberAcrAccessControl>.
<#owner-matcher> a acp:Matcher; acp:agent <${OWNER}>${client}.
<#owner> a acp:Policy; acp:anyOf <#owner-matcher>; acp:allow acl:Read, acl:Write.
<#defaultAccessControl> acp:apply <#owner>.
<#defaultMemberAccessControl> acp:apply <#owner>.
<#owner-acr> a acp:Policy; acp:anyOf <#owner-matcher>; acp:allow acl:Read, acl:Write.
<#defaultAcrAccessControl> acp:access <#owner-acr>.
<#defaultMemberAcrAccessControl> acp:access <#owner-acr>.`;
}
function manages(modes: string): string {
  return `${PREFIXES}<> acp:accessControl <#defaultAcrAccessControl>.
<#defaultAcrAccessControl> acp:access <#manage>.
<#manage> acp:allow ${modes}; acp:anyOf <#manageMatcher>.
<#manageMatcher> acp:agent <${FRIEND}>.`;
}
