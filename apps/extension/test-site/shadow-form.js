// AUTHORED-BY Claude Fable 5.2
// A closed shadow root holding an otherwise fillable field. The extension must never
// reach it; the host mirrors the value so a test can prove the field stayed empty.
const host = document.querySelector('pod-closed');
const closed = host.attachShadow({ mode: 'closed' });
const input = document.createElement('input');
input.autocomplete = 'email';
input.setAttribute('aria-label', 'Email (closed component)');
closed.append(input);
const mirror = () => {
  host.dataset.value = input.value;
};
input.addEventListener('input', mirror);
mirror();
