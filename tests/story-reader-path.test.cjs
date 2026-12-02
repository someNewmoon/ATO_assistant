const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../story/assets/app.js'), 'utf8');
function load(name, globals) {
  const match = source.match(new RegExp('^  function ' + name + '\\([^]*?^  }', 'm'));
  return vm.runInNewContext('(' + match[0] + ')', globals);
}

test('restore only valid steps from this reader, profile, book and destination', () => {
  const restore = load('restoredReadingPath', {});
  const book = { id: 'c1', entries: [{ key: 'a' }, { key: 'b' }] };
  const path = [{ bookId: 'c1', entryKey: 'a' }, { bookId: 'c1', entryKey: 'removed' }];
  const saved = { scope: 'player1', book: 'c1', entry: 'b', path };
  assert.equal(restore(saved, 'player1', book, book.entries[1])[0].entryKey, 'a');
  assert.equal(restore(saved, 'player1', book, book.entries[1]).length, 1);
  for (const scope of ['', 'other-profile', 'other-room']) assert.equal(restore(saved, scope, book, book.entries[1]).length, 0);
  assert.equal(restore(saved, 'player1', book, book.entries[0]).length, 0);
  assert.equal(restore(undefined, 'player1', book, book.entries[1]).length, 0);
  assert.equal(restore({ ...saved, book: 'c2' }, 'player1', book, book.entries[1]).length, 0);
});

test('cycle I search keeps previews outside the navigation button and hidden until requested', () => {
  function element() {
    return { children: [], attrs: {}, events: {}, append(...items) { this.children.push(...items); },
      appendChild(child) { this.children.push(child); }, setAttribute(name, value) { this.attrs[name] = value; },
      addEventListener(name, fn) { this.events[name] = fn; } };
  }
  const resultList = element();
  const entries = ['a', 'b'].map((key, index) => ({ id: String(index + 1), key, chapter: 'main' }));
  let opened;
  load('renderResults', {
    document: { createElement: element, createDocumentFragment: element }, resultList,
    window: {}, currentBook: () => ({ id: 'c1' }), activeEntry: entries[0], storyVersion: '官方版',
    searchEntryContent: entry => ({ title: 'spoiler', text: 'hidden-' + entry.key }),
    entryChapterLabel: entry => entry.chapter, escapeHtml: value => value, showEntry: entry => { opened = entry; },
  })(entries);
  const rows = resultList.children[0].children;
  const [open, toggle, preview] = rows[0].children;
  assert.doesNotMatch(open.innerHTML, /spoiler|hidden-a/);
  assert.equal(preview.hidden, true);
  assert.equal(preview.textContent, undefined);
  toggle.events.click();
  assert.equal(opened, undefined);
  assert.equal(preview.textContent, 'hidden-a');
  assert.equal(rows[1].children[2].hidden, true);
  assert.equal(toggle.attrs['aria-expanded'], 'true');
  toggle.events.click();
  assert.equal(preview.textContent, '');
  open.events.click();
  assert.equal(opened, entries[0]);
});
