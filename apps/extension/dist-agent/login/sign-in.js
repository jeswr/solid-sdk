/*! For license information please see sign-in.js.LICENSE.txt */
(()=>{"use strict";const e=globalThis,t=e.ShadowRoot&&(void 0===e.ShadyCSS||e.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,r=Symbol(),i=new WeakMap;class s{constructor(e,t,i){if(this._$cssResult$=!0,i!==r)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=e,this.t=t}get styleSheet(){let e=this.o;const r=this.t;if(t&&void 0===e){const t=void 0!==r&&1===r.length;t&&(e=i.get(r)),void 0===e&&((this.o=e=new CSSStyleSheet).replaceSync(this.cssText),t&&i.set(r,e))}return e}toString(){return this.cssText}}const n=(e,...t)=>{const i=1===e.length?e[0]:t.reduce((t,r,i)=>t+(e=>{if(!0===e._$cssResult$)return e.cssText;if("number"==typeof e)return e;throw Error("Value passed to 'css' function must be a 'css' function result: "+e+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(r)+e[i+1],e[0]);return new s(i,e,r)},o=(r,i)=>{if(t)r.adoptedStyleSheets=i.map(e=>e instanceof CSSStyleSheet?e:e.styleSheet);else for(const t of i){const i=document.createElement("style"),s=e.litNonce;void 0!==s&&i.setAttribute("nonce",s),i.textContent=t.cssText,r.appendChild(i)}},a=t?e=>e:e=>e instanceof CSSStyleSheet?(e=>{let t="";for(const r of e.cssRules)t+=r.cssText;return(e=>new s("string"==typeof e?e:e+"",void 0,r))(t)})(e):e,{is:l,defineProperty:c,getOwnPropertyDescriptor:d,getOwnPropertyNames:h,getOwnPropertySymbols:p,getPrototypeOf:u}=Object,m=globalThis,g=m.trustedTypes,f=g?g.emptyScript:"",b=m.reactiveElementPolyfillSupport,v=(e,t)=>e,w={toAttribute(e,t){switch(t){case Boolean:e=e?f:null;break;case Object:case Array:e=null==e?e:JSON.stringify(e)}return e},fromAttribute(e,t){let r=e;switch(t){case Boolean:r=null!==e;break;case Number:r=null===e?null:Number(e);break;case Object:case Array:try{r=JSON.parse(e)}catch(e){r=null}}return r}},y=(e,t)=>!l(e,t),$={attribute:!0,type:String,converter:w,reflect:!1,useDefault:!1,hasChanged:y};Symbol.metadata??=Symbol("metadata"),m.litPropertyMetadata??=new WeakMap;class _ extends HTMLElement{static addInitializer(e){this._$Ei(),(this.l??=[]).push(e)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(e,t=$){if(t.state&&(t.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(e)&&((t=Object.create(t)).wrapped=!0),this.elementProperties.set(e,t),!t.noAccessor){const r=Symbol(),i=this.getPropertyDescriptor(e,r,t);void 0!==i&&c(this.prototype,e,i)}}static getPropertyDescriptor(e,t,r){const{get:i,set:s}=d(this.prototype,e)??{get(){return this[t]},set(e){this[t]=e}};return{get:i,set(t){const n=i?.call(this);s?.call(this,t),this.requestUpdate(e,n,r)},configurable:!0,enumerable:!0}}static getPropertyOptions(e){return this.elementProperties.get(e)??$}static _$Ei(){if(this.hasOwnProperty(v("elementProperties")))return;const e=u(this);e.finalize(),void 0!==e.l&&(this.l=[...e.l]),this.elementProperties=new Map(e.elementProperties)}static finalize(){if(this.hasOwnProperty(v("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(v("properties"))){const e=this.properties,t=[...h(e),...p(e)];for(const r of t)this.createProperty(r,e[r])}const e=this[Symbol.metadata];if(null!==e){const t=litPropertyMetadata.get(e);if(void 0!==t)for(const[e,r]of t)this.elementProperties.set(e,r)}this._$Eh=new Map;for(const[e,t]of this.elementProperties){const r=this._$Eu(e,t);void 0!==r&&this._$Eh.set(r,e)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(e){const t=[];if(Array.isArray(e)){const r=new Set(e.flat(1/0).reverse());for(const e of r)t.unshift(a(e))}else void 0!==e&&t.push(a(e));return t}static _$Eu(e,t){const r=t.attribute;return!1===r?void 0:"string"==typeof r?r:"string"==typeof e?e.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(e=>this.enableUpdating=e),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(e=>e(this))}addController(e){(this._$EO??=new Set).add(e),void 0!==this.renderRoot&&this.isConnected&&e.hostConnected?.()}removeController(e){this._$EO?.delete(e)}_$E_(){const e=new Map,t=this.constructor.elementProperties;for(const r of t.keys())this.hasOwnProperty(r)&&(e.set(r,this[r]),delete this[r]);e.size>0&&(this._$Ep=e)}createRenderRoot(){const e=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return o(e,this.constructor.elementStyles),e}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(e=>e.hostConnected?.())}enableUpdating(e){}disconnectedCallback(){this._$EO?.forEach(e=>e.hostDisconnected?.())}attributeChangedCallback(e,t,r){this._$AK(e,r)}_$ET(e,t){const r=this.constructor.elementProperties.get(e),i=this.constructor._$Eu(e,r);if(void 0!==i&&!0===r.reflect){const s=(void 0!==r.converter?.toAttribute?r.converter:w).toAttribute(t,r.type);this._$Em=e,null==s?this.removeAttribute(i):this.setAttribute(i,s),this._$Em=null}}_$AK(e,t){const r=this.constructor,i=r._$Eh.get(e);if(void 0!==i&&this._$Em!==i){const e=r.getPropertyOptions(i),s="function"==typeof e.converter?{fromAttribute:e.converter}:void 0!==e.converter?.fromAttribute?e.converter:w;this._$Em=i;const n=s.fromAttribute(t,e.type);this[i]=n??this._$Ej?.get(i)??n,this._$Em=null}}requestUpdate(e,t,r,i=!1,s){if(void 0!==e){const n=this.constructor;if(!1===i&&(s=this[e]),r??=n.getPropertyOptions(e),!((r.hasChanged??y)(s,t)||r.useDefault&&r.reflect&&s===this._$Ej?.get(e)&&!this.hasAttribute(n._$Eu(e,r))))return;this.C(e,t,r)}!1===this.isUpdatePending&&(this._$ES=this._$EP())}C(e,t,{useDefault:r,reflect:i,wrapped:s},n){r&&!(this._$Ej??=new Map).has(e)&&(this._$Ej.set(e,n??t??this[e]),!0!==s||void 0!==n)||(this._$AL.has(e)||(this.hasUpdated||r||(t=void 0),this._$AL.set(e,t)),!0===i&&this._$Em!==e&&(this._$Eq??=new Set).add(e))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(e){Promise.reject(e)}const e=this.scheduleUpdate();return null!=e&&await e,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(const[e,t]of this._$Ep)this[e]=t;this._$Ep=void 0}const e=this.constructor.elementProperties;if(e.size>0)for(const[t,r]of e){const{wrapped:e}=r,i=this[t];!0!==e||this._$AL.has(t)||void 0===i||this.C(t,void 0,r,i)}}let e=!1;const t=this._$AL;try{e=this.shouldUpdate(t),e?(this.willUpdate(t),this._$EO?.forEach(e=>e.hostUpdate?.()),this.update(t)):this._$EM()}catch(t){throw e=!1,this._$EM(),t}e&&this._$AE(t)}willUpdate(e){}_$AE(e){this._$EO?.forEach(e=>e.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(e)),this.updated(e)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(e){return!0}update(e){this._$Eq&&=this._$Eq.forEach(e=>this._$ET(e,this[e])),this._$EM()}updated(e){}firstUpdated(e){}}_.elementStyles=[],_.shadowRootOptions={mode:"open"},_[v("elementProperties")]=new Map,_[v("finalized")]=new Map,b?.({ReactiveElement:_}),(m.reactiveElementVersions??=[]).push("2.1.2");const x=globalThis,E=e=>e,k=x.trustedTypes,A=k?k.createPolicy("lit-html",{createHTML:e=>e}):void 0,S="$lit$",j=`lit$${Math.random().toFixed(9).slice(2)}$`,C="?"+j,I=`<${C}>`,M=document,L=()=>M.createComment(""),P=e=>null===e||"object"!=typeof e&&"function"!=typeof e,U=Array.isArray,T="[ \t\n\f\r]",D=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,N=/-->/g,z=/>/g,R=RegExp(`>|${T}(?:([^\\s"'>=/]+)(${T}*=${T}*(?:[^ \t\n\f\r"'\`<>=]|("|')|))|$)`,"g"),O=/'/g,H=/"/g,F=/^(?:script|style|textarea|title)$/i,q=e=>(t,...r)=>({_$litType$:e,strings:t,values:r}),B=q(1),W=(q(2),q(3),Symbol.for("lit-noChange")),V=Symbol.for("lit-nothing"),G=new WeakMap,K=M.createTreeWalker(M,129);function Z(e,t){if(!U(e)||!e.hasOwnProperty("raw"))throw Error("invalid template strings array");return void 0!==A?A.createHTML(t):t}const J=(e,t)=>{const r=e.length-1,i=[];let s,n=2===t?"<svg>":3===t?"<math>":"",o=D;for(let t=0;t<r;t++){const r=e[t];let a,l,c=-1,d=0;for(;d<r.length&&(o.lastIndex=d,l=o.exec(r),null!==l);)d=o.lastIndex,o===D?"!--"===l[1]?o=N:void 0!==l[1]?o=z:void 0!==l[2]?(F.test(l[2])&&(s=RegExp("</"+l[2],"g")),o=R):void 0!==l[3]&&(o=R):o===R?">"===l[0]?(o=s??D,c=-1):void 0===l[1]?c=-2:(c=o.lastIndex-l[2].length,a=l[1],o=void 0===l[3]?R:'"'===l[3]?H:O):o===H||o===O?o=R:o===N||o===z?o=D:(o=R,s=void 0);const h=o===R&&e[t+1].startsWith("/>")?" ":"";n+=o===D?r+I:c>=0?(i.push(a),r.slice(0,c)+S+r.slice(c)+j+h):r+j+(-2===c?t:h)}return[Z(e,n+(e[r]||"<?>")+(2===t?"</svg>":3===t?"</math>":"")),i]};class Y{constructor({strings:e,_$litType$:t},r){let i;this.parts=[];let s=0,n=0;const o=e.length-1,a=this.parts,[l,c]=J(e,t);if(this.el=Y.createElement(l,r),K.currentNode=this.el.content,2===t||3===t){const e=this.el.content.firstChild;e.replaceWith(...e.childNodes)}for(;null!==(i=K.nextNode())&&a.length<o;){if(1===i.nodeType){if(i.hasAttributes())for(const e of i.getAttributeNames())if(e.endsWith(S)){const t=c[n++],r=i.getAttribute(e).split(j),o=/([.?@])?(.*)/.exec(t);a.push({type:1,index:s,name:o[2],strings:r,ctor:"."===o[1]?re:"?"===o[1]?ie:"@"===o[1]?se:te}),i.removeAttribute(e)}else e.startsWith(j)&&(a.push({type:6,index:s}),i.removeAttribute(e));if(F.test(i.tagName)){const e=i.textContent.split(j),t=e.length-1;if(t>0){i.textContent=k?k.emptyScript:"";for(let r=0;r<t;r++)i.append(e[r],L()),K.nextNode(),a.push({type:2,index:++s});i.append(e[t],L())}}}else if(8===i.nodeType)if(i.data===C)a.push({type:2,index:s});else{let e=-1;for(;-1!==(e=i.data.indexOf(j,e+1));)a.push({type:7,index:s}),e+=j.length-1}s++}}static createElement(e,t){const r=M.createElement("template");return r.innerHTML=e,r}}function Q(e,t,r=e,i){if(t===W)return t;let s=void 0!==i?r._$Co?.[i]:r._$Cl;const n=P(t)?void 0:t._$litDirective$;return s?.constructor!==n&&(s?._$AO?.(!1),void 0===n?s=void 0:(s=new n(e),s._$AT(e,r,i)),void 0!==i?(r._$Co??=[])[i]=s:r._$Cl=s),void 0!==s&&(t=Q(e,s._$AS(e,t.values),s,i)),t}class X{constructor(e,t){this._$AV=[],this._$AN=void 0,this._$AD=e,this._$AM=t}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(e){const{el:{content:t},parts:r}=this._$AD,i=(e?.creationScope??M).importNode(t,!0);K.currentNode=i;let s=K.nextNode(),n=0,o=0,a=r[0];for(;void 0!==a;){if(n===a.index){let t;2===a.type?t=new ee(s,s.nextSibling,this,e):1===a.type?t=new a.ctor(s,a.name,a.strings,this,e):6===a.type&&(t=new ne(s,this,e)),this._$AV.push(t),a=r[++o]}n!==a?.index&&(s=K.nextNode(),n++)}return K.currentNode=M,i}p(e){let t=0;for(const r of this._$AV)void 0!==r&&(void 0!==r.strings?(r._$AI(e,r,t),t+=r.strings.length-2):r._$AI(e[t])),t++}}class ee{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(e,t,r,i){this.type=2,this._$AH=V,this._$AN=void 0,this._$AA=e,this._$AB=t,this._$AM=r,this.options=i,this._$Cv=i?.isConnected??!0}get parentNode(){let e=this._$AA.parentNode;const t=this._$AM;return void 0!==t&&11===e?.nodeType&&(e=t.parentNode),e}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(e,t=this){e=Q(this,e,t),P(e)?e===V||null==e||""===e?(this._$AH!==V&&this._$AR(),this._$AH=V):e!==this._$AH&&e!==W&&this._(e):void 0!==e._$litType$?this.$(e):void 0!==e.nodeType?this.T(e):(e=>U(e)||"function"==typeof e?.[Symbol.iterator])(e)?this.k(e):this._(e)}O(e){return this._$AA.parentNode.insertBefore(e,this._$AB)}T(e){this._$AH!==e&&(this._$AR(),this._$AH=this.O(e))}_(e){this._$AH!==V&&P(this._$AH)?this._$AA.nextSibling.data=e:this.T(M.createTextNode(e)),this._$AH=e}$(e){const{values:t,_$litType$:r}=e,i="number"==typeof r?this._$AC(e):(void 0===r.el&&(r.el=Y.createElement(Z(r.h,r.h[0]),this.options)),r);if(this._$AH?._$AD===i)this._$AH.p(t);else{const e=new X(i,this),r=e.u(this.options);e.p(t),this.T(r),this._$AH=e}}_$AC(e){let t=G.get(e.strings);return void 0===t&&G.set(e.strings,t=new Y(e)),t}k(e){U(this._$AH)||(this._$AH=[],this._$AR());const t=this._$AH;let r,i=0;for(const s of e)i===t.length?t.push(r=new ee(this.O(L()),this.O(L()),this,this.options)):r=t[i],r._$AI(s),i++;i<t.length&&(this._$AR(r&&r._$AB.nextSibling,i),t.length=i)}_$AR(e=this._$AA.nextSibling,t){for(this._$AP?.(!1,!0,t);e!==this._$AB;){const t=E(e).nextSibling;E(e).remove(),e=t}}setConnected(e){void 0===this._$AM&&(this._$Cv=e,this._$AP?.(e))}}class te{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(e,t,r,i,s){this.type=1,this._$AH=V,this._$AN=void 0,this.element=e,this.name=t,this._$AM=i,this.options=s,r.length>2||""!==r[0]||""!==r[1]?(this._$AH=Array(r.length-1).fill(new String),this.strings=r):this._$AH=V}_$AI(e,t=this,r,i){const s=this.strings;let n=!1;if(void 0===s)e=Q(this,e,t,0),n=!P(e)||e!==this._$AH&&e!==W,n&&(this._$AH=e);else{const i=e;let o,a;for(e=s[0],o=0;o<s.length-1;o++)a=Q(this,i[r+o],t,o),a===W&&(a=this._$AH[o]),n||=!P(a)||a!==this._$AH[o],a===V?e=V:e!==V&&(e+=(a??"")+s[o+1]),this._$AH[o]=a}n&&!i&&this.j(e)}j(e){e===V?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,e??"")}}class re extends te{constructor(){super(...arguments),this.type=3}j(e){this.element[this.name]=e===V?void 0:e}}class ie extends te{constructor(){super(...arguments),this.type=4}j(e){this.element.toggleAttribute(this.name,!!e&&e!==V)}}class se extends te{constructor(e,t,r,i,s){super(e,t,r,i,s),this.type=5}_$AI(e,t=this){if((e=Q(this,e,t,0)??V)===W)return;const r=this._$AH,i=e===V&&r!==V||e.capture!==r.capture||e.once!==r.once||e.passive!==r.passive,s=e!==V&&(r===V||i);i&&this.element.removeEventListener(this.name,this,r),s&&this.element.addEventListener(this.name,this,e),this._$AH=e}handleEvent(e){"function"==typeof this._$AH?this._$AH.call(this.options?.host??this.element,e):this._$AH.handleEvent(e)}}class ne{constructor(e,t,r){this.element=e,this.type=6,this._$AN=void 0,this._$AM=t,this.options=r}get _$AU(){return this._$AM._$AU}_$AI(e){Q(this,e)}}const oe=x.litHtmlPolyfillSupport;oe?.(Y,ee),(x.litHtmlVersions??=[]).push("3.3.3");const ae=globalThis;class le extends _{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){const e=super.createRenderRoot();return this.renderOptions.renderBefore??=e.firstChild,e}update(e){const t=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(e),this._$Do=((e,t,r)=>{const i=r?.renderBefore??t;let s=i._$litPart$;if(void 0===s){const e=r?.renderBefore??null;i._$litPart$=s=new ee(t.insertBefore(L(),e),e,void 0,r??{})}return s._$AI(e),s})(t,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return W}}le._$litElement$=!0,le.finalized=!0,ae.litElementHydrateSupport?.({LitElement:le});const ce=ae.litElementPolyfillSupport;ce?.({LitElement:le}),(ae.litElementVersions??=[]).push("4.2.2");class de{constructor(e){}get _$AU(){return this._$AM._$AU}_$AT(e,t,r){this._$Ct=e,this._$AM=t,this._$Ci=r}_$AS(e,t){return this.update(e,t)}update(e,t){return this.render(...t)}}class he extends de{constructor(e){if(super(e),this.it=V,2!==e.type)throw Error(this.constructor.directiveName+"() can only be used in child bindings")}render(e){if(e===V||null==e)return this._t=void 0,this.it=e;if(e===W)return e;if("string"!=typeof e)throw Error(this.constructor.directiveName+"() called with a non-string value");if(e===this.it)return this._t;this.it=e;const t=[e];return t.raw=t,this._t={_$litType$:this.constructor.resultType,strings:t,values:[]}}}he.directiveName="unsafeHTML",he.resultType=1;const pe=(e=>(...t)=>({_$litDirective$:e,values:t}))(he),ue="app-shell-theme",me="undefined"!=typeof window&&"undefined"!=typeof document;function ge(){if(!me)return null;try{const e=window.localStorage.getItem(ue);return"light"===e||"dark"===e||"system"===e?e:null}catch{return null}}function fe(e){return"system"===e?me&&"function"==typeof window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light":e}function be(e){if(!me)return;const t=document.documentElement;t.classList.toggle("dark","dark"===e),t.style.colorScheme=e}const ve=n`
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
    `];constructor(){super(),this.theme="system",this.resolvedTheme="light"}connectedCallback(){super.connectedCallback();const e=ge();this.applyTheme(e??"system",!1)}disconnectedCallback(){super.disconnectedCallback(),this.teardownMediaListener()}applyTheme(e,t){this.theme=e;const r=fe(e);this.resolvedTheme=r,be(r),t&&function(e){if(me)try{window.localStorage.setItem(ue,e)}catch{}}(e),this.syncMediaListener(e),this.dispatchEvent(new CustomEvent("theme-change",{detail:{theme:e,resolvedTheme:r},bubbles:!0,composed:!0}))}syncMediaListener(e){"system"===e&&"undefined"!=typeof window&&window.matchMedia?this.mql||(this.mql=window.matchMedia("(prefers-color-scheme: dark)"),this.mql.addEventListener("change",this.onSystemChange)):this.teardownMediaListener()}teardownMediaListener(){this.mql&&(this.mql.removeEventListener("change",this.onSystemChange),this.mql=null)}onClick=()=>{this.applyTheme(function(e){switch(e){case"light":return"dark";case"dark":return"system";default:return"light"}}(this.theme),!0)};render(){const e="dark"===this.theme?ye:"light"===this.theme?we:$e,t="dark"===this.theme?"Dark":"light"===this.theme?"Light":"System";return B`
      <button
        part="button"
        type="button"
        @click=${this.onClick}
        aria-label=${`${t}: change colour theme`}
        title=${`Theme: ${t}`}
      >
        ${r=e,pe(r)}
        <span part="label" class="label">${t}</span>
      </button>
    `;var r}willUpdate(e){if(e.has("theme")&&this.hasUpdated){const e=fe(this.theme);e!==this.resolvedTheme&&(this.resolvedTheme=e,be(e)),this.syncMediaListener(this.theme)}}}function Ee(e){const t=e.trim().split(/\s+/).filter(Boolean);return 0===t.length?"?":1===t.length?t[0].slice(0,2).toUpperCase():(t[0][0]+t[t.length-1][0]).toUpperCase()}"undefined"==typeof customElements||customElements.get("jeswr-theme-toggle")||customElements.define("jeswr-theme-toggle",xe);class ke extends le{static properties={webId:{type:String,attribute:"webid",reflect:!0},name:{type:String,reflect:!0},avatarUrl:{type:String,attribute:"avatar-url",reflect:!0},_open:{state:!0}};onDocPointer=e=>{e.composedPath().includes(this)||(this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0))};static styles=[ve,n`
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
    `];constructor(){super(),this.webId=null,this.name=null,this.avatarUrl=null,this._open=!1}disconnectedCallback(){super.disconnectedCallback(),this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0)}toggle=()=>{this._open=!this._open,this._open?document.addEventListener("pointerdown",this.onDocPointer,!0):document.removeEventListener("pointerdown",this.onDocPointer,!0)};signOut=()=>{this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0),this.dispatchEvent(new CustomEvent("sign-out",{bubbles:!0,composed:!0}))};onKeyDown=e=>{"Escape"===e.key&&this._open&&(this.renderRoot.querySelector(".trigger")?.focus(),this._open=!1,document.removeEventListener("pointerdown",this.onDocPointer,!0))};render(){const e=this.name||this.webId||"Account",t=Boolean(this.name||this.webId);return B`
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
          ${this.avatarUrl?B`<img src=${this.avatarUrl} alt="" />`:t?(r=e,Ee(r)):"?"}
        </span>
        <span part="trigger-name" class="trigger-name">${this.name||"Signed in"}</span>
      </button>
      ${this._open?B`
              <div part="menu" class="menu" role="menu" @keydown=${this.onKeyDown}>
                <div part="identity" class="identity">
                  <span class="identity-name">${e}</span>
                  ${this.webId?B`<span part="webid" class="identity-webid">${this.webId}</span>`:V}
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
            `:V}
    `;var r}}"undefined"==typeof customElements||customElements.get("jeswr-account-menu")||customElements.define("jeswr-account-menu",ke);const Ae=[{value:"bug",label:"Bug",emoji:"🐛",titlePrefix:"[Bug]"},{value:"feedback",label:"Feedback",emoji:"💡",titlePrefix:"[Feedback]"},{value:"help",label:"Help",emoji:"❓",titlePrefix:"[Help]"}];class Se extends le{static properties={repo:{type:String,reflect:!0},appName:{type:String,attribute:"app-name",reflect:!0},appVersion:{type:String,attribute:"app-version",reflect:!0},webId:{type:String,attribute:"webid",reflect:!0},label:{type:String,reflect:!0},submit:{attribute:!1},_open:{state:!0},_category:{state:!0},_description:{state:!0},_includeWebId:{state:!0},_phase:{state:!0},_result:{state:!0},_errorMessage:{state:!0}};#e=0;previouslyFocused=null;static styles=[ve,n`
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
    `];constructor(){super(),this.repo="",this.appName="",this.appVersion=null,this.webId=null,this.label="Feedback",this._open=!1,this._category="bug",this._description="",this._includeWebId=!1,this._phase="idle",this._result=null,this._errorMessage=null}disconnectedCallback(){super.disconnectedCallback(),this.previouslyFocused=null,this._open=!1,++this.#e,document.removeEventListener("keydown",this.onKeyDown,!0)}openDialog=()=>{++this.#e,this.previouslyFocused=this.shadowRoot?.activeElement??document.activeElement,this._category="bug",this._description="",this._includeWebId=!1,this._phase="idle",this._result=null,this._errorMessage=null,this._open=!0,document.addEventListener("keydown",this.onKeyDown,!0)};closeDialog=()=>{this._open&&(++this.#e,this._open=!1,document.removeEventListener("keydown",this.onKeyDown,!0),this.previouslyFocused?.focus?.(),this.previouslyFocused=null)};updated(e){if(e.has("_open")&&this._open){const e=this.renderRoot.querySelector("textarea");e?.focus()}}onKeyDown=e=>{if(!this._open)return;if("Escape"===e.key)return void this.closeDialog();if("Tab"!==e.key)return;const t=this.renderRoot.querySelector(".dialog");if(!t)return;const r=this.tabbable(t);if(0===r.length)return e.preventDefault(),void t.focus();const i=r[0],s=r[r.length-1],n=this.renderRoot.activeElement;e.shiftKey?n!==i&&n&&t.contains(n)||(e.preventDefault(),s.focus()):n!==s&&n&&t.contains(n)||(e.preventDefault(),i.focus())};tabbable(e){const t=Array.from(e.querySelectorAll('a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')),r=new Map;for(const e of t)e instanceof HTMLInputElement&&"radio"===e.type&&e.name&&(void 0===r.get(e.name)||e.checked)&&r.set(e.name,e);return t.filter(e=>!(e instanceof HTMLInputElement&&"radio"===e.type&&e.name)||r.get(e.name)===e)}buildPayload(){const e={appName:this.appName,appVersion:this.appVersion??void 0,pageUrl:"undefined"!=typeof location?location.href:void 0,userAgent:"undefined"!=typeof navigator?navigator.userAgent:void 0,webId:this._includeWebId&&this.webId?this.webId:void 0},t=function(e,t){const r=Ae.find(t=>t.value===e)??Ae[0],i=t.split("\n").map(e=>e.trim()).find(Boolean)??"",s=i.length>80?`${i.slice(0,79)}…`:i;return s?`${r.titlePrefix} ${s}`:r.titlePrefix}(this._category,this._description),r=function(e,t){const r=[];r.push(e.trim()),r.push(""),r.push("---");const i=t.appVersion?` ${t.appVersion}`:"";return r.push(`App: ${t.appName}${i}`),t.pageUrl&&r.push(`Page: ${t.pageUrl}`),t.userAgent&&r.push(`UA: ${t.userAgent}`),t.webId&&r.push(`Reporter WebID: ${t.webId}`),r.join("\n")}(this._description,e);return{repo:this.repo,category:this._category,title:t,body:r,labels:(i=this._category,["user-feedback",i]),description:this._description,diagnostics:e};var i}handleSubmit=async e=>{if(e.preventDefault(),!this._description.trim())return;const t=this.#e,r=this.buildPayload();if(this.dispatchEvent(new CustomEvent("feedback-submit",{detail:r,bubbles:!0,composed:!0})),this.submit){this._phase="submitting",this._errorMessage=null;try{const e=await this.submit(r);if(t!==this.#e)return;this._result=e,this._phase="success"}catch(e){if(t!==this.#e)return;this._errorMessage=e instanceof Error?e.message:"Could not submit feedback.",this._phase="error"}return}let i;try{i=function(e){const{repo:t,title:r,body:i,labels:s}=e;if(!function(e){if("string"!=typeof e)return!1;if(!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/.test(e))return!1;const t=e.slice(e.indexOf("/")+1);return"."!==t&&".."!==t}(t))throw new Error(`Invalid GitHub repo "${t}" — expected "owner/repo" (alphanumerics, ., _, -).`);const n=new URLSearchParams;return n.set("title",r),n.set("body",i),s.length>0&&n.set("labels",s.join(",")),`https://github.com/${t}/issues/new?${n.toString()}`}({repo:r.repo,title:r.title,body:r.body,labels:r.labels})}catch(e){return this._errorMessage=e instanceof Error?e.message:"Could not build the issue link.",void(this._phase="error")}"undefined"!=typeof window&&window.open(i,"_blank","noopener,noreferrer"),this.closeDialog()};renderSuccessBody(e){return B`
      <div style="margin-top:0.75rem; display:flex; flex-direction:column; gap:0.75rem; font-size:0.875rem;">
        <p style="margin:0;">
          Thanks — tracked as
          <a href=${e.url} target="_blank" rel="noopener noreferrer">#${e.number}</a>.
        </p>
        <div class="actions">
          <button class="btn" type="button" @click=${this.closeDialog}>Close</button>
        </div>
      </div>
    `}renderCategoryChooser(){return B`
      <fieldset>
        <legend>What is this about?</legend>
        <div class="cats">
          ${Ae.map(e=>{const t=this._category===e.value;return B`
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
    `}renderForm(e){const t="submitting"===this._phase?"Sending…":this.submit?"Send feedback":"Open issue on GitHub";return B`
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

        ${this.webId?B`
                <label class="consent">
                  <input
                    type="checkbox"
                    .checked=${this._includeWebId}
                    @change=${e=>{this._includeWebId=e.target.checked}}
                  />
                  <span>Include my WebID so the maintainer can follow up</span>
                </label>
              `:V}

        <p class="diag">
          We attach basic diagnostics: app name + version (${this.appName||"this app"}${e})
          and the current page URL.
        </p>

        ${"error"===this._phase&&this._errorMessage?B`<p class="err" role="alert">${this._errorMessage}</p>`:V}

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
    `}renderDialog(){const e=this.appVersion?` ${this.appVersion}`:"";return B`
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
    `}render(){return B`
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
      ${this._open?this.renderDialog():V}
    `}}"undefined"==typeof customElements||customElements.get("jeswr-feedback-button")||customElements.define("jeswr-feedback-button",Se);const je="undefined"!=typeof globalThis&&"function"==typeof globalThis.fetch?globalThis.fetch.bind(globalThis):void 0;class Ce extends le{static properties={controller:{attribute:!1},initialWebId:{type:String,attribute:"initial-webid"},webIdLabel:{type:String,attribute:"webid-label",reflect:!0},subtitle:{type:String,reflect:!0},addAccountLabel:{type:String,attribute:"add-account-label",reflect:!0},autoRestore:{attribute:"auto-restore",reflect:!0,converter:{fromAttribute:e=>{if(null===e)return!0;const t=e.trim().toLowerCase();return!("false"===t||"0"===t||"off"===t||"no"===t)},toAttribute:e=>e?null:"false"}},heading:{type:String},_phase:{state:!0},_webIdInput:{state:!0},_error:{state:!0},_showInput:{state:!0}};#t=je;#r=!1;#i=!1;#s=0;get fetch(){return this.controller?.authenticatedFetch??this.#n()}get publicFetch(){return this.controller?.publicFetch??this.#n()}get webId(){return this.controller?.webId??null}#n(){return this.#t?this.#t:()=>Promise.reject(new Error("No fetch available in this environment"))}static styles=[ve,n`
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
    `];constructor(){super(),this.initialWebId="",this.webIdLabel="Your WebID",this.subtitle="Sign in with your Solid identity (WebID).",this.addAccountLabel="Use a different WebID",this.autoRestore=!0,this.heading="Sign in",this._phase="idle",this._webIdInput="",this._error=null,this._showInput=!1}connectedCallback(){super.connectedCallback(),this.#i||(this._webIdInput=this.initialWebId||""),this.#o(),this.#a()}disconnectedCallback(){super.disconnectedCallback(),this.#s++,"restoring"!==this._phase&&"authenticating"!==this._phase||(this.#r=!1)}#o(){const e=this.controller;e&&(e.webId?this._phase="authenticated":"authenticated"!==this._phase&&"authenticating"!==this._phase||(this._phase="idle"))}willUpdate(e){if(e.has("initialWebId")&&!this.#i&&(this._webIdInput=this.initialWebId||""),!e.has("controller"))return;const t=e.get("controller");if(t&&t!==this.controller){const e=t.webId??null;this.#s++,this.#r=!1,this._phase="idle",this._error=null,this._showInput=!1,null!==e&&null===this.webId&&this.#l()}this.#a()}#a(){if(this.#r)return;const e=this.controller;if(!e)return;if(this.#r=!0,e.webId)return this._phase="authenticated",void this.#l();if(!this.autoRestore)return void(this._phase="idle");const t=this.#s;this._phase="restoring",this._error=null,e.restore().then(e=>{t===this.#s&&("restored"===e.outcome?(this._phase="authenticated",this.#l()):this._phase="idle")}).catch(()=>{t===this.#s&&(this._phase="idle")})}#c=async e=>{const t=this.controller;if(!t)return;const r=++this.#s;this._error=null,this._phase="authenticating";try{const i=await t.login(e);if(r!==this.#s)return;this._phase="authenticated",this.dispatchEvent(new CustomEvent("login",{detail:{webId:i.webId},bubbles:!0,composed:!0})),this.#l()}catch(e){if(r!==this.#s)return;const t=e instanceof DOMException&&"AbortError"===e.name||e instanceof Error&&/cancel/i.test(e.name+e.message);this._error=t?null:e instanceof Error?e.message:"Could not sign in. Please try again.",this._phase="idle"}};#d=e=>{e.preventDefault();const t=this._webIdInput.trim();t&&this.#c(t)};#h=async()=>{const e=this.controller;if(!e)return;const t=this.#s;let r;try{await e.logout()}catch(e){r=e}t===this.#s&&(this.#s++,null===e.webId?(this._phase="idle",this._showInput=!1,this._error=void 0===r?null:r instanceof Error?`Signed out, but couldn't fully clear stored credentials: ${r.message}`:"Signed out, but couldn't fully clear stored credentials.",this.dispatchEvent(new CustomEvent("logout",{bubbles:!0,composed:!0})),this.#l()):(this._phase="authenticated",this._error=r instanceof Error?`Could not sign out: ${r.message}`:"Could not sign out."))};#l(){const e=this.webId;this.dispatchEvent(new CustomEvent("session-change",{detail:{webId:e,loggedIn:null!==e},bubbles:!0,composed:!0}))}renderAccount(e){const t=e.displayName||e.webId;return B`
      <button
        part="account"
        class="account"
        type="button"
        ?disabled=${"authenticating"===this._phase}
        @click=${()=>{this.#c(e.webId)}}
      >
        <span part="avatar" class="avatar" aria-hidden="true">
          ${e.avatarUrl?B`<img src=${e.avatarUrl} alt="" />`:Ie(t)}
        </span>
        <span class="account-text">
          <span class="account-name">${t}</span>
          <span class="account-webid">${e.webId}</span>
        </span>
      </button>
    `}renderPrompt(){const e=this.controller?.recentAccounts()??[],t="authenticating"===this._phase,r=this._showInput||0===e.length||this._webIdInput.trim().length>0;return B`
      <h2 part="heading">${this.heading}</h2>
      <p class="subtle">${this.subtitle}</p>
      ${e.length>0?B`
              <div part="accounts" class="accounts" role="group" aria-label="Recent accounts">
                ${e.map(e=>this.renderAccount(e))}
              </div>
            `:V}
      ${e.length>0&&!r?B`
              <button
                part="add-account"
                class="linkish"
                type="button"
                ?disabled=${t}
                @click=${()=>{this._showInput=!0}}
              >
                ${this.addAccountLabel}
              </button>
            `:V}
      ${r?B`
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
            `:V}
      ${this._error?B`<p part="error" class="err" role="alert">${this._error}</p>`:V}
    `}renderAuthenticated(){const e=this.webId;return B`
      <div part="signed-in" class="signed-in">
        <h2 part="heading">Signed in</h2>
        <div class="identity">
          <span part="avatar" class="avatar" aria-hidden="true">${Ie(e??"?")}</span>
          <span class="account-text">
            <span class="account-name">Your Solid account</span>
            ${e?B`<span part="webid" class="account-webid">${e}</span>`:V}
          </span>
        </div>
        <slot></slot>
        ${this._error?B`<p part="error" class="err" role="alert">${this._error}</p>`:V}
        <button
          part="logout-button"
          class="btn secondary"
          type="button"
          @click=${()=>{this.#h()}}
        >
          Sign out
        </button>
      </div>
    `}render(){if(!this.controller)return B`
        <div part="panel" class="panel">
          <p class="subtle" part="not-configured">
            Login is not configured: set the <code>.controller</code> property
            (e.g. <code>createReactiveAuthController()</code> from
            <code>@jeswr/solid-elements/auth</code>).
          </p>
        </div>
      `;let e;return e="restoring"===this._phase?B`
        <div part="restoring" class="restoring" role="status" aria-live="polite">
          <span class="spinner" aria-hidden="true"></span>
          <span>Restoring your session…</span>
        </div>
      `:"authenticated"===this._phase?this.renderAuthenticated():this.renderPrompt(),B`<div part="panel" class="panel">${e}</div>`}}function Ie(e){const t=e.trim();if(!t)return"?";try{const e=new URL(t).hostname.replace(/^www\./,"");return((e.split(".").filter(Boolean)[0]??e).slice(0,2)||"?").toUpperCase()}catch{return Ee(t)}}"undefined"==typeof customElements||customElements.get("jeswr-login-panel")||customElements.define("jeswr-login-panel",Ce);class Me extends le{static properties={heading:{type:String,reflect:!0},description:{type:String,reflect:!0}};static styles=[ve,n`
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
    `];constructor(){super(),this.heading=null,this.description=null}render(){return B`
      <div part="wrap" class="wrap">
        <slot name="icon" class="icon"></slot>
        ${this.heading?B`<p part="title" class="title">${this.heading}</p>`:V}
        <slot name="title"></slot>
        ${this.description?B`<p part="description" class="desc">${this.description}</p>`:V}
        <slot name="description"></slot>
        <div part="action" class="action"><slot name="action"></slot></div>
      </div>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-empty-state")||customElements.define("jeswr-empty-state",Me);class Le extends le{static properties={heading:{type:String,reflect:!0},description:{type:String,reflect:!0}};static styles=[ve,n`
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
    `];constructor(){super(),this.heading=null,this.description=null}render(){return B`
      <div part="wrap" class="wrap" role="alert">
        <slot name="icon">
          <svg part="icon" class="default-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 8v4M12 16h.01" />
          </svg>
        </slot>
        ${this.heading?B`<p part="title" class="title">${this.heading}</p>`:V}
        <slot name="title"></slot>
        ${this.description?B`<p part="description" class="desc">${this.description}</p>`:V}
        <slot name="description"></slot>
        <div part="action" class="action"><slot name="action"></slot></div>
      </div>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-error-state")||customElements.define("jeswr-error-state",Le);class Pe extends le{static properties={label:{type:String,reflect:!0}};static styles=[ve,n`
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
    `];constructor(){super(),this.label=null}render(){return B`
      <span
        part="status"
        class="status"
        role="status"
        aria-live="polite"
        aria-label=${this.label??"Loading"}
      >
        <span part="spinner" class="spinner" aria-hidden="true"></span>
        ${this.label?B`<span part="label">${this.label}</span>`:V}
      </span>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-loading")||customElements.define("jeswr-loading",Pe);const Ue=new Set(["idle","saving","saved","error"]);class Te extends le{static properties={state:{type:String,reflect:!0},savingLabel:{type:String,attribute:"saving-label",reflect:!0},savedLabel:{type:String,attribute:"saved-label",reflect:!0},errorLabel:{type:String,attribute:"error-label",reflect:!0}};static styles=[ve,n`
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
    `];constructor(){super(),this.state="idle",this.savingLabel="Saving…",this.savedLabel="Saved",this.errorLabel="Error"}get safeState(){return Ue.has(this.state)?this.state:"idle"}render(){const e=this.safeState;return"idle"===e?B`<span part="status" role="status" aria-live="polite"></span>`:"saving"===e?B`
        <span part="status" class="status" role="status" aria-live="polite">
          <span part="spinner" class="spinner" aria-hidden="true"></span>
          <span part="label">${this.savingLabel}</span>
        </span>
      `:"saved"===e?B`
        <span part="status" class="status" role="status" aria-live="polite">
          <svg part="glyph" class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M20 6 9 17l-5-5" />
          </svg>
          <span part="label">${this.savedLabel}</span>
        </span>
      `:B`
      <span part="status" class="status error" role="status" aria-live="polite">
        <svg part="glyph" class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 8v4M12 16h.01" />
        </svg>
        <span part="label">${this.errorLabel}</span>
      </span>
    `}}"undefined"==typeof customElements||customElements.get("jeswr-saving-indicator")||customElements.define("jeswr-saving-indicator",Te);const De=Object.freeze([{id:"solidcommunity",name:"solidcommunity.net",issuer:"https://solidcommunity.net/",description:"Free, run by the Solid community",signUpUrl:"https://solidcommunity.net/.account/login/password/register/"},{id:"inrupt",name:"Inrupt PodSpaces",issuer:"https://login.inrupt.com/",description:"Run by Inrupt",signUpUrl:"https://start.inrupt.com/"},{id:"teamid",name:"teamid.live",issuer:"https://teamid.live/",description:"Free, quick sign-up"}].map(e=>Object.freeze(e)));function Ne(e,t){const r=e.replace(/(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu," ").replace(/\s+/g," ").trim(),i=[...r];return i.length>t?`${i.slice(0,t-1).join("").trimEnd()}…`:r}function ze(e){try{return new URL(e).host}catch{return e}}async function Re(e,t=!1,r){return await new Promise(i=>{chrome.runtime.sendMessage({type:"SOLID_SIGN_IN",address:e,account:t,...r?{next:r}:{}},e=>i(chrome.runtime.lastError?void 0:e))}).catch(()=>{})??{error:"The extension didn’t answer. Try again."}}function Oe(e,t,r=Re){const i=e.ownerDocument;e.innerHTML='\n    <h2 id="sign-in-title">Sign in</h2>\n    <p class="form-hint">Save pages, recipes and events to your own pod, an online space you\n      control.</p>\n    <p class="form-hint">New here? <a id="sign-in-new" target="_blank" rel="noopener noreferrer"></a></p>\n    <p id="sign-in-error" class="form-error" role="alert"></p>\n    <p id="sign-in-status" class="form-hint" role="status"></p>\n    <label id="sign-in-next" class="check" hidden>\n      <input type="checkbox" checked /> <span></span></label>\n    <div id="sign-in-recent" hidden>\n      <h3>Used before</h3>\n      <ul class="provider-list" aria-label="Accounts used before"></ul>\n    </div>\n    <h3 id="sign-in-providers-title">Choose your provider</h3>\n    <form id="sign-in-other" novalidate>\n      <label for="sign-in-address">Another provider, or your account address</label>\n      <div class="field-row">\n        <input id="sign-in-address" type="text" inputmode="url" autocomplete="url"\n          autocapitalize="none" spellcheck="false" maxlength="2048"\n          placeholder="solidcommunity.net" aria-describedby="sign-in-error" />\n        <button type="submit" class="primary">Sign in</button>\n      </div>\n    </form>';const s=t=>e.querySelector(`#${t}`),n=s("sign-in-address"),o=s("sign-in-error"),a=s("sign-in-status");let l=!1,c=null;const d=s("sign-in-next"),h=d.querySelector("input"),p=e=>{e.textContent&&e.scrollIntoView?.({block:"nearest"})},u=e=>{o.textContent=e,p(o),e?n.setAttribute("aria-invalid","true"):n.removeAttribute("aria-invalid")},m=async(i,s,o=!1)=>{if(l)return;l=!0,e.setAttribute("aria-busy","true"),u(""),a.textContent=`Signing in with ${s}. Finish in the window that opens.`,p(a);const m=await r(i,o,c&&(d.hidden||h.checked)?c:void 0);l=!1,e.removeAttribute("aria-busy"),a.textContent="",m.ok?(n.value="",t()):u(m.error??"We couldn’t sign you in. Try again.")};s("sign-in-providers-title").after(function(e){const t=e.createElement("ul");t.className="provider-list",t.setAttribute("aria-label","Providers");for(const r of De){const i=e.createElement("button");i.type="button",i.className="choice",i.dataset.provider=r.issuer;const s=e.createElement("span");s.className="choice-text";const n=e.createElement("strong");if(n.textContent=r.name,s.append(n),r.description){const t=e.createElement("small");t.textContent=r.description,s.append(" ",t)}i.append(s),i.addEventListener("click",()=>{return e=r.issuer,void m(e,ze(e));var e});const o=e.createElement("li");o.append(i),t.append(o)}return t}(i));const g=De.find(e=>e.signUpUrl),f=s("sign-in-new");return g?.signUpUrl&&(f.href=g.signUpUrl,f.textContent=`Get a free pod at ${g.name}`),s("sign-in-other").addEventListener("submit",e=>{e.preventDefault();const t=n.value.trim();t?m(t,ze(t)):(u("Enter your provider or account address."),n.focus())}),{setError:u,setAddress(e){e&&!n.value&&(n.value=e,s("sign-in-providers-title").before(s("sign-in-other")))},setNext(e,t){c=e,d.hidden=!e||!t,t&&(d.querySelector("span").textContent=t)},setRecent(e){const t=s("sign-in-recent");t.hidden=0===e.length;const r=e.slice(0,3).map(({webId:e,name:t})=>({webId:e,name:Ne(t??"",60)}));t.querySelector("ul").replaceChildren(...r.map(e=>{const t=i.createElement("button");t.type="button",t.className="choice";const s=i.createElement("span");s.className="choice-text";const n=i.createElement("strong"),o=i.createElement("small");o.textContent=(e=>r.filter(t=>t.name.toLowerCase()===e.toLowerCase()).length>1)(e.name)?e.webId:ze(e.webId),n.textContent=e.name||o.textContent,s.append(n),e.name&&s.append(" ",o),t.append(s),t.addEventListener("click",()=>{m(e.webId,e.name||ze(e.webId),!0)});const a=i.createElement("li");return a.append(t),a}))}}}TypeError,Error;const He=e=>document.getElementById(e);!async function(){be(fe(ge()??"system"));const e=new URLSearchParams(window.location.search).get("loginId")??"";let t=!1;const r=r=>{if(t)return Promise.resolve();t=!0;const i={type:"SOLID_LOGIN_DECISION",loginId:e,approved:r};return chrome.runtime.sendMessage(i).catch(()=>{})};He("cancel").addEventListener("click",()=>{r(!1).finally(()=>window.close())}),window.addEventListener("pagehide",()=>{r(!1)});const i=await chrome.runtime.sendMessage({type:"SOLID_GET_PENDING_LOGIN",loginId:e}).catch(()=>null);if(!i)return void(He("request-error").textContent="This request has expired. Go back to the site and try again.");He("origin").textContent=i.origin;const s=Oe(He("login-form"),()=>{r(!0).finally(()=>window.close())});He("login-form").hidden=!1,s.setRecent((await new Promise(e=>chrome.runtime.sendMessage({type:"SOLID_GET_STATE"},e)))?.recentAccounts??[])}()})();
//# sourceMappingURL=sign-in.js.map