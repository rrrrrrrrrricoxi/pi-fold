import assert from 'node:assert/strict';
import { loadSource, loadAgent, stripAnsi } from './test-runtime.mjs';
const { registerModernTools, toolStatus, isNativeSubagent } = await loadSource('./modern-tools.ts');
const { compactSubagent } = await loadSource('./modern-subagents.ts');
const { acquireSubagentProjection } = await loadSource('./modern-subagent-groups.ts');
const { keepWorkRowVisible } = await loadSource('./work-strip.ts');
const { recordedValues } = await loadSource('./modern-tool-content.ts');
const { ToolExecutionComponent } = await loadAgent('modes/interactive/components/tool-execution.js');
const hooks = new Map(), bus = new Map(); let resolver, history = [];
const pi = {
  registerToolRenderer(fn) { resolver = fn; },
  on(name, fn) { const list = hooks.get(name) || []; list.push(fn); hooks.set(name, list); return () => {}; },
  events: { on(name, fn) { bus.set(name, fn); return () => {}; }, emit(name, value) { bus.get(name)?.(value); } },
};
const dispose = registerModernTools(pi, { isEnabled: () => true, onChange: () => () => {} }, { subagents: false });
const ctx = { hasUI: false, sessionManager: { getBranch: () => history } };
const event = (name, value = {}) => { for (const fn of hooks.get(name) || []) fn(value, ctx); };
const reset = () => { history = []; event('session_start'); };
const make = (name, id, args = {}) => {
  const component = new ToolExecutionComponent(name, id, args, { showImages: false, outputPad: 0 }, resolver(name, () => undefined), { requestRender() {} }, '/synthetic-contracts');
  component.setArgsComplete(); return component;
};
const done = (name, id, result = { content: [{ type: 'text', text: 'Recorded output' }], details: {} }) => {
  const component = make(name, id);
  event('tool_execution_end', { toolCallId: id, toolName: name, result });
  component.updateResult(result); return component;
};
const owner = component => component.callRendererComponent.owner;
const paint = component => stripAnsi(component.render(120).join('\n'));
let failures = 0;
const check = (name, run) => { try { run(); } catch (error) { failures++; console.error(`${name}: ${error.message}`); } };
try {
  check('subagent provider identity', () => {
    for (const name of ['subagent', 'subagents', 'subagent_launch', 'subagent_command', 'subagent_supervisor', 'subagent_supervision', 'subagents_enable', 'subagent_message', 'contact_supervisor']) assert.equal(compactSubagent(name), true, `${name} keeps its producer or historical contract`);
    for (const name of ['fleet_status', 'mcp__fleet_status']) assert.equal(isNativeSubagent(name), true, `${name} keeps its explicit historical alias`);
    for (const suffix of ['subagent', 'subagents', 'subagent_supervisor', 'contact_supervisor', 'fleet_status']) {
      const name = `mcp__unrelated_provider__${suffix}`;
      assert.equal(compactSubagent(name), false, `${name} must not inherit the native payload contract`);
      assert.equal(isNativeSubagent(name), false);
      reset(); const component = done(name, `ordinary-${suffix}`);
      assert.ok(owner(component).group, 'unrelated provider results retain ordinary inspectable grouping');
    }
  });
  check('tools canceled and committed switch', () => {
    reset(); const component = done('read', 'cancelled-switch');
    const before = paint(component), group = owner(component).group;
    event('session_before_switch', { reason: 'resume' });
    component.invalidate();
    assert.equal(paint(component), before, 'a canceled switch keeps the current compact surface');
    assert.equal(owner(component).group, group, 'a canceled switch retains the current projection identity');
    event('session_shutdown', { reason: 'resume' });
    component.invalidate();
    assert.doesNotMatch(paint(component), /▸ read/, 'committed shutdown retires the outgoing projection');
  });
  check('subagent projection canceled and committed switch', () => {
    reset(); const shared = acquireSubagentProjection(pi);
    try {
      const calls = ['projection-a', 'projection-b'].map(id => ({ type: 'toolCall', id, name: 'subagent', arguments: { action: 'status' } }));
      history = [{ type: 'message', message: { role: 'assistant', content: calls } }, ...calls.map(call => ({ type: 'message', message: { role: 'toolResult', toolCallId: call.id, toolName: call.name, content: [{ type: 'text', text: 'Recorded status' }] } }))];
      event('session_start');
      const view = shared.projection.viewTool(calls[0].id);
      assert.ok(view);
      event('session_before_switch', { reason: 'resume' });
      assert.equal(shared.projection.viewTool(calls[0].id)?.pane, view.pane, 'cancellation keeps the shared subagent projection');
      event('session_shutdown', { reason: 'resume' });
      assert.equal(shared.projection.viewTool(calls[0].id), undefined, 'committed shutdown clears the outgoing shared projection');
    } finally { shared.release(); }
  });
  for (const stopReason of ['error', 'aborted', 'length']) check(`${stopReason} boundary`, () => {
    reset(); const before = done('read', `before-${stopReason}`);
    event('message_end', { message: { role: 'assistant', content: [], stopReason } });
    const after = done('read', `after-${stopReason}`);
    assert.notEqual(owner(before).group, owner(after).group, 'a visible terminal diagnostic separates completed action groups');
  });
  check('thinking keeps grouping', () => {
    reset(); const before = done('read', 'before-thinking');
    event('message_end', { message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'Recorded reasoning' }], stopReason: 'toolUse' } });
    const after = done('read', 'after-thinking');
    assert.equal(owner(before).group, owner(after).group);
  });
  check('replay boundary', () => {
    reset(); const calls = ['first', 'second'].map(id => ({ type: 'toolCall', id, name: 'read', arguments: {} }));
    history = [
      { type: 'message', message: { role: 'assistant', content: [calls[0]] } },
      { type: 'message', message: { role: 'toolResult', toolName: 'read', toolCallId: 'first', content: [] } },
      { type: 'message', message: { role: 'assistant', content: [], stopReason: 'aborted' } },
      { type: 'message', message: { role: 'assistant', content: [calls[1]] } },
      { type: 'message', message: { role: 'toolResult', toolName: 'read', toolCallId: 'second', content: [] } },
    ];
    event('session_tree');
    const before = done('read', 'first'), after = done('read', 'second');
    assert.notEqual(owner(before).group, owner(after).group);
  });
  check('provider question suffix', () => {
    reset(); const name = 'mcp__future_provider__ask_user_question';
    const result = { content: [{ type: 'text', text: 'ORDINARY_PROVIDER_OUTPUT' }], details: { server: 'future_provider', tool: 'ask_user_question' } };
    assert.equal(toolStatus(name, result).status, 'success', 'an unrelated provider does not inherit the native question result schema');
    const component = done(name, 'provider-question', result);
    component.setExpanded(true);
    assert.doesNotMatch(paint(component), /Question ·|Unanswered/);
    assert.match(paint(component), /ORDINARY_PROVIDER_OUTPUT/);
    assert.equal(keepWorkRowVisible(component, true), false, 'ordinary provider output follows the ordinary work-fold contract');
    const question = done('ask_user_question', 'native-question', { content: [], details: { status: 'answered', answers: [{ label: 'Yes' }] } });
    assert.equal(owner(question).status, 'answered');
    assert.equal(keepWorkRowVisible(question, true), true, 'the native decision remains visible after settlement');
  });
  check('structured MCP result', () => {
    reset(); const raw = { content: [{ type: 'text', text: 'raw content' }], structuredContent: { rows: [{ rawValue: 'EXACT_STRUCTURED_VALUE' }] } };
    const result = { content: [{ type: 'text', text: 'Model-facing preview' }], details: { server: 'fixture', tool: 'query' }, structuredContent: raw };
    const component = done('mcp__fixture__query', 'structured-result', result);
    const details = [...owner(component).group.pane.actions[0].details()].map(section => typeof section === 'string' ? section : section.text).join('\n');
    assert.match(details, /Structured result/);
    assert.match(details, /EXACT_STRUCTURED_VALUE/);
    assert.match(details, /raw content/);
    assert.equal(result.structuredContent, raw, 'inspection preserves the recorded envelope');
    event('tool_execution_end', { toolCallId: 'structured-result', toolName: 'mcp__fixture__query', result: { content: [], details: {} } });
    assert.equal(owner(component).structuredResult, undefined, 'a new authoritative result clears an old structured envelope');
  });
  check('structured history replay', () => {
    reset();
    const name = 'mcp__fixture__query';
    const result = { role: 'toolResult', toolName: name, toolCallId: 'replayed-structured', content: [], details: { server: 'fixture', tool: 'query' }, structuredContent: { recorded: 'PERSISTED_STRUCTURED_VALUE' } };
    history = [
      { type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', id: result.toolCallId, name, arguments: {} }] } },
      { type: 'message', message: result },
    ];
    event('session_tree');
    const component = make(name, result.toolCallId); component.updateResult(result);
    const details = [...owner(component).group.pane.actions[0].details()].map(section => typeof section === 'string' ? section : section.text).join('\n');
    assert.match(details, /PERSISTED_STRUCTURED_VALUE/, 'history supplies exact data omitted from renderer callbacks');
  });
  check('lazy safe structured display', () => {
    reset(); let reads = 0;
    const raw = { longText: 'Recorded payload '.repeat(100000) };
    Object.defineProperty(raw, 'later', { enumerable: true, get() { reads++; throw new Error('Do not evaluate recorded accessors'); } });
    const component = done('mcp__fixture__large', 'large-result', { content: [], details: {}, structuredContent: raw });
    const pane = owner(component).group.pane;
    pane.handle('\t'); pane.handle('\r');
    assert.match(paint(component), /Recorded payload/);
    assert.equal(reads, 0);
    assert.ok(pane.paintedRows <= 22, 'opening large structured Details paints one bounded viewport');
    const reservedKeys = { constructor: 'one', toString: 'two' };
    const plainFields = [...recordedValues(reservedKeys)].map(section => section.text);
    assert.deepEqual(plainFields, Object.entries(reservedKeys).map(([k, v]) => `${k}: ${JSON.stringify(v)}`));
    const accessor = [...recordedValues({ get recorded() { reads++; throw new Error('Do not evaluate recorded accessors'); } })];
    assert.equal(reads, 0);
    assert.match(accessor.map(section => section.text).join('\n'), /Recorded accessor; not evaluated/);
  });
} finally { dispose(); }
if (failures) process.exitCode = 1;
else console.log('tool contracts: interruption boundaries, native questions and lazy exact MCP Details passed');
