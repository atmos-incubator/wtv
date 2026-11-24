import { installRelay } from '../lib/api/relay';
import { BUNDLED_MATCHES } from '../lib/sites/bundled';

/**
 * The page API's relay (isolated world): `window.wtv` calls → the background. Registered
 * at runtime (lib/injection.ts) for API sites only, top frame.
 *
 * `matches` isn't used for registration; see media-hook.content.ts.
 */
export default defineContentScript({
  registration: 'runtime',
  matches: BUNDLED_MATCHES,
  runAt: 'document_start',
  noScriptStartedPostMessage: true,
  main() {
    installRelay();
  },
});
