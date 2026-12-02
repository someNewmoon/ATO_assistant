window.ATO_MOUNT_DICE_TOOL = function mountDiceTool(root) {
  const { activeHeroes, heroDisplayName, heroPortrait, getHeroSkills, SKILLS } = window.ATO_HERO_CATALOG;
  const panel = document.createElement("dialog");
  panel.className = "campaign-dice-tool";
  panel.setAttribute("aria-labelledby", "campaignDiceTitle");
  panel.innerHTML = `<form>
    <h2 id="campaignDiceTitle">D10 检定</h2>
    <label>代掷英雄<select name="hero"><option value="">直接掷骰</option></select></label>
    <section class="dice-hero-summary" aria-label="英雄属性" hidden>
      <div data-dice-portrait></div>
      <div class="dice-hero-details">
        <strong data-user-content></strong>
        <dl></dl>
      </div>
    </section>
    <div class="dice-check-fields">
      <label>修正值<input name="modifier" type="number" step="1" value="0"></label>
      <label>检定门槛<input name="target" type="number" step="1" placeholder="可选"></label>
    </div>
    <p role="status"></p>
    <div class="dice-roll-result" hidden>
      <div class="dice-roll-tray" aria-hidden="true"></div>
      <output aria-live="polite" data-user-content></output>
    </div>
    <footer>
      <button type="button" data-dice-close>关闭</button>
      <button type="submit" autofocus>掷 D10</button>
    </footer>
  </form>`;
  document.body.append(panel);

  const form = panel.querySelector("form");
  const heroSelect = form.elements.namedItem("hero");
  const modifierInput = form.elements.namedItem("modifier");
  const targetInput = form.elements.namedItem("target");
  const result = panel.querySelector("output");
  const rollResult = panel.querySelector(".dice-roll-result");
  const tray = panel.querySelector(".dice-roll-tray");
  const submit = panel.querySelector("[type=submit]");
  const heroSummary = panel.querySelector(".dice-hero-summary");
  const portraitSlot = heroSummary.querySelector("[data-dice-portrait]");
  const heroName = heroSummary.querySelector("strong");
  const skills = heroSummary.querySelector("dl");
  const roster = new Map();
  const rosterStatus = panel.querySelector("[role=status]");
  let request = 0;

  function renderHero() {
    const hero = roster.get(heroSelect.value);
    heroSummary.hidden = !hero;
    portraitSlot.replaceChildren();
    if (!hero) return;

    heroName.textContent = heroDisplayName(hero);
    const artwork = heroPortrait(hero);
    if (artwork) {
      const portrait = document.createElement("img");
      portrait.alt = "";
      portrait.src = `${root}hero/assets/${artwork}`;
      portrait.addEventListener("error", () => portrait.remove(), { once: true });
      portraitSlot.append(portrait);
    }

    const { total } = getHeroSkills(hero);
    skills.replaceChildren(...SKILLS.map(({ id, zh }) => {
      const item = document.createElement("div");
      const label = document.createElement("dt");
      const value = document.createElement("dd");
      label.textContent = zh;
      value.textContent = total[id];
      item.append(label, value);
      return item;
    }));
  }

  heroSelect.addEventListener("change", () => {
    renderHero();
  });

  panel.querySelector("[data-dice-close]").addEventListener("click", () => panel.close());
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const id = request;
    const modifier = modifierInput.valueAsNumber || 0;
    const target = targetInput.valueAsNumber;
    const face = Math.floor(Math.random() * 10) + 1;
    const total = face + modifier;
    const hero = heroSelect.value ? heroSelect.selectedOptions[0].textContent : "";
    const arithmetic = ` ${modifier < 0 ? "−" : "+"} ${Math.abs(modifier)} = ${total}`;
    const outcome = Number.isNaN(target) ? " · 无门槛" : ` · ${target}+ ${total >= target ? "成功" : "失败"}`;
    const die = document.createElement("img");
    die.className = "dice-roll-face";
    die.alt = "";
    die.dataset.diceValue = face;
    die.src = `${root}aibp/room-dice-art/crit-${face}.svg`;
    tray.replaceChildren(die);
    result.textContent = "";
    rollResult.hidden = false;
    submit.disabled = heroSelect.disabled = modifierInput.disabled = targetInput.disabled = true;
    try {
      await window.ATO_DICE_MOTION.play([die]);
    } finally {
      if (id === request) submit.disabled = heroSelect.disabled = modifierInput.disabled = targetInput.disabled = false;
    }
    if (!panel.open || id !== request) return;
    result.textContent = `上次 · ${hero || "直接掷骰"} · D10 ${face}${arithmetic}${outcome}`;
  });

  return async function openDice() {
    const id = ++request;
    roster.clear();
    heroSelect.length = 1;
    submit.disabled = heroSelect.disabled = modifierInput.disabled = targetInput.disabled = false;
    renderHero();
    if (!result.textContent) {
      rollResult.hidden = true;
      tray.replaceChildren();
    }
    rosterStatus.textContent = "正在读取英雄…";
    panel.showModal();
    try {
      const response = await fetch(`${root}api/campaign-state.php`, { cache: "no-store" });
      if (!response.ok) throw new Error("英雄名单暂不可用，可直接掷骰。");
      const payload = await response.json();
      if (!payload.ok) throw new Error("英雄名单暂不可用，可直接掷骰。");
      if (!panel.open || id !== request) return;
      const heroes = activeHeroes(payload.campaign);
      for (const hero of heroes) {
        roster.set(hero.id, hero);
        heroSelect.add(new Option(heroDisplayName(hero), hero.id));
      }
      rosterStatus.textContent = heroes.length ? "" : "当前档案没有英雄，可直接掷骰。";
    } catch {
      if (panel.open && id === request) rosterStatus.textContent = "英雄名单暂不可用，可直接掷骰。";
    }
  };
};
