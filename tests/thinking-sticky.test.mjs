import assert from 'node:assert/strict';
import { loadSource, core, tui, themeModule, stripAnsi } from './test-runtime.mjs';
const { ToolPane } = await loadSource('./modern-tool-pane.ts');
const { ModernThinkingGroups } = await loadSource('./modern-thinking.ts');
const plain = rows => rows.map(stripAnsi);
const actions = [0, 1, 2].map(index => ({
  id: String(index), label: `Round-${index + 1}`, sections: () => [{ text: Array.from({ length: 9 }, (_, row) => `body-${index + 1}-${row}`).join('\n') }],
}));
const make = (height = 8, sticky = true) => {
  const pane = new ToolPane(actions, 'Thinking · 3 rounds', () => height);
  pane.stickyActionHeaders = sticky;
  pane.open = true; pane.expandByDefault = true; pane.itemName = 'round';
  return pane;
};
const heading = rows => rows[1].match(/\d\. Round-\d/)?.[0];
const mouse = (pane, y, type = 'click', delta = 1) => pane.handleMouse({ type, button: type === 'click' ? 'left' : 'none', x: 1, y, wheelDelta: delta, shift: false, alt: false, ctrl: false });

// The sticky header consumes its own viewport row; source body rows are never overwritten.
const pane = make();
const seen = new Set();
for (let offset = 0; offset <= 29; offset++) {
  pane.offset = offset;
  const rows = plain(pane.render(60));
  rows.forEach(row => { for (const body of row.matchAll(/body-\d-\d/g)) seen.add(body[0]); });
  const expected = Math.floor(pane.offset / 10) + 1;
  assert.equal(heading(rows), `${expected}. Round-${expected}`, `current round stays above its body at offset ${offset}`);
  assert.equal(rows.filter(row => row.includes(`. Round-${expected}`)).length, 1, 'a natural header and its sticky copy never appear together');
  assert.ok(rows.length <= 8);
}
assert.equal(seen.size, 27, 'every original body row remains reachable through natural scrolling');
for (const offset of [21, 20, 19, 11, 10, 9, 1, 0]) {
  pane.offset = offset;
  assert.equal(heading(plain(pane.render(60))), `${Math.floor(offset / 10) + 1}. Round-${Math.floor(offset / 10) + 1}`, 'scrolling back restores the owning header at the same boundary');
}

// Source positions and display positions diverge once the sticky row is inserted.
pane.offset = 7;
let rows = plain(pane.render(60));
const siblingY = rows.findIndex(row => row.includes('2. Round-2'));
assert.ok(siblingY > 1, 'a visible sibling follows the sticky first header');
assert.equal(mouse(pane, siblingY).handled, true);
rows = plain(pane.render(60));
assert.ok(rows.some(row => row.includes('▸ 2. Round-2')), 'clicking the visible sibling collapses that sibling');
for (let step = 0; step < 15; step++) { mouse(pane, 1, 'wheel', -1); rows = plain(pane.render(60)); }
assert.ok(rows.some(row => row.includes('body-1-0')), 'wheel up after a sibling toggle still reaches the earlier body');
assert.ok(rows.some(row => row.includes('▾ 1. Round-1')), 'the sticky owner remains expanded');
pane.offset = 3; rows = plain(pane.render(60));
assert.equal(mouse(pane, 1).handled, true);
rows = plain(pane.render(60));
assert.ok(rows.some(row => row.includes('▸ 1. Round-1')), 'clicking the sticky header collapses its owner');
assert.equal(mouse(pane, 1, 'wheel', 1).handled, true);
assert.equal(pane.focused, false, 'wheel inspection does not take keyboard focus');

const natural = make(); natural.focused = true;
natural.render(60);
for (let step = 0; step < 11; step++) { natural.handle('\x1b[B'); natural.render(60); }
assert.equal(natural.selected, 1, 'keyboard selection follows the round that owns the viewport top');
assert.match(plain(natural.render(60))[1], /› ▾ 2\. Round-2/);
natural.handle('\r');
assert.match(plain(natural.render(60))[1], /▸ 2\. Round-2/, 'Enter toggles the visible round');
assert.equal(natural.selected, 1, 'Enter keeps its targeted round visible, like a mouse toggle');
natural.select(0);
assert.match(plain(natural.render(60))[1], /▾ 1\. Round-1/, 'Enter on round 2 leaves round 1 expanded');

const ending = make(); ending.render(60);
for (let step = 0; step < 40; step++) { mouse(ending, 1, 'wheel', 1); ending.render(60); }
const lastOffset = ending.offset, finalRows = plain(ending.render(60));
assert.match(finalRows.join('\n'), /body-3-8/, 'the final original row remains visible at the end');
for (let paint = 0; paint < 5; paint++) {
  assert.deepEqual(plain(ending.render(60)), finalRows, 'end clamping never oscillates between sticky and natural headers');
  assert.equal(ending.offset, lastOffset);
}
mouse(ending, 1); ending.render(60);
for (let step = 0; step < 30; step++) { mouse(ending, 1, 'wheel', -1); ending.render(60); }
assert.match(plain(ending.render(60)).join('\n'), /body-1-0/, 'wheel up after a sticky round 3 toggle reaches round 1');

// Opt-in leaves ordinary tool panes unchanged.
const ordinary = make(8, false); ordinary.render(60); ordinary.offset = 1;
assert.match(plain(ordinary.render(60))[1], /body-1-0/);
assert.doesNotMatch(plain(ordinary.render(60))[1], /Round-1/);

for (const height of [1, 2, 3, 4, 8, 12]) for (const width of [1, 2, 3, 8, 24, 60]) {
  const small = make(height); small.render(width); small.offset = 1;
  const rows = small.render(width);
  assert.ok(rows.length <= Math.max(4, height), `thinking stays within its minimum usable viewport at height ${height}`);
  for (const row of rows) assert.ok(tui.visibleWidth(row) <= width);
}

let visits = 0;
const lazy = new ToolPane([0, 1].map(index => ({ id: String(index), label: `Lazy-${index}`, rows: function* () { for (let row = 0; row < 1000000; row++) { visits++; yield `lazy-${index}-${row}`; } }, sections: () => [] })), 'Thinking', () => 8);
lazy.stickyActionHeaders = true; lazy.open = true; lazy.expandByDefault = true;
lazy.render(60); assert.ok(visits <= 9, 'first paint visits only one viewport and lookahead');
const firstVisits = visits;
for (let i = 0; i < 20; i++) lazy.render(60);
assert.equal(visits, firstVisits, 'stable sticky paints reuse visited rows');
lazy.offset = 10000000; lazy.render(60);
assert.ok(visits - firstVisits <= 9, 'large seeks remain bounded to one further viewport');
lazy.select(1); assert.match(plain(lazy.render(60)).join('\n'), /lazy-1-0/);
assert.ok(visits <= firstVisits + 18, 'selecting a later round does not scan its predecessor');

// Actual native assistant shapes exercise the Thinking-only opt-in and inspection inputs.
const groups = new ModernThinkingGroups(() => true, () => themeModule.theme, () => {});
const messages = [1, 2].map(index => ({ role: 'assistant', content: [{ type: 'thinking', thinking: `# Native-${index}\n` + Array.from({ length: 15 }, (_, row) => `native-${index}-${row}`).join('\n') }], stopReason: 'toolUse' }));
messages.forEach(message => groups.observe('end', message));
const cards = messages.map(message => new core.AssistantMessageComponent(message, true, themeModule.getMarkdownTheme()));
cards.forEach((card, index) => groups.associate(card, messages[index]));
groups.inspectionChoices()[0].focus();
assert.match(plain(groups.render(cards[1], 70))[2], /1\. Native-1/);
assert.equal(groups.input('\x1b[B'), true);
assert.match(plain(groups.render(cards[1], 70))[2], /1\. Native-1/, 'native keyboard scrolling retains its round heading');
assert.equal(groups.input('\x1b[C'), true);
assert.match(plain(groups.render(cards[1], 70)).join('\n'), /2\. Native-2/);
assert.equal(groups.input('\x1b[H'), true);
assert.match(plain(groups.render(cards[1], 70)).join('\n'), /1\. Native-1/);
assert.equal(groups.input('\x1b'), true);
assert.equal(groups.input('\x1b[B'), false, 'Escape returns scrolling to the native editor');
console.log('Thinking sticky round headers: boundaries, complete content, hit testing, native input, ordinary panes, small screens, and lazy bounds passed');
