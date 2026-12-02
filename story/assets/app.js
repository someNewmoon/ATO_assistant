(function () {
  // Android releases the story page by replacing its WebView on return to the dashboard.
  // An empty beforeunload listener does not reliably prevent back/forward caching.
  // 安卓只把当前条目的映射交给 WebView；旧壳/普通浏览器继续使用整表加载。
  function createAndroidMixedMediaLoader(env) {
    const native = typeof env.ATOAndroid?.requestMixedMediaMap === "function";
    let current = "", requestId = "", timer = null, sequence = 0;
    const session = String(Date.now()) + "-" + Math.random().toString(36).slice(2);
    const empty = () => ({ schema: 1 });
    if (native) env.ATO_MIXED_MEDIA_MAP = empty();
    env.ATOAndroidMixedMediaMapResult = (id, json) => {
      if (!native || !requestId || id !== requestId) return;
      requestId = "";
      try {
        const value = JSON.parse(json);
        if (value?.schema !== 1) return;
        env.ATO_MIXED_MEDIA_MAP = value;
        env.dispatchEvent(new env.CustomEvent("ato-mixed-media-map-ready"));
      } catch (_) { /* Optional missing/corrupt material keeps the existing text fallback. */ }
    };
    function load(context) {
      if (!native) return;
      const valid = context?.schema === 1 && /^c[1-5]$/.test(context.bookId)
        && /^(fan|official)$/.test(context.variant) && typeof context.entryKey === "string" && context.entryKey.length;
      const key = valid ? JSON.stringify([context.bookId, context.variant, context.entryKey]) : "";
      if (key === current) return;
      current = key;
      requestId = "";
      // 立即停止旧条目的扫描；离开可显示的条目时也要取消，而不只忽略回调。
      try { env.ATOAndroid.cancelMixedMediaMap?.(); } catch (_) {}
      if (timer !== null) env.clearTimeout(timer);
      timer = null;
      // Clear before rendering the next entry; never apply the previous entry's anchors.
      env.ATO_MIXED_MEDIA_MAP = empty();
      if (!valid) return;
      const id = requestId = session + "-" + (++sequence);
      timer = env.setTimeout(() => {
        timer = null;
        try {
          if (!env.ATOAndroid.requestMixedMediaMap(context.bookId, context.variant, context.entryKey, id)) requestId = "";
        } catch (_) { requestId = ""; }
      }, 0);
    }
    return Object.freeze({ native, load });
  }
  window.ATO_MIXED_MEDIA_LOADER = createAndroidMixedMediaLoader(window);
  const fetch = window.ATO_CAMPAIGN_NOTES.createFetch(window.fetch.bind(window), { source: "故事" });
  // Optional renderer/materials never become a prerequisite for reading source.
  function mixedMediaRuntime() {
    const api = window.ATO_MIXED_MEDIA;
    const required = ["renderHTML", "renderInto", "sectionRenderer", "enhanceHTML", "mount", "dispose", "close", "speechText"];
    return api && api.schema === 1 && required.every(name => typeof api[name] === "function") ? api : null;
  }
  let fanData = window.STORYBOOK_DATA;
  let data = fanData;
  // 官方版正文只在官方版下使用；民间版不加载它，首次切到官方版时再按需读入。
  let officialData = window.STORYBOOK_OFFICIAL_DATA || { books: [] };
  let officialEntries = new Map();
  let officialDataPromise = null;
  function indexOfficialData() {
    officialEntries = new Map();
    officialData.books.forEach((book) => (book.entries || []).forEach((entry) => officialEntries.set(`${book.id}:${entry.key}`, entry)));
  }
  indexOfficialData();
  const characterData = window.STORY_CHARACTER_DATA || { characters: [] };
  // 人物小传索引有十几兆：默认关闭时不读，等用户真的打开「人物小传」再加载，
  // 避免安卓上的故事书一进来就把整本索引塞进 WebView。
  let entityData = buildEntityData(window.STORY_ENTITY_INDEX, characterData);
  let entityIndexPromise = null;
  const storageKey = "ato-story-memory-v1";

  const bookSelect = document.querySelector("#bookSelect");
  const chapterSelect = document.querySelector("#chapterSelect");
  const encounterSelect = document.querySelector("#encounterSelect");
  const searchInput = document.querySelector("#searchInput");
  const goButton = document.querySelector("#goButton");
  const backButton = document.querySelector("#backButton");
  const rememberButton = document.querySelector("#rememberButton");
  const copyParagraphButton = document.querySelector("#copyParagraphButton");
  const copyParagraphStatus = document.querySelector("#copyParagraphStatus");
  const resultList = document.querySelector("#resultList");
  const memoryList = document.querySelector("#memoryList");
  const chapterSummary = document.querySelector("#chapterSummary");
  const storyMark = document.querySelector("#storyMark");
  const sectionLabel = document.querySelector("#sectionLabel");
  const entryTitle = document.querySelector("#entryTitle");
  const pharosTitleDecodeButton = document.querySelector("#pharosTitleDecodeButton");
  const entryBadge = document.querySelector("#entryBadge");
  const storyText = document.querySelector("#storyText");
  const linkPanel = document.querySelector("#linkPanel");
  const entityBioToggle = document.querySelector("#entityBioToggle");
  const ttsButton = document.querySelector("#ttsButton");
  const ttsPauseButton = document.querySelector("#ttsPauseButton");
  const ttsSpeed = document.querySelector("#ttsSpeed");
  const ttsVoice = document.querySelector("#ttsVoice") || Object.assign(document.createElement("select"), {
    id: "ttsVoice",
    className: "tts-select",
  });
  const dialogueVoiceFields = [
    { id: "ttsDialogueVoice", key: "dialogueVoice", label: "对话 A", fallback: "与旁白相同" },
    { id: "ttsDialogueVoiceB", key: "dialogueVoiceB", label: "对话 B", fallback: "与 A 相同" },
  ].map(field => ({
    ...field,
    select: Object.assign(document.createElement("select"), { id: field.id, className: "tts-select" }),
  }));
  const secondScreenStoryModeLabel = document.querySelector("#secondScreenStoryModeLabel");
  const secondScreenStoryModeToggle = document.querySelector("#secondScreenStoryModeToggle");
  const secondScreenStoryContentLabel = document.querySelector("#secondScreenStoryContentLabel");
  const secondScreenStoryContentToggle = document.querySelector("#secondScreenStoryContentToggle");
  const projectionChoices = document.querySelector("#storyProjectionChoices");
  const projectionStatus = document.querySelector("#storyProjectionStatus");
  const battleShortcutPanel = document.createElement("div");
  battleShortcutPanel.id = "battleShortcutPanel";
  battleShortcutPanel.className = "battle-shortcuts";
  chapterSummary.after(battleShortcutPanel);

  let activeBook = null;
  let activeEntry = null;
  let copyParagraphStatusTimer = null;
  const decodedPharosTitleKeys = new Set();
  let storyVersion = localStorage.getItem("ato-term-language-v1") === "en" ? "English"
    : localStorage.getItem("ato-term-language-v1") === "official" ? "官方版" : "民间版";
  data = buildVersionData(storyVersion === "官方版");
  const storyLanguageChannel = "BroadcastChannel" in window ? new BroadcastChannel("ato-term-language") : null;
  const secondScreenSnapshotUrl = "../api/campaign-state.php?section=story";
  const secondScreenModeUrl = "../api/campaign-state.php?action=second-screen-mode";
  const secondScreenStatusUrl = "../api/campaign-state.php?action=second-screen-status";
  const campaignSession = window.ATO_CAMPAIGN_SESSION?.create?.();
  let storySectionRevision = 0;
  const SECOND_SCREEN_SNAPSHOT_ATTEMPTS = 3;
  const SECOND_SCREEN_STORY_MODE_TITLE = "勾选后第二屏显示当前故事文本，取消勾选后显示地图";
  const SECOND_SCREEN_STORY_CONTENT_TITLE = "官方版有扫描图时，勾选后第二屏显示原书扫描图，取消勾选后显示官方正文";
  const MISSING_OFFICIAL_SCAN_HINT = "该条目暂无对应的官方扫描图（本地未提供原书页）。";
  // 官方数据声明了扫描图，不等于本机真有这张原书页（民间版资源包不带扫描图）。加载失败过
  // 的条目登记在这里：之后不再渲染会失败的 img，勾选框和第二屏快照也按「没有扫描图」处理。
  const missingOfficialScans = new Set();
  let secondScreenSnapshotTimer = null;
  let secondScreenSnapshotFailure = "";
  let secondScreenModeFailure = "";
  let secondScreenModeBusy = false;
  let secondScreenStoryImagesPreference = false;
  try {
    secondScreenStoryImagesPreference = localStorage.getItem("ato-second-screen-story-content-v1") === "image";
  } catch {
    // 浏览器隐私模式可能禁止 localStorage；本页仍可正常使用本次切换。
  }
  let historyStack = [];
  let readingScope = "";
  const savedReadingPath = window.history?.state?.atoStoryPath;
  let memories = [];
  let voices = [];
  let currentUtterance = null;
  let activeSpeechToken = 0;
  let activeAudio = null;
  let activeAudioUrl = "";
  let activeNativeTts = false;
  let nativeTtsPending = null;
  let isSpeaking = false;
  let isSpeechPaused = false;
  let statusEntries = [];
  let storyAudioManifest = null;
  let storyAudioManifestPromise = null;
  let storyAudioManifestPack = "";
  let entityOverlay = null;
  let pageViewer = null;
  const pageViewerState = {
    images: [],
    index: 0,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    pointerId: null,
    dragX: 0,
    dragY: 0,
    previousBodyOverflow: "",
  };
  const entityLookup = new Map();
  let entityAliases = [];
  let entityBiosEnabled = false;
  // 新版安卓逐条流式读取 mapping，进程恢复后仍可使用插图；旧壳保留整表加载的保护。
  let mixedMediaDegraded = false;
  try {
    mixedMediaDegraded = !window.ATO_MIXED_MEDIA_LOADER?.native
      && Boolean(window.ATOAndroid?.rendererCrashedThisProcess?.());
  } catch {
    mixedMediaDegraded = false;
  }
  function showMixedMediaDegradedNotice() {
    const notice = document.querySelector("#mixedMediaDegraded");
    if (!notice) return;
    notice.hidden = false;
    notice.textContent = "上次页面渲染进程异常退出，本次已自动关闭混排插图；完全退出并重新打开 App 后恢复。";
  }
  const externalAudioCache = new Map();
  const externalAudioCacheMax = 90;
  const ttsStorageKey = "ato-story-tts-config-v1";
  const hostedVoicePack = Boolean(window.ATO_STORY_PARTS?.deviceVoice);
  const localVoicePreview = !hostedVoicePack && new URLSearchParams(location.search).get("localVoice") === "1";
  const configureHostedVoice = document.documentElement.hasAttribute("data-hosted-story") && !localVoicePreview;
  const legacyDefaultTtsPrompts = [
    "用沉稳、清晰、略带史诗感的中文旁白朗读。",
    "用沧桑、带有史诗感的沉稳男声朗读。",
  ];
  const defaultTtsPrompt = "用苍老、低沉、饱经沧桑，带有宏大史诗感的沉稳男声，以稍快语速朗读。";
  const legacyDefaultTtsVoices = ["mimo_default", "Dean"];
  const defaultTtsVoice = "白桦";
  const cloudPresetVoices = ["mimo_default", "冰糖", "茉莉", "苏打", "白桦", "Mia", "Chloe", "Milo", "Dean"];
  // 讯飞在线语音合成发音人（浏览器只能走 WebSocket 版，HTTP 版会被 CORS 拦下）。
  const xfyunPresetVoices = [
    { vcn: "x4_lingbosong_bad_talk", label: "聆伯松-反派老人" },
    { vcn: "x4_lingbosong", label: "聆伯松-老年男声" },
    { vcn: "x4_xiaoyan", label: "讯飞小燕" },
    { vcn: "x4_pengfei", label: "小鹏" },
    { vcn: "x4_yeting", label: "希涵" },
    { vcn: "x4_guanshan", label: "关山-专题" },
    { vcn: "x4_qianxue", label: "千雪" },
    { vcn: "x4_xiuying", label: "秀英-老年女声" },
    { vcn: "x4_mingge", label: "明哥" },
    { vcn: "x4_doudou", label: "豆豆" },
    { vcn: "x4_xiaoguo", label: "小果" },
    { vcn: "x4_xiaozhong", label: "小忠" },
    { vcn: "x4_yezi", label: "小露" },
    { vcn: "x4_chaoge", label: "超哥" },
    { vcn: "x4_feidie", label: "飞碟哥" },
    { vcn: "x4_lingfeihao_upbeatads", label: "聆飞皓-广告" },
    { vcn: "x4_wangqianqian", label: "嘉欣" },
    { vcn: "x4_lingxiaozhen_eclives", label: "聆小臻" },
  ];
  // 豆包语音合成（火山引擎「语音合成大模型」同步 HTTP 接口 /api/v1/tts）。
  // 鉴权是 app{appid,token,cluster} 加请求头 Authorization: Bearer;<Access Token>；
  // 音色写 voice_type，下面的预设只是常用音色，开通了别的音色可直接改写输入框。
  const doubaoApiEndpoint = "https://openspeech.bytedance.com/api/v1/tts";
  const doubaoDefaultVoice = "zh_female_wanqudashu_moon_bigtts";
  const doubaoPresetVoices = [
    { id: "zh_male_qingcang_mars_bigtts", label: "擎苍-有声阅读" },
    { id: "zh_male_wennuanahu_moon_bigtts", label: "温暖阿虎" },
    { id: "zh_male_shenyeboke_moon_bigtts", label: "深夜播客" },
    { id: "zh_male_beijingxiaoye_moon_bigtts", label: "北京小爷" },
    { id: "zh_male_yangguangqingnian_moon_bigtts", label: "阳光青年" },
    { id: "zh_male_jingqiangkanye_moon_bigtts", label: "京腔侃爷" },
    { id: "zh_male_shaonianzixin_moon_bigtts", label: "少年梓辛" },
    { id: "zh_female_wanqudashu_moon_bigtts", label: "湾曲大树" },
    { id: "zh_female_shuangkuaisisi_moon_bigtts", label: "爽快思思" },
    { id: "zh_female_kailangjiejie_moon_bigtts", label: "开朗姐姐" },
    { id: "zh_female_gaolengyujie_moon_bigtts", label: "高冷御姐" },
    { id: "zh_female_linjianvhai_moon_bigtts", label: "邻家女孩" },
    { id: "zh_female_cancan_mars_bigtts", label: "灿灿" },
    { id: "zh_female_tianmeitaozi_mars_bigtts", label: "甜美桃子" },
  ];
  const doubaoEncodings = [
    { id: "mp3", label: "mp3" },
    { id: "wav", label: "wav" },
    { id: "ogg_opus", label: "ogg_opus" },
  ];
  const cloudProviders = [
    { id: "mimo", label: "MIMO / OpenAI 兼容" },
    { id: "xfyun", label: "讯飞在线语音合成" },
    { id: "doubao", label: "豆包语音合成（火山引擎）" },
  ];
  const serverAudioDirectory = new URL("./audio-packs/server/", window.location.href);
  let serverAudioManifest;
  let serverRecording = null;
  let deviceRecording = null;
  let deviceGuideRequest;
  let deviceSynthesisToken = null;
  let devicePrewarmTimer;
  let devicePrewarming = false;
  let pendingDeviceJump;
  const prewarmedDeviceEntries = new WeakMap();
  let devicePlayback;
  let recordingOptionsRequest = 0;
  let serverPlayback;
  let cancelFilePlayback;
  let pendingFileStart;

  const offlineAudioPacks = [
    { id: "audio", label: "默认离线音色", dir: "audio-packs/audio" },
    { id: "audio-baihua-nosplit-23451", label: "白桦（整段）", dir: "audio-packs/audio-baihua-nosplit-23451" },
    { id: "audio-lingbosong", label: "聆伯松-反派老人（官方版）", dir: "audio-packs/audio-lingbosong", official: true },
  ];

  const defaultTtsConfig = {
    activeEngine: "browser",
    nativeVoice: "",
    dialogueVoice: "",
    dialogueVoiceB: "",
    rate: 1,
    volume: 1,
    offlineAudioPack: "audio",
    cloud: {
      provider: "mimo",
      baseUrl: "https://api.xiaomimimo.com/v1",
      apiKey: "",
      builtInModel: "mimo-v2.5-tts",
      voiceCloneModel: "",
      voice: defaultTtsVoice,
      voiceCloneDataUrl: "",
      userMessage: defaultTtsPrompt,
      audioFormat: "mp3",
      timeout: 120000,
      xfyun: {
        appId: "",
        apiKey: "",
        apiSecret: "",
        vcn: "x4_lingbosong_bad_talk",
        voiceLabel: "聆伯松-反派老人",
        host: "tts-api.xfyun.cn",
        sampleRate: 16000,
        speed: 50,
        volume: 50,
        pitch: 50,
        timeout: 60000,
      },
      doubao: {
        endpoint: doubaoApiEndpoint,
        appId: "",
        accessToken: "",
        cluster: "volcano_tts",
        voiceType: doubaoDefaultVoice,
        voiceLabel: "湾曲大树",
        encoding: "mp3",
        sampleRate: 24000,
        speedRatio: 1,
        loudnessRatio: 1,
        uid: "ato-assistant",
        timeout: 60000,
      },
    },
    local: {
      baseUrl: "",
      apiKey: "",
      model: "",
      voice: "",
      userMessage: "",
      timeout: 60000,
    },
  };
  let ttsConfig = loadTtsConfig();
  if (openIsolatedVoiceReader()) return;
  const ttsUi = buildTtsUi();

  const moduleNames = [
    { test: /^main$/, label: "主线剧情" },
    { test: /^hub-/, label: "分支冒险" },
    { test: /mnemos/, label: "回忆突破" },
    { test: /inward-odyssey/, label: "内蕴奥德赛" },
    { test: /dreams-of-pharos/, label: "航标梦境" },
    { test: /special-event/, label: "特殊事件" },
    { test: /rr-adventures/, label: "休整冒险" },
    { test: /ten-thousand/, label: "一万个日夜" },
    { test: /battle/, label: "战斗模块" },
  ];

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function buildEntityData(indexData, fallbackCharacterData) {
    if (indexData && Array.isArray(indexData.entities)) return indexData;
    const characters = Array.isArray(fallbackCharacterData?.characters) ? fallbackCharacterData.characters : [];
    return {
      generatedAt: fallbackCharacterData?.generatedAt || "",
      generator: fallbackCharacterData?.generator || "",
      entityCount: characters.length,
      categoryCounts: { 人物: characters.length },
      entities: characters.map((character) => ({
        ...character,
        category: "人物",
        intro: character.bioNonSpoiler || character.bio || "",
        story: character.bioSpoiler || "",
        entries: character.storyEntries || character.storyPreview || [],
      })),
    };
  }

  function loadEntityIndex() {
    if (window.STORY_ENTITY_INDEX) {
      entityData = buildEntityData(window.STORY_ENTITY_INDEX, characterData);
      initEntities();
      return Promise.resolve();
    }
    if (!entityIndexPromise) {
      entityIndexPromise = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "./data/entity-index.js?v=20261106-c123-matrix2";
        script.onload = () => {
          entityData = buildEntityData(window.STORY_ENTITY_INDEX, characterData);
          initEntities();
          resolve();
        };
        script.onerror = () => {
          entityIndexPromise = null;
          script.remove();
          reject(new Error("人物小传数据加载失败，请检查 data/entity-index.js 是否存在。"));
        };
        document.head.appendChild(script);
      });
    }
    return entityIndexPromise;
  }

  function initEntities() {
    entityLookup.clear();
    const aliasRecords = [];
    (entityData.entities || []).forEach((entity) => {
      if (!entity || !entity.id) return;
      const aliases = entityMatchAliases(entity);
      aliases.forEach((alias) => {
        const key = alias.toLowerCase();
        if (!entityLookup.has(key)) entityLookup.set(key, entity);
        aliasRecords.push({ alias, entity });
      });
    });
    entityAliases = aliasRecords
      .filter((item, index, list) => {
        const key = item.alias.toLowerCase();
        return list.findIndex((other) => other.alias.toLowerCase() === key) === index;
      })
      .sort((a, b) => b.alias.length - a.alias.length);
  }

  function entityMatchAliases(entity) {
    const source = Array.isArray(entity.matchAliases)
      ? entity.matchAliases
      : [entity.name, entity.englishName, ...(entity.aliases || [])];
    return source
      .map((alias) => String(alias || "").trim())
      .filter(isMeaningfulEntityAlias);
  }

  function isMeaningfulEntityAlias(alias) {
    const value = String(alias || "").trim();
    if (!value) return false;
    if (/^[A-Z0-9]{1,4}$/.test(value)) return false;
    if (/^[A-Za-z]{1,2}$/.test(value)) return false;
    if (/^[\u3400-\u9fff]$/.test(value)) return false;
    if (value.length > 32) return false;
    return true;
  }

  function annotateEntitiesInEscapedHtml(html) {
    if (!entityBiosEnabled || !entityAliases.length || !html) return html;
    const pattern = new RegExp(entityAliases.map((item) => escapeRegExp(escapeHtml(item.alias))).join("|"), "gi");
    return html.replace(pattern, (match, offset, source) => {
      const before = source.slice(Math.max(0, offset - 80), offset);
      const after = source.slice(offset, offset + match.length + 80);
      if (/<[^>]*$/.test(before) && !/^[^<]*>/.test(after.slice(match.length))) return match;
      if (/class="[^"]*$/.test(before) || /data-[a-z-]+="[^"]*$/i.test(before) || /href="[^"]*$/i.test(before)) return match;
      const prevChar = source[offset - 1] || "";
      const nextChar = source[offset + match.length] || "";
      if (/^[A-Za-z]/.test(match) && (/[A-Za-z]/.test(prevChar) || /[A-Za-z]/.test(nextChar))) return match;
      if (/[\u3400-\u9fff]/.test(match) && /[们的]/.test(nextChar)) return match;
      const entity = entityLookup.get(match.toLowerCase());
      if (!entity) return match;
      return `<button class="character-link entity-link" type="button" data-entity-id="${escapeAttribute(entity.id)}">${match}</button>`;
    });
  }

  function annotateEntityTextNodes(root) {
    if (!entityBiosEnabled || !entityAliases.length || !root) return;
    const pattern = new RegExp(entityAliases.map((item) => escapeRegExp(item.alias)).join("|"), "gi");
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        pattern.lastIndex = 0;
        if (!parent || !node.nodeValue || !pattern.test(node.nodeValue)) return NodeFilter.FILTER_REJECT;
        pattern.lastIndex = 0;
        if (parent.closest("button, a, script, style, textarea, select, [data-entity-id], [data-id], [data-page-viewer], [data-ato-mm-item]")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    nodes.forEach((node) => {
      const text = node.nodeValue || "";
      const fragment = document.createDocumentFragment();
      let lastIndex = 0;
      let match;
      pattern.lastIndex = 0;
      while ((match = pattern.exec(text)) !== null) {
        const label = match[0];
        const prevChar = text[match.index - 1] || "";
        const nextChar = text[match.index + label.length] || "";
        const entity = entityLookup.get(label.toLowerCase());
        if (!entity
          || (/^[A-Za-z]/.test(label) && (/[A-Za-z]/.test(prevChar) || /[A-Za-z]/.test(nextChar)))
          || (/[\u3400-\u9fff]/.test(label) && /[们的]/.test(nextChar))) {
          continue;
        }
        if (match.index > lastIndex) fragment.append(document.createTextNode(text.slice(lastIndex, match.index)));
        const button = document.createElement("button");
        button.className = "character-link entity-link";
        button.type = "button";
        button.dataset.entityId = entity.id;
        button.textContent = label;
        fragment.append(button);
        lastIndex = match.index + label.length;
      }
      if (lastIndex === 0) return;
      if (lastIndex < text.length) fragment.append(document.createTextNode(text.slice(lastIndex)));
      node.replaceWith(fragment);
    });
  }

  function updateEntityBioToggle() {
    if (!entityBioToggle) return;
    entityBioToggle.textContent = `人物小传：${entityBiosEnabled ? "开" : "关"}`;
    entityBioToggle.setAttribute("aria-pressed", entityBiosEnabled ? "true" : "false");
    entityBioToggle.classList.toggle("active", entityBiosEnabled);
  }

  async function toggleEntityBios() {
    if (!entityBioToggle) return;
    if (!entityBiosEnabled) {
      if (!(entityData.entities || []).length) {
        entityBioToggle.disabled = true;
        entityBioToggle.textContent = "人物小传：加载中…";
        try {
          await loadEntityIndex();
        } catch (error) {
          entityBioToggle.disabled = false;
          updateEntityBioToggle();
          window.alert(error.message || String(error));
          return;
        }
        entityBioToggle.disabled = false;
      }
      const accepted = window.confirm(
        "人物小传为 AI 生成，仅用于提醒人物大致是谁，不保证正确；同时非剧透部分也可能包含剧透。\n\n请在明白上述风险后再打开人物小传。"
      );
      if (!accepted) {
        updateEntityBioToggle();
        return;
      }
    }
    entityBiosEnabled = !entityBiosEnabled;
    if (!entityBiosEnabled) closeEntityBio();
    updateEntityBioToggle();
    if (activeEntry) renderStory(activeEntry);
  }

  function normalizeQuery(value) {
    return value.trim().toLowerCase();
  }

  function englishEntryTitle(entry) {
    if (entry.englishTitle) return entry.englishTitle;
    if (entry.title && !/[\u3400-\u9fff]/.test(entry.title)) return entry.title;
    return window.ATO_ENGLISH?.exact(entry.title || "") || "Story paragraph";
  }
  function searchEntryContent(entry, book) {
    if (storyVersion === "English") return { title: englishEntryTitle(entry), text: entry.englishText || entry.originalText || "" };
    if (storyVersion === "官方版" && supportsOfficialVersion(book)) {
      const official = officialEntries.get(`${book.id}:${entry.key}`);
      return { title: official?.officialTitle || entry.title, text: official?.officialText || "" };
    }
    return { title: entry.title, text: entry.text || "" };
  }

  function buildVersionData(official) {
    if (!official || !fanData?.books) return fanData;
    // These source-transcribed paragraphs have no counterpart in the fan index.
    const chaptersByKey = {
      "c1-7-official-0002": "hub-05-uneasy-rests-the-head",
      "c2-3-official-0038": "hub-02-the-other-thermopylae",
      "c3-7-official-0027": "hub-05-cant-go-back",
    };
    return { ...fanData, books: fanData.books.map((book) => {
      const entries = book.entries.slice();
      const sourceBook = officialData.books.find((item) => item.id === book.id);
      for (const source of sourceBook?.entries || []) {
        if (entries.some((entry) => entry.key === source.key)) continue;
        const chapterKey = source.chapterKey || chaptersByKey[source.key];
        const chapter = book.chapters.find((item) => item.key === chapterKey);
        if (!chapter) continue;
        const text = source.officialText || "";
        const next = entries.find((entry) => entry.chapterKey === chapterKey && entry.id > source.id);
        const peers = entries.filter((entry) => entry.chapterKey === chapterKey);
        entries.push({
          key: source.key, id: source.id, chapterKey, chapter: chapter.title,
          title: source.officialTitle || source.id, text,
          officialOnly: true,
          order: next ? next.order - 0.5 : Math.max(0, ...peers.map((entry) => entry.order)) + 0.5,
          links: [...new Set(text.match(/\b\d{4}\b/g) || [])],
        });
      }
      entries.sort((a, b) => a.order - b.order);
      return { ...book, entries, entryCount: entries.length };
    }) };
  }

  function loadOfficialData() {
    if (window.STORYBOOK_OFFICIAL_DATA) {
      officialData = window.STORYBOOK_OFFICIAL_DATA;
      indexOfficialData();
      return Promise.resolve();
    }
    if (!officialDataPromise) {
      officialDataPromise = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "./data/storybook-official-data.js?v=20261006-official-c45-1";
        script.onload = () => {
          officialData = window.STORYBOOK_OFFICIAL_DATA || { books: [] };
          indexOfficialData();
          resolve();
        };
        script.onerror = () => {
          officialDataPromise = null;
          script.remove();
          reject(new Error("官方版故事数据加载失败，请确认已导入官方版资源包。"));
        };
        document.head.appendChild(script);
      });
    }
    return officialDataPromise;
  }

  function currentBook() {
    const book = data.books.find((item) => item.id === bookSelect.value) || data.books[0];
    const cycleId = String(book?.id || "").replace(/\.5$/, "");
    const themedCycle = ["c1", "c2", "c3", "c4", "c5"].includes(cycleId) ? cycleId : "";
    if (document.body.dataset.cycle !== themedCycle) document.body.dataset.cycle = themedCycle;
    window.ATO_CYCLE_SYMBOLS?.setModuleLogo(storyMark, "story", "../../");
    updateRecordLinks(cycleId);
    return book;
  }

  function updateRecordLinks(cycleId) {
    const voyage = window.ATO_VOYAGE;
    const selector = voyage?.current() ? "[data-cycle-link], [data-story-side-record]" : "[data-cycle-link]";
    for (const link of document.querySelectorAll(selector)) {
      const url = new URL(link.href);
      if (cycleId) url.searchParams.set("cycle", cycleId);
      link.href = voyage?.storyRecordUrl(url.href) || url.href;
    }
  }

  function selectedChapterKey() {
    return chapterSelect.value || "all";
  }

  function selectedEncounterKey() {
    return encounterSelect.value || "all";
  }

  function chapterDisplayName(chapter) {
    const found = moduleNames.find((item) => item.test.test(chapter.key));
    if (!found) return chapter.title;
    if (/^(?:rr-adventures|dreams-of-pharos)$/.test(chapter.key)) return found.label;
    if (chapter.key.startsWith("hub-")) {
      const title = chapter.title.replace(/^(?:Hub|冒险枢纽|冒险中枢|枢纽)\s*/i, "");
      return `${found.label} · ${title}`;
    }
    return `${found.label} · ${chapter.title}`;
  }

  function entryChapterLabel(entry) {
    if (entry.chapterKey === "rr-adventures") return "休整冒险";
    if (entry.chapterKey === "dreams-of-pharos") return "航标梦境";
    return entry.chapter?.replace(/冒险枢纽|冒险中枢/g, "分支冒险") || "未命名模块";
  }

  function currentChapterEntries(book = currentBook()) {
    const key = selectedChapterKey();
    if (key === "all") return book.entries;
    return book.entries.filter((entry) => entry.chapterKey === key);
  }

  function currentScopedEntries(book = currentBook()) {
    const encounterKey = selectedEncounterKey();
    const entries = currentChapterEntries(book);
    if (encounterKey === "all") return entries;
    return entries.filter((entry) => entry.encounterKey === encounterKey);
  }

  function normalizeDeepLinkValue(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, "-")
      .replace(/[()?:!,.，。！？：；、]/g, "")
      .replace(/-+/g, "-");
  }

  function resolveBookId(value) {
    const normalized = normalizeDeepLinkValue(value);
    const found = data.books.find((book) => {
      return normalizeDeepLinkValue(book.id) === normalized || normalizeDeepLinkValue(book.title) === normalized;
    });
    return found ? found.id : "";
  }

  function resolveChapterKey(book, value) {
    const normalized = normalizeDeepLinkValue(value);
    if (!normalized || normalized === "all") return "";
    const aliases = {
      "main-story": "main",
      "main": "main",
      "story": "main",
      "主线": "main",
      "主线故事": "main",
      "hub": "hub-",
      "adventure-hub": "hub-",
      "adventure": "hub-",
      "冒险": "hub-",
      "冒险中枢": "hub-",
      "中枢": "hub-",
      "rr": "rr-adventures",
      "r-r": "rr-adventures",
      "r-and-r": "rr-adventures",
      "r&r": "rr-adventures",
      "休整": "rr-adventures",
      "rr冒险": "rr-adventures",
      "special": "special-events",
      "special-event": "special-events",
      "special-events": "special-events",
      "特殊": "special-events",
      "特殊事件": "special-events",
      "battle": "battle",
      "战斗": "battle",
      // 回忆突破的章节键各循环不一致（c2 是单数 mnemos-breakthrough），
      // 主控台和地图提醒都按复数写：用前缀别名落到当前故事书自己的那章。
      "mnemos": "mnemos-",
      "mnemos-breakthrough": "mnemos-",
      "mnemos-breakthroughs": "mnemos-",
      "回忆突破": "mnemos-",
    };
    const alias = aliases[normalized];
    if (alias) {
      const foundByAlias = book.chapters.find((chapter) => {
        return alias.endsWith("-") ? chapter.key.startsWith(alias) : chapter.key === alias;
      });
      if (foundByAlias) return foundByAlias.key;
    }
    const found = book.chapters.find((chapter) => {
      const key = normalizeDeepLinkValue(chapter.key);
      const title = normalizeDeepLinkValue(chapter.title);
      return key === normalized || title === normalized || key.includes(normalized) || title.includes(normalized);
    });
    return found ? found.key : "";
  }

  function resolveEncounterKey(book, value) {
    const normalized = normalizeDeepLinkValue(value);
    if (!normalized || normalized === "all") return "";
    const entries = currentChapterEntries(book);
    const found = entries.find((entry) => {
      const key = normalizeDeepLinkValue(entry.encounterKey);
      const title = normalizeDeepLinkValue(entry.encounter);
      const id = normalizeDeepLinkValue(entry.id);
      return key === normalized || title === normalized || id === normalized
        || key.includes(normalized) || title.includes(normalized) || id.includes(normalized);
    });
    return found ? found.encounterKey : "";
  }

  function readDeepLinkTarget(params) {
    return {
      bookId: resolveBookId(params.get("book") || window.location.hash.replace(/^#/, "")),
      chapterKey: params.get("chapter") || params.get("module") || "",
      encounterKey: params.get("encounter") || params.get("battle") || "",
      entryId: params.get("entry") || params.get("id") || "",
      entryKey: params.get("key") || "",
      cardFace: params.get("face") || "",
      query: params.get("q") || params.get("search") || "",
    };
  }

  function entryFromDeepLink(book, target) {
    if (/^[1-9][AB]$/.test(target.cardFace) && /^(?:story|doom)-card$/.test(selectedChapterKey())) {
      const entries = currentChapterEntries(book);
      const index = entries.findIndex(entry => entry.title.startsWith(target.cardFace + " "));
      // Some books split the rules into the heading immediately below the card's title.
      const next = index >= 0 || target.cardFace === "1A" ? entries[index + 1] : null;
      const rules = next && /^规则(?:\s|$)/.test(next.title) ? next : entries[index];
      if (rules) return rules;
    }

    if (target.entryKey) {
      const byKey = book.entries.find((entry) => entry.key === target.entryKey);
      return byKey || null;
    }

    if (target.entryId) {
      return preferredEntry(book, target.entryId, {
        bookId: book.id,
        chapterKey: selectedChapterKey(),
        encounterKey: selectedEncounterKey() === "all" ? "" : selectedEncounterKey(),
      });
    }

    const scoped = currentScopedEntries(book);
    return scoped[0] || null;
  }

  function entriesById(book, id) {
    const exact = book.entries.filter((entry) => entry.id === id);
    if (exact.length) return exact;
    if (/^M\d+$/i.test(id)) {
      const number = id.slice(1).replace(/^0+/, "") || "0";
      const normalized = `M${number.padStart(3, "0")}`;
      return book.entries.filter((entry) => entry.id === normalized);
    }
    return [];
  }

  // 深链里的「短号」：主控台和地图提醒用箱号 / 编号跳转（12、1-2、α、Ω…），
  // 但多数循环的条目 id 是「编号 + slug」——c1 的内蕴奥德赛是 12-the-argonites、
  // c3 的冒险中枢是 1-2-turf-laws、c1 的 α 箱子更是只写在标题里。
  // 精确 id 查不到时按 id 前缀、再按标题前缀在指定章节内匹配；缺了这一层，
  // 深链会静默回落到该章第一条（表现就是「按钮不跟着进度跳」）。
  function normalizeShortIdValue(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[\u2010-\u2015\u2212]/g, "-")
      .replace(/[\s_]+/g, "-")
      .replace(/[|｜()（）?:!,.，。！？：；、]/g, "");
  }

  function normalizeShortIdTitle(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[\u2010-\u2015\u2212]/g, "-")
      .replace(/[|｜()（）?:!,.，。！？：；、]/g, " ")
      .replace(/\s+/g, " ");
  }

  function entriesByShortId(book, id, options = {}) {
    const value = normalizeShortIdValue(id);
    if (!value || /^m\d+$/.test(value)) return [];
    // 只在明确知道章节时兜底：否则「12」这类短号可能命中别的模块。
    const chapterKey = "chapterKey" in options
      ? options.chapterKey
      : (activeEntry?.chapterKey || (selectedChapterKey() === "all" ? "" : selectedChapterKey()));
    if (!chapterKey || chapterKey === "all") return [];
    const scoped = book.entries.filter((entry) => entry.chapterKey === chapterKey);

    const idMatches = scoped.filter((entry) => normalizeShortIdValue(entry.id).startsWith(`${value}-`));
    if (idMatches.length) {
      // c1 冒险中枢把编号写重复了（1-2 → 1-2-1-2-the-pilgrimage-family），
      // 优先取编号后面直接接 slug 的那个，避免命中最短却不相干的 id。
      const slugFirst = idMatches.filter((entry) => !/^\d/.test(normalizeShortIdValue(entry.id).slice(value.length + 1)));
      return (slugFirst.length ? slugFirst : idMatches)
        .slice()
        .sort((a, b) => String(a.id).length - String(b.id).length || a.order - b.order);
    }

    return scoped
      .filter((entry) => {
        const title = normalizeShortIdTitle(entry.title);
        return title === value || title.startsWith(`${value} `);
      })
      .sort((a, b) => String(a.title).length - String(b.title).length || a.order - b.order);
  }

  function hasEntryContent(entry) {
    return !!String(entry?.text || "").trim() || (Array.isArray(entry?.links) && entry.links.length > 0);
  }

  function preferEntriesWithContent(entries) {
    if (!entries.length) return entries;
    return entries.slice().sort((a, b) => {
      const aHasContent = hasEntryContent(a) ? 0 : 1;
      const bHasContent = hasEntryContent(b) ? 0 : 1;
      return aHasContent - bHasContent || a.order - b.order;
    });
  }

  function preferredEntry(book, id, options = {}) {
    let matches = preferEntriesWithContent(entriesById(book, id));
    if (!matches.length) matches = preferEntriesWithContent(entriesByShortId(book, id, options));
    if (!matches.length) return null;

    if (options.bookId && options.bookId !== book.id) return null;

    if (options.chapterHint === "main") {
      const mainMatch = matches.find((entry) => entry.chapterKey === "main");
      if (mainMatch) return mainMatch;
    }

    if (options.entryKey) {
      const exact = matches.find((entry) => entry.key === options.entryKey);
      return exact || null;
    }

    if (options.chapterKey) {
      const sameChapterAndEncounter = matches.find((entry) => {
        return entry.chapterKey === options.chapterKey && (!options.encounterKey || entry.encounterKey === options.encounterKey);
      });
      if (sameChapterAndEncounter) return sameChapterAndEncounter;
    }

    if (activeEntry) {
      const sameChapter = matches.find((entry) => entry.chapterKey === activeEntry.chapterKey);
      if (sameChapter) {
        if (activeEntry.encounterKey) {
          const sameEncounter = matches.find((entry) => {
            return entry.chapterKey === activeEntry.chapterKey && entry.encounterKey === activeEntry.encounterKey;
          });
          if (sameEncounter) return sameEncounter;
        }
        return sameChapter;
      }
    }

    const selectedChapter = selectedChapterKey();
    if (selectedChapter !== "all") {
      const inSelected = matches.find((entry) => entry.chapterKey === selectedChapter);
      if (inSelected) return inSelected;
    }

    return matches[0];
  }

  function sortForCurrentContext(entries) {
    const chapterKey = activeEntry ? activeEntry.chapterKey : selectedChapterKey();
    const encounterKey = activeEntry ? activeEntry.encounterKey : selectedEncounterKey();
    return entries.slice().sort((a, b) => {
      const aChapter = a.chapterKey === chapterKey ? 0 : 1;
      const bChapter = b.chapterKey === chapterKey ? 0 : 1;
      const aEncounter = encounterKey !== "all" && a.encounterKey === encounterKey ? 0 : 1;
      const bEncounter = encounterKey !== "all" && b.encounterKey === encounterKey ? 0 : 1;
      return aChapter - bChapter || aEncounter - bEncounter || a.order - b.order;
    });
  }

  function searchEntries(query) {
    const book = currentBook();
    const scopedEntries = currentScopedEntries(book);
    const q = normalizeQuery(query);

    if (!q) return scopedEntries.slice(0, 80);

    if (/^\d{1,4}$/.test(q)) {
      const ids = [...new Set([q, q.padStart(4, "0")])];
      const exactInScope = scopedEntries.filter((entry) => ids.includes(entry.id));
      if (exactInScope.length) return preferEntriesWithContent(sortForCurrentContext(exactInScope));
      return preferEntriesWithContent(sortForCurrentContext(book.entries.filter((entry) => ids.includes(entry.id))));
    }

    if (/^M\d+$/i.test(q)) {
      return sortForCurrentContext(entriesById(book, q.toUpperCase()));
    }

    const titleMatches = [];
    const bodyMatches = [];
    const sectionMatches = [];
    book.entries.forEach((entry) => {
      const content = searchEntryContent(entry, book);
      const correctedTitle = entry.chapterKey === "dreams-of-pharos" ? storyTitleText(entry) : "";
      if (`${entry.id} ${content.title} ${correctedTitle} ${entry.englishTitle || ""}`.toLowerCase().includes(q)) {
        titleMatches.push(entry);
      } else if (`${content.text} ${storyVersion === "民间版" ? entry.originalText || "" : ""}`.toLowerCase().includes(q)) {
        bodyMatches.push(entry);
      } else if (`${entry.chapter} ${entry.encounter || ""} ${entry.section || ""}`.toLowerCase().includes(q)) {
        sectionMatches.push(entry);
      }
    });
    return [
      ...sortForCurrentContext(titleMatches),
      ...sortForCurrentContext(bodyMatches),
      ...sortForCurrentContext(sectionMatches),
    ];
  }

  function renderResults(entries) {
    resultList.innerHTML = "";
    if (!entries.length) {
      resultList.innerHTML = '<div class="empty">没有找到匹配段落</div>';
      return;
    }

    const book = currentBook();
    function appendBatch(start) {
      const end = Math.min(start + 100, entries.length);
      const fragment = document.createDocumentFragment();
      entries.slice(start, end).forEach((entry) => {
        const content = searchEntryContent(entry, book);
        const section = entry.encounter ? `${entryChapterLabel(entry)} / ${entry.encounter}` : entryChapterLabel(entry);
        const safeList = book.id === "c1";
        const title = safeList ? entry.id : entry.chapterKey === "dreams-of-pharos"
          ? storyTitleText(entry)
          : `${entry.id} · ${content.title || "故事段落"}`;
        const button = document.createElement("button");
        button.type = "button";
        button.className = `result-item${activeEntry && entry.key === activeEntry.key ? " active" : ""}`;
        const previewText = (window.ATO_STORY_MARKS?.strip?.(content.text) || content.text)
          .replace(/\s+/g, " ").slice(0, 72);
        button.innerHTML = `
          <span class="result-id">${escapeHtml(title)}</span>
          <span class="result-section">${escapeHtml(section)}</span>
        `;
        button.addEventListener("click", () => showEntry(entry, true));
        if (!safeList) {
          button.insertAdjacentHTML("beforeend", `<span class="result-preview">${escapeHtml(previewText)}</span>`);
          fragment.appendChild(button);
          return;
        }
        const row = document.createElement("div");
        row.className = "result-row";
        row.appendChild(button);
        const excerpt = entry.chapterKey === "dreams-of-pharos"
          ? `${storyTitleText(entry)} · ${previewText}` : previewText;
        if (excerpt) {
          const toggle = document.createElement("button");
          const preview = document.createElement("p");
          toggle.type = "button";
          toggle.className = "result-disclosure";
          toggle.textContent = storyVersion === "English" ? "Preview" : "摘要";
          toggle.setAttribute("aria-label", `${entry.id} · ${toggle.textContent}`);
          toggle.setAttribute("aria-expanded", "false");
          preview.id = `story-preview-${entry.key}`;
          preview.hidden = true;
          toggle.setAttribute("aria-controls", preview.id);
          toggle.addEventListener("click", () => {
            const expand = preview.hidden;
            preview.textContent = expand ? excerpt : "";
            preview.hidden = !expand;
            toggle.setAttribute("aria-expanded", String(expand));
          });
          row.append(toggle, preview);
        }
        fragment.appendChild(row);
      });
      resultList.appendChild(fragment);
      if (end < entries.length) {
        const more = document.createElement("button");
        more.type = "button";
        more.className = "result-item";
        more.textContent = `显示更多（剩余 ${entries.length - end} 条）`;
        more.addEventListener("click", () => {
          more.remove();
          appendBatch(end);
        });
        resultList.appendChild(more);
      }
    }
    appendBatch(0);
  }

  function linkify(text, book) {
    const knownIds = new Set(book.entries.map((entry) => entry.id));
    const pattern = /((?:主线故事|Main Story)[^0-9A-Z]{0,20})?(M\d{3,4}|\d{4})/g;
    let html = "";
    let lastIndex = 0;
    let match;

    function resolveId(raw) {
      if (knownIds.has(raw)) return raw;
      if (/^M\d+$/i.test(raw)) {
        const number = raw.slice(1).replace(/^0+/, "") || "0";
        const normalized = `M${number.padStart(3, "0")}`;
        if (knownIds.has(normalized)) return normalized;
      }
      return null;
    }

    while ((match = pattern.exec(text)) !== null) {
      const prefix = match[1] || "";
      const rawId = match[2];
      const resolved = resolveId(rawId);
      const idStart = match.index + match[0].indexOf(rawId);

      html += annotateEntitiesInEscapedHtml(escapeHtml(text.slice(lastIndex, idStart)));
      if (resolved) {
        const hint = prefix ? ' data-chapter-hint="main"' : "";
        html += `<button class="jump-link" type="button" data-id="${resolved}"${hint}>${escapeHtml(rawId)}</button>`;
      } else {
        html += annotateEntitiesInEscapedHtml(escapeHtml(rawId));
      }
      lastIndex = pattern.lastIndex;
    }

    html += annotateEntitiesInEscapedHtml(escapeHtml(text.slice(lastIndex)));
    return html;
  }

  function populateChapters(book, preferredKey) {
    chapterSelect.innerHTML = "";

    const allOption = document.createElement("option");
    allOption.value = "all";
    allOption.textContent = `全部模块 (${book.entryCount})`;
    chapterSelect.appendChild(allOption);

    book.chapters.forEach((chapter) => {
      const count = book.entries.filter((entry) => entry.chapterKey === chapter.key).length;
      if (!count) return;
      const option = document.createElement("option");
      option.value = chapter.key;
      option.textContent = `${chapterDisplayName(chapter)} (${count})`;
      chapterSelect.appendChild(option);
    });

    chapterSelect.value = preferredKey || (book.chapters.find((chapter) => chapter.key === "main") ? "main" : "all");
    populateEncounters(book);
    updateChapterSummary();
  }

  function populateEncounters(book, preferredKey) {
    encounterSelect.innerHTML = "";
    const chapterEntries = currentChapterEntries(book);
    const encounters = [];
    const seen = new Set();

    chapterEntries.forEach((entry) => {
      if (!entry.encounterKey || seen.has(entry.encounterKey)) return;
      seen.add(entry.encounterKey);
      encounters.push({
        key: entry.encounterKey,
        title: entry.encounter || entry.title,
        order: entry.order,
      });
    });

    const allOption = document.createElement("option");
    allOption.value = "all";
    allOption.textContent = "不按入口层筛选";
    encounterSelect.appendChild(allOption);

    encounters
      .sort((a, b) => a.order - b.order)
      .forEach((encounter) => {
        const count = chapterEntries.filter((entry) => entry.encounterKey === encounter.key).length;
        const option = document.createElement("option");
        option.value = encounter.key;
        option.textContent = `${encounter.title} (${count})`;
        encounterSelect.appendChild(option);
      });

    encounterSelect.disabled = encounters.length === 0;
    encounterSelect.value = preferredKey || "all";
  }

  function renderBattleShortcuts(book = currentBook()) {
    battleShortcutPanel.innerHTML = "";
    battleShortcutPanel.hidden = selectedChapterKey() !== "battle";
    if (battleShortcutPanel.hidden) return;

    const seen = new Set();
    const encounters = [];
    book.entries
      .filter((entry) => entry.chapterKey === "battle" && entry.encounterKey)
      .forEach((entry) => {
        if (seen.has(entry.encounterKey)) return;
        seen.add(entry.encounterKey);
        encounters.push({
          key: entry.encounterKey,
          title: entry.encounter || entry.title || entry.encounterKey,
          order: entry.order,
        });
      });

    if (!encounters.length) return;

    const title = document.createElement("div");
    title.className = "battle-shortcuts-title";
    title.textContent = "战斗入口";
    battleShortcutPanel.appendChild(title);

    encounters
      .sort((a, b) => a.order - b.order)
      .forEach((encounter) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `battle-shortcut${selectedEncounterKey() === encounter.key ? " active" : ""}`;
        button.textContent = encounter.title;
        button.addEventListener("click", () => {
          encounterSelect.value = encounter.key;
          searchInput.value = "";
          updateChapterSummary();
          showFirstInScope();
        });
        battleShortcutPanel.appendChild(button);
      });
  }

  function updateChapterSummary() {
    const book = currentBook();
    const count = currentScopedEntries(book).length;
    const chapterKey = selectedChapterKey();
    renderBattleShortcuts(book);
    if (chapterKey === "all") {
      chapterSummary.textContent = `全部模块 · ${count} 个段落`;
      return;
    }

    const chapter = book.chapters.find((item) => item.key === chapterKey);
    const encounterText = selectedEncounterKey() === "all"
      ? ""
      : ` / ${encounterSelect.options[encounterSelect.selectedIndex]?.textContent || selectedEncounterKey()}`;

    chapterSummary.textContent = `${chapter ? chapterDisplayName(chapter) : chapterKey}${encounterText} · ${count} 个段落`;
  }

  function renderLinkPanel(entry) {
    linkPanel.innerHTML = "";
    const links = Array.isArray(entry.links) ? entry.links : [];
    if (!links.length) return;

    links.forEach((id) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "link-chip";
      button.textContent = `跳转 ${id}`;
      ["pointerenter", "pointerdown", "focus"].forEach((eventName) => {
        button.addEventListener(eventName, () => prewarmJumpTarget(id, {
          chapterKey: entry.chapterKey,
          encounterKey: entry.encounterKey,
        }));
      });
      button.addEventListener("click", () => jumpToId(id));
      linkPanel.appendChild(button);
    });
  }

  function loadTtsConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(ttsStorageKey) || "{}");
      const config = {
        ...defaultTtsConfig,
        ...saved,
        cloud: {
          ...defaultTtsConfig.cloud,
          ...(saved.cloud || {}),
          xfyun: { ...defaultTtsConfig.cloud.xfyun, ...((saved.cloud || {}).xfyun || {}) },
          doubao: { ...defaultTtsConfig.cloud.doubao, ...((saved.cloud || {}).doubao || {}) },
        },
        local: { ...defaultTtsConfig.local, ...(saved.local || {}) },
      };
      if (configureHostedVoice && (config.activeEngine === "server" || (config.activeEngine === "device" && !hostedVoicePack))) {
        config.activeEngine = "browser";
      }
      if (!config.cloud.baseUrl || /api\.mimo-v2\.com/i.test(config.cloud.baseUrl) || /127\.0\.0\.1:8788|localhost:8788/i.test(config.cloud.baseUrl)) {
        config.cloud.baseUrl = defaultTtsConfig.cloud.baseUrl;
      }
      if (!config.cloud.builtInModel) config.cloud.builtInModel = defaultTtsConfig.cloud.builtInModel;
      if (!config.cloud.voice || legacyDefaultTtsVoices.includes(config.cloud.voice)) {
        config.cloud.voice = defaultTtsConfig.cloud.voice;
      }
      if (!config.cloud.userMessage || legacyDefaultTtsPrompts.includes(config.cloud.userMessage)) {
        config.cloud.userMessage = defaultTtsConfig.cloud.userMessage;
      }
      if (!config.cloud.audioFormat || config.cloud.audioFormat === "wav") config.cloud.audioFormat = defaultTtsConfig.cloud.audioFormat;
      if (!offlineAudioPacks.some((pack) => pack.id === config.offlineAudioPack)) {
        config.offlineAudioPack = defaultTtsConfig.offlineAudioPack;
      }
      return config;
    } catch (error) {
      return JSON.parse(JSON.stringify(defaultTtsConfig));
    }
  }

  function saveTtsConfig() {
    localStorage.setItem(ttsStorageKey, JSON.stringify(ttsConfig));
  }

  function openIsolatedVoiceReader() {
    if (!hostedVoicePack || ttsConfig.activeEngine !== "device" || window.crossOriginIsolated) return false;
    const url = new URL(location.href);
    if (url.searchParams.get("localVoice") === "1") return false;
    url.searchParams.set("localVoice", "1");
    location.replace(url.href);
    return true;
  }

  function buildTtsUi() {
    const engineSelect = document.createElement("select");
    engineSelect.id = "ttsEngine";
    engineSelect.className = "tts-select";
    engineSelect.innerHTML = `
      <option value="browser">浏览器语音</option>
      ${configureHostedVoice ? "" : '<option value="server">服务端录音</option>'}
      ${!configureHostedVoice || hostedVoicePack ? '<option value="device">下载音色包 · 本机合成</option>' : ""}
      <option value="offline">离线保存音频</option>
      <option value="local">本地部署</option>
      <option value="cloud">云端 API</option>
    `;
    engineSelect.value = ttsConfig.activeEngine;

    const configButton = document.querySelector("#ttsConfigButton");

    const overlay = document.createElement("div");
    overlay.id = "ttsConfigOverlay";
    overlay.className = "tts-overlay";
    overlay.hidden = true;

    const cloneInput = document.createElement("input");
    cloneInput.type = "file";
    cloneInput.accept = "audio/*";
    cloneInput.hidden = true;

    const importInput = document.createElement("input");
    importInput.type = "file";
    importInput.accept = "application/json,.json";
    importInput.hidden = true;

    const quickConfig = document.querySelector("#ttsQuickConfig");
    const engineField = document.createElement("label");
    engineField.className = "tts-quick-field";
    engineField.innerHTML = "<span>朗读方式</span>";
    engineField.append(engineSelect);
    const voiceField = document.createElement("label");
    voiceField.className = "tts-quick-field";
    voiceField.innerHTML = "<span>音色</span>";
    voiceField.append(ttsVoice);
    quickConfig.append(engineField, voiceField);
    for (const { select, label } of dialogueVoiceFields) {
      const field = document.createElement("label");
      field.className = "tts-quick-field tts-dialogue-field";
      const title = document.createElement("span");
      title.textContent = label;
      field.append(title, select);
      field.hidden = true;
      quickConfig.append(field);
    }
    document.body.append(overlay, cloneInput, importInput);
    return { engineSelect, configButton, overlay, cloneInput, importInput };
  }

  function getEngineStatusLabel() {
    if (ttsConfig.activeEngine === "browser") return "浏览器语音";
    if (ttsConfig.activeEngine === "server") return "服务端录音";
    if (ttsConfig.activeEngine === "device") return "本机合成";
    if (ttsConfig.activeEngine === "offline") {
      const pack = offlineAudioPacks.find((item) => item.id === ttsConfig.offlineAudioPack) || offlineAudioPacks[0];
      return `离线保存音频 [${pack.label}]`;
    }
    if (ttsConfig.activeEngine === "local") return `本地部署 [${ttsConfig.local.model || "未配置"}]`;
    if (cloudProvider() === "xfyun") {
      const xf = ttsConfig.cloud.xfyun || {};
      const name = xf.voiceLabel || xf.vcn || "动态音色";
      if (!isXfyunConfigured(xf)) return "云端 API·讯飞 [未配置账号]";
      return `云端 API·讯飞 [${name}]`;
    }
    if (cloudProvider() === "doubao") {
      const db = doubaoConfig();
      if (!isDoubaoConfigured(db)) return "云端 API·豆包 [未配置账号]";
      return `云端 API·豆包 [${doubaoVoiceLabel(db)}]`;
    }
    if (ttsConfig.cloud.voiceCloneDataUrl) return "云端 API [已导入克隆音色]";
    return `云端 API [${ttsConfig.cloud.voice || "动态音色"}]`;
  }

  function renderTtsStatus() {
    const body = document.querySelector("#ttsStatusBody");
    if (!body?.closest("details")?.open) return;
    body.innerHTML = statusEntries.length
      ? statusEntries.map((item) => `
          <div class="tts-status-row ${item.level}">
            <span>${escapeHtml(item.time)}</span>
            <p>${escapeHtml(item.message)}</p>
          </div>
        `).join("")
      : '<div class="tts-status-empty">暂无朗读记录。</div>';
  }

  function pushTtsStatus(message, level = "info") {
    const time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    const prev = statusEntries[0];
    if (prev && prev.level === level && prev.message === message) {
      prev.time = time;
    } else {
      statusEntries.unshift({ time, level, message });
      if (statusEntries.length > 8) statusEntries.length = 8;
    }
    renderTtsStatus();
  }

  function normalizeBaseUrl(url) {
    const trimmed = (url || "").trim().replace(/\/+$/, "");
    if (!trimmed) return "";
    return /\/v1$/i.test(trimmed) ? trimmed : `${trimmed}/v1`;
  }

  function decodeBase64Audio(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function clearActiveAudio(audio = activeAudio, audioUrl = activeAudioUrl) {
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      if (activeAudio === audio) activeAudio = null;
    }
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      if (activeAudioUrl === audioUrl) activeAudioUrl = "";
    }
  }

  function updateSpeechControls() {
    document.body.classList.toggle("story-speaking", isSpeaking);
    ttsButton.textContent = isSpeaking ? "停止" : "朗读";
    if (!ttsPauseButton) return;
    ttsPauseButton.hidden = !isSpeaking;
    ttsPauseButton.textContent = isSpeechPaused ? "继续" : "暂停";
    ttsPauseButton.title = isSpeechPaused ? "继续朗读" : "暂停朗读";
    ttsPauseButton.setAttribute("aria-pressed", String(isSpeechPaused));
    const sample = document.querySelector("#ttsRecordingExcerpt");
    if (sample) sample.disabled = isSpeaking;
  }

  function beginSpeech() {
    isSpeaking = true;
    isSpeechPaused = false;
    updateSpeechControls();
  }

  function applyPendingSpeechPause() {
    if (!isSpeechPaused) return;
    if (activeAudio && !activeAudio.paused) activeAudio.pause();
    if (ttsConfig.activeEngine !== "device" && window.speechSynthesis && !window.speechSynthesis.paused) window.speechSynthesis.pause();
  }

  function toggleSpeechPause() {
    if (!isSpeaking) return;
    isSpeechPaused = !isSpeechPaused;
    if (devicePlayback) {
      devicePlayback.setPaused(isSpeechPaused);
      if (isSpeechPaused) recordingNotice("本机朗读已暂停");
    } else if (activeAudio) {
      if (pendingFileStart !== activeAudio) {
        if (isSpeechPaused) activeAudio.pause();
        else activeAudio.play().catch((error) => {
          pushTtsStatus(`继续朗读失败：${String(error.message || error)}`, "error");
        });
      }
    } else if (activeNativeTts && window.ATOAndroid) {
      if (isSpeechPaused) window.ATOAndroid.pauseStoryTts();
      else window.ATOAndroid.resumeStoryTts();
    } else if (ttsConfig.activeEngine !== "device" && window.speechSynthesis) {
      if (isSpeechPaused) window.speechSynthesis.pause();
      else window.speechSynthesis.resume();
    }
    if (serverPlayback?.token === activeSpeechToken) {
      recordingNotice(isSpeechPaused ? "服务端录音已暂停" : serverPlayback.label);
    }
    updateSpeechControls();
  }

  function manifestAudioBaseUrl() {
    const pack = offlineAudioPacks.find((item) => item.id === ttsConfig.offlineAudioPack) || offlineAudioPacks[0];
    return new URL(`./${pack.dir}/`, window.location.href);
  }

  function loadManifestScript(pack, force = false) {
    return new Promise((resolve) => {
      const previous = document.querySelector("#storyAudioManifestScript");
      if (previous) previous.remove();
      window.STORY_AUDIO_MANIFEST = null;

      const script = document.createElement("script");
      script.id = "storyAudioManifestScript";
      script.src = `./${pack.dir}/manifest.js${force ? `?t=${Date.now()}` : ""}`;
      script.onload = () => resolve(window.STORY_AUDIO_MANIFEST || null);
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
  }

  async function ensureStoryAudioManifest(force = false) {
    const pack = offlineAudioPacks.find((item) => item.id === ttsConfig.offlineAudioPack) || offlineAudioPacks[0];
    const packId = pack.id;
    if (storyAudioManifestPack && storyAudioManifestPack !== packId) {
      storyAudioManifest = null;
      storyAudioManifestPromise = null;
    }
    if (force) {
      storyAudioManifest = null;
      storyAudioManifestPromise = null;
    }
    if (!force && packId === "audio" && window.STORY_AUDIO_MANIFEST && window.STORY_AUDIO_MANIFEST.entries) {
      storyAudioManifest = window.STORY_AUDIO_MANIFEST;
      storyAudioManifestPack = packId;
      return Promise.resolve(storyAudioManifest);
    }
    if (storyAudioManifest || storyAudioManifestPromise) return storyAudioManifestPromise;
    storyAudioManifestPromise = loadManifestScript(pack, force)
      .then((manifest) => {
        storyAudioManifest = manifest && manifest.entries ? manifest : null;
        storyAudioManifestPack = storyAudioManifest ? packId : "";
        if (storyAudioManifest) {
          pushTtsStatus(`Loaded offline audio [${pack.label}]: ${Object.keys(storyAudioManifest.entries).length} entries`, "success");
        }
        return storyAudioManifest;
      })
      .catch(() => {
        storyAudioManifestPromise = null;
        return null;
      });
    return storyAudioManifestPromise;
  }

  function cachedAudioForEntry(entry) {
    if (storyVersion === "English" && storyAudioManifest?.language !== "en") return null;
    // 民间离线包不能用于官方正文；讯飞聆伯松包按官方版生成，清单里带 official 标记，官方版可用。
    if (storyVersion === "官方版" && supportsOfficialVersion()) {
      const packs = typeof offlineAudioPacks === "undefined" ? [] : offlineAudioPacks;
      const pack = packs.find((item) => item.id === ttsConfig.offlineAudioPack) || packs[0];
      if (!(storyAudioManifest?.official || pack?.official)) return null;
    }
    const entries = storyAudioManifest?.entries || {};
    let record = entries[entry?.key || ""];
    if (!record && entry) {
      const bookId = entryBookId(entry);
      const encounterKey = entry.encounterKey || "";
      record = Object.values(entries).find((item) => {
        return item.bookId === bookId
          && item.id === entry.id
          && item.chapterKey === entry.chapterKey
          && (item.encounterKey || "") === encounterKey;
      });
    }
    if (!record || !Array.isArray(record.chunks) || !record.chunks.length) return null;
    return record;
  }

  function hasCachedEntryAudio(entry) {
    return Boolean(cachedAudioForEntry(entry));
  }

  function loadServerAudioManifest() {
    if (!serverAudioManifest) {
      serverAudioManifest = requestWithTimeout(new URL("manifest.json", serverAudioDirectory), { redirect: "error" }, 6000)
        .then(response => {
          if (!response.ok) throw new Error("manifest unavailable");
          return response.json();
        }).then(manifest => {
          if (manifest?.version !== 1 || !manifest.entries || typeof manifest.entries !== "object"
              || Array.isArray(manifest.entries)) throw new Error("invalid audio manifest");
          return manifest;
        }).catch(() => {
          serverAudioManifest = null;
          return null;
        });
    }
    return serverAudioManifest;
  }

  function recordingText(source) {
    return source.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").trim();
  }

  function recordingHash(text) {
    return Array.from(sha256Bytes(new TextEncoder().encode(text)), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  async function resolveServerRecording(entry, variant, source) {
    const manifest = await loadServerAudioManifest();
    if (!manifest) return { reason: "服务端录音清单不可用" };
    if (!Object.hasOwn(manifest.entries, entry.key)) return { reason: "本段暂无服务端录音" };
    const record = manifest.entries[entry.key];
    const text = recordingText(source);
    if (!text || variant !== record?.variant || recordingHash(text) !== record.textHash) {
      return { reason: "录音与当前正文版本不一致" };
    }

    const paths = Array.isArray(record.chunks) && record.chunks.length && record.chunks.every(chunk =>
      /^[a-z\d_-]+\.(?:wav|mp3|ogg|m4a|opus)$/i.test(chunk?.path))
      ? record.chunks.map(chunk => new URL(chunk.path, serverAudioDirectory).href) : null;
    if (!paths) return { reason: "录音文件清单无效" };
    if (record.coverage === "full") return { paths, coverage: "full" };
    const { start, end } = record.range || {}; // UTF-16 offsets in the normalized entry.
    if (record.coverage !== "excerpt" || !Number.isInteger(start) || !Number.isInteger(end)
        || start < 0 || end <= start || end > text.length || (start === 0 && end === text.length)) {
      return { reason: "录音覆盖范围无效" };
    }
    return { paths, coverage: "excerpt", excerpt: text.slice(start, end) };
  }

  function recordingNotice(message) {
    const notice = document.querySelector("#ttsRecordingStatus");
    notice.textContent = message;
    notice.hidden = !message;
  }

  async function matchDeviceGuide(entry) {
    if (storyVersion !== "官方版") return null;
    const text = recordingText(getSpeechEntryText(entry));
    if (!text) return null;
    const roles = await window.ATO_STORY_DEVICE_TTS.guide(entryBookId(entry));
    const annotation = roles?.[entry.key];
    return annotation?.hash === recordingHash(text) ? { text, ...annotation } : null;
  }

  async function refreshRecordingOptions() {
    const revision = ++recordingOptionsRequest;
    serverRecording = null;
    deviceRecording = null;
    deviceGuideRequest = null;
    const button = document.querySelector("#ttsRecordingExcerpt");
    button.hidden = true;
    const entry = activeEntry;
    if (!entry) return recordingNotice("");
    if (ttsConfig.activeEngine === "device") {
      button.textContent = "本机合成片段";
      const device = window.ATO_STORY_DEVICE_TTS;
      recordingNotice("正在检查本机音色包…");
      deviceGuideRequest = matchDeviceGuide(entry);
      const [cached, annotation] = await Promise.all([device.hasCachedModel(), deviceGuideRequest]);
      if (revision !== recordingOptionsRequest || activeEntry !== entry || ttsConfig.activeEngine !== "device") return;
      const prefix = cached ? "本机模型已缓存" : "首次朗读下载约 160 MB";
      deviceRecording = annotation;
      if (!isSpeaking) recordingNotice(prefix + (annotation ? " · 本段支持本机分声" : " · 本段使用旁白"));
      if (!annotation) return;
      const branchChoices = window.ATO_STORY_RULE_HIGHLIGHTS?.narrationPlan(storyText)?.some(Array.isArray);
      button.hidden = !annotation.excerpt || branchChoices;
      return;
    }
    if (ttsConfig.activeEngine !== "server") return recordingNotice("");
    button.textContent = "片段试听";
    recordingNotice("正在核对服务端录音…");
    const { sourceText, plan, plain } = entryNarration(entry);
    const result = await resolveServerRecording(entry, storyVersion, sourceText);
    if (revision !== recordingOptionsRequest || activeEntry !== entry || ttsConfig.activeEngine !== "server") return;
    serverRecording = result;
    const branchChoices = plan?.some(Array.isArray);
    button.hidden = result.coverage !== "excerpt" || branchChoices;
    if (result.coverage === "excerpt") {
      recordingNotice(branchChoices ? "本段含分支结果 · 按页面选择使用浏览器语音" : "服务端录音仅覆盖片段 · 全文使用浏览器语音");
    } else {
      const reason = result.reason || (plan && !plain ? "本段需按页面规则朗读" : "");
      recordingNotice(reason ? reason + " · 朗读时使用浏览器语音" : "本段全文录音可用");
    }
  }

  async function playServerRecording(recording, token) {
    const label = recording.coverage === "full" ? "正在播放服务端全文录音" : "正在播放服务端录音片段";
    serverPlayback = { token, label };
    recordingNotice(isSpeechPaused ? "服务端录音已暂停" : label);
    try {
      // Recordings without timing data can highlight their covered text as a single passage.
      const passage = recording.excerpt || getSpeechEntryText(activeEntry);
      const highlight = narrationHighlight()?.(prepareSpeechText(recordingText(passage)));
      await playEntryAudioChunks(recording.paths, token, () => highlight?.());
      if (token === activeSpeechToken) {
        recordingNotice(recording.coverage === "full" ? "全文录音已播放完毕" : "片段试听结束 · 全文可用浏览器语音");
      }
      return true;
    } catch {
      if (token !== activeSpeechToken) return true;
      recordingNotice("录音文件播放失败 · 已回退到浏览器语音");
      pushTtsStatus("服务端录音文件播放失败，已回退到浏览器语音。", "warn");
      return false;
    } finally {
      if (serverPlayback?.token === token) serverPlayback = null;
    }
  }

  function currentTtsRate() {
    const rate = Number(ttsConfig.rate || ttsSpeed.value || 1);
    return Number.isFinite(rate) && rate > 0 ? rate : 1;
  }

  function applyAudioPlaybackRate(audio) {
    if (!audio || typeof audio.playbackRate !== "number") return;
    audio.playbackRate = currentTtsRate();
  }

  function playAudioFile(src, token, keepActive = false, onPlayback) {
    return new Promise((resolve, reject) => {
      const audio = new Audio(src);
      applyAudioPlaybackRate(audio);
      activeAudio = audio;
      activeAudioUrl = "";
      currentUtterance = audio;

      let done = false;
      const settle = error => {
        if (done) return;
        done = true;
        if (error) audio.pause();
        clearActiveAudio(audio);
        if (cancelFilePlayback === cancel) cancelFilePlayback = null;
        if (pendingFileStart === audio) pendingFileStart = null;
        if (error) reject(error);
        else resolve();
      };
      const cancel = () => settle();
      cancelFilePlayback = cancel;
      audio.onended = () => {
        settle();
        finishSpeech(token, keepActive);
      };
      audio.onerror = () => settle(new Error("音频文件无法播放"));
      if (onPlayback) {
        audio.addEventListener("playing", () => {
          if (token === activeSpeechToken) onPlayback(audio);
        }, { once: true });
      }
      if (isSpeechPaused) return;
      pendingFileStart = audio;
      audio.play().then(() => {
        if (pendingFileStart === audio) pendingFileStart = null;
        if (token === activeSpeechToken) applyPendingSpeechPause();
      }).catch(settle);
    });
  }

  async function playEntryAudioChunks(paths, token, onPlayback) {
    for (let index = 0; index < paths.length && token === activeSpeechToken; index += 1) {
      await playAudioFile(paths[index], token, index < paths.length - 1, onPlayback);
    }
    finishSpeech(token);
  }

  async function speakCachedEntryAudio(entry, token) {
    const record = cachedAudioForEntry(entry);
    if (!record) return false;
    const baseUrl = manifestAudioBaseUrl();
    const chunks = record.chunks
      .map((chunk) => chunk.path || chunk.src || "")
      .filter(Boolean);
    if (!chunks.length) return false;

    beginSpeech();
    pushTtsStatus(`Playing offline audio ${chunks.length} chunks`, "success");
    await playEntryAudioChunks(chunks.map(path => new URL(path, baseUrl).href), token);
    return true;
  }

  function stopActiveAudio() {
    try {
      if (activeAudio) {
        activeAudio.pause();
        activeAudio.removeAttribute("src");
        activeAudio.load();
      }
    } finally {
      cancelFilePlayback?.();
      clearActiveAudio();
    }
  }

  function stopSpeech() {
    window.ATO_STORY_RULE_HIGHLIGHTS?.cancelNarration();
    window.ATO_STORY_READING_HIGHLIGHT?.clear();
    if (serverPlayback?.token === activeSpeechToken) recordingNotice("服务端录音已停止");
    if (isSpeaking && ttsConfig.activeEngine === "device") recordingNotice("本机朗读已停止");
    deviceSynthesisToken = null;
    window.ATO_STORY_DEVICE_TTS?.cancel();
    devicePlayback?.stop();
    devicePlayback = null;
    activeSpeechToken += 1;
    if (activeNativeTts && window.ATOAndroid) window.ATOAndroid.stopStoryTts();
    activeNativeTts = false;
    stopActiveAudio();
    if (ttsConfig.activeEngine !== "device" && window.speechSynthesis) window.speechSynthesis.cancel();
    currentUtterance = null;
    isSpeaking = false;
    isSpeechPaused = false;
    updateSpeechControls();
  }

  // 本机战斗版图名单：C1–C5 的战斗版图现在都由混合媒体的行内混排图提供
  // （story/assets/mixed-media/ 的 mapping.js + 裁图，两者随同一个 .atopack 下发），
  // story/images/battles/ 下的文件与素材库登记已于 2026-10-05 全部退场
  // （备份 tmp/image-audit/removed-20261005/）。
  // 这里保留空名单与下面的匹配逻辑：以后若又有本机版图，按 id/key 写进来即可挂出；
  // 一旦映射已经在正文里挂出同一张版图，renderBattleImages 会按 mixedMediaBoardCount 去重。
  const localBattleImages = [];

  function localBattleImageList(entry) {
    const haystack = `${entry.id || ""} ${entry.key || ""}`.toLowerCase();
    const match = localBattleImages.find((item) => item.test.test(haystack));
    return match ? match.images : [];
  }

  // 六场 C5 战斗的原页（174-185）已由裁好的版图块取代并删除，但条目数据是本地生成物
  // （不受 git 跟踪）、里面仍写着这些页。读取侧按名单过滤掉，避免挂出指向已删文件的碎图；
  // 名单只存字符串，不依赖任何文件访问（渲染函数的隔离测试只切另一段源码来跑）。
  const battleAvailablePages = {
    "dragon-of-phobos-battle": "",
    "meduketos-battle": "",
    "the-devil-himself-battle": "",
    "thicker-than-water-battle": "",
    "harsh-truth-battle": "",
    "white-lie-battle": "",
  };

  function battlePageAvailable(entry, src) {
    if (!Object.prototype.hasOwnProperty.call(battleAvailablePages, entry.id)) return true;
    const names = battleAvailablePages[entry.id];
    return names ? String(src).includes(names) : false;
  }

  function declaredBattlePages(entry) {
    const declared = Array.isArray(entry.imageList) ? entry.imageList.filter(Boolean) : [];
    return declared.filter((src) => battlePageAvailable(entry, src));
  }

  // 本机按条目裁好的版图优先于条目数据里的整页扫描：C5 的补充包条目自带
  // imageList（整页扫描页），若让数据优先，这些裁好的版图块就永远显示不出来；
  // 反过来，C1 的 imageList 指的正是 images/battles/c1/ 下同一批文件，行为不变。
  // 名单 battleAvailablePages / battlePageAvailable 定义在 renderAiTranslatedSupplement
  // 上方（那边也要用，且它的隔离测试只切那一段源码）。
  function battleImageList(entry) {
    const local = localBattleImageList(entry);
    if (local.length) return { images: local, zoomablePages: false };
    const declared = declaredBattlePages(entry);
    if (declared.length) return { images: declared, zoomablePages: Boolean(entry.supplementSource || entry.originalText) };
    return { images: [], zoomablePages: false };
  }

  function prepareSpeechText(text) {
    return text
      .replace(/【官方版待校核】\s*以下为官方版草稿，尚未完成\s*PDF\s*校核。/g, " ")
      .replace(/（[^（）]*）/g, " ")
      .replace(/\([^()]*\)/g, " ")
      .replace(/【[^【】]*】/g, " ")
      .replace(/\[[^\[\]]*\]/g, " ")
      .replace(/\s+/g, " ")
      .replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, "$1$2")
      .trim();
  }

  // 行内混排会不会给这个条目挂出战斗版图/地形图（terrain-diagram、battle-map）。
  // 判断用混排渲染器自己的计划结果，而不是另抄一套规则：版本、章节范围、正文指纹都由它决定，
  // 正文漂移等情况下它不会挂图，这里也就不会删掉底部版图。独立测试上下文里没有这些函数，
  // 直接返回 0，底部版图保持原样。
  const mixedMediaBoardKinds = new Set(["terrain-diagram", "battle-map"]);
  function mixedMediaBoardCount(entry) {
    if (typeof mixedMediaRuntime !== "function" || typeof mixedMediaContext !== "function") return 0;
    const runtime = mixedMediaRuntime();
    const mediaContext = runtime && entry ? mixedMediaContext(entry) : null;
    if (!runtime || !mediaContext) return 0;
    const display = typeof getDisplayEntry === "function" ? getDisplayEntry(entry) : entry;
    const text = String(display?.text || entry?.text || "");
    if (!text) return 0;
    const planned = runtime.renderHTML(mediaContext, text, value => value);
    return (planned?.tokens || []).filter((token) => token.type === "image"
      && mixedMediaBoardKinds.has(token.row?.kind)).length;
  }

  function renderBattleImages(entry, options = {}) {
    const aibpLink = options.includeAibpLink === false ? "" : battleAibpLink(entry);
    const { images: imageList, zoomablePages } = battleImageList(entry);
    if (imageList.length) {
      // 行内混排已经把同一张战斗版图挂在正文里时，底部版图区不再重复同一张图，只保留 AIBP 入口。
      if (mixedMediaBoardCount(entry)) return aibpLink;
      // 整页扫描页可点开放大；本机裁好的版图块不挂放大查看器（它们是版图，不是原书页）。
      const images = imageList.map((src, index) => {
        const viewerAttributes = zoomablePages
          ? ` data-page-viewer tabindex="0" role="button" title="点击放大查看原书页"`
          : "";
        const viewerClass = zoomablePages ? " zoomable-page" : "";
        return `<img class="battle-page${viewerClass}" src="${escapeHtml(src)}" alt="${escapeHtml(entry.title)} ${index + 1}"${viewerAttributes} onerror="this.remove()">`;
      }).join("");
      return `${images}${aibpLink}`;
    }

    const basePath = entry.images || entry.image;
    if (!basePath) return aibpLink;

    if (entry.image && !entry.images) {
      return `<img class="battle-image" src="${escapeHtml(entry.image)}" alt="${escapeHtml(entry.title)}">${aibpLink}`;
    }

    const pages = Array.from({ length: 12 }, (_, index) => {
      const page = index + 1;
      const src = `${basePath}-${page}.png`;
      return `<img class="battle-page" src="${escapeHtml(src)}" alt="${escapeHtml(entry.title)} ${page}" onerror="this.remove()">`;
    }).join("");

    return `${pages}${aibpLink}`;
  }

  function clampPageViewerScale(scale) {
    return Math.min(5, Math.max(0.5, scale));
  }

  function updatePageViewerTransform() {
    if (!pageViewer) return;
    const image = pageViewer.querySelector(".page-viewer-image");
    const zoomLabel = pageViewer.querySelector("[data-page-viewer-zoom]");
    image.style.transform = `translate3d(${pageViewerState.offsetX}px, ${pageViewerState.offsetY}px, 0) scale(${pageViewerState.scale})`;
    image.classList.toggle("is-pannable", pageViewerState.scale > 1);
    zoomLabel.textContent = `${Math.round(pageViewerState.scale * 100)}%`;
  }

  function resetPageViewerTransform() {
    pageViewerState.scale = 1;
    pageViewerState.offsetX = 0;
    pageViewerState.offsetY = 0;
    updatePageViewerTransform();
  }

  function setPageViewerImage(index) {
    if (!pageViewerState.images.length || !pageViewer) return;
    pageViewerState.index = (index + pageViewerState.images.length) % pageViewerState.images.length;
    const source = pageViewerState.images[pageViewerState.index];
    const image = pageViewer.querySelector(".page-viewer-image");
    const counter = pageViewer.querySelector("[data-page-viewer-counter]");
    image.src = source.src;
    image.alt = source.alt || "原书扫描页";
    counter.textContent = `${pageViewerState.index + 1} / ${pageViewerState.images.length}`;
    pageViewer.querySelectorAll("[data-page-viewer-nav]").forEach((button) => {
      button.hidden = pageViewerState.images.length < 2;
    });
    resetPageViewerTransform();
  }

  function closePageViewer() {
    if (!pageViewer || pageViewer.hidden) return;
    pageViewer.hidden = true;
    pageViewerState.pointerId = null;
    for (const { src } of pageViewerState.images) {
      if (src.startsWith('blob:')) URL.revokeObjectURL(src);
    }
    pageViewerState.images = [];
    // 原书扫描图可能有几千万像素；关掉后立即断开引用，别让解码后的位图跟着页面一直占内存。
    pageViewer.querySelector(".page-viewer-image")?.removeAttribute("src");
    document.body.style.overflow = pageViewerState.previousBodyOverflow;
  }

  function ensurePageViewer() {
    if (pageViewer) return pageViewer;

    pageViewer = document.createElement("div");
    pageViewer.className = "page-viewer";
    pageViewer.hidden = true;
    pageViewer.innerHTML = `
      <div class="page-viewer-dialog" role="dialog" aria-modal="true" aria-label="原书扫描页放大查看">
        <div class="page-viewer-toolbar">
          <div class="page-viewer-title">原书扫描页 <span data-page-viewer-counter></span></div>
          <div class="page-viewer-controls">
            <button type="button" data-page-viewer-nav="previous" title="上一页" aria-label="上一页">‹</button>
            <button type="button" data-page-viewer-action="out" title="缩小" aria-label="缩小">−</button>
            <button type="button" data-page-viewer-action="reset" title="恢复适合窗口大小" aria-label="恢复适合窗口大小">
              <span data-page-viewer-zoom>100%</span>
            </button>
            <button type="button" data-page-viewer-action="in" title="放大" aria-label="放大">＋</button>
            <button type="button" data-page-viewer-nav="next" title="下一页" aria-label="下一页">›</button>
            <button class="page-viewer-close" type="button" data-page-viewer-action="close" title="关闭" aria-label="关闭">×</button>
          </div>
        </div>
        <div class="page-viewer-stage">
          <img class="page-viewer-image" alt="">
        </div>
        <div class="page-viewer-help">滚轮缩放 · 放大后拖动查看 · Esc 关闭</div>
      </div>
    `;
    document.body.appendChild(pageViewer);

    pageViewer.addEventListener("click", (event) => {
      if (event.target === pageViewer) {
        closePageViewer();
        return;
      }
      const actionButton = event.target.closest("[data-page-viewer-action]");
      if (actionButton) {
        const action = actionButton.dataset.pageViewerAction;
        if (action === "close") closePageViewer();
        if (action === "reset") resetPageViewerTransform();
        if (action === "in" || action === "out") {
          const direction = action === "in" ? 0.25 : -0.25;
          pageViewerState.scale = clampPageViewerScale(pageViewerState.scale + direction);
          if (pageViewerState.scale <= 1) {
            pageViewerState.offsetX = 0;
            pageViewerState.offsetY = 0;
          }
          updatePageViewerTransform();
        }
        return;
      }
      const navButton = event.target.closest("[data-page-viewer-nav]");
      if (navButton) {
        const direction = navButton.dataset.pageViewerNav === "next" ? 1 : -1;
        setPageViewerImage(pageViewerState.index + direction);
      }
    });

    const stage = pageViewer.querySelector(".page-viewer-stage");
    stage.addEventListener("wheel", (event) => {
      event.preventDefault();
      const direction = event.deltaY < 0 ? 0.2 : -0.2;
      pageViewerState.scale = clampPageViewerScale(pageViewerState.scale + direction);
      if (pageViewerState.scale <= 1) {
        pageViewerState.offsetX = 0;
        pageViewerState.offsetY = 0;
      }
      updatePageViewerTransform();
    }, { passive: false });

    stage.addEventListener("pointerdown", (event) => {
      if (pageViewerState.scale <= 1) return;
      pageViewerState.pointerId = event.pointerId;
      pageViewerState.dragX = event.clientX - pageViewerState.offsetX;
      pageViewerState.dragY = event.clientY - pageViewerState.offsetY;
      stage.setPointerCapture(event.pointerId);
      stage.classList.add("is-dragging");
    });
    stage.addEventListener("pointermove", (event) => {
      if (pageViewerState.pointerId !== event.pointerId) return;
      pageViewerState.offsetX = event.clientX - pageViewerState.dragX;
      pageViewerState.offsetY = event.clientY - pageViewerState.dragY;
      updatePageViewerTransform();
    });
    const endPageDrag = (event) => {
      if (pageViewerState.pointerId !== event.pointerId) return;
      pageViewerState.pointerId = null;
      stage.classList.remove("is-dragging");
    };
    stage.addEventListener("pointerup", endPageDrag);
    stage.addEventListener("pointercancel", endPageDrag);

    document.addEventListener("keydown", (event) => {
      if (!pageViewer || pageViewer.hidden) return;
      if (event.key === "Escape") closePageViewer();
      if (event.key === "ArrowLeft" && pageViewerState.images.length > 1) {
        setPageViewerImage(pageViewerState.index - 1);
      }
      if (event.key === "ArrowRight" && pageViewerState.images.length > 1) {
        setPageViewerImage(pageViewerState.index + 1);
      }
    });

    return pageViewer;
  }

  function openPageViewerImages(images, index = 0) {
    if (!images.length) return;
    ensurePageViewer();
    closePageViewer();
    pageViewerState.images = images.map((image) => ({
      src: image.currentSrc || image.src,
      alt: image.alt || "原书扫描页",
    }));
    pageViewerState.previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    pageViewer.hidden = false;
    setPageViewerImage(Math.max(0, Math.min(index, images.length - 1)));
    pageViewer.querySelector(".page-viewer-close").focus();
  }

  function openPageViewer(target) {
    const gallery = target.closest(".supplement-gallery");
    const images = gallery
      ? Array.from(gallery.querySelectorAll("[data-page-viewer]"))
      : [target];
    if (!images.length) return;
    openPageViewerImages(images, Math.max(0, images.indexOf(target)));
  }

  function normalizeTableCell(text) {
    return String(text || "").trim().replace(/\s+/g, " ");
  }

  function isTableCellCandidate(text, maxLength = 180) {
    const value = normalizeTableCell(text);
    if (!value) return false;
    if (value.length > maxLength) return false;
    return true;
  }

  function parseBattleTable(blocks, startIndex) {
    const headerLeft = normalizeTableCell(blocks[startIndex]);
    const headerRight = normalizeTableCell(blocks[startIndex + 1]);
    let rowPattern = null;

    if (headerLeft === "框数" && headerRight === "内容") {
      rowPattern = (left) => /^(?:[1-4]|3\+|5\+)$/u.test(left);
    } else if (headerLeft === "损伤" && headerRight === "所需资源") {
      rowPattern = (left) => /^(?:[5-9]|1[01])$/u.test(left);
    } else if (headerLeft === "方框" && headerRight === "损伤") {
      // 吞域兽、赫尔墨斯追踪者民间版将两列拆成独立段落；保留原方框范围和行顺序。
      rowPattern = (left) => /^(?:1-2|[1-5])$/u.test(left);
    } else if (headerLeft === "方框" && headerRight === "失败") {
      rowPattern = (left) => /^[1-4]$/u.test(left);
    } else if (headerLeft === "损伤" && headerRight === "奖励") {
      rowPattern = (left) => /^(?:[4-8]|9\s*或更多)$/u.test(left);
    } else {
      return null;
    }

    const rows = [];
    let index = startIndex + 2;
    while (index + 1 < blocks.length) {
      const left = normalizeTableCell(blocks[index]);
      const right = normalizeTableCell(blocks[index + 1]);
      if (!rowPattern(left) || !isTableCellCandidate(right, 180)) break;
      rows.push([left, right]);
      index += 2;
    }

    if (rows.length < 3) return null;
    return {
      headers: [headerLeft, headerRight],
      rows,
      nextIndex: index,
    };
  }

  function renderBattleTable(table, renderCell = (cell) => linkify(cell, currentBook())) {
    const head = table.headers.map((cell, index) => `<th>${renderCell(cell, index)}</th>`).join("");
    const body = table.rows.map((row, index) => {
      return `<tr><td>${renderCell(row[0], 2 + index * 2)}</td><td>${renderCell(row[1], 3 + index * 2)}</td></tr>`;
    }).join("");

    return `<div class="battle-table-wrap"><table class="battle-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function isSectionSubheading(text, entry) {
    const value = text.trim();
    if (!value || value === entry.title || /^\d+\s*:\s*\S/.test(value)) return false;
    if (/^(所需板块|介绍|战斗设置|特殊设置|胜利条件|特殊奖励|后果|奖励和惩罚|奖励与惩罚|追猎者战斗)/.test(value)) return true;
    if (/^(胜利|失败|撤退)\s*(?:[（(].*[）)])?[：:]?$/.test(value)) return true;
    return value.length <= 48 && /[：:]$/.test(value);
  }


  // 正文里的「管道表格」渲染（实现与约束见 assets/story-tables.js）：把原书排版遗留的
  // 带分隔行的表格及省略分隔行的数量表显示成表格，其余文字仍走 linkify。模块缺失时退回 linkify。
  function storyTablesRender(text) {
    const tables = window.ATO_STORY_TABLES;
    if (!tables || typeof tables.renderText !== "function") return linkify(text, currentBook());
    return tables.renderText(text, value => linkify(value, currentBook()), escapeHtml);
  }

  function prepareSectionedMedia(entry) {
    const source = String(entry.text || "");
    const media = mixedMediaRuntime()?.sectionRenderer?.(mixedMediaContext(entry), source);
    if (media) mixedMediaRender = media.result;
    const blocks = media ? media.blocks : source.split(/\n{2,}/).map(block => block.trim()).filter(Boolean);
    return {
      blocks,
      render(index, mode = "body") {
        // 正文块里如果有原书排版留下的管道表格，先渲染成表格，其余文字仍走 linkify。
        // story-tables 会保留源文的全部非空白字符，混排按字符偏移插图不受影响。
        const format = value => mode === "heading"
          ? escapeHtml(value)
          : storyTablesRender(mode === "table" ? value.replace(/\s+/g, " ") : value);
        return media ? media.renderBlock(index, format) : format(blocks[index] || "");
      }
    };
  }

  function renderSectionedStory(entry, imagesHtml) {
    const media = prepareSectionedMedia(entry);
    const blocks = media.blocks;
    const rendered = [];
    let imagesInserted = false;
    let galleryPending = false;

    blocks.forEach((block, index) => {
      if (block === entry.title) return;
      if (isSectionSubheading(block, entry)) {
        const heading = `<h3 class="battle-subheading">${media.render(index, "heading")}</h3>`;
        if (rendered[rendered.length - 1] !== heading) rendered.push(heading);
        galleryPending = /^介绍[：:]?$/.test(block);
      } else {
        rendered.push(`<div class="battle-block">${media.render(index)}</div>`);
        if (!imagesInserted && imagesHtml && galleryPending) {
          rendered.push(`<div class="battle-gallery">${imagesHtml}</div>`);
          imagesInserted = true;
          galleryPending = false;
        }
      }
    });

    if (!imagesInserted && imagesHtml) {
      rendered.push(`<div class="battle-gallery">${imagesHtml}</div>`);
    }
    return rendered.join("");
  }

  function renderBattleSectionedStory(entry, imagesHtml) {
    const media = prepareSectionedMedia(entry);
    const blocks = media.blocks;
    const rendered = [];
    let imagesInserted = false;
    let galleryPending = false;

    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index];
      if (block === entry.title) continue;
      if (isSectionSubheading(block, entry)) {
        const heading = `<h3 class="battle-subheading">${media.render(index, "heading")}</h3>`;
        if (rendered[rendered.length - 1] !== heading) rendered.push(heading);
        galleryPending = /^介绍[：:]?$/.test(block);
        continue;
      }
      const table = parseBattleTable(blocks, index);
      if (table) {
        rendered.push(renderBattleTable(table, (_cell, offset) => media.render(index + offset, "table")));
        index = table.nextIndex - 1;
        if (!imagesInserted && imagesHtml && galleryPending) {
          rendered.push(`<div class="battle-gallery">${imagesHtml}</div>`);
          imagesInserted = true;
          galleryPending = false;
        }
        continue;
      }
      rendered.push(`<div class="battle-block">${media.render(index)}</div>`);
      if (!imagesInserted && imagesHtml && galleryPending) {
        rendered.push(`<div class="battle-gallery">${imagesHtml}</div>`);
        imagesInserted = true;
        galleryPending = false;
      }
    }

    if (!imagesInserted && imagesHtml) {
      rendered.push(`<div class="battle-gallery">${imagesHtml}</div>`);
    }
    return rendered.join("");
  }

  function renderHtmlStory(entry, imagesHtml) {
    const gallery = imagesHtml ? `<div class="battle-gallery">${imagesHtml}</div>` : "";
    return `<div class="story-html">${entry.html}</div>${gallery}`;
  }

  function renderEntityNotes(entity) {
    const notes = Array.isArray(entity.notes) ? entity.notes.filter(Boolean) : [];
    if (!notes.length) return "";
    return `<ul class="character-notes">${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul>`;
  }

  function renderEntityStoryPreview(entity) {
    const entries = Array.isArray(entity.entries)
      ? entity.entries
      : Array.isArray(entity.storyEntries)
        ? entity.storyEntries
        : Array.isArray(entity.storyPreview)
        ? entity.storyPreview
        : [];
    if (!entries.length) return "";
    const groups = [];
    entries.forEach((entry) => {
      const book = String(entry.book || "").toLowerCase() || "unknown";
      let group = groups.find((item) => item.book === book);
      if (!group) {
        group = { book, entries: [] };
        groups.push(group);
      }
      group.entries.push(entry);
    });
    return `
      <section class="character-story-preview">
        <h4>相关段落（${entries.length}）</h4>
        <div class="character-story-groups">
          ${groups.map((group) => `
            <section class="character-story-group">
              <h5>${escapeHtml(group.book.toUpperCase())}（${group.entries.length}）</h5>
              <ol>
                ${group.entries.map((entry) => `
                  <li>
                    <strong>${escapeHtml(`${String(entry.book || "").toUpperCase()} ${entry.id || ""}`.trim())}</strong>
                    ${entry.title ? `<span>${escapeHtml(entry.title)}</span>` : ""}
                    ${entry.snippet ? `<p>${escapeHtml(entry.snippet)}</p>` : ""}
                  </li>
                `).join("")}
              </ol>
            </section>
          `).join("")}
        </div>
      </section>
    `;
  }

  function renderEntityWikiIntro(entity) {
    const intro = String(entity.wikiIntro || "").trim();
    if (!intro) return "";
    const title = String(entity.wikiTitle || "Wikipedia").trim();
    const url = String(entity.wikiUrl || "").trim();
    const source = url
      ? `<a href="${escapeAttribute(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(title)}</a>`
      : escapeHtml(title);
    return `
      <section class="character-wiki">
        <h4>神话 / 来源介绍</h4>
        <p>${escapeHtml(intro)}</p>
        <div class="character-wiki-source">来源：${source}</div>
      </section>
    `;
  }

  function renderEntityAliases(aliases) {
    if (!aliases.length) return "";
    return `<div class="character-aliases"><strong>别名</strong>${aliases.map((alias) => `<span>${escapeHtml(alias)}</span>`).join("")}</div>`;
  }

  function ensureEntityOverlay() {
    if (entityOverlay) return entityOverlay;
    entityOverlay = document.createElement("div");
    entityOverlay.id = "entityOverlay";
    entityOverlay.className = "character-overlay entity-overlay";
    entityOverlay.hidden = true;
    document.body.appendChild(entityOverlay);
    entityOverlay.addEventListener("click", (event) => {
      if (event.target === entityOverlay || event.target.closest("[data-entity-close]")) {
        closeEntityBio();
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && entityOverlay && !entityOverlay.hidden) closeEntityBio();
    });
    return entityOverlay;
  }

  function closeEntityBio() {
    if (!entityOverlay) return;
    entityOverlay.hidden = true;
    entityOverlay.innerHTML = "";
  }

  function openEntityBio(entityId) {
    if (!entityBiosEnabled) return;
    const entity = (entityData.entities || []).find((item) => item.id === entityId);
    if (!entity) return;
    const overlay = ensureEntityOverlay();
    const english = entity.englishName ? ` (${escapeHtml(entity.englishName)})` : "";
    const meta = [
      entity.category ? `分类：${entity.category}` : "",
      entity.firstSeen ? `初见：${entity.firstSeen}` : "",
      entity.mentionCount ? `提及：${entity.mentionCount}` : "",
    ].filter(Boolean);
    const aliases = [entity.name, entity.englishName, ...(entity.aliases || [])]
      .map((alias) => String(alias || "").trim())
      .filter(isMeaningfulEntityAlias)
      .filter((alias, index, list) => list.indexOf(alias) === index);
    const introBio = entity.intro || entity.bioNonSpoiler || entity.bio || "还没有填写简介。";
    const storyBio = entity.detail || entity.story || entity.bioSpoiler || "";
    const detailHtml = [
      storyBio && storyBio !== introBio ? `<p class="character-bio">${escapeHtml(storyBio)}</p>` : "",
      renderEntityAliases(aliases),
      renderEntityNotes(entity),
      renderEntityStoryPreview(entity),
    ].filter(Boolean).join("");
    const hasDetail = Boolean(detailHtml);
    overlay.innerHTML = `
      <section class="character-card entity-card" role="dialog" aria-modal="true" aria-label="${escapeAttribute(entity.name)}实体档案">
        <header class="character-head">
          <div>
            <p class="character-kicker">实体档案</p>
            <h3>${escapeHtml(entity.name)}${english}</h3>
          </div>
          <button type="button" data-entity-close>关闭</button>
        </header>
        <div class="character-body">
          ${meta.length ? `<div class="character-meta">${meta.map((item) => `<span>${escapeHtml(item)}</span>`).join("")}</div>` : ""}
          <div class="character-bio-tabs">
            <button class="active" type="button" data-character-bio-tab="intro">简介</button>
            ${hasDetail ? `<button type="button" data-character-bio-tab="story" title="包含后续剧情信息">详细介绍（含剧透）</button>` : ""}
          </div>
          <div class="character-tab-panel" data-character-panel="intro">
            <p class="character-bio">${escapeHtml(introBio)}</p>
            ${renderEntityWikiIntro(entity)}
          </div>
          ${hasDetail ? `<div class="character-tab-panel" data-character-panel="story" hidden>${detailHtml}</div>` : ""}
        </div>
      </section>
    `;
    overlay.hidden = false;
    overlay.querySelectorAll("[data-character-bio-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        const mode = button.dataset.characterBioTab;
        overlay.querySelectorAll("[data-character-panel]").forEach((panel) => {
          panel.hidden = panel.dataset.characterPanel !== mode;
        });
        overlay.querySelectorAll("[data-character-bio-tab]").forEach((item) => item.classList.toggle("active", item === button));
      });
    });
    const closeButton = overlay.querySelector("[data-entity-close]");
    if (closeButton) closeButton.focus();
  }

  function battleAibpLink(entry) {
    if (entry?.chapterKey !== "battle") return "";
    const haystack = [
      entry.id,
      entry.key,
      entry.title,
      entry.encounterKey,
      entry.encounter,
      entry.section,
    ].filter(Boolean).join(" ").toLowerCase();
    const targets = [
      {
        test: /ambush|伏击/,
        links: [
          { apostle: "HEKATON", label: "百臂巨人 AIBP" },
          { apostle: "LABYRINTHAUROS", label: "迷宫机牛 AIBP" },
        ],
      },
      { test: /midascore|迈达狮|米达斯核/, apostle: "MIDASCORE", label: "米达斯核 AIBP" },
      { test: /demidjinn|半神迪精|半神灯/, apostle: "DEMIDJINN", label: "半神灯 AIBP" },
      { test: /pandora-horizon|pandora horizon|潘多拉视界|the-crash|the crash|撞击之战|babelian|巴比伦疯塔|巴别疯癫/, apostle: "THE_BABELIAN_LUNACY", label: "巴别疯癫 AIBP" },
      { test: /reap-the-whirlwind|reap the whirlwind|收割旋风|the-winnowing|the winnowing|扬谷之战|dahaka|达哈卡/, apostle: "DAHAKA", label: "达哈卡 AIBP" },
      { test: /dragon-of-phobos|dragon of phobos|深海惧龙|恐惧之龙/, apostle: "DRAGON_OF_PHOBOS", label: "恐惧之龙 AIBP" },
      { test: /meduketos|须目|梅杜克托斯/, apostle: "MEDUKETOS", label: "梅杜克托斯 AIBP" },
      { test: /harsh-truth|harsh truth|严酷真相|white-lie|white lie|白色谎言|ur-fleece|ur fleece|乌尔-?弗里斯|乌尔羊毛/, apostle: "UR_FLEECE", label: "乌尔羊毛 AIBP" },
      { test: /the-devil-himself|the devil himself|魔鬼本人|thicker-than-water|thicker than water|血浓于水|titan-x|titan x|泰坦 ?x/, apostle: "TITAN_X", label: "泰坦 X AIBP" },
      { test: /hekaton|百臂巨人/, apostle: "HEKATON", label: "百臂巨人 AIBP" },
      { test: /labyrinthauros|迷宫牛|迷宫机牛/, apostle: "LABYRINTHAUROS", label: "迷宫机牛 AIBP" },
      { test: /temenos|there-is-no-maze|没有迷宫|吞域兽/, apostle: "ALPHA_TEMENOS", label: "吞域兽 AIBP" },
      { test: /pursuer|pursuit|追踪|追猎|赫尔墨斯追踪者/, apostle: "HERMESIAN_PURSUER", label: "赫尔墨斯追踪者 AIBP" },
      { test: /chimera|奇美拉/, apostle: "CHIMERA_METASTASIOS", label: "蠕变奇美拉 AIBP" },
      { test: /cyclonus|独眼巨人/, apostle: "CYCLONUS", label: "独眼巨人 AIBP" },
      { test: /hypertime|oracle|超时光|先知|神谕/, apostle: "HYPERTIME_ORACLE", label: "超时光先知 AIBP" },
      { test: /icarian|harpy|伊卡洛斯|哈尔皮|鹰身/, apostle: "ICARIAN_HARPY", label: "伊卡洛斯哈尔皮 AIBP" },
      { test: /endure-the-sun|race-the-sun|sun-descendant|忍受烈日|与日竞赛|坠落太阳/, apostle: "SUN_DESCENDANT", label: "坠落太阳 AIBP" },
      { test: /burden|重担/, apostle: "THE_BURDEN", label: "重担 AIBP" },
      { test: /nietz|cruel|what-are-you|残酷说教|你是什么|这是什么/, apostle: "THE_NIETZSCJEAN", label: "尼采超人 AIBP" },
    ];
    const target = targets.find((item) => item.test.test(haystack));
    if (!target) return "";
    const links = target.links || [target];

    const buttons = links.map((link) => {
      const destination = new URL("../aibp/index.html", location.href);
      const source = new URL("./index.html", location.href);
      source.searchParams.set("book", currentBook().id);
      source.searchParams.set("key", entry.key || entry.id);
      if (squadId) source.searchParams.set("squad", squadId);
      destination.searchParams.set("storyReturn", source.pathname + source.search);
      if (squadId) destination.searchParams.set("storySquad", squadId);
      destination.hash = link.apostle;
      return `<a class="battle-aibp-button" href="${escapeHtml(window.ATO_VOYAGE?.carry(destination.href, window.ATO_VOYAGE.current()) || destination.href)}" target="_blank" rel="noopener noreferrer">打开${escapeHtml(link.label)}</a>`;
    }).join("");
    return `<div class="battle-aibp-action">${buttons}</div>`;
  }

  // 隐藏战斗的引入段落只提示 BOSS 搜索入口，不直接开启战斗。
  const ENVELOPE_AIBP_HINTS = {
    helios: {
      label: "赫利俄斯 AIBP",
      text: "在 AIBP 的 BOSS 搜索框里输入「赫利俄斯」，即可打开隐藏的赫利俄斯 AIBP。",
    },
    blackbeak: {
      label: "Black Beak（黑喙）AIBP",
      text: "在 AIBP 的 BOSS 搜索框里输入「Black Beak」或「黑喙」并提交搜索，按提示确认后即可开启隐藏的黑喙 AIBP。",
    },
    "titan-x-group": {
      label: "万事皆休 AIBP",
      text: "在 AIBP 的 BOSS 搜索框里输入「万事皆休」并提交搜索，即可开启三台泰坦 X 的隐藏战斗。",
    },
  };
  const ENVELOPE_AIBP_TARGETS = {
    "c5:0199": "helios",
    "c5:1099": "blackbeak",
    "c5:2803": "blackbeak",
    "c5:7539": "titan-x-group",
  };

  function envelopeAibpLink(entry, bookId = "") {
    const hintKey = ENVELOPE_AIBP_TARGETS[`${bookId}:${String(entry?.id || "")}`];
    const hint = ENVELOPE_AIBP_HINTS[hintKey];
    if (!hint) return "";
    return `<div class="battle-aibp-action envelope-aibp-action" data-envelope-aibp><button class="battle-aibp-button" type="button" data-aibp-hint="${hintKey}">${hint.label}</button></div>`;
  }

  function envelopeAibpHintLayer() {
    let layer = document.getElementById("envelopeAibpHint");
    if (layer) return layer;
    layer = document.createElement("div");
    layer.id = "envelopeAibpHint";
    layer.className = "aibp-hint-layer";
    layer.hidden = true;
    layer.innerHTML = `
      <div class="aibp-hint-box" role="alertdialog" aria-modal="true" aria-labelledby="envelopeAibpHintText">
        <p id="envelopeAibpHintText"></p>
        <button type="button" class="aibp-hint-close">知道了</button>
      </div>
    `;
    layer.addEventListener("click", (event) => {
      if (event.target === layer || event.target.closest(".aibp-hint-close")) {
        layer.hidden = true;
      }
    });
    document.body.appendChild(layer);
    return layer;
  }

  function showEnvelopeAibpHint(hintKey) {
    const hint = ENVELOPE_AIBP_HINTS[hintKey];
    if (!hint) return;
    const layer = envelopeAibpHintLayer();
    const text = layer.querySelector("#envelopeAibpHintText");
    if (text) text.textContent = hint.text;
    layer.hidden = false;
    const close = layer.querySelector(".aibp-hint-close");
    if (close) close.focus();
  }

  function configureUtterance(utterance, voice) {
    const language = storyVersion === "English" ? "en" : "zh";
    const candidates = ttsConfig.activeEngine === "server" ? (window.speechSynthesis?.getVoices() || []) : voices;
    const preferredVoice = voice || candidates.find((voice) => voice.name === ttsConfig.nativeVoice)
      || (ttsConfig.activeEngine !== "server" && candidates[Number(ttsVoice.value || 0)])
      || candidates.find((voice) => voice.lang.toLowerCase().startsWith(language))
      || null;

    utterance.lang = voice?.lang || (storyVersion === "English" ? "en-US" : "zh-CN");
    utterance.rate = ttsConfig.rate || Number(ttsSpeed.value || 1);
    utterance.volume = ttsConfig.volume || 1;
    utterance.voice = preferredVoice;
    currentUtterance = utterance;
  }

  function finishSpeech(token, keepActive = false) {
    if (token !== activeSpeechToken) return;
    window.ATO_STORY_READING_HIGHLIGHT?.clear();
    currentUtterance = null;
    if (keepActive) return;
    isSpeaking = false;
    isSpeechPaused = false;
    updateSpeechControls();
  }

  function speakWithBrowser(text, token, options = {}) {
    const android = window.ATOAndroid;
    if (android && typeof android.speakStoryText === "function" && android.storyTtsReady()) {
      return speakWithAndroidTts(text, token, options).then((started) => {
        if (started) {
          finishSpeech(token, options.keepActive);
          return;
        }
        if (token !== activeSpeechToken) return;
        return speakWithWebSpeech(text, token, options);
      });
    }
    return speakWithWebSpeech(text, token, options);
  }

  function speakWithAndroidTts(text, token, options = {}) {
    if (token !== activeSpeechToken || !window.ATOAndroid || nativeTtsPending) return Promise.resolve(false);
    const utteranceId = `ato-story-${token}-${Date.now()}`;
    pushTtsStatus("Android 系统语音朗读中。", "info");
    activeNativeTts = true;
    currentUtterance = { nativeAndroid: true, utteranceId };
    return new Promise((resolve) => {
      const timeout = window.setTimeout(() => {
        if (!nativeTtsPending || nativeTtsPending.utteranceId !== utteranceId) return;
        nativeTtsPending = null;
        activeNativeTts = false;
        if (window.ATOAndroid) window.ATOAndroid.stopStoryTts();
        resolve(false);
      }, Math.max(30000, text.length * 1000 / Math.max(ttsConfig.rate || 1, 0.1)));
      nativeTtsPending = { utteranceId, token, options, timeout, resolve };
      try {
        if (!window.ATOAndroid.speakStoryText(text, utteranceId, currentTtsRate())) {
          window.clearTimeout(timeout);
          nativeTtsPending = null;
          activeNativeTts = false;
          resolve(false);
        } else {
          options.onPlayback?.();
        }
      } catch (error) {
        window.clearTimeout(timeout);
        nativeTtsPending = null;
        activeNativeTts = false;
        resolve(false);
      }
    });
  }

  window.ATOAndroidTtsResult = (utteranceId, success, error) => {
    const pending = nativeTtsPending;
    if (!pending || pending.utteranceId !== utteranceId) return;
    window.clearTimeout(pending.timeout);
    nativeTtsPending = null;
    activeNativeTts = false;
    if (pending.token === activeSpeechToken && !success && error) {
      pushTtsStatus(`${error}，尝试浏览器语音。`, "warn");
    }
    pending.resolve(success === true);
  };

  window.ATOAndroidTtsReady = () => {
    if (ttsConfig.activeEngine === "browser") {
      ttsButton.disabled = false;
      syncVoiceSelect();
    }
  };

  function speakWithWebSpeech(text, token, options = {}) {
    if (!window.speechSynthesis) return Promise.reject(new Error("当前浏览器不支持原生语音"));
    const cleanText = text.replace(/<[^>]+>/g, "").trim();
    if (!cleanText) return Promise.resolve();

    return new Promise((resolve) => {
      pushTtsStatus("浏览器原生语音朗读中。", "info");
      const utterance = new SpeechSynthesisUtterance(cleanText);
      configureUtterance(utterance, options.voice);
      utterance.onstart = () => options.onPlayback?.();
      if (options.onPlayback) {
        const sentences = [...cleanText.matchAll(/[^。！？!?]+[。！？!?]*/g)];
        let activeSentence;
        utterance.onboundary = event => {
          const sentence = sentences.find(part => event.charIndex >= part.index && event.charIndex < part.index + part[0].length);
          if (sentence && sentence !== activeSentence) {
            activeSentence = sentence;
            options.onPlayback(sentence.index, sentence.index + sentence[0].length);
          }
        };
      }

      let remainingTimeoutMs = Math.max(10000, (cleanText.length * 400) / Math.max(ttsConfig.rate || 1, 0.1));
      let timeoutCheckedAt = Date.now();
      const fallbackTimer = window.setInterval(() => {
        const now = Date.now();
        if (!isSpeechPaused) remainingTimeoutMs -= now - timeoutCheckedAt;
        timeoutCheckedAt = now;
        if (remainingTimeoutMs > 0) return;
        window.clearInterval(fallbackTimer);
        window.speechSynthesis.cancel();
        pushTtsStatus("浏览器语音长时间无响应，已停止本次朗读。", "warn");
        finishSpeech(token, options.keepActive);
        resolve();
      }, 500);

      utterance.onend = () => {
        window.clearInterval(fallbackTimer);
        finishSpeech(token, options.keepActive);
        resolve();
      };
      utterance.onerror = (event) => {
        window.clearInterval(fallbackTimer);
        if (event.error !== "canceled") pushTtsStatus(`浏览器语音错误：${event.error || "未知错误"}`, "error");
        finishSpeech(token, options.keepActive);
        resolve();
      };

      if (window.speechSynthesis.paused) window.speechSynthesis.resume();
      window.speechSynthesis.speak(utterance);
      applyPendingSpeechPause();
    });
  }

  function requestWithTimeout(url, options, timeoutMs) {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
    return fetch(url, { ...options, signal: controller.signal }).finally(() => window.clearTimeout(timeoutId));
  }

  function splitApiKeys(apiKey) {
    return String(apiKey || "")
      .split(/[\n,;]+/)
      .map((key) => key.trim())
      .filter(Boolean);
  }

  function getApiKeys(conf, fallbackKey = "sk-none") {
    const keys = splitApiKeys(conf.apiKey);
    return keys.length ? keys : [fallbackKey];
  }

  function rememberWorkingApiKey(conf, workingKey) {
    const keys = splitApiKeys(conf.apiKey);
    if (!workingKey || keys.length <= 1 || keys[0] === workingKey) return;
    conf.apiKey = [workingKey, ...keys.filter((key) => key !== workingKey)].join("\n");
    saveTtsConfig();
  }

  async function requestExternalTts(endpoint, payload, conf, isCloud, engineType) {
    const keys = getApiKeys(conf, isCloud ? "" : "sk-none");
    const failures = [];

    for (let index = 0; index < keys.length; index += 1) {
      const apiKey = keys[index];
      const headers = {
        "Content-Type": "application/json",
        "api-key": apiKey,
      };
      if (!isCloud) headers.Authorization = `Bearer ${apiKey || "sk-none"}`;

      try {
        if (keys.length > 1) {
          pushTtsStatus(`[${isCloud ? "云端" : "本地"}] 正在尝试 Key ${index + 1}/${keys.length}`, "pending");
        }

        const response = await requestWithTimeout(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        }, Number(conf.timeout || (isCloud ? 120000 : 60000)));

        if (response.ok) {
          rememberWorkingApiKey(conf, apiKey);
          return response;
        }

        const errorText = await response.text();
        failures.push(`Key ${index + 1}: HTTP ${response.status}: ${errorText.slice(0, 220)}`);
      } catch (error) {
        const message = error.name === "AbortError" ? "请求超时" : String(error.message || error);
        failures.push(`Key ${index + 1}: ${message.slice(0, 220)}`);
      }
    }

    console.error("[Story TTS] all api keys failed", { endpoint, engineType, failures });
    throw new Error(failures.join(" | ") || "all api keys failed");
  }

  // ---------- 讯飞在线语音合成（WebSocket） ----------

  function cloudProvider(conf = ttsConfig.cloud) {
    return (conf && conf.provider) || "mimo";
  }

  // 注意：签名结果是任意二进制，必须按字节做 base64，
  // 不能先当 UTF-8 文本再编码，否则高位字节会被改写、签名失效。
  function bytesToBase64(bytes) {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }

  function utf8ToBase64(text) {
    return bytesToBase64(new TextEncoder().encode(text));
  }

  // ---- 纯 JS 的 SHA-256 / HMAC-SHA256（无 crypto.subtle 时使用）----
  // crypto.subtle 只在“安全上下文”里存在：https、localhost、file:// 有，
  // 而本应用按设计跑在 http://<局域网IP>:8793/ 上 —— 那里 window.crypto.subtle
  // 是 undefined，所以只用 Web Crypto 会让讯飞合成在局域网地址上必然失败。
  // 下面这份实现让签名在任何上下文都能算出来；有 subtle 时仍优先用原生实现。
  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  function rotateRight32(value, bits) {
    return ((value >>> bits) | (value << (32 - bits))) >>> 0;
  }

  function sha256Bytes(bytes) {
    const length = bytes.length;
    const paddedLength = Math.ceil((length + 9) / 64) * 64;
    const buffer = new Uint8Array(paddedLength);
    buffer.set(bytes);
    buffer[length] = 0x80;
    const view = new DataView(buffer.buffer);
    // 位长度写成 64 位大端：高位用除法取，低位交给 >>> 0，避免 32 位移位丢位。
    view.setUint32(paddedLength - 8, Math.floor((length * 8) / 4294967296), false);
    view.setUint32(paddedLength - 4, (length * 8) >>> 0, false);

    const h = new Uint32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ]);
    const w = new Uint32Array(64);
    for (let offset = 0; offset < paddedLength; offset += 64) {
      for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
      for (let i = 16; i < 64; i += 1) {
        const s0 = rotateRight32(w[i - 15], 7) ^ rotateRight32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotateRight32(w[i - 2], 17) ^ rotateRight32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (let i = 0; i < 64; i += 1) {
        const sum1 = rotateRight32(e, 6) ^ rotateRight32(e, 11) ^ rotateRight32(e, 25);
        const choose = (e & f) ^ (~e & g);
        const temp1 = (hh + sum1 + choose + SHA256_K[i] + w[i]) >>> 0;
        const sum0 = rotateRight32(a, 2) ^ rotateRight32(a, 13) ^ rotateRight32(a, 22);
        const majority = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (sum0 + majority) >>> 0;
        hh = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
      h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
    }
    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    for (let i = 0; i < 8; i += 1) outView.setUint32(i * 4, h[i], false);
    return out;
  }

  function hmacSha256Bytes(keyBytes, messageBytes) {
    const blockSize = 64;
    const key = keyBytes.length > blockSize ? sha256Bytes(keyBytes) : keyBytes;
    const innerPad = new Uint8Array(blockSize + messageBytes.length);
    const outerPad = new Uint8Array(blockSize + 32);
    for (let i = 0; i < blockSize; i += 1) {
      const byte = i < key.length ? key[i] : 0;
      innerPad[i] = byte ^ 0x36;
      outerPad[i] = byte ^ 0x5c;
    }
    innerPad.set(messageBytes, blockSize);
    outerPad.set(sha256Bytes(innerPad), blockSize);
    return sha256Bytes(outerPad);
  }

  async function hmacSha256Base64(secret, message) {
    const encoder = new TextEncoder();
    if (window.crypto?.subtle) {
      const key = await window.crypto.subtle.importKey(
        "raw",
        encoder.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const signature = await window.crypto.subtle.sign("HMAC", key, encoder.encode(message));
      return bytesToBase64(new Uint8Array(signature));
    }
    // 明文 HTTP（局域网地址）下没有 crypto.subtle：用上面的纯 JS 实现，
    // 结果与 Web Crypto 逐字节一致（tools/test-story-tts-xfyun.cjs 会比对）。
    return bytesToBase64(hmacSha256Bytes(encoder.encode(secret), encoder.encode(message)));
  }

  async function buildXfyunAuthUrl(host, path, apiKey, apiSecret) {
    const date = new Date().toUTCString();
    // WebSocket 握手是 GET，签名里的请求行必须与之一致。
    const signatureOrigin = `host: ${host}\ndate: ${date}\nGET ${path} HTTP/1.1`;
    const signature = await hmacSha256Base64(apiSecret, signatureOrigin);
    const authorizationOrigin = `api_key="${apiKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`;
    const query = new URLSearchParams({
      host,
      date,
      authorization: utf8ToBase64(authorizationOrigin),
    });
    return `wss://${host}${path}?${query.toString()}`;
  }

  function isXfyunConfigured(xf) {
    return Boolean(xf && xf.appId && xf.apiKey && xf.apiSecret);
  }

  function synthesizeXfyunOnline(text, conf) {
    const xf = conf.xfyun || {};
    if (!isXfyunConfigured(xf)) {
      return Promise.reject(new Error("讯飞未配置 AppID / APIKey / APISecret"));
    }
    const timeoutMs = Number(xf.timeout || conf.timeout || 60000);
    const path = "/v2/tts";

    return buildXfyunAuthUrl(xf.host || "tts-api.xfyun.cn", path, xf.apiKey, xf.apiSecret)
      .then((url) => new Promise((resolve, reject) => {
        let socket;
        try {
          socket = new WebSocket(url);
        } catch (error) {
          reject(new Error(`无法建立讯飞连接：${String(error.message || error)}`));
          return;
        }

        const pieces = [];
        let settled = false;
        const timer = window.setTimeout(() => {
          done(new Error("讯飞合成超时"));
        }, timeoutMs);

        function done(error, blob) {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          try {
            socket.close();
          } catch {
            // 忽略关闭异常
          }
          if (error) reject(error);
          else resolve(blob);
        }

        socket.onopen = () => {
          socket.send(JSON.stringify({
            common: { app_id: xf.appId },
            business: {
              aue: "lame",
              sfl: 1,
              auf: `audio/L16;rate=${Number(xf.sampleRate) || 16000}`,
              vcn: xf.vcn || "x4_xiaoyan",
              tte: "UTF8",
              speed: Number(xf.speed ?? 50),
              volume: Number(xf.volume ?? 50),
              pitch: Number(xf.pitch ?? 50),
            },
            data: { status: 2, text: utf8ToBase64(text) },
          }));
        };

        socket.onmessage = (event) => {
          let frame;
          try {
            frame = JSON.parse(typeof event.data === "string" ? event.data : "");
          } catch {
            done(new Error("讯飞返回了无法解析的数据"));
            return;
          }
          if (Number(frame.code) !== 0) {
            const hint = String(frame.code) === "11200"
              ? "（服务或发音人未授权，请到讯飞控制台开通）"
              : "";
            done(new Error(`讯飞错误 ${frame.code}：${frame.message || ""}${hint}`));
            return;
          }
          const audio = frame?.data?.audio;
          if (typeof audio === "string" && audio.length) {
            pieces.push(decodeBase64Audio(audio));
          }
          if (Number(frame?.data?.status) === 2) {
            if (!pieces.length) {
              done(new Error("讯飞没有返回音频数据"));
              return;
            }
            done(null, new Blob(pieces, { type: "audio/mpeg" }));
          }
        };

        socket.onerror = () => {
          done(new Error("讯飞连接失败：请检查网络，或 AppID / APIKey / APISecret 是否正确"));
        };

        socket.onclose = (event) => {
          if (!settled) {
            done(new Error(`讯飞连接提前关闭（code=${event.code}）`));
          }
        };
      }));
  }

  // ---------- 豆包语音合成（火山引擎「语音合成大模型」同步 HTTP 接口） ----------
  // POST /api/v1/tts：app{appid,token,cluster} 三段式 body，请求头用 Authorization: Bearer;<token>
  // （分号是火山引擎的老写法，不是笔误），返回体 data 字段是 base64 音频。

  function doubaoConfig(conf = ttsConfig.cloud) {
    return { ...defaultTtsConfig.cloud.doubao, ...((conf && conf.doubao) || {}) };
  }

  function isDoubaoConfigured(db) {
    return Boolean(db && db.appId && db.accessToken);
  }

  function doubaoEndpoint(db) {
    return String((db && db.endpoint) || "").trim() || doubaoApiEndpoint;
  }

  function doubaoMimeType(encoding) {
    const name = String(encoding || "mp3").toLowerCase();
    if (name === "wav") return "audio/wav";
    if (name === "ogg_opus" || name === "ogg") return "audio/ogg";
    return "audio/mpeg";
  }

  function doubaoVoiceLabel(db) {
    const voice = (db && db.voiceType) || doubaoDefaultVoice;
    return (db && db.voiceLabel) || doubaoPresetVoices.find((item) => item.id === voice)?.label || voice;
  }

  // 只给已知错误码补一句人话提示，原始 code 与 message 始终照原样带出去。
  function doubaoErrorHint(code, message) {
    const text = String(message || "");
    if (code === 3001) return "（请求无效：检查文本是否为空或含接口不认的字符）";
    if (code === 3003) return "（并发/QPS 超限：稍后重试，或到控制台提额）";
    if (code === 3005) return "（服务内部错误：稍后重试）";
    if (code === 3010) return "（文本超过接口上限：请用更短的分段朗读）";
    if (code === 4003) return "（音色未授权：先在控制台开通这个 voice_type）";
    if (code === 4001 || code === 401) return "（鉴权失败：检查 App ID 与 Access Token）";
    if (/token|auth|鉴权|permission|forbidden/i.test(text)) return "（鉴权失败：检查 App ID 与 Access Token）";
    return "";
  }

  // crypto.randomUUID 只在安全上下文里有；本应用跑在 http://<局域网IP> 上，
  // 所以这里自己拼一个 v4 UUID（讯飞那段也有同样的坑，见 hmacSha256Base64）。
  function doubaoRequestId() {
    const bytes = new Uint8Array(16);
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    if (window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
    return [hex.slice(0, 4), hex.slice(4, 6), hex.slice(6, 8), hex.slice(8, 10), hex.slice(10, 16)]
      .map((group) => group.join(""))
      .join("-");
  }

  async function synthesizeDoubaoOnline(text, conf) {
    const db = doubaoConfig(conf);
    if (!isDoubaoConfigured(db)) {
      throw new Error("豆包未配置 App ID / Access Token");
    }
    const endpoint = doubaoEndpoint(db);
    const encoding = String(db.encoding || "mp3");
    const payload = {
      app: { appid: db.appId, token: db.accessToken, cluster: db.cluster || "volcano_tts" },
      user: { uid: db.uid || "ato-assistant" },
      audio: {
        voice_type: db.voiceType || doubaoDefaultVoice,
        encoding,
        rate: Number(db.sampleRate) || 24000,
        speed_ratio: Number(db.speedRatio ?? 1),
        loudness_ratio: Number(db.loudnessRatio ?? 1),
      },
      request: { reqid: doubaoRequestId(), text, operation: "query" },
    };

    let response;
    try {
      response = await requestWithTimeout(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer;${db.accessToken}`,
        },
        body: JSON.stringify(payload),
      }, Number(db.timeout || 60000));
    } catch (error) {
      if (error.name === "AbortError") throw new Error("豆包合成超时");
      // 被跨域拦下时 fetch 只抛 TypeError，拿不到状态码，单独点一句。
      throw new Error(`豆包请求失败：${String(error.message || error)}（若为跨域失败，请检查网络，或改用本地部署 / 浏览器原生引擎）`);
    }

    const bodyText = await response.text();
    let data = null;
    try {
      data = JSON.parse(bodyText);
    } catch {
      data = null;
    }

    if (!response.ok || !data) {
      const detail = data?.message || data?.Message || bodyText.slice(0, 180) || `HTTP ${response.status}`;
      throw new Error(`豆包 HTTP ${response.status}：${detail}${doubaoErrorHint(Number(data?.code), detail)}`);
    }
    if (Number(data.code) !== 3000) {
      const detail = data.message || data.Message || "未知错误";
      throw new Error(`豆包错误 ${data.code}：${detail}${doubaoErrorHint(Number(data.code), detail)}`);
    }

    const encodedAudio = data.data || data.audio;
    if (typeof encodedAudio !== "string" || !encodedAudio.length) {
      throw new Error("豆包响应中没有音频数据");
    }
    return new Blob([decodeBase64Audio(encodedAudio)], { type: doubaoMimeType(encoding) });
  }

  async function speakWithDoubao(text, token, conf, options = {}) {
    const db = doubaoConfig(conf);
    const label = doubaoVoiceLabel(db);
    try {
      pushTtsStatus(`[云端·豆包] 请求中：${label}`, "pending");
      const blob = await synthesizeDoubaoOnline(text, conf);
      if (token !== activeSpeechToken) return true;
      pushTtsStatus(`[云端·豆包] 连接成功：${label}`, "success");
      await playAudioBlob(blob, token, options.keepActive);
      return true;
    } catch (error) {
      clearActiveAudio();
      if (token === activeSpeechToken) currentUtterance = null;
      const message = String(error?.message || error);
      console.error("[Story TTS] doubao request failed", error);
      pushTtsStatus(`云端·豆包请求失败：${message.slice(0, 140)}`, /鉴权|未授权|401|403|token/i.test(message) ? "error" : "warn");
      return false;
    }
  }

  async function speakWithXfyun(text, token, conf, options = {}) {
    const xf = conf.xfyun || {};
    const label = `${xf.voiceLabel || xf.vcn || "讯飞音色"}`;
    try {
      pushTtsStatus(`[云端·讯飞] 请求中：${label}`, "pending");
      const blob = await synthesizeXfyunOnline(text, conf);
      if (token !== activeSpeechToken) return true;
      pushTtsStatus(`[云端·讯飞] 连接成功：${label}`, "success");
      await playAudioBlob(blob, token, options.keepActive);
      return true;
    } catch (error) {
      clearActiveAudio();
      if (token === activeSpeechToken) currentUtterance = null;
      const message = String(error?.message || error);
      console.error("[Story TTS] xfyun request failed", error);
      pushTtsStatus(`云端·讯飞请求失败：${message.slice(0, 120)}`, /未授权|11200|鉴权|签名/i.test(message) ? "error" : "warn");
      return false;
    }
  }

  async function speakWithExternal(text, token, engineType, overrides = null, options = {}) {
    const isCloud = engineType === "cloud";
    const conf = overrides || (isCloud ? ttsConfig.cloud : ttsConfig.local);
    if (isCloud && cloudProvider(conf) === "xfyun") {
      return speakWithXfyun(text, token, conf, options);
    }
    if (isCloud && cloudProvider(conf) === "doubao") {
      return speakWithDoubao(text, token, conf, options);
    }
    const baseUrl = normalizeBaseUrl(conf.baseUrl);
    if (!baseUrl) {
      pushTtsStatus(`${isCloud ? "云端" : "本地"}引擎未配置 Base URL，准备回退浏览器。`, "warn");
      return false;
    }

    const model = isCloud
      ? (conf.voiceCloneDataUrl && conf.voiceCloneModel ? conf.voiceCloneModel : conf.builtInModel)
      : conf.model;
    if (!model) {
      pushTtsStatus(`${isCloud ? "云端" : "本地"}引擎未配置模型，准备回退浏览器。`, "warn");
      return false;
    }

    const modeLabel = isCloud
      ? (conf.voiceCloneDataUrl ? "克隆音色" : `预设 ${conf.voice || "动态音色"}`)
      : `本地模型 ${model}`;
    const endpoint = isCloud ? `${baseUrl}/chat/completions` : `${baseUrl}/audio/speech`;

    try {
      pushTtsStatus(`[${isCloud ? "云端" : "本地"}] 请求中：${modeLabel}`, "pending");

      let payload;
      if (isCloud) {
        const audio = { format: conf.audioFormat || "wav" };
        const voice = conf.voiceCloneDataUrl || conf.voice;
        if (voice) audio.voice = voice;
        payload = {
          model,
          messages: [
            ...(conf.userMessage ? [{ role: "user", content: conf.userMessage }] : []),
            { role: "assistant", content: text },
          ],
          audio,
        };
      } else {
        payload = { model, input: text };
        if (conf.voice) payload.voice = conf.voice;
        if (conf.userMessage) payload.prompt = conf.userMessage;
      }

      const response = await requestExternalTts(endpoint, payload, conf, isCloud, engineType);

      if (token !== activeSpeechToken) return true;

      let audioBlob;
      if (isCloud) {
        const data = await response.json();
        const audioBase64 = data?.choices?.[0]?.message?.audio?.data;
        if (!audioBase64) throw new Error("响应中没有音频数据");
        const audioBytes = decodeBase64Audio(audioBase64);
        audioBlob = new Blob([audioBytes], { type: `audio/${conf.audioFormat || "wav"}` });
      } else {
        audioBlob = await response.blob();
      }

      const audioUrl = URL.createObjectURL(audioBlob);
      const audio = new Audio(audioUrl);
      applyAudioPlaybackRate(audio);
      activeAudio = audio;
      activeAudioUrl = audioUrl;
      currentUtterance = audio;

      await new Promise((resolve, reject) => {
        audio.onended = () => {
          clearActiveAudio(audio, audioUrl);
          pushTtsStatus(`播放完成：${modeLabel}`, "success");
          finishSpeech(token, options.keepActive);
          resolve();
        };
        audio.onerror = () => {
          clearActiveAudio(audio, audioUrl);
          reject(new Error("音频播放失败"));
        };
        audio.play().then(() => {
          applyPendingSpeechPause();
          pushTtsStatus(`连接成功：${modeLabel}`, "success");
        }).catch(reject);
      });
      return true;
    } catch (error) {
      clearActiveAudio();
      if (token === activeSpeechToken) currentUtterance = null;
      const message = error.name === "AbortError" ? "请求超时" : String(error.message || error);
      console.error("[Story TTS] external request failed", {
        endpoint,
        engineType,
        message,
        error,
      });
      pushTtsStatus(`${isCloud ? "云端" : "本地"}请求失败：${message.slice(0, 90)}`, /401|unauthorized|invalid token/i.test(message) ? "error" : "warn");
      return false;
    }
  }

  async function fetchExternalAudio(text, token, engineType, overrides = null) {
    const isCloud = engineType === "cloud";
    const conf = overrides || (isCloud ? ttsConfig.cloud : ttsConfig.local);
    if (isCloud && cloudProvider(conf) === "xfyun") {
      const blob = await synthesizeXfyunOnline(text, conf);
      if (token !== null && token !== activeSpeechToken) throw new Error("朗读已停止");
      return blob;
    }
    if (isCloud && cloudProvider(conf) === "doubao") {
      const blob = await synthesizeDoubaoOnline(text, conf);
      if (token !== null && token !== activeSpeechToken) throw new Error("朗读已停止");
      return blob;
    }
    const baseUrl = normalizeBaseUrl(conf.baseUrl);
    if (!baseUrl) throw new Error(`${isCloud ? "云端" : "本地"}引擎未配置 Base URL`);

    const model = isCloud
      ? (conf.voiceCloneDataUrl && conf.voiceCloneModel ? conf.voiceCloneModel : conf.builtInModel)
      : conf.model;
    if (!model) throw new Error(`${isCloud ? "云端" : "本地"}引擎未配置模型`);

    const endpoint = isCloud ? `${baseUrl}/chat/completions` : `${baseUrl}/audio/speech`;
    let payload;
    if (isCloud) {
      const audio = { format: conf.audioFormat || "wav" };
      const voice = conf.voiceCloneDataUrl || conf.voice;
      if (voice) audio.voice = voice;
      payload = {
        model,
        messages: [
          ...(conf.userMessage ? [{ role: "user", content: conf.userMessage }] : []),
          { role: "assistant", content: text },
        ],
        audio,
      };
    } else {
      payload = { model, input: text };
      if (conf.voice) payload.voice = conf.voice;
      if (conf.userMessage) payload.prompt = conf.userMessage;
    }

    const response = await requestExternalTts(endpoint, payload, conf, isCloud, engineType);

    if (token !== null && token !== activeSpeechToken) throw new Error("朗读已停止");

    if (!isCloud) return response.blob();

    const data = await response.json();
    const audioBase64 = data?.choices?.[0]?.message?.audio?.data;
    if (!audioBase64) throw new Error("响应中没有音频数据");
    const audioBytes = decodeBase64Audio(audioBase64);
    return new Blob([audioBytes], { type: `audio/${conf.audioFormat || "wav"}` });
  }

  function externalAudioCacheKey(text) {
    const isCloud = ttsConfig.activeEngine === "cloud";
    const conf = isCloud ? ttsConfig.cloud : ttsConfig.local;
    if (isCloud && cloudProvider(conf) === "xfyun") {
      const xf = conf.xfyun || {};
      return [
        ttsConfig.activeEngine,
        "xfyun",
        xf.host || "",
        xf.vcn || "",
        xf.speed ?? "",
        xf.volume ?? "",
        xf.pitch ?? "",
        text,
      ].join("\u001f");
    }
    if (isCloud && cloudProvider(conf) === "doubao") {
      const db = doubaoConfig(conf);
      return [
        "cloud",
        "doubao",
        doubaoEndpoint(db),
        db.appId || "",
        db.cluster || "",
        db.voiceType || "",
        db.encoding || "",
        db.sampleRate ?? "",
        db.speedRatio ?? "",
        db.loudnessRatio ?? "",
        text,
      ].join("\u001f");
    }
    const model = isCloud
      ? (conf.voiceCloneDataUrl && conf.voiceCloneModel ? conf.voiceCloneModel : conf.builtInModel)
      : conf.model;
    const voice = isCloud ? (conf.voiceCloneDataUrl ? "clone" : conf.voice) : conf.voice;
    return [
      ttsConfig.activeEngine,
      normalizeBaseUrl(conf.baseUrl),
      model || "",
      voice || "",
      conf.audioFormat || "",
      conf.userMessage || "",
      text,
    ].join("\u001f");
  }

  function rememberExternalAudioCache(key, job) {
    if (!externalAudioCache.has(key) && externalAudioCache.size >= externalAudioCacheMax) {
      const oldestKey = externalAudioCache.keys().next().value;
      externalAudioCache.delete(oldestKey);
    }
    externalAudioCache.set(key, job);
  }

  function getExternalAudioJob(text, token = null) {
    const key = externalAudioCacheKey(text);
    if (externalAudioCache.has(key)) return externalAudioCache.get(key);

    const job = fetchExternalAudio(text, token, ttsConfig.activeEngine)
      .catch((error) => {
        externalAudioCache.delete(key);
        throw error;
      });
    rememberExternalAudioCache(key, job);
    return job;
  }

  function hasExternalAudioJob(text) {
    return externalAudioCache.has(externalAudioCacheKey(text));
  }

  function collectLikelyJumpIds(entry) {
    const ids = new Set(Array.isArray(entry.links) ? entry.links : []);
    const pattern = /(?:请参阅|参见|返回|前往|查看|See|Go to|Return to)[^0-9M]{0,16}(M\d{3,4}|\d{4})/gi;
    let match;
    while ((match = pattern.exec(entry.text || "")) !== null) {
      ids.add(match[1]);
    }
    return Array.from(ids);
  }

  function prewarmLinkedEntries(entry) {
    if (!(ttsConfig.activeEngine === "cloud" || ttsConfig.activeEngine === "local")) return;
    if (storyAudioManifest) return;
    const book = currentBook();
    const targets = collectLikelyJumpIds(getDisplayEntry(entry))
      .map((id) => preferredEntry(book, id, {
        chapterKey: entry.chapterKey,
        encounterKey: entry.encounterKey,
      }))
      .filter(Boolean)
      .filter((target, index, array) => array.findIndex((item) => item.key === target.key) === index)
      .slice(0, 6);

    targets.forEach((target) => {
      const chunks = createSpeechChunks(prepareSpeechText(getSpeechEntryText(target))).slice(0, 5);
      chunks.forEach((chunk) => {
        getExternalAudioJob(chunk).catch(() => {});
      });
    });
    if (targets.length) pushTtsStatus(`已预读取 ${targets.length} 个可能跳转段落。`, "info");
  }

  function prewarmEntryStart(entry) {
    if (!(ttsConfig.activeEngine === "cloud" || ttsConfig.activeEngine === "local")) return;
    if (storyAudioManifest || hasCachedEntryAudio(entry)) return;
    const chunks = createSpeechChunks(prepareSpeechText(getSpeechEntryText(entry))).slice(0, 5);
    if (!chunks.length) return;

    let hits = 0;
    chunks.forEach((chunk) => {
      if (hasExternalAudioJob(chunk)) hits += 1;
      getExternalAudioJob(chunk).catch(() => {});
    });
    pushTtsStatus(`当前段落语音预热 ${hits}/${chunks.length} 已命中。`, hits ? "success" : "pending");
  }

  function prewarmJumpTarget(id, options = {}) {
    const entry = preferredEntry(currentBook(), id, options);
    if (!entry) return;
    if (ttsConfig.activeEngine === "device") {
      if (sameDeviceStory(activeEntry, entry)) scheduleDevicePrewarm(entry);
    } else {
      prewarmEntryStart(entry);
    }
  }

  function sameDeviceStory(source, target) {
    return source && target && source.key !== target.key
      && entryBookId(source) === entryBookId(target)
      && source.chapterKey === target.chapterKey
      && (!source.encounterKey || !target.encounterKey || source.encounterKey === target.encounterKey);
  }

  function scheduleDevicePrewarm(target) {
    if (ttsConfig.activeEngine !== "device" || !window.ATO_STORY_DEVICE_TTS?.isWarm()) return;
    if (target) pendingDeviceJump = { source: activeEntry, target };
    window.clearTimeout(devicePrewarmTimer);
    devicePrewarmTimer = window.setTimeout(() => void prewarmDeviceLinks(), target ? 120 : 500);
  }

  async function prewarmDeviceLinks() {
    const device = window.ATO_STORY_DEVICE_TTS;
    const source = activeEntry;
    const version = storyVersion;
    const canPrewarm = () => source === activeEntry && version === storyVersion
      && ttsConfig.activeEngine === "device" && deviceSynthesisToken === null && !document.hidden;
    if (!source || devicePrewarming || !canPrewarm()) return;

    const preferred = pendingDeviceJump?.source === source ? pendingDeviceJump.target : null;
    pendingDeviceJump = null;
    const automatic = Array.from(storyText.querySelectorAll(".jump-link[data-id]"))
      .filter(button => !button.closest(".story-outcome"))
      .map(button => preferredEntry(currentBook(), button.dataset.id, { chapterHint: button.dataset.chapterHint }));
    for (const id of Array.isArray(source.links) ? source.links : []) {
      automatic.push(preferredEntry(currentBook(), id, { chapterKey: source.chapterKey, encounterKey: source.encounterKey }));
    }
    const targets = new Map();
    for (const entry of [preferred, ...automatic]) {
      if (sameDeviceStory(source, entry)) targets.set(entry.key, entry);
      if (targets.size === 2) break;
    }

    devicePrewarming = true;
    try {
      for (const entry of targets.values()) {
        if (!canPrewarm() || pendingDeviceJump) break;
        const guide = await matchDeviceGuide(entry);
        if (!canPrewarm()) return;
        prewarmedDeviceEntries.set(entry, { version, guide });
        const parts = deviceNarrationParts({ text: getSpeechEntryText(entry) }, guide);
        const chunks = deviceSpeechChunks(parts)
          .slice(0, entry === preferred ? 4 : 3);
        for (const { text, slot } of chunks) {
          if (!canPrewarm() || pendingDeviceJump) return;
          if (!await device.synthesizeCached(text, slot)) return;
        }
      }
    } catch {
      // The regular reader can retry if the player follows this link.
    } finally {
      devicePrewarming = false;
      if (pendingDeviceJump || activeEntry !== source) scheduleDevicePrewarm();
    }
  }

  async function previewCloudVoices() {
    const token = ++activeSpeechToken;
    stopActiveAudio();
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    currentUtterance = null;
    beginSpeech();

    const isXfyun = cloudProvider() === "xfyun";
    const isDoubao = cloudProvider() === "doubao";
    const originalVoice = ttsConfig.cloud.voice;
    const originalXfyunVcn = ttsConfig.cloud.xfyun?.vcn;
    const originalDoubaoVoice = ttsConfig.cloud.doubao?.voiceType;
    const sampleText = "这是故事书语音试听。愿你的航程顺利，选择清晰。";
    const voiceList = isXfyun
      ? xfyunPresetVoices.map((voice) => voice.vcn)
      : isDoubao
        ? doubaoPresetVoices.map((voice) => voice.id)
        : cloudPresetVoices;

    try {
      for (const voice of voiceList) {
        if (token !== activeSpeechToken) return;
        if (isXfyun) {
          ttsConfig.cloud.xfyun.vcn = voice;
          pushTtsStatus(`试听音色：${voice}`, "info");
        } else if (isDoubao) {
          ttsConfig.cloud.doubao.voiceType = voice;
          ttsConfig.cloud.doubao.voiceLabel = doubaoPresetVoices.find((item) => item.id === voice)?.label || "";
          pushTtsStatus(`试听音色：${doubaoPresetVoices.find((item) => item.id === voice)?.label || voice}`, "info");
        } else {
          ttsConfig.cloud.voice = voice;
          pushTtsStatus(`试听音色：${voice}`, "info");
        }
        const blob = await fetchExternalAudio(sampleText, token, "cloud");
        if (token !== activeSpeechToken) return;
        await playAudioBlob(blob, token, true);
      }
      pushTtsStatus("全部预设音色试听完成。", "success");
    } catch (error) {
      if (token === activeSpeechToken) {
        pushTtsStatus(`音色试听失败：${String(error.message || error).slice(0, 100)}`, "error");
      }
    } finally {
      ttsConfig.cloud.voice = originalVoice;
      if (isXfyun && ttsConfig.cloud.xfyun) ttsConfig.cloud.xfyun.vcn = originalXfyunVcn;
      if (isDoubao && ttsConfig.cloud.doubao) ttsConfig.cloud.doubao.voiceType = originalDoubaoVoice;
      if (token === activeSpeechToken) finishSpeech(token);
    }
  }

  function playAudioBlob(audioBlob, token, keepActive = false, onPlayback) {
    return new Promise((resolve, reject) => {
      const audioUrl = URL.createObjectURL(audioBlob);
      const audio = new Audio(audioUrl);
      applyAudioPlaybackRate(audio);
      activeAudio = audio;
      activeAudioUrl = audioUrl;
      currentUtterance = audio;

      audio.onended = () => {
        clearActiveAudio(audio, audioUrl);
        finishSpeech(token, keepActive);
        resolve();
      };
      audio.onerror = () => {
        clearActiveAudio(audio, audioUrl);
        reject(new Error("音频播放失败"));
      };
      if (onPlayback) audio.addEventListener("playing", () => onPlayback(), { once: true });
      audio.play().then(applyPendingSpeechPause).catch(reject);
    });
  }

  function splitLongSpeechPart(part, maxLength) {
    if (part.length <= maxLength) return [part];

    const chunks = [];
    let rest = part;
    while (rest.length > maxLength) {
      const windowText = rest.slice(0, maxLength + 1);
      const breakAt = Math.max(
        windowText.lastIndexOf("，"),
        windowText.lastIndexOf("、"),
        windowText.lastIndexOf("；"),
        windowText.lastIndexOf(";"),
        windowText.lastIndexOf(",")
      );
      const cut = breakAt > 40 ? breakAt + 1 : maxLength;
      chunks.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) chunks.push(rest);
    return chunks;
  }

  function targetChunkLength(index) {
    if (index === 0) return 36;
    if (index === 1) return 64;
    if (index === 2) return 96;
    if (index < 6) return 140;
    return 220;
  }

  function createSpeechChunks(text) {
    const normalized = text.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (!normalized) return [];

    const sentenceParts = normalized
      .match(/[^。！？!?]+[。！？!?]?/g) || [normalized];
    const units = sentenceParts
      .flatMap((part) => splitLongSpeechPart(part.trim(), 80))
      .map((part) => part.trim())
      .filter(Boolean);

    const chunks = [];
    let current = "";
    units.forEach((unit) => {
      const targetLength = targetChunkLength(chunks.length);
      const next = current ? `${current}${unit}` : unit;
      if (current && next.length > targetLength) {
        chunks.push(current);
        current = unit;
      } else {
        current = next;
      }
    });
    if (current) chunks.push(current);
    return chunks.flatMap((part, index) => splitLongSpeechPart(part, targetChunkLength(index) + 40));
  }

  function voiceKey(voice) {
    return voice.voiceURI || voice.name;
  }

  function dialogueReading() {
    if (ttsConfig.activeEngine !== "browser" || voices.length < 2) return null;
    const [first, second] = dialogueVoiceFields.map(({ key }) =>
      voices.find(voice => voiceKey(voice) === ttsConfig[key]));
    return first || second ? { voices: [first, second || first], turn: 0 } : null;
  }

  function quotedSpeech(text) {
    return text.matchAll(/“[^“”]+”|"[^"\n]+"/g);
  }

  function dialogueChunks(text, source, dialogue) {
    const narrator = value => createSpeechChunks(value).map(text => ({ text }));
    if (!dialogue || !source || quotedSpeech(text).next().done) return narrator(text);
    const chunks = [];
    for (const paragraph of source.speech.split(/\n[ \t\r]*\n+/)) {
      const line = prepareSpeechText(paragraph.replace(/<[^>]+>/g, ""));
      const quotes = [...quotedSpeech(line)];
      if (!quotes.length) {
        chunks.push(...narrator(line));
        continue;
      }
      const voice = dialogue.voices[dialogue.turn++ % dialogue.voices.length];
      let offset = 0;
      for (const match of quotes) {
        chunks.push(...narrator(line.slice(offset, match.index)));
        chunks.push(...createSpeechChunks(match[0].slice(1, -1)).map(text => ({ text, voice })));
        offset = match.index + match[0].length;
      }
      chunks.push(...narrator(line.slice(offset)));
    }
    return chunks;
  }

  async function speakText(text, source, dialogue) {
    const cleanText = text.replace(/<[^>]+>/g, "").trim();
    if (!cleanText) return;

    const token = ++activeSpeechToken;
    const chunks = dialogueChunks(cleanText, source, dialogue);
    if (!chunks.length) return;
    beginSpeech();
    const match = narrationHighlight(source);
    let prefixLength = prepareSpeechText(source?.prefix || "").length;

    try {
      let externalUsable = ttsConfig.activeEngine === "cloud" || ttsConfig.activeEngine === "local";
      let fallbackToBrowser = false;
      const audioJobs = new Map();
      const prefetchWindow = 5;

      const queueExternalFetch = (index) => {
        if (!externalUsable || fallbackToBrowser || index >= chunks.length || audioJobs.has(index)) return;
        audioJobs.set(index, getExternalAudioJob(chunks[index].text, token)
          .then((blob) => ({ ok: true, blob }))
          .catch((error) => ({ ok: false, error })));
      };

      if (externalUsable) {
        for (let index = 0; index < Math.min(prefetchWindow, chunks.length); index += 1) {
          queueExternalFetch(index);
        }
      }

      for (let index = 0; index < chunks.length; index += 1) {
        if (token !== activeSpeechToken) return;
        const { text: chunk, voice } = chunks[index];
        const showReading = match?.(chunk, prefixLength);
        prefixLength = Math.max(0, prefixLength - chunk.length);
        const onPlayback = showReading && ((start, end) => {
          if (token === activeSpeechToken) showReading(start, end);
        });
        const keepActive = index < chunks.length - 1;
        pushTtsStatus(`分句朗读 ${index + 1}/${chunks.length}`, "info");

        let usedExternal = false;
        if (externalUsable && !fallbackToBrowser) {
          queueExternalFetch(index);
          queueExternalFetch(index + prefetchWindow);
          const result = await audioJobs.get(index);
          audioJobs.delete(index);
          if (token !== activeSpeechToken) return;
          if (result.ok) {
            queueExternalFetch(index + prefetchWindow + 1);
            await playAudioBlob(result.blob, token, keepActive, onPlayback);
            usedExternal = true;
          } else {
            const message = String(result.error?.message || result.error || "未知错误");
            console.error("[Story TTS] prefetch request failed", result.error);
            pushTtsStatus(`云端预取失败：${message.slice(0, 90)}`, /401|unauthorized|invalid token/i.test(message) ? "error" : "warn");
            fallbackToBrowser = true;
          }
        }
        if (token !== activeSpeechToken) return;
        if (usedExternal) continue;

        if (ttsConfig.activeEngine !== "browser" && externalUsable) {
          pushTtsStatus("外部引擎不可用，后续已回退到浏览器原生语音。", "warn");
          externalUsable = false;
        }
        await speakWithBrowser(chunk, token, { keepActive, onPlayback, voice });
      }
      finishSpeech(token);
    } catch (error) {
      if (token !== activeSpeechToken) return;
      pushTtsStatus(`朗读失败：${String(error.message || error)}`, "error");
      finishSpeech(token);
      return false;
    }
  }

  // Source text, search and save schemas remain unchanged; verified icon names feed TTS.
  // Only explicitly mapped text ranges are rendered as local images.
  let mixedMediaRender = null;
  function mixedMediaContext(entry) {
    const bookId = currentBook()?.id || "";
    const variant = storyVersion === "官方版" && supportsOfficialVersion() ? "official" : "fan";
    // Mappings are audited per source variant: C1-C3 and C4-C5 all carry both variants now
    // (C4-C5 official rows were re-anchored on the 2026-10-06 官方正文). An entry without
    // rows for the current variant simply stays plain text.
    if (!/^c[1-5]$/.test(bookId)) return null;
    if (/^(?:story-card|doom-card|rules?)$/.test(entry.chapterKey || "")) return null;
    return { schema: 1, bookId, entryKey: entry.key, variant };
  }
  // C5 战斗标题（R3 审计过的显示层加粗）：只改可见标题的字重，正文、锚点与存档字节不动。
  // 测试会单独抽取本函数求值，所以标题钩子写在函数内部，不依赖外层辅助函数。
  function renderMixedStoryText(entry) {
    const headings = window.ATO_C5_BATTLE_HEADINGS;
    const withBattleHeadings = (html) => headings?.schema === 1 && typeof headings.formatHTML === "function"
      ? headings.formatHTML(mixedMediaContext(entry), entry.text || "", html) : html;
    if (!mixedMediaRuntime()) return withBattleHeadings(storyTablesRender(entry.text || ""));
    mixedMediaRender = mixedMediaRuntime().renderHTML(
      mixedMediaContext(entry), entry.text || "", text => storyTablesRender(text)
    );
    return withBattleHeadings(mixedMediaRender.html);
  }

  function renderStory(entry) {
    window.ATO_STORY_READING_HIGHLIGHT?.clear();
    mixedMediaRuntime()?.dispose?.(storyText);
    mixedMediaRender = null;
    const displayEntry = getDisplayEntry(entry);
    window.ATO_MIXED_MEDIA_LOADER?.load(mixedMediaContext(displayEntry));
    const isTranslatedSupplement = storyVersion !== "English" && Boolean(displayEntry.originalText);
    // C5 的 AI 翻译条目按普通条目排版：没有「AI 翻译」标题、提醒、英文原文，也不挂原书图片；
    // 战斗条目的 AIBP 入口照旧保留。其它册若以后出现翻译条目，仍走 renderAiTranslatedSupplement。
    const plainLayoutSupplement = isTranslatedSupplement && translatedSupplementUsesPlainLayout(displayEntry);
    const imagesHtml = plainLayoutSupplement
      ? ""
      : renderBattleImages(displayEntry, {
        includeAibpLink: !isTranslatedSupplement,
      });
    const html = isTranslatedSupplement && !plainLayoutSupplement
      ? renderAiTranslatedSupplement(displayEntry, imagesHtml)
      : displayEntry.html
      ? renderHtmlStory(displayEntry, imagesHtml)
      : displayEntry.chapterKey === "battle"
      ? renderBattleSectionedStory(displayEntry, imagesHtml)
      : displayEntry.chapterKey === "special-aftermath"
        ? renderSectionedStory(displayEntry, imagesHtml)
        : `${renderMixedStoryText(displayEntry)}${imagesHtml ? `<div class="battle-gallery">${imagesHtml}</div>` : ""}`;
    const envelopeLink = isTranslatedSupplement ? "" : envelopeAibpLink(displayEntry, entryBookId(displayEntry));
    const supplementAibpLink = plainLayoutSupplement && displayEntry.chapterKey === "battle"
      ? battleAibpLink(displayEntry)
      : "";
    let ruleCard = "";
    if (/^(?:story|doom)-card$/.test(entry.chapterKey) && !activeOfficialScan(entry)?.src) {
      const officialText = officialEntries.get(`${currentBook()?.id}:${entry.key}`)?.officialText;
      const sourceText = storyVersion === "官方版" && supportsOfficialVersion() ? officialText : displayEntry.text;
      // The card's title entry may contain only narrative. Show the printed rules there as well.
      if (!/^规则(?:\s|$)/.test(entry.title) || !sourceText?.trim()) ruleCard = renderRuleCardImage(entry);
    }
    storyText.innerHTML = ruleCard + html + envelopeLink + supplementAibpLink + (ruleCard ? "" : renderOfficialScan(entry));
    if (displayEntry.html && !isTranslatedSupplement && mixedMediaRuntime()?.enhanceHTML) {
      mixedMediaRender = mixedMediaRuntime().enhanceHTML(
        storyText.querySelector(".story-html"), mixedMediaContext(displayEntry), displayEntry.text || ""
      );
    }
    mixedMediaRuntime()?.mount?.(storyText, mixedMediaRender);
    // 段首的 (拇指)/(圈) 换成原书图标。必须排在 mount 之后：混排渲染器要先按原始文本
    // 做完字符定位（prepareHTML 校验的是源文字符数），改 DOM 才不会让图片挂不上。
    window.ATO_STORY_MARKS?.decorate?.(storyText);
    window.ATO_STORY_MAIN_RECORD?.show(entry, storyText);
    annotateEntityTextNodes(storyText);
    window.ATO_STORY_RULE_HIGHLIGHTS?.decorate(storyText);
    window.ATO_STORY_CHAPTER_COVERS?.hideRepeatedTitle(storyText, storyTitleText(entry, displayEntry));
    refreshSecondScreenStoryContentToggle(Boolean(secondScreenStoryModeToggle?.checked));
  }

  function activeOfficialScan(entry = activeEntry) {
    if (!entry || storyVersion !== "官方版" || !supportsOfficialVersion()) return null;
    return officialEntries.get(`${currentBook()?.id}:${entry.key}`)?.officialScan || null;
  }

  // 声明了扫描图不等于本机真有这张图：加载失败过的条目一律按「没有扫描图」处理。
  function officialScanMissingLocally(entry = activeEntry) {
    return missingOfficialScans.has(`${currentBook()?.id}:${entry?.key}`);
  }

  function syncStoryProjectionMenu() {
    if (!projectionChoices) return;
    const online = hostedStory || Boolean(explicitSquadId);
    const onlineReady = Boolean(squadId && squadCredentials?.token && squadPhase === "story" && !squadProjectionClosed);
    const canChoose = online ? onlineReady : !secondScreenStoryModeToggle.disabled;
    const canScan = storyVersion === "官方版" && supportsOfficialVersion()
      && Boolean(activeOfficialScan()?.src) && !officialScanMissingLocally();
    const storyMode = online ? onlineReady : secondScreenStoryModeToggle.checked;
    const mode = storyMode
      ? canScan && secondScreenStoryContentToggle.checked ? "scan" : "text"
      : online ? "" : "map";
    for (const choice of projectionChoices.querySelectorAll("input")) {
      choice.checked = choice.value === mode;
      choice.disabled = !canChoose || secondScreenModeBusy || (online && choice.value === "map")
        || (choice.value === "scan" && !canScan);
      if (choice.value === "scan") choice.closest("label").hidden = !canScan;
    }
    if (online) {
      projectionStatus.textContent = onlineReady
        ? "小队投屏支持正文和原书扫描图。" : "小队进入读剧情后可投屏。";
    } else {
      projectionStatus.textContent = secondScreenModeFailure || secondScreenSnapshotFailure
        || (canChoose || secondScreenModeBusy ? "" : "请先在主控台开启第二屏幕。");
    }
  }

  async function chooseStoryProjection(event) {
    const choice = event.target;
    if (choice.name !== "storyProjection" || choice.disabled || secondScreenModeBusy) return;
    const previous = secondScreenStoryImagesPreference;
    const storyMode = choice.value !== "map";
    if (storyMode) {
      secondScreenStoryImagesPreference = choice.value === "scan";
      storeSecondScreenStoryContentPreference();
      refreshSecondScreenStoryContentToggle(true);
    }
    if (!hostedStory && !explicitSquadId && secondScreenStoryModeToggle.checked !== storyMode) {
      secondScreenStoryModeToggle.checked = storyMode;
      if (!await toggleSecondScreenStoryMode()) {
        secondScreenStoryImagesPreference = previous;
        storeSecondScreenStoryContentPreference();
        refreshSecondScreenStoryContentToggle(secondScreenStoryModeToggle.checked);
      }
    } else if (storyMode) {
      scheduleSecondScreenStorySnapshot();
    }
    syncStoryProjectionMenu();
  }

  function refreshSecondScreenStoryContentToggle(storyMode = false) {
    if (!secondScreenStoryContentLabel || !secondScreenStoryContentToggle) return;
    const officialVersion = storyVersion === "官方版" && supportsOfficialVersion();
    secondScreenStoryContentLabel.hidden = !officialVersion;
    if (!officialVersion) {
      secondScreenStoryContentToggle.disabled = true;
      secondScreenStoryContentLabel.classList.remove("disabled");
      secondScreenStoryContentLabel.title = "";
      syncStoryProjectionMenu();
      return;
    }

    const scan = activeOfficialScan();
    const missingLocally = officialScanMissingLocally();
    const hasScan = Boolean(scan?.src) && !missingLocally;
    secondScreenStoryContentToggle.checked = hasScan && secondScreenStoryImagesPreference;
    secondScreenStoryContentToggle.disabled = !storyMode || !hasScan;
    secondScreenStoryContentLabel.classList.toggle("disabled", !storyMode || !hasScan);
    secondScreenStoryContentLabel.title = !scan?.src
      ? "当前官方条目没有对应的扫描图，只能显示官方正文"
      : missingLocally
        ? "本机没有这张原书扫描图，第二屏会改为显示官方正文"
        : storyMode
          ? SECOND_SCREEN_STORY_CONTENT_TITLE
          : "请先开启第二屏故事文本模式，再切换图片或文字";
    syncStoryProjectionMenu();
  }

  function storeSecondScreenStoryContentPreference() {
    try {
      localStorage.setItem(
        "ato-second-screen-story-content-v1",
        secondScreenStoryImagesPreference ? "image" : "text"
      );
    } catch {
      // 浏览器隐私模式可能禁止 localStorage；本次切换仍需立即同步。
    }
  }

  function toggleSecondScreenStoryContent() {
    if (!secondScreenStoryContentToggle || secondScreenStoryContentToggle.disabled) return;
    secondScreenStoryImagesPreference = secondScreenStoryContentToggle.checked;
    storeSecondScreenStoryContentPreference();
    syncStoryProjectionMenu();
    scheduleSecondScreenStorySnapshot();
  }

  function renderRuleCardImage(entry) {
    if (!/^(?:story|doom)-card$/.test(entry.chapterKey)) return "";
    const book = currentBook();
    const cycle = window.ATO_STORY_DOOM_DATA?.cycles?.[book.id];
    const cards = entry.chapterKey === "doom-card" ? cycle?.doomSteps : cycle?.storySteps;
    let title = entry.title;
    if (/^规则(?:\s|$)/.test(title)) {
      const entries = book.entries.filter(item => item.chapterKey === entry.chapterKey);
      const index = entries.findIndex(item => item.key === entry.key);
      title = index === 0 ? "1A" : entries[index - 1]?.title || "";
    }
    const face = title.match(/^[1-9][AB]\b/)?.[0];
    const card = cards?.find(card => card.label === face);
    if (!card?.image) return "";
    const src = new URL(card.image, new URL("../", location.href)).href;
    return `<figure class="rule-card-fallback"><img src="${escapeHtml(src)}" alt="${escapeHtml(entry.title)} · ${escapeHtml(card.label)}"></figure>`;
  }

  function renderOfficialScan(entry) {
    if (storyVersion !== "官方版" || !supportsOfficialVersion()) return "";
    const scanKey = `${currentBook()?.id}:${entry.key}`;
    const scan = officialEntries.get(scanKey)?.officialScan;
    if (!scan?.src) return officialScanHintHtml("", "该条目暂无对应的官方扫描图。");
    // 已经知道本机没有这张图时不再渲染加载按钮：反复发一个必然失败的请求没有意义。
    if (missingOfficialScans.has(scanKey)) return officialScanHintHtml(scanKey, MISSING_OFFICIAL_SCAN_HINT);
    const note = scan.status === "title-only" ? "（仅定位标题）"
      : scan.status === "page-context" ? "（含完整原页上下文）" : "";
    // 官方原书页可能有几千万像素，进条目时不加载，只放一个按钮；用户点开时才取图，
    // 并且只在放大查看器里显示。点开失败时走 openOfficialScan 的兜底。
    return `<div class="supplement-scan" data-supplement-scan="${escapeHtml(scanKey)}"><button type="button" class="official-scan-open" data-official-scan-open data-official-scan-src="${escapeHtml(scan.src)}" data-official-scan-alt="${escapeHtml(entry.title)} 官方扫描图"><span class="supplement-gallery-hint" data-supplement-scan-hint>官方扫描图${note} · 点击加载原书页</span><span class="official-scan-action">查看原书页</span></button></div>`;
  }

  // 扫描图那一块的提示语：有 data-supplement-scan 属性时就是「这块图加载失败过」的登记键。
  function officialScanHintHtml(scanKey, message) {
    const attribute = scanKey ? ` data-supplement-scan="${escapeHtml(scanKey)}"` : "";
    return `<div class="supplement-scan"${attribute}><div class="supplement-gallery-hint" data-supplement-scan-hint>${message}</div></div>`;
  }

  function preloadStoryImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("官方扫描图加载失败"));
      image.src = src;
    });
  }

  async function openOfficialScan(button) {
    if (!button || button.disabled) return;
    let src = button.dataset.officialScanSrc;
    const alt = button.dataset.officialScanAlt || "官方扫描图";
    const block = button.closest("[data-supplement-scan]");
    const scanKey = block?.getAttribute("data-supplement-scan") || "";
    if (!src) return;
    const hint = button.querySelector("[data-supplement-scan-hint]");
    const previous = hint?.textContent || "";
    button.disabled = true;
    button.classList.add("is-loading");
    if (hint) hint.textContent = "正在加载原书页…";
    try {
      if (src.startsWith('/story/scans/')) src = await window.ATO_STORY_SCANS.open(src, { id: squadId, token: squadCredentials?.token });
      await preloadStoryImage(src);
    } catch {
      if (src.startsWith('blob:')) URL.revokeObjectURL(src);
      if (src.startsWith('/story/scans/') || src.startsWith('blob:')) {
        if (button.isConnected) {
          button.disabled = false;
          button.classList.remove("is-loading");
          if (hint) hint.textContent = "扫描图加载失败，点击重试";
        }
        return;
      }
      if (scanKey) missingOfficialScans.add(scanKey);
      if (block) block.outerHTML = officialScanHintHtml(scanKey, MISSING_OFFICIAL_SCAN_HINT);
      refreshSecondScreenStoryContentToggle(Boolean(secondScreenStoryModeToggle?.checked));
      scheduleSecondScreenStorySnapshot();
      return;
    }
    // 加载期间用户可能已经跳到别的条目；不要拿旧图盖住新页面。
    if (!button.isConnected) {
      if (src.startsWith('blob:')) URL.revokeObjectURL(src);
      return;
    }
    openPageViewerImages([{ src, alt }], 0);
    button.disabled = false;
    button.classList.remove("is-loading");
    if (hint) hint.textContent = previous;
  }

  // 官方扫描图取不到（民间版资源包不带原书扫描图、原书页没跟项目走，或图被删了）时，
  // 把整块扫描图换成说法一致的提示：第二屏那边本来就会退回正文，阅读器这边也不能只剩
  // 一个加载失败的方框。这条还要记下来，否则「第二屏显示原书扫描图」勾选框会一直以为
  // 有图。图片的 error 事件不冒泡，所以监听要开捕获阶段。
  function handleStoryImageError(event) {
    const image = event?.target;
    const block = image?.closest?.("[data-supplement-scan]");
    if (!block) return false;
    const scanKey = block.getAttribute?.("data-supplement-scan") || "";
    if (scanKey) missingOfficialScans.add(scanKey);
    block.outerHTML = officialScanHintHtml(scanKey, MISSING_OFFICIAL_SCAN_HINT);
    refreshSecondScreenStoryContentToggle(Boolean(secondScreenStoryModeToggle?.checked));
    scheduleSecondScreenStorySnapshot();
    return true;
  }

  // 官方正文覆盖到哪几册，这里就认哪几册：C1-C5 都有官方正文（C4/C5 于 2026-10-06 并入），
  // 行内图/战斗版图也都有对应的 official 行（同时按官方正文重新锚定）。
  // C4/C5 仍然没有原书扫描图，所以第二屏在官方版下只能显示官方正文。
  function supportsOfficialVersion(book = currentBook()) {
    return ["c1", "c2", "c3", "c4", "c5"].includes(book?.id);
  }

  function getDisplayEntry(entry) {
    if (storyVersion === "English") {
      const text = entry.englishText || entry.originalText || "";
      return {
        ...entry, html: null, title: englishEntryTitle(entry),
        text: text || "The English original for this paragraph is not available in the supplied local sources. Please refer to your English storybook.",
      };
    }
    if (storyVersion !== "官方版" || !supportsOfficialVersion()) return entry;
    const official = officialEntries.get(`${currentBook()?.id}:${entry.key}`) || {};
    if (!official.officialText?.trim()) {
      return {
        ...entry,
        text: `【官方版暂无正文】\n\n该条目的官方版正文尚未收录。\n来源：${official.officialSource?.pdf || "指定故事书 PDF"}${official.officialSource?.pages?.length ? `，第 ${official.officialSource.pages.join("、")} 页` : ""}`,
        title: official.officialTitle || entry.title,
      };
    }
    return { ...entry, title: official.officialTitle || entry.title, text: official.officialText };
  }

  function buildSecondScreenStorySnapshot() {
    if (!activeEntry) return null;
    const displayEntry = getDisplayEntry(activeEntry);
    const official = officialEntries.get(`${currentBook()?.id}:${activeEntry.key}`);
    const scan = official?.officialScan;
    // 默认投屏正文。没有正文的条目仍可投屏原书扫描件。
    const showOfficialScan = !official?.officialText?.trim()
      || (typeof secondScreenStoryContentToggle !== "undefined" && secondScreenStoryContentToggle?.checked);
    const imagesOnly = storyVersion === "官方版"
      && supportsOfficialVersion()
      && showOfficialScan
      && Boolean(scan?.src)
      // 本机已经没有这张图（加载失败过）时改发官方正文：别再让第二屏去取一张取不到的图。
      && !officialScanMissingLocally();
    // 快照要给 file://（Android 的 APK 内）和 http://（第二屏）两侧用同一份资源路径，
    // 所以只存应用相对路径：Android 里故事页是 file:///android_asset/web/story/index.html，
    // 直接存 pathname 会带上 /android_asset/web 前缀，第二屏按 HTTP 根去找就变成
    // web/android_asset/web/story/…，而真正的资源键只有 story/data/…。
    let scanPath = "";
    if (imagesOnly) {
      try {
        scanPath = new URL(scan.src, window.location.href).pathname;
      } catch {
        scanPath = "";
      }
      if (scanPath.startsWith("/android_asset/web/")) scanPath = scanPath.slice("/android_asset/web".length);
    }
    const text = imagesOnly ? "" : displayEntry.text || storyText.textContent || "";
    return {
      // Optional rendering identity only; old clients ignore it. No paths or HTML.
      mixedMedia: mixedMediaContext(activeEntry),
      imagesOnly,
      images: scanPath ? [scanPath] : [],
      // 「只看扫描图」时 text 故意留空（第二屏整屏看图），正文另存一份：扫描图仍然取不到
      // 时第二屏还能退回来显示内容，而不是只剩标题或白屏。其它情况 text 已经带了正文，
      // 不再重复存一遍。
      fallbackText: imagesOnly ? displayEntry.text || storyText.textContent || "" : "",
      bookTitle: currentBook()?.title || "故事书",
      bookId: currentBook()?.id || "",
      entryKey: activeEntry.key || "",
      chapterKey: activeEntry.chapterKey || "",
      section: sectionLabel.textContent || activeEntry.chapter || "",
      id: activeEntry.id || "",
      title: storyTitleText(activeEntry, displayEntry),
      text,
      updatedAt: new Date().toISOString(),
    };
  }

  // 第二屏的故事文本靠这条 POST 落到存档里，写失败时第二屏只能停在旧内容或空态，
  // 所以这里既重试也留痕。
  async function readStorySection() {
    const response = await fetch(secondScreenSnapshotUrl, { cache: "no-store" });
    const payload = campaignSession ? campaignSession.accept(await response.json().catch(() => null)) : await response.json().catch(() => null);
    if (!response.ok || !payload?.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
    storySectionRevision = Math.max(0, Number(payload.revision || 0));
    return payload;
  }

  function currentCampaignAccountId() {
    if (!campaignSession || campaignSession.changed) return "";
    try {
      return campaignSession.accountId || "";
    } catch {
      return "";
    }
  }

  const explicitSquadId = new URLSearchParams(window.location?.search || '').get('squad');
  let squadId = explicitSquadId;
  const squadLink = window.ATO_SQUAD_LINK;
  let squadCredentials = squadLink?.validId(squadId) ? squadLink.read(squadId) : null;
  let squadStoryQueue = Promise.resolve();
  let squadStorySequence = 0;
  const hostedStory = document.documentElement.hasAttribute('data-hosted-story');
  let cloudStory;
  let squadPhase;
  let stopSquadStory;
  let squadProjectionClosed = false;

  const squadStatusText = () => {
    if (!squadId) return '官方正文';
    if (squadProjectionClosed) return '小队已解散';
    return squadPhase === 'story' ? '选段后自动投屏' : '当前为备战或决战，选段只在本页显示';
  };
  const loadedCloudBooks = new Set();
  let cloudStoryStarted = false;
  let storyBookRequest = 0;
  function mountSquadStoryControls() {
    const panel = document.createElement('aside');
    panel.className = 'squad-story-status';
    panel.setAttribute('aria-label', '联机小队投屏');
    const back = document.createElement('a');
    back.id = 'squadStoryBack';
    back.href = '/aibp/squads';
    back.hidden = true;
    back.textContent = '联机小队';
    const status = document.createElement('span');
    status.id = 'squadStoryStatus';
    status.setAttribute('role', 'status');
    status.textContent = '正在读取线上故事书…';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.id = 'squadStoryRetry';
    retry.textContent = '重试';
    retry.hidden = true;
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'squad-story-jump';
    jump.textContent = '跳转段落';
    jump.onclick = () => searchInput.focus();
    panel.append(back, status, retry, jump);
    storyText.closest('.reader').prepend(panel);
    if (secondScreenStoryModeLabel) secondScreenStoryModeLabel.hidden = true;
  }

  function setCloudStatus(message, retry) {
    const status = document.querySelector('#squadStoryStatus');
    const button = document.querySelector('#squadStoryRetry');
    status.textContent = message;
    button.hidden = !retry;
    button.onclick = retry || null;
  }

  function transientStoryError(error) {
    return ['TimeoutError', 'AbortError', 'TypeError'].includes(error.name)
      || [408, 429].includes(error.status) || error.status >= 500;
  }

  async function retryCloudRequest(task, message) {
    try { return await task(); }
    catch (error) {
      if (!transientStoryError(error)) throw error;
      setCloudStatus(message);
      return task();
    }
  }

  async function loadCloudBook(cycle) {
    const [{ fan, official }, index] = await Promise.all([cloudStory.load(cycle), window.ATO_STORY_SCANS?.index()]);
    const scans = index?.[cycle];
    if (scans) {
      for (const entry of official.entries) {
        const scan = Object.hasOwn(scans, entry.key) && scans[entry.key];
        if (scan) entry.officialScan = { src: window.ATO_STORY_SCANS.prefix + scan.file, status: scan.status };
      }
    }
    const other = book => book.id !== cycle;
    const existing = fanData.books.map(book => book.id === cycle ? fan : book);
    fanData = { ...fanData, books: existing };
    officialData = { ...officialData, books: [...officialData.books.filter(other), official] };
    loadedCloudBooks.add(cycle);
    indexOfficialData();
    data = buildVersionData(storyVersion === '官方版');
    for (const option of bookSelect.options) {
      const book = data.books.find(item => item.id === option.value);
      if (book) option.textContent = book.title + ' (' + book.entryCount + ')';
    }
  }

  function withCloudBook(cycle, ready) {
    if (!cloudStoryStarted || !cycle || loadedCloudBooks.has(cycle)) return false;
    const generation = ++storyBookRequest;
    setCloudStatus('正在读取故事集 ' + cycle.slice(1) + '…');
    void loadCloudBook(cycle).then(() => {
      if (generation !== storyBookRequest) return;
      setCloudStatus(squadStatusText());
      ready();
    }).catch(error => {
      if (generation === storyBookRequest) setCloudStatus(cloudErrorMessage(error), () => withCloudBook(cycle, ready));
    });
    return true;
  }

  async function initCloudStory(access) {
    try {
      const url = new URL(window.location.href);
      const target = readDeepLinkTarget(url.searchParams);
      const resume = !target.bookId && !target.entryId && !target.entryKey && !target.chapterKey && !target.query
        ? access.current : null;
      const cycle = /^c[1-5]$/.test(target.bookId || '') ? target.bookId : resume?.book || access.cycle;
      if (resume?.key) url.searchParams.set('key', resume.key);
      storyVersion = '官方版';
      setCloudStatus('正在读取故事集 ' + cycle.slice(1) + '…');
      await loadCloudBook(cycle);
      cloudStoryStarted = true;
      fanData = { ...fanData, books: fanData.books.filter(book => /^c[1-5]$/.test(book.id)) };
      data = buildVersionData(true);
      url.searchParams.set('book', cycle);
      window.history.replaceState(window.history.state, '', url);
      squadPhase = access.phase || 'story';
      if (secondScreenStoryModeToggle) secondScreenStoryModeToggle.checked = Boolean(squadId && squadPhase === 'story');
      squadLink.language(access.language);
      if (squadId && squadCredentials?.token) connectSquadStory();
      setCloudStatus(squadStatusText());
      init();
    } catch (error) {
      showCloudError(error, () => initCloudStory(access));
    }
  }

  function cloudErrorMessage(error) {
    return transientStoryError(error) ? '线上故事书连接较慢。' : error.message;
  }

  function showCloudError(error, retry) {
    const message = cloudErrorMessage(error);
    setCloudStatus(message, retry);
    storyText.textContent = message;
  }

  function connectSquadStory() {
    stopSquadStory?.();
    if (!squadId || !squadCredentials?.token) return;
    stopSquadStory = squadLink.connect(squadId, squadCredentials.token, ({ room }) => {
      if (!room?.squad || (room.squad.phase === squadPhase && room.closed === squadProjectionClosed)) return;
      squadPhase = room.squad.phase;
      squadProjectionClosed = room.closed;
      const storyMode = squadPhase === 'story' && !squadProjectionClosed;
      if (secondScreenStoryModeToggle) secondScreenStoryModeToggle.checked = storyMode;
      refreshSecondScreenStoryContentToggle(storyMode);
      document.querySelector('#squadStoryStatus').textContent = squadStatusText();
      if (room.closed) stopSquadStory?.();
    });
  }

  function postSquadStory(snapshot) {
    const sequence = ++squadStorySequence;
    const action = { id: crypto.randomUUID(), type: 'squad-story', story: snapshot };
    const send = () => squadLink.request(squadId, 'action', squadCredentials.token, action, { timeout: 22000 });
    const isCurrent = () => sequence === squadStorySequence && squadCredentials?.token && squadId && squadPhase === 'story' && !squadProjectionClosed;
    squadStoryQueue = squadStoryQueue.then(async () => {
      if (!isCurrent()) return;
      setCloudStatus('正在同步投屏…');
      try {
        try { await send(); }
        catch (error) {
          if (!transientStoryError(error)) throw error;
          if (!isCurrent()) return;
          setCloudStatus('投屏连接较慢，正在重试…');
          await send();
        }
        if (isCurrent()) setCloudStatus('已投屏 · ' + snapshot.title);
      } catch (error) {
        if (isCurrent()) setCloudStatus('投屏失败 · ' + cloudErrorMessage(error), () => postSquadStory(snapshot));
      }
    });
  }

  function postSecondScreenStorySnapshot(snapshot) {
    campaignSession?.assertCurrent();
    const body = {
      section: "story",
      state: snapshot,
      expectedRevision: storySectionRevision,
    };
    const accountId = currentCampaignAccountId();
    if (accountId) body.expectedAccountId = accountId;
    return fetch(secondScreenSnapshotUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(async (response) => {
      const payload = campaignSession ? campaignSession.accept(await response.json().catch(() => null)) : await response.json().catch(() => null);
      if (response.status === 409 && payload?.code === "SAVE_CONFLICT" && payload.revision != null) {
        storySectionRevision = Math.max(0, Number(payload.revision || 0));
        const error = new Error(payload.error || `HTTP ${response.status}`);
        error.code = "SAVE_CONFLICT";
        throw error;
      }
      if (!response.ok || !payload?.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
      storySectionRevision = Math.max(0, Number(payload.revision || storySectionRevision));
      return payload;
    });
  }

  function reportSecondScreenSnapshotFailure(reason) {
    secondScreenSnapshotFailure = reason;
    console.warn("第二屏故事文本同步失败：", reason);
    syncStoryProjectionMenu();
    if (!secondScreenStoryModeLabel) return;
    secondScreenStoryModeLabel.classList.add("sync-error");
    secondScreenStoryModeLabel.title = `故事文本同步失败：${reason}。第二屏会停在上一屏内容，请检查登录状态或稍后重试。`;
  }

  function clearSecondScreenSnapshotFailure() {
    if (!secondScreenSnapshotFailure) return;
    secondScreenSnapshotFailure = "";
    syncStoryProjectionMenu();
    secondScreenStoryModeLabel?.classList.remove("sync-error");
    if (secondScreenStoryModeLabel && !secondScreenStoryModeToggle?.disabled) {
      secondScreenStoryModeLabel.title = SECOND_SCREEN_STORY_MODE_TITLE;
    }
  }

  // 状态刷新会重写这条提示，所以同步失败的原因要拼在里面，别被刷掉。
  // 切换模式失败（例如第二屏其实没为当前账号开启，PHP 会回 409）同样要留痕：
  // 那时勾选会自己弹回去，页面上却看不出为什么。
  function secondScreenStoryModeTitle(base) {
    const reasons = [];
    if (secondScreenSnapshotFailure) reasons.push(`上一次故事文本同步失败：${secondScreenSnapshotFailure}`);
    if (secondScreenModeFailure) reasons.push(secondScreenModeFailure);
    return reasons.length ? `${base}（${reasons.join("；")}）` : base;
  }

  function scheduleSecondScreenStorySnapshot() {
    window.clearTimeout(secondScreenSnapshotTimer);
    // 每次排任务都换一个定时器句柄，这个句柄同时充当「最新一代」的记号：clearTimeout 只能
    // 掐掉还没执行的定时器，掐不掉已经醒来、正在等 400ms 重试的那个循环；旧循环必须在每次
    // 重试前确认自己还是最新任务，否则它会拿旧条目把用户刚切到的条目覆盖回去。
    const generation = window.setTimeout(async () => {
      const snapshot = buildSecondScreenStorySnapshot();
      if (!snapshot) return;
      if (cloudStory) {
        if (!squadId || !squadCredentials?.token || squadPhase !== 'story' || squadProjectionClosed) return;
        const missingText = [snapshot.text, snapshot.fallbackText].filter(Boolean).every(value => {
          const text = value.trim();
          return text === fanData.placeholderText || text.startsWith('【官方版暂无正文】')
            || text.startsWith('The English original for this paragraph is not available');
        });
        if (!snapshot.images?.length && missingText) {
          squadStorySequence++;
          setCloudStatus('此段暂无正文，可回小队使用「手动投屏段落」。');
          return;
        }
        postSquadStory(snapshot);
        return;
      }
      // 以前这里把失败整个吞掉：快照写不进存档时第二屏会一直停在旧内容或空态，
      // 看起来就像「官方版没图」。现在重试两次，并把原因留在第二屏开关的提示里。
      for (let attempt = 0; attempt < SECOND_SCREEN_SNAPSHOT_ATTEMPTS; attempt += 1) {
        if (secondScreenSnapshotTimer !== generation) return;
        try {
          await postSecondScreenStorySnapshot(snapshot);
          clearSecondScreenSnapshotFailure();
          return;
        } catch (error) {
          if (error?.code === "ACCOUNT_MISMATCH") {
            reportSecondScreenSnapshotFailure("登录账号已切换，请刷新故事页后再同步第二屏。");
            return;
          }
          if (error?.code === "SAVE_CONFLICT") {
            try { await readStorySection(); } catch { /* keep retrying with the revision from the 409 */ }
          }
          const reason = String(error?.message || error);
          if (attempt === SECOND_SCREEN_SNAPSHOT_ATTEMPTS - 1) reportSecondScreenSnapshotFailure(reason);
          else await new Promise((resolve) => window.setTimeout(resolve, 400 * (attempt + 1)));
        }
      }
    }, 120);
    secondScreenSnapshotTimer = generation;
  }

  // 第二屏没为当前账号开启时 PHP 会回 409：以前这里只看 response.ok，界面只会把勾选
  // 弹回去，看不出原因，所以把服务端的错误一起带出来。
  async function setSecondScreenMode(mode) {
    try {
      const response = await fetch(secondScreenModeUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: mode === "story" ? "story" : "map" }),
      });
      if (response.ok) return { ok: true, error: "" };
      const payload = await response.json().catch(() => null);
      return { ok: false, error: String(payload?.error || `HTTP ${response.status}`) };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  }

  async function refreshSecondScreenStoryModeToggle() {
    if (!secondScreenStoryModeToggle) return;
    try {
      const response = await fetch(secondScreenStatusUrl, { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
      const enabled = Boolean(payload.enabled);
      const storyMode = enabled && payload.displayMode === "story";
      secondScreenStoryModeToggle.checked = storyMode;
      secondScreenStoryModeToggle.disabled = !enabled;
      secondScreenStoryModeLabel?.classList.toggle("disabled", !enabled);
      secondScreenStoryModeLabel.title = enabled
        ? secondScreenStoryModeTitle(SECOND_SCREEN_STORY_MODE_TITLE)
        : "请先在主控制台开启第二屏幕";
      refreshSecondScreenStoryContentToggle(storyMode);
    } catch {
      secondScreenStoryModeToggle.checked = false;
      secondScreenStoryModeToggle.disabled = true;
      secondScreenStoryModeLabel?.classList.add("disabled");
      if (secondScreenStoryModeLabel) secondScreenStoryModeLabel.title = "请先在主控制台开启第二屏幕";
      refreshSecondScreenStoryContentToggle(false);
    }
  }

  async function toggleSecondScreenStoryMode() {
    if (!secondScreenStoryModeToggle || secondScreenModeBusy) return;
    secondScreenModeBusy = true;
    syncStoryProjectionMenu();
    secondScreenStoryModeToggle.disabled = true;
    if (secondScreenStoryModeToggle.checked) scheduleSecondScreenStorySnapshot();
    const requestedMode = secondScreenStoryModeToggle.checked ? "story" : "map";
    const result = await setSecondScreenMode(requestedMode);
    if (result.ok) {
      secondScreenModeFailure = "";
    } else {
      secondScreenStoryModeToggle.checked = !secondScreenStoryModeToggle.checked;
      secondScreenModeFailure = `切换第二屏显示失败：${result.error}`;
      console.warn("第二屏显示模式切换失败：", result.error);
    }
    secondScreenModeBusy = false;
    await refreshSecondScreenStoryModeToggle();
    return result.ok;
  }

  // C5 的 AI 翻译条目按普通条目排版（见 renderStory）：用同一套分段/正文渲染，不再有
  // 「AI 翻译」标题、提醒、英文原文，也不挂原书图片。目前所有翻译条目都在 C5；其它册若以后
  // 出现翻译条目，仍走 renderAiTranslatedSupplement 的旧版式（提醒 + 英文原文 + 扫描页）。
  function translatedSupplementUsesPlainLayout(entry) {
    return entry.bookId === "c5" || /^c5-/.test(String(entry.key || ""));
  }

  function renderAiTranslatedSupplement(entry, imagesHtml) {
    // C5 的翻译条目不走这里（见 translatedSupplementUsesPlainLayout / renderStory）：它们按普通
    // 条目排版。这个函数只留给其它册以后可能出现的翻译条目：提醒 + 中文译文 + 英文原文 + 扫描页。
    const notice = entry.translationNotice
      || "AI 翻译（非官方），可能存在术语或 OCR 误差；请以英文原文和扫描页图为准。";
    // 六场 C5 战斗的原页（174-185）已删除、改用裁好的版图块，但条目数据是本地生成物、
    // 里面仍写着这些页。这里就地过滤（不依赖外部名单），免得标题写成「故事书第 174、175 页」
    // 却一张都打不开；过滤只用到字符串，隔离测试单独跑这个函数时也成立。
    const removedBattlePage = /supplement-pages\/page-1[78][4-9]\.|supplement-pages\/page-18[0-5]\./;
    const scans = (Array.isArray(entry.imageList) ? entry.imageList : [])
      .filter((src) => src && !removedBattlePage.test(String(src)));
    const sourcePages = scans.length && Array.isArray(entry.sourcePages) && entry.sourcePages.length
      ? `故事书第 ${entry.sourcePages.join("、")} 页`
      : "故事书补充页";
    const aibpLink = entry.chapterKey === "battle" ? battleAibpLink(entry) : "";
    const translation = renderMixedStoryText(entry);
    const original = escapeHtml(entry.originalText || "");
    // 只有整页扫描才提示「可放大」（裁好的版图块没有放大查看器）。
    const pageScans = /zoomable-page/.test(String(imagesHtml || ""));
    const gallery = imagesHtml
      ? `${pageScans ? `<div class="supplement-gallery-hint">点击扫描页可放大查看</div>` : ""}<div class="battle-gallery supplement-gallery">${imagesHtml}</div>`
      : "";

    // 正文容器保留换行，结构标签之间不要插入模板缩进形成的空行。
    return [
      `<section class="ai-translation" aria-label="AI 中文翻译">`,
      `<div class="ai-translation-label">AI 翻译</div>`,
      `<p class="ai-translation-notice">${escapeHtml(notice)}</p>`,
      `<div class="ai-translation-body">${translation}</div>`,
      `</section>`,
      aibpLink,
      `<details class="source-original">`,
      `<summary>查看英文原文（OCR）与扫描页 · ${escapeHtml(sourcePages)}</summary>`,
      `<p class="source-page-note">英文文字来自 PDF 自带 OCR；识别不清的页面经过本地 OCR 校正。规则图标、表格和版式请以扫描页为准。</p>`,
      `<div class="source-original-text">${original}</div>`,
      gallery,
      `</details>`,
    ].join("");
  }

  function entryBookId(entry) {
    if (entry.bookId) return entry.bookId;
    const byKey = data.books.find((book) => String(entry.key || "").startsWith(`${book.id}-`));
    return byKey ? byKey.id : currentBook().id;
  }

  function syncSelectorsToEntry(entry) {
    const bookId = entryBookId(entry);
    if (bookSelect.value !== bookId) {
      bookSelect.value = bookId;
      activeBook = currentBook();
      populateChapters(activeBook, entry.chapterKey);
    }

    if (chapterSelect.value !== entry.chapterKey) {
      chapterSelect.value = entry.chapterKey;
      populateEncounters(currentBook(), entry.encounterKey || "all");
    } else if ((entry.encounterKey || "all") !== encounterSelect.value) {
      encounterSelect.value = entry.encounterKey || "all";
    }

    updateChapterSummary();
  }

  // Browser history state belongs to this navigation entry, so opening a deep link starts clean.
  async function bindReadingScope() {
    const voyage = window.ATO_VOYAGE?.current();
    if (squadId) return JSON.stringify(["squad", squadId, voyage?.id || ""]);
    if (location.protocol === "file:") return "offline";
    try {
      const response = await fetch("../api/campaign-state.php?section=dashboard", {
        cache: "no-store", signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) return "";
      const snapshot = await response.json();
      return snapshot.ok && snapshot.user?.id
        ? JSON.stringify(["solo", snapshot.user.id, snapshot.state?.activeProfileId || "default", voyage?.id || ""]) : "";
    } catch { return ""; }
  }

  function restoredReadingPath(saved, scope, book, entry) {
    if (!scope || saved?.scope !== scope || saved.book !== book.id
        || saved.entry !== entry.key || !Array.isArray(saved.path)) return [];
    return saved.path.slice(-100).filter(item => item?.bookId === book.id
      && book.entries.some(candidate => candidate.key === item.entryKey));
  }

  function readingPathState(entry) {
    return {
      ...window.history.state,
      atoStoryPath: readingScope ? {
        scope: readingScope, book: entryBookId(entry), entry: entry.key, path: historyStack.slice(-100),
      } : null,
    };
  }

  function syncUrlToEntry(entry) {
    if (!window.history || !entry) return;
    const params = new URLSearchParams();
    if (window.crossOriginIsolated && new URLSearchParams(location.search).get("localVoice") === "1") params.set("localVoice", "1");
    if (explicitSquadId && squadCredentials?.token) params.set("squad", squadId);
    params.set("book", entryBookId(entry));
    params.set("chapter", entry.chapterKey || "all");
    if (entry.encounterKey) params.set("encounter", entry.encounterKey);
    params.set("entry", entry.id);
    if (cloudStoryStarted || /^(?:story|doom)-card$/.test(entry.chapterKey)) params.set("key", entry.key);
    const url = `${window.location.pathname}?${params.toString()}`;
    const voyage = window.ATO_VOYAGE;
    window.history.replaceState(readingPathState(entry), "", voyage?.carry(url, voyage.current()) || url);
    updateRecordLinks(entryBookId(entry).replace(/\.5$/, ""));
  }

  function pharosTitleAnswer(entry) {
    if (entry?.chapterKey !== "dreams-of-pharos") return null;
    const answers = window.PHAROS_TITLE_ANSWERS;
    if (!answers?.solved?.[entry.key]) return null;
    return storyVersion === "官方版" && supportsOfficialVersion()
      ? answers.chinese?.[entry.key]
      : answers.solved[entry.key][1];
  }

  function storyTitleText(entry, displayEntry = getDisplayEntry(entry)) {
    const originalTitle = displayEntry.title || "故事段落";
    const answer = pharosTitleAnswer(entry);
    if (!answer) return originalTitle;
    const official = storyVersion === "官方版" && supportsOfficialVersion();
    const code = window.PHAROS_TITLE_ANSWERS.titleCode(entry, displayEntry, official);
    if (!code) return originalTitle;
    const numberedTitle = originalTitle.replace(/\s*\d{6,}\s*$/, "");
    return `${numberedTitle} · ${decodedPharosTitleKeys.has(entry.key) ? answer : code}`;
  }

  function renderEntryTitle(entry) {
    const title = storyTitleText(entry);
    entryTitle.textContent = title;
    const covers = window.ATO_STORY_CHAPTER_COVERS;
    entryBadge.toggleAttribute("data-cover-hide-id", covers ? !covers.showEntryId(title, entry.id) : false);
    void covers?.apply(entryTitle.closest(".reader-head"), currentBook()?.id, entry.chapterKey);
    if (pharosTitleDecodeButton) {
      pharosTitleDecodeButton.hidden = !pharosTitleAnswer(entry) || decodedPharosTitleKeys.has(entry.key);
    }
  }

  function showEntry(entry, pushHistory, revealOnMobile = pushHistory) {
    if (activeEntry !== entry) stopSpeech();
    if (pushHistory && activeEntry && activeEntry.key !== entry.key) {
      historyStack.push({
        bookId: entryBookId(activeEntry),
        chapterKey: activeEntry.chapterKey,
        encounterKey: activeEntry.encounterKey || "all",
        entryKey: activeEntry.key,
      });
    }

    activeBook = currentBook();
    activeEntry = entry;
    copyParagraphButton.disabled = false;
    syncSelectorsToEntry(entry);

    const section = entry.encounter ? `${entryChapterLabel(entry)} / ${entry.encounter}` : entryChapterLabel(entry);
    if (window.ATO_STORY_CHAPTER_COVERS) window.ATO_STORY_CHAPTER_COVERS.renderSection(sectionLabel, section);
    else sectionLabel.textContent = section;
    renderEntryTitle(entry);
    entryBadge.textContent = entry.id;

    renderStory(entry);
    void refreshRecordingOptions();
    scheduleSecondScreenStorySnapshot();
    renderLinkPanel(entry);
    renderResults(searchEntries(searchInput.value));
    backButton.disabled = !historyStack.length;
    syncUrlToEntry(entry);
    if (pendingDeviceJump?.source !== entry) pendingDeviceJump = null;
    scheduleDevicePrewarm();
    if (["offline", "cloud", "local"].includes(ttsConfig.activeEngine)) {
      window.setTimeout(() => {
        ensureStoryAudioManifest().then(() => prewarmLinkedEntries(entry));
      }, 200);
    }
    if (revealOnMobile && hostedStory && window.matchMedia("(max-width: 820px)").matches) {
      storyText.closest(".reader").scrollIntoView({ block: "start" });
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function jumpToId(id, options = {}) {
    const entry = preferredEntry(currentBook(), id, options);
    if (!entry) {
      searchInput.value = id;
      renderResults(searchEntries(id));
      return;
    }
    const sameStory = sameDeviceStory(activeEntry, entry);
    searchInput.value = id;
    showEntry(entry, true);
    if (sameStory && ttsConfig.activeEngine === "device") playPrewarmedDeviceJump(entry);
  }

  function navigateToStoryTarget(target = {}) {
    const bookId = resolveBookId(target.bookId || target.book || "");
    if (withCloudBook(bookId, () => navigateToStoryTarget(target))) return true;
    if (bookId) bookSelect.value = bookId;
    activeBook = currentBook();

    const chapterKey = resolveChapterKey(activeBook, target.chapterKey || target.chapter || target.chapterHint || "");
    populateChapters(activeBook, chapterKey || undefined);
    const encounterKey = resolveEncounterKey(activeBook, target.encounterKey || target.encounter || "");
    if (encounterKey) populateEncounters(activeBook, encounterKey);

    const entry = target.entryKey
      ? activeBook.entries.find((item) => item.key === target.entryKey)
      : preferredEntry(activeBook, target.entryId || target.entry || target.id || "", {
        bookId: activeBook.id,
        chapterKey: chapterKey || "",
        encounterKey: encounterKey || "",
      });

    if (!entry) {
      const query = target.entryId || target.entry || target.id || target.q || "";
      if (query) {
        searchInput.value = query;
        renderResults(searchEntries(query));
      }
      return false;
    }

    searchInput.value = entry.id;
    showEntry(entry, true);
    return true;
  }

  function goBack() {
    const previous = historyStack.pop();
    backButton.disabled = !historyStack.length;
    if (!previous) return;
    bookSelect.value = previous.bookId;
    activeBook = currentBook();
    populateChapters(activeBook, previous.chapterKey);
    encounterSelect.value = previous.encounterKey || "all";
    updateChapterSummary();
    const entry = activeBook.entries.find((item) => item.key === previous.entryKey);
    if (entry) showEntry(entry, false, true);
  }

  function showFirstInScope() {
    const entries = currentScopedEntries();
    renderResults(searchEntries(searchInput.value));
    if (entries.length) showEntry(entries[0], false);
  }

  function saveMemories() {
    localStorage.setItem(storageKey, JSON.stringify(memories));
  }

  function loadMemories() {
    try {
      const raw = localStorage.getItem(storageKey);
      memories = raw ? JSON.parse(raw) : [];
    } catch (error) {
      memories = [];
    }
  }

  function memoryDisplayText(memory) {
    const chapterText = memory.encounter ? `${memory.chapter} / ${memory.encounter}` : memory.chapter;
    return `${memory.bookTitle} · ${chapterText} · ${memory.entryId}`;
  }

  function renderMemories() {
    memoryList.innerHTML = "";
    if (!memories.length) {
      memoryList.innerHTML = '<div class="empty">还没有记下任何段落</div>';
      return;
    }

    const fragment = document.createDocumentFragment();
    memories.forEach((memory) => {
      const item = document.createElement("div");
      item.className = "memory-item";

      const jump = document.createElement("button");
      jump.type = "button";
      jump.className = "memory-jump";
      jump.innerHTML = `
        <span class="memory-id">${escapeHtml(memory.entryId)}</span>
        <span class="memory-meta">${escapeHtml(memoryDisplayText(memory))}</span>
      `;
      jump.addEventListener("click", () => {
        if (withCloudBook(memory.bookId, () => navigateToStoryTarget(memory))) return;
        const targetBook = data.books.find((book) => book.id === memory.bookId);
        if (!targetBook) return;
        bookSelect.value = memory.bookId;
        activeBook = currentBook();
        const entry = preferredEntry(targetBook, memory.entryId, {
          bookId: memory.bookId,
          chapterKey: memory.chapterKey,
          encounterKey: memory.encounterKey,
          entryKey: memory.entryKey,
        });
        if (entry) showEntry(entry, true);
      });

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "memory-remove";
      remove.textContent = "删除";
      remove.addEventListener("click", () => {
        memories = memories.filter((itemData) => itemData.memoryKey !== memory.memoryKey);
        saveMemories();
        renderMemories();
      });

      item.appendChild(jump);
      item.appendChild(remove);
      fragment.appendChild(item);
    });

    memoryList.appendChild(fragment);
  }

  function rememberParagraph() {
    const rawInput = window.prompt("输入要记下的段落号，例如 0001、M009、21");
    if (!rawInput) return;

    const input = rawInput.trim();
    if (!input) return;

    const book = currentBook();
    const entry = preferredEntry(book, input, {
      chapterKey: selectedChapterKey() === "all" ? null : selectedChapterKey(),
      encounterKey: selectedEncounterKey() === "all" ? null : selectedEncounterKey(),
    });

    if (!entry) {
      window.alert(`没有找到段落 ${input}`);
      return;
    }

    const memoryKey = [
      book.id,
      entry.chapterKey || "",
      entry.encounterKey || "",
      entry.id,
      entry.key,
    ].join("::");

    if (memories.some((item) => item.memoryKey === memoryKey)) {
      window.alert(`段落 ${entry.id} 已经记下了`);
      return;
    }

    memories.unshift({
      memoryKey,
      bookId: book.id,
      bookTitle: book.title,
      chapterKey: entry.chapterKey,
      chapter: entry.chapter,
      encounterKey: entry.encounterKey || "",
      encounter: entry.encounter || "",
      entryId: entry.id,
      entryKey: entry.key,
      title: entry.title || "",
      createdAt: Date.now(),
    });

    saveMemories();
    renderMemories();
  }

  function getCurrentParagraphCopyText() {
    if (!activeEntry) return "";
    const displayEntry = getDisplayEntry(activeEntry);
    const sourceText = String(displayEntry.text || "").trim();
    if (sourceText) return sourceText;

    const content = storyText.cloneNode(true);
    content.querySelectorAll("button, a, img, picture, script, style, .battle-gallery, .official-scan").forEach((node) => node.remove());
    return String(content.innerText || content.textContent || "").trim();
  }

  function setCopyParagraphStatus(message) {
    copyParagraphStatus.textContent = message;
    window.clearTimeout(copyParagraphStatusTimer);
    if (message) {
      copyParagraphStatusTimer = window.setTimeout(() => {
        copyParagraphStatus.textContent = "";
      }, 2400);
    }
  }

  function copyWithSelection(text) {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.readOnly = true;
    textarea.setAttribute("aria-hidden", "true");
    textarea.style.position = "fixed";
    textarea.style.top = "0";
    textarea.style.left = "0";
    textarea.style.width = "1px";
    textarea.style.height = "1px";
    textarea.style.padding = "0";
    textarea.style.opacity = "0.01";
    textarea.style.fontSize = "16px";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    textarea.remove();
    return copied;
  }

  async function copyCurrentParagraph() {
    const text = getCurrentParagraphCopyText();
    if (!text) {
      setCopyParagraphStatus("当前没有可复制的段落全文。");
      return;
    }

    try {
      if (window.ATOAndroid && typeof window.ATOAndroid.copyStoryTextToClipboard === "function"
        && window.ATOAndroid.copyStoryTextToClipboard(text)) {
        setCopyParagraphStatus("已复制当前段落全文。");
        return;
      }
    } catch {
      // Older Android builds may not expose the native clipboard bridge.
    }

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        setCopyParagraphStatus("已复制当前段落全文。");
        return;
      }
    } catch {
      // file:// pages and embedded WebViews may deny Clipboard API access.
    }

    if (copyWithSelection(text)) {
      setCopyParagraphStatus("已复制当前段落全文。");
    } else {
      setCopyParagraphStatus("复制失败，请长按正文后手动复制。");
    }
  }

  function updateTtsControls() {
    ttsUi.engineSelect.value = ttsConfig.activeEngine;
    void refreshRecordingOptions();
    ttsSpeed.value = String(ttsConfig.rate || 1);
    syncVoiceSelect();
    renderTtsStatus();
  }

  function escapeAttribute(value) {
    return escapeHtml(value).replace(/`/g, "&#096;");
  }

  // span=2 用于在 3 列网格里让字段占两列
  function modalField(id, label, value, type = "text", placeholder = "", span = 1) {
    return `
      <label class="tts-modal-field${span === 2 ? " span-2" : ""}">
        <span>${label}</span>
        <input id="${id}" type="${type}" value="${escapeAttribute(value || "")}" placeholder="${escapeAttribute(placeholder)}">
      </label>
    `;
  }

  function modalTextArea(id, label, value, placeholder = "", rows = 3) {
    return `
      <label class="tts-modal-field">
        <span>${label}</span>
        <textarea id="${id}" rows="${rows}" placeholder="${escapeAttribute(placeholder)}">${escapeHtml(value || "")}</textarea>
      </label>
    `;
  }

  function modalSelect(id, label, options, current) {
    const items = options.map((item) => {
      const selected = item.id === current ? " selected" : "";
      return `<option value="${escapeAttribute(item.id)}"${selected}>${escapeHtml(item.label)}</option>`;
    }).join("");
    return `
      <label class="tts-modal-field">
        <span>${label}</span>
        <select id="${id}">${items}</select>
      </label>
    `;
  }

  function modalGroupTitle(text) {
    return `<div class="tts-group-title">${escapeHtml(text)}</div>`;
  }

  function modalGrid(columns, fields) {
    return `<div class="tts-field-grid cols-${columns}">${fields}</div>`;
  }

  function openTtsConfigModal() {
    const cloud = ttsConfig.cloud;
    const local = ttsConfig.local;
    const xf = cloud.xfyun || defaultTtsConfig.cloud.xfyun;
    const db = doubaoConfig(cloud);
    const isXfyun = cloudProvider(cloud) === "xfyun";
    const isDoubao = cloudProvider(cloud) === "doubao";
    ttsUi.overlay.hidden = false;
    ttsUi.overlay.innerHTML = `
      <div class="tts-modal" role="dialog" aria-modal="true" aria-label="配置朗读引擎">
        <header class="tts-modal-head">
          <div>
            <h3>配置朗读引擎</h3>
            <p>云端 API 支持 MIMO、讯飞在线语音合成与豆包语音合成（火山引擎）；本地部署走 OpenAI audio/speech 风格接口。</p>
          </div>
          <button id="ttsModalClose" type="button" class="tts-btn-close" aria-label="关闭">✕</button>
        </header>

        <div class="tts-modal-body">
          <section class="tts-card">
            <div class="tts-card-head">
              <h4>云端 API</h4>
              <span class="tts-card-hint">走公网接口，可随时朗读任意段落</span>
            </div>
            <div class="tts-card-body">
              ${modalGrid(2, modalSelect("ttsCloudProvider", "服务商", cloudProviders, cloudProvider(cloud)))}

              <div id="ttsMimoFields" class="tts-group"${isXfyun || isDoubao ? " hidden" : ""}>
                ${modalGroupTitle("连接")}
                ${modalGrid(2, [
                  modalField("ttsCloudBase", "Base URL", cloud.baseUrl, "text", "https://example.com/v1"),
                  modalField("ttsCloudTimeout", "超时 ms", cloud.timeout, "number", "120000"),
                ].join(""))}
                ${modalGrid(1, modalTextArea("ttsCloudKey", "API Keys（每行一个）", cloud.apiKey, "sk-xxx\\nsk-yyy", 2))}

                ${modalGroupTitle("模型")}
                ${modalGrid(2, [
                  modalField("ttsCloudModel", "内置模型", cloud.builtInModel, "text", "mimo-v2.5-tts"),
                  modalField("ttsCloudCloneModel", "克隆模型", cloud.voiceCloneModel, "text", "mimo-v2.5-tts-voiceclone"),
                ].join(""))}

                ${modalGroupTitle("音色")}
                ${modalGrid(2, [
                  modalField("ttsCloudVoice", "预设音色", cloud.voice, "text", "voice name"),
                  modalField("ttsCloudFormat", "音频格式", cloud.audioFormat || "wav", "text", "wav"),
                ].join(""))}
                ${modalGrid(1, modalTextArea("ttsCloudPrompt", "风格提示词", cloud.userMessage, "例如：冷静、中速、带一点故事感。", 2))}
              </div>

              <div id="ttsXfyunFields" class="tts-group"${isXfyun ? "" : " hidden"}>
                ${modalGroupTitle("账号")}
                ${modalGrid(3, [
                  modalField("ttsXfyunAppId", "AppID", xf.appId, "text", "控制台 AppID"),
                  modalField("ttsXfyunKey", "APIKey", xf.apiKey, "text", "32 位字符串"),
                  modalField("ttsXfyunSecret", "APISecret", xf.apiSecret, "text", "32 位字符串"),
                ].join(""))}

                ${modalGroupTitle("音色与语调")}
                ${modalGrid(2, [
                  `<label class="tts-modal-field">
                     <span>发音人</span>
                     <input id="ttsXfyunVoice" type="text" list="ttsXfyunVoiceList" value="${escapeAttribute(xf.vcn || "")}" placeholder="x4_lingbosong_bad_talk">
                     <datalist id="ttsXfyunVoiceList">
                       ${xfyunPresetVoices.map((voice) => `<option value="${escapeAttribute(voice.vcn)}">${escapeHtml(voice.label)}</option>`).join("")}
                     </datalist>
                   </label>`,
                  modalField("ttsXfyunSampleRate", "采样率", xf.sampleRate || 16000, "number", "16000"),
                ].join(""))}
                ${modalGrid(3, [
                  modalField("ttsXfyunRate", "语速 0-100", xf.speed ?? 50, "number", "50"),
                  modalField("ttsXfyunVolume", "音量 0-100", xf.volume ?? 50, "number", "50"),
                  modalField("ttsXfyunPitch", "音调 0-100", xf.pitch ?? 50, "number", "50"),
                ].join(""))}
                ${modalGrid(2, modalField("ttsXfyunTimeout", "超时 ms", xf.timeout || 60000, "number", "60000"))}
                <p class="tts-note">浏览器只能走 WebSocket 版。发音人需先在讯飞控制台开通，未开通会返回 11200。</p>
              </div>

              <div id="ttsDoubaoFields" class="tts-group"${isDoubao ? "" : " hidden"}>
                ${modalGroupTitle("账号")}
                ${modalGrid(3, [
                  modalField("ttsDoubaoAppId", "App ID", db.appId, "text", "控制台 App ID"),
                  modalField("ttsDoubaoToken", "Access Token", db.accessToken, "text", "控制台访问令牌"),
                  modalField("ttsDoubaoCluster", "Cluster", db.cluster || "volcano_tts", "text", "volcano_tts"),
                ].join(""))}

                ${modalGroupTitle("音色与语调")}
                ${modalGrid(2, [
                  `<label class="tts-modal-field">
                     <span>音色 voice_type</span>
                     <input id="ttsDoubaoVoice" type="text" list="ttsDoubaoVoiceList" value="${escapeAttribute(db.voiceType || "")}" placeholder="${escapeAttribute(doubaoDefaultVoice)}">
                     <datalist id="ttsDoubaoVoiceList">
                       ${doubaoPresetVoices.map((voice) => `<option value="${escapeAttribute(voice.id)}">${escapeHtml(voice.label)}</option>`).join("")}
                     </datalist>
                   </label>`,
                  modalSelect("ttsDoubaoEncoding", "音频格式", doubaoEncodings, db.encoding || "mp3"),
                ].join(""))}
                ${modalGrid(3, [
                  modalField("ttsDoubaoSampleRate", "采样率", db.sampleRate || 24000, "number", "24000"),
                  modalField("ttsDoubaoSpeed", "语速倍率", db.speedRatio ?? 1, "number", "1"),
                  modalField("ttsDoubaoLoudness", "音量倍率", db.loudnessRatio ?? 1, "number", "1"),
                ].join(""))}
                ${modalGrid(2, [
                  modalField("ttsDoubaoEndpoint", "接口地址", db.endpoint || doubaoApiEndpoint, "text", doubaoApiEndpoint),
                  modalField("ttsDoubaoTimeout", "超时 ms", db.timeout || 60000, "number", "60000"),
                ].join(""))}
                <p class="tts-note">浏览器直连火山引擎 openspeech 接口，鉴权用控制台「语音合成大模型」的 App ID 与 Access Token。音色要先在控制台开通；跨域被拦或鉴权失败会在下方状态栏报出来。</p>
              </div>
            </div>
            <div class="tts-card-actions">
              <button id="ttsPreviewVoices" type="button">试听所有音色</button>
              <button id="ttsCloneImport" type="button" class="mimo-only"${isXfyun || isDoubao ? " hidden" : ""}>导入克隆音色</button>
              <button id="ttsCloneClear" type="button" class="mimo-only"${isXfyun || isDoubao ? " hidden" : ""}>清除克隆音色</button>
              <span class="tts-spacer"></span>
              <button id="ttsCloudTest" type="button" class="tts-btn-primary">测试连接并试听</button>
            </div>
          </section>

          <section class="tts-card">
            <div class="tts-card-head">
              <h4>本地部署</h4>
              <span class="tts-card-hint">指向自建服务，使用 OpenAI audio/speech 风格接口</span>
            </div>
            <div class="tts-card-body">
              ${modalGroupTitle("连接")}
              ${modalGrid(2, [
                modalField("ttsLocalBase", "Base URL", local.baseUrl, "text", "http://127.0.0.1:8000/v1"),
                modalField("ttsLocalTimeout", "超时 ms", local.timeout, "number", "60000"),
              ].join(""))}
              ${modalGrid(1, modalTextArea("ttsLocalKey", "API Keys（每行一个）", local.apiKey, "sk-none", 2))}

              ${modalGroupTitle("模型与音色")}
              ${modalGrid(2, [
                modalField("ttsLocalModel", "模型名称", local.model, "text", "tts-1"),
                modalField("ttsLocalVoice", "发音人", local.voice, "text", "alloy"),
              ].join(""))}
              ${modalGrid(1, modalTextArea("ttsLocalPrompt", "风格提示词", local.userMessage, "本地服务支持 prompt 时会生效。", 2))}
            </div>
            <div class="tts-card-actions">
              <span class="tts-spacer"></span>
              <button id="ttsLocalTest" type="button" class="tts-btn-primary">测试连接并试听</button>
            </div>
          </section>
        </div>

        <footer class="tts-modal-foot">
          <div>
            <button id="ttsImportConfig" type="button">导入配置 JSON</button>
            <button id="ttsExportConfig" type="button">导出当前配置</button>
          </div>
          <button id="ttsSaveConfig" type="button">保存所有配置</button>
        </footer>
      </div>
    `;

    const close = () => {
      ttsUi.overlay.hidden = true;
      ttsUi.overlay.innerHTML = "";
    };
    const readModalConfig = () => ({
      cloud: {
        provider: document.querySelector("#ttsCloudProvider").value || "mimo",
        baseUrl: document.querySelector("#ttsCloudBase").value.trim(),
        apiKey: document.querySelector("#ttsCloudKey").value.trim(),
        builtInModel: document.querySelector("#ttsCloudModel").value.trim(),
        voiceCloneModel: document.querySelector("#ttsCloudCloneModel").value.trim(),
        voice: document.querySelector("#ttsCloudVoice").value.trim(),
        voiceCloneDataUrl: ttsConfig.cloud.voiceCloneDataUrl,
        userMessage: document.querySelector("#ttsCloudPrompt").value.trim(),
        audioFormat: document.querySelector("#ttsCloudFormat").value.trim() || "wav",
        timeout: Number(document.querySelector("#ttsCloudTimeout").value || 120000),
        xfyun: {
          appId: document.querySelector("#ttsXfyunAppId").value.trim(),
          apiKey: document.querySelector("#ttsXfyunKey").value.trim(),
          apiSecret: document.querySelector("#ttsXfyunSecret").value.trim(),
          vcn: document.querySelector("#ttsXfyunVoice").value.trim() || "x4_lingbosong_bad_talk",
          voiceLabel: xfyunPresetVoices.find((voice) => voice.vcn === document.querySelector("#ttsXfyunVoice").value.trim())?.label || "",
          host: ttsConfig.cloud.xfyun?.host || "tts-api.xfyun.cn",
          sampleRate: Number(document.querySelector("#ttsXfyunSampleRate").value || 16000),
          speed: Number(document.querySelector("#ttsXfyunRate").value || 50),
          volume: Number(document.querySelector("#ttsXfyunVolume").value || 50),
          pitch: Number(document.querySelector("#ttsXfyunPitch").value || 50),
          timeout: Number(document.querySelector("#ttsXfyunTimeout").value || 60000),
        },
        doubao: {
          endpoint: document.querySelector("#ttsDoubaoEndpoint").value.trim() || doubaoApiEndpoint,
          appId: document.querySelector("#ttsDoubaoAppId").value.trim(),
          accessToken: document.querySelector("#ttsDoubaoToken").value.trim(),
          cluster: document.querySelector("#ttsDoubaoCluster").value.trim() || "volcano_tts",
          voiceType: document.querySelector("#ttsDoubaoVoice").value.trim() || doubaoDefaultVoice,
          voiceLabel: doubaoPresetVoices.find((voice) => voice.id === document.querySelector("#ttsDoubaoVoice").value.trim())?.label || "",
          encoding: document.querySelector("#ttsDoubaoEncoding").value || "mp3",
          sampleRate: Number(document.querySelector("#ttsDoubaoSampleRate").value || 24000),
          speedRatio: Number(document.querySelector("#ttsDoubaoSpeed").value || 1),
          loudnessRatio: Number(document.querySelector("#ttsDoubaoLoudness").value || 1),
          uid: ttsConfig.cloud.doubao?.uid || "ato-assistant",
          timeout: Number(document.querySelector("#ttsDoubaoTimeout").value || 60000),
        },
      },
      local: {
        baseUrl: document.querySelector("#ttsLocalBase").value.trim(),
        apiKey: document.querySelector("#ttsLocalKey").value.trim(),
        model: document.querySelector("#ttsLocalModel").value.trim(),
        voice: document.querySelector("#ttsLocalVoice").value.trim(),
        userMessage: document.querySelector("#ttsLocalPrompt").value.trim(),
        timeout: Number(document.querySelector("#ttsLocalTimeout").value || 60000),
      },
    });

    // 切换服务商时显示对应的配置区；克隆音色按钮只对 MIMO 有意义。
    document.querySelector("#ttsCloudProvider").addEventListener("change", (event) => {
      const provider = event.target.value;
      const xfyun = provider === "xfyun";
      const doubao = provider === "doubao";
      document.querySelector("#ttsMimoFields").hidden = xfyun || doubao;
      document.querySelector("#ttsXfyunFields").hidden = !xfyun;
      document.querySelector("#ttsDoubaoFields").hidden = !doubao;
      document.querySelectorAll(".mimo-only").forEach((element) => {
        element.hidden = xfyun || doubao;
      });
    });

    document.querySelector("#ttsModalClose").addEventListener("click", close);
    ttsUi.overlay.addEventListener("click", (event) => {
      if (event.target === ttsUi.overlay) close();
    }, { once: true });
    document.querySelector("#ttsCloneImport").addEventListener("click", () => ttsUi.cloneInput.click());
    document.querySelector("#ttsPreviewVoices").addEventListener("click", previewCloudVoices);
    document.querySelector("#ttsCloneClear").addEventListener("click", () => {
      ttsConfig.cloud.voiceCloneDataUrl = "";
      saveTtsConfig();
      pushTtsStatus("已清除云端克隆音色。", "info");
      renderTtsStatus();
    });
    document.querySelector("#ttsCloudTest").addEventListener("click", async () => {
      const snapshot = readModalConfig();
      await speakWithExternal("这是一段故事书语音测试。", ++activeSpeechToken, "cloud", snapshot.cloud);
    });
    document.querySelector("#ttsLocalTest").addEventListener("click", async () => {
      const snapshot = readModalConfig();
      await speakWithExternal("这是一段故事书语音测试。", ++activeSpeechToken, "local", snapshot.local);
    });
    document.querySelector("#ttsImportConfig").addEventListener("click", () => ttsUi.importInput.click());
    document.querySelector("#ttsExportConfig").addEventListener("click", () => exportTtsConfig(readModalConfig()));
    document.querySelector("#ttsSaveConfig").addEventListener("click", () => {
      const snapshot = readModalConfig();
      ttsConfig.cloud = snapshot.cloud;
      ttsConfig.local = snapshot.local;
      saveTtsConfig();
      updateTtsControls();
      pushTtsStatus(`配置已保存。当前引擎：${ttsConfig.activeEngine}`, "success");
      close();
    });
  }

  function exportTtsConfig(snapshot = null) {
    const dataToExport = { ...ttsConfig, ...(snapshot || {}) };
    const blob = new Blob([JSON.stringify(dataToExport, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "story-tts-engine-config.json";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function syncVoiceSelect() {
    const engine = ttsConfig.activeEngine;
    ttsVoice.innerHTML = "";
    ttsVoice.disabled = false;
    ttsVoice.parentElement.hidden = engine === "server" || engine === "device";
    for (const { select } of dialogueVoiceFields) select.parentElement.hidden = true;

    if (engine === "server" || engine === "device") {
      voices = [];
    } else if (engine === "browser") {
      if (window.ATOAndroid && typeof window.ATOAndroid.speakStoryText === "function") {
        voices = [];
        const option = document.createElement("option");
        option.value = "android-default";
        option.textContent = storyVersion === "English" ? "Android system voice (English)" : "Android 系统中文语音";
        option.selected = true;
        ttsVoice.appendChild(option);
        return;
      }
      if (!window.speechSynthesis) {
        ttsVoice.disabled = true;
        return;
      }
      const allVoices = window.speechSynthesis.getVoices();
      const preferred = allVoices.filter((v) => v.lang.toLowerCase().startsWith(storyVersion === "English" ? "en" : "zh"));
      voices = preferred.length ? preferred : allVoices;
      voices.forEach((voice, index) => {
        const option = document.createElement("option");
        option.value = String(index);
        option.textContent = voice.name;
        if (voice.name === ttsConfig.nativeVoice) option.selected = true;
        ttsVoice.appendChild(option);
      });
      if (voices.length > 1) {
        for (const { select, key, fallback } of dialogueVoiceFields) {
          select.replaceChildren(new Option(fallback, ""));
          for (const voice of voices) select.add(new Option(voice.name, voiceKey(voice)));
          select.value = voices.some(voice => voiceKey(voice) === ttsConfig[key]) ? ttsConfig[key] : "";
          select.parentElement.hidden = false;
        }
      }
    } else if (engine === "offline") {
      voices = [];
      offlineAudioPacks.forEach((pack) => {
        const option = document.createElement("option");
        option.value = pack.id;
        option.textContent = pack.label;
        if (pack.id === (ttsConfig.offlineAudioPack || offlineAudioPacks[0].id)) option.selected = true;
        ttsVoice.appendChild(option);
      });
    } else if (engine === "cloud") {
      voices = [];
      if (cloudProvider() === "xfyun") {
        const current = ttsConfig.cloud.xfyun?.vcn || "";
        xfyunPresetVoices.forEach((voice) => {
          const option = document.createElement("option");
          option.value = voice.vcn;
          option.textContent = `${voice.label}（${voice.vcn}）`;
          if (voice.vcn === current) option.selected = true;
          ttsVoice.appendChild(option);
        });
        // 控制台里开通了别的发音人时也能直接填。
        if (current && !xfyunPresetVoices.some((voice) => voice.vcn === current)) {
          const option = document.createElement("option");
          option.value = current;
          option.textContent = current;
          option.selected = true;
          ttsVoice.appendChild(option);
        }
        return;
      }
      if (cloudProvider() === "doubao") {
        const db = doubaoConfig();
        const current = db.voiceType || "";
        doubaoPresetVoices.forEach((voice) => {
          const option = document.createElement("option");
          option.value = voice.id;
          option.textContent = `${voice.label}（${voice.id}）`;
          if (voice.id === current) option.selected = true;
          ttsVoice.appendChild(option);
        });
        // 控制台里开通了别的音色时也能直接填。
        if (current && !doubaoPresetVoices.some((voice) => voice.id === current)) {
          const option = document.createElement("option");
          option.value = current;
          option.textContent = current;
          option.selected = true;
          ttsVoice.appendChild(option);
        }
        return;
      }
      cloudPresetVoices.forEach((v) => {
        const option = document.createElement("option");
        option.value = v;
        option.textContent = v;
        if (v === ttsConfig.cloud.voice) option.selected = true;
        ttsVoice.appendChild(option);
      });
      if (ttsConfig.cloud.voiceCloneDataUrl) {
        const option = document.createElement("option");
        option.value = "__clone__";
        option.textContent = "克隆音色";
        option.selected = true;
        ttsVoice.appendChild(option);
      }
    } else {
      voices = [];
      const option = document.createElement("option");
      option.value = "";
      option.textContent = ttsConfig.local.voice || "本地部署音色";
      ttsVoice.appendChild(option);
    }
  }

  function loadVoices() {
    ttsButton.disabled = ttsConfig.activeEngine === "browser" && !window.speechSynthesis
      && !(window.ATOAndroid && typeof window.ATOAndroid.speakStoryText === "function");
    syncVoiceSelect();
    if (window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = () => {
        if (ttsConfig.activeEngine === "browser") syncVoiceSelect();
      };
    }
  }

  function toggleSpeech() {
    if (!activeEntry) return;
    if (isSpeaking) {
      stopSpeech();
      return;
    }

    speakEntry(activeEntry);
  }

  function entryNarration(entry) {
    const sourceText = getSpeechEntryText(entry);
    const spokenSource = mixedMediaRuntime()?.speechText?.(mixedMediaContext(entry), sourceText, storyText) || sourceText;
    const text = prepareSpeechText(spokenSource);
    const plan = window.ATO_STORY_RULE_HIGHLIGHTS?.narrationPlan(storyText);
    const plain = plan?.length === 1 && !Array.isArray(plan[0]) && prepareSpeechText(plan[0].speech) === text;
    return { sourceText, text, plan, plain };
  }

  function narrationHighlight(source) {
    return window.ATO_STORY_READING_HIGHLIGHT?.matchChunks(source?.nodes || [storyText]);
  }

  function deviceNarrationParts({ text, plan }, guide) {
    if (guide && text) return window.ATO_STORY_DEVICE_TTS.segments(guide.text, guide.spans);
    return [{ text: plan?.map(source => source.speech).join("\n") || text, slot: 0 }];
  }

  function playPrewarmedDeviceJump(entry) {
    const cached = prewarmedDeviceEntries.get(entry);
    if (cached?.version !== storyVersion) return;
    const narration = entryNarration(entry);
    if (narration.plan?.some(Array.isArray)) return;
    const device = window.ATO_STORY_DEVICE_TTS;
    const parts = deviceNarrationParts(narration, cached.guide);
    const opening = deviceSpeechChunks(parts)[0];
    if (opening && device.hasCachedClip(opening.text, opening.slot)) {
      void speakDeviceSegments(parts);
    }
  }

  function deviceSpeechChunks(parts) {
    return parts.filter(part => /[\p{L}\p{N}]/u.test(part.text))
      .flatMap(({ text, slot }) => createSpeechChunks(prepareSpeechText(text))
        .flatMap(chunk => splitLongSpeechPart(chunk, 78)).map(text => ({ text, slot })));
  }

  async function speakDeviceSegments(parts, source) {
    const device = window.ATO_STORY_DEVICE_TTS;
    const token = ++activeSpeechToken;
    deviceSynthesisToken = token;
    beginSpeech();
    recordingNotice("正在准备本机合成…");
    let modelFromCache = false;
    const showProgress = ({ status, loaded, total }) => {
      if (token !== activeSpeechToken) return;
      if (status === "cached") {
        modelFromCache = true;
        recordingNotice("正在读取已下载的音色包…");
      }
      if (status === "progress" && total && !modelFromCache) {
        recordingNotice("正在下载音色包 · " + Math.floor(100 * loaded / total) + "%");
      }
      if (status === "done") recordingNotice("正在初始化本机语音模型…");
    };
    let player;
    let prepared = 0;
    let total = 0;
    let buffering = true;
    let highlights = [];
    const showBuffering = () => {
      buffering = true;
      if (!isSpeechPaused) recordingNotice("本机合成 · 正在缓冲 " + prepared + "/" + total);
    };
    try {
      player = device.createPlayback({
        rate: currentTtsRate(),
        onClip(index) {
          if (token !== activeSpeechToken || isSpeechPaused) return;
          buffering = false;
          if (highlights[index]) highlights[index]();
          else window.ATO_STORY_READING_HIGHLIGHT?.clear();
          recordingNotice("本机合成 · 朗读 " + (index + 1) + "/" + total);
        },
        onState() {
          if (token !== activeSpeechToken) return;
          window.ATO_STORY_READING_HIGHLIGHT?.clear();
          showBuffering();
        },
      });
      devicePlayback = player;
      const segments = await parts;
      if (token !== activeSpeechToken) return false;
      const chunks = deviceSpeechChunks(segments);
      total = chunks.length;
      if (!total) {
        recordingNotice("本段暂无可合成的正文");
        return false;
      }
      const match = narrationHighlight(source);
      let prefixLength = prepareSpeechText(source?.prefix || "").length;
      highlights = chunks.map(({ text }) => {
        const highlight = match?.(text, prefixLength);
        prefixLength = Math.max(0, prefixLength - text.length);
        return highlight;
      });
      player.setPlan(chunks);
      showBuffering();
      for (const { text, slot } of chunks) {
        const clip = await device.synthesizeCached(text, slot, showProgress);
        if (token !== activeSpeechToken || !clip) return false;
        await player.append(clip);
        if (token !== activeSpeechToken) return false;
        prepared += 1;
        if (buffering) showBuffering();
      }
      deviceSynthesisToken = null;
      scheduleDevicePrewarm();
      player.end();
      if (!await player.done || token !== activeSpeechToken) return false;
      recordingNotice("本机合成朗读结束");
      return true;
    } catch (error) {
      if (token !== activeSpeechToken) return false;
      device.cancel();
      recordingNotice(configureHostedVoice ? "本机合成不可用 · 可切换浏览器语音"
        : "本机合成不可用 · 可切换浏览器语音或服务端录音");
      pushTtsStatus("本机合成失败：" + String(error?.message || error).slice(0, 120), "warn");
      return false;
    } finally {
      if (deviceSynthesisToken === token) deviceSynthesisToken = null;
      player?.stop();
      if (devicePlayback === player) devicePlayback = null;
      finishSpeech(token);
    }
  }

  async function speakEntry(entry) {
    const narration = entryNarration(entry);
    const { sourceText, text, plan, plain } = narration;
    if (ttsConfig.activeEngine === "device") {
      if (plan?.some(Array.isArray)) {
        return window.ATO_STORY_RULE_HIGHLIGHTS.playNarration(plan,
          source => speakDeviceSegments([{ text: source.speech, slot: 0 }], source));
      }
      const guide = deviceRecording || deviceGuideRequest;
      return speakDeviceSegments(Promise.resolve(guide).then(record => deviceNarrationParts(narration, record)));
    }
    const dialogue = dialogueReading();
    if (ttsConfig.activeEngine === "server" && text) {
      const token = ++activeSpeechToken;
      beginSpeech();
      const recording = serverRecording || await resolveServerRecording(entry, storyVersion, sourceText);
      if (token !== activeSpeechToken || activeEntry !== entry) return;
      const reason = recording.reason || (recording.coverage === "excerpt" ? "本段只有片段录音"
        : plan && !plain ? "本段需按页面规则朗读" : "");
      if (!reason) {
        if (await playServerRecording(recording, token)) return;
      } else {
        recordingNotice(reason + " · 全文使用浏览器语音");
        pushTtsStatus(reason + "，全文使用浏览器语音。", "warn");
      }
      if (token !== activeSpeechToken) return;
      finishSpeech(token);
    }
    if (plan && !plain) {
      if (!plan.length) {
        pushTtsStatus("当前段落暂无可朗读的正文。", "warn");
        return;
      }
      // Pre-recorded audio cannot pause at a result or omit rule highlights.
      return window.ATO_STORY_RULE_HIGHLIGHTS.playNarration(plan, async source => {
        const filtered = prepareSpeechText(source.speech);
        if (!filtered) return true;
        const token = activeSpeechToken + 1;
        const completed = await speakText(filtered, source, dialogue);
        return completed !== false && token === activeSpeechToken;
      });
    }
    if (!text) {
      pushTtsStatus("当前版本暂无可朗读正文。", "warn");
      return;
    }
    if (["browser", "server"].includes(ttsConfig.activeEngine) || plain && dialogue && !quotedSpeech(text).next().done) {
      return speakText(text, plain ? plan[0] : undefined, dialogue);
    }
    const token = ++activeSpeechToken;
    await ensureStoryAudioManifest();
    if (token !== activeSpeechToken) return;
    try {
      if (await speakCachedEntryAudio(entry, token)) return;
    } catch (error) {
      if (token === activeSpeechToken) {
        pushTtsStatus(`Offline audio failed: ${String(error.message || error).slice(0, 100)}`, "warn");
      }
    }
    if (token !== activeSpeechToken) return;
    if (ttsConfig.activeEngine === "offline") {
      await ensureStoryAudioManifest(true);
      if (token !== activeSpeechToken) return;
      try {
        if (await speakCachedEntryAudio(entry, token)) return;
      } catch (error) {
        if (token === activeSpeechToken) {
          pushTtsStatus(`Offline audio failed after reload: ${String(error.message || error).slice(0, 100)}`, "warn");
        }
      }
      if (token !== activeSpeechToken) return;
      pushTtsStatus("当前版本没有可用的离线音频，请切换到浏览器、本地或云端语音。", "warn");
      finishSpeech(token);
      return;
    }
    speakText(text, plain ? plan[0] : undefined);
  }

  function getSpeechEntryText(entry) {
    if (storyVersion === "English") return entry.englishText || entry.originalText || "";
    if (storyVersion === "官方版" && supportsOfficialVersion()) {
      return officialEntries.get(`${currentBook()?.id}:${entry.key}`)?.officialText || "";
    }
    return entry.text || "";
  }

  function init() {
    if (!data || !data.books || !data.books.length) {
      storyText.textContent = "没有找到故事索引 data/storybook-data.js，请先运行数据生成脚本。";
      return;
    }

    data.books.forEach((book) => {
      const option = document.createElement("option");
      option.value = book.id;
      option.textContent = `${book.title} (${book.entryCount})`;
      bookSelect.appendChild(option);
    });

    const params = new URLSearchParams(window.location.search);
    const deepLinkTarget = readDeepLinkTarget(params);
    if (deepLinkTarget.bookId) bookSelect.value = deepLinkTarget.bookId;

    loadMemories();
    if (window.STORY_ENTITY_INDEX) initEntities();
    updateEntityBioToggle();
    if (mixedMediaDegraded) showMixedMediaDegradedNotice();
    renderMemories();
    loadVoices();
    updateTtsControls();

    activeBook = currentBook();
    const requestedChapterKey = resolveChapterKey(activeBook, deepLinkTarget.chapterKey)
      || (deepLinkTarget.encounterKey ? resolveChapterKey(activeBook, "battle") : "");
    populateChapters(activeBook, requestedChapterKey);
    const requestedEncounterKey = resolveEncounterKey(activeBook, deepLinkTarget.encounterKey);
    if (requestedEncounterKey) populateEncounters(activeBook, requestedEncounterKey);
    if (deepLinkTarget.query) searchInput.value = deepLinkTarget.query;
    const requestedEntry = entryFromDeepLink(activeBook, deepLinkTarget);
    if (requestedEntry) {
      showEntry(requestedEntry, false, true);
    } else {
      showFirstInScope();
    }
    const firstEntry = activeEntry;
    void bindReadingScope().then(scope => {
      readingScope = scope;
      if (requestedEntry && activeEntry === firstEntry && !historyStack.length) {
        historyStack = restoredReadingPath(savedReadingPath, scope, activeBook, requestedEntry);
      }
      backButton.disabled = !historyStack.length;
      if (activeEntry && window.history) window.history.replaceState(readingPathState(activeEntry), "");
    });
  }

  bookSelect.addEventListener("change", () => {
    stopSpeech();
    const selected = bookSelect.value;
    function selectBook() {
      bookSelect.value = selected;
      activeBook = currentBook();
      activeEntry = null;
      copyParagraphButton.disabled = true;
      historyStack = [];
      backButton.disabled = true;
      searchInput.value = "";
      populateChapters(activeBook);
      showFirstInScope();
    }
    storyBookRequest++;
    if (withCloudBook(selected, selectBook)) {
      bookSelect.value = activeBook?.id || selected;
      return;
    }
    selectBook();
  });

  chapterSelect.addEventListener("change", () => {
    stopSpeech();
    activeEntry = null;
    void refreshRecordingOptions();
    copyParagraphButton.disabled = true;
    historyStack = [];
    backButton.disabled = true;
    searchInput.value = "";
    populateEncounters(currentBook());
    updateChapterSummary();
    showFirstInScope();
  });

  encounterSelect.addEventListener("change", () => {
    stopSpeech();
    activeEntry = null;
    void refreshRecordingOptions();
    copyParagraphButton.disabled = true;
    historyStack = [];
    backButton.disabled = true;
    searchInput.value = "";
    updateChapterSummary();
    showFirstInScope();
  });

  searchInput.addEventListener("input", () => {
    renderResults(searchEntries(searchInput.value));
  });

  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const entries = searchEntries(searchInput.value);
      renderResults(entries);
      if (entries.length) showEntry(entries[0], true);
    }
  });

  goButton.addEventListener("click", () => {
    const entries = searchEntries(searchInput.value);
    renderResults(entries);
    if (entries.length) showEntry(entries[0], true);
  });

  backButton.addEventListener("click", goBack);
  pharosTitleDecodeButton?.addEventListener("click", () => {
    if (!pharosTitleAnswer(activeEntry)) return;
    decodedPharosTitleKeys.add(activeEntry.key);
    renderEntryTitle(activeEntry);
    renderResults(searchEntries(searchInput.value));
    scheduleSecondScreenStorySnapshot();
  });
  projectionChoices?.addEventListener("change", chooseStoryProjection);
  secondScreenStoryModeToggle?.addEventListener("change", toggleSecondScreenStoryMode);
  secondScreenStoryContentToggle?.addEventListener("change", toggleSecondScreenStoryContent);
  rememberButton.addEventListener("click", rememberParagraph);
  copyParagraphButton.addEventListener("click", copyCurrentParagraph);
  ttsButton.addEventListener("click", toggleSpeech);
  ttsPauseButton?.addEventListener("click", toggleSpeechPause);
  document.querySelector("#ttsRecordingExcerpt").addEventListener("click", async () => {
    if (!isSpeaking && ttsConfig.activeEngine === "device" && deviceRecording?.excerpt) {
      const { text, spans, excerpt } = deviceRecording;
      return speakDeviceSegments(window.ATO_STORY_DEVICE_TTS.segments(text, spans, excerpt));
    }
    if (isSpeaking || ttsConfig.activeEngine !== "server" || serverRecording?.coverage !== "excerpt") return;
    const recording = serverRecording;
    const token = ++activeSpeechToken;
    beginSpeech();
    if (!await playServerRecording(recording, token) && token === activeSpeechToken) {
      await speakText(prepareSpeechText(recording.excerpt));
    }
  });
  function syncStoryLanguage(language) {
    const nextVersion = language === "en" ? "English" : language === "official" || language === true ? "官方版" : "民间版";
    if (storyVersion === nextVersion) return;
    stopSpeech();
    storyVersion = nextVersion;
    syncVoiceSelect();
    refreshSecondScreenStoryContentToggle(Boolean(secondScreenStoryModeToggle?.checked));
    const chapterKey = selectedChapterKey();
    const encounterKey = selectedEncounterKey();
    data = buildVersionData(nextVersion === "官方版");
    activeBook = currentBook();
    populateChapters(activeBook, chapterKey);
    populateEncounters(activeBook, encounterKey);
    for (const option of bookSelect.options) {
      const book = data.books.find((item) => item.id === option.value);
      if (book) option.textContent = `${book.title} (${book.entryCount})`;
    }
    if (activeEntry && !activeBook.entries.some((entry) => entry.key === activeEntry.key)) {
      activeEntry = null;
      copyParagraphButton.disabled = true;
      entryTitle.textContent = "当前版本没有此条目";
      void window.ATO_STORY_CHAPTER_COVERS?.apply(entryTitle.closest(".reader-head"));
      if (pharosTitleDecodeButton) pharosTitleDecodeButton.hidden = true;
      entryBadge.textContent = "----";
      window.ATO_STORY_MAIN_RECORD?.show(null);
      mixedMediaRuntime()?.dispose?.(storyText);
      window.ATO_MIXED_MEDIA_LOADER?.load(null);
      storyText.textContent = "该条目为官方版独有，请切换至官方版后打开。";
      linkPanel.innerHTML = "";
    }
    if (activeEntry) {
      renderEntryTitle(activeEntry);
      renderStory(activeEntry);
      scheduleSecondScreenStorySnapshot();
    }
    renderResults(searchEntries(searchInput.value));
  }
  function applyStoryLanguage(language) {
    if (hostedStory || cloudStory) return;
    const nextVersion = language === "en" ? "English" : language === "official" || language === true ? "官方版" : "民间版";
    if (nextVersion === "官方版" && !officialData.books.length) {
      loadOfficialData()
        .then(() => syncStoryLanguage("official"))
        .catch((error) => console.warn("官方版故事数据加载失败：", error));
      return;
    }
    syncStoryLanguage(language);
  }
  window.addEventListener("storage", (event) => {
    if (event.key === "ato-term-language-v1") applyStoryLanguage(event.newValue);
  });
  window.addEventListener("ato-term-language-changed", (event) => {
    if (event.detail?.language || typeof event.detail?.official === "boolean") applyStoryLanguage(event.detail.language || event.detail.official);
  });
  window.addEventListener("ato-language-changed", (event) => applyStoryLanguage(event.detail?.language));
  storyLanguageChannel?.addEventListener("message", (event) => {
    if (event.data?.language || typeof event.data?.official === "boolean") applyStoryLanguage(event.data.language || event.data.official);
  });
  ttsUi.configButton.addEventListener("click", openTtsConfigModal);
  document.querySelector(".tts-diagnostics").addEventListener("toggle", renderTtsStatus);
  ttsUi.engineSelect.addEventListener("change", (event) => {
    if (isSpeaking) stopSpeech();
    ttsConfig.activeEngine = event.target.value;
    saveTtsConfig();
    if (openIsolatedVoiceReader()) return;
    void refreshRecordingOptions();
    scheduleDevicePrewarm();
    ttsButton.disabled = ttsConfig.activeEngine === "browser" && !window.speechSynthesis
      && !(window.ATOAndroid && typeof window.ATOAndroid.speakStoryText === "function");
    syncVoiceSelect();
    renderTtsStatus();
    pushTtsStatus(`已切换至 ${getEngineStatusLabel()}。`, "info");
  });
  ttsUi.cloneInput.addEventListener("change", () => {
    const file = ttsUi.cloneInput.files && ttsUi.cloneInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      ttsConfig.cloud.voiceCloneDataUrl = String(reader.result || "");
      saveTtsConfig();
      pushTtsStatus(`已导入克隆音色：${file.name}`, "success");
      renderTtsStatus();
    };
    reader.onerror = () => pushTtsStatus("克隆音色读取失败。", "error");
    reader.readAsDataURL(file);
    ttsUi.cloneInput.value = "";
  });
  ttsUi.importInput.addEventListener("change", () => {
    const file = ttsUi.importInput.files && ttsUi.importInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(String(reader.result || "{}"));
        ttsConfig = {
          ...defaultTtsConfig,
          ...ttsConfig,
          ...imported,
          cloud: { ...defaultTtsConfig.cloud, ...ttsConfig.cloud, ...(imported.cloud || {}) },
          local: { ...defaultTtsConfig.local, ...ttsConfig.local, ...(imported.local || {}) },
        };
        saveTtsConfig();
        updateTtsControls();
        pushTtsStatus("已导入 TTS 配置。", "success");
      } catch (error) {
        pushTtsStatus("配置 JSON 解析失败。", "error");
      }
    };
    reader.readAsText(file);
    ttsUi.importInput.value = "";
  });

  ttsSpeed.addEventListener("change", () => {
    ttsConfig.rate = Number(ttsSpeed.value || 1);
    saveTtsConfig();
    if (devicePlayback) {
      devicePlayback.setRate(currentTtsRate());
      return;
    }
    if (activeAudio) {
      applyAudioPlaybackRate(activeAudio);
      return;
    }
    if (currentUtterance) {
      stopSpeech();
      toggleSpeech();
    }
  });

  for (const { select, key } of dialogueVoiceFields) {
    select.addEventListener("change", () => {
      ttsConfig[key] = select.value;
      saveTtsConfig();
    });
  }

  ttsVoice.addEventListener("change", async () => {
    const engine = ttsConfig.activeEngine;
    if (engine === "browser") {
      const selectedVoice = voices[Number(ttsVoice.value || 0)];
      ttsConfig.nativeVoice = selectedVoice ? selectedVoice.name : "";
    } else if (engine === "offline") {
      ttsConfig.offlineAudioPack = ttsVoice.value || offlineAudioPacks[0].id;
      storyAudioManifest = null;
      storyAudioManifestPromise = null;
      storyAudioManifestPack = "";
      await ensureStoryAudioManifest(true);
    } else if (engine === "cloud") {
      const val = ttsVoice.value;
      if (cloudProvider() === "xfyun") {
        if (val) ttsConfig.cloud.xfyun.vcn = val;
      } else if (cloudProvider() === "doubao") {
        if (val) {
          ttsConfig.cloud.doubao = {
            ...doubaoConfig(),
            voiceType: val,
            voiceLabel: doubaoPresetVoices.find((voice) => voice.id === val)?.label || "",
          };
        }
      } else if (val && val !== "__clone__") {
        ttsConfig.cloud.voice = val;
        ttsConfig.cloud.voiceCloneDataUrl = "";
      }
    }
    saveTtsConfig();
    renderTtsStatus();
    if (currentUtterance) {
      stopSpeech();
      toggleSpeech();
    }
  });

  if (entityBioToggle) {
    entityBioToggle.addEventListener("click", toggleEntityBios);
  }

  storyText.addEventListener("click", (event) => {
    const scanTarget = event.target.closest("[data-official-scan-open]");
    if (scanTarget) {
      void openOfficialScan(scanTarget);
      return;
    }

    const pageTarget = event.target.closest("[data-page-viewer]");
    if (pageTarget) {
      openPageViewer(pageTarget);
      return;
    }

    const entityTarget = event.target.closest("[data-entity-id]");
    if (entityTarget) {
      openEntityBio(entityTarget.dataset.entityId);
      return;
    }

    const target = event.target.closest("[data-id]");
    if (!target) return;
    jumpToId(target.dataset.id, { chapterHint: target.dataset.chapterHint });
  });

  storyText.addEventListener("keydown", (event) => {
    const pageTarget = event.target.closest("[data-page-viewer]");
    if (!pageTarget || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    openPageViewer(pageTarget);
  });

  // 扫描图加载失败要能兜底，error 不冒泡所以用捕获阶段（见 handleStoryImageError）。
  storyText.addEventListener("error", handleStoryImageError, true);

  ["pointerenter", "pointerdown", "focusin"].forEach((eventName) => {
    storyText.addEventListener(eventName, (event) => {
      const target = event.target.closest("[data-id]");
      if (!target) return;
      prewarmJumpTarget(target.dataset.id, { chapterHint: target.dataset.chapterHint });
    }, true);
  });

  window.atoStoryNavigate = navigateToStoryTarget;
  // 信封段落的按钮只弹提示，不跳转（隐藏 BOSS 的剧透保护）。
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-aibp-hint]");
    if (!button) return;
    event.preventDefault();
    showEnvelopeAibpHint(button.dataset.aibpHint);
  });
  window.addEventListener("focus", refreshSecondScreenStoryModeToggle);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshSecondScreenStoryModeToggle();
  });
  window.addEventListener("message", (event) => {
    if (window.location.protocol !== "file:" && event.origin !== window.location.origin) return;
    const message = event.data || {};
    if (message.type !== "ato-story-jump") return;
    navigateToStoryTarget(message.target || {});
  });

  window.addEventListener("ato-mixed-media-map-ready", () => {
    if (!activeEntry) return;
    const top = storyText.scrollTop, left = storyText.scrollLeft;
    renderStory(activeEntry);
    storyText.scrollTop = top; storyText.scrollLeft = left;
  });

  // 浏览器在页面空闲后加载运行时 mapping；加载完成后 renderer 会发出
  // ato-mixed-media-map-ready，上面的监听会重绘当前条目。
  function loadMixedMediaMap() {
    if (window.ATO_MIXED_MEDIA_LOADER?.native) return;
    if (mixedMediaDegraded) return;
    if (window.ATO_MIXED_MEDIA_MAP || document.querySelector("script[data-ato-mm-map]")) return;
    const script = document.createElement("script");
    script.async = true;
    script.dataset.atoMmMap = "";
    script.src = "./assets/mixed-media/mapping.js?v=20261023-runtime1";
    script.onerror = () => script.remove();
    document.head.appendChild(script);
  }
  function scheduleMixedMediaMap() {
    if (window.ATO_MIXED_MEDIA_LOADER?.native) return;
    if (mixedMediaDegraded) return;
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(loadMixedMediaMap, { timeout: 4000 });
    } else {
      window.setTimeout(loadMixedMediaMap, 2000);
    }
  }
  if (document.readyState === "complete") scheduleMixedMediaMap();
  else window.addEventListener("load", scheduleMixedMediaMap, { once: true });

  async function accountStoryAccess() {
    const response = await window.fetch('/api/battle-room/story-library', {
      cache: 'no-store', signal: AbortSignal.timeout(22000),
    });
    const data = await response.json().catch(() => null);
    if (response.ok && data?.ok) return data;
    const error = new Error(response.status === 401 ? '请先在主控台登录，再打开故事书。'
      : data?.error || '线上故事正文暂时无法读取。');
    error.status = response.status;
    throw error;
  }

  async function startHostedStory() {
    setCloudStatus('正在读取故事书授权…');
    storyText.textContent = '正在读取线上故事书…';
    try {
      const library = window.ATO_CLOUD_STORY_LIBRARY.open(async () => {
        try { return await accountStoryAccess(); }
        catch (error) {
          if (error.status !== 401 || !explicitSquadId || !squadCredentials?.token) throw error;
          return squadLink.request(explicitSquadId, 'library', squadCredentials.token, undefined, { timeout: 22000 });
        }
      });
      const access = await retryCloudRequest(() => library.ready(), '故事正文授权连接较慢，正在重试…');
      cloudStory = library;
      if (!explicitSquadId || !squadCredentials?.token) {
        const projection = access.projection;
        if (squadLink.validId(projection?.id) && (!explicitSquadId || projection.id === explicitSquadId)) {
          squadId = projection.id;
          squadCredentials = { token: projection.token };
        } else {
          squadId = null;
          squadCredentials = null;
        }
      }
      if (squadId && squadCredentials?.token) {
        const back = document.querySelector('#squadStoryBack');
        back.hidden = false;
        back.href = squadLink.link('/aibp/squad', squadId);
        back.textContent = '返回小队';
      }
      await initCloudStory(access);
    } catch (error) {
      showCloudError(error, startHostedStory);
    }
  }

  function startStory() {
    if ((hostedStory || explicitSquadId) && squadLink && window.ATO_CLOUD_STORY_LIBRARY && location.protocol !== 'file:') {
      mountSquadStoryControls();
      void startHostedStory();
      return;
    }
    init();
    refreshSecondScreenStoryModeToggle();
    void readStorySection().catch(() => {});
  }
  window.addEventListener('pagehide', () => stopSquadStory?.());
  window.addEventListener('pageshow', event => {
    if (event.persisted && cloudStoryStarted && !squadProjectionClosed) connectSquadStory();
  });
  void startStory();
})();

window.ATO_VOYAGE?.wireReturn(".story-navigation .home-link:not(.record-link), [data-story-voyage-return]", () => window.ATO_STORY_MAIN_RECORD?.flush() ?? true, { storyReader: true });
