// AUTHORED-BY Claude Opus 5.6 (sst-ans.337)
import { DataFactory, type Store } from "n3";
import { AWP } from "../../profile/vocabulary.js";
import { ROOT_KINDS, type RootStoreData } from "../../trust/roots/entry.js";
import { makeNode } from "../core-node.js";
import { IndexedStore } from "../indexed-store.js";
import {
  assertSameGraph,
  enumeration,
  field,
  instant,
  link,
  RDF_TYPE,
  StoreNode,
  storeModel,
} from "./common.js";

storeModel("AcceptedRoot", {
  root: field("iri", "rootIdentifier"),
  kind: enumeration("rootKind", "root-kind", ROOT_KINDS),
  purposes: field("strings", "rootPurposes"),
  claimTypes: field("strings", "rootClaimTypes"),
  actions: field("strings", "rootActions"),
  expiresAt: instant("rootExpiresAt"),
  addedBy: field("iri", "rootAddedBy"),
  addedAt: instant("rootAddedAt"),
  approval: field("text", "rootApproval"),
  onlyKey: field("text", "rootOnlyKey", true),
});
storeModel("RootStore", {
  version: field("integer", "rootStoreVersion"),
  principal: field("iri", "rootPrincipal"),
  roots: link("nodes", "acceptedRoot", "AcceptedRoot"),
});

const storeName = (principal: string) => `urn:awp:trust-roots:${encodeURIComponent(principal)}`;

export function rootsGraph(data: RootStoreData): IndexedStore {
  const store = new IndexedStore();
  makeNode("RootStore", data, storeName(data.principal), store);
  return store;
}

/** The one root store in this graph. Anything else in the graph makes it invalid. */
export function rootsFromRdf(dataset: Store): RootStoreData {
  const type = DataFactory.namedNode(AWP + "RootStore");
  const [store, ...others] = dataset.getSubjects(DataFactory.namedNode(RDF_TYPE), type, null);
  if (store?.termType !== "NamedNode" || others.length)
    throw new TypeError("Expected exactly one named root store");
  const data = new StoreNode<RootStoreData>(store.value, dataset, "RootStore").read();
  if (storeName(data.principal) !== store.value) throw new TypeError("Invalid root store identity");
  assertSameGraph(dataset, rootsGraph(data));
  return data;
}
