/*! For license information please see save.js.LICENSE.txt */
(()=>{"use strict";const e=globalThis,t=e.ShadowRoot&&(void 0===e.ShadyCSS||e.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,i=Symbol(),r=new WeakMap;class n{constructor(e,t,r){if(this._$cssResult$=!0,r!==i)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=e,this.t=t}get styleSheet(){let e=this.o;const i=this.t;if(t&&void 0===e){const t=void 0!==i&&1===i.length;t&&(e=r.get(i)),void 0===e&&((this.o=e=new CSSStyleSheet).replaceSync(this.cssText),t&&r.set(i,e))}return e}toString(){return this.cssText}}const s=(e,...t)=>{const r=1===e.length?e[0]:t.reduce((t,i,r)=>t+(e=>{if(!0===e._$cssResult$)return e.cssText;if("number"==typeof e)return e;throw Error("Value passed to 'css' function must be a 'css' function result: "+e+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(i)+e[r+1],e[0]);return new n(r,e,i)},o=(i,r)=>{if(t)i.adoptedStyleSheets=r.map(e=>e instanceof CSSStyleSheet?e:e.styleSheet);else for(const t of r){const r=document.createElement("style"),n=e.litNonce;void 0!==n&&r.setAttribute("nonce",n),r.textContent=t.cssText,i.appendChild(r)}},a=t?e=>e:e=>e instanceof CSSStyleSheet?(e=>{let t="";for(const i of e.cssRules)t+=i.cssText;return(e=>new n("string"==typeof e?e:e+"",void 0,i))(t)})(e):e,{is:l,defineProperty:c,getOwnPropertyDescriptor:d,getOwnPropertyNames:h,getOwnPropertySymbols:u,getPrototypeOf:p}=Object,m=globalThis,f=m.trustedTypes,g=f?f.emptyScript:"",v=m.reactiveElementPolyfillSupport,b=(e,t)=>e,y={toAttribute(e,t){switch(t){case Boolean:e=e?g:null;break;case Object:case Array:e=null==e?e:JSON.stringify(e)}return e},fromAttribute(e,t){let i=e;switch(t){case Boolean:i=null!==e;break;case Number:i=null===e?null:Number(e);break;case Object:case Array:try{i=JSON.parse(e)}catch(e){i=null}}return i}},w=(e,t)=>!l(e,t),$={attribute:!0,type:String,converter:y,reflect:!1,useDefault:!1,hasChanged:w};Symbol.metadata??=Symbol("metadata"),m.litPropertyMetadata??=new WeakMap;class _ extends HTMLElement{static addInitializer(e){this._$Ei(),(this.l??=[]).push(e)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(e,t=$){if(t.state&&(t.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(e)&&((t=Object.create(t)).wrapped=!0),this.elementProperties.set(e,t),!t.noAccessor){const i=Symbol(),r=this.getPropertyDescriptor(e,i,t);void 0!==r&&c(this.prototype,e,r)}}static getPropertyDescriptor(e,t,i){const{get:r,set:n}=d(this.prototype,e)??{get(){return this[t]},set(e){this[t]=e}};return{get:r,set(t){const s=r?.call(this);n?.call(this,t),this.requestUpdate(e,s,i)},configurable:!0,enumerable:!0}}static getPropertyOptions(e){return this.elementProperties.get(e)??$}static _$Ei(){if(this.hasOwnProperty(b("elementProperties")))return;const e=p(this);e.finalize(),void 0!==e.l&&(this.l=[...e.l]),this.elementProperties=new Map(e.elementProperties)}static finalize(){if(this.hasOwnProperty(b("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(b("properties"))){const e=this.properties,t=[...h(e),...u(e)];for(const i of t)this.createProperty(i,e[i])}const e=this[Symbol.metadata];if(null!==e){const t=litPropertyMetadata.get(e);if(void 0!==t)for(const[e,i]of t)this.elementProperties.set(e,i)}this._$Eh=new Map;for(const[e,t]of this.elementProperties){const i=this._$Eu(e,t);void 0!==i&&this._$Eh.set(i,e)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(e){const t=[];if(Array.isArray(e)){const i=new Set(e.flat(1/0).reverse());for(const e of i)t.unshift(a(e))}else void 0!==e&&t.push(a(e));return t}static _$Eu(e,t){const i=t.attribute;return!1===i?void 0:"string"==typeof i?i:"string"==typeof e?e.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(e=>this.enableUpdating=e),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(e=>e(this))}addController(e){(this._$EO??=new Set).add(e),void 0!==this.renderRoot&&this.isConnected&&e.hostConnected?.()}removeController(e){this._$EO?.delete(e)}_$E_(){const e=new Map,t=this.constructor.elementProperties;for(const i of t.keys())this.hasOwnProperty(i)&&(e.set(i,this[i]),delete this[i]);e.size>0&&(this._$Ep=e)}createRenderRoot(){const e=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return o(e,this.constructor.elementStyles),e}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(e=>e.hostConnected?.())}enableUpdating(e){}disconnectedCallback(){this._$EO?.forEach(e=>e.hostDisconnected?.())}attributeChangedCallback(e,t,i){this._$AK(e,i)}_$ET(e,t){const i=this.constructor.elementProperties.get(e),r=this.constructor._$Eu(e,i);if(void 0!==r&&!0===i.reflect){const n=(void 0!==i.converter?.toAttribute?i.converter:y).toAttribute(t,i.type);this._$Em=e,null==n?this.removeAttribute(r):this.setAttribute(r,n),this._$Em=null}}_$AK(e,t){const i=this.constructor,r=i._$Eh.get(e);if(void 0!==r&&this._$Em!==r){const e=i.getPropertyOptions(r),n="function"==typeof e.converter?{fromAttribute:e.converter}:void 0!==e.converter?.fromAttribute?e.converter:y;this._$Em=r;const s=n.fromAttribute(t,e.type);this[r]=s??this._$Ej?.get(r)??s,this._$Em=null}}requestUpdate(e,t,i,r=!1,n){if(void 0!==e){const s=this.constructor;if(!1===r&&(n=this[e]),i??=s.getPropertyOptions(e),!((i.hasChanged??w)(n,t)||i.useDefault&&i.reflect&&n===this._$Ej?.get(e)&&!this.hasAttribute(s._$Eu(e,i))))return;this.C(e,t,i)}!1===this.isUpdatePending&&(this._$ES=this._$EP())}C(e,t,{useDefault:i,reflect:r,wrapped:n},s){i&&!(this._$Ej??=new Map).has(e)&&(this._$Ej.set(e,s??t??this[e]),!0!==n||void 0!==s)||(this._$AL.has(e)||(this.hasUpdated||i||(t=void 0),this._$AL.set(e,t)),!0===r&&this._$Em!==e&&(this._$Eq??=new Set).add(e))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(e){Promise.reject(e)}const e=this.scheduleUpdate();return null!=e&&await e,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(const[e,t]of this._$Ep)this[e]=t;this._$Ep=void 0}const e=this.constructor.elementProperties;if(e.size>0)for(const[t,i]of e){const{wrapped:e}=i,r=this[t];!0!==e||this._$AL.has(t)||void 0===r||this.C(t,void 0,i,r)}}let e=!1;const t=this._$AL;try{e=this.shouldUpdate(t),e?(this.willUpdate(t),this._$EO?.forEach(e=>e.hostUpdate?.()),this.update(t)):this._$EM()}catch(t){throw e=!1,this._$EM(),t}e&&this._$AE(t)}willUpdate(e){}_$AE(e){this._$EO?.forEach(e=>e.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(e)),this.updated(e)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(e){return!0}update(e){this._$Eq&&=this._$Eq.forEach(e=>this._$ET(e,this[e])),this._$EM()}updated(e){}firstUpdated(e){}}_.elementStyles=[],_.shadowRootOptions={mode:"open"},_[b("elementProperties")]=new Map,_[b("finalized")]=new Map,v?.({ReactiveElement:_}),(m.reactiveElementVersions??=[]).push("2.1.2");const k=globalThis,S=e=>e,x=k.trustedTypes,E=x?x.createPolicy("lit-html",{createHTML:e=>e}):void 0,A="$lit$",C=`lit$${Math.random().toFixed(9).slice(2)}$`,j="?"+C,I=`<${j}>`,L=document,N=()=>L.createComment(""),T=e=>null===e||"object"!=typeof e&&"function"!=typeof e,D=Array.isArray,U="[ \t\n\f\r]",O=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,M=/-->/g,P=/>/g,R=RegExp(`>|${U}(?:([^\\s"'>=/]+)(${U}*=${U}*(?:[^ \t\n\f\r"'\`<>=]|("|')|))|$)`,"g"),z=/'/g,H=/"/g,W=/^(?:script|style|textarea|title)$/i,V=e=>(t,...i)=>({_$litType$:e,strings:t,values:i}),F=V(1),q=(V(2),V(3),Symbol.for("lit-noChange")),B=Symbol.for("lit-nothing"),Y=new WeakMap,K=L.createTreeWalker(L,129);function G(e,t){if(!D(e)||!e.hasOwnProperty("raw"))throw Error("invalid template strings array");return void 0!==E?E.createHTML(t):t}const Z=(e,t)=>{const i=e.length-1,r=[];let n,s=2===t?"<svg>":3===t?"<math>":"",o=O;for(let t=0;t<i;t++){const i=e[t];let a,l,c=-1,d=0;for(;d<i.length&&(o.lastIndex=d,l=o.exec(i),null!==l);)d=o.lastIndex,o===O?"!--"===l[1]?o=M:void 0!==l[1]?o=P:void 0!==l[2]?(W.test(l[2])&&(n=RegExp("</"+l[2],"g")),o=R):void 0!==l[3]&&(o=R):o===R?">"===l[0]?(o=n??O,c=-1):void 0===l[1]?c=-2:(c=o.lastIndex-l[2].length,a=l[1],o=void 0===l[3]?R:'"'===l[3]?H:z):o===H||o===z?o=R:o===M||o===P?o=O:(o=R,n=void 0);const h=o===R&&e[t+1].startsWith("/>")?" ":"";s+=o===O?i+I:c>=0?(r.push(a),i.slice(0,c)+A+i.slice(c)+C+h):i+C+(-2===c?t:h)}return[G(e,s+(e[i]||"<?>")+(2===t?"</svg>":3===t?"</math>":"")),r]};class J{constructor({strings:e,_$litType$:t},i){let r;this.parts=[];let n=0,s=0;const o=e.length-1,a=this.parts,[l,c]=Z(e,t);if(this.el=J.createElement(l,i),K.currentNode=this.el.content,2===t||3===t){const e=this.el.content.firstChild;e.replaceWith(...e.childNodes)}for(;null!==(r=K.nextNode())&&a.length<o;){if(1===r.nodeType){if(r.hasAttributes())for(const e of r.getAttributeNames())if(e.endsWith(A)){const t=c[s++],i=r.getAttribute(e).split(C),o=/([.?@])?(.*)/.exec(t);a.push({type:1,index:n,name:o[2],strings:i,ctor:"."===o[1]?ie:"?"===o[1]?re:"@"===o[1]?ne:te}),r.removeAttribute(e)}else e.startsWith(C)&&(a.push({type:6,index:n}),r.removeAttribute(e));if(W.test(r.tagName)){const e=r.textContent.split(C),t=e.length-1;if(t>0){r.textContent=x?x.emptyScript:"";for(let i=0;i<t;i++)r.append(e[i],N()),K.nextNode(),a.push({type:2,index:++n});r.append(e[t],N())}}}else if(8===r.nodeType)if(r.data===j)a.push({type:2,index:n});else{let e=-1;for(;-1!==(e=r.data.indexOf(C,e+1));)a.push({type:7,index:n}),e+=C.length-1}n++}}static createElement(e,t){const i=L.createElement("template");return i.innerHTML=e,i}}function Q(e,t,i=e,r){if(t===q)return t;let n=void 0!==r?i._$Co?.[r]:i._$Cl;const s=T(t)?void 0:t._$litDirective$;return n?.constructor!==s&&(n?._$AO?.(!1),void 0===s?n=void 0:(n=new s(e),n._$AT(e,i,r)),void 0!==r?(i._$Co??=[])[r]=n:i._$Cl=n),void 0!==n&&(t=Q(e,n._$AS(e,t.values),n,r)),t}class X{constructor(e,t){this._$AV=[],this._$AN=void 0,this._$AD=e,this._$AM=t}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(e){const{el:{content:t},parts:i}=this._$AD,r=(e?.creationScope??L).importNode(t,!0);K.currentNode=r;let n=K.nextNode(),s=0,o=0,a=i[0];for(;void 0!==a;){if(s===a.index){let t;2===a.type?t=new ee(n,n.nextSibling,this,e):1===a.type?t=new a.ctor(n,a.name,a.strings,this,e):6===a.type&&(t=new se(n,this,e)),this._$AV.push(t),a=i[++o]}s!==a?.index&&(n=K.nextNode(),s++)}return K.currentNode=L,r}p(e){let t=0;for(const i of this._$AV)void 0!==i&&(void 0!==i.strings?(i._$AI(e,i,t),t+=i.strings.length-2):i._$AI(e[t])),t++}}class ee{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(e,t,i,r){this.type=2,this._$AH=B,this._$AN=void 0,this._$AA=e,this._$AB=t,this._$AM=i,this.options=r,this._$Cv=r?.isConnected??!0}get parentNode(){let e=this._$AA.parentNode;const t=this._$AM;return void 0!==t&&11===e?.nodeType&&(e=t.parentNode),e}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(e,t=this){e=Q(this,e,t),T(e)?e===B||null==e||""===e?(this._$AH!==B&&this._$AR(),this._$AH=B):e!==this._$AH&&e!==q&&this._(e):void 0!==e._$litType$?this.$(e):void 0!==e.nodeType?this.T(e):(e=>D(e)||"function"==typeof e?.[Symbol.iterator])(e)?this.k(e):this._(e)}O(e){return this._$AA.parentNode.insertBefore(e,this._$AB)}T(e){this._$AH!==e&&(this._$AR(),this._$AH=this.O(e))}_(e){this._$AH!==B&&T(this._$AH)?this._$AA.nextSibling.data=e:this.T(L.createTextNode(e)),this._$AH=e}$(e){const{values:t,_$litType$:i}=e,r="number"==typeof i?this._$AC(e):(void 0===i.el&&(i.el=J.createElement(G(i.h,i.h[0]),this.options)),i);if(this._$AH?._$AD===r)this._$AH.p(t);else{const e=new X(r,this),i=e.u(this.options);e.p(t),this.T(i),this._$AH=e}}_$AC(e){let t=Y.get(e.strings);return void 0===t&&Y.set(e.strings,t=new J(e)),t}k(e){D(this._$AH)||(this._$AH=[],this._$AR());const t=this._$AH;let i,r=0;for(const n of e)r===t.length?t.push(i=new ee(this.O(N()),this.O(N()),this,this.options)):i=t[r],i._$AI(n),r++;r<t.length&&(this._$AR(i&&i._$AB.nextSibling,r),t.length=r)}_$AR(e=this._$AA.nextSibling,t){for(this._$AP?.(!1,!0,t);e!==this._$AB;){const t=S(e).nextSibling;S(e).remove(),e=t}}setConnected(e){void 0===this._$AM&&(this._$Cv=e,this._$AP?.(e))}}class te{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(e,t,i,r,n){this.type=1,this._$AH=B,this._$AN=void 0,this.element=e,this.name=t,this._$AM=r,this.options=n,i.length>2||""!==i[0]||""!==i[1]?(this._$AH=Array(i.length-1).fill(new String),this.strings=i):this._$AH=B}_$AI(e,t=this,i,r){const n=this.strings;let s=!1;if(void 0===n)e=Q(this,e,t,0),s=!T(e)||e!==this._$AH&&e!==q,s&&(this._$AH=e);else{const r=e;let o,a;for(e=n[0],o=0;o<n.length-1;o++)a=Q(this,r[i+o],t,o),a===q&&(a=this._$AH[o]),s||=!T(a)||a!==this._$AH[o],a===B?e=B:e!==B&&(e+=(a??"")+n[o+1]),this._$AH[o]=a}s&&!r&&this.j(e)}j(e){e===B?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,e??"")}}class ie extends te{constructor(){super(...arguments),this.type=3}j(e){this.element[this.name]=e===B?void 0:e}}class re extends te{constructor(){super(...arguments),this.type=4}j(e){this.element.toggleAttribute(this.name,!!e&&e!==B)}}class ne extends te{constructor(e,t,i,r,n){super(e,t,i,r,n),this.type=5}_$AI(e,t=this){if((e=Q(this,e,t,0)??B)===q)return;const i=this._$AH,r=e===B&&i!==B||e.capture!==i.capture||e.once!==i.once||e.passive!==i.passive,n=e!==B&&(i===B||r);r&&this.element.removeEventListener(this.name,this,i),n&&this.element.addEventListener(this.name,this,e),this._$AH=e}handleEvent(e){"function"==typeof this._$AH?this._$AH.call(this.options?.host??this.element,e):this._$AH.handleEvent(e)}}class se{constructor(e,t,i){this.element=e,this.type=6,this._$AN=void 0,this._$AM=t,this.options=i}get _$AU(){return this._$AM._$AU}_$AI(e){Q(this,e)}}const oe=k.litHtmlPolyfillSupport;oe?.(J,ee),(k.litHtmlVersions??=[]).push("3.3.3");const ae=globalThis;class le extends _{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){const e=super.createRenderRoot();return this.renderOptions.renderBefore??=e.firstChild,e}update(e){const t=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(e),this._$Do=((e,t,i)=>{const r=i?.renderBefore??t;let n=r._$litPart$;if(void 0===n){const e=i?.renderBefore??null;r._$litPart$=n=new ee(t.insertBefore(N(),e),e,void 0,i??{})}return n._$AI(e),n})(t,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return q}}le._$litElement$=!0,le.finalized=!0,ae.litElementHydrateSupport?.({LitElement:le});const ce=ae.litElementPolyfillSupport;ce?.({LitElement:le}),(ae.litElementVersions??=[]).push("4.2.2");class de{constructor(e){}get _$AU(){return this._$AM._$AU}_$AT(e,t,i){this._$Ct=e,this._$AM=t,this._$Ci=i}_$AS(e,t){return this.update(e,t)}update(e,t){return this.render(...t)}}class he extends de{constructor(e){if(super(e),this.it=B,2!==e.type)throw Error(this.constructor.directiveName+"() can only be used in child bindings")}render(e){if(e===B||null==e)return this._t=void 0,this.it=e;if(e===q)return e;if("string"!=typeof e)throw Error(this.constructor.directiveName+"() called with a non-string value");if(e===this.it)return this._t;this.it=e;const t=[e];return t.raw=t,this._t={_$litType$:this.constructor.resultType,strings:t,values:[]}}}he.directiveName="unsafeHTML",he.resultType=1;const ue=(e=>(...t)=>({_$litDirective$:e,values:t}))(he),pe="app-shell-theme",me="undefined"!=typeof window&&"undefined"!=typeof document;function fe(){if(!me)return null;try{const e=window.localStorage.getItem(pe);return"light"===e||"dark"===e||"system"===e?e:null}catch{return null}}function ge(e){return"system"===e?me&&"function"==typeof window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light":e}function ve(e){if(!me)return;const t=document.documentElement;t.classList.toggle("dark","dark"===e),t.style.colorScheme=e}const be=s`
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
`,ye=_e('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>'),we=_e('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'),$e=_e('<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>');function _e(e){return`<svg part="icon" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${e}</svg>`}class ke extends le{static properties={theme:{type:String,reflect:!0},resolvedTheme:{type:String,attribute:"resolved-theme",reflect:!0}};mql=null;onSystemChange=()=>this.applyTheme(this.theme,!1);static styles=[be,s`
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
    `];constructor(){super(),this.theme="system",this.resolvedTheme="light"}connectedCallback(){super.connectedCallback();const e=fe();this.applyTheme(e??"system",!1)}disconnectedCallback(){super.disconnectedCallback(),this.teardownMediaListener()}applyTheme(e,t){this.theme=e;const i=ge(e);this.resolvedTheme=i,ve(i),t&&function(e){if(me)try{window.localStorage.setItem(pe,e)}catch{}}(e),this.syncMediaListener(e),this.dispatchEvent(new CustomEvent("theme-change",{detail:{theme:e,resolvedTheme:i},bubbles:!0,composed:!0}))}syncMediaListener(e){"system"===e&&"undefined"!=typeof window&&window.matchMedia?this.mql||(this.mql=window.matchMedia("(prefers-color-scheme: dark)"),this.mql.addEventListener("change",this.onSystemChange)):this.teardownMediaListener()}teardownMediaListener(){this.mql&&(this.mql.removeEventListener("change",this.onSystemChange),this.mql=null)}onClick=()=>{this.applyTheme(function(e){switch(e){case"light":return"dark";case"dark":return"system";default:return"light"}}(this.theme),!0)};render(){const e="dark"===this.theme?we:"light"===this.theme?ye:$e,t="dark"===this.theme?"Dark":"light"===this.theme?"Light":"System";return F`
      <button
        part="button"
        type="button"
        @click=${this.onClick}
        aria-label=${`${t}: change colour theme`}
        title=${`Theme: ${t}`}
      >
        ${i=e,ue(i)}
        <span part="label" class="label">${t}</span>
      </button>
    `;var i}willUpdate(e){if(e.has("theme")&&this.hasUpdated){const e=ge(this.theme);e!==this.resolvedTheme&&(this.resolvedTheme=e,ve(e)),this.syncMediaListener(this.theme)}}}function Se(e){const t=e.trim().split(/\s+/).filter(Boolean);return 0===t.length?"?":1===t.length?t[0].slice(0,2).toUpperCase():(t[0][0]+t[t.length-1][0]).toUpperCase()}"undefined"==typeof customElements||customElements.get("jeswr-theme-toggle")||customElements.define("jeswr-theme-toggle",ke);class xe extends le{static properties={webId:{type:String,attribute:"webid",reflect:!0},name:{type:String,reflect:!0},avatarUrl:{type:String,attribute:"avatar-url",reflect:!0},_open:{state:!0}};onDocPointer=e=>{e.composedPath().includes(this)||(this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0))};static styles=[be,s`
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
    `];constructor(){super(),this.webId=null,this.name=null,this.avatarUrl=null,this._open=!1}disconnectedCallback(){super.disconnectedCallback(),this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0)}toggle=()=>{this._open=!this._open,this._open?document.addEventListener("pointerdown",this.onDocPointer,!0):document.removeEventListener("pointerdown",this.onDocPointer,!0)};signOut=()=>{this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0),this.dispatchEvent(new CustomEvent("sign-out",{bubbles:!0,composed:!0}))};onKeyDown=e=>{"Escape"===e.key&&this._open&&(this.renderRoot.querySelector(".trigger")?.focus(),this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0))};render(){const e=this.name||this.webId||"Account",t=Boolean(this.name||this.webId);return F`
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
          ${this.avatarUrl?F`<img src=${this.avatarUrl} alt="" />`:t?(i=e,Se(i)):"?"}
        </span>
        <span part="trigger-name" class="trigger-name">${this.name||"Signed in"}</span>
      </button>
      ${this._open?F`
              <div part="menu" class="menu" role="menu" @keydown=${this.onKeyDown}>
                <div part="identity" class="identity">
                  <span class="identity-name">${e}</span>
                  ${this.webId?F`<span part="webid" class="identity-webid">${this.webId}</span>`:B}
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
    `;var i}}"undefined"==typeof customElements||customElements.get("jeswr-account-menu")||customElements.define("jeswr-account-menu",xe);const Ee=[{value:"bug",label:"Bug",emoji:"🐛",titlePrefix:"[Bug]"},{value:"feedback",label:"Feedback",emoji:"💡",titlePrefix:"[Feedback]"},{value:"help",label:"Help",emoji:"❓",titlePrefix:"[Help]"}];class Ae extends le{static properties={repo:{type:String,reflect:!0},appName:{type:String,attribute:"app-name",reflect:!0},appVersion:{type:String,attribute:"app-version",reflect:!0},webId:{type:String,attribute:"webid",reflect:!0},label:{type:String,reflect:!0},submit:{attribute:!1},_open:{state:!0},_category:{state:!0},_description:{state:!0},_includeWebId:{state:!0},_phase:{state:!0},_result:{state:!0},_errorMessage:{state:!0}};#e=0;previouslyFocused=null;static styles=[be,s`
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
    `];constructor(){super(),this.repo="",this.appName="",this.appVersion=null,this.webId=null,this.label="Feedback",this._open=!1,this._category="bug",this._description="",this._includeWebId=!1,this._phase="idle",this._result=null,this._errorMessage=null}disconnectedCallback(){super.disconnectedCallback(),this.previouslyFocused=null,this._open=!1,++this.#e,document.removeEventListener("keydown",this.onKeyDown,!0)}openDialog=()=>{++this.#e,this.previouslyFocused=this.shadowRoot?.activeElement??document.activeElement,this._category="bug",this._description="",this._includeWebId=!1,this._phase="idle",this._result=null,this._errorMessage=null,this._open=!0,document.addEventListener("keydown",this.onKeyDown,!0)};closeDialog=()=>{this._open&&(++this.#e,this._open=!1,document.removeEventListener("keydown",this.onKeyDown,!0),this.previouslyFocused?.focus?.(),this.previouslyFocused=null)};updated(e){if(e.has("_open")&&this._open){const e=this.renderRoot.querySelector("textarea");e?.focus()}}onKeyDown=e=>{if(!this._open)return;if("Escape"===e.key)return void this.closeDialog();if("Tab"!==e.key)return;const t=this.renderRoot.querySelector(".dialog");if(!t)return;const i=this.tabbable(t);if(0===i.length)return e.preventDefault(),void t.focus();const r=i[0],n=i[i.length-1],s=this.renderRoot.activeElement;e.shiftKey?s!==r&&s&&t.contains(s)||(e.preventDefault(),n.focus()):s!==n&&s&&t.contains(s)||(e.preventDefault(),r.focus())};tabbable(e){const t=Array.from(e.querySelectorAll('a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')),i=new Map;for(const e of t)e instanceof HTMLInputElement&&"radio"===e.type&&e.name&&(void 0===i.get(e.name)||e.checked)&&i.set(e.name,e);return t.filter(e=>!(e instanceof HTMLInputElement&&"radio"===e.type&&e.name)||i.get(e.name)===e)}buildPayload(){const e={appName:this.appName,appVersion:this.appVersion??void 0,pageUrl:"undefined"!=typeof location?location.href:void 0,userAgent:"undefined"!=typeof navigator?navigator.userAgent:void 0,webId:this._includeWebId&&this.webId?this.webId:void 0},t=function(e,t){const i=Ee.find(t=>t.value===e)??Ee[0],r=t.split("\n").map(e=>e.trim()).find(Boolean)??"",n=r.length>80?`${r.slice(0,79)}…`:r;return n?`${i.titlePrefix} ${n}`:i.titlePrefix}(this._category,this._description),i=function(e,t){const i=[];i.push(e.trim()),i.push(""),i.push("---");const r=t.appVersion?` ${t.appVersion}`:"";return i.push(`App: ${t.appName}${r}`),t.pageUrl&&i.push(`Page: ${t.pageUrl}`),t.userAgent&&i.push(`UA: ${t.userAgent}`),t.webId&&i.push(`Reporter WebID: ${t.webId}`),i.join("\n")}(this._description,e);return{repo:this.repo,category:this._category,title:t,body:i,labels:(r=this._category,["user-feedback",r]),description:this._description,diagnostics:e};var r}handleSubmit=async e=>{if(e.preventDefault(),!this._description.trim())return;const t=this.#e,i=this.buildPayload();if(this.dispatchEvent(new CustomEvent("feedback-submit",{detail:i,bubbles:!0,composed:!0})),this.submit){this._phase="submitting",this._errorMessage=null;try{const e=await this.submit(i);if(t!==this.#e)return;this._result=e,this._phase="success"}catch(e){if(t!==this.#e)return;this._errorMessage=e instanceof Error?e.message:"Could not submit feedback.",this._phase="error"}return}let r;try{r=function(e){const{repo:t,title:i,body:r,labels:n}=e;if(!function(e){if("string"!=typeof e)return!1;if(!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/.test(e))return!1;const t=e.slice(e.indexOf("/")+1);return"."!==t&&".."!==t}(t))throw new Error(`Invalid GitHub repo "${t}" — expected "owner/repo" (alphanumerics, ., _, -).`);const s=new URLSearchParams;return s.set("title",i),s.set("body",r),n.length>0&&s.set("labels",n.join(",")),`https://github.com/${t}/issues/new?${s.toString()}`}({repo:i.repo,title:i.title,body:i.body,labels:i.labels})}catch(e){return this._errorMessage=e instanceof Error?e.message:"Could not build the issue link.",void(this._phase="error")}"undefined"!=typeof window&&window.open(r,"_blank","noopener,noreferrer"),this.closeDialog()};renderSuccessBody(e){return F`
      <div style="margin-top:0.75rem; display:flex; flex-direction:column; gap:0.75rem; font-size:0.875rem;">
        <p style="margin:0;">
          Thanks — tracked as
          <a href=${e.url} target="_blank" rel="noopener noreferrer">#${e.number}</a>.
        </p>
        <div class="actions">
          <button class="btn" type="button" @click=${this.closeDialog}>Close</button>
        </div>
      </div>
    `}renderCategoryChooser(){return F`
      <fieldset>
        <legend>What is this about?</legend>
        <div class="cats">
          ${Ee.map(e=>{const t=this._category===e.value;return F`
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
    `}renderForm(e){const t="submitting"===this._phase?"Sending…":this.submit?"Send feedback":"Open issue on GitHub";return F`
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

        ${this.webId?F`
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

        ${"error"===this._phase&&this._errorMessage?F`<p class="err" role="alert">${this._errorMessage}</p>`:B}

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
    `}renderDialog(){const e=this.appVersion?` ${this.appVersion}`:"";return F`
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
    `}render(){return F`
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
    `}}"undefined"==typeof customElements||customElements.get("jeswr-feedback-button")||customElements.define("jeswr-feedback-button",Ae);const Ce="undefined"!=typeof globalThis&&"function"==typeof globalThis.fetch?globalThis.fetch.bind(globalThis):void 0;class je extends le{static properties={controller:{attribute:!1},initialWebId:{type:String,attribute:"initial-webid"},webIdLabel:{type:String,attribute:"webid-label",reflect:!0},subtitle:{type:String,reflect:!0},addAccountLabel:{type:String,attribute:"add-account-label",reflect:!0},autoRestore:{attribute:"auto-restore",reflect:!0,converter:{fromAttribute:e=>{if(null===e)return!0;const t=e.trim().toLowerCase();return!("false"===t||"0"===t||"off"===t||"no"===t)},toAttribute:e=>e?null:"false"}},heading:{type:String},_phase:{state:!0},_webIdInput:{state:!0},_error:{state:!0},_showInput:{state:!0}};#t=Ce;#i=!1;#r=!1;#n=0;get fetch(){return this.controller?.authenticatedFetch??this.#s()}get publicFetch(){return this.controller?.publicFetch??this.#s()}get webId(){return this.controller?.webId??null}#s(){return this.#t?this.#t:()=>Promise.reject(new Error("No fetch available in this environment"))}static styles=[be,s`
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
    `];constructor(){super(),this.initialWebId="",this.webIdLabel="Your WebID",this.subtitle="Sign in with your Solid identity (WebID).",this.addAccountLabel="Use a different WebID",this.autoRestore=!0,this.heading="Sign in",this._phase="idle",this._webIdInput="",this._error=null,this._showInput=!1}connectedCallback(){super.connectedCallback(),this.#r||(this._webIdInput=this.initialWebId||""),this.#o(),this.#a()}disconnectedCallback(){super.disconnectedCallback(),this.#n++,"restoring"!==this._phase&&"authenticating"!==this._phase||(this.#i=!1)}#o(){const e=this.controller;e&&(e.webId?this._phase="authenticated":"authenticated"!==this._phase&&"authenticating"!==this._phase||(this._phase="idle"))}willUpdate(e){if(e.has("initialWebId")&&!this.#r&&(this._webIdInput=this.initialWebId||""),!e.has("controller"))return;const t=e.get("controller");if(t&&t!==this.controller){const e=t.webId??null;this.#n++,this.#i=!1,this._phase="idle",this._error=null,this._showInput=!1,null!==e&&null===this.webId&&this.#l()}this.#a()}#a(){if(this.#i)return;const e=this.controller;if(!e)return;if(this.#i=!0,e.webId)return this._phase="authenticated",void this.#l();if(!this.autoRestore)return void(this._phase="idle");const t=this.#n;this._phase="restoring",this._error=null,e.restore().then(e=>{t===this.#n&&("restored"===e.outcome?(this._phase="authenticated",this.#l()):this._phase="idle")}).catch(()=>{t===this.#n&&(this._phase="idle")})}#c=async e=>{const t=this.controller;if(!t)return;const i=++this.#n;this._error=null,this._phase="authenticating";try{const r=await t.login(e);if(i!==this.#n)return;this._phase="authenticated",this.dispatchEvent(new CustomEvent("login",{detail:{webId:r.webId},bubbles:!0,composed:!0})),this.#l()}catch(e){if(i!==this.#n)return;const t=e instanceof DOMException&&"AbortError"===e.name||e instanceof Error&&/cancel/i.test(e.name+e.message);this._error=t?null:e instanceof Error?e.message:"Could not sign in. Please try again.",this._phase="idle"}};#d=e=>{e.preventDefault();const t=this._webIdInput.trim();t&&this.#c(t)};#h=async()=>{const e=this.controller;if(!e)return;const t=this.#n;let i;try{await e.logout()}catch(e){i=e}t===this.#n&&(this.#n++,null===e.webId?(this._phase="idle",this._showInput=!1,this._error=void 0===i?null:i instanceof Error?`Signed out, but couldn't fully clear stored credentials: ${i.message}`:"Signed out, but couldn't fully clear stored credentials.",this.dispatchEvent(new CustomEvent("logout",{bubbles:!0,composed:!0})),this.#l()):(this._phase="authenticated",this._error=i instanceof Error?`Could not sign out: ${i.message}`:"Could not sign out."))};#l(){const e=this.webId;this.dispatchEvent(new CustomEvent("session-change",{detail:{webId:e,loggedIn:null!==e},bubbles:!0,composed:!0}))}renderAccount(e){const t=e.displayName||e.webId;return F`
      <button
        part="account"
        class="account"
        type="button"
        ?disabled=${"authenticating"===this._phase}
        @click=${()=>{this.#c(e.webId)}}
      >
        <span part="avatar" class="avatar" aria-hidden="true">
          ${e.avatarUrl?F`<img src=${e.avatarUrl} alt="" />`:Ie(t)}
        </span>
        <span class="account-text">
          <span class="account-name">${t}</span>
          <span class="account-webid">${e.webId}</span>
        </span>
      </button>
    `}renderPrompt(){const e=this.controller?.recentAccounts()??[],t="authenticating"===this._phase,i=this._showInput||0===e.length||this._webIdInput.trim().length>0;return F`
      <h2 part="heading">${this.heading}</h2>
      <p class="subtle">${this.subtitle}</p>
      ${e.length>0?F`
              <div part="accounts" class="accounts" role="group" aria-label="Recent accounts">
                ${e.map(e=>this.renderAccount(e))}
              </div>
            `:B}
      ${e.length>0&&!i?F`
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
      ${i?F`
              <form part="form" @submit=${this.#d}>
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
                    @input=${e=>{this.#r=!0,this._webIdInput=e.target.value}}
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
      ${this._error?F`<p part="error" class="err" role="alert">${this._error}</p>`:B}
    `}renderAuthenticated(){const e=this.webId;return F`
      <div part="signed-in" class="signed-in">
        <h2 part="heading">Signed in</h2>
        <div class="identity">
          <span part="avatar" class="avatar" aria-hidden="true">${Ie(e??"?")}</span>
          <span class="account-text">
            <span class="account-name">Your Solid account</span>
            ${e?F`<span part="webid" class="account-webid">${e}</span>`:B}
          </span>
        </div>
        <slot></slot>
        ${this._error?F`<p part="error" class="err" role="alert">${this._error}</p>`:B}
        <button
          part="logout-button"
          class="btn secondary"
          type="button"
          @click=${()=>{this.#h()}}
        >
          Sign out
        </button>
      </div>
    `}render(){if(!this.controller)return F`
        <div part="panel" class="panel">
          <p class="subtle" part="not-configured">
            Login is not configured: set the <code>.controller</code> property
            (e.g. <code>createReactiveAuthController()</code> from
            <code>@jeswr/solid-elements/auth</code>).
          </p>
        </div>
      `;let e;return e="restoring"===this._phase?F`
        <div part="restoring" class="restoring" role="status" aria-live="polite">
          <span class="spinner" aria-hidden="true"></span>
          <span>Restoring your session…</span>
        </div>
      `:"authenticated"===this._phase?this.renderAuthenticated():this.renderPrompt(),F`<div part="panel" class="panel">${e}</div>`}}function Ie(e){const t=e.trim();if(!t)return"?";try{const e=new URL(t).hostname.replace(/^www\./,"");return((e.split(".").filter(Boolean)[0]??e).slice(0,2)||"?").toUpperCase()}catch{return Se(t)}}"undefined"==typeof customElements||customElements.get("jeswr-login-panel")||customElements.define("jeswr-login-panel",je);class Le extends le{static properties={heading:{type:String,reflect:!0},description:{type:String,reflect:!0}};static styles=[be,s`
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
    `];constructor(){super(),this.heading=null,this.description=null}render(){return F`
      <div part="wrap" class="wrap">
        <slot name="icon" class="icon"></slot>
        ${this.heading?F`<p part="title" class="title">${this.heading}</p>`:B}
        <slot name="title"></slot>
        ${this.description?F`<p part="description" class="desc">${this.description}</p>`:B}
        <slot name="description"></slot>
        <div part="action" class="action"><slot name="action"></slot></div>
      </div>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-empty-state")||customElements.define("jeswr-empty-state",Le);class Ne extends le{static properties={heading:{type:String,reflect:!0},description:{type:String,reflect:!0}};static styles=[be,s`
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
    `];constructor(){super(),this.heading=null,this.description=null}render(){return F`
      <div part="wrap" class="wrap" role="alert">
        <slot name="icon">
          <svg part="icon" class="default-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 8v4M12 16h.01" />
          </svg>
        </slot>
        ${this.heading?F`<p part="title" class="title">${this.heading}</p>`:B}
        <slot name="title"></slot>
        ${this.description?F`<p part="description" class="desc">${this.description}</p>`:B}
        <slot name="description"></slot>
        <div part="action" class="action"><slot name="action"></slot></div>
      </div>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-error-state")||customElements.define("jeswr-error-state",Ne);class Te extends le{static properties={label:{type:String,reflect:!0}};static styles=[be,s`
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
    `];constructor(){super(),this.label=null}render(){return F`
      <span
        part="status"
        class="status"
        role="status"
        aria-live="polite"
        aria-label=${this.label??"Loading"}
      >
        <span part="spinner" class="spinner" aria-hidden="true"></span>
        ${this.label?F`<span part="label">${this.label}</span>`:B}
      </span>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-loading")||customElements.define("jeswr-loading",Te);const De=new Set(["idle","saving","saved","error"]);class Ue extends le{static properties={state:{type:String,reflect:!0},savingLabel:{type:String,attribute:"saving-label",reflect:!0},savedLabel:{type:String,attribute:"saved-label",reflect:!0},errorLabel:{type:String,attribute:"error-label",reflect:!0}};static styles=[be,s`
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
    `];constructor(){super(),this.state="idle",this.savingLabel="Saving…",this.savedLabel="Saved",this.errorLabel="Error"}get safeState(){return De.has(this.state)?this.state:"idle"}render(){const e=this.safeState;return"idle"===e?F`<span part="status" role="status" aria-live="polite"></span>`:"saving"===e?F`
        <span part="status" class="status" role="status" aria-live="polite">
          <span part="spinner" class="spinner" aria-hidden="true"></span>
          <span part="label">${this.savingLabel}</span>
        </span>
      `:"saved"===e?F`
        <span part="status" class="status" role="status" aria-live="polite">
          <svg part="glyph" class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M20 6 9 17l-5-5" />
          </svg>
          <span part="label">${this.savedLabel}</span>
        </span>
      `:F`
      <span part="status" class="status error" role="status" aria-live="polite">
        <svg part="glyph" class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 8v4M12 16h.01" />
        </svg>
        <span part="label">${this.errorLabel}</span>
      </span>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-saving-indicator")||customElements.define("jeswr-saving-indicator",Ue);const Oe=Object.freeze([{id:"solidcommunity",name:"solidcommunity.net",issuer:"https://solidcommunity.net/",description:"Free, run by the Solid community",signUpUrl:"https://solidcommunity.net/.account/login/password/register/"},{id:"inrupt",name:"Inrupt PodSpaces",issuer:"https://login.inrupt.com/",description:"Run by Inrupt",signUpUrl:"https://start.inrupt.com/"},{id:"teamid",name:"teamid.live",issuer:"https://teamid.live/",description:"Free, quick sign-up"}].map(e=>Object.freeze(e)));function Me(e,t){const i=e.replace(/(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu," ").replace(/\s+/g," ").trim(),r=[...i];return r.length>t?`${r.slice(0,t-1).join("").trimEnd()}…`:i}function Pe(e){try{return new URL(e).host}catch{return e}}async function Re(e,t=!1,i){return await new Promise(r=>{chrome.runtime.sendMessage({type:"SOLID_SIGN_IN",address:e,account:t,...i?{next:i}:{}},e=>r(chrome.runtime.lastError?void 0:e))}).catch(()=>{})??{error:"The extension didn’t answer. Try again."}}function ze(e){return e.split(",").map(e=>e.trim()).filter(Boolean)}function He(e){const t=e.ownerDocument,i=t.createElement("div");i.className="save-tags",i.setAttribute("role","group"),i.setAttribute("aria-label","Used before");let r=[],n=!1;const s=()=>{const{done:s,offered:o}=function(e,t,i){const r=ze(e),n=e=>{const i=new Set(e.map(e=>e.toLowerCase()));return t.filter(e=>!i.has(e.toLowerCase()))},s=r.at(-1);if(i&&s&&!/,\s*$/.test(e)){const e=s.toLowerCase(),i=n(r).filter(t=>t.toLowerCase().includes(e)),o=i.filter(t=>t.toLowerCase().startsWith(e)),a=[...o,...i.filter(e=>!o.includes(e))],l=t.some(t=>t.toLowerCase()===e);if(a.length||!l)return{done:r.slice(0,-1),offered:a.slice(0,6)}}return{done:r,offered:n(r).slice(0,6)}}(e.value,r,n);i.replaceChildren(...o.map(i=>{const r=t.createElement("button");return r.type="button",r.textContent=i,r.disabled=e.disabled,r.addEventListener("click",()=>{e.value=`${[...s,i].join(", ")}, `,e.focus(),e.dispatchEvent(new Event("input"))}),r})),i.hidden=!i.childElementCount};return e.addEventListener("input",()=>{n=!0,s()}),s(),{element:i,offer(e,o){r=e,o&&(n=!1),i.contains(t.activeElement)||s()}}}TypeError,Error;const We=["title","description","note","tags"],Ve={title:"title",description:"description",note:"note",tags:"tags"},Fe=e=>({title:e.title,description:e.description,note:e.note,tags:e.tags.join(", ")}),qe=(e,t,i)=>"tags"===e?JSON.stringify(ze(t).sort())===JSON.stringify(ze(i).sort()):t===i;class Be{held;saved;page;filled;inherited=new Map;titleFromScratch=!1;clashes=[];constructor(e){this.held=e,this.page={...e},this.filled=this.page}differing(e){return We.filter(t=>!qe(t,this.held[t],e[t]))}get typed(){return this.differing(this.saved?Fe(this.saved):this.page)}get sources(){if(this.inherited.size)return[...this.inherited.keys()].filter(e=>"title"!==e||!this.titleFromScratch)}restoreSources(e){for(const t of e)this.inherited.has(t)||this.inherited.set(t,this.held[t]);this.titleFromScratch=this.inherited.has("title")&&!e.includes("title")}get carriesDetails(){return this.differing(this.filled).some(e=>{if("title"===e&&this.titleFromScratch)return!1;const t=this.held[e];return!!t&&this.inherited.has(e)&&!qe(e,t,this.page[e])})}titleEdited(e,t){const i=this.inherited.get("title");if(!i)return;if(t instanceof InputEvent){if("historyUndo"===t.inputType||"historyRedo"===t.inputType)return void(this.titleFromScratch=!1);if("insertText"===t.inputType&&t.data===e)return void(this.titleFromScratch=!0);if(e&&t.data!==e)return}if(this.titleFromScratch=!e,i.includes(e)||e.includes(i))return;const r=new Set;for(let t=1;t<e.length;t++)r.add(e.slice(t-1,t+1));for(let e=1;e<i.length;e++)if(r.has(i.slice(e-1,e+1)))return;this.titleFromScratch=!0}fill(e,t=!1){const i=this.saved&&Fe(this.saved),r=t?[]:this.differing(this.filled),n=Fe(e),s=t||r.includes("note")?"":this.page.note;for(const e of We)r.includes(e)||(this.held[e]=n[e],"title"===e&&(this.titleFromScratch=!1),n[e]&&!qe(e,n[e],this.page[e])?this.inherited.set(e,n[e]):this.inherited.delete(e));s&&!n.note.includes(s)&&(this.held.note=n.note?`${n.note}\n\n${s}`:s),this.clashes=i?r.filter(e=>!qe(e,i[e],n[e])&&!qe(e,this.held[e],n[e])):[],this.filled=Object.fromEntries(We.map(e=>[e,(r.includes(e)?n:this.held)[e]])),this.saved=e}leave(){if(!this.saved)return;const e=this.differing(this.filled);for(const t of We)e.includes(t)||(this.held[t]=this.page[t],this.inherited.delete(t));this.filled=this.page,this.saved=void 0,this.clashes=[]}changes(){return Object.fromEntries(this.typed.map(e=>[e,this.held[e]]))}changedElsewhere(){const e=this.clashes.map(e=>Ve[e]),t=e.pop(),i=e.length?`${e.join(", ")} and ${t}`:t;return["This bookmark changed somewhere else, so your changes aren’t saved yet.",i?`The newest version is loaded, but your own ${i} would replace what it says now.`:"The newest version is loaded, with your changes kept.","Check it, then save again."].join(" ")}}const Ye={bookmark:{button:"Save bookmark",choice:"Bookmark",heading:"Save this page",saved:"Saved to your bookmarks",open:"Open bookmarks"},recipe:{button:"Save recipe",choice:"Recipe",heading:"Save this recipe",saved:"Saved to your recipes",open:"Open recipe"},event:{button:"Save event",choice:"Event",heading:"Save this event",saved:"Saved to your calendar",open:"Open event"}},Ke="Only you can see it.",Ge={private:Ke,shared:"Other people can see or change this calendar.",public:"Anyone can see this calendar.",unknown:"We couldn’t check who can see this calendar. We’ll save only if it’s private."};async function Ze(e){return await new Promise(t=>{chrome.runtime.sendMessage(e,e=>t(chrome.runtime.lastError?void 0:e))}).catch(()=>{})||(["SOLID_SAVE_COMMIT","SOLID_SAVE_UPDATE","SOLID_SAVE_REMOVE"].includes(e.type)?{error:"Something went wrong and we can’t confirm the save. Check your pod before trying again.",unconfirmed:!0}:{error:"SOLID_SAVE_UNDO"===e.type?"We couldn’t confirm the undo. Check your pod before trying again.":"The extension didn’t answer. Try again."})}ve(ge(fe()??"system"));const Je=document.getElementById("save"),Qe=new URLSearchParams(location.search).get("draft")??"",Xe=()=>et.load({draftId:Qe}),et=function(e,t){const i=e.ownerDocument;let r,n,s,o=0,a=!1;function l(e,t={},...r){const n=i.createElement(e);for(const[e,i]of Object.entries(t))void 0!==i&&(e.includes("-")||"role"===e||"for"===e?n.setAttribute(e,String(i)):n[e]=i);return n.append(...r),n}const c=e=>l("h2",{id:"save-heading",className:"save-heading",tabIndex:-1},e),d=(...t)=>{s=void 0,e.replaceChildren(...t)},h=(e,t,...i)=>d(c(e),l("p",{className:"save-message"},t),...i),u=()=>{o++,r=void 0,a=!1,clearTimeout(n),e.removeAttribute("aria-busy"),d()},p=i=>{if("SOLID_STATE_CHANGED"===i?.type&&s?.(),"SOLID_SAVE_CLEARED"===i?.type){if(i.profileId&&r&&i.profileId!==r){const t=e.querySelector("#save-account");for(const e of t?.options??[])e.value===i.profileId&&e.remove();const r=e.querySelector("#save-transfer");return void(r?.dataset.target===i.profileId&&r.close())}e.childElementCount&&(u(),h("Signed out","This form was cleared when the account signed out."),e.querySelector("h2")?.focus(),t.onCleared?.())}};return chrome.runtime.onMessage?.addListener(p),{load:async function(u){const p=++o;a=!1,r=void 0,clearTimeout(n),e.setAttribute("aria-busy","true"),d(c("Save this page"),l("p",{className:"form-hint",role:"status"},"Reading this page…"));const m=await Ze({type:"SOLID_SAVE_DRAFT",...u});p===o&&(e.removeAttribute("aria-busy"),m.draft?m.accounts?.length?function(h,u,p,m,f){const g=o,v=[...h.recipe?["recipe"]:[],...h.event?["event"]:[],"bookmark"];let b=f&&v.includes(f.kind)?f.kind:v[0],y=p;r=y;let w,$,_,k,S,x,E,A=0,C=!1,j=!1,I=0,L=[],N=!1;const T=(e=[])=>[...new Set([...e,...m.split(",").map(e=>e.trim())])].filter(Boolean).join(", "),D={bookmark:{title:h.title,description:h.description,note:h.note,tags:T()},recipe:{title:h.recipe?.name??"",description:h.recipe?.description??"",tags:T(h.recipe?.keywords)},event:{title:h.event?.name??"",start:h.event?.start??"",end:h.event?.end??"",location:h.event?.location??"",description:h.event?.description??"",calendar:""}},U=new Be(D.bookmark);a=!!f,f?.bookmark&&U.fill(f.bookmark);for(const e of v)Object.assign(D[e],f?.values[e]);f?.bookmarkSources&&U.restoreSources(f.bookmarkSources);const O=!!h.note||!!f?.values.bookmark?.note,M=c(""),P=e=>`${e.label} (${e.host})`,R=1===u.length&&""!==p,z=l("p",{id:"save-account-hint",className:"form-hint"}),H=l("div",{className:"save-fields"}),W=l("div",{className:"save-notice",role:"status"}),V=l("p",{id:"save-error",className:"form-error",role:"alert"}),F=l("p",{className:"form-hint",role:"status"});let q=!!f,B=0;const Y=()=>{const e=U.sources;return{kind:b,values:D,...U.saved?{bookmark:U.saved}:{},...e&&{bookmarkSources:e}}};function K(){if(!q||!chrome.runtime.getContexts||g!==o||N)return;const e=u.find(e=>e.id===y)?.webId;if(!e)return;const t=++B;Ze({type:"SOLID_SAVE_LOCAL_DRAFT",form:{profileId:y,webId:e,draft:h,typed:Y()}}).then(e=>{g===o&&t===B&&(F.textContent=e.error?"We couldn’t keep a draft. Keep this form open until you save.":"")})}const G=l("button",{type:"submit",className:"primary"}),Z=l("div",{className:"save-actions"},G);function J(){const e="bookmark"===b&&void 0!==U.saved,t=void 0!==k&&"bookmark"!==b;if(M.textContent=e?"Edit bookmark":Ye[b].heading,G.textContent=e?"Save changes":_?"Save another copy":Ye[b].button,G.className=t?"secondary":"primary",G.type=t?"button":"submit",!k||!e&&!t)return void Q(G);const i=X(b,k.openUrl,t?"primary":"secondary");if(t)return void Q(i,G);const r=l("button",{type:"button",className:"secondary"},"Remove bookmark");r.addEventListener("click",()=>{!async function(){const{saved:e}=U;if(!e||N)return;const t=await ue(G,"Removing…",{type:"SOLID_SAVE_REMOVE",profileId:y,bookmark:{url:e.url,etag:e.etag}});if(!t)return;const i=()=>me("Bookmark removed",t.undoId?[fe(t.undoId)]:[],!1);if(t.ok)return void i();let r=t.error??"We couldn’t remove this. Try again.";if(t.changed||t.unconfirmed){const e=await he();if(g!==o)return;t.unconfirmed&&!e&&t.undoId?(E=fe(t.undoId),r="We couldn’t confirm the removal. Undo can put the bookmark back if it was removed."):r=t.changed?e?"This bookmark changed somewhere else, so it wasn’t removed. The newest version is loaded.":"This bookmark changed or moved. We couldn’t load the newest version.":e?"This bookmark is still in your pod. Try removing it again.":"We couldn’t confirm that the bookmark was removed. Check your pod."}pe(r,t,!1),E?.focus()}()}),Q(G,i,r)}function Q(...e){const t=i.activeElement;Z.replaceChildren(...x?[x]:[],..."bookmark"===b&&E?[E]:[],...e),t!==i.activeElement&&Z.contains(t)&&t.focus()}G.addEventListener("click",()=>{"button"===G.type&&be()});const X=(e,t,i)=>l("a",{className:i,href:t,target:"_blank",rel:"noopener noreferrer"},Ye[e].open);function ee(){for(const[e,t]of Object.entries(D.bookmark)){const i=_e.querySelector(`#save-${e}`);i&&i.value!==t&&(i.value=t)}S?.offer(L,!0);const{saved:e}=U,t=_e.querySelector("details");e?.note&&!h.note&&t&&(t.open=!0)}function te(e,t,i="text",r){const n=`save-${e}`,s=D[b],o="area"===i?l("textarea",{id:n,rows:3,value:s[e]}):l("input",{id:n,type:i,value:s[e],autocomplete:"off"});return r&&o.setAttribute("aria-describedby",`${n}-hint`),o.addEventListener("input",t=>{s===D.bookmark&&"title"===e&&U.titleEdited(o.value,t),s[e]=o.value,q=!0,K(),"start"===e&&le()}),l("div",{className:"field"},l("label",{for:n},t),o,...r?[l("p",{id:`${n}-hint`,className:"form-hint"},r)]:[],..."tags"===e?[(a=o,S=He(a),S.offer(L),S.element)]:[]);var a}const ie=(e,...t)=>l("details",{className:"save-more"},l("summary",{},e),...t);function re(){if(V.textContent="","bookmark"===b)H.replaceChildren(te("title","Title"),...O?[te("note","Note","area")]:[],te("tags","Tags","text","Separate tags with commas."),ie(O?"Description":"Description and note",te("description","Description","area"),...O?[]:[te("note","Note","area")]));else if("recipe"===b&&h.recipe){const{ingredients:e,instructions:t}=h.recipe,i=h.recipeFacts??[],r=(e,t,i)=>`${e} ${1===e?t:i}`;H.replaceChildren(te("title","Name"),te("tags","Tags","text","Separate tags with commas."),ie(`${r(e.length,"ingredient","ingredients")}, ${r(t.length,"step","steps")}`,l("ul",{className:"save-lines"},...e.map(e=>l("li",{},e))),l("ol",{className:"save-lines"},...t.map(e=>l("li",{},e)))),...i.length?[ie("Times, picture and more",l("dl",{className:"save-facts"},...i.map(([e,t])=>l("div",{},l("dt",{},e),l("dd",{},t)))))]:[],ie("Description",te("description","Description","area")))}else if("event"===b&&h.event){const e=h.event.allDay?"date":"datetime-local";H.replaceChildren(te("title","Name"),l("div",{className:"field-pair"},te("start",h.event.allDay?"First day":"Starts",e),te("end",h.event.allDay?"Last day (optional)":"Ends (optional)",e)),te("location","Where"),oe,ie("Description",te("description","Description","area")))}ne(),se(),"event"!==b||w||ae(),le(0,!0)}function ne(){const e=u.find(({id:e})=>e===y);z.textContent=e?[`Saves to the pod of ${P(e)}.`,..."event"===b?[]:[Ke],...e.addedByPage?["A website added this account."]:[]].join(" "):""}function se(){G.disabled=N||"event"===b&&""!==y&&(!w||!!oe.querySelector("#save-calendar-confirm"))}const oe=l("div",{id:"save-calendar-field",className:"field"});async function ae(){j=!1;const e=++I;if(!y)return w=void 0,void oe.replaceChildren();w||oe.replaceChildren(l("p",{className:"form-hint",role:"status"},"Finding your calendars…"));const i=await Ze({type:"SOLID_SAVE_CALENDARS",profileId:y});if(e!==I||g!==o||"event"!==b)return;j=!!i.providerUnavailable;const r=!i.calendars||i.incomplete&&0===i.calendars.length;w=r?void 0:i.calendars;const n=u.find(({id:e})=>e===y);if(w)!function(e,t){const i=D.event,r=()=>e.find(({url:e})=>e===i.calendar),n=!!i.calendar&&!r();n?i.calendar="":r()||(i.calendar=e.find(({audience:e})=>"private"===e)?.url??"");const s=r(),o=s&&("shared"===s.audience||"public"===s.audience)&&($?.url!==s.url||$.audience!==s.audience);(n||o||"private"===s?.audience)&&($=void 0);const c=e=>{const t=l("button",{type:"button",id:"save-calendar-confirm",className:"secondary"},e);return t.addEventListener("click",()=>{$=r(),a=!0,t.remove(),V.textContent="",se(),G.focus()}),t},d=t?[l("p",{className:"form-hint"},"Some of your calendars couldn’t be loaded.")]:[];n&&d.push(l("p",{className:"form-hint save-warning",role:"status"},e.length?"Your previous calendar isn’t available. Choose another.":"Your previous calendar isn’t available."));const h=e.length<2?e.at(0):void 0;if(0===e.length||!n&&"private"===h?.audience)return void oe.replaceChildren(l("p",{className:"form-hint"},h?`Goes in your “${h.title}” calendar. ${Ke}`:`You don’t have a calendar yet, so this makes one called “My calendar”. ${Ke}`),...d,...n?[c("Use a new private calendar")]:[]);const u=l("p",{id:"save-calendar-hint",className:"form-hint","aria-live":"polite"}),p=()=>{const e=r();u.textContent=e?Ge[e.audience]:"",u.classList.toggle("save-warning",void 0!==e&&"private"!==e.audience)},m=l("select",{id:"save-calendar","aria-describedby":"save-calendar-hint"},...r()?[]:[l("option",{value:"",selected:!0},"Choose a calendar")],...e.map(({url:e,title:t})=>l("option",{value:e,selected:e===i.calendar},t)));m.addEventListener("change",()=>{i.calendar=m.value,$=r(),K(),oe.querySelector("#save-calendar-confirm")?.remove(),se(),V.textContent="",p()}),p(),oe.replaceChildren(l("label",{for:"save-calendar"},"Calendar"),m,u,...o?[c("public"===s.audience?"Use this public calendar":"Use this shared calendar")]:[],...d)}(w,!0===i.incomplete);else if(i.signedOut&&n)oe.replaceChildren(l("p",{className:"form-error",role:"alert"},"Sign in again to choose a calendar.")),x=ve(n,!1),J(),a=!0,t.onInterrupted?.();else{const e=l("button",{type:"button",className:"secondary"},"Try again");e.addEventListener("click",()=>{ae()}),oe.replaceChildren(l("p",{className:"form-error",role:"alert"},i.error??"Your calendars couldn’t be loaded."),l("div",{className:"save-actions"},e))}se()}function le(e=300,t=!1){C=!1,clearTimeout(n);const i=++A;_=void 0,k=void 0,W.replaceChildren(),U.saved&&!t&&"bookmark"===b&&(U.leave(),"bookmark"===b&&ee()),J(),y&&(n=setTimeout(()=>{ce(i)},e))}async function ce(e,t){const i=b;let r,n=0;do{if(r=await Ze({type:"SOLID_SAVE_CHECK",kind:i,profileId:y,url:h.url,..."event"===i?{start:D.event.start}:{},...t?{verify:t}:{}}),e!==A||g!==o||!_e.isConnected)return}while(r.more&&++n<10);if(C=!t&&!!r.providerUnavailable,L=r.tags??[],S?.offer(L),r.error)return void W.replaceChildren(l("p",{},r.error));_=!!r.saved||!r.checked&&void 0,k=r.saved;const s="bookmark"===i?k?.bookmark:void 0,a=void 0!==s&&!U.saved&&U.typed.length>0;if(s){const e=U.saved;if(e&&e.url!==s.url)return k=void 0,W.textContent="You’re editing a different copy of this bookmark.",!0;U.fill(s),ee(),K(),e&&e.etag!==s.etag&&U.typed.length&&!N&&(V.textContent=U.changedElsewhere())}if(N||J(),!k)return _;const c=k.savedAt?new Date(k.savedAt):void 0,d=c&&!Number.isNaN(+c)?`You already saved this on ${c.toLocaleDateString(void 0,{dateStyle:"long"})}. `:"You already saved this. ";return W.replaceChildren(l("p",{},d,..."bookmark"!==i||s?[]:[l("a",{href:k.openUrl,target:"_blank",rel:"noopener noreferrer"},Ye[i].open)]),...a&&U.typed.length?[de("What you typed is kept.")]:[]),!t||r.matches}function de(e){const t=l("button",{type:"button",className:"secondary"},"Load the saved one");return t.addEventListener("click",()=>{U.saved&&(U.fill(U.saved,!0),ee(),K(),V.textContent="",t.closest(".save-offer")?.remove(),M.focus())}),l("div",{className:"save-offer"},l("p",{},e),t)}async function he(){clearTimeout(n);const e=await ce(++A);return!1===e&&(U.leave(),ee()),e&&!k?.bookmark?void 0:e}async function ue(e,t,i){V.textContent="",clearTimeout(n),A++,ye(!0),e.textContent=t;const r=await Ze(i);return g===o?r:void 0}function pe(e,i,r=!0){ye(!1),x=void 0,J(),V.textContent=e;const n=u.find(({id:e})=>e===y);let s=G;i.signedOut&&n&&r&&(s=x=ve(n),J(),t.onInterrupted?.()),s.focus()}function me(e,t,i=!0){clearTimeout(n),A++,E=void 0;const r=c(e);d(l("div",{className:"save-done"},r,l("p",{className:"form-hint"},D.bookmark.title||h.url)),l("div",{className:"save-actions"},...i&&k?[X("bookmark",k.openUrl,"primary")]:[],...t,ge(),...we()),l("p",{className:"form-error",role:"alert"})),r.focus()}function fe(t){const i=l("button",{type:"button",className:"secondary"},"Undo");return i.addEventListener("click",async()=>{if(i.disabled)return;i.disabled=!0;const r=await Ze({type:"SOLID_SAVE_UNDO",undoId:t});if(g!==o||!i.isConnected)return;if(r.ok)return void me("Bookmark is back",[]);i.disabled=!1;const n=e.querySelector("[role=alert]");n&&(n.textContent=r.error??"We couldn’t undo this."),i.focus()}),i}function ge(){const e=l("button",{type:"button",className:"secondary"},"Back to the form");return e.addEventListener("click",()=>{Se(),ye(!1),"event"===b&&(w=void 0,ae()),se(),le(0),M.focus()}),e}function ve(e,t=!0){const i=l("button",{type:"button",className:"secondary"},t?"Sign in and save":"Sign in to see calendars");return i.addEventListener("click",async()=>{if(i.disabled)return;clearTimeout(n),A++,I++,ye(!0),V.textContent="";const r=await Re(e.webId,!0,{save:"typed",draft:h,typed:Y()});if(g===o&&i.isConnected)if(ye(!1),K(),r.ok&&y===e.id&&r.webId===e.webId)if(x=void 0,J(),t)await be();else{if(await ae(),g!==o||y!==e.id||"event"!==b)return;le(0),(oe.querySelector("select, button")??x??G).focus()}else V.textContent=r.error??"Sign in to the account you started saving with.",i.focus()}),i}async function be(){if(G.disabled)return;V.textContent="";const e=y?"event"===b&&w?.length&&!D.event.calendar?["save-calendar","Choose a calendar."]:void 0:["save-account","Choose an account."];if(e)return V.textContent=e[1],void _e.querySelector(`#${e[0]}`)?.focus();if("bookmark"===b&&U.saved)return void await async function(){const{saved:e}=U;if(!e)return;const t=U.changes();if(0===Object.keys(t).length)return q&&Ze({type:"SOLID_SAVE_LOCAL_DRAFT"}),void me("No changes to save",[]);const i=await ue(G,"Saving…",{type:"SOLID_SAVE_UPDATE",profileId:y,bookmark:{url:e.url,etag:e.etag},changes:t});if(!i)return;if(i.ok)return void me("Changes saved",[]);let r=i.error??"We couldn’t save this. Try again.",n=!1;if(i.changed||i.unconfirmed){const e=await he();if(g!==o)return;if(!1===e)r="This bookmark is no longer in your pod. You can save it again.";else if(e&&U.saved){if(n=U.typed.length>0,i.unconfirmed&&!n)return void me("Changes saved",[]);r=i.changed?U.changedElsewhere():"We couldn’t confirm that your changes were saved. Check them, then save again."}}pe(r,i),n&&W.append(de("Your changes are still in the form."))}();const i=b;x=void 0,J();const r=_;clearTimeout(n),A++,ye(!0),G.textContent="Saving…";const s=function(){const e=D[b],t={url:h.url,title:e.title,description:e.description};return"recipe"===b&&h.recipe?{kind:b,...t,tags:e.tags,recipe:h.recipe}:"event"===b&&h.event?{kind:b,...t,allDay:h.event.allDay,start:e.start,end:e.end,location:e.location,calendarUrl:e.calendar,audience:w?.find(({url:t})=>t===e.calendar)?.audience}:{kind:"bookmark",...t,note:e.note,tags:e.tags}}(),a=await Ze({type:"SOLID_SAVE_COMMIT",profileId:y,item:s});if(g!==o)return;if(a.waiting)return void function(e){const t=c("offline"===e?"You’re offline. We’ll save this when you’re back.":"provider"===e?"Your save was added to the waiting list.":"reconnecting"===e?"You’re back online. We’ll try to save this now.":"Your pod didn’t answer. We’ll save this when it does."),i=u.find(({id:e})=>e===y);d(t,l("p",{className:"form-hint"},`${D[b].title||h.url}${i?` · ${P(i)}`:""}`),l("div",{className:"save-actions"},...we())),t.focus()}(a.waiting);if(a.openUrl)return void function(e,t,i){clearTimeout(n),A++;const r=l("p",{className:"form-error",role:"alert"}),s=l("button",{type:"button",className:"secondary"},"Undo");s.addEventListener("click",async()=>{if(!i||s.disabled)return;s.disabled=!0;const e=await Ze({type:"SOLID_SAVE_UNDO",undoId:i});if(g!==o)return;if(!e.ok)return s.disabled=!1,r.textContent=e.error??"We couldn’t undo this save.",void s.focus();const t=c("Removed from your pod");d(t,l("div",{className:"save-actions"},ge(),...we())),t.focus()});const a=c(Ye[e].saved),p=u.find(({id:e})=>e===y);d(l("div",{className:"save-done"},a,l("p",{className:"form-hint"},D[e].title||h.url,p?` · ${u.length>1?P(p):p.label}`:"")),l("div",{className:"save-actions"},X(e,t,"primary"),...i?[s]:[],...we()),r),a.focus()}(i,a.openUrl,a.undoId);let p=a.error??"We couldn’t save this. Try again.",m=G;if(a.unconfirmed){G.textContent="Checking your pod…";const e=await ce(++A,s);if(g!==o)return;e&&!1===r?(p="",m=M,W.replaceChildren(l("p",{},"This save reached your pod. ",...W.querySelectorAll("a")))):!1===e&&(p="This page isn’t in your pod. You can save it again.")}ye(!1),x=void 0,J(),V.textContent=p;const f=u.find(({id:e})=>e===y);a.signedOut&&f&&(m=x=ve(f),J(),t.onInterrupted?.()),m.focus(),void 0!==_||a.unconfirmed||le(0),"event"!==i||a.signedOut||ae()}function ye(e){e&&(a=!0),N=e;for(const t of _e.querySelectorAll("input, textarea, select, button"))t.disabled=e;se()}const we=()=>{const{finish:e}=t;if(!e)return[];const i=l("button",{type:"button",className:"secondary"},e.label);return i.addEventListener("click",e.run),[i]},$e=l("div",{className:"field"});if(R)$e.append(z);else{const t=l("select",{id:"save-account","aria-describedby":"save-account-hint"},...y?[]:[l("option",{value:"",selected:!0},"Choose an account")],...u.map(e=>l("option",{value:e.id,selected:e.id===y},`${P(e)}${e.addedByPage?", added by a website":""}`))),i=()=>{y=t.value,r=y,E=void 0,V.textContent="",x=void 0,L=[],S?.offer(L),U.leave(),"bookmark"===b&&ee(),I++,w=void 0,$=void 0,oe.replaceChildren(),D.event.calendar="",ne(),K(),se(),"event"===b&&ae(),le(0)};t.addEventListener("change",()=>{const r=t.selectedOptions[0];if(!r||r.value===y)return;if(!U.carriesDetails)return i();if(t.value=y,!r.value)return;const n=l("button",{type:"button",className:"secondary"},"Keep editing here"),s=l("button",{type:"button",className:"primary"},"Take my edits"),a=l("dialog",{id:"save-transfer","aria-labelledby":"transfer-title","aria-describedby":"transfer-detail"},l("h3",{id:"transfer-title"},"Take your edits to another account?"),l("p",{id:"transfer-detail"},`Your edits may include private details from this bookmark. They’ll go in the form for ${r.textContent}.`),l("div",{className:"save-actions"},n,s));a.dataset.target=r.value,n.addEventListener("click",()=>a.close()),s.addEventListener("click",()=>a.close("take")),a.addEventListener("close",()=>{a.remove(),g===o&&t.isConnected&&("take"===a.returnValue&&t.contains(r)&&(t.value=r.value,i()),t.focus())}),e.append(a),a.showModal(),n.focus()}),$e.append(l("label",{for:"save-account"},"Save to"),t,z)}const _e=l("form",{id:"save-form",noValidate:!0,"aria-labelledby":"save-heading"},M,l("p",{className:"save-address",title:h.url},function(e){const t=new URL(e);return`${t.host}${"/"===t.pathname?"":t.pathname}${t.search}`}(h.url)));if(h.limited&&_e.append(l("p",{className:"form-hint"},"Your browser doesn’t let extensions read this page, so only its address and title are filled in.")),v.length>1){const e=l("fieldset",{className:"save-kinds"},l("legend",{},"Save as"),...v.map(e=>{const t=l("input",{type:"radio",name:"save-kind",value:e,checked:e===b});return t.addEventListener("change",()=>{b=e,x=void 0,re(),K()}),l("label",{},t,l("span",{},Ye[e].choice))}));_e.append(e)}_e.append(W,H,$e,F,l("div",{className:"save-bar"},V,Z));const ke=()=>{a=!0};function Se(){d(_e),s=()=>{!N&&g===o&&_e.isConnected&&(j&&"event"===b&&ae(),C&&le(0,!0))}}_e.addEventListener("input",ke,!0),_e.addEventListener("change",ke,!0),_e.addEventListener("submit",e=>{e.preventDefault(),be()}),Se(),re(),K(),i.activeElement===i.body&&_e.querySelector("#save-title")?.focus({preventScroll:!0})}(m.draft,m.accounts,m.profileId??"",m.defaults?.tags??"",m.typed):t.onSignedOut(e):h("This page can’t be saved",m.error??"Try again."))},inProgress:()=>a&&!!e.querySelector("#save-form"),clear:u,dispose(){o++,clearTimeout(n),s=void 0,chrome.runtime.onMessage?.removeListener(p)}}}(Je,{finish:{label:"Close",run:()=>window.close()},onSignedOut:e=>{const t=function(e,t,i=Re){const r=e.ownerDocument;e.innerHTML='\n    <h2 id="sign-in-title">Sign in</h2>\n    <p class="form-hint">Save pages, recipes and events to your own pod, an online space you\n      control.</p>\n    <p class="form-hint">New here? <a id="sign-in-new" target="_blank" rel="noopener noreferrer"></a></p>\n    <p id="sign-in-error" class="form-error" role="alert"></p>\n    <p id="sign-in-status" class="form-hint" role="status"></p>\n    <label id="sign-in-next" class="check" hidden>\n      <input type="checkbox" checked /> <span></span></label>\n    <div id="sign-in-recent" hidden>\n      <h3>Used before</h3>\n      <ul class="provider-list" aria-label="Accounts used before"></ul>\n    </div>\n    <h3 id="sign-in-providers-title">Choose your provider</h3>\n    <form id="sign-in-other" novalidate>\n      <label for="sign-in-address">Another provider, or your account address</label>\n      <div class="field-row">\n        <input id="sign-in-address" type="text" inputmode="url" autocomplete="url"\n          autocapitalize="none" spellcheck="false" maxlength="2048"\n          placeholder="solidcommunity.net" aria-describedby="sign-in-error" />\n        <button type="submit" class="primary">Sign in</button>\n      </div>\n    </form>';const n=t=>e.querySelector(`#${t}`),s=n("sign-in-address"),o=n("sign-in-error"),a=n("sign-in-status");let l=!1,c=null;const d=n("sign-in-next"),h=d.querySelector("input"),u=e=>{e.textContent&&e.scrollIntoView?.({block:"nearest"})},p=e=>{o.textContent=e,u(o),e?s.setAttribute("aria-invalid","true"):s.removeAttribute("aria-invalid")},m=async(r,n,o=!1)=>{if(l)return;l=!0,e.setAttribute("aria-busy","true"),p(""),a.textContent=`Signing in with ${n}. Finish in the window that opens.`,u(a);const m=await i(r,o,c&&(d.hidden||h.checked)?c:void 0);l=!1,e.removeAttribute("aria-busy"),a.textContent="",m.ok?(s.value="",t()):p(m.error??"We couldn’t sign you in. Try again.")};n("sign-in-providers-title").after(function(e){const t=e.createElement("ul");t.className="provider-list",t.setAttribute("aria-label","Providers");for(const i of Oe){const r=e.createElement("button");r.type="button",r.className="choice",r.dataset.provider=i.issuer;const n=e.createElement("span");n.className="choice-text";const s=e.createElement("strong");if(s.textContent=i.name,n.append(s),i.description){const t=e.createElement("small");t.textContent=i.description,n.append(" ",t)}r.append(n),r.addEventListener("click",()=>{return e=i.issuer,void m(e,Pe(e));var e});const o=e.createElement("li");o.append(r),t.append(o)}return t}(r));const f=Oe.find(e=>e.signUpUrl),g=n("sign-in-new");return f?.signUpUrl&&(g.href=f.signUpUrl,g.textContent=`Get a free pod at ${f.name}`),n("sign-in-other").addEventListener("submit",e=>{e.preventDefault();const t=s.value.trim();t?m(t,Pe(t)):(p("Enter your provider or account address."),s.focus())}),{setError:p,setAddress(e){e&&!s.value&&(s.value=e,n("sign-in-providers-title").before(n("sign-in-other")))},setNext(e,t){c=e,d.hidden=!e||!t,t&&(d.querySelector("span").textContent=t)},setRecent(e){const t=n("sign-in-recent");t.hidden=0===e.length;const i=e.slice(0,3).map(({webId:e,name:t})=>({webId:e,name:Me(t??"",60)}));t.querySelector("ul").replaceChildren(...i.map(e=>{const t=r.createElement("button");t.type="button",t.className="choice";const n=r.createElement("span");n.className="choice-text";const s=r.createElement("strong"),o=r.createElement("small");o.textContent=(e=>i.filter(t=>t.name.toLowerCase()===e.toLowerCase()).length>1)(e.name)?e.webId:Pe(e.webId),s.textContent=e.name||o.textContent,n.append(s),e.name&&n.append(" ",o),t.append(n),t.addEventListener("click",()=>{m(e.webId,e.name||Pe(e.webId),!0)});const a=r.createElement("li");return a.append(t),a}))}}}(e,()=>{Xe()});new Promise(e=>chrome.runtime.sendMessage({type:"SOLID_GET_STATE"},e)).then(e=>t.setRecent(e?.recentAccounts??[]))}});Xe(),function(e){const t=e.ownerDocument;let i,r,n=0,s=!1;const o=(e,i,...r)=>{const n=t.createElement(e);return n.className=i,n.append(...r),n},a=o("summary",""),l=o("div",""),c=o("details","",a,l);c.hidden=!0;const d=o("p","form-error");d.setAttribute("role","alert");const h=o("p","");async function u(t,i){const r=++n,o=await Ze({type:"SOLID_SAVE_WAITING",action:t,...i?{id:i}:{}});if(r===n)if(("send"===t||"remove"===t||o.error||s)&&(d.textContent=o.error??""),s=!o.waiting,o.waiting)g(o.waiting);else{e.hidden=!1;for(const t of e.querySelectorAll("[aria-disabled]"))t.removeAttribute("aria-disabled")}}function p(e,t,i,r){const n=o("button","secondary",e);return n.type="button",n.dataset.key=i,n.setAttribute("aria-label",`${e}: ${t}`),n.addEventListener("click",()=>{"true"!==n.getAttribute("aria-disabled")&&(n.setAttribute("aria-disabled","true"),r())}),n}function m(e){const t=o("li","",o("p","save-waiting-title",e.title));return e.reason&&t.append(o("p","form-hint",e.reason)),e.sending?t.append(o("p","form-hint","Saving…")):t.append(o("div","save-actions",...e.signedOut?[]:[p("Save now",e.title,`send ${e.id}`,()=>{u("send",e.id)})],p("Remove",e.title,`remove ${e.id}`,()=>{u("remove",e.id)}))),t}function f(e,t){const i=p("Sign in",t,`sign-in ${e}`,async()=>{d.textContent="";const t=await Re(e,!0);t.ok||(d.textContent=t.error??"We couldn’t sign you in. Try again."),u("open")});return o("div","",o("p","form-hint","Sign in to save these."),o("div","save-actions",i))}function g(n){if(JSON.stringify(n)===JSON.stringify(i)&&!l.querySelector("[aria-disabled]"))return;i=[...n],n.length||(d.textContent="");const s=()=>[...l.querySelectorAll("button")],u=s().includes(t.activeElement),p=t.activeElement?.dataset?.key,g=`${n.length} ${1===n.length?"page":"pages"} waiting to be saved`;h.className=n.length?"save-waiting-status":"form-hint",h.textContent=n.length?g:e.hidden?"":"Nothing is waiting to be saved.",a.textContent=g;const v=new Map;for(const e of n)v.set(e.webId,[...v.get(e.webId)??[],e]);const b=[...v.keys()].map(e=>new URL(e).host);l.replaceChildren(...[...v].map(([e,t])=>{const{account:i,signedOut:r}=t[0],n=new URL(e).host,s=b.indexOf(n)!==b.lastIndexOf(n),a=`${i} (${s?e:n})`,l=o("div","save-waiting-account",o("p","form-hint",`For ${a}`),...r?[f(e,s?a:i)]:[],o("ul","",...t.map(m)));return l.setAttribute("role","group"),l.setAttribute("aria-label",a),l})),c.open=r??n.some(({signedOut:e,reason:t})=>e||t),c.hidden=0===n.length,e.hidden&&=0===n.length,u&&(s().find(e=>e.dataset.key===p)??(n.length?a:h)).focus()}h.tabIndex=-1,h.setAttribute("role","status"),e.replaceChildren(c,d,h),a.addEventListener("click",()=>{r=!c.open});chrome.runtime.onMessage?.addListener(e=>{"SOLID_SAVE_CLEARED"===e?.type&&(n++,g(i?.filter(({profileId:t})=>e.profileId&&t!==e.profileId)??[])),"SOLID_STATE_CHANGED"===e?.type&&u("list")}),chrome.storage?.onChanged?.addListener((e,t)=>{"local"===t&&"solid:save-waiting"in e&&u("list")}),globalThis.addEventListener?.("online",()=>{u("open")}),u("open")}(document.getElementById("waiting"))})();
//# sourceMappingURL=save.js.map