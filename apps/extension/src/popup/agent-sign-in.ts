// AUTHORED-BY Claude Opus 5.6
/** Second module of the popup in the build with agent sign-in (webpack.config.cjs). */
import { mountAgentSignIn } from './agent-sign-in-view';

mountAgentSignIn(document.getElementById('agent-sign-in') as HTMLElement);
