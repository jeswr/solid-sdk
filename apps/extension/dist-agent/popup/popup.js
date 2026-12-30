/*! For license information please see popup.js.LICENSE.txt */
(()=>{"use strict";const e=globalThis,t=e.ShadowRoot&&(void 0===e.ShadyCSS||e.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,n=Symbol(),i=new WeakMap;class s{constructor(e,t,i){if(this._$cssResult$=!0,i!==n)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=e,this.t=t}get styleSheet(){let e=this.o;const n=this.t;if(t&&void 0===e){const t=void 0!==n&&1===n.length;t&&(e=i.get(n)),void 0===e&&((this.o=e=new CSSStyleSheet).replaceSync(this.cssText),t&&i.set(n,e))}return e}toString(){return this.cssText}}const r=(e,...t)=>{const i=1===e.length?e[0]:t.reduce((t,n,i)=>t+(e=>{if(!0===e._$cssResult$)return e.cssText;if("number"==typeof e)return e;throw Error("Value passed to 'css' function must be a 'css' function result: "+e+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(n)+e[i+1],e[0]);return new s(i,e,n)},o=(n,i)=>{if(t)n.adoptedStyleSheets=i.map(e=>e instanceof CSSStyleSheet?e:e.styleSheet);else for(const t of i){const i=document.createElement("style"),s=e.litNonce;void 0!==s&&i.setAttribute("nonce",s),i.textContent=t.cssText,n.appendChild(i)}},a=t?e=>e:e=>e instanceof CSSStyleSheet?(e=>{let t="";for(const n of e.cssRules)t+=n.cssText;return(e=>new s("string"==typeof e?e:e+"",void 0,n))(t)})(e):e,{is:l,defineProperty:d,getOwnPropertyDescriptor:c,getOwnPropertyNames:u,getOwnPropertySymbols:h,getPrototypeOf:p}=Object,m=globalThis,f=m.trustedTypes,g=f?f.emptyScript:"",v=m.reactiveElementPolyfillSupport,b=(e,t)=>e,y={toAttribute(e,t){switch(t){case Boolean:e=e?g:null;break;case Object:case Array:e=null==e?e:JSON.stringify(e)}return e},fromAttribute(e,t){let n=e;switch(t){case Boolean:n=null!==e;break;case Number:n=null===e?null:Number(e);break;case Object:case Array:try{n=JSON.parse(e)}catch(e){n=null}}return n}},w=(e,t)=>!l(e,t),$={attribute:!0,type:String,converter:y,reflect:!1,useDefault:!1,hasChanged:w};Symbol.metadata??=Symbol("metadata"),m.litPropertyMetadata??=new WeakMap;class _ extends HTMLElement{static addInitializer(e){this._$Ei(),(this.l??=[]).push(e)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(e,t=$){if(t.state&&(t.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(e)&&((t=Object.create(t)).wrapped=!0),this.elementProperties.set(e,t),!t.noAccessor){const n=Symbol(),i=this.getPropertyDescriptor(e,n,t);void 0!==i&&d(this.prototype,e,i)}}static getPropertyDescriptor(e,t,n){const{get:i,set:s}=c(this.prototype,e)??{get(){return this[t]},set(e){this[t]=e}};return{get:i,set(t){const r=i?.call(this);s?.call(this,t),this.requestUpdate(e,r,n)},configurable:!0,enumerable:!0}}static getPropertyOptions(e){return this.elementProperties.get(e)??$}static _$Ei(){if(this.hasOwnProperty(b("elementProperties")))return;const e=p(this);e.finalize(),void 0!==e.l&&(this.l=[...e.l]),this.elementProperties=new Map(e.elementProperties)}static finalize(){if(this.hasOwnProperty(b("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(b("properties"))){const e=this.properties,t=[...u(e),...h(e)];for(const n of t)this.createProperty(n,e[n])}const e=this[Symbol.metadata];if(null!==e){const t=litPropertyMetadata.get(e);if(void 0!==t)for(const[e,n]of t)this.elementProperties.set(e,n)}this._$Eh=new Map;for(const[e,t]of this.elementProperties){const n=this._$Eu(e,t);void 0!==n&&this._$Eh.set(n,e)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(e){const t=[];if(Array.isArray(e)){const n=new Set(e.flat(1/0).reverse());for(const e of n)t.unshift(a(e))}else void 0!==e&&t.push(a(e));return t}static _$Eu(e,t){const n=t.attribute;return!1===n?void 0:"string"==typeof n?n:"string"==typeof e?e.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(e=>this.enableUpdating=e),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(e=>e(this))}addController(e){(this._$EO??=new Set).add(e),void 0!==this.renderRoot&&this.isConnected&&e.hostConnected?.()}removeController(e){this._$EO?.delete(e)}_$E_(){const e=new Map,t=this.constructor.elementProperties;for(const n of t.keys())this.hasOwnProperty(n)&&(e.set(n,this[n]),delete this[n]);e.size>0&&(this._$Ep=e)}createRenderRoot(){const e=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return o(e,this.constructor.elementStyles),e}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(e=>e.hostConnected?.())}enableUpdating(e){}disconnectedCallback(){this._$EO?.forEach(e=>e.hostDisconnected?.())}attributeChangedCallback(e,t,n){this._$AK(e,n)}_$ET(e,t){const n=this.constructor.elementProperties.get(e),i=this.constructor._$Eu(e,n);if(void 0!==i&&!0===n.reflect){const s=(void 0!==n.converter?.toAttribute?n.converter:y).toAttribute(t,n.type);this._$Em=e,null==s?this.removeAttribute(i):this.setAttribute(i,s),this._$Em=null}}_$AK(e,t){const n=this.constructor,i=n._$Eh.get(e);if(void 0!==i&&this._$Em!==i){const e=n.getPropertyOptions(i),s="function"==typeof e.converter?{fromAttribute:e.converter}:void 0!==e.converter?.fromAttribute?e.converter:y;this._$Em=i;const r=s.fromAttribute(t,e.type);this[i]=r??this._$Ej?.get(i)??r,this._$Em=null}}requestUpdate(e,t,n,i=!1,s){if(void 0!==e){const r=this.constructor;if(!1===i&&(s=this[e]),n??=r.getPropertyOptions(e),!((n.hasChanged??w)(s,t)||n.useDefault&&n.reflect&&s===this._$Ej?.get(e)&&!this.hasAttribute(r._$Eu(e,n))))return;this.C(e,t,n)}!1===this.isUpdatePending&&(this._$ES=this._$EP())}C(e,t,{useDefault:n,reflect:i,wrapped:s},r){n&&!(this._$Ej??=new Map).has(e)&&(this._$Ej.set(e,r??t??this[e]),!0!==s||void 0!==r)||(this._$AL.has(e)||(this.hasUpdated||n||(t=void 0),this._$AL.set(e,t)),!0===i&&this._$Em!==e&&(this._$Eq??=new Set).add(e))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(e){Promise.reject(e)}const e=this.scheduleUpdate();return null!=e&&await e,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(const[e,t]of this._$Ep)this[e]=t;this._$Ep=void 0}const e=this.constructor.elementProperties;if(e.size>0)for(const[t,n]of e){const{wrapped:e}=n,i=this[t];!0!==e||this._$AL.has(t)||void 0===i||this.C(t,void 0,n,i)}}let e=!1;const t=this._$AL;try{e=this.shouldUpdate(t),e?(this.willUpdate(t),this._$EO?.forEach(e=>e.hostUpdate?.()),this.update(t)):this._$EM()}catch(t){throw e=!1,this._$EM(),t}e&&this._$AE(t)}willUpdate(e){}_$AE(e){this._$EO?.forEach(e=>e.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(e)),this.updated(e)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(e){return!0}update(e){this._$Eq&&=this._$Eq.forEach(e=>this._$ET(e,this[e])),this._$EM()}updated(e){}firstUpdated(e){}}_.elementStyles=[],_.shadowRootOptions={mode:"open"},_[b("elementProperties")]=new Map,_[b("finalized")]=new Map,v?.({ReactiveElement:_}),(m.reactiveElementVersions??=[]).push("2.1.2");const k=globalThis,S=e=>e,E=k.trustedTypes,x=E?E.createPolicy("lit-html",{createHTML:e=>e}):void 0,A="$lit$",C=`lit$${Math.random().toFixed(9).slice(2)}$`,I="?"+C,L=`<${I}>`,j=document,N=()=>j.createComment(""),T=e=>null===e||"object"!=typeof e&&"function"!=typeof e,D=Array.isArray,O="[ \t\n\f\r]",U=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,M=/-->/g,P=/>/g,R=RegExp(`>|${O}(?:([^\\s"'>=/]+)(${O}*=${O}*(?:[^ \t\n\f\r"'\`<>=]|("|')|))|$)`,"g"),F=/'/g,q=/"/g,z=/^(?:script|style|textarea|title)$/i,W=e=>(t,...n)=>({_$litType$:e,strings:t,values:n}),V=W(1),H=(W(2),W(3),Symbol.for("lit-noChange")),B=Symbol.for("lit-nothing"),Y=new WeakMap,G=j.createTreeWalker(j,129);function K(e,t){if(!D(e)||!e.hasOwnProperty("raw"))throw Error("invalid template strings array");return void 0!==x?x.createHTML(t):t}const Z=(e,t)=>{const n=e.length-1,i=[];let s,r=2===t?"<svg>":3===t?"<math>":"",o=U;for(let t=0;t<n;t++){const n=e[t];let a,l,d=-1,c=0;for(;c<n.length&&(o.lastIndex=c,l=o.exec(n),null!==l);)c=o.lastIndex,o===U?"!--"===l[1]?o=M:void 0!==l[1]?o=P:void 0!==l[2]?(z.test(l[2])&&(s=RegExp("</"+l[2],"g")),o=R):void 0!==l[3]&&(o=R):o===R?">"===l[0]?(o=s??U,d=-1):void 0===l[1]?d=-2:(d=o.lastIndex-l[2].length,a=l[1],o=void 0===l[3]?R:'"'===l[3]?q:F):o===q||o===F?o=R:o===M||o===P?o=U:(o=R,s=void 0);const u=o===R&&e[t+1].startsWith("/>")?" ":"";r+=o===U?n+L:d>=0?(i.push(a),n.slice(0,d)+A+n.slice(d)+C+u):n+C+(-2===d?t:u)}return[K(e,r+(e[n]||"<?>")+(2===t?"</svg>":3===t?"</math>":"")),i]};class J{constructor({strings:e,_$litType$:t},n){let i;this.parts=[];let s=0,r=0;const o=e.length-1,a=this.parts,[l,d]=Z(e,t);if(this.el=J.createElement(l,n),G.currentNode=this.el.content,2===t||3===t){const e=this.el.content.firstChild;e.replaceWith(...e.childNodes)}for(;null!==(i=G.nextNode())&&a.length<o;){if(1===i.nodeType){if(i.hasAttributes())for(const e of i.getAttributeNames())if(e.endsWith(A)){const t=d[r++],n=i.getAttribute(e).split(C),o=/([.?@])?(.*)/.exec(t);a.push({type:1,index:s,name:o[2],strings:n,ctor:"."===o[1]?ne:"?"===o[1]?ie:"@"===o[1]?se:te}),i.removeAttribute(e)}else e.startsWith(C)&&(a.push({type:6,index:s}),i.removeAttribute(e));if(z.test(i.tagName)){const e=i.textContent.split(C),t=e.length-1;if(t>0){i.textContent=E?E.emptyScript:"";for(let n=0;n<t;n++)i.append(e[n],N()),G.nextNode(),a.push({type:2,index:++s});i.append(e[t],N())}}}else if(8===i.nodeType)if(i.data===I)a.push({type:2,index:s});else{let e=-1;for(;-1!==(e=i.data.indexOf(C,e+1));)a.push({type:7,index:s}),e+=C.length-1}s++}}static createElement(e,t){const n=j.createElement("template");return n.innerHTML=e,n}}function Q(e,t,n=e,i){if(t===H)return t;let s=void 0!==i?n._$Co?.[i]:n._$Cl;const r=T(t)?void 0:t._$litDirective$;return s?.constructor!==r&&(s?._$AO?.(!1),void 0===r?s=void 0:(s=new r(e),s._$AT(e,n,i)),void 0!==i?(n._$Co??=[])[i]=s:n._$Cl=s),void 0!==s&&(t=Q(e,s._$AS(e,t.values),s,i)),t}class X{constructor(e,t){this._$AV=[],this._$AN=void 0,this._$AD=e,this._$AM=t}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(e){const{el:{content:t},parts:n}=this._$AD,i=(e?.creationScope??j).importNode(t,!0);G.currentNode=i;let s=G.nextNode(),r=0,o=0,a=n[0];for(;void 0!==a;){if(r===a.index){let t;2===a.type?t=new ee(s,s.nextSibling,this,e):1===a.type?t=new a.ctor(s,a.name,a.strings,this,e):6===a.type&&(t=new re(s,this,e)),this._$AV.push(t),a=n[++o]}r!==a?.index&&(s=G.nextNode(),r++)}return G.currentNode=j,i}p(e){let t=0;for(const n of this._$AV)void 0!==n&&(void 0!==n.strings?(n._$AI(e,n,t),t+=n.strings.length-2):n._$AI(e[t])),t++}}class ee{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(e,t,n,i){this.type=2,this._$AH=B,this._$AN=void 0,this._$AA=e,this._$AB=t,this._$AM=n,this.options=i,this._$Cv=i?.isConnected??!0}get parentNode(){let e=this._$AA.parentNode;const t=this._$AM;return void 0!==t&&11===e?.nodeType&&(e=t.parentNode),e}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(e,t=this){e=Q(this,e,t),T(e)?e===B||null==e||""===e?(this._$AH!==B&&this._$AR(),this._$AH=B):e!==this._$AH&&e!==H&&this._(e):void 0!==e._$litType$?this.$(e):void 0!==e.nodeType?this.T(e):(e=>D(e)||"function"==typeof e?.[Symbol.iterator])(e)?this.k(e):this._(e)}O(e){return this._$AA.parentNode.insertBefore(e,this._$AB)}T(e){this._$AH!==e&&(this._$AR(),this._$AH=this.O(e))}_(e){this._$AH!==B&&T(this._$AH)?this._$AA.nextSibling.data=e:this.T(j.createTextNode(e)),this._$AH=e}$(e){const{values:t,_$litType$:n}=e,i="number"==typeof n?this._$AC(e):(void 0===n.el&&(n.el=J.createElement(K(n.h,n.h[0]),this.options)),n);if(this._$AH?._$AD===i)this._$AH.p(t);else{const e=new X(i,this),n=e.u(this.options);e.p(t),this.T(n),this._$AH=e}}_$AC(e){let t=Y.get(e.strings);return void 0===t&&Y.set(e.strings,t=new J(e)),t}k(e){D(this._$AH)||(this._$AH=[],this._$AR());const t=this._$AH;let n,i=0;for(const s of e)i===t.length?t.push(n=new ee(this.O(N()),this.O(N()),this,this.options)):n=t[i],n._$AI(s),i++;i<t.length&&(this._$AR(n&&n._$AB.nextSibling,i),t.length=i)}_$AR(e=this._$AA.nextSibling,t){for(this._$AP?.(!1,!0,t);e!==this._$AB;){const t=S(e).nextSibling;S(e).remove(),e=t}}setConnected(e){void 0===this._$AM&&(this._$Cv=e,this._$AP?.(e))}}class te{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(e,t,n,i,s){this.type=1,this._$AH=B,this._$AN=void 0,this.element=e,this.name=t,this._$AM=i,this.options=s,n.length>2||""!==n[0]||""!==n[1]?(this._$AH=Array(n.length-1).fill(new String),this.strings=n):this._$AH=B}_$AI(e,t=this,n,i){const s=this.strings;let r=!1;if(void 0===s)e=Q(this,e,t,0),r=!T(e)||e!==this._$AH&&e!==H,r&&(this._$AH=e);else{const i=e;let o,a;for(e=s[0],o=0;o<s.length-1;o++)a=Q(this,i[n+o],t,o),a===H&&(a=this._$AH[o]),r||=!T(a)||a!==this._$AH[o],a===B?e=B:e!==B&&(e+=(a??"")+s[o+1]),this._$AH[o]=a}r&&!i&&this.j(e)}j(e){e===B?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,e??"")}}class ne extends te{constructor(){super(...arguments),this.type=3}j(e){this.element[this.name]=e===B?void 0:e}}class ie extends te{constructor(){super(...arguments),this.type=4}j(e){this.element.toggleAttribute(this.name,!!e&&e!==B)}}class se extends te{constructor(e,t,n,i,s){super(e,t,n,i,s),this.type=5}_$AI(e,t=this){if((e=Q(this,e,t,0)??B)===H)return;const n=this._$AH,i=e===B&&n!==B||e.capture!==n.capture||e.once!==n.once||e.passive!==n.passive,s=e!==B&&(n===B||i);i&&this.element.removeEventListener(this.name,this,n),s&&this.element.addEventListener(this.name,this,e),this._$AH=e}handleEvent(e){"function"==typeof this._$AH?this._$AH.call(this.options?.host??this.element,e):this._$AH.handleEvent(e)}}class re{constructor(e,t,n){this.element=e,this.type=6,this._$AN=void 0,this._$AM=t,this.options=n}get _$AU(){return this._$AM._$AU}_$AI(e){Q(this,e)}}const oe=k.litHtmlPolyfillSupport;oe?.(J,ee),(k.litHtmlVersions??=[]).push("3.3.3");const ae=globalThis;class le extends _{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){const e=super.createRenderRoot();return this.renderOptions.renderBefore??=e.firstChild,e}update(e){const t=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(e),this._$Do=((e,t,n)=>{const i=n?.renderBefore??t;let s=i._$litPart$;if(void 0===s){const e=n?.renderBefore??null;i._$litPart$=s=new ee(t.insertBefore(N(),e),e,void 0,n??{})}return s._$AI(e),s})(t,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return H}}le._$litElement$=!0,le.finalized=!0,ae.litElementHydrateSupport?.({LitElement:le});const de=ae.litElementPolyfillSupport;de?.({LitElement:le}),(ae.litElementVersions??=[]).push("4.2.2");class ce{constructor(e){}get _$AU(){return this._$AM._$AU}_$AT(e,t,n){this._$Ct=e,this._$AM=t,this._$Ci=n}_$AS(e,t){return this.update(e,t)}update(e,t){return this.render(...t)}}class ue extends ce{constructor(e){if(super(e),this.it=B,2!==e.type)throw Error(this.constructor.directiveName+"() can only be used in child bindings")}render(e){if(e===B||null==e)return this._t=void 0,this.it=e;if(e===H)return e;if("string"!=typeof e)throw Error(this.constructor.directiveName+"() called with a non-string value");if(e===this.it)return this._t;this.it=e;const t=[e];return t.raw=t,this._t={_$litType$:this.constructor.resultType,strings:t,values:[]}}}ue.directiveName="unsafeHTML",ue.resultType=1;const he=(e=>(...t)=>({_$litDirective$:e,values:t}))(ue),pe="app-shell-theme",me="undefined"!=typeof window&&"undefined"!=typeof document;function fe(e){return"system"===e?me&&"function"==typeof window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light":e}function ge(e){if(!me)return;const t=document.documentElement;t.classList.toggle("dark","dark"===e),t.style.colorScheme=e}const ve=r`
  :host {
    --jeswr-bg: var(--background, oklch(0.992 0.003 210));
    --jeswr-fg: var(--foreground, oklch(0.21 0.022 235));
    --jeswr-border: var(--border, oklch(0.91 0.012 220));
    --jeswr-muted-fg: var(--muted-foreground, oklch(0.5 0.018 230));
    --jeswr-primary: var(--primary, oklch(0.52 0.094 205));
    --jeswr-primary-fg: var(--primary-foreground, oklch(0.99 0.005 200));
    --jeswr-popover: var(--popover, oklch(1 0 0));
    --jeswr-popover-fg: var(--popover-foreground, oklch(0.21 0.022 235));
    --jeswr-destructive: var(--destructive, oklch(0.55 0.2 27));
    --jeswr-accent: var(--accent, oklch(0.94 0.03 195));
    --jeswr-accent-fg: var(--accent-foreground, oklch(0.31 0.05 215));
    --jeswr-ring: var(--ring, oklch(0.52 0.094 205));
    --jeswr-radius: var(--radius, 0.7rem);

    box-sizing: border-box;
    color: var(--jeswr-fg);
    font-family:
      ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }

  *,
  *::before,
  *::after {
    box-sizing: border-box;
  }
`,be=$e('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>'),ye=$e('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'),we=$e('<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>');function $e(e){return`<svg part="icon" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${e}</svg>`}class _e extends le{static properties={theme:{type:String,reflect:!0},resolvedTheme:{type:String,attribute:"resolved-theme",reflect:!0}};mql=null;onSystemChange=()=>this.applyTheme(this.theme,!1);static styles=[ve,r`
      :host {
        display: inline-block;
      }
      button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.375rem;
        height: 2.25rem;
        min-width: 2.25rem;
        padding: 0 0.5rem;
        border: 1px solid transparent;
        border-radius: var(--jeswr-radius);
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
      }
      button:hover {
        background: var(--jeswr-accent);
        color: var(--jeswr-accent-fg);
      }
      button:focus-visible {
        outline: 2px solid var(--jeswr-ring);
        outline-offset: 2px;
      }
      .icon {
        width: 1.25rem;
        height: 1.25rem;
      }
      .label {
        font-size: 0.875rem;
        font-weight: 500;
      }
    `];constructor(){super(),this.theme="system",this.resolvedTheme="light"}connectedCallback(){super.connectedCallback();const e=function(){if(!me)return null;try{const e=window.localStorage.getItem(pe);return"light"===e||"dark"===e||"system"===e?e:null}catch{return null}}();this.applyTheme(e??"system",!1)}disconnectedCallback(){super.disconnectedCallback(),this.teardownMediaListener()}applyTheme(e,t){this.theme=e;const n=fe(e);this.resolvedTheme=n,ge(n),t&&function(e){if(me)try{window.localStorage.setItem(pe,e)}catch{}}(e),this.syncMediaListener(e),this.dispatchEvent(new CustomEvent("theme-change",{detail:{theme:e,resolvedTheme:n},bubbles:!0,composed:!0}))}syncMediaListener(e){"system"===e&&"undefined"!=typeof window&&window.matchMedia?this.mql||(this.mql=window.matchMedia("(prefers-color-scheme: dark)"),this.mql.addEventListener("change",this.onSystemChange)):this.teardownMediaListener()}teardownMediaListener(){this.mql&&(this.mql.removeEventListener("change",this.onSystemChange),this.mql=null)}onClick=()=>{this.applyTheme(function(e){switch(e){case"light":return"dark";case"dark":return"system";default:return"light"}}(this.theme),!0)};render(){const e="dark"===this.theme?ye:"light"===this.theme?be:we,t="dark"===this.theme?"Dark":"light"===this.theme?"Light":"System";return V`
      <button
        part="button"
        type="button"
        @click=${this.onClick}
        aria-label=${`${t}: change colour theme`}
        title=${`Theme: ${t}`}
      >
        ${n=e,he(n)}
        <span part="label" class="label">${t}</span>
      </button>
    `;var n}willUpdate(e){if(e.has("theme")&&this.hasUpdated){const e=fe(this.theme);e!==this.resolvedTheme&&(this.resolvedTheme=e,ge(e)),this.syncMediaListener(this.theme)}}}function ke(e){const t=e.trim().split(/\s+/).filter(Boolean);return 0===t.length?"?":1===t.length?t[0].slice(0,2).toUpperCase():(t[0][0]+t[t.length-1][0]).toUpperCase()}"undefined"==typeof customElements||customElements.get("jeswr-theme-toggle")||customElements.define("jeswr-theme-toggle",_e);class Se extends le{static properties={webId:{type:String,attribute:"webid",reflect:!0},name:{type:String,reflect:!0},avatarUrl:{type:String,attribute:"avatar-url",reflect:!0},_open:{state:!0}};onDocPointer=e=>{e.composedPath().includes(this)||(this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0))};static styles=[ve,r`
      :host {
        display: inline-block;
        position: relative;
      }
      .trigger {
        display: inline-flex;
        align-items: center;
        gap: 0.5rem;
        height: auto;
        padding: 0.375rem 0.5rem;
        border: 1px solid transparent;
        border-radius: var(--jeswr-radius);
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
      }
      .trigger:hover {
        background: var(--jeswr-accent);
        color: var(--jeswr-accent-fg);
      }
      .trigger:focus-visible {
        outline: 2px solid var(--jeswr-ring);
        outline-offset: 2px;
      }
      .avatar {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 1.75rem;
        height: 1.75rem;
        border-radius: 9999px;
        background: var(--jeswr-accent);
        color: var(--jeswr-accent-fg);
        font-size: 0.75rem;
        font-weight: 600;
        overflow: hidden;
        flex: none;
      }
      .avatar img {
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
      .trigger-name {
        max-width: 8rem;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 0.875rem;
        font-weight: 500;
      }
      .menu {
        position: absolute;
        right: 0;
        top: calc(100% + 0.25rem);
        min-width: 16rem;
        max-width: 20rem;
        padding: 0.375rem;
        border: 1px solid var(--jeswr-border);
        border-radius: var(--jeswr-radius);
        background: var(--jeswr-popover);
        color: var(--jeswr-popover-fg);
        box-shadow: 0 4px 16px rgb(0 0 0 / 12%);
        z-index: 50;
      }
      .identity {
        display: flex;
        flex-direction: column;
        gap: 0.125rem;
        padding: 0.375rem 0.5rem;
      }
      .identity-name {
        font-weight: 500;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .identity-webid {
        font-size: 0.75rem;
        color: var(--jeswr-muted-fg);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .sep {
        height: 1px;
        margin: 0.375rem 0;
        background: var(--jeswr-border);
        border: 0;
      }
      .item {
        display: flex;
        width: 100%;
        align-items: center;
        gap: 0.5rem;
        padding: 0.5rem;
        border: 0;
        border-radius: calc(var(--jeswr-radius) - 0.25rem);
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
      }
      .item:hover {
        background: var(--jeswr-accent);
        color: var(--jeswr-accent-fg);
      }
      .item:focus-visible {
        outline: 2px solid var(--jeswr-ring);
        outline-offset: -2px;
      }
      .icon {
        width: 1rem;
        height: 1rem;
        flex: none;
      }
    `];constructor(){super(),this.webId=null,this.name=null,this.avatarUrl=null,this._open=!1}disconnectedCallback(){super.disconnectedCallback(),this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0)}toggle=()=>{this._open=!this._open,this._open?document.addEventListener("pointerdown",this.onDocPointer,!0):document.removeEventListener("pointerdown",this.onDocPointer,!0)};signOut=()=>{this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0),this.dispatchEvent(new CustomEvent("sign-out",{bubbles:!0,composed:!0}))};onKeyDown=e=>{"Escape"===e.key&&this._open&&(this.renderRoot.querySelector(".trigger")?.focus(),this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0))};render(){const e=this.name||this.webId||"Account",t=Boolean(this.name||this.webId);return V`
      <button
        part="trigger"
        class="trigger"
        type="button"
        aria-haspopup="menu"
        aria-expanded=${this._open?"true":"false"}
        aria-label="Account menu"
        @click=${this.toggle}
        @keydown=${this.onKeyDown}
      >
        <span part="avatar" class="avatar" aria-hidden="true">
          ${this.avatarUrl?V`<img src=${this.avatarUrl} alt="" />`:t?(n=e,ke(n)):"?"}
        </span>
        <span part="trigger-name" class="trigger-name">${this.name||"Signed in"}</span>
      </button>
      ${this._open?V`
              <div part="menu" class="menu" role="menu" @keydown=${this.onKeyDown}>
                <div part="identity" class="identity">
                  <span class="identity-name">${e}</span>
                  ${this.webId?V`<span part="webid" class="identity-webid">${this.webId}</span>`:B}
                </div>
                <hr class="sep" />
                <slot></slot>
                <button part="sign-out" class="item" type="button" role="menuitem" @click=${this.signOut}>
                  <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
                  </svg>
                  Sign out
                </button>
              </div>
            `:B}
    `;var n}}"undefined"==typeof customElements||customElements.get("jeswr-account-menu")||customElements.define("jeswr-account-menu",Se);const Ee=[{value:"bug",label:"Bug",emoji:"🐛",titlePrefix:"[Bug]"},{value:"feedback",label:"Feedback",emoji:"💡",titlePrefix:"[Feedback]"},{value:"help",label:"Help",emoji:"❓",titlePrefix:"[Help]"}];class xe extends le{static properties={repo:{type:String,reflect:!0},appName:{type:String,attribute:"app-name",reflect:!0},appVersion:{type:String,attribute:"app-version",reflect:!0},webId:{type:String,attribute:"webid",reflect:!0},label:{type:String,reflect:!0},submit:{attribute:!1},_open:{state:!0},_category:{state:!0},_description:{state:!0},_includeWebId:{state:!0},_phase:{state:!0},_result:{state:!0},_errorMessage:{state:!0}};#e=0;previouslyFocused=null;static styles=[ve,r`
      :host {
        display: inline-block;
      }
      .trigger {
        display: inline-flex;
        align-items: center;
        gap: 0.375rem;
        height: 2.25rem;
        padding: 0 0.625rem;
        border: 1px solid transparent;
        border-radius: var(--jeswr-radius);
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
      }
      .trigger:hover {
        background: var(--jeswr-accent);
        color: var(--jeswr-accent-fg);
      }
      .trigger:focus-visible,
      :focus-visible {
        outline: 2px solid var(--jeswr-ring);
        outline-offset: 2px;
      }
      .icon {
        width: 1rem;
        height: 1rem;
      }
      .overlay {
        position: fixed;
        inset: 0;
        z-index: 50;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1rem;
      }
      .backdrop {
        position: absolute;
        inset: 0;
        border: 0;
        padding: 0;
        background: rgb(0 0 0 / 50%);
        cursor: default;
      }
      .dialog {
        position: relative;
        width: 100%;
        max-width: 28rem;
        padding: 1.25rem;
        border: 1px solid var(--jeswr-border);
        border-radius: var(--jeswr-radius);
        background: var(--jeswr-popover);
        color: var(--jeswr-popover-fg);
        box-shadow: 0 8px 32px rgb(0 0 0 / 24%);
        outline: none;
      }
      h2 {
        margin: 0;
        font-size: 1rem;
        font-weight: 600;
      }
      form {
        display: flex;
        flex-direction: column;
        gap: 1rem;
        margin-top: 0.75rem;
      }
      fieldset {
        border: 0;
        padding: 0;
        margin: 0;
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
      }
      legend {
        font-size: 0.875rem;
        font-weight: 500;
        padding: 0;
        margin-bottom: 0.25rem;
      }
      .cats {
        display: flex;
        gap: 0.5rem;
      }
      .cat {
        flex: 1;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 0.25rem;
        padding: 0.5rem;
        border: 1px solid var(--jeswr-border);
        border-radius: calc(var(--jeswr-radius) - 0.25rem);
        font-size: 0.8125rem;
        cursor: pointer;
      }
      .cat:hover {
        background: var(--jeswr-accent);
        color: var(--jeswr-accent-fg);
      }
      .cat.selected {
        border-color: var(--jeswr-ring);
        background: var(--jeswr-accent);
        color: var(--jeswr-accent-fg);
      }
      .cat:focus-within {
        outline: 2px solid var(--jeswr-ring);
        outline-offset: 2px;
      }
      .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
        white-space: nowrap;
        border: 0;
      }
      label.field {
        display: flex;
        flex-direction: column;
        gap: 0.375rem;
        font-size: 0.875rem;
        font-weight: 500;
      }
      textarea {
        resize: vertical;
        min-height: 5rem;
        padding: 0.5rem 0.75rem;
        border: 1px solid var(--jeswr-border);
        border-radius: calc(var(--jeswr-radius) - 0.25rem);
        background: var(--jeswr-bg);
        color: var(--jeswr-fg);
        font: inherit;
        font-size: 0.875rem;
      }
      textarea:focus-visible {
        outline: 2px solid var(--jeswr-ring);
        outline-offset: 0;
      }
      .consent {
        display: flex;
        align-items: flex-start;
        gap: 0.5rem;
        font-size: 0.875rem;
        font-weight: 400;
      }
      .diag {
        font-size: 0.75rem;
        color: var(--jeswr-muted-fg);
        margin: 0;
      }
      .err {
        color: var(--jeswr-destructive);
        font-size: 0.875rem;
        margin: 0;
      }
      .actions {
        display: flex;
        justify-content: flex-end;
        gap: 0.5rem;
      }
      .btn {
        height: 2.25rem;
        padding: 0 0.875rem;
        border: 1px solid var(--jeswr-border);
        border-radius: calc(var(--jeswr-radius) - 0.25rem);
        background: transparent;
        color: inherit;
        font: inherit;
        font-size: 0.875rem;
        cursor: pointer;
      }
      .btn.ghost {
        border-color: transparent;
      }
      .btn:hover:not(:disabled) {
        background: var(--jeswr-accent);
        color: var(--jeswr-accent-fg);
      }
      .btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .btn:focus-visible {
        outline: 2px solid var(--jeswr-ring);
        outline-offset: 2px;
      }
      a {
        color: var(--jeswr-primary);
        font-weight: 500;
      }
    `];constructor(){super(),this.repo="",this.appName="",this.appVersion=null,this.webId=null,this.label="Feedback",this._open=!1,this._category="bug",this._description="",this._includeWebId=!1,this._phase="idle",this._result=null,this._errorMessage=null}disconnectedCallback(){super.disconnectedCallback(),this.previouslyFocused=null,this._open=!1,++this.#e,document.removeEventListener("keydown",this.onKeyDown,!0)}openDialog=()=>{++this.#e,this.previouslyFocused=this.shadowRoot?.activeElement??document.activeElement,this._category="bug",this._description="",this._includeWebId=!1,this._phase="idle",this._result=null,this._errorMessage=null,this._open=!0,document.addEventListener("keydown",this.onKeyDown,!0)};closeDialog=()=>{this._open&&(++this.#e,this._open=!1,document.removeEventListener("keydown",this.onKeyDown,!0),this.previouslyFocused?.focus?.(),this.previouslyFocused=null)};updated(e){if(e.has("_open")&&this._open){const e=this.renderRoot.querySelector("textarea");e?.focus()}}onKeyDown=e=>{if(!this._open)return;if("Escape"===e.key)return void this.closeDialog();if("Tab"!==e.key)return;const t=this.renderRoot.querySelector(".dialog");if(!t)return;const n=this.tabbable(t);if(0===n.length)return e.preventDefault(),void t.focus();const i=n[0],s=n[n.length-1],r=this.renderRoot.activeElement;e.shiftKey?r!==i&&r&&t.contains(r)||(e.preventDefault(),s.focus()):r!==s&&r&&t.contains(r)||(e.preventDefault(),i.focus())};tabbable(e){const t=Array.from(e.querySelectorAll('a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')),n=new Map;for(const e of t)e instanceof HTMLInputElement&&"radio"===e.type&&e.name&&(void 0===n.get(e.name)||e.checked)&&n.set(e.name,e);return t.filter(e=>!(e instanceof HTMLInputElement&&"radio"===e.type&&e.name)||n.get(e.name)===e)}buildPayload(){const e={appName:this.appName,appVersion:this.appVersion??void 0,pageUrl:"undefined"!=typeof location?location.href:void 0,userAgent:"undefined"!=typeof navigator?navigator.userAgent:void 0,webId:this._includeWebId&&this.webId?this.webId:void 0},t=function(e,t){const n=Ee.find(t=>t.value===e)??Ee[0],i=t.split("\n").map(e=>e.trim()).find(Boolean)??"",s=i.length>80?`${i.slice(0,79)}…`:i;return s?`${n.titlePrefix} ${s}`:n.titlePrefix}(this._category,this._description),n=function(e,t){const n=[];n.push(e.trim()),n.push(""),n.push("---");const i=t.appVersion?` ${t.appVersion}`:"";return n.push(`App: ${t.appName}${i}`),t.pageUrl&&n.push(`Page: ${t.pageUrl}`),t.userAgent&&n.push(`UA: ${t.userAgent}`),t.webId&&n.push(`Reporter WebID: ${t.webId}`),n.join("\n")}(this._description,e);return{repo:this.repo,category:this._category,title:t,body:n,labels:(i=this._category,["user-feedback",i]),description:this._description,diagnostics:e};var i}handleSubmit=async e=>{if(e.preventDefault(),!this._description.trim())return;const t=this.#e,n=this.buildPayload();if(this.dispatchEvent(new CustomEvent("feedback-submit",{detail:n,bubbles:!0,composed:!0})),this.submit){this._phase="submitting",this._errorMessage=null;try{const e=await this.submit(n);if(t!==this.#e)return;this._result=e,this._phase="success"}catch(e){if(t!==this.#e)return;this._errorMessage=e instanceof Error?e.message:"Could not submit feedback.",this._phase="error"}return}let i;try{i=function(e){const{repo:t,title:n,body:i,labels:s}=e;if(!function(e){if("string"!=typeof e)return!1;if(!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/.test(e))return!1;const t=e.slice(e.indexOf("/")+1);return"."!==t&&".."!==t}(t))throw new Error(`Invalid GitHub repo "${t}" — expected "owner/repo" (alphanumerics, ., _, -).`);const r=new URLSearchParams;return r.set("title",n),r.set("body",i),s.length>0&&r.set("labels",s.join(",")),`https://github.com/${t}/issues/new?${r.toString()}`}({repo:n.repo,title:n.title,body:n.body,labels:n.labels})}catch(e){return this._errorMessage=e instanceof Error?e.message:"Could not build the issue link.",void(this._phase="error")}"undefined"!=typeof window&&window.open(i,"_blank","noopener,noreferrer"),this.closeDialog()};renderSuccessBody(e){return V`
      <div style="margin-top:0.75rem; display:flex; flex-direction:column; gap:0.75rem; font-size:0.875rem;">
        <p style="margin:0;">
          Thanks — tracked as
          <a href=${e.url} target="_blank" rel="noopener noreferrer">#${e.number}</a>.
        </p>
        <div class="actions">
          <button class="btn" type="button" @click=${this.closeDialog}>Close</button>
        </div>
      </div>
    `}renderCategoryChooser(){return V`
      <fieldset>
        <legend>What is this about?</legend>
        <div class="cats">
          ${Ee.map(e=>{const t=this._category===e.value;return V`
              <label class=${t?"cat selected":"cat"}>
                <input
                  class="sr-only"
                  type="radio"
                  name="jeswr-feedback-category"
                  .value=${e.value}
                  .checked=${t}
                  @change=${()=>{this._category=e.value}}
                />
                <span aria-hidden="true">${e.emoji}</span>
                <span>${e.label}</span>
              </label>
            `})}
        </div>
      </fieldset>
    `}renderForm(e){const t="submitting"===this._phase?"Sending…":this.submit?"Send feedback":"Open issue on GitHub";return V`
      <form @submit=${this.handleSubmit}>
        ${this.renderCategoryChooser()}

        <label class="field">
          Tell us more
          <textarea
            required
            rows="4"
            placeholder="Describe the bug, idea, or question…"
            .value=${this._description}
            @input=${e=>{this._description=e.target.value}}
          ></textarea>
        </label>

        ${this.webId?V`
                <label class="consent">
                  <input
                    type="checkbox"
                    .checked=${this._includeWebId}
                    @change=${e=>{this._includeWebId=e.target.checked}}
                  />
                  <span>Include my WebID so the maintainer can follow up</span>
                </label>
              `:B}

        <p class="diag">
          We attach basic diagnostics: app name + version (${this.appName||"this app"}${e})
          and the current page URL.
        </p>

        ${"error"===this._phase&&this._errorMessage?V`<p class="err" role="alert">${this._errorMessage}</p>`:B}

        <div class="actions">
          <button
            class="btn ghost"
            type="button"
            @click=${this.closeDialog}
            ?disabled=${"submitting"===this._phase}
          >
            Cancel
          </button>
          <button
            class="btn"
            type="submit"
            ?disabled=${!this._description.trim()||"submitting"===this._phase}
          >
            ${t}
          </button>
        </div>
      </form>
    `}renderDialog(){const e=this.appVersion?` ${this.appVersion}`:"";return V`
      <div part="overlay" class="overlay">
        <button
          part="backdrop"
          class="backdrop"
          type="button"
          tabindex="-1"
          aria-label="Close feedback dialog"
          @click=${this.closeDialog}
        ></button>
        <div
          part="dialog"
          class="dialog"
          role="dialog"
          aria-modal="true"
          aria-label=${`Feedback on ${this.appName||"this app"}`}
          tabindex="-1"
        >
          <h2 part="title">
            ${"success"===this._phase?"Thanks for the feedback":`Feedback on ${this.appName||"this app"}`}
          </h2>
          ${"success"===this._phase&&this._result?this.renderSuccessBody(this._result):this.renderForm(e)}
        </div>
      </div>
    `}render(){return V`
      <button
        part="trigger"
        class="trigger"
        type="button"
        aria-label=${this.label}
        @click=${this.openDialog}
      >
        <svg part="icon" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          <path d="M12 7v4M12 14h.01" />
        </svg>
        <span part="label">${this.label}</span>
      </button>
      ${this._open?this.renderDialog():B}
    `}}"undefined"==typeof customElements||customElements.get("jeswr-feedback-button")||customElements.define("jeswr-feedback-button",xe);const Ae="undefined"!=typeof globalThis&&"function"==typeof globalThis.fetch?globalThis.fetch.bind(globalThis):void 0;class Ce extends le{static properties={controller:{attribute:!1},initialWebId:{type:String,attribute:"initial-webid"},webIdLabel:{type:String,attribute:"webid-label",reflect:!0},subtitle:{type:String,reflect:!0},addAccountLabel:{type:String,attribute:"add-account-label",reflect:!0},autoRestore:{attribute:"auto-restore",reflect:!0,converter:{fromAttribute:e=>{if(null===e)return!0;const t=e.trim().toLowerCase();return!("false"===t||"0"===t||"off"===t||"no"===t)},toAttribute:e=>e?null:"false"}},heading:{type:String},_phase:{state:!0},_webIdInput:{state:!0},_error:{state:!0},_showInput:{state:!0}};#t=Ae;#n=!1;#i=!1;#s=0;get fetch(){return this.controller?.authenticatedFetch??this.#r()}get publicFetch(){return this.controller?.publicFetch??this.#r()}get webId(){return this.controller?.webId??null}#r(){return this.#t?this.#t:()=>Promise.reject(new Error("No fetch available in this environment"))}static styles=[ve,r`
      :host {
        display: block;
      }
      .panel {
        display: flex;
        flex-direction: column;
        gap: 1rem;
        width: 100%;
        max-width: 26rem;
        padding: 1.5rem;
        border: 1px solid var(--jeswr-border);
        border-radius: var(--jeswr-radius);
        background: var(--jeswr-popover);
        color: var(--jeswr-popover-fg);
      }
      h2 {
        margin: 0;
        font-size: 1.125rem;
        font-weight: 600;
      }
      .subtle {
        margin: 0;
        font-size: 0.875rem;
        color: var(--jeswr-muted-fg);
      }
      .restoring {
        display: flex;
        align-items: center;
        gap: 0.625rem;
        font-size: 0.9375rem;
        color: var(--jeswr-muted-fg);
      }
      .spinner {
        width: 1.125rem;
        height: 1.125rem;
        border: 2px solid var(--jeswr-border);
        border-top-color: var(--jeswr-primary);
        border-radius: 9999px;
        animation: spin 0.7s linear infinite;
        flex: none;
      }
      @keyframes spin {
        to {
          transform: rotate(360deg);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .spinner {
          animation-duration: 2s;
        }
      }
      .accounts {
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
      }
      .account {
        display: flex;
        align-items: center;
        gap: 0.625rem;
        width: 100%;
        padding: 0.5rem 0.625rem;
        border: 1px solid var(--jeswr-border);
        border-radius: calc(var(--jeswr-radius) - 0.25rem);
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
      }
      .account:hover:not(:disabled) {
        background: var(--jeswr-accent);
        color: var(--jeswr-accent-fg);
      }
      .account:focus-visible {
        outline: 2px solid var(--jeswr-ring);
        outline-offset: 2px;
      }
      .account:disabled {
        opacity: 0.6;
        cursor: not-allowed;
      }
      .avatar {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 2rem;
        height: 2rem;
        border-radius: 9999px;
        background: var(--jeswr-accent);
        color: var(--jeswr-accent-fg);
        font-size: 0.8125rem;
        font-weight: 600;
        overflow: hidden;
        flex: none;
      }
      .avatar img {
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
      .account-text {
        display: flex;
        flex-direction: column;
        gap: 0.0625rem;
        min-width: 0;
      }
      .account-name {
        font-weight: 500;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .account-webid {
        font-size: 0.75rem;
        color: var(--jeswr-muted-fg);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      form {
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
      }
      label.field {
        display: flex;
        flex-direction: column;
        gap: 0.375rem;
        font-size: 0.875rem;
        font-weight: 500;
      }
      input[type="url"] {
        height: 2.5rem;
        padding: 0 0.75rem;
        border: 1px solid var(--jeswr-border);
        border-radius: calc(var(--jeswr-radius) - 0.25rem);
        background: var(--jeswr-bg);
        color: var(--jeswr-fg);
        font: inherit;
        font-size: 0.9375rem;
      }
      input[type="url"]:focus-visible {
        outline: 2px solid var(--jeswr-ring);
        outline-offset: 0;
      }
      .btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.5rem;
        height: 2.5rem;
        padding: 0 1rem;
        border: 1px solid transparent;
        border-radius: calc(var(--jeswr-radius) - 0.25rem);
        background: var(--jeswr-primary);
        color: var(--jeswr-primary-fg);
        font: inherit;
        font-size: 0.9375rem;
        font-weight: 500;
        cursor: pointer;
      }
      .btn.secondary {
        background: transparent;
        color: inherit;
        border-color: var(--jeswr-border);
      }
      .btn:hover:not(:disabled) {
        filter: brightness(0.96);
      }
      .btn.secondary:hover:not(:disabled) {
        background: var(--jeswr-accent);
        color: var(--jeswr-accent-fg);
        filter: none;
      }
      .btn:disabled {
        opacity: 0.6;
        cursor: not-allowed;
      }
      .btn:focus-visible {
        outline: 2px solid var(--jeswr-ring);
        outline-offset: 2px;
      }
      .linkish {
        align-self: flex-start;
        padding: 0;
        border: 0;
        background: transparent;
        color: var(--jeswr-primary);
        font: inherit;
        font-size: 0.875rem;
        font-weight: 500;
        cursor: pointer;
      }
      .linkish:focus-visible {
        outline: 2px solid var(--jeswr-ring);
        outline-offset: 2px;
      }
      .err {
        margin: 0;
        color: var(--jeswr-destructive);
        font-size: 0.875rem;
      }
      .signed-in {
        display: flex;
        flex-direction: column;
        gap: 0.875rem;
      }
      .identity {
        display: flex;
        align-items: center;
        gap: 0.625rem;
      }
      .identity .account-webid {
        word-break: break-all;
        white-space: normal;
      }
    `];constructor(){super(),this.initialWebId="",this.webIdLabel="Your WebID",this.subtitle="Sign in with your Solid identity (WebID).",this.addAccountLabel="Use a different WebID",this.autoRestore=!0,this.heading="Sign in",this._phase="idle",this._webIdInput="",this._error=null,this._showInput=!1}connectedCallback(){super.connectedCallback(),this.#i||(this._webIdInput=this.initialWebId||""),this.#o(),this.#a()}disconnectedCallback(){super.disconnectedCallback(),this.#s++,"restoring"!==this._phase&&"authenticating"!==this._phase||(this.#n=!1)}#o(){const e=this.controller;e&&(e.webId?this._phase="authenticated":"authenticated"!==this._phase&&"authenticating"!==this._phase||(this._phase="idle"))}willUpdate(e){if(e.has("initialWebId")&&!this.#i&&(this._webIdInput=this.initialWebId||""),!e.has("controller"))return;const t=e.get("controller");if(t&&t!==this.controller){const e=t.webId??null;this.#s++,this.#n=!1,this._phase="idle",this._error=null,this._showInput=!1,null!==e&&null===this.webId&&this.#l()}this.#a()}#a(){if(this.#n)return;const e=this.controller;if(!e)return;if(this.#n=!0,e.webId)return this._phase="authenticated",void this.#l();if(!this.autoRestore)return void(this._phase="idle");const t=this.#s;this._phase="restoring",this._error=null,e.restore().then(e=>{t===this.#s&&("restored"===e.outcome?(this._phase="authenticated",this.#l()):this._phase="idle")}).catch(()=>{t===this.#s&&(this._phase="idle")})}#d=async e=>{const t=this.controller;if(!t)return;const n=++this.#s;this._error=null,this._phase="authenticating";try{const i=await t.login(e);if(n!==this.#s)return;this._phase="authenticated",this.dispatchEvent(new CustomEvent("login",{detail:{webId:i.webId},bubbles:!0,composed:!0})),this.#l()}catch(e){if(n!==this.#s)return;const t=e instanceof DOMException&&"AbortError"===e.name||e instanceof Error&&/cancel/i.test(e.name+e.message);this._error=t?null:e instanceof Error?e.message:"Could not sign in. Please try again.",this._phase="idle"}};#c=e=>{e.preventDefault();const t=this._webIdInput.trim();t&&this.#d(t)};#u=async()=>{const e=this.controller;if(!e)return;const t=this.#s;let n;try{await e.logout()}catch(e){n=e}t===this.#s&&(this.#s++,null===e.webId?(this._phase="idle",this._showInput=!1,this._error=void 0===n?null:n instanceof Error?`Signed out, but couldn't fully clear stored credentials: ${n.message}`:"Signed out, but couldn't fully clear stored credentials.",this.dispatchEvent(new CustomEvent("logout",{bubbles:!0,composed:!0})),this.#l()):(this._phase="authenticated",this._error=n instanceof Error?`Could not sign out: ${n.message}`:"Could not sign out."))};#l(){const e=this.webId;this.dispatchEvent(new CustomEvent("session-change",{detail:{webId:e,loggedIn:null!==e},bubbles:!0,composed:!0}))}renderAccount(e){const t=e.displayName||e.webId;return V`
      <button
        part="account"
        class="account"
        type="button"
        ?disabled=${"authenticating"===this._phase}
        @click=${()=>{this.#d(e.webId)}}
      >
        <span part="avatar" class="avatar" aria-hidden="true">
          ${e.avatarUrl?V`<img src=${e.avatarUrl} alt="" />`:Ie(t)}
        </span>
        <span class="account-text">
          <span class="account-name">${t}</span>
          <span class="account-webid">${e.webId}</span>
        </span>
      </button>
    `}renderPrompt(){const e=this.controller?.recentAccounts()??[],t="authenticating"===this._phase,n=this._showInput||0===e.length||this._webIdInput.trim().length>0;return V`
      <h2 part="heading">${this.heading}</h2>
      <p class="subtle">${this.subtitle}</p>
      ${e.length>0?V`
              <div part="accounts" class="accounts" role="group" aria-label="Recent accounts">
                ${e.map(e=>this.renderAccount(e))}
              </div>
            `:B}
      ${e.length>0&&!n?V`
              <button
                part="add-account"
                class="linkish"
                type="button"
                ?disabled=${t}
                @click=${()=>{this._showInput=!0}}
              >
                ${this.addAccountLabel}
              </button>
            `:B}
      ${n?V`
              <form part="form" @submit=${this.#c}>
                <label class="field">
                  ${this.webIdLabel}
                  <input
                    part="webid-input"
                    type="url"
                    inputmode="url"
                    autocomplete="url"
                    placeholder="https://you.example/profile/card#me"
                    .value=${this._webIdInput}
                    ?disabled=${t}
                    required
                    @input=${e=>{this.#i=!0,this._webIdInput=e.target.value}}
                  />
                </label>
                <button
                  part="login-button"
                  class="btn"
                  type="submit"
                  ?disabled=${t||!this._webIdInput.trim()}
                >
                  ${t?"Signing in…":"Sign in"}
                </button>
              </form>
            `:B}
      ${this._error?V`<p part="error" class="err" role="alert">${this._error}</p>`:B}
    `}renderAuthenticated(){const e=this.webId;return V`
      <div part="signed-in" class="signed-in">
        <h2 part="heading">Signed in</h2>
        <div class="identity">
          <span part="avatar" class="avatar" aria-hidden="true">${Ie(e??"?")}</span>
          <span class="account-text">
            <span class="account-name">Your Solid account</span>
            ${e?V`<span part="webid" class="account-webid">${e}</span>`:B}
          </span>
        </div>
        <slot></slot>
        ${this._error?V`<p part="error" class="err" role="alert">${this._error}</p>`:B}
        <button
          part="logout-button"
          class="btn secondary"
          type="button"
          @click=${()=>{this.#u()}}
        >
          Sign out
        </button>
      </div>
    `}render(){if(!this.controller)return V`
        <div part="panel" class="panel">
          <p class="subtle" part="not-configured">
            Login is not configured: set the <code>.controller</code> property
            (e.g. <code>createReactiveAuthController()</code> from
            <code>@jeswr/solid-elements/auth</code>).
          </p>
        </div>
      `;let e;return e="restoring"===this._phase?V`
        <div part="restoring" class="restoring" role="status" aria-live="polite">
          <span class="spinner" aria-hidden="true"></span>
          <span>Restoring your session…</span>
        </div>
      `:"authenticated"===this._phase?this.renderAuthenticated():this.renderPrompt(),V`<div part="panel" class="panel">${e}</div>`}}function Ie(e){const t=e.trim();if(!t)return"?";try{const e=new URL(t).hostname.replace(/^www\./,"");return((e.split(".").filter(Boolean)[0]??e).slice(0,2)||"?").toUpperCase()}catch{return ke(t)}}"undefined"==typeof customElements||customElements.get("jeswr-login-panel")||customElements.define("jeswr-login-panel",Ce);class Le extends le{static properties={heading:{type:String,reflect:!0},description:{type:String,reflect:!0}};static styles=[ve,r`
      :host {
        display: flex;
      }
      .wrap {
        display: flex;
        flex: 1;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 0.75rem;
        padding: 2.5rem 1.5rem;
        text-align: center;
      }
      .icon {
        color: var(--jeswr-muted-fg);
      }
      ::slotted([slot="icon"]) {
        color: var(--jeswr-muted-fg);
      }
      .title {
        margin: 0;
        font-size: 1rem;
        font-weight: 600;
      }
      .desc {
        margin: 0;
        max-width: 30rem;
        font-size: 0.875rem;
        color: var(--jeswr-muted-fg);
      }
      .action {
        margin-top: 0.25rem;
      }
    `];constructor(){super(),this.heading=null,this.description=null}render(){return V`
      <div part="wrap" class="wrap">
        <slot name="icon" class="icon"></slot>
        ${this.heading?V`<p part="title" class="title">${this.heading}</p>`:B}
        <slot name="title"></slot>
        ${this.description?V`<p part="description" class="desc">${this.description}</p>`:B}
        <slot name="description"></slot>
        <div part="action" class="action"><slot name="action"></slot></div>
      </div>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-empty-state")||customElements.define("jeswr-empty-state",Le);class je extends le{static properties={heading:{type:String,reflect:!0},description:{type:String,reflect:!0}};static styles=[ve,r`
      :host {
        display: flex;
      }
      .wrap {
        display: flex;
        flex: 1;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 0.75rem;
        padding: 2.5rem 1.5rem;
        text-align: center;
      }
      .default-icon,
      ::slotted([slot="icon"]) {
        color: var(--jeswr-destructive);
      }
      .default-icon {
        width: 2rem;
        height: 2rem;
      }
      .title {
        margin: 0;
        font-size: 1rem;
        font-weight: 600;
        color: var(--jeswr-destructive);
      }
      .desc {
        margin: 0;
        max-width: 30rem;
        font-size: 0.875rem;
        color: var(--jeswr-muted-fg);
      }
      .action {
        margin-top: 0.25rem;
      }
    `];constructor(){super(),this.heading=null,this.description=null}render(){return V`
      <div part="wrap" class="wrap" role="alert">
        <slot name="icon">
          <svg part="icon" class="default-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 8v4M12 16h.01" />
          </svg>
        </slot>
        ${this.heading?V`<p part="title" class="title">${this.heading}</p>`:B}
        <slot name="title"></slot>
        ${this.description?V`<p part="description" class="desc">${this.description}</p>`:B}
        <slot name="description"></slot>
        <div part="action" class="action"><slot name="action"></slot></div>
      </div>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-error-state")||customElements.define("jeswr-error-state",je);class Ne extends le{static properties={label:{type:String,reflect:!0}};static styles=[ve,r`
      :host {
        display: inline-flex;
      }
      .status {
        display: inline-flex;
        align-items: center;
        gap: 0.5rem;
        color: var(--jeswr-muted-fg);
        font-size: 0.875rem;
      }
      .spinner {
        width: 1.125rem;
        height: 1.125rem;
        border: 2px solid var(--jeswr-border);
        border-top-color: var(--jeswr-primary);
        border-radius: 9999px;
        animation: jeswr-spin 0.7s linear infinite;
      }
      @keyframes jeswr-spin {
        to {
          transform: rotate(360deg);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .spinner {
          animation: none;
        }
      }
    `];constructor(){super(),this.label=null}render(){return V`
      <span
        part="status"
        class="status"
        role="status"
        aria-live="polite"
        aria-label=${this.label??"Loading"}
      >
        <span part="spinner" class="spinner" aria-hidden="true"></span>
        ${this.label?V`<span part="label">${this.label}</span>`:B}
      </span>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-loading")||customElements.define("jeswr-loading",Ne);const Te=new Set(["idle","saving","saved","error"]);class De extends le{static properties={state:{type:String,reflect:!0},savingLabel:{type:String,attribute:"saving-label",reflect:!0},savedLabel:{type:String,attribute:"saved-label",reflect:!0},errorLabel:{type:String,attribute:"error-label",reflect:!0}};static styles=[ve,r`
      :host {
        display: inline-flex;
      }
      .status {
        display: inline-flex;
        align-items: center;
        gap: 0.375rem;
        font-size: 0.8125rem;
        color: var(--jeswr-muted-fg);
      }
      .status.error {
        color: var(--jeswr-destructive);
      }
      .spinner {
        width: 0.875rem;
        height: 0.875rem;
        border: 2px solid var(--jeswr-border);
        border-top-color: var(--jeswr-primary);
        border-radius: 9999px;
        animation: jeswr-spin 0.7s linear infinite;
      }
      .glyph {
        width: 0.875rem;
        height: 0.875rem;
      }
      @keyframes jeswr-spin {
        to {
          transform: rotate(360deg);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .spinner {
          animation: none;
        }
      }
    `];constructor(){super(),this.state="idle",this.savingLabel="Saving…",this.savedLabel="Saved",this.errorLabel="Error"}get safeState(){return Te.has(this.state)?this.state:"idle"}render(){const e=this.safeState;return"idle"===e?V`<span part="status" role="status" aria-live="polite"></span>`:"saving"===e?V`
        <span part="status" class="status" role="status" aria-live="polite">
          <span part="spinner" class="spinner" aria-hidden="true"></span>
          <span part="label">${this.savingLabel}</span>
        </span>
      `:"saved"===e?V`
        <span part="status" class="status" role="status" aria-live="polite">
          <svg part="glyph" class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M20 6 9 17l-5-5" />
          </svg>
          <span part="label">${this.savedLabel}</span>
        </span>
      `:V`
      <span part="status" class="status error" role="status" aria-live="polite">
        <svg part="glyph" class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 8v4M12 16h.01" />
        </svg>
        <span part="label">${this.errorLabel}</span>
      </span>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-saving-indicator")||customElements.define("jeswr-saving-indicator",De);const Oe=new Set(["utm_source","utm_medium","utm_campaign","utm_term","utm_content","utm_id","gclid","dclid","fbclid","msclkid"]),Ue=Object.freeze([{id:"solidcommunity",name:"solidcommunity.net",issuer:"https://solidcommunity.net/",description:"Free, run by the Solid community",signUpUrl:"https://solidcommunity.net/.account/login/password/register/"},{id:"inrupt",name:"Inrupt PodSpaces",issuer:"https://login.inrupt.com/",description:"Run by Inrupt",signUpUrl:"https://start.inrupt.com/"},{id:"teamid",name:"teamid.live",issuer:"https://teamid.live/",description:"Free, quick sign-up"}].map(e=>Object.freeze(e)));function Me(e,t){const n=e.replace(/(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu," ").replace(/\s+/g," ").trim(),i=[...n];return i.length>t?`${i.slice(0,t-1).join("").trimEnd()}…`:n}function Pe(e){try{return new URL(e).host}catch{return e}}function Re(e,t){const n=e.createElement("ul");n.className="provider-list",n.setAttribute("aria-label","Providers");for(const i of Ue){const s=e.createElement("button");s.type="button",s.className="choice",s.dataset.provider=i.issuer;const r=e.createElement("span");r.className="choice-text";const o=e.createElement("strong");if(o.textContent=i.name,r.append(o),i.description){const t=e.createElement("small");t.textContent=i.description,r.append(" ",t)}s.append(r),s.addEventListener("click",()=>t(i.issuer));const a=e.createElement("li");a.append(s),n.append(a)}return n}async function Fe(e,t=!1,n){return await new Promise(i=>{chrome.runtime.sendMessage({type:"SOLID_SIGN_IN",address:e,account:t,...n?{next:n}:{}},e=>i(chrome.runtime.lastError?void 0:e))}).catch(()=>{})??{error:"The extension didn’t answer. Try again."}}function qe(e){return e.split(",").map(e=>e.trim()).filter(Boolean)}function ze(e){const t=e.ownerDocument,n=t.createElement("div");n.className="save-tags",n.setAttribute("role","group"),n.setAttribute("aria-label","Used before");let i=[],s=!1;const r=()=>{const{done:r,offered:o}=function(e,t,n){const i=qe(e),s=e=>{const n=new Set(e.map(e=>e.toLowerCase()));return t.filter(e=>!n.has(e.toLowerCase()))},r=i.at(-1);if(n&&r&&!/,\s*$/.test(e)){const e=r.toLowerCase(),n=s(i).filter(t=>t.toLowerCase().includes(e)),o=n.filter(t=>t.toLowerCase().startsWith(e)),a=[...o,...n.filter(e=>!o.includes(e))],l=t.some(t=>t.toLowerCase()===e);if(a.length||!l)return{done:i.slice(0,-1),offered:a.slice(0,6)}}return{done:i,offered:s(i).slice(0,6)}}(e.value,i,s);n.replaceChildren(...o.map(n=>{const i=t.createElement("button");return i.type="button",i.textContent=n,i.disabled=e.disabled,i.addEventListener("click",()=>{e.value=`${[...r,n].join(", ")}, `,e.focus(),e.dispatchEvent(new Event("input"))}),i})),n.hidden=!n.childElementCount};return e.addEventListener("input",()=>{s=!0,r()}),r(),{element:n,offer(e,o){i=e,o&&(s=!1),n.contains(t.activeElement)||r()}}}TypeError,Error;const We=["title","description","note","tags"],Ve={title:"title",description:"description",note:"note",tags:"tags"},He=e=>({title:e.title,description:e.description,note:e.note,tags:e.tags.join(", ")}),Be=(e,t,n)=>"tags"===e?JSON.stringify(qe(t).sort())===JSON.stringify(qe(n).sort()):t===n;class Ye{held;saved;page;filled;inherited=new Map;titleFromScratch=!1;clashes=[];constructor(e){this.held=e,this.page={...e},this.filled=this.page}differing(e){return We.filter(t=>!Be(t,this.held[t],e[t]))}get typed(){return this.differing(this.saved?He(this.saved):this.page)}get sources(){if(this.inherited.size)return[...this.inherited.keys()].filter(e=>"title"!==e||!this.titleFromScratch)}restoreSources(e){for(const t of e)this.inherited.has(t)||this.inherited.set(t,this.held[t]);this.titleFromScratch=this.inherited.has("title")&&!e.includes("title")}get carriesDetails(){return this.differing(this.filled).some(e=>{if("title"===e&&this.titleFromScratch)return!1;const t=this.held[e];return!!t&&this.inherited.has(e)&&!Be(e,t,this.page[e])})}titleEdited(e,t){const n=this.inherited.get("title");if(!n)return;if(t instanceof InputEvent){if("historyUndo"===t.inputType||"historyRedo"===t.inputType)return void(this.titleFromScratch=!1);if("insertText"===t.inputType&&t.data===e)return void(this.titleFromScratch=!0);if(e&&t.data!==e)return}if(this.titleFromScratch=!e,n.includes(e)||e.includes(n))return;const i=new Set;for(let t=1;t<e.length;t++)i.add(e.slice(t-1,t+1));for(let e=1;e<n.length;e++)if(i.has(n.slice(e-1,e+1)))return;this.titleFromScratch=!0}fill(e,t=!1){const n=this.saved&&He(this.saved),i=t?[]:this.differing(this.filled),s=He(e),r=t||i.includes("note")?"":this.page.note;for(const e of We)i.includes(e)||(this.held[e]=s[e],"title"===e&&(this.titleFromScratch=!1),s[e]&&!Be(e,s[e],this.page[e])?this.inherited.set(e,s[e]):this.inherited.delete(e));r&&!s.note.includes(r)&&(this.held.note=s.note?`${s.note}\n\n${r}`:r),this.clashes=n?i.filter(e=>!Be(e,n[e],s[e])&&!Be(e,this.held[e],s[e])):[],this.filled=Object.fromEntries(We.map(e=>[e,(i.includes(e)?s:this.held)[e]])),this.saved=e}leave(){if(!this.saved)return;const e=this.differing(this.filled);for(const t of We)e.includes(t)||(this.held[t]=this.page[t],this.inherited.delete(t));this.filled=this.page,this.saved=void 0,this.clashes=[]}changes(){return Object.fromEntries(this.typed.map(e=>[e,this.held[e]]))}changedElsewhere(){const e=this.clashes.map(e=>Ve[e]),t=e.pop(),n=e.length?`${e.join(", ")} and ${t}`:t;return["This bookmark changed somewhere else, so your changes aren’t saved yet.",n?`The newest version is loaded, but your own ${n} would replace what it says now.`:"The newest version is loaded, with your changes kept.","Check it, then save again."].join(" ")}}const Ge={bookmark:{button:"Save bookmark",choice:"Bookmark",heading:"Save this page",saved:"Saved to your bookmarks",open:"Open bookmarks"},recipe:{button:"Save recipe",choice:"Recipe",heading:"Save this recipe",saved:"Saved to your recipes",open:"Open recipe"},event:{button:"Save event",choice:"Event",heading:"Save this event",saved:"Saved to your calendar",open:"Open event"}},Ke="Only you can see it.",Ze={private:Ke,shared:"Other people can see or change this calendar.",public:"Anyone can see this calendar.",unknown:"We couldn’t check who can see this calendar. We’ll save only if it’s private."};async function Je(e){return await new Promise(t=>{chrome.runtime.sendMessage(e,e=>t(chrome.runtime.lastError?void 0:e))}).catch(()=>{})||(["SOLID_SAVE_COMMIT","SOLID_SAVE_UPDATE","SOLID_SAVE_REMOVE"].includes(e.type)?{error:"Something went wrong and we can’t confirm the save. Check your pod before trying again.",unconfirmed:!0}:{error:"SOLID_SAVE_UNDO"===e.type?"We couldn’t confirm the undo. Check your pod before trying again.":"The extension didn’t answer. Try again."})}class Qe{render;send;state={profiles:[],defaultProfileId:null,ready:!1,busy:!1,error:"",status:""};generation=0;disposed=!1;refreshQueued=!1;constructor(e,t=et){this.render=e,this.send=t}async refresh(){if(this.disposed)return;if(this.state.busy)return void(this.refreshQueued=!0);const e=++this.generation;try{const t=await this.send({type:"SOLID_PROFILES_LIST"});if(this.disposed||e!==this.generation)return;this.apply(t)}catch(t){if(this.disposed||e!==this.generation)return;this.update({error:Xe(t)})}}async retry(){if(!(this.disposed||this.state.busy||(await this.refresh(),this.disposed||this.state.error)))for(const e of this.state.profiles)if("removing"===e.sessionState&&!await this.remove(e.id))return}add(e){const t=this.state.profiles.length;return this.mutate({type:"SOLID_PROFILE_ADD",address:e.trim()},()=>this.state.profiles.length>t?"Account added.":"You already have that account here. You’re signed in to it.")}rename(e,t){return this.mutate({type:"SOLID_PROFILE_RENAME",profileId:e,label:t.trim()},"Account renamed.")}remove(e){return this.mutate({type:"SOLID_PROFILE_REMOVE",profileId:e},"Account removed.")}setDefault(e){return this.mutate({type:"SOLID_PROFILE_SET_DEFAULT",profileId:e},"Default profile changed.")}dispose(){this.disposed=!0,this.generation++}async mutate(e,t){if(this.disposed||this.state.busy)return!1;this.generation++,this.update({busy:!0,error:"",status:"Updating profiles…"});try{const n=await this.send(e);return!this.disposed&&(this.apply(n),this.update({busy:!1,status:"string"==typeof t?t:t()}),!0)}catch(t){if(!this.disposed&&"SOLID_PROFILE_REMOVE"===e.type)try{do{this.refreshQueued=!1;const e=await this.send({type:"SOLID_PROFILES_LIST"});if(this.disposed)return!1;this.apply(e)}while(this.refreshQueued)}catch{}return this.disposed||this.update({busy:!1,status:"",error:Xe(t)}),!1}finally{this.refreshQueued&&(this.refreshQueued=!1,this.refresh())}}apply(e){if(e?.error)throw new Error(e.error);if(!e?.ok||!Array.isArray(e.profiles)||void 0===e.defaultProfileId)throw new Error("Could not load profiles. Try again.");this.update({profiles:e.profiles,defaultProfileId:e.defaultProfileId,ready:!0,error:""})}update(e){this.state={...this.state,...e},this.render(this.state)}}function Xe(e){return e instanceof Error?e.message:"Something went wrong with that account. Try again."}function et(e){return new Promise((t,n)=>{chrome.runtime.sendMessage(e,e=>{const i=chrome.runtime.lastError;i?n(new Error(i.message??"Could not contact the extension.")):t(e)})})}function tt(e){try{return["https:","http:"].includes(new URL(e).protocol)}catch{return!1}}const nt=new WeakMap;function it(e){return new Promise(t=>chrome.runtime.sendMessage(e,e=>t(chrome.runtime.lastError?void 0:e))).catch(()=>{})}const st=e=>document.getElementById(e);!function(e){const t=e.ownerDocument;let n,i,s=0,r=!1;const o=(e,n,...i)=>{const s=t.createElement(e);return s.className=n,s.append(...i),s},a=o("summary",""),l=o("div",""),d=o("details","",a,l);d.hidden=!0;const c=o("p","form-error");c.setAttribute("role","alert");const u=o("p","");async function h(t,n){const i=++s,o=await Je({type:"SOLID_SAVE_WAITING",action:t,...n?{id:n}:{}});if(i===s)if(("send"===t||"remove"===t||o.error||r)&&(c.textContent=o.error??""),r=!o.waiting,o.waiting)g(o.waiting);else{e.hidden=!1;for(const t of e.querySelectorAll("[aria-disabled]"))t.removeAttribute("aria-disabled")}}function p(e,t,n,i){const s=o("button","secondary",e);return s.type="button",s.dataset.key=n,s.setAttribute("aria-label",`${e}: ${t}`),s.addEventListener("click",()=>{"true"!==s.getAttribute("aria-disabled")&&(s.setAttribute("aria-disabled","true"),i())}),s}function m(e){const t=o("li","",o("p","save-waiting-title",e.title));return e.reason&&t.append(o("p","form-hint",e.reason)),e.sending?t.append(o("p","form-hint","Saving…")):t.append(o("div","save-actions",...e.signedOut?[]:[p("Save now",e.title,`send ${e.id}`,()=>{h("send",e.id)})],p("Remove",e.title,`remove ${e.id}`,()=>{h("remove",e.id)}))),t}function f(e,t){const n=p("Sign in",t,`sign-in ${e}`,async()=>{c.textContent="";const t=await Fe(e,!0);t.ok||(c.textContent=t.error??"We couldn’t sign you in. Try again."),h("open")});return o("div","",o("p","form-hint","Sign in to save these."),o("div","save-actions",n))}function g(s){if(JSON.stringify(s)===JSON.stringify(n)&&!l.querySelector("[aria-disabled]"))return;n=[...s],s.length||(c.textContent="");const r=()=>[...l.querySelectorAll("button")],h=r().includes(t.activeElement),p=t.activeElement?.dataset?.key,g=`${s.length} ${1===s.length?"page":"pages"} waiting to be saved`;u.className=s.length?"save-waiting-status":"form-hint",u.textContent=s.length?g:e.hidden?"":"Nothing is waiting to be saved.",a.textContent=g;const v=new Map;for(const e of s)v.set(e.webId,[...v.get(e.webId)??[],e]);const b=[...v.keys()].map(e=>new URL(e).host);l.replaceChildren(...[...v].map(([e,t])=>{const{account:n,signedOut:i}=t[0],s=new URL(e).host,r=b.indexOf(s)!==b.lastIndexOf(s),a=`${n} (${r?e:s})`,l=o("div","save-waiting-account",o("p","form-hint",`For ${a}`),...i?[f(e,r?a:n)]:[],o("ul","",...t.map(m)));return l.setAttribute("role","group"),l.setAttribute("aria-label",a),l})),d.open=i??s.some(({signedOut:e,reason:t})=>e||t),d.hidden=0===s.length,e.hidden&&=0===s.length,h&&(r().find(e=>e.dataset.key===p)??(s.length?a:u)).focus()}u.tabIndex=-1,u.setAttribute("role","status"),e.replaceChildren(d,c,u),a.addEventListener("click",()=>{i=!d.open});chrome.runtime.onMessage?.addListener(e=>{"SOLID_SAVE_CLEARED"===e?.type&&(s++,g(n?.filter(({profileId:t})=>e.profileId&&t!==e.profileId)??[])),"SOLID_STATE_CHANGED"===e?.type&&h("list")}),chrome.storage?.onChanged?.addListener((e,t)=>{"local"===t&&"solid:save-waiting"in e&&h("list")}),globalThis.addEventListener?.("online",()=>{h("open")}),h("open")}(st("waiting"));const rt=function(e,t){const n=e.ownerDocument;let i,s,r,o=0,a=!1;function l(e,t={},...i){const s=n.createElement(e);for(const[e,n]of Object.entries(t))void 0!==n&&(e.includes("-")||"role"===e||"for"===e?s.setAttribute(e,String(n)):s[e]=n);return s.append(...i),s}const d=e=>l("h2",{id:"save-heading",className:"save-heading",tabIndex:-1},e),c=(...t)=>{r=void 0,e.replaceChildren(...t)},u=(e,t,...n)=>c(d(e),l("p",{className:"save-message"},t),...n),h=()=>{o++,i=void 0,a=!1,clearTimeout(s),e.removeAttribute("aria-busy"),c()},p=n=>{if("SOLID_STATE_CHANGED"===n?.type&&r?.(),"SOLID_SAVE_CLEARED"===n?.type){if(n.profileId&&i&&n.profileId!==i){const t=e.querySelector("#save-account");for(const e of t?.options??[])e.value===n.profileId&&e.remove();const i=e.querySelector("#save-transfer");return void(i?.dataset.target===n.profileId&&i.close())}e.childElementCount&&(h(),u("Signed out","This form was cleared when the account signed out."),e.querySelector("h2")?.focus(),t.onCleared?.())}};return chrome.runtime.onMessage?.addListener(p),{load:async function(h){const p=++o;a=!1,i=void 0,clearTimeout(s),e.setAttribute("aria-busy","true"),c(d("Save this page"),l("p",{className:"form-hint",role:"status"},"Reading this page…"));const m=await Je({type:"SOLID_SAVE_DRAFT",...h});p===o&&(e.removeAttribute("aria-busy"),m.draft?m.accounts?.length?function(u,h,p,m,f){const g=o,v=[...u.recipe?["recipe"]:[],...u.event?["event"]:[],"bookmark"];let b=f&&v.includes(f.kind)?f.kind:v[0],y=p;i=y;let w,$,_,k,S,E,x,A=0,C=!1,I=!1,L=0,j=[],N=!1;const T=(e=[])=>[...new Set([...e,...m.split(",").map(e=>e.trim())])].filter(Boolean).join(", "),D={bookmark:{title:u.title,description:u.description,note:u.note,tags:T()},recipe:{title:u.recipe?.name??"",description:u.recipe?.description??"",tags:T(u.recipe?.keywords)},event:{title:u.event?.name??"",start:u.event?.start??"",end:u.event?.end??"",location:u.event?.location??"",description:u.event?.description??"",calendar:""}},O=new Ye(D.bookmark);a=!!f,f?.bookmark&&O.fill(f.bookmark);for(const e of v)Object.assign(D[e],f?.values[e]);f?.bookmarkSources&&O.restoreSources(f.bookmarkSources);const U=!!u.note||!!f?.values.bookmark?.note,M=d(""),P=e=>`${e.label} (${e.host})`,R=1===h.length&&""!==p,F=l("p",{id:"save-account-hint",className:"form-hint"}),q=l("div",{className:"save-fields"}),z=l("div",{className:"save-notice",role:"status"}),W=l("p",{id:"save-error",className:"form-error",role:"alert"}),V=l("p",{className:"form-hint",role:"status"});let H=!!f,B=0;const Y=()=>{const e=O.sources;return{kind:b,values:D,...O.saved?{bookmark:O.saved}:{},...e&&{bookmarkSources:e}}};function G(){if(!H||!chrome.runtime.getContexts||g!==o||N)return;const e=h.find(e=>e.id===y)?.webId;if(!e)return;const t=++B;Je({type:"SOLID_SAVE_LOCAL_DRAFT",form:{profileId:y,webId:e,draft:u,typed:Y()}}).then(e=>{g===o&&t===B&&(V.textContent=e.error?"We couldn’t keep a draft. Keep this form open until you save.":"")})}const K=l("button",{type:"submit",className:"primary"}),Z=l("div",{className:"save-actions"},K);function J(){const e="bookmark"===b&&void 0!==O.saved,t=void 0!==k&&"bookmark"!==b;if(M.textContent=e?"Edit bookmark":Ge[b].heading,K.textContent=e?"Save changes":_?"Save another copy":Ge[b].button,K.className=t?"secondary":"primary",K.type=t?"button":"submit",!k||!e&&!t)return void Q(K);const n=X(b,k.openUrl,t?"primary":"secondary");if(t)return void Q(n,K);const i=l("button",{type:"button",className:"secondary"},"Remove bookmark");i.addEventListener("click",()=>{!async function(){const{saved:e}=O;if(!e||N)return;const t=await he(K,"Removing…",{type:"SOLID_SAVE_REMOVE",profileId:y,bookmark:{url:e.url,etag:e.etag}});if(!t)return;const n=()=>me("Bookmark removed",t.undoId?[fe(t.undoId)]:[],!1);if(t.ok)return void n();let i=t.error??"We couldn’t remove this. Try again.";if(t.changed||t.unconfirmed){const e=await ue();if(g!==o)return;t.unconfirmed&&!e&&t.undoId?(x=fe(t.undoId),i="We couldn’t confirm the removal. Undo can put the bookmark back if it was removed."):i=t.changed?e?"This bookmark changed somewhere else, so it wasn’t removed. The newest version is loaded.":"This bookmark changed or moved. We couldn’t load the newest version.":e?"This bookmark is still in your pod. Try removing it again.":"We couldn’t confirm that the bookmark was removed. Check your pod."}pe(i,t,!1),x?.focus()}()}),Q(K,n,i)}function Q(...e){const t=n.activeElement;Z.replaceChildren(...E?[E]:[],..."bookmark"===b&&x?[x]:[],...e),t!==n.activeElement&&Z.contains(t)&&t.focus()}K.addEventListener("click",()=>{"button"===K.type&&be()});const X=(e,t,n)=>l("a",{className:n,href:t,target:"_blank",rel:"noopener noreferrer"},Ge[e].open);function ee(){for(const[e,t]of Object.entries(D.bookmark)){const n=_e.querySelector(`#save-${e}`);n&&n.value!==t&&(n.value=t)}S?.offer(j,!0);const{saved:e}=O,t=_e.querySelector("details");e?.note&&!u.note&&t&&(t.open=!0)}function te(e,t,n="text",i){const s=`save-${e}`,r=D[b],o="area"===n?l("textarea",{id:s,rows:3,value:r[e]}):l("input",{id:s,type:n,value:r[e],autocomplete:"off"});return i&&o.setAttribute("aria-describedby",`${s}-hint`),o.addEventListener("input",t=>{r===D.bookmark&&"title"===e&&O.titleEdited(o.value,t),r[e]=o.value,H=!0,G(),"start"===e&&le()}),l("div",{className:"field"},l("label",{for:s},t),o,...i?[l("p",{id:`${s}-hint`,className:"form-hint"},i)]:[],..."tags"===e?[(a=o,S=ze(a),S.offer(j),S.element)]:[]);var a}const ne=(e,...t)=>l("details",{className:"save-more"},l("summary",{},e),...t);function ie(){if(W.textContent="","bookmark"===b)q.replaceChildren(te("title","Title"),...U?[te("note","Note","area")]:[],te("tags","Tags","text","Separate tags with commas."),ne(U?"Description":"Description and note",te("description","Description","area"),...U?[]:[te("note","Note","area")]));else if("recipe"===b&&u.recipe){const{ingredients:e,instructions:t}=u.recipe,n=u.recipeFacts??[],i=(e,t,n)=>`${e} ${1===e?t:n}`;q.replaceChildren(te("title","Name"),te("tags","Tags","text","Separate tags with commas."),ne(`${i(e.length,"ingredient","ingredients")}, ${i(t.length,"step","steps")}`,l("ul",{className:"save-lines"},...e.map(e=>l("li",{},e))),l("ol",{className:"save-lines"},...t.map(e=>l("li",{},e)))),...n.length?[ne("Times, picture and more",l("dl",{className:"save-facts"},...n.map(([e,t])=>l("div",{},l("dt",{},e),l("dd",{},t)))))]:[],ne("Description",te("description","Description","area")))}else if("event"===b&&u.event){const e=u.event.allDay?"date":"datetime-local";q.replaceChildren(te("title","Name"),l("div",{className:"field-pair"},te("start",u.event.allDay?"First day":"Starts",e),te("end",u.event.allDay?"Last day (optional)":"Ends (optional)",e)),te("location","Where"),oe,ne("Description",te("description","Description","area")))}se(),re(),"event"!==b||w||ae(),le(0,!0)}function se(){const e=h.find(({id:e})=>e===y);F.textContent=e?[`Saves to the pod of ${P(e)}.`,..."event"===b?[]:[Ke],...e.addedByPage?["A website added this account."]:[]].join(" "):""}function re(){K.disabled=N||"event"===b&&""!==y&&(!w||!!oe.querySelector("#save-calendar-confirm"))}const oe=l("div",{id:"save-calendar-field",className:"field"});async function ae(){I=!1;const e=++L;if(!y)return w=void 0,void oe.replaceChildren();w||oe.replaceChildren(l("p",{className:"form-hint",role:"status"},"Finding your calendars…"));const n=await Je({type:"SOLID_SAVE_CALENDARS",profileId:y});if(e!==L||g!==o||"event"!==b)return;I=!!n.providerUnavailable;const i=!n.calendars||n.incomplete&&0===n.calendars.length;w=i?void 0:n.calendars;const s=h.find(({id:e})=>e===y);if(w)!function(e,t){const n=D.event,i=()=>e.find(({url:e})=>e===n.calendar),s=!!n.calendar&&!i();s?n.calendar="":i()||(n.calendar=e.find(({audience:e})=>"private"===e)?.url??"");const r=i(),o=r&&("shared"===r.audience||"public"===r.audience)&&($?.url!==r.url||$.audience!==r.audience);(s||o||"private"===r?.audience)&&($=void 0);const d=e=>{const t=l("button",{type:"button",id:"save-calendar-confirm",className:"secondary"},e);return t.addEventListener("click",()=>{$=i(),a=!0,t.remove(),W.textContent="",re(),K.focus()}),t},c=t?[l("p",{className:"form-hint"},"Some of your calendars couldn’t be loaded.")]:[];s&&c.push(l("p",{className:"form-hint save-warning",role:"status"},e.length?"Your previous calendar isn’t available. Choose another.":"Your previous calendar isn’t available."));const u=e.length<2?e.at(0):void 0;if(0===e.length||!s&&"private"===u?.audience)return void oe.replaceChildren(l("p",{className:"form-hint"},u?`Goes in your “${u.title}” calendar. ${Ke}`:`You don’t have a calendar yet, so this makes one called “My calendar”. ${Ke}`),...c,...s?[d("Use a new private calendar")]:[]);const h=l("p",{id:"save-calendar-hint",className:"form-hint","aria-live":"polite"}),p=()=>{const e=i();h.textContent=e?Ze[e.audience]:"",h.classList.toggle("save-warning",void 0!==e&&"private"!==e.audience)},m=l("select",{id:"save-calendar","aria-describedby":"save-calendar-hint"},...i()?[]:[l("option",{value:"",selected:!0},"Choose a calendar")],...e.map(({url:e,title:t})=>l("option",{value:e,selected:e===n.calendar},t)));m.addEventListener("change",()=>{n.calendar=m.value,$=i(),G(),oe.querySelector("#save-calendar-confirm")?.remove(),re(),W.textContent="",p()}),p(),oe.replaceChildren(l("label",{for:"save-calendar"},"Calendar"),m,h,...o?[d("public"===r.audience?"Use this public calendar":"Use this shared calendar")]:[],...c)}(w,!0===n.incomplete);else if(n.signedOut&&s)oe.replaceChildren(l("p",{className:"form-error",role:"alert"},"Sign in again to choose a calendar.")),E=ve(s,!1),J(),a=!0,t.onInterrupted?.();else{const e=l("button",{type:"button",className:"secondary"},"Try again");e.addEventListener("click",()=>{ae()}),oe.replaceChildren(l("p",{className:"form-error",role:"alert"},n.error??"Your calendars couldn’t be loaded."),l("div",{className:"save-actions"},e))}re()}function le(e=300,t=!1){C=!1,clearTimeout(s);const n=++A;_=void 0,k=void 0,z.replaceChildren(),O.saved&&!t&&"bookmark"===b&&(O.leave(),"bookmark"===b&&ee()),J(),y&&(s=setTimeout(()=>{de(n)},e))}async function de(e,t){const n=b;let i,s=0;do{if(i=await Je({type:"SOLID_SAVE_CHECK",kind:n,profileId:y,url:u.url,..."event"===n?{start:D.event.start}:{},...t?{verify:t}:{}}),e!==A||g!==o||!_e.isConnected)return}while(i.more&&++s<10);if(C=!t&&!!i.providerUnavailable,j=i.tags??[],S?.offer(j),i.error)return void z.replaceChildren(l("p",{},i.error));_=!!i.saved||!i.checked&&void 0,k=i.saved;const r="bookmark"===n?k?.bookmark:void 0,a=void 0!==r&&!O.saved&&O.typed.length>0;if(r){const e=O.saved;if(e&&e.url!==r.url)return k=void 0,z.textContent="You’re editing a different copy of this bookmark.",!0;O.fill(r),ee(),G(),e&&e.etag!==r.etag&&O.typed.length&&!N&&(W.textContent=O.changedElsewhere())}if(N||J(),!k)return _;const d=k.savedAt?new Date(k.savedAt):void 0,c=d&&!Number.isNaN(+d)?`You already saved this on ${d.toLocaleDateString(void 0,{dateStyle:"long"})}. `:"You already saved this. ";return z.replaceChildren(l("p",{},c,..."bookmark"!==n||r?[]:[l("a",{href:k.openUrl,target:"_blank",rel:"noopener noreferrer"},Ge[n].open)]),...a&&O.typed.length?[ce("What you typed is kept.")]:[]),!t||i.matches}function ce(e){const t=l("button",{type:"button",className:"secondary"},"Load the saved one");return t.addEventListener("click",()=>{O.saved&&(O.fill(O.saved,!0),ee(),G(),W.textContent="",t.closest(".save-offer")?.remove(),M.focus())}),l("div",{className:"save-offer"},l("p",{},e),t)}async function ue(){clearTimeout(s);const e=await de(++A);return!1===e&&(O.leave(),ee()),e&&!k?.bookmark?void 0:e}async function he(e,t,n){W.textContent="",clearTimeout(s),A++,ye(!0),e.textContent=t;const i=await Je(n);return g===o?i:void 0}function pe(e,n,i=!0){ye(!1),E=void 0,J(),W.textContent=e;const s=h.find(({id:e})=>e===y);let r=K;n.signedOut&&s&&i&&(r=E=ve(s),J(),t.onInterrupted?.()),r.focus()}function me(e,t,n=!0){clearTimeout(s),A++,x=void 0;const i=d(e);c(l("div",{className:"save-done"},i,l("p",{className:"form-hint"},D.bookmark.title||u.url)),l("div",{className:"save-actions"},...n&&k?[X("bookmark",k.openUrl,"primary")]:[],...t,ge(),...we()),l("p",{className:"form-error",role:"alert"})),i.focus()}function fe(t){const n=l("button",{type:"button",className:"secondary"},"Undo");return n.addEventListener("click",async()=>{if(n.disabled)return;n.disabled=!0;const i=await Je({type:"SOLID_SAVE_UNDO",undoId:t});if(g!==o||!n.isConnected)return;if(i.ok)return void me("Bookmark is back",[]);n.disabled=!1;const s=e.querySelector("[role=alert]");s&&(s.textContent=i.error??"We couldn’t undo this."),n.focus()}),n}function ge(){const e=l("button",{type:"button",className:"secondary"},"Back to the form");return e.addEventListener("click",()=>{Se(),ye(!1),"event"===b&&(w=void 0,ae()),re(),le(0),M.focus()}),e}function ve(e,t=!0){const n=l("button",{type:"button",className:"secondary"},t?"Sign in and save":"Sign in to see calendars");return n.addEventListener("click",async()=>{if(n.disabled)return;clearTimeout(s),A++,L++,ye(!0),W.textContent="";const i=await Fe(e.webId,!0,{save:"typed",draft:u,typed:Y()});if(g===o&&n.isConnected)if(ye(!1),G(),i.ok&&y===e.id&&i.webId===e.webId)if(E=void 0,J(),t)await be();else{if(await ae(),g!==o||y!==e.id||"event"!==b)return;le(0),(oe.querySelector("select, button")??E??K).focus()}else W.textContent=i.error??"Sign in to the account you started saving with.",n.focus()}),n}async function be(){if(K.disabled)return;W.textContent="";const e=y?"event"===b&&w?.length&&!D.event.calendar?["save-calendar","Choose a calendar."]:void 0:["save-account","Choose an account."];if(e)return W.textContent=e[1],void _e.querySelector(`#${e[0]}`)?.focus();if("bookmark"===b&&O.saved)return void await async function(){const{saved:e}=O;if(!e)return;const t=O.changes();if(0===Object.keys(t).length)return H&&Je({type:"SOLID_SAVE_LOCAL_DRAFT"}),void me("No changes to save",[]);const n=await he(K,"Saving…",{type:"SOLID_SAVE_UPDATE",profileId:y,bookmark:{url:e.url,etag:e.etag},changes:t});if(!n)return;if(n.ok)return void me("Changes saved",[]);let i=n.error??"We couldn’t save this. Try again.",s=!1;if(n.changed||n.unconfirmed){const e=await ue();if(g!==o)return;if(!1===e)i="This bookmark is no longer in your pod. You can save it again.";else if(e&&O.saved){if(s=O.typed.length>0,n.unconfirmed&&!s)return void me("Changes saved",[]);i=n.changed?O.changedElsewhere():"We couldn’t confirm that your changes were saved. Check them, then save again."}}pe(i,n),s&&z.append(ce("Your changes are still in the form."))}();const n=b;E=void 0,J();const i=_;clearTimeout(s),A++,ye(!0),K.textContent="Saving…";const r=function(){const e=D[b],t={url:u.url,title:e.title,description:e.description};return"recipe"===b&&u.recipe?{kind:b,...t,tags:e.tags,recipe:u.recipe}:"event"===b&&u.event?{kind:b,...t,allDay:u.event.allDay,start:e.start,end:e.end,location:e.location,calendarUrl:e.calendar,audience:w?.find(({url:t})=>t===e.calendar)?.audience}:{kind:"bookmark",...t,note:e.note,tags:e.tags}}(),a=await Je({type:"SOLID_SAVE_COMMIT",profileId:y,item:r});if(g!==o)return;if(a.waiting)return void function(e){const t=d("offline"===e?"You’re offline. We’ll save this when you’re back.":"provider"===e?"Your save was added to the waiting list.":"reconnecting"===e?"You’re back online. We’ll try to save this now.":"Your pod didn’t answer. We’ll save this when it does."),n=h.find(({id:e})=>e===y);c(t,l("p",{className:"form-hint"},`${D[b].title||u.url}${n?` · ${P(n)}`:""}`),l("div",{className:"save-actions"},...we())),t.focus()}(a.waiting);if(a.openUrl)return void function(e,t,n){clearTimeout(s),A++;const i=l("p",{className:"form-error",role:"alert"}),r=l("button",{type:"button",className:"secondary"},"Undo");r.addEventListener("click",async()=>{if(!n||r.disabled)return;r.disabled=!0;const e=await Je({type:"SOLID_SAVE_UNDO",undoId:n});if(g!==o)return;if(!e.ok)return r.disabled=!1,i.textContent=e.error??"We couldn’t undo this save.",void r.focus();const t=d("Removed from your pod");c(t,l("div",{className:"save-actions"},ge(),...we())),t.focus()});const a=d(Ge[e].saved),p=h.find(({id:e})=>e===y);c(l("div",{className:"save-done"},a,l("p",{className:"form-hint"},D[e].title||u.url,p?` · ${h.length>1?P(p):p.label}`:"")),l("div",{className:"save-actions"},X(e,t,"primary"),...n?[r]:[],...we()),i),a.focus()}(n,a.openUrl,a.undoId);let p=a.error??"We couldn’t save this. Try again.",m=K;if(a.unconfirmed){K.textContent="Checking your pod…";const e=await de(++A,r);if(g!==o)return;e&&!1===i?(p="",m=M,z.replaceChildren(l("p",{},"This save reached your pod. ",...z.querySelectorAll("a")))):!1===e&&(p="This page isn’t in your pod. You can save it again.")}ye(!1),E=void 0,J(),W.textContent=p;const f=h.find(({id:e})=>e===y);a.signedOut&&f&&(m=E=ve(f),J(),t.onInterrupted?.()),m.focus(),void 0!==_||a.unconfirmed||le(0),"event"!==n||a.signedOut||ae()}function ye(e){e&&(a=!0),N=e;for(const t of _e.querySelectorAll("input, textarea, select, button"))t.disabled=e;re()}const we=()=>{const{finish:e}=t;if(!e)return[];const n=l("button",{type:"button",className:"secondary"},e.label);return n.addEventListener("click",e.run),[n]},$e=l("div",{className:"field"});if(R)$e.append(F);else{const t=l("select",{id:"save-account","aria-describedby":"save-account-hint"},...y?[]:[l("option",{value:"",selected:!0},"Choose an account")],...h.map(e=>l("option",{value:e.id,selected:e.id===y},`${P(e)}${e.addedByPage?", added by a website":""}`))),n=()=>{y=t.value,i=y,x=void 0,W.textContent="",E=void 0,j=[],S?.offer(j),O.leave(),"bookmark"===b&&ee(),L++,w=void 0,$=void 0,oe.replaceChildren(),D.event.calendar="",se(),G(),re(),"event"===b&&ae(),le(0)};t.addEventListener("change",()=>{const i=t.selectedOptions[0];if(!i||i.value===y)return;if(!O.carriesDetails)return n();if(t.value=y,!i.value)return;const s=l("button",{type:"button",className:"secondary"},"Keep editing here"),r=l("button",{type:"button",className:"primary"},"Take my edits"),a=l("dialog",{id:"save-transfer","aria-labelledby":"transfer-title","aria-describedby":"transfer-detail"},l("h3",{id:"transfer-title"},"Take your edits to another account?"),l("p",{id:"transfer-detail"},`Your edits may include private details from this bookmark. They’ll go in the form for ${i.textContent}.`),l("div",{className:"save-actions"},s,r));a.dataset.target=i.value,s.addEventListener("click",()=>a.close()),r.addEventListener("click",()=>a.close("take")),a.addEventListener("close",()=>{a.remove(),g===o&&t.isConnected&&("take"===a.returnValue&&t.contains(i)&&(t.value=i.value,n()),t.focus())}),e.append(a),a.showModal(),s.focus()}),$e.append(l("label",{for:"save-account"},"Save to"),t,F)}const _e=l("form",{id:"save-form",noValidate:!0,"aria-labelledby":"save-heading"},M,l("p",{className:"save-address",title:u.url},function(e){const t=new URL(e);return`${t.host}${"/"===t.pathname?"":t.pathname}${t.search}`}(u.url)));if(u.limited&&_e.append(l("p",{className:"form-hint"},"Your browser doesn’t let extensions read this page, so only its address and title are filled in.")),v.length>1){const e=l("fieldset",{className:"save-kinds"},l("legend",{},"Save as"),...v.map(e=>{const t=l("input",{type:"radio",name:"save-kind",value:e,checked:e===b});return t.addEventListener("change",()=>{b=e,E=void 0,ie(),G()}),l("label",{},t,l("span",{},Ge[e].choice))}));_e.append(e)}_e.append(z,q,$e,V,l("div",{className:"save-bar"},W,Z));const ke=()=>{a=!0};function Se(){c(_e),r=()=>{!N&&g===o&&_e.isConnected&&(I&&"event"===b&&ae(),C&&le(0,!0))}}_e.addEventListener("input",ke,!0),_e.addEventListener("change",ke,!0),_e.addEventListener("submit",e=>{e.preventDefault(),be()}),Se(),ie(),G(),n.activeElement===n.body&&_e.querySelector("#save-title")?.focus({preventScroll:!0})}(m.draft,m.accounts,m.profileId??"",m.defaults?.tags??"",m.typed):t.onSignedOut(e):u("This page can’t be saved",m.error??"Try again."))},inProgress:()=>a&&!!e.querySelector("#save-form"),clear:h,dispose(){o++,clearTimeout(s),r=void 0,chrome.runtime.onMessage?.removeListener(p)}}}(st("save"),{onSignedOut:e=>e.replaceChildren(),onInterrupted:()=>{at.refresh()},onCleared:()=>{ot=null,at.refresh()}});let ot=null;const at=function(e,t={}){const{signedOut:n,loginForm:i,busy:s,signedIn:r,accountMenu:o,shortcutProfile:a,notice:l}=e,d=n.ownerDocument,c=nt.get(d);if(c)return c;a.href="https://solid-suite.vercel.app/drive";const u=function(e,t,n=Fe){const i=e.ownerDocument;e.innerHTML='\n    <h2 id="sign-in-title">Sign in</h2>\n    <p class="form-hint">Save pages, recipes and events to your own pod, an online space you\n      control.</p>\n    <p class="form-hint">New here? <a id="sign-in-new" target="_blank" rel="noopener noreferrer"></a></p>\n    <p id="sign-in-error" class="form-error" role="alert"></p>\n    <p id="sign-in-status" class="form-hint" role="status"></p>\n    <label id="sign-in-next" class="check" hidden>\n      <input type="checkbox" checked /> <span></span></label>\n    <div id="sign-in-recent" hidden>\n      <h3>Used before</h3>\n      <ul class="provider-list" aria-label="Accounts used before"></ul>\n    </div>\n    <h3 id="sign-in-providers-title">Choose your provider</h3>\n    <form id="sign-in-other" novalidate>\n      <label for="sign-in-address">Another provider, or your account address</label>\n      <div class="field-row">\n        <input id="sign-in-address" type="text" inputmode="url" autocomplete="url"\n          autocapitalize="none" spellcheck="false" maxlength="2048"\n          placeholder="solidcommunity.net" aria-describedby="sign-in-error" />\n        <button type="submit" class="primary">Sign in</button>\n      </div>\n    </form>';const s=t=>e.querySelector(`#${t}`),r=s("sign-in-address"),o=s("sign-in-error"),a=s("sign-in-status");let l=!1,d=null;const c=s("sign-in-next"),u=c.querySelector("input"),h=e=>{e.textContent&&e.scrollIntoView?.({block:"nearest"})},p=e=>{o.textContent=e,h(o),e?r.setAttribute("aria-invalid","true"):r.removeAttribute("aria-invalid")},m=async(i,s,o=!1)=>{if(l)return;l=!0,e.setAttribute("aria-busy","true"),p(""),a.textContent=`Signing in with ${s}. Finish in the window that opens.`,h(a);const m=await n(i,o,d&&(c.hidden||u.checked)?d:void 0);l=!1,e.removeAttribute("aria-busy"),a.textContent="",m.ok?(r.value="",t()):p(m.error??"We couldn’t sign you in. Try again.")};s("sign-in-providers-title").after(Re(i,e=>{m(e,Pe(e))}));const f=Ue.find(e=>e.signUpUrl),g=s("sign-in-new");return f?.signUpUrl&&(g.href=f.signUpUrl,g.textContent=`Get a free pod at ${f.name}`),s("sign-in-other").addEventListener("submit",e=>{e.preventDefault();const t=r.value.trim();t?m(t,Pe(t)):(p("Enter your provider or account address."),r.focus())}),{setError:p,setAddress(e){e&&!r.value&&(r.value=e,s("sign-in-providers-title").before(s("sign-in-other")))},setNext(e,t){d=e,c.hidden=!e||!t,t&&(c.querySelector("span").textContent=t)},setRecent(e){const t=s("sign-in-recent");t.hidden=0===e.length;const n=e.slice(0,3).map(({webId:e,name:t})=>({webId:e,name:Me(t??"",60)}));t.querySelector("ul").replaceChildren(...n.map(e=>{const t=i.createElement("button");t.type="button",t.className="choice";const s=i.createElement("span");s.className="choice-text";const r=i.createElement("strong"),o=i.createElement("small");o.textContent=(e=>n.filter(t=>t.name.toLowerCase()===e.toLowerCase()).length>1)(e.name)?e.webId:Pe(e.webId),r.textContent=e.name||o.textContent,s.append(r),e.name&&s.append(" ",o),t.append(s),t.addEventListener("click",()=>{m(e.webId,e.name||Pe(e.webId),!0)});const a=i.createElement("li");return a.append(t),a}))}}}(i,()=>{w()}),h=function(e,t){const n=e.createElement("div");n.id="sign-in-progress",n.innerHTML='\n    <section id="sign-in-waiting" class="card" aria-labelledby="sign-in-waiting-title" hidden>\n      <h2 id="sign-in-waiting-title" tabindex="-1"></h2>\n      <p id="sign-in-waiting-with" class="form-hint"></p>\n      <div class="save-actions">\n        <button type="button" class="primary" data-step="show">Show window</button>\n        <button type="button" class="secondary" data-step="cancel">Cancel</button>\n      </div>\n    </section>\n    <section id="sign-in-held" class="card" aria-label="Unfinished save" hidden>\n      <p id="sign-in-held-text" class="held-text"></p>\n      <div class="save-actions">\n        <button type="button" class="primary" data-step="open">Continue saving</button>\n        <button type="button" class="secondary" data-step="discard">Discard</button>\n      </div>\n    </section>\n    <p id="sign-in-said" class="said" role="status"></p>';const i=e=>n.querySelector(`#${e}`),s=i("sign-in-waiting"),r=i("sign-in-waiting-title"),o=i("sign-in-held"),a=i("sign-in-said");let l,d;const c=e=>n.querySelector(`[data-step="${e}"]`);for(const i of n.querySelectorAll("[data-step]"))i.addEventListener("click",async()=>{i.disabled=!0;const n=i.dataset.step,s="open"===n&&l&&d?await Fe(l,!0,{save:"held",id:d}):await t(n,"open"===n||"discard"===n?d:void 0);i.disabled=!1,s&&!s.error||(a.textContent=s?.error??"The extension didn’t answer. Try again.",e.activeElement===e.body&&i.focus())});return{root:n,show({underway:t,held:n,heldId:u,heldFor:h,signedInAs:p},m){l=h,d=u;const f=!s.hidden;if(s.hidden=!t,t&&(r.textContent=t.window?"Finish signing in in the other window":`Connecting to ${t.with}…`,i("sign-in-waiting-with").textContent=t.window?t.with:"",c("show").hidden=!t.window,a.textContent="",f||e.activeElement!==e.body&&e.activeElement||r.focus()),o.hidden=!n||!!t,i("sign-in-held-text").textContent="",n){const e=`“${Me(n,80)}”`;i("sign-in-held-text").textContent=h?`Sign in to ${Me(h,160)} to continue your unfinished save.`:m?`You were saving ${e}. Your draft is still here.`:`Sign in to go on saving ${e}. Your draft is still here.`,c("open").textContent=h?"Sign in to continue":"Continue saving",c("open").hidden=!m}p&&(a.textContent=`Signed in as ${Me(p,60)}`)},forget(){a.textContent=""}}}(d,(e,t)=>it({type:"SOLID_SIGN_IN_STEP",step:e,...t?{id:t}:{}})),p=d.createElement("p");p.setAttribute("role","alert"),p.className="form-error",p.hidden=!0;const m=d.createElement("div");m.className="card",m.hidden=!0;const f=d.createElement("p");f.className="form-error",f.setAttribute("role","alert");const g=d.createElement("button");function v(e){n.hidden="signed-out"!==e,s.hidden="busy"!==e,r.hidden="signed-in"!==e}g.type="button",g.className="secondary",g.textContent="Check account again",g.addEventListener("click",async()=>{if("true"===g.getAttribute("aria-disabled"))return;if(g.setAttribute("aria-disabled","true"),await w(),g.removeAttribute("aria-disabled"),y||!m.hidden||d.activeElement!==d.body)return;const e=n.hidden?r:n;e.querySelector("input:not([disabled]), button:not([disabled])")?.focus()}),m.append(f,g),h.root.append(p,m),n.before(h.root);let b=0,y=!1;async function w(){if(y)return;const e=++b,n=await it({type:"SOLID_GET_STATE"});if(e!==b)return;if(!n||n.error)return r.setAttribute("data-signed-out",""),l&&(l.hidden=!0),h.show({},!1),h.forget(),v(t.saving?.()?"signed-in":"waiting"),m.hidden=!1,void(f.textContent="We couldn’t check which account is signed in.");m.hidden=!0,f.textContent="";const i=n?.signIn??{},s=!!n?.isActive&&!!n.webId;if(h.show(i,s),r.toggleAttribute("data-signed-out",!s),s)!function(e){o.setAttribute("webid",e.webId??""),o.setAttribute("name",e.name??"");const n=d.getElementById("account-name"),i=d.getElementById("account-host");if(n&&(n.textContent=e.name||"Your account"),i)try{i.textContent=new URL(e.webId??"").host}catch{i.textContent=""}if(e.photoUrl?o.setAttribute("avatar-url",e.photoUrl):o.removeAttribute("avatar-url"),l){const t=e.signInError??(e.providerUnavailable?"We couldn’t reach your sign-in provider. We’ll try again automatically.":"");l.textContent=t,l.hidden=!t}v("signed-in"),t.popup&&(e.signInError||e.signIn?.signedInAs)&&it({type:"SOLID_SIGN_IN_STEP",step:"seen"}),t.onAccount?.(e.webId)}(n);else if(i.underway)v("waiting");else if(t.saving?.())l&&(l.hidden=!1,l.textContent="You’re signed out. Your changes are still here."),v("signed-in");else{h.forget(),u.setRecent(n?.recentAccounts??[]),u.setAddress(i.address??"");const s=i.held?null:await(t.page?.().catch(()=>null));if(e!==b)return;i.heldId?u.setNext({save:"held",id:i.heldId}):u.setNext(s?.next??null,s?.label),v("signed-out"),n?.signInError&&(u.setError(n.signInError),t.popup&&it({type:"SOLID_SIGN_IN_STEP",step:"seen"})),t.onAccount?.(null)}}const $=function(e){const t=e.ownerDocument,n=t.createElement("details");n.id="profiles",n.hidden=!0,n.innerHTML='\n    <summary class="profiles-heading"><h2 id="profiles-heading">Accounts</h2>\n      <span id="profiles-count"></span></summary>\n    <p class="profile-hint">New saves go to the default account unless you choose another.</p>\n    <ul id="profile-list" aria-label="Saved accounts"></ul>\n    <button type="button" id="profile-add">Add account</button>\n    <p id="profile-limit" class="profile-hint" hidden>All 8 account slots are in use.</p>\n    <form id="profile-editor" hidden aria-labelledby="profile-editor-heading">\n      <h3 id="profile-editor-heading"></h3>\n      <p id="profile-editor-help" class="profile-hint"></p>\n      <div id="profile-providers" hidden></div>\n      <label id="profile-input-label" for="profile-input"></label>\n      <input id="profile-input" required aria-describedby="profile-editor-help profile-error" />\n      <div class="profile-actions">\n        <button type="submit" id="profile-save">Save</button>\n        <button type="button" id="profile-cancel">Cancel</button>\n      </div>\n    </form>\n    <p id="profile-status" role="status" aria-atomic="true">Loading accounts…</p>\n    <p id="profile-error" role="alert" aria-atomic="true"></p>\n    <button type="button" id="profile-retry" hidden>Retry accounts</button>',e.append(n);const i=e=>n.querySelector(`#${e}`),s=i("profile-list"),r=i("profile-editor"),o=i("profile-input"),a=i("profile-add"),l=i("profile-save");let d=null,c="",u=null,h=null,p=!1;function m(e,n,i,s){const r=t.createElement("button");return r.type="button",r.textContent=e,r.dataset.focus=n,r.setAttribute("aria-label",i),r.title=i,r.addEventListener("click",()=>{w.state.busy||s()}),r}function f(e){if(u=e,w.state.busy)return;const t=Array.from(s.querySelectorAll("button")).filter(e=>!e.disabled),n=t.find(t=>t.dataset.focus===e);(n??(a.disabled?t[0]:a))?.focus(),u=null}function g(){const e=d?.trigger??"";d=null,r.hidden=!0,o.setCustomValidity("");const i=t.activeElement;(null===i||i===t.body||n.contains(i))&&f(e)}function v(e,t){d={action:e,profile:t,trigger:t?`${e}:${t.id}`:""},r.hidden=!1,i("profile-editor-heading").textContent="add"===e?"Add account":`${"rename"===e?"Rename":"Remove"} ${t?.label}`,i("profile-editor-help").textContent="remove"===e?"Removing this account revokes its app access and deletes its saved data from this extension. Your pod is kept.":"add"===e?"Choose a provider, or type one below. Your default account stays the same.":"Choose a name to help you recognise this account.";const n="remove"===e;o.hidden=n,o.required=!n,i("profile-input-label").hidden=n,i("profile-input-label").textContent="add"===e?"Another provider, or your account address":"Account name",i("profile-providers").hidden="add"!==e,o.inputMode="add"===e?"url":"text",o.spellcheck="add"!==e,o.maxLength="rename"===e?200:2048,o.value="rename"===e?t?.label??"":"",o.setCustomValidity(""),l.textContent=n?"Remove account":"add"===e?"Sign in and add":"Save name",l.classList.toggle("profile-destructive",n),n?i("profile-cancel").focus():o.focus()}function b(e){return e.isConnected&&n.contains(e)&&!e.disabled&&null===e.closest("[hidden]")}function y(e){n.setAttribute("aria-busy",String(e.busy));const r=t.activeElement,p=null!==r&&n.contains(r),y=JSON.stringify([e.profiles,e.defaultProfileId]);if(y!==c){c=y;const n=t.activeElement,i=s.contains(n)?n?.dataset.focus:void 0;s.replaceChildren();for(const n of e.profiles){const i=t.createElement("li");i.dataset.profileId=n.id;const r=t.createElement("div");r.className="profile-identity";const o=t.createElement("span");if(o.className="profile-avatar",o.setAttribute("aria-hidden","true"),o.textContent=n.label.trim().split(/\s+/).map(e=>e[0]).slice(0,2).join("").toUpperCase()||"?",n.avatar&&tt(n.avatar)){const e=t.createElement("img");e.alt="",e.referrerPolicy="no-referrer",e.src=n.avatar,e.addEventListener("error",()=>e.remove(),{once:!0}),o.append(e)}const a=t.createElement("div");a.className="profile-text";const l=t.createElement("strong");l.textContent=n.label;const d=t.createElement("small");try{d.textContent=new URL(n.webId).host}catch{d.textContent="Account address unavailable"}d.className="profile-id",d.title=d.textContent;const c=t.createElement("small");c.textContent="active"===n.sessionState?"Signed in":"removing"===n.sessionState?"Removal pending":"Sign-in needed",n.addedByPage&&(c.textContent+=" · added by a website"),a.append(l,d,c),r.append(o,a);const u=t.createElement("div");u.className="profile-actions";const h=e.defaultProfileId===n.id&&!n.addedByPage,p=m(h?"Default":"Set default",`default:${n.id}`,`Set ${n.label} as default`,()=>{w.setDefault(n.id)});if(p.setAttribute("aria-pressed",String(h)),h){const e=t.createElementNS("http://www.w3.org/2000/svg","svg");e.setAttribute("class","profile-check"),e.setAttribute("viewBox","0 0 24 24"),e.setAttribute("fill","none"),e.setAttribute("stroke","currentColor"),e.setAttribute("stroke-width","1.75"),e.setAttribute("stroke-linecap","round"),e.setAttribute("stroke-linejoin","round"),e.setAttribute("aria-hidden","true");const n=t.createElementNS("http://www.w3.org/2000/svg","path");n.setAttribute("d","m20 6-11 11-5-5"),e.append(n),p.prepend(e)}u.append(p),"signed-out"===n.sessionState&&u.append(m("Sign in",`login:${n.id}`,`Sign in to ${n.label}`,()=>{w.add(n.webId)}));for(const e of["rename","remove"]){const t="remove"===e&&"removing"===n.sessionState,i=m(t?"Retry removal":"rename"===e?"Rename":"Remove",`${e}:${n.id}`,`${t?"Retry removal of":"rename"===e?"Rename":"Remove"} ${n.label}`,()=>{t?w.remove(n.id):v(e,n)});i.classList.toggle("profile-destructive","remove"===e),u.append(i)}if(i.append(r,u),s.append(i),"removing"===n.sessionState)for(const e of i.querySelectorAll("button"))e.disabled=e.dataset.focus!==`remove:${n.id}`}i&&(u=i)}i("profiles-count").textContent=`${e.profiles.length}`,n.hidden=0===e.profiles.length&&!e.error,(e.error||e.profiles.some(e=>"removing"===e.sessionState))&&(n.open=!0),a.disabled=!e.ready||e.busy||e.profiles.length>=8,i("profile-limit").hidden=e.profiles.length<8;for(const t of s.querySelectorAll("button"))t.setAttribute("aria-disabled",String(e.busy||t.disabled));if(o.readOnly=e.busy,l.disabled=e.busy,i("profile-cancel").disabled=e.busy,i("profile-status").textContent=e.status||(e.ready||e.error?"":"Loading accounts…"),i("profile-error").textContent=e.error,i("profile-retry").hidden=!e.error||e.busy,d?.profile&&!e.profiles.some(e=>e.id===d?.profile?.id)&&g(),p&&null===h&&!b(r)&&(h=r),null!==u)f(u);else if(!e.busy&&null!==h){const e=t.activeElement;(null===e||e===t.body||n.contains(e)&&!b(e))&&(b(h)?h.focus():f(""))}e.busy||(h=null)}const w=new Qe(y),$=e=>{e.then(e=>{e&&!p&&g()})};return i("profile-providers").append(Re(t,e=>{w.state.busy||$(w.add(e))})),a.addEventListener("click",()=>v("add")),i("profile-cancel").addEventListener("click",g),i("profile-retry").addEventListener("click",()=>{w.retry()}),o.addEventListener("input",()=>o.setCustomValidity("")),r.addEventListener("keydown",e=>{"Escape"!==e.key||w.state.busy||(e.preventDefault(),g())}),r.addEventListener("submit",e=>{if(e.preventDefault(),!d||w.state.busy)return;const{action:t,profile:n}=d;if("remove"!==t&&!o.value.trim())return o.setCustomValidity("Enter a value."),void o.reportValidity();const i="add"===t?w.add(o.value):"rename"===t?w.rename(n.id,o.value):w.remove(n.id);$(i)}),s.addEventListener("keydown",e=>{if("ArrowDown"!==e.key&&"ArrowUp"!==e.key)return;const n=t.activeElement,i=n.dataset.focus?.split(":")[0];if(!i)return;const r=Array.from(s.querySelectorAll("button")).filter(e=>e.dataset.focus?.startsWith(`${i}:`)&&!e.disabled),o=(r.indexOf(n)+("ArrowDown"===e.key?1:-1)+r.length)%r.length;e.preventDefault(),r[o]?.focus()}),y(w.state),w.refresh(),{controller:w,cleanup:()=>{p=!0,w.dispose(),n.remove()}}}(r.parentElement),_=[$.cleanup,()=>h.root.remove()],k=()=>{t.onSignOut?.(),h.forget(),p.hidden=!0,it({type:"SOLID_LOGOUT"}).then(async e=>{await w(),y||e?.ok||(p.hidden=!1,p.textContent="Sign-out couldn’t finish. Check your account and any saves still waiting on this browser.",p.scrollIntoView?.({block:"nearest"}))})};o.addEventListener("sign-out",k),_.push(()=>o.removeEventListener("sign-out",k));const{openSettings:S}=e;if(S){const e=()=>{chrome.runtime.openOptionsPage()};S.addEventListener("click",e),_.push(()=>S.removeEventListener("click",e))}const E=e=>{"SOLID_STATE_CHANGED"===e?.type&&(w(),$.controller.refresh())};chrome.runtime.onMessage.addListener(E),_.push(()=>chrome.runtime?.onMessage?.removeListener?.(E)),v("busy"),w();const x={cleanup:()=>{if(!y){y=!0,b++;for(const e of _)e();nt.delete(d)}},refresh:w};return nt.set(d,x),x}(function(e=document){const t=t=>e.getElementById(t);return{signedOut:t("signed-out"),loginForm:t("login-form"),busy:t("busy"),signedIn:t("signed-in"),accountMenu:t("account-menu"),shortcutProfile:t("shortcut-profile"),openSettings:e.getElementById("open-settings"),notice:e.getElementById("account-notice")}}(),{popup:!0,saving:()=>rt.inProgress(),page:async()=>{const[e]=await chrome.tabs.query({active:!0,currentWindow:!0});return void 0!==e?.id&&function(e){if("string"!=typeof e||e.length>8192)return null;const t=e.trim();if(!/^https?:\/\/[^/\\]/i.test(t))return null;let n;try{n=new URL(t)}catch{return null}if("https:"!==n.protocol&&"http:"!==n.protocol)return null;if(n.username||n.password||!n.hostname)return null;if(n.search){const e=n.search.slice(1).split("&"),t=e.filter(e=>!Oe.has(e.split("=")[0].toLowerCase()));t.length!==e.length&&(n.search=t.join("&"))}const i=n.hash.indexOf(":~:");return-1!==i&&(n.hash=n.hash.slice(0,i).replace(/^#$/,"")),n.href}(e.url)?{next:{save:"page",tabId:e.id,address:e.url,title:e.title},label:`Then save “${Me(e.title||new URL(e.url).host,60)}”`}:null},onAccount:e=>{e!==ot&&(ot=e,rt.inProgress()||e&&async function(){const[e]=await chrome.tabs.query({active:!0,currentWindow:!0});e&&(async function(e){if(!chrome.sidePanel?.open)return;st("open-sites").hidden=!1;const t=()=>{chrome.sidePanel.open({windowId:e.windowId}).then(()=>window.close(),()=>{})};if(st("open-sites").onclick=t,st("manage-site").onclick=t,!URL.canParse(e.url??""))return;const{origin:n,host:i}=new URL(e.url),s=await chrome.runtime.sendMessage({type:"SOLID_ORIGIN_GRANTS_LIST"}).catch(()=>{}),r=Date.now(),o=s?.grants?.find(e=>e.origin===n),a=!!o&&(void 0===o.expiresAt||o.expiresAt>r);st("site-access-text").textContent=a?`${i} has access to data in your pod.`:"",st("site-access").hidden=!a}(e),void 0!==e.id&&await rt.load({tabId:e.id}))}())}}),lt=st("pin-nudge");(async()=>{if(!(await chrome.storage.local.get("solid:show-pin-nudge"))["solid:show-pin-nudge"])return;const e=await(chrome.action?.getUserSettings?.().catch(()=>{}));e?.isOnToolbar||(lt.hidden=!1)})(),st("pin-nudge-dismiss").addEventListener("click",()=>{lt.hidden=!0,chrome.storage.local.remove("solid:show-pin-nudge")});const dt=e=>"cancelled"===e||"shared"===e||"failed"===e,ct="Sharing expired. Review sign-in sharing again.";!function(e,t=chrome){const n=t=>e.querySelector(`#${t}`),i=n("agent-sign-in-status"),s=n("agent-permission-warning"),r=n("agent-permission-warning-message"),o=n("agent-remove-cookie-access"),a=n("agent-profile"),l=n("agent-persona"),d=n("agent-review"),c=n("agent-confirm"),u=n("agent-cancel"),h=n("agent-preview"),p=t.runtime.connect({name:"AGENT_CAPTURE_PERMISSIONS"});let m={phase:"loading",message:"Loading sign-in sharing…",warning:!1,cleanupFailed:!1},f=!1;const g=e=>{f||p.postMessage(e)};let v;const b=(e,t)=>{const n=document.createElement("option");return n.value=e,n.textContent=t,n},y=()=>l.replaceChildren(b("","Choose a persona"),...v?.personas.filter(e=>e.profile===a.value).map(e=>b(e.id,e.label))??[]);let w,$,_,k=!1;const S=()=>!f&&!k&&void 0===$&&!m.warning&&"permission"===m.phase&&void 0!==m.lease&&"permission"===w?.phase&&void 0!==m.expiresAt&&Date.now()<m.expiresAt&&w.armedLease===m.lease&&w.lease===m.lease,E=e=>{void 0!==m.lease&&m.lease===e.lease&&dt(m.phase)&&(e={...m,warning:e.warning,cleanupFailed:e.cleanupFailed}),m=e,clearTimeout(_);const t=void 0===$?m.expiresAt:Math.min($,m.expiresAt??1/0);void 0===$&&!["reviewing","permission"].includes(m.phase)||void 0===t||(_=setTimeout(()=>{k=!0,$=void 0;const e=m.lease;E({...m,phase:"failed",message:ct}),void 0!==e&&g({type:"cancel",lease:e})},Math.max(0,t-Date.now()))),i.textContent=m.message,s.hidden=!m.warning,r.textContent=m.cleanupFailed?"Cookie access could not be removed or its absence verified. Sharing is blocked. Remove it from Chrome's extension settings before sharing.":"Cleaning up a previous sharing. Cookie access is being removed before sharing a sign-in.",m.site&&(n("agent-site").textContent=m.site),m.choices!==v&&(v=m.choices,a.replaceChildren(...v?.profiles.map(e=>b(e.id,e.label))??[]),y());const p="ready"===m.phase&&!m.warning;if(a.disabled=!p,l.disabled=!p,d.textContent="permission"===m.phase?"Allow cookies and review":"Review sign-in sharing",d.disabled=!(p&&l.value||S()),c.disabled="confirming"!==m.phase||m.warning,h.hidden="confirming"!==m.phase,m.preview&&!h.hidden){const{count:e,persona:t,profile:n}=m.preview;h.textContent=`Share ${e} ${1===e?"cookie":"cookies"} for ${m.site} with ${t} (${n})? This gives your agent this site’s sign-in.`}o.disabled=!m.warning||!m.cleanupFailed&&!["ready","failed","cancelled","shared"].includes(m.phase),u.disabled=void 0===m.lease||!0===m.sent||dt(m.phase)};p.onMessage.addListener(e=>{if(["reviewing","permission"].includes(e.phase)){if(void 0!==$&&Date.now()>=$&&(k=!0),k)return E({...e,phase:"failed",message:ct}),void(void 0!==e.lease&&g({type:"cancel",lease:e.lease}));"permission"===e.phase&&void 0!==e.lease&&e.armedLease===e.lease&&void 0!==e.expiresAt&&Date.now()<e.expiresAt&&($=void 0)}w=e,E(e)}),p.onDisconnect.addListener(()=>{t.runtime.lastError,f=!0,clearTimeout(_),dt(m.phase)||E({...m,phase:"failed",message:"Sharing disconnected. Reopen the popup to check cookie access."})}),a.addEventListener("change",()=>{y(),E(m)}),l.addEventListener("change",()=>E(m)),u.addEventListener("click",()=>{void 0===m.lease||dt(m.phase)||(g({type:"cancel",lease:m.lease}),"sending"!==m.phase&&E({...m,phase:"cancelled",message:"Sharing cancelled.",preview:void 0}))}),d.addEventListener("click",()=>{if("ready"===m.phase&&!m.warning&&l.value)k=!1,$=Date.now()+1e4,E({...m,phase:"reviewing",lease:void 0,armedLease:void 0,expiresAt:void 0,message:"Checking the current site…"}),g({type:"start",profile:a.value,persona:l.value});else if(S()){const e=m.lease;if(g({type:"requesting",lease:e}),!S()||m.lease!==e)return void g({type:"permission",lease:e,granted:!1});E({...m,phase:"prompt",message:"Waiting for cookie permission…"});try{t.permissions.request({permissions:["cookies"]}).then(t=>g({type:"permission",lease:e,granted:t}),()=>g({type:"permission",lease:e,granted:!1}))}catch{g({type:"permission",lease:e,granted:!1})}}}),c.addEventListener("click",()=>{if("confirming"===m.phase&&void 0!==m.lease&&!m.warning){if(void 0===m.expiresAt||Date.now()>=m.expiresAt)return g({type:"cancel",lease:m.lease}),void E({...m,phase:"failed",message:ct,preview:void 0});g({type:"confirm",lease:m.lease}),E({...m,phase:"sending",message:"Sharing sign-in…"})}}),o.addEventListener("click",()=>{o.disabled||g({type:"removeCookieAccess"})}),E(m),g({type:"load"})}(document.getElementById("agent-sign-in"))})();
//# sourceMappingURL=popup.js.map