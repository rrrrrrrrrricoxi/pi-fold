import assert from 'node:assert/strict';
import { core, loadSharedSource, themeModule, tui } from './test-runtime.mjs';

const { clearDisplayLineCache, finalReplyBackground, fillBackground } = await loadSharedSource('./display-card.ts');
const { renderFinalReply } = await loadSharedSource('./work-strip-view.ts');
let color = 42;
const theme = { bg: (_token, text) => `\x1b[${color}m${text}\x1b[49m` };
const source = ['检查 🧪 e\u0301', '\x1b[1mBold\x1b[0m and \x1b[48;5;49mcolor\x1b[49m', 'overflow'.repeat(20), '\x1b_Ga=T;AAAA\x1b\\'];
for (const width of [1, 7, 80]) for (const top of [false, true]) for (const bottom of [false, true]) {
  const actual = finalReplyBackground(source, width, theme, top, bottom);
  const expected = source.map(line => line.includes('\x1b_G') ? line : fillBackground(line, Math.max(width, tui.visibleWidth(line)), theme, 'toolPendingBg'));
  if (top) expected.unshift(fillBackground('', width, theme, 'toolPendingBg'));
  if (bottom) expected.push(fillBackground('', width, theme, 'toolPendingBg'));
  assert.deepEqual(actual, expected, 'cached projection retains the existing surface bytes');
  assert.equal(finalReplyBackground(source, width, theme, top, bottom), actual, 'unchanged native lines retain painted array identity');
}
const before = finalReplyBackground(source, 80, theme, true, true);
color = 44;
assert.notDeepEqual(finalReplyBackground(source, 80, theme, true, true), before, 'theme mutation changes painted bytes');
const current = finalReplyBackground(source, 80, theme, true, true);
clearDisplayLineCache();
assert.notEqual(finalReplyBackground(source, 80, theme, true, true), current, 'the existing lifecycle clear releases reply surfaces');

// At most 1024 surfaces and 8 MiB of charged source/output text are retained.
const paint = source => finalReplyBackground(source, 206, theme, true, true);
clearDisplayLineCache();
const oldest = paint(source);
for (let i = 0; i < 1024; i++) paint([String(i)]);
assert.notEqual(paint(source), oldest, 'entry count eviction is bounded');
clearDisplayLineCache();
const image = length => ['\x1b_G' + 'x'.repeat(length)];
const large = image(1_000_000), largeSaved = paint(large);
paint(image(1_200_000));
assert.notEqual(paint(large), largeSaved, 'byte budget evicts old surfaces before the entry bound');
const oversized = image(2_200_000);
assert.notEqual(paint(oversized), paint(oversized), 'an oversized surface bypasses retention');

// More than 2 MiB of final rows previously cycled the shared per-line cache.
// Pi 1.3 Container builds a fresh array on every render. Require identity only
// when the unmodified host can retain the parent layout across redraws.
clearDisplayLineCache();
const text = Array.from({ length: 1832 }, (_, i) => `${i}: **检查结果** \`sample ${i}\` ${'stable text '.repeat(11)}  `).join('\n');
const message = text => ({ role: 'assistant', content: [{ type: 'text', text }], stopReason: 'stop' });
const nativeRow = new core.AssistantMessageComponent(message('Native layout probe'), true);
const retainsLayout = nativeRow.render(206) === nativeRow.render(206);
function checkRedraw(row, expected) {
  const next = renderFinalReply(row, 206, themeModule.theme);
  assert.deepEqual(next, expected);
  if (retainsLayout) assert.ok(next === expected, 'reuse the native parent result on caching hosts');
}
const row = new core.AssistantMessageComponent(message(text), true);
const first = renderFinalReply(row, 206, themeModule.theme);
checkRedraw(row, first);
renderFinalReply(row, 100, themeModule.theme);
assert.deepEqual(renderFinalReply(row, 206, themeModule.theme), first, 'resize retains the original wrapping and output');
row.invalidate();
const invalidated = renderFinalReply(row, 206, themeModule.theme);
assert.notEqual(invalidated, first, 'native invalidation replaces the projected array');
assert.deepEqual(invalidated, first);
row.updateContent(message('Updated response'), true);
const updated = renderFinalReply(row, 206, themeModule.theme);
assert.notDeepEqual(updated, first, 'text updates do not reuse stale content');
checkRedraw(row, updated);
console.log('Final reply cache: stable layout, exact bytes, Unicode, overflow, images, themes, resize, invalidation, text updates, lifecycle and bounded retention passed');
