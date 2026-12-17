#!/usr/bin/env node
// Synthetic native rendering only. No session files, tools or network calls.
import { performance } from 'node:perf_hooks';
import { core, loadSharedSource, themeModule } from '../tests/test-runtime.mjs';
const { renderFinalReply } = await loadSharedSource('./work-strip-view.ts');
const { clearDisplayLineCache } = await loadSharedSource('./display-card.ts');
const { DisplayLineCache } = await loadSharedSource('./display-line-cache.ts');
const nativeGet = DisplayLineCache.prototype.get;
let lineCacheMisses = 0;
DisplayLineCache.prototype.get = function(key, render) {
  return nativeGet.call(this, key, () => { lineCacheMisses++; return render(); });
};
const message = text => ({ role: 'assistant', content: [{ type: 'text', text }], stopReason: 'stop' });
function measure(operation, count) {
  const times = [];
  for (let i = 0; i < count; i++) { const start = performance.now(); operation(); times.push(performance.now() - start); }
  times.sort((a, b) => a - b);
  return { p50Ms: times[Math.floor(count / 2)], maxMs: times.at(-1) };
}
const results = [];
for (const newlines of [312, 1832]) {
  clearDisplayLineCache();
  const text = Array.from({ length: newlines + 1 }, (_, i) => `${i}: **检查产品和测试结果** Sample ${i} \`ANSI code ${i}\` ${'stable text '.repeat(11)}  `).join('\n');
  const row = new core.AssistantMessageComponent(message(text), true);
  const paint = () => renderFinalReply(row, 206, themeModule.theme);
  const cold = measure(paint, 1);
  const rendered = paint().length;
  lineCacheMisses = 0;
  const warm = measure(paint, 20);
  const warmLineCacheMisses = lineCacheMisses;
  row.render(206);
  const nativeWarm = measure(() => row.render(206), 20);
  const resize = measure(() => { renderFinalReply(row, 205, themeModule.theme); paint(); }, 4);
  results.push({ newlines, rendered, cold, warm, warmLineCacheMisses, nativeWarm, resizePair: resize });
}
DisplayLineCache.prototype.get = nativeGet;
clearDisplayLineCache();
console.log(JSON.stringify({ version: core.VERSION, width: 206, results, limits: 'Synchronous synthetic layout only; excludes terminal painting, transport, real-session input/selection and Prompt Jump. Resize alternates 205 and 206 columns.' }, null, 2));
