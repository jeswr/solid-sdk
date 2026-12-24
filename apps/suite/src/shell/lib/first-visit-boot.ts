// AUTHORED-BY Claude Opus 5.6
import { ACCOUNTS_KEY } from "./storage-keys";

/**
 * Someone who has never signed in on this device goes from `/` straight to the welcome page.
 * The root layout runs this before any other script: on a slow line the start page needs seconds
 * of scripts only to find out the same. Anyone with a stored account list, even an empty one, is
 * left to the start page, which waits for their session. A constant, so its hash in the script
 * policy keeps matching.
 */
export const FIRST_VISIT_BOOT_SCRIPT = `(function(){try{if(location.pathname==="/"&&localStorage.getItem(${JSON.stringify(ACCOUNTS_KEY)})===null)location.replace("/welcome")}catch(e){}})()`;
