// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { ACCOUNTS_KEY } from "./storage-keys";

/**
 * Someone who has never signed in on this device goes from `/` straight to the welcome page.
 * The root layout runs this before any other script: on a slow line the start page needs seconds
 * of scripts only to find out the same. Anyone with a stored account list, even an empty one, is
 * left to the start page, which waits for their session. A constant, so its hash in the script
 * policy keeps matching.
 */
export const FIRST_VISIT_BOOT_SCRIPT = `(function(){try{if(location.pathname==="/"&&localStorage.getItem(${JSON.stringify(ACCOUNTS_KEY)})===null)location.replace("/welcome")}catch(e){}})()`;

// Only the web routes behind SessionGuard. /share handles an unsigned visit itself. Keep
// unrecognised pages and public invitations out of this list, even when accounts are empty.
const apps = [
  "agent",
  "ask",
  "bookmarks",
  "calendar",
  "chat",
  "connect",
  "contacts",
  "docs",
  "drive",
  "events",
  "forms",
  "health",
  "home",
  "insights",
  "journal",
  "mail",
  "media",
  "money",
  "music",
  "notes",
  "notifications",
  "onboarding",
  "permissions",
  "photos",
  "places",
  "publish",
  "recipes",
  "search",
  "settings",
  "shared",
  "sheets",
  "slides",
  "tasks",
  "trips",
  "wallet",
  "whiteboard",
];

/**
 * Avoid fetching an entire app to find out we need the sign-in screen. Unreadable or
 * remembered accounts stay with the normal guard. Never copy a fragment into a request.
 * Sign-in still restores sessions and validates the return address before navigating.
 */
export const APP_VISIT_BOOT_SCRIPT = `(function(){try{
var p=location.pathname,q=location.search;
if(location.hash||!/^\\/(${apps.join("|")})(\\/|$)/.test(p)||/^\\/(forms\\/f|events\\/view|media\\/shared|recipes\\/view)\\/?$/.test(p))return;
var params=new URLSearchParams(q);
if(params.has("code")||params.has("state")||params.has("error"))return;
var value=localStorage.getItem(${JSON.stringify(ACCOUNTS_KEY)});
if(value!==null){
var a=JSON.parse(value);
if(!Array.isArray(a.accounts)||a.accounts.length||a.activeId!==null)return;
}
location.replace("/signin?next="+encodeURIComponent(p+q))
}catch(e){}})()`;
