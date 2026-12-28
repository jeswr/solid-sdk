// AUTHORED-BY Codex GPT-6.1-Sol
export {
  type PreparedDocument,
  type SearchDocument,
  type SearchHit,
  SearchIndex,
} from "./search-index";
export { createPassage, createSnippet, type HighlightRange, type SearchSnippet } from "./snippet";
export {
  SearchIndexError,
  type SearchIndexErrorCode,
  type SearchToken,
  tokenize,
  tokenizePieces,
} from "./text";
