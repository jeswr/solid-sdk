// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
export const AGENT_NAME = "Errand";
export const PRINCIPAL = { name: "Sam", email: "sam@example.test", card: "Card ending 4417" };

export const PERSONAS = [
  { id: "personal", name: "Personal", detail: "sam@example.test" },
  { id: "work", name: "Work", detail: "sam@work.example.test" },
];

export const SIGN_INS = [
  {
    site: "Stride & Co",
    account: "sam@example.test",
    method: "Password",
    source: "Errand vault",
    lastUsed: "Today",
    keep: true,
  },
  {
    site: "Stride & Co",
    account: "sam.work@example.test",
    method: "Passkey",
    source: "Password manager",
    lastUsed: "Oct 2",
    keep: false,
  },
  {
    site: "Peak Supply",
    account: "sam@example.test",
    method: "Signs in with the identity provider",
    source: "Errand vault",
    lastUsed: "Nov 1",
    keep: true,
  },
  {
    site: "North Bank",
    account: "Sam (customer 4471)",
    method: "Passkey",
    source: "Errand vault",
    lastUsed: "Never",
    keep: false,
  },
];
