// Run with Playwright installed, or set PLAYWRIGHT_MODULE to a local installation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const script = fs.readFileSync(process.env.SQUAD_SCRIPT || path.join(__dirname, '../aibp/squad.js'), 'utf8');

(async () => {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' });
  try {
    // Both clients operate on a memory-only fixture. Deliver snapshots in the
    // same order as squad-link's state, join and subscription callbacks.
    const players = [{ id: 'a', player: '房主', name: '甲' }, { id: 'b', player: '', name: '乙' }];
    const emptyKit = () => ({ titanId: '', gear: {} });
    const room = { id: 'room', revision: 1, title: '备战验收', publicLobby: false,
      heroes: players.map(p => ({ ...p, skills: {}, mnemos: [] })),
      squad: { phase: 'prep', hostSeat: 0, language: 'official', cycle: 'c1', battleNumber: 0,
        titans: [{ id: 't', count: 1, name: '撼地者' }],
        gear: [{ id: 'k', name: '船材剑', category: 'arm', count: 2, holders: [] },
          { id: 'shield', name: '盾牌', category: 'arm', count: 1, holders: [] }],
        checks: [], loadouts: [emptyKit(), emptyKit()] } };
    const actors = [{ role: 'host' }, { role: 'player', seat: 1 }];
    const contexts = [], pages = [];
    function snapshot(client) { return { actor: actors[client], room: structuredClone(room) }; }
    async function publish() {
      room.revision++;
      await Promise.all(pages.map((page, i) => page.evaluate(data => window.receive?.(data), snapshot(i))));
    }
    for (const client of [0, 1]) {
      const ctx = await browser.newContext();
      contexts.push(ctx);
      await ctx.route('**/*', route => route.fulfill({ contentType: 'text/html',
        body: '<main><span id="squadPhase"></span><p id="squadStatus"></p><div id="squadContent"></div></main>' }));
      const page = await ctx.newPage(); pages.push(page);
      await page.exposeFunction('requestFixture', async (action, fields) => {
        if (action === 'lobby') return { squad: true, heroes: room.heroes, language: 'official', title: '备战验收' };
        if (action === 'join') { room.heroes[fields.seat].player = fields.player; await publish(); }
        if (action === 'action') {
          assert.equal(fields.type, 'squad-kit');
          const seat = client === 0 ? room.squad.hostSeat : actors[client].seat;
          assert.equal(fields.seat, seat); assert.deepEqual(fields.base, room.squad.loadouts[seat]);
          const kit = fields.kit;
          room.squad.loadouts[seat] = kit;
          for (const item of room.squad.gear) {
            item.holders = room.heroes.flatMap((hero, i) => {
              const count = room.squad.loadouts[i].gear[item.id];
              return count ? [{ id: hero.id, name: hero.name, count }] : [];
            });
          }
          await publish();
        }
        return snapshot(client);
      });
      await page.goto('https://squad.invalid/?squad=room' + (client ? '#invite=dummy' : ''));
      await page.evaluate(isHost => {
        window.ATO_SQUAD_LINK = {
          validKey: () => false, read: () => isHost ? { token: 'host' } : null, link: () => '/?squad=room',
          recapMarkup: () => '', language() {}, save() {}, forget() {}, home: async () => null,
          request: (_id, action, _token, fields) => window.requestFixture(action, fields),
          connect: (_id, _token, accept) => { window.receive = accept; return () => {}; },
        };
        window.ATO_HERO_CATALOG = { escape: s => String(s).replaceAll('&','&amp;').replaceAll('"','&quot;'), heroPortrait: () => '' };
        window.ATO_GEAR_INVENTORY = { DREAMWALKER_PANELS: [], loadoutTitan: t => t, titanLabel: t => t.name,
          loadoutPatterns: () => [], titanType: () => null, titanArtwork: () => null,
          groupGear: items => [{label:'武器',items}], baseGearId: s => s };
        window.fetch = async () => ({ ok: true, json: async () => ({}) });
      }, !client);
      await page.addScriptTag({content:script});
    }
    const [host, member] = pages;
    const gear = page => page.locator('input[name="gear:k"]');
    const qty = page => page.locator('input[name="qty:k"]');
    const shield = page => page.locator('input[name="gear:shield"]');
    const review = host.getByRole('checkbox', { name: '只看已选' });
    const search = host.locator('[data-kit-search]');
    const empty = host.locator('[data-kit-empty]');
    const count = host.locator('[data-equipped-count]');
    const quick = host.locator('[data-review-kit]');
    await quick.click();
    assert.equal(await review.isChecked(), true);
    assert.equal(await empty.textContent(), '尚未选择装备。');
    assert.equal(await empty.isVisible(), true);
    await quick.click();
    await host.locator('[data-jump-search]').click();
    assert(await search.evaluate(el => document.activeElement === el));
    await host.locator('[name=titanId]').selectOption('t');
    await shield(host).check(); await gear(host).check(); await qty(host).fill('2'); await search.fill('x-unmatched');
    assert.equal(await count.textContent(), '已选择 2 种 · 3 件');
    assert.equal(await empty.textContent(), '没有匹配的装备。');
    assert.equal(await empty.isVisible(), true);
    assert.equal(await quick.textContent(), '已选 3 件');
    await quick.click();
    assert.equal(await gear(host).isVisible(), true);
    assert.equal(await search.isVisible(), false);
    assert.equal(await empty.isVisible(), false);
    await member.locator('[name=player]').fill('队友'); await member.locator('input[name=seat][value="1"]').check();
    await member.getByRole('button',{name:'认领并加入'}).click();
    await member.locator('[data-form=kit]').waitFor();
    assert(await gear(host).isChecked(), '队友认领另一席后仍保留已选装备');
    assert.equal(await qty(host).inputValue(), '2');
    assert.equal(await review.isChecked(), true);
    await quick.click();
    assert.equal(await search.inputValue(), 'x-unmatched');
    assert.equal(await empty.isVisible(), true);
    assert.equal(await host.locator('[name=titanId]').inputValue(), 't');
    await host.locator('[data-kit-search]').fill('其他装备');
    await shield(member).check(); await gear(member).check();
    await member.getByRole('button',{name:'保存配装'}).click();
    const fix = host.getByRole('button', { name: '定位装备' });
    const stock = host.locator('#kitStockMessage');
    await fix.waitFor();
    assert.match(await stock.textContent(), /2 种.*船材剑.*已选 2 件，可用 1 件/);
    const titan = host.locator('[name=titanId]');
    await titan.evaluate(el => el.setCustomValidity('请选择可用泰坦'));
    await host.getByRole('button', { name: '保存配装' }).click();
    assert(await titan.evaluate(el => document.activeElement === el), '其他字段沿用原生校验');
    await titan.evaluate(el => el.setCustomValidity(''));
    await host.getByRole('button', { name: '保存配装' }).click();
    assert(await fix.evaluate(el => document.activeElement === el));
    await fix.click();
    assert(await qty(host).evaluate(el => document.activeElement === el));
    assert.equal(await gear(host).evaluate(input => input.validity.customError), true);
    assert.equal(room.squad.loadouts[0].gear.k, undefined, '冲突和提示不应写入存档');
    await qty(host).fill('1');
    assert.equal(await gear(host).evaluate(input => input.validity.valid), true);
    assert.match(await stock.textContent(), /盾牌.*已选 1 件，可用 0 件/);
    await host.locator('[data-kit-search]').press('Enter');
    assert(await fix.evaluate(el => document.activeElement === el));
    await fix.click();
    assert(await shield(host).evaluate(el => document.activeElement === el));
    await shield(host).uncheck();
    assert.equal(await host.locator('[data-kit-search]').inputValue(), '其他装备');
    assert.equal(await fix.isVisible(), false);
    await host.getByRole('button',{name:'保存配装'}).click();
    await member.getByText('甲 ×1').waitFor();
    assert.equal(room.squad.loadouts[0].gear.k, 1);
    assert.equal(room.squad.loadouts[1].gear.k, 1);
    room.squad.hostSeat = null;
    await publish();
    assert.equal(await host.locator('[data-form=kit]').count(), 0);
    room.squad.phase = 'battle'; await publish();
    assert.equal(await member.locator('[data-form=kit]').count(), 0);
    console.log('PASS: second-seat claim, draft fields, filtered conflicts, keyboard and pointer validation, zero stock, native validation, explicit save, loss of seat, transition to battle');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
