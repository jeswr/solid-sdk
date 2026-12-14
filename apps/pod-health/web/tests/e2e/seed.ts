// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { DataFactory, Store } from "n3";
import { HealthDocument } from "../../../src/model";
import { toTurtle } from "../../../src/serialise";

export async function healthDocuments(root: string) {
  const url = `${root}health/record.ttl`;
  const document = new HealthDocument(new Store(), DataFactory);
  document.mintHealthRecord(`${url}#record`);
  for (let index = 0; index < 12; index++) {
    document.mintObservation(`${url}#obs-${index}`).measuredValue = 60 + index;
  }
  return {
    url,
    documents: {
      [`${root}health/`]: "",
      [url]: await toTurtle(document),
    },
  };
}
