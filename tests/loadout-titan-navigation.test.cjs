const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const html = read('technology/index.html');
const editor = html.slice(html.indexOf('function editArsenalLoadout'), html.indexOf('function arsenalItemHtml'));
const handlers = editor.slice(editor.indexOf('  const manageTitan'), editor.indexOf('  const updateFittingRecord'));
const submit = editor.slice(editor.indexOf("  form.addEventListener('submit'"), editor.lastIndexOf('  renderTitans();'));
const router = read('assets/page-focus-router.js');
const focusCode = router.slice(router.indexOf('  async function focusOrSync'), router.indexOf('  window.ATO_PAGE_ROUTER ='));
const fittingUrl = 'https://ato.test/technology/';
const recordUrl = 'https://ato.test/record/';

function control() {
  return {
    addEventListener(name, handler) { this[name] = handler; },
    focus() { this.focused = true; },
  };
}

function editorHarness({ single = false, popup = true } = {}) {
  const manage = control(), stay = control(), prompt = { hidden: true }, form = control();
  const state = { saved: [], navigation: [], tabOpens: 0, errors: [] };
  const fields = { disabled: false }, message = { textContent: '' };
  const draft = { gear: {} };
  const window = { location: { href: fittingUrl } };
  const dialog = {
    open: true,
    querySelector: name => ({ '[data-manage-titan]': manage, '[data-leave-loadout]': prompt, '[data-stay-loadout]': stay })[name],
    close() { this.open = false; },
  };
  const context = vm.createContext({
    URL, window, document: { baseURI: fittingUrl }, location: window.location, dialog, fields, form, message,
    moduleFromUrl: () => 'record', currentModule: 'technology', channel: {}, isSingleWindowMode: () => single,
    hasOpenModule: () => false, openModuleTab: () => { state.tabOpens += 1; return popup; },
    focusOrNavigate: url => { state.navigation.push(url); },
    draft, initialDraft: JSON.stringify(draft), migration: undefined, base: { gear: {} }, inventory: {
      normalizeLoadout: value => value,
      saveLoadout(latest, heroes, heroId, base, value) {
        if (state.errors.length) throw Error(state.errors.shift());
        state.saved.push(structuredClone(value));
        return true;
      },
    },
    activeAccountId: 'save', profileId: 'save', accountId: 'account', campaignSession: { accountId: 'account' },
    titan: { value: 'titan-a' }, panel: { value: '' }, heroId: 'hero-a', hero: {}, heroes: { heroDisplayName: () => '英雄' },
    mutateCampaignRecordState: async mutate => mutate({}, []), renderGearInventoryView() {},
  });
  vm.runInContext(focusCode, context);
  window.ATO_PAGE_ROUTER = {
    focusOrSync: context.focusOrSync, focusOrNavigate: context.focusOrNavigate, isSinglePageMode: () => single,
  };
  vm.runInContext(handlers + submit, context);
  const save = thenGo => form.submit({ preventDefault() {}, submitter: { hasAttribute: () => thenGo } });
  return { context, window, manage, stay, prompt, state, draft, save, fields, message, dialog };
}

test('a named tab can take over a dirty editor without applying its inventory', async () => {
  const h = editorHarness();
  h.draft.gear.sword = 1;
  await h.manage.click();
  assert.equal(h.state.tabOpens, 1);
  assert.equal(h.window.location.href, fittingUrl);
  assert.equal(h.prompt.hidden, true);
  assert.equal(h.dialog.open, true);
  assert.deepEqual(h.state.saved, []);
  assert.equal(h.draft.gear.sword, 1);
});

for (const [mode, options] of [['single window', { single: true }], ['blocked popup', { popup: false }]]) {
  test(mode + ' preserves the draft and waits for an explicit save before navigating', async () => {
    const h = editorHarness(options);
    h.draft.gear.sword = 1;
    await h.manage.click();
    assert.equal(h.prompt.hidden, false);
    assert.equal(h.stay.focused, true);
    assert.equal(h.window.location.href, fittingUrl);
    assert.deepEqual(h.state.navigation, []);
    h.stay.click();
    assert.equal(h.prompt.hidden, true);
    assert.equal(h.manage.focused, true);
    assert.equal(h.draft.gear.sword, 1);
    assert.deepEqual(h.state.saved, []);

    await h.manage.click();
    h.state.errors.push('库存已变化');
    await h.save(true);
    assert.equal(h.message.textContent, '库存已变化');
    assert.equal(h.dialog.open, true);
    assert.deepEqual(h.state.navigation, []);
    await h.save(true);
    assert.equal(h.dialog.open, false);
    assert.equal(h.state.saved.length, 1);
    assert.equal(h.state.saved[0].gear.sword, 1);
    assert.deepEqual(h.state.navigation, [recordUrl]);
  });
}

test('clean native navigation, unchanged gear confirmed for legacy migration, and ordinary save', async () => {
  const h = editorHarness({ single: true });
  assert.match(editor, /<button type="button"[^>]* data-manage-titan>/); // Android captures anchor clicks before editor listeners.
  await h.manage.click();
  assert.deepEqual(h.state.navigation, [recordUrl]);
  assert.equal(h.state.tabOpens, 0);
  assert.equal(h.prompt.hidden, true);
  h.context.migration = { slot: '1' };
  await h.manage.click();
  assert.equal(h.prompt.hidden, false);
  await h.save(false);
  assert.equal(h.state.saved.length, 1);
  assert.deepEqual(h.state.navigation, [recordUrl]);
});
