/**
 * Bun 1.4 only discovers files whose names contain `.test`/`.spec`, so the frozen
 * `test/e2e.ts` path is not a test candidate on its own. This trampoline makes both
 * `bun test ./test/e2e.ts` and `bun test test/e2e.ts` run the same suite.
 */
import "./e2e";
