// AUTHORED-BY Claude Opus 5.6
// Preloaded into the solidcommunity.net stand-in. Community Solid Server 7.2 never finds the pod
// a file is in when each pod has its own hostname, so its quota has no effect there. Version 7.3
// looks at the pod's own root as well. This brings that rule to the installed version.
const { PodQuotaStrategy } = require("@solid/community-server");

const search = PodQuotaStrategy.prototype.searchPimStorage;
PodQuotaStrategy.prototype.searchPimStorage = async function searchPimStorage(identifier) {
  const { origin, hostname } = new URL(identifier.path);
  // A pod is a subdomain here. Everything on the main name is the server's own.
  if (!hostname.endsWith(`.${process.env.MIGRATOR_POD_HOST}`)) return search.call(this, identifier);
  return { path: `${origin}/` };
};
