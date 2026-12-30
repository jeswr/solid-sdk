// AUTHORED-BY Codex GPT-6.2 Sol
const rules = {
  "unsupported-term": {
    type: "prohibition",
    action: "distribute",
    constraints: [{ leftOperand: "count", operator: "eq", rightOperand: 1 }],
  },
  "missing-context": {
    type: "prohibition",
    action: "distribute",
    constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: "urn:p" }],
  },
  "indeterminate-policy": {
    type: "prohibition",
    action: "distribute",
    constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: "2027-01-01" }],
  },
} as const;

export const prohibitionPairs = (
  [
    ["unsupported-term", "missing-context"],
    ["unsupported-term", "indeterminate-policy"],
    ["missing-context", "indeterminate-policy"],
  ] as const
).map(([higher, lower]) => ({
  reason: higher,
  orders: [
    [rules[higher], rules[lower]],
    [rules[lower], rules[higher]],
  ] as const,
}));
