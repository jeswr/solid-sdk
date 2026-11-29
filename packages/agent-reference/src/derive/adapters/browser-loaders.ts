// AUTHORED-BY Codex GPT-6.2 Sol
function unavailable(): never {
  throw new Error("not available in a browser");
}

export {
  unavailable as loadSparqAggregate,
  unavailable as loadSparqZkQuery,
  unavailable as loadSparqZkResult,
};
