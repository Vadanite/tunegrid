// Web Worker that places the puzzle, so the side panel stays responsive while it runs (F5; see src/generateJob.ts).
// Built by WXT as a standalone script (/generate-worker.js) that the side panel starts with `new Worker(...)`; it never runs in a page.
import { runGenerate, type GenerateRequest } from '../src/generateJob';

export default defineUnlistedScript(() => {
  self.onmessage = (e: MessageEvent<GenerateRequest>) => {
    (self as unknown as { postMessage(m: unknown): void }).postMessage(runGenerate(e.data));
  };
});
