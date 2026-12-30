/*! For license information please see consent.js.LICENSE.txt */
(()=>{"use strict";const e=globalThis,t=e.ShadowRoot&&(void 0===e.ShadyCSS||e.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,s=Symbol(),r=new WeakMap;class i{constructor(e,t,r){if(this._$cssResult$=!0,r!==s)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=e,this.t=t}get styleSheet(){let e=this.o;const s=this.t;if(t&&void 0===e){const t=void 0!==s&&1===s.length;t&&(e=r.get(s)),void 0===e&&((this.o=e=new CSSStyleSheet).replaceSync(this.cssText),t&&r.set(s,e))}return e}toString(){return this.cssText}}const n=(e,...t)=>{const r=1===e.length?e[0]:t.reduce((t,s,r)=>t+(e=>{if(!0===e._$cssResult$)return e.cssText;if("number"==typeof e)return e;throw Error("Value passed to 'css' function must be a 'css' function result: "+e+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(s)+e[r+1],e[0]);return new i(r,e,s)},o=(s,r)=>{if(t)s.adoptedStyleSheets=r.map(e=>e instanceof CSSStyleSheet?e:e.styleSheet);else for(const t of r){const r=document.createElement("style"),i=e.litNonce;void 0!==i&&r.setAttribute("nonce",i),r.textContent=t.cssText,s.appendChild(r)}},a=t?e=>e:e=>e instanceof CSSStyleSheet?(e=>{let t="";for(const s of e.cssRules)t+=s.cssText;return(e=>new i("string"==typeof e?e:e+"",void 0,s))(t)})(e):e,{is:l,defineProperty:c,getOwnPropertyDescriptor:d,getOwnPropertyNames:h,getOwnPropertySymbols:p,getPrototypeOf:u}=Object,g=globalThis,m=g.trustedTypes,f=m?m.emptyScript:"",b=g.reactiveElementPolyfillSupport,v=(e,t)=>e,w={toAttribute(e,t){switch(t){case Boolean:e=e?f:null;break;case Object:case Array:e=null==e?e:JSON.stringify(e)}return e},fromAttribute(e,t){let s=e;switch(t){case Boolean:s=null!==e;break;case Number:s=null===e?null:Number(e);break;case Object:case Array:try{s=JSON.parse(e)}catch(e){s=null}}return s}},y=(e,t)=>!l(e,t),$={attribute:!0,type:String,converter:w,reflect:!1,useDefault:!1,hasChanged:y};Symbol.metadata??=Symbol("metadata"),g.litPropertyMetadata??=new WeakMap;class _ extends HTMLElement{static addInitializer(e){this._$Ei(),(this.l??=[]).push(e)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(e,t=$){if(t.state&&(t.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(e)&&((t=Object.create(t)).wrapped=!0),this.elementProperties.set(e,t),!t.noAccessor){const s=Symbol(),r=this.getPropertyDescriptor(e,s,t);void 0!==r&&c(this.prototype,e,r)}}static getPropertyDescriptor(e,t,s){const{get:r,set:i}=d(this.prototype,e)??{get(){return this[t]},set(e){this[t]=e}};return{get:r,set(t){const n=r?.call(this);i?.call(this,t),this.requestUpdate(e,n,s)},configurable:!0,enumerable:!0}}static getPropertyOptions(e){return this.elementProperties.get(e)??$}static _$Ei(){if(this.hasOwnProperty(v("elementProperties")))return;const e=u(this);e.finalize(),void 0!==e.l&&(this.l=[...e.l]),this.elementProperties=new Map(e.elementProperties)}static finalize(){if(this.hasOwnProperty(v("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(v("properties"))){const e=this.properties,t=[...h(e),...p(e)];for(const s of t)this.createProperty(s,e[s])}const e=this[Symbol.metadata];if(null!==e){const t=litPropertyMetadata.get(e);if(void 0!==t)for(const[e,s]of t)this.elementProperties.set(e,s)}this._$Eh=new Map;for(const[e,t]of this.elementProperties){const s=this._$Eu(e,t);void 0!==s&&this._$Eh.set(s,e)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(e){const t=[];if(Array.isArray(e)){const s=new Set(e.flat(1/0).reverse());for(const e of s)t.unshift(a(e))}else void 0!==e&&t.push(a(e));return t}static _$Eu(e,t){const s=t.attribute;return!1===s?void 0:"string"==typeof s?s:"string"==typeof e?e.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(e=>this.enableUpdating=e),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(e=>e(this))}addController(e){(this._$EO??=new Set).add(e),void 0!==this.renderRoot&&this.isConnected&&e.hostConnected?.()}removeController(e){this._$EO?.delete(e)}_$E_(){const e=new Map,t=this.constructor.elementProperties;for(const s of t.keys())this.hasOwnProperty(s)&&(e.set(s,this[s]),delete this[s]);e.size>0&&(this._$Ep=e)}createRenderRoot(){const e=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return o(e,this.constructor.elementStyles),e}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(e=>e.hostConnected?.())}enableUpdating(e){}disconnectedCallback(){this._$EO?.forEach(e=>e.hostDisconnected?.())}attributeChangedCallback(e,t,s){this._$AK(e,s)}_$ET(e,t){const s=this.constructor.elementProperties.get(e),r=this.constructor._$Eu(e,s);if(void 0!==r&&!0===s.reflect){const i=(void 0!==s.converter?.toAttribute?s.converter:w).toAttribute(t,s.type);this._$Em=e,null==i?this.removeAttribute(r):this.setAttribute(r,i),this._$Em=null}}_$AK(e,t){const s=this.constructor,r=s._$Eh.get(e);if(void 0!==r&&this._$Em!==r){const e=s.getPropertyOptions(r),i="function"==typeof e.converter?{fromAttribute:e.converter}:void 0!==e.converter?.fromAttribute?e.converter:w;this._$Em=r;const n=i.fromAttribute(t,e.type);this[r]=n??this._$Ej?.get(r)??n,this._$Em=null}}requestUpdate(e,t,s,r=!1,i){if(void 0!==e){const n=this.constructor;if(!1===r&&(i=this[e]),s??=n.getPropertyOptions(e),!((s.hasChanged??y)(i,t)||s.useDefault&&s.reflect&&i===this._$Ej?.get(e)&&!this.hasAttribute(n._$Eu(e,s))))return;this.C(e,t,s)}!1===this.isUpdatePending&&(this._$ES=this._$EP())}C(e,t,{useDefault:s,reflect:r,wrapped:i},n){s&&!(this._$Ej??=new Map).has(e)&&(this._$Ej.set(e,n??t??this[e]),!0!==i||void 0!==n)||(this._$AL.has(e)||(this.hasUpdated||s||(t=void 0),this._$AL.set(e,t)),!0===r&&this._$Em!==e&&(this._$Eq??=new Set).add(e))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(e){Promise.reject(e)}const e=this.scheduleUpdate();return null!=e&&await e,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(const[e,t]of this._$Ep)this[e]=t;this._$Ep=void 0}const e=this.constructor.elementProperties;if(e.size>0)for(const[t,s]of e){const{wrapped:e}=s,r=this[t];!0!==e||this._$AL.has(t)||void 0===r||this.C(t,void 0,s,r)}}let e=!1;const t=this._$AL;try{e=this.shouldUpdate(t),e?(this.willUpdate(t),this._$EO?.forEach(e=>e.hostUpdate?.()),this.update(t)):this._$EM()}catch(t){throw e=!1,this._$EM(),t}e&&this._$AE(t)}willUpdate(e){}_$AE(e){this._$EO?.forEach(e=>e.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(e)),this.updated(e)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(e){return!0}update(e){this._$Eq&&=this._$Eq.forEach(e=>this._$ET(e,this[e])),this._$EM()}updated(e){}firstUpdated(e){}}_.elementStyles=[],_.shadowRootOptions={mode:"open"},_[v("elementProperties")]=new Map,_[v("finalized")]=new Map,b?.({ReactiveElement:_}),(g.reactiveElementVersions??=[]).push("2.1.2");const x=globalThis,E=e=>e,k=x.trustedTypes,A=k?k.createPolicy("lit-html",{createHTML:e=>e}):void 0,j="$lit$",S=`lit$${Math.random().toFixed(9).slice(2)}$`,C="?"+S,I=`<${C}>`,M=document,P=()=>M.createComment(""),L=e=>null===e||"object"!=typeof e&&"function"!=typeof e,T=Array.isArray,U="[ \t\n\f\r]",D=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,N=/-->/g,z=/>/g,O=RegExp(`>|${U}(?:([^\\s"'>=/]+)(${U}*=${U}*(?:[^ \t\n\f\r"'\`<>=]|("|')|))|$)`,"g"),R=/'/g,B=/"/g,H=/^(?:script|style|textarea|title)$/i,F=e=>(t,...s)=>({_$litType$:e,strings:t,values:s}),W=F(1),V=(F(2),F(3),Symbol.for("lit-noChange")),q=Symbol.for("lit-nothing"),K=new WeakMap,Z=M.createTreeWalker(M,129);function G(e,t){if(!T(e)||!e.hasOwnProperty("raw"))throw Error("invalid template strings array");return void 0!==A?A.createHTML(t):t}const Y=(e,t)=>{const s=e.length-1,r=[];let i,n=2===t?"<svg>":3===t?"<math>":"",o=D;for(let t=0;t<s;t++){const s=e[t];let a,l,c=-1,d=0;for(;d<s.length&&(o.lastIndex=d,l=o.exec(s),null!==l);)d=o.lastIndex,o===D?"!--"===l[1]?o=N:void 0!==l[1]?o=z:void 0!==l[2]?(H.test(l[2])&&(i=RegExp("</"+l[2],"g")),o=O):void 0!==l[3]&&(o=O):o===O?">"===l[0]?(o=i??D,c=-1):void 0===l[1]?c=-2:(c=o.lastIndex-l[2].length,a=l[1],o=void 0===l[3]?O:'"'===l[3]?B:R):o===B||o===R?o=O:o===N||o===z?o=D:(o=O,i=void 0);const h=o===O&&e[t+1].startsWith("/>")?" ":"";n+=o===D?s+I:c>=0?(r.push(a),s.slice(0,c)+j+s.slice(c)+S+h):s+S+(-2===c?t:h)}return[G(e,n+(e[s]||"<?>")+(2===t?"</svg>":3===t?"</math>":"")),r]};class J{constructor({strings:e,_$litType$:t},s){let r;this.parts=[];let i=0,n=0;const o=e.length-1,a=this.parts,[l,c]=Y(e,t);if(this.el=J.createElement(l,s),Z.currentNode=this.el.content,2===t||3===t){const e=this.el.content.firstChild;e.replaceWith(...e.childNodes)}for(;null!==(r=Z.nextNode())&&a.length<o;){if(1===r.nodeType){if(r.hasAttributes())for(const e of r.getAttributeNames())if(e.endsWith(j)){const t=c[n++],s=r.getAttribute(e).split(S),o=/([.?@])?(.*)/.exec(t);a.push({type:1,index:i,name:o[2],strings:s,ctor:"."===o[1]?se:"?"===o[1]?re:"@"===o[1]?ie:te}),r.removeAttribute(e)}else e.startsWith(S)&&(a.push({type:6,index:i}),r.removeAttribute(e));if(H.test(r.tagName)){const e=r.textContent.split(S),t=e.length-1;if(t>0){r.textContent=k?k.emptyScript:"";for(let s=0;s<t;s++)r.append(e[s],P()),Z.nextNode(),a.push({type:2,index:++i});r.append(e[t],P())}}}else if(8===r.nodeType)if(r.data===C)a.push({type:2,index:i});else{let e=-1;for(;-1!==(e=r.data.indexOf(S,e+1));)a.push({type:7,index:i}),e+=S.length-1}i++}}static createElement(e,t){const s=M.createElement("template");return s.innerHTML=e,s}}function Q(e,t,s=e,r){if(t===V)return t;let i=void 0!==r?s._$Co?.[r]:s._$Cl;const n=L(t)?void 0:t._$litDirective$;return i?.constructor!==n&&(i?._$AO?.(!1),void 0===n?i=void 0:(i=new n(e),i._$AT(e,s,r)),void 0!==r?(s._$Co??=[])[r]=i:s._$Cl=i),void 0!==i&&(t=Q(e,i._$AS(e,t.values),i,r)),t}class X{constructor(e,t){this._$AV=[],this._$AN=void 0,this._$AD=e,this._$AM=t}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(e){const{el:{content:t},parts:s}=this._$AD,r=(e?.creationScope??M).importNode(t,!0);Z.currentNode=r;let i=Z.nextNode(),n=0,o=0,a=s[0];for(;void 0!==a;){if(n===a.index){let t;2===a.type?t=new ee(i,i.nextSibling,this,e):1===a.type?t=new a.ctor(i,a.name,a.strings,this,e):6===a.type&&(t=new ne(i,this,e)),this._$AV.push(t),a=s[++o]}n!==a?.index&&(i=Z.nextNode(),n++)}return Z.currentNode=M,r}p(e){let t=0;for(const s of this._$AV)void 0!==s&&(void 0!==s.strings?(s._$AI(e,s,t),t+=s.strings.length-2):s._$AI(e[t])),t++}}class ee{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(e,t,s,r){this.type=2,this._$AH=q,this._$AN=void 0,this._$AA=e,this._$AB=t,this._$AM=s,this.options=r,this._$Cv=r?.isConnected??!0}get parentNode(){let e=this._$AA.parentNode;const t=this._$AM;return void 0!==t&&11===e?.nodeType&&(e=t.parentNode),e}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(e,t=this){e=Q(this,e,t),L(e)?e===q||null==e||""===e?(this._$AH!==q&&this._$AR(),this._$AH=q):e!==this._$AH&&e!==V&&this._(e):void 0!==e._$litType$?this.$(e):void 0!==e.nodeType?this.T(e):(e=>T(e)||"function"==typeof e?.[Symbol.iterator])(e)?this.k(e):this._(e)}O(e){return this._$AA.parentNode.insertBefore(e,this._$AB)}T(e){this._$AH!==e&&(this._$AR(),this._$AH=this.O(e))}_(e){this._$AH!==q&&L(this._$AH)?this._$AA.nextSibling.data=e:this.T(M.createTextNode(e)),this._$AH=e}$(e){const{values:t,_$litType$:s}=e,r="number"==typeof s?this._$AC(e):(void 0===s.el&&(s.el=J.createElement(G(s.h,s.h[0]),this.options)),s);if(this._$AH?._$AD===r)this._$AH.p(t);else{const e=new X(r,this),s=e.u(this.options);e.p(t),this.T(s),this._$AH=e}}_$AC(e){let t=K.get(e.strings);return void 0===t&&K.set(e.strings,t=new J(e)),t}k(e){T(this._$AH)||(this._$AH=[],this._$AR());const t=this._$AH;let s,r=0;for(const i of e)r===t.length?t.push(s=new ee(this.O(P()),this.O(P()),this,this.options)):s=t[r],s._$AI(i),r++;r<t.length&&(this._$AR(s&&s._$AB.nextSibling,r),t.length=r)}_$AR(e=this._$AA.nextSibling,t){for(this._$AP?.(!1,!0,t);e!==this._$AB;){const t=E(e).nextSibling;E(e).remove(),e=t}}setConnected(e){void 0===this._$AM&&(this._$Cv=e,this._$AP?.(e))}}class te{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(e,t,s,r,i){this.type=1,this._$AH=q,this._$AN=void 0,this.element=e,this.name=t,this._$AM=r,this.options=i,s.length>2||""!==s[0]||""!==s[1]?(this._$AH=Array(s.length-1).fill(new String),this.strings=s):this._$AH=q}_$AI(e,t=this,s,r){const i=this.strings;let n=!1;if(void 0===i)e=Q(this,e,t,0),n=!L(e)||e!==this._$AH&&e!==V,n&&(this._$AH=e);else{const r=e;let o,a;for(e=i[0],o=0;o<i.length-1;o++)a=Q(this,r[s+o],t,o),a===V&&(a=this._$AH[o]),n||=!L(a)||a!==this._$AH[o],a===q?e=q:e!==q&&(e+=(a??"")+i[o+1]),this._$AH[o]=a}n&&!r&&this.j(e)}j(e){e===q?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,e??"")}}class se extends te{constructor(){super(...arguments),this.type=3}j(e){this.element[this.name]=e===q?void 0:e}}class re extends te{constructor(){super(...arguments),this.type=4}j(e){this.element.toggleAttribute(this.name,!!e&&e!==q)}}class ie extends te{constructor(e,t,s,r,i){super(e,t,s,r,i),this.type=5}_$AI(e,t=this){if((e=Q(this,e,t,0)??q)===V)return;const s=this._$AH,r=e===q&&s!==q||e.capture!==s.capture||e.once!==s.once||e.passive!==s.passive,i=e!==q&&(s===q||r);r&&this.element.removeEventListener(this.name,this,s),i&&this.element.addEventListener(this.name,this,e),this._$AH=e}handleEvent(e){"function"==typeof this._$AH?this._$AH.call(this.options?.host??this.element,e):this._$AH.handleEvent(e)}}class ne{constructor(e,t,s){this.element=e,this.type=6,this._$AN=void 0,this._$AM=t,this.options=s}get _$AU(){return this._$AM._$AU}_$AI(e){Q(this,e)}}const oe=x.litHtmlPolyfillSupport;oe?.(J,ee),(x.litHtmlVersions??=[]).push("3.3.3");const ae=globalThis;class le extends _{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){const e=super.createRenderRoot();return this.renderOptions.renderBefore??=e.firstChild,e}update(e){const t=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(e),this._$Do=((e,t,s)=>{const r=s?.renderBefore??t;let i=r._$litPart$;if(void 0===i){const e=s?.renderBefore??null;r._$litPart$=i=new ee(t.insertBefore(P(),e),e,void 0,s??{})}return i._$AI(e),i})(t,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return V}}le._$litElement$=!0,le.finalized=!0,ae.litElementHydrateSupport?.({LitElement:le});const ce=ae.litElementPolyfillSupport;ce?.({LitElement:le}),(ae.litElementVersions??=[]).push("4.2.2");class de{constructor(e){}get _$AU(){return this._$AM._$AU}_$AT(e,t,s){this._$Ct=e,this._$AM=t,this._$Ci=s}_$AS(e,t){return this.update(e,t)}update(e,t){return this.render(...t)}}class he extends de{constructor(e){if(super(e),this.it=q,2!==e.type)throw Error(this.constructor.directiveName+"() can only be used in child bindings")}render(e){if(e===q||null==e)return this._t=void 0,this.it=e;if(e===V)return e;if("string"!=typeof e)throw Error(this.constructor.directiveName+"() called with a non-string value");if(e===this.it)return this._t;this.it=e;const t=[e];return t.raw=t,this._t={_$litType$:this.constructor.resultType,strings:t,values:[]}}}he.directiveName="unsafeHTML",he.resultType=1;const pe=(e=>(...t)=>({_$litDirective$:e,values:t}))(he),ue="app-shell-theme",ge="undefined"!=typeof window&&"undefined"!=typeof document;function me(){if(!ge)return null;try{const e=window.localStorage.getItem(ue);return"light"===e||"dark"===e||"system"===e?e:null}catch{return null}}function fe(e){return"system"===e?ge&&"function"==typeof window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light":e}function be(e){if(!ge)return;const t=document.documentElement;t.classList.toggle("dark","dark"===e),t.style.colorScheme=e}const ve=n`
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
`,we=_e('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>'),ye=_e('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'),$e=_e('<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>');function _e(e){return`<svg part="icon" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${e}</svg>`}class xe extends le{static properties={theme:{type:String,reflect:!0},resolvedTheme:{type:String,attribute:"resolved-theme",reflect:!0}};mql=null;onSystemChange=()=>this.applyTheme(this.theme,!1);static styles=[ve,n`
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
    `];constructor(){super(),this.theme="system",this.resolvedTheme="light"}connectedCallback(){super.connectedCallback();const e=me();this.applyTheme(e??"system",!1)}disconnectedCallback(){super.disconnectedCallback(),this.teardownMediaListener()}applyTheme(e,t){this.theme=e;const s=fe(e);this.resolvedTheme=s,be(s),t&&function(e){if(ge)try{window.localStorage.setItem(ue,e)}catch{}}(e),this.syncMediaListener(e),this.dispatchEvent(new CustomEvent("theme-change",{detail:{theme:e,resolvedTheme:s},bubbles:!0,composed:!0}))}syncMediaListener(e){"system"===e&&"undefined"!=typeof window&&window.matchMedia?this.mql||(this.mql=window.matchMedia("(prefers-color-scheme: dark)"),this.mql.addEventListener("change",this.onSystemChange)):this.teardownMediaListener()}teardownMediaListener(){this.mql&&(this.mql.removeEventListener("change",this.onSystemChange),this.mql=null)}onClick=()=>{this.applyTheme(function(e){switch(e){case"light":return"dark";case"dark":return"system";default:return"light"}}(this.theme),!0)};render(){const e="dark"===this.theme?ye:"light"===this.theme?we:$e,t="dark"===this.theme?"Dark":"light"===this.theme?"Light":"System";return W`
      <button
        part="button"
        type="button"
        @click=${this.onClick}
        aria-label=${`${t}: change colour theme`}
        title=${`Theme: ${t}`}
      >
        ${s=e,pe(s)}
        <span part="label" class="label">${t}</span>
      </button>
    `;var s}willUpdate(e){if(e.has("theme")&&this.hasUpdated){const e=fe(this.theme);e!==this.resolvedTheme&&(this.resolvedTheme=e,be(e)),this.syncMediaListener(this.theme)}}}function Ee(e){const t=e.trim().split(/\s+/).filter(Boolean);return 0===t.length?"?":1===t.length?t[0].slice(0,2).toUpperCase():(t[0][0]+t[t.length-1][0]).toUpperCase()}"undefined"==typeof customElements||customElements.get("jeswr-theme-toggle")||customElements.define("jeswr-theme-toggle",xe);class ke extends le{static properties={webId:{type:String,attribute:"webid",reflect:!0},name:{type:String,reflect:!0},avatarUrl:{type:String,attribute:"avatar-url",reflect:!0},_open:{state:!0}};onDocPointer=e=>{e.composedPath().includes(this)||(this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0))};static styles=[ve,n`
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
    `];constructor(){super(),this.webId=null,this.name=null,this.avatarUrl=null,this._open=!1}disconnectedCallback(){super.disconnectedCallback(),this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0)}toggle=()=>{this._open=!this._open,this._open?document.addEventListener("pointerdown",this.onDocPointer,!0):document.removeEventListener("pointerdown",this.onDocPointer,!0)};signOut=()=>{this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0),this.dispatchEvent(new CustomEvent("sign-out",{bubbles:!0,composed:!0}))};onKeyDown=e=>{"Escape"===e.key&&this._open&&(this.renderRoot.querySelector(".trigger")?.focus(),this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0))};render(){const e=this.name||this.webId||"Account",t=Boolean(this.name||this.webId);return W`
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
          ${this.avatarUrl?W`<img src=${this.avatarUrl} alt="" />`:t?(s=e,Ee(s)):"?"}
        </span>
        <span part="trigger-name" class="trigger-name">${this.name||"Signed in"}</span>
      </button>
      ${this._open?W`
              <div part="menu" class="menu" role="menu" @keydown=${this.onKeyDown}>
                <div part="identity" class="identity">
                  <span class="identity-name">${e}</span>
                  ${this.webId?W`<span part="webid" class="identity-webid">${this.webId}</span>`:q}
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
            `:q}
    `;var s}}"undefined"==typeof customElements||customElements.get("jeswr-account-menu")||customElements.define("jeswr-account-menu",ke);const Ae=[{value:"bug",label:"Bug",emoji:"🐛",titlePrefix:"[Bug]"},{value:"feedback",label:"Feedback",emoji:"💡",titlePrefix:"[Feedback]"},{value:"help",label:"Help",emoji:"❓",titlePrefix:"[Help]"}];class je extends le{static properties={repo:{type:String,reflect:!0},appName:{type:String,attribute:"app-name",reflect:!0},appVersion:{type:String,attribute:"app-version",reflect:!0},webId:{type:String,attribute:"webid",reflect:!0},label:{type:String,reflect:!0},submit:{attribute:!1},_open:{state:!0},_category:{state:!0},_description:{state:!0},_includeWebId:{state:!0},_phase:{state:!0},_result:{state:!0},_errorMessage:{state:!0}};#e=0;previouslyFocused=null;static styles=[ve,n`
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
    `];constructor(){super(),this.repo="",this.appName="",this.appVersion=null,this.webId=null,this.label="Feedback",this._open=!1,this._category="bug",this._description="",this._includeWebId=!1,this._phase="idle",this._result=null,this._errorMessage=null}disconnectedCallback(){super.disconnectedCallback(),this.previouslyFocused=null,this._open=!1,++this.#e,document.removeEventListener("keydown",this.onKeyDown,!0)}openDialog=()=>{++this.#e,this.previouslyFocused=this.shadowRoot?.activeElement??document.activeElement,this._category="bug",this._description="",this._includeWebId=!1,this._phase="idle",this._result=null,this._errorMessage=null,this._open=!0,document.addEventListener("keydown",this.onKeyDown,!0)};closeDialog=()=>{this._open&&(++this.#e,this._open=!1,document.removeEventListener("keydown",this.onKeyDown,!0),this.previouslyFocused?.focus?.(),this.previouslyFocused=null)};updated(e){if(e.has("_open")&&this._open){const e=this.renderRoot.querySelector("textarea");e?.focus()}}onKeyDown=e=>{if(!this._open)return;if("Escape"===e.key)return void this.closeDialog();if("Tab"!==e.key)return;const t=this.renderRoot.querySelector(".dialog");if(!t)return;const s=this.tabbable(t);if(0===s.length)return e.preventDefault(),void t.focus();const r=s[0],i=s[s.length-1],n=this.renderRoot.activeElement;e.shiftKey?n!==r&&n&&t.contains(n)||(e.preventDefault(),i.focus()):n!==i&&n&&t.contains(n)||(e.preventDefault(),r.focus())};tabbable(e){const t=Array.from(e.querySelectorAll('a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')),s=new Map;for(const e of t)e instanceof HTMLInputElement&&"radio"===e.type&&e.name&&(void 0===s.get(e.name)||e.checked)&&s.set(e.name,e);return t.filter(e=>!(e instanceof HTMLInputElement&&"radio"===e.type&&e.name)||s.get(e.name)===e)}buildPayload(){const e={appName:this.appName,appVersion:this.appVersion??void 0,pageUrl:"undefined"!=typeof location?location.href:void 0,userAgent:"undefined"!=typeof navigator?navigator.userAgent:void 0,webId:this._includeWebId&&this.webId?this.webId:void 0},t=function(e,t){const s=Ae.find(t=>t.value===e)??Ae[0],r=t.split("\n").map(e=>e.trim()).find(Boolean)??"",i=r.length>80?`${r.slice(0,79)}…`:r;return i?`${s.titlePrefix} ${i}`:s.titlePrefix}(this._category,this._description),s=function(e,t){const s=[];s.push(e.trim()),s.push(""),s.push("---");const r=t.appVersion?` ${t.appVersion}`:"";return s.push(`App: ${t.appName}${r}`),t.pageUrl&&s.push(`Page: ${t.pageUrl}`),t.userAgent&&s.push(`UA: ${t.userAgent}`),t.webId&&s.push(`Reporter WebID: ${t.webId}`),s.join("\n")}(this._description,e);return{repo:this.repo,category:this._category,title:t,body:s,labels:(r=this._category,["user-feedback",r]),description:this._description,diagnostics:e};var r}handleSubmit=async e=>{if(e.preventDefault(),!this._description.trim())return;const t=this.#e,s=this.buildPayload();if(this.dispatchEvent(new CustomEvent("feedback-submit",{detail:s,bubbles:!0,composed:!0})),this.submit){this._phase="submitting",this._errorMessage=null;try{const e=await this.submit(s);if(t!==this.#e)return;this._result=e,this._phase="success"}catch(e){if(t!==this.#e)return;this._errorMessage=e instanceof Error?e.message:"Could not submit feedback.",this._phase="error"}return}let r;try{r=function(e){const{repo:t,title:s,body:r,labels:i}=e;if(!function(e){if("string"!=typeof e)return!1;if(!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/.test(e))return!1;const t=e.slice(e.indexOf("/")+1);return"."!==t&&".."!==t}(t))throw new Error(`Invalid GitHub repo "${t}" — expected "owner/repo" (alphanumerics, ., _, -).`);const n=new URLSearchParams;return n.set("title",s),n.set("body",r),i.length>0&&n.set("labels",i.join(",")),`https://github.com/${t}/issues/new?${n.toString()}`}({repo:s.repo,title:s.title,body:s.body,labels:s.labels})}catch(e){return this._errorMessage=e instanceof Error?e.message:"Could not build the issue link.",void(this._phase="error")}"undefined"!=typeof window&&window.open(r,"_blank","noopener,noreferrer"),this.closeDialog()};renderSuccessBody(e){return W`
      <div style="margin-top:0.75rem; display:flex; flex-direction:column; gap:0.75rem; font-size:0.875rem;">
        <p style="margin:0;">
          Thanks — tracked as
          <a href=${e.url} target="_blank" rel="noopener noreferrer">#${e.number}</a>.
        </p>
        <div class="actions">
          <button class="btn" type="button" @click=${this.closeDialog}>Close</button>
        </div>
      </div>
    `}renderCategoryChooser(){return W`
      <fieldset>
        <legend>What is this about?</legend>
        <div class="cats">
          ${Ae.map(e=>{const t=this._category===e.value;return W`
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
    `}renderForm(e){const t="submitting"===this._phase?"Sending…":this.submit?"Send feedback":"Open issue on GitHub";return W`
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

        ${this.webId?W`
                <label class="consent">
                  <input
                    type="checkbox"
                    .checked=${this._includeWebId}
                    @change=${e=>{this._includeWebId=e.target.checked}}
                  />
                  <span>Include my WebID so the maintainer can follow up</span>
                </label>
              `:q}

        <p class="diag">
          We attach basic diagnostics: app name + version (${this.appName||"this app"}${e})
          and the current page URL.
        </p>

        ${"error"===this._phase&&this._errorMessage?W`<p class="err" role="alert">${this._errorMessage}</p>`:q}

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
    `}renderDialog(){const e=this.appVersion?` ${this.appVersion}`:"";return W`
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
    `}render(){return W`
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
      ${this._open?this.renderDialog():q}
    `}}"undefined"==typeof customElements||customElements.get("jeswr-feedback-button")||customElements.define("jeswr-feedback-button",je);const Se="undefined"!=typeof globalThis&&"function"==typeof globalThis.fetch?globalThis.fetch.bind(globalThis):void 0;class Ce extends le{static properties={controller:{attribute:!1},initialWebId:{type:String,attribute:"initial-webid"},webIdLabel:{type:String,attribute:"webid-label",reflect:!0},subtitle:{type:String,reflect:!0},addAccountLabel:{type:String,attribute:"add-account-label",reflect:!0},autoRestore:{attribute:"auto-restore",reflect:!0,converter:{fromAttribute:e=>{if(null===e)return!0;const t=e.trim().toLowerCase();return!("false"===t||"0"===t||"off"===t||"no"===t)},toAttribute:e=>e?null:"false"}},heading:{type:String},_phase:{state:!0},_webIdInput:{state:!0},_error:{state:!0},_showInput:{state:!0}};#t=Se;#s=!1;#r=!1;#i=0;get fetch(){return this.controller?.authenticatedFetch??this.#n()}get publicFetch(){return this.controller?.publicFetch??this.#n()}get webId(){return this.controller?.webId??null}#n(){return this.#t?this.#t:()=>Promise.reject(new Error("No fetch available in this environment"))}static styles=[ve,n`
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
    `];constructor(){super(),this.initialWebId="",this.webIdLabel="Your WebID",this.subtitle="Sign in with your Solid identity (WebID).",this.addAccountLabel="Use a different WebID",this.autoRestore=!0,this.heading="Sign in",this._phase="idle",this._webIdInput="",this._error=null,this._showInput=!1}connectedCallback(){super.connectedCallback(),this.#r||(this._webIdInput=this.initialWebId||""),this.#o(),this.#a()}disconnectedCallback(){super.disconnectedCallback(),this.#i++,"restoring"!==this._phase&&"authenticating"!==this._phase||(this.#s=!1)}#o(){const e=this.controller;e&&(e.webId?this._phase="authenticated":"authenticated"!==this._phase&&"authenticating"!==this._phase||(this._phase="idle"))}willUpdate(e){if(e.has("initialWebId")&&!this.#r&&(this._webIdInput=this.initialWebId||""),!e.has("controller"))return;const t=e.get("controller");if(t&&t!==this.controller){const e=t.webId??null;this.#i++,this.#s=!1,this._phase="idle",this._error=null,this._showInput=!1,null!==e&&null===this.webId&&this.#l()}this.#a()}#a(){if(this.#s)return;const e=this.controller;if(!e)return;if(this.#s=!0,e.webId)return this._phase="authenticated",void this.#l();if(!this.autoRestore)return void(this._phase="idle");const t=this.#i;this._phase="restoring",this._error=null,e.restore().then(e=>{t===this.#i&&("restored"===e.outcome?(this._phase="authenticated",this.#l()):this._phase="idle")}).catch(()=>{t===this.#i&&(this._phase="idle")})}#c=async e=>{const t=this.controller;if(!t)return;const s=++this.#i;this._error=null,this._phase="authenticating";try{const r=await t.login(e);if(s!==this.#i)return;this._phase="authenticated",this.dispatchEvent(new CustomEvent("login",{detail:{webId:r.webId},bubbles:!0,composed:!0})),this.#l()}catch(e){if(s!==this.#i)return;const t=e instanceof DOMException&&"AbortError"===e.name||e instanceof Error&&/cancel/i.test(e.name+e.message);this._error=t?null:e instanceof Error?e.message:"Could not sign in. Please try again.",this._phase="idle"}};#d=e=>{e.preventDefault();const t=this._webIdInput.trim();t&&this.#c(t)};#h=async()=>{const e=this.controller;if(!e)return;const t=this.#i;let s;try{await e.logout()}catch(e){s=e}t===this.#i&&(this.#i++,null===e.webId?(this._phase="idle",this._showInput=!1,this._error=void 0===s?null:s instanceof Error?`Signed out, but couldn't fully clear stored credentials: ${s.message}`:"Signed out, but couldn't fully clear stored credentials.",this.dispatchEvent(new CustomEvent("logout",{bubbles:!0,composed:!0})),this.#l()):(this._phase="authenticated",this._error=s instanceof Error?`Could not sign out: ${s.message}`:"Could not sign out."))};#l(){const e=this.webId;this.dispatchEvent(new CustomEvent("session-change",{detail:{webId:e,loggedIn:null!==e},bubbles:!0,composed:!0}))}renderAccount(e){const t=e.displayName||e.webId;return W`
      <button
        part="account"
        class="account"
        type="button"
        ?disabled=${"authenticating"===this._phase}
        @click=${()=>{this.#c(e.webId)}}
      >
        <span part="avatar" class="avatar" aria-hidden="true">
          ${e.avatarUrl?W`<img src=${e.avatarUrl} alt="" />`:Ie(t)}
        </span>
        <span class="account-text">
          <span class="account-name">${t}</span>
          <span class="account-webid">${e.webId}</span>
        </span>
      </button>
    `}renderPrompt(){const e=this.controller?.recentAccounts()??[],t="authenticating"===this._phase,s=this._showInput||0===e.length||this._webIdInput.trim().length>0;return W`
      <h2 part="heading">${this.heading}</h2>
      <p class="subtle">${this.subtitle}</p>
      ${e.length>0?W`
              <div part="accounts" class="accounts" role="group" aria-label="Recent accounts">
                ${e.map(e=>this.renderAccount(e))}
              </div>
            `:q}
      ${e.length>0&&!s?W`
              <button
                part="add-account"
                class="linkish"
                type="button"
                ?disabled=${t}
                @click=${()=>{this._showInput=!0}}
              >
                ${this.addAccountLabel}
              </button>
            `:q}
      ${s?W`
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
            `:q}
      ${this._error?W`<p part="error" class="err" role="alert">${this._error}</p>`:q}
    `}renderAuthenticated(){const e=this.webId;return W`
      <div part="signed-in" class="signed-in">
        <h2 part="heading">Signed in</h2>
        <div class="identity">
          <span part="avatar" class="avatar" aria-hidden="true">${Ie(e??"?")}</span>
          <span class="account-text">
            <span class="account-name">Your Solid account</span>
            ${e?W`<span part="webid" class="account-webid">${e}</span>`:q}
          </span>
        </div>
        <slot></slot>
        ${this._error?W`<p part="error" class="err" role="alert">${this._error}</p>`:q}
        <button
          part="logout-button"
          class="btn secondary"
          type="button"
          @click=${()=>{this.#h()}}
        >
          Sign out
        </button>
      </div>
    `}render(){if(!this.controller)return W`
        <div part="panel" class="panel">
          <p class="subtle" part="not-configured">
            Login is not configured: set the <code>.controller</code> property
            (e.g. <code>createReactiveAuthController()</code> from
            <code>@jeswr/solid-elements/auth</code>).
          </p>
        </div>
      `;let e;return e="restoring"===this._phase?W`
        <div part="restoring" class="restoring" role="status" aria-live="polite">
          <span class="spinner" aria-hidden="true"></span>
          <span>Restoring your session…</span>
        </div>
      `:"authenticated"===this._phase?this.renderAuthenticated():this.renderPrompt(),W`<div part="panel" class="panel">${e}</div>`}}function Ie(e){const t=e.trim();if(!t)return"?";try{const e=new URL(t).hostname.replace(/^www\./,"");return((e.split(".").filter(Boolean)[0]??e).slice(0,2)||"?").toUpperCase()}catch{return Ee(t)}}"undefined"==typeof customElements||customElements.get("jeswr-login-panel")||customElements.define("jeswr-login-panel",Ce);class Me extends le{static properties={heading:{type:String,reflect:!0},description:{type:String,reflect:!0}};static styles=[ve,n`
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
    `];constructor(){super(),this.heading=null,this.description=null}render(){return W`
      <div part="wrap" class="wrap">
        <slot name="icon" class="icon"></slot>
        ${this.heading?W`<p part="title" class="title">${this.heading}</p>`:q}
        <slot name="title"></slot>
        ${this.description?W`<p part="description" class="desc">${this.description}</p>`:q}
        <slot name="description"></slot>
        <div part="action" class="action"><slot name="action"></slot></div>
      </div>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-empty-state")||customElements.define("jeswr-empty-state",Me);class Pe extends le{static properties={heading:{type:String,reflect:!0},description:{type:String,reflect:!0}};static styles=[ve,n`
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
    `];constructor(){super(),this.heading=null,this.description=null}render(){return W`
      <div part="wrap" class="wrap" role="alert">
        <slot name="icon">
          <svg part="icon" class="default-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 8v4M12 16h.01" />
          </svg>
        </slot>
        ${this.heading?W`<p part="title" class="title">${this.heading}</p>`:q}
        <slot name="title"></slot>
        ${this.description?W`<p part="description" class="desc">${this.description}</p>`:q}
        <slot name="description"></slot>
        <div part="action" class="action"><slot name="action"></slot></div>
      </div>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-error-state")||customElements.define("jeswr-error-state",Pe);class Le extends le{static properties={label:{type:String,reflect:!0}};static styles=[ve,n`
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
    `];constructor(){super(),this.label=null}render(){return W`
      <span
        part="status"
        class="status"
        role="status"
        aria-live="polite"
        aria-label=${this.label??"Loading"}
      >
        <span part="spinner" class="spinner" aria-hidden="true"></span>
        ${this.label?W`<span part="label">${this.label}</span>`:q}
      </span>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-loading")||customElements.define("jeswr-loading",Le);const Te=new Set(["idle","saving","saved","error"]);class Ue extends le{static properties={state:{type:String,reflect:!0},savingLabel:{type:String,attribute:"saving-label",reflect:!0},savedLabel:{type:String,attribute:"saved-label",reflect:!0},errorLabel:{type:String,attribute:"error-label",reflect:!0}};static styles=[ve,n`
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
    `];constructor(){super(),this.state="idle",this.savingLabel="Saving…",this.savedLabel="Saved",this.errorLabel="Error"}get safeState(){return Te.has(this.state)?this.state:"idle"}render(){const e=this.safeState;return"idle"===e?W`<span part="status" role="status" aria-live="polite"></span>`:"saving"===e?W`
        <span part="status" class="status" role="status" aria-live="polite">
          <span part="spinner" class="spinner" aria-hidden="true"></span>
          <span part="label">${this.savingLabel}</span>
        </span>
      `:"saved"===e?W`
        <span part="status" class="status" role="status" aria-live="polite">
          <svg part="glyph" class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M20 6 9 17l-5-5" />
          </svg>
          <span part="label">${this.savedLabel}</span>
        </span>
      `:W`
      <span part="status" class="status error" role="status" aria-live="polite">
        <svg part="glyph" class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 8v4M12 16h.01" />
        </svg>
        <span part="label">${this.errorLabel}</span>
      </span>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-saving-indicator")||customElements.define("jeswr-saving-indicator",Ue);const De="http://www.w3.org/ns/pim/space#Storage",Ne={[De]:{label:"Full access to your pod",description:"Everything in the listed pod storage is included."},"https://schema.org/TextDigitalDocument":{label:"Documents",description:"Text documents and notes in your pod."},"https://schema.org/NoteDigitalDocument":{label:"Notes",description:"Notes saved in your pod."},"https://schema.org/Person":{label:"Contacts",description:"Names and contact information saved in your pod."},"http://www.w3.org/2006/vcard/ns#Individual":{label:"Contacts",description:"Names and contact information saved in your pod."},"http://www.w3.org/2006/vcard/ns#AddressBook":{label:"Contacts",description:"Your address book and its contacts."},"https://schema.org/PostalAddress":{label:"Addresses",description:"Postal addresses saved in your pod."},"http://www.w3.org/2006/vcard/ns#Address":{label:"Addresses",description:"Postal addresses saved in your pod."},"http://www.w3.org/2002/12/cal/ical#Vevent":{label:"Calendar events",description:"Events and appointments in your pod."},"https://schema.org/Event":{label:"Calendar events",description:"Events and appointments in your pod."},"http://www.w3.org/ns/pim/meeting#LongChat":{label:"Chats",description:"Conversations and messages in your pod."}};function ze(e){const t=Ne[e.replace(/^http:\/\/schema.org\//,"https://schema.org/")];if(t)return t;try{const t=new URL(e);return{label:decodeURIComponent(t.hash.slice(1)||t.pathname.split("/").pop()||"").replace(/([a-z])([A-Z])/g,"$1 $2").replace(/[_-]+/g," ")||"Other data",description:"Only the items listed below are included in this request."}}catch{return{label:"Other data",description:"Only the items listed below are included."}}}function Oe(e){return{read:"Read",append:"Add",write:"Edit and delete"}[e]??"Other access"}function Re(e){const t=e.includes("read"),s=e.includes("write"),r=e.includes("append");return t&&s?"This site can read and change everything in this pod":t&&r?"This site can read everything in this pod and add to it":s?"This site can change everything in this pod":r?"This site can add to anything in this pod":"This site can read everything in this pod"}function Be(e){return new Intl.DateTimeFormat(void 0,{dateStyle:"medium",timeStyle:"short"}).format(e)}function He(e,t={}){const s=document.createElement(e);return t.class&&(s.className=t.class),void 0!==t.text&&(s.textContent=t.text),t.id&&(s.id=t.id),s}function Fe(e){const t=(e,t,s)=>`${e} ${1===e?t:s}`,s=e.filter(e=>"container"===e.kind).length,r=e.length-s,i=[];return s&&i.push(`${t(s,"folder","folders")} and ${1===s?"its":"their"} contents`),!r&&s||i.push(t(r,"item","items")),i.join(" and ")}const We={sai:"From your data registries","type-index":"From your type index"};function Ve(e){const t=[...e.targets.values()],s=t.filter(e=>e.checked).length;e.box.checked=t.length>0&&s===t.length,e.box.indeterminate=s>0&&s<t.length}const qe=e=>function(e){const t=e.replace(/(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu," ").replace(/\s+/g," ").trim(),s=[...t];return s.length>60?`${s.slice(0,59).join("").trimEnd()}…`:t}(e);!async function(){be(fe(me()??"system"));const e=new URLSearchParams(window.location.search).get("consentId"),t=document.getElementById("approve"),s=document.getElementById("profile"),r=document.getElementById("select-all"),i=document.getElementById("classes"),n=document.getElementById("error");let o=new Map;const a=()=>[...o.values()].flatMap(e=>[...e.targets.values()]);let l,c=!0,d=!1,h=0;const p=()=>{const e=a(),s=e.filter(e=>e.checked).length;for(const e of o.values())Ve(e);t.disabled=c||d||0===s,r.disabled=c||d||0===e.length,r.checked=e.length>0&&s===e.length,r.indeterminate=s>0&&s<e.length,document.getElementById("selection-hint").textContent=s?`${s} ${1===s?"item":"items"} selected. Only checked items will be shared.`:"Choose at least one item to share."},u=e=>{n.textContent=e,n.hidden=!1,c=!0,p()},g=t=>{if(!e||d)return;d=!0,s.disabled=!0,p();const r=Object.keys(t).length>0,i={type:"SOLID_CONSENT_DECISION",consentId:e,approvedTargets:t,...r?{profileId:l}:{}};chrome.runtime.sendMessage(i,e=>{e?.error?u(e.error):window.close()})};async function m(t){if(d)return;const r=++h;c=!0,n.hidden=!0,n.textContent="",i.setAttribute("aria-busy","true"),l=void 0,o.clear(),i.replaceChildren(),document.getElementById("webid").textContent="",document.getElementById("account-address").textContent="",document.getElementById("empty-note").hidden=!0,p();try{const i=await chrome.runtime.sendMessage({type:"SOLID_GET_PENDING_CONSENT",consentId:e,...t?{profileId:t}:{}});if(r!==h||d)return;if(!i)return void u("This access request has expired or the account is no longer available.");l=i.profileId,function(e){document.getElementById("origin").textContent=e.origin;const t=[...new Set(e.classes.map(e=>e.purpose).filter(Boolean))];document.getElementById("purpose-text").textContent=t.join("; "),document.getElementById("purpose").hidden=0===t.length,document.getElementById("webid").textContent=qe(e.profiles.find(t=>t.id===e.profileId)?.label??"Selected account"),document.getElementById("account-address").textContent=`(${e.webId})`;const s=[...new Set(e.classes.map(e=>e.expiresAt))];document.getElementById("duration-label").textContent=1===s.length?`Until ${Be(s[0])}`:"End dates shown on each card"}(i),o=function(e){const t=document.getElementById("classes"),s=new Map;t.replaceChildren();for(const[r,i]of e.classes.entries()){const e=i.dataClass===De,n=ze(i.dataClass),o=He("article",{class:"class-item data-card"}),a=`class-title-${r}`,l=`class-description-${r}`;o.setAttribute("aria-labelledby",a);const c=He("label",{class:"class-head card-check"}),d=He("input");d.type="checkbox",d.disabled=0===i.targets.length,d.setAttribute("aria-labelledby",a),d.setAttribute("aria-describedby",l);const h={box:d,targets:new Map};s.set(i.dataClass,h);const p=He("span");p.append(He("span",{class:"class-title card-title",text:n.label,id:a}),He("span",{class:e?"card-description warning":"card-description hint",text:e?Re(i.modes):n.description,id:l})),c.append(d,p);const u=He("div",{class:"chips"});for(const e of i.modes)u.append(He("span",{class:"chip",text:Oe(e)}));if(o.append(c,u,He("p",{class:"meta",text:`${Fe(i.targets)} · Ends ${Be(i.expiresAt)}`})),i.truncated&&o.appendChild(He("p",{text:"Some data could not be checked"})),i.targets.length>0){const t=He("div",{class:"target-groups"}),s=[...new Set(i.targets.map(e=>e.source))];for(const r of s){e||t.append(He("p",{class:"target-group",text:We[r]}));const s=He("ul",{class:"targets"});for(const t of i.targets.filter(e=>e.source===r)){const r=He("li",{class:"container"===t.kind?"container-target":void 0}),i=He("label",{class:"target-check"}),o=He("input");if(o.type="checkbox",o.checked=t.preselected,o.dataset.targetId=t.id,h.targets.set(t.id,o),i.append(o,He("span",{text:`${t.url}${e||"container"!==t.kind?"":" (folder and its contents)"}`})),r.append(i),!t.preselected&&!e){const e=`target-hint-${t.id}`;o.setAttribute("aria-describedby",e),r.append(He("span",{class:"target-hint hint",id:e,text:`Couldn't confirm this holds ${n.label.toLowerCase()}`}))}s.append(r)}t.append(s)}if(e)o.append(t);else{const e=He("details",{class:"scope-details"});e.open=i.targets.some(e=>!e.preselected),e.append(He("summary",{text:"See included items"}),t),o.append(e)}}Ve(h),t.append(o)}return document.getElementById("empty-note").hidden=e.classes.some(e=>e.targets.length>0),s}(i),s.replaceChildren(...i.profiles.map(e=>{const t=He("option",{text:`${qe(e.label)} (${e.webId})`});return t.value=e.id,t})),s.value=l,document.getElementById("account-switcher").hidden=i.profiles.length<=1,s.disabled=i.profiles.length<=1,c=!1,p()}catch{r!==h||d||u("Could not load the selected account.")}finally{r===h&&i.setAttribute("aria-busy","false")}}document.getElementById("deny").addEventListener("click",()=>{d?window.close():g({})}),t.addEventListener("click",()=>{if(t.disabled)return;const e={};for(const[t,s]of o){const r=[...s.targets].filter(([,e])=>e.checked).map(([e])=>e);r.length&&(e[t]=r)}g(e)}),i.addEventListener("change",e=>{for(const t of o.values())if(e.target===t.box)for(const e of t.targets.values())e.checked=t.box.checked;p()}),r.addEventListener("change",()=>{for(const e of a())e.checked=r.checked;p()}),window.addEventListener("pagehide",()=>{try{g({})}catch{}}),e?(s.addEventListener("change",()=>{m(s.value)}),await m()):u("Missing consent request id.")}()})();
//# sourceMappingURL=consent.js.map