// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { serialize } from '@jeswr/pod-access';
import { Container, Resource } from '@solid/object';
import { DataFactory, Store } from 'n3';

export function albumListing(photos: string, ...otherEntries: string[]) {
  const dataset = new Store();
  new Container(new URL('../', photos).href, dataset, DataFactory).contains.add(
    new Resource(`${photos}sunset.ttl`, dataset, DataFactory),
  );
  const folder = new Container(photos, dataset, DataFactory);
  folder.contains.add(new Resource(`${photos}aurora.ttl`, dataset, DataFactory));
  folder.contains.add(new Resource('https://other.example/photo.ttl', dataset, DataFactory));
  for (const entry of otherEntries) folder.contains.add(new Resource(entry, dataset, DataFactory));
  return serialize(dataset);
}
