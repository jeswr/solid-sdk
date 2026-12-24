// AUTHORED-BY Claude Opus 5.6
/**
 * The Suite's calendar repository names its session type through the Suite's own path alias.
 * Only `PodSession["mode"]` is used, and only as a type, so the alias is declared here instead
 * of pulling the Suite's session shell into this project's type check.
 */
declare module '@/lib/session/pod-session' {
  export interface PodSession {
    readonly mode: 'demo' | 'solid';
  }
}
