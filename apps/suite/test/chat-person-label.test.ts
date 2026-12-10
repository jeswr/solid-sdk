// AUTHORED-BY Claude Opus 5.5
import { expect, it } from "vitest";
import { personLabel } from "../src/apps/chat/lib/text";

// The plain label shown for a person whose profile has no name: never their WebID.
it("labels a person by host, and by user segment on a shared host", () => {
  expect(personLabel("https://bob.example/#me")).toBe("bob.example");
  expect(personLabel("https://alice.example/profile/card#me")).toBe("alice.example");
  expect(personLabel("https://pod.example/alice/profile/card#me")).toBe("alice (pod.example)");
  expect(personLabel("https://pod.example/Profile/Users/al%20ice/#me")).toBe(
    "al ice (pod.example)",
  );
  expect(personLabel("http://localhost:3000/card.ttl#me")).toBe("localhost:3000");
  expect(personLabel("https://pod.example/%E0%A4%A/card#me")).toBe("pod.example");
  expect(personLabel(`https://pod.example/${"x".repeat(60)}/card#me`)).toBe(
    `${"x".repeat(40)} (pod.example)`,
  );
});

it("labels anything that is not a web address as Someone", () => {
  expect(personLabel("not a url")).toBe("Someone");
  expect(personLabel("urn:uuid:1234")).toBe("Someone");
  expect(personLabel("mailto:bob@example.org")).toBe("Someone");
});
