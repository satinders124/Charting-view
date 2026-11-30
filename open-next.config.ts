import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// OpenNext adapter configuration (https://opennext.js.org/cloudflare).
// No Cloudflare bindings are used by this app: the Polygon proxy keeps its cache and
// rate governor in isolate memory, so no KV/R2 incremental cache is configured.
export default defineCloudflareConfig();
