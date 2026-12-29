import type { IssuerProvider } from "./IssuerProvider.js";
import { IssuerRequestCancelledError } from "./IssuerRequestCancelledError.js";
import { ReactiveAuthenticationError } from "./ReactiveAuthenticationError.js";
import type { HttpOptions } from "./transport.js";
import type { WebIdPicker } from "./WebIdPicker.js";
import { WebIdRequestCancelledError } from "./WebIdRequestCancelledError.js";
import { issuersFromWebId } from "./webId.js";

const onlyOnce = { once: true };
const html = `
<dialog aria-labelledby="picker-title">
    <fieldset>
        <legend id="picker-title">
            <slot name="legend">Authorization Server URI required</slot>
        </legend>
        <p>
            <span>
                <slot name="description">The application needs an Authorization Server URI so it can handle the following request URI.</slot>
            </span>
            <details>
                <summary>
                    <slot name="summary">Request URI</slot>
                </summary>
                <code></code>
            </details>
        </p>
        <form method="dialog">
            <label>
                <span>
                    <slot name="inputlabel">Authorization Server URI</slot>
                </span>
                <input autofocus required type="url" list="autocomplete">
                <datalist id="autocomplete"></datalist>
            </label>
            <button>
                <slot name="ok-button">OK</slot>
            </button>
            <button type="button" id="webid" hidden disabled accesskey="w">
                <slot name="webid-button">Use <u>W</u>ebID</slot>
            </button>
            <button type="button" id="cancel">
                <slot name="cancel-button">Cancel</slot>
            </button>
        </form>
        <p id="lookup-error" role="alert"></p>
        <slot name="webid-picker"></slot>
    </fieldset>
</dialog>
`;

/**
 * A web component (custom HTML element) that prompts the user for the URI of the authorization server (identity provider) to use for a request.
 *
 * @remarks
 * This element is not {@link customElements.define defined} when importing the module. Import {@link registerElements} to define it.
 *
 * See the {@link getIssuer} method for integrating this element into your application.
 */
export class IdpPicker extends HTMLElement implements IssuerProvider {
  #dialog!: HTMLDialogElement;
  #input!: HTMLInputElement;
  #code!: HTMLElement;
  #webIdButton!: HTMLButtonElement;
  #lookupError!: HTMLElement;
  #webIdPicker: WebIdPicker | null = null;
  #suggestion = "";
  #request: Request | undefined;

  /** Network options for WebID profile retrieval (non-reactive transport by default). */
  http?: HttpOptions;

  /** @ignore */
  connectedCallback() {
    if (this.#dialog) return;
    const template = this.ownerDocument.createElement("template");
    template.innerHTML = html;

    const shadow = this.attachShadow({ mode: "closed" });
    shadow.appendChild(this.ownerDocument.importNode(template.content, true));

    this.#dialog = shadow.querySelector("dialog")!;
    this.#input = shadow.querySelector("input")!;
    this.#code = shadow.querySelector("code")!;
    this.#webIdPicker = this.querySelector(":scope > webid-picker[slot='webid-picker']");
    this.#lookupError = shadow.querySelector<HTMLElement>("#lookup-error")!;
    this.#webIdButton = shadow.querySelector<HTMLButtonElement>("#webid")!;

    shadow
      .querySelector("form")!
      .addEventListener("submit", () => (this.#dialog.returnValue = this.#input.value));
    shadow.querySelector("#cancel")!.addEventListener("click", () => this.#dialog.close());
    this.#webIdButton.addEventListener("click", this.#useWebId.bind(this));

    // Options cannot be slotted into a datalist
    for (const option of this.querySelectorAll(":scope > option")) {
      shadow.querySelector("datalist")!.appendChild(option.cloneNode());
    }

    this.#webIdButton.disabled = this.#webIdButton.hidden = this.#webIdPicker === null;
  }

  /** Pre-fills the input, e.g. with an issuer hint from the application URL, leaving confirmation to the user. */
  suggest(issuer: URL): void {
    this.#suggestion = issuer.href;
  }

  async getIssuer(request: Request): Promise<URL> {
    return await navigator.locks.request(
      "IdpPicker.getIssuer",
      { signal: request.signal },
      async (_) => {
        request.signal.throwIfAborted();
        const controller = new AbortController();
        this.#request = new Request(request.clone(), {
          signal: AbortSignal.any([request.signal, controller.signal]),
        });
        try {
          this.#lookupError.textContent = "";
          this.#input.value = this.#suggestion;
          this.#code.innerText = request.url;
          this.#dialog.returnValue = "";
          this.#webIdButton.disabled = this.#webIdPicker === null;
          this.#dialog.showModal();

          const { promise, reject, resolve } = Promise.withResolvers<URL>();

          const onClose = () => {
            request.signal.removeEventListener("abort", onAbort);
            if (this.#dialog.returnValue !== "") {
              resolve(new URL(this.#dialog.returnValue));
            } else {
              reject(new IssuerRequestCancelledError(request));
            }
          };
          const onAbort = () => {
            this.#dialog.removeEventListener("close", onClose);
            this.#dialog.close();
            reject(request.signal.reason);
          };

          request.signal.addEventListener("abort", onAbort, onlyOnce);
          this.#dialog.addEventListener("close", onClose, onlyOnce);

          return await promise;
        } finally {
          controller.abort();
          this.#request = undefined;
        }
      },
    );
  }

  async #useWebId() {
    const request = this.#request;
    if (request === undefined || request.signal.aborted) return;
    this.#webIdButton.disabled = true;
    this.#lookupError.textContent = "";
    try {
      const webid = await this.#webIdPicker!.getWebId(request);
      if (request.signal.aborted) return;
      const [issuer] = await issuersFromWebId(webid, request.signal, this.http);
      if (request.signal.aborted) return;
      if (issuer === undefined)
        throw new ReactiveAuthenticationError("WebID profile lacks OIDC issuer");
      this.#input.value = issuer.href;
    } catch (error) {
      if (!request.signal.aborted && !(error instanceof WebIdRequestCancelledError)) {
        this.#lookupError.textContent =
          "Could not find a sign-in provider. Try again or enter the issuer URL.";
      }
    } finally {
      if (!request.signal.aborted) {
        this.#webIdButton.disabled = false;
        this.#input.focus();
      }
    }
  }
}
