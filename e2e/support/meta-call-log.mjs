import { join } from 'node:path';
import { tmpdir } from 'node:os';

// The app server and the test are separate processes. The server's Meta double
// leaves the calls it received here so the test can play the customer's phone.
export const META_CALL_LOG = join(tmpdir(), 'wacrm-e2e-meta-calls.jsonl');
