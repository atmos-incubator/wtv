import { installPageApi } from '../lib/api/page';
import { BUNDLED_MATCHES } from '../lib/sites/bundled';

/**
 * `window.wtv` (MAIN world). Registered at runtime (lib/injection.ts) for API sites only
 * (lib/api/sites.ts), top frame, before the page's own scripts run.
 *
 * `matches` isn't used for registration; see media-hook.content.ts.
 */
export default defineContentScript({
  registration: 'runtime',
  matches: BUNDLED_MATCHES,
  world: 'MAIN',
  runAt: 'document_start',
  noScriptStartedPostMessage: true,
  main() {
    installPageApi();
  },
});
