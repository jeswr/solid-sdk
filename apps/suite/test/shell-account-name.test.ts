// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { accountNameFromAddress } from "../src/shell/lib/account-name";

describe("the name of an account whose profile has none", () => {
  it.each([
    ["https://pod.example/fern/profile/card#me", "https://pod.example/fern/", "fern"],
    ["https://fern.pod.example/profile/card#me", "https://fern.pod.example/", "fern"],
    // The pod's address is a made-up identifier, so the account ID names the person.
    [
      "https://id.example/fern",
      "https://storage.example/0b9d9f5e-7f0c-4a53-9d5a-7a2f6a0b1c2d/",
      "fern",
    ],
    ["https://pod.example/zo%C3%AB/profile/card#me", "https://pod.example/zo%C3%AB/", "zoë"],
    ["https://pod.example/50%/card#me", "https://pod.example/50%/", "50%"],
    // Nothing personal in the address: the host, never "card" or the whole address.
    ["https://fern.example/profile/card#me", "https://fern.example/", "fern.example"],
    ["https://www.fern.example/profile/card#me", "https://www.fern.example/", "www.fern.example"],
    ["http://127.0.0.1:3000/profile/card#me", "http://127.0.0.1:3000/", "127.0.0.1:3000"],
    ["not an address", "nor this", "not an address"],
  ])("%s with storage %s is %s", (webId, storage, expected) => {
    expect(accountNameFromAddress(webId, storage)).toBe(expected);
  });

  it("cuts a very long part short", () => {
    const long = "z".repeat(90);
    expect(
      accountNameFromAddress(`https://pod.example/${long}/card#me`, `https://pod.example/${long}/`),
    ).toBe("z".repeat(40));
  });
});
