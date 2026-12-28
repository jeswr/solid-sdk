// AUTHORED-BY GPT-6.1-Sol (Codex)
// Only dynamically registered on granted origins. The stub still asks the SW before enabling.
// Chrome doesn't say which of the two scripts runs first: the flag covers this one being first.
window.__solidGrantPatch = true;
window.dispatchEvent(new window.CustomEvent('solid-extension:grant-patch'));

export {};
