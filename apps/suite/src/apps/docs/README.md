<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->

# Docs collaboration compatibility

The editor schema now includes a `comment` mark. A writable editor adds it when
posting a new comment if the selected Yjs range still matches the captured text.
Loading existing threads only decorates the editor. Approximate quote matches
never change shared marks or saved selectors.

During a rolling deployment, older tabs without this mark in their schema can
stop rendering updates after another editor adds a comment. The bundled
y-tiptap 3.0.10 leaves the unknown content in Yjs. Reload the tab with the
updated bundle to resume editing.
