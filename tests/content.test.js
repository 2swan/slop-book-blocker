"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const core = require("../core.js");

function createCard(publisher, id = publisher) {
  const classes = new Set();
  return {
    id,
    classes,
    querySelector(selector) {
      assert.equal(selector, "li.writer > span");
      return { textContent: publisher };
    },
    classList: {
      toggle(name, force) {
        if (force) {
          classes.add(name);
        } else {
          classes.delete(name);
        }
      },
    },
  };
}

function createContentEnvironment(
  initialCards,
  initialSettings,
  {
    deferStorageLoad = false,
    currentPage = 1,
    targetPages = [],
  } = {},
) {
  const cards = [...initialCards];
  const pageLinks = new Map(
    targetPages.map((page) => [
      page,
      {
        clicked: 0,
        click() {
          this.clicked += 1;
        },
      },
    ]),
  );
  let storageListener;
  let observerInstance;
  let resolveStorageGet;
  let keydownListener;
  let shouldDeferStorageLoad = deferStorageLoad;
  let storedSettings = {
    blockedPublishers: [...initialSettings.blockedPublishers],
    preferredPublishers: [...initialSettings.preferredPublishers],
  };

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
      observerInstance = this;
    }

    observe(target, options) {
      this.target = target;
      this.options = options;
    }
  }

  const documentElement = {};
  const listContainer = {
    append(...nextCards) {
      cards.splice(0, cards.length, ...nextCards);
    },
  };
  const context = {
    PublisherBlockerCore: core,
    document: {
      documentElement,
      addEventListener(type, listener) {
        if (type === "keydown") {
          keydownListener = listener;
        }
      },
      querySelectorAll(selector) {
        assert.equal(selector, "ul.book_resultList > li");
        return cards;
      },
      querySelector(selector) {
        if (selector === "ul.book_resultList") {
          return listContainer;
        }
        if (selector === "#contentList_pageNavi li.on a") {
          return { textContent: String(currentPage) };
        }

        const match = selector.match(
          /^#contentList_pageNavi a\[targetpage="(\d+)"\]$/,
        );
        return match ? pageLinks.get(Number(match[1])) || null : null;
      },
    },
    MutationObserver: FakeMutationObserver,
    chrome: {
      storage: {
        local: {
          async get(keys) {
            const values = {
              publisherBlockerInitialized: true,
              blockedPublishers: [...storedSettings.blockedPublishers],
              preferredPublishers: [...storedSettings.preferredPublishers],
            };
            const result = Object.fromEntries(
              keys.map((key) => [key, values[key]]),
            );

            if (!shouldDeferStorageLoad) {
              return result;
            }

            shouldDeferStorageLoad = false;
            return new Promise((resolve) => {
              resolveStorageGet = () => resolve(result);
            });
          },
          async set() {},
        },
        onChanged: {
          addListener(listener) {
            storageListener = listener;
          },
        },
      },
    },
    console,
  };

  const contentPath = path.join(__dirname, "..", "content.js");
  const source = fs.readFileSync(contentPath, "utf8");
  vm.runInNewContext(source, context, { filename: contentPath });

  return {
    cards,
    getObserver: () => observerInstance,
    getStorageListener: () => storageListener,
    getKeydownListener: () => keydownListener,
    getPageLink: (page) => pageLinks.get(page),
    resolveStorageGet: () => resolveStorageGet(),
    setStoredSettings: (settings) => {
      storedSettings = {
        blockedPublishers: [...settings.blockedPublishers],
        preferredPublishers: [...settings.preferredPublishers],
      };
    },
    documentElement,
  };
}

function flushPromises() {
  return new Promise((resolve) => setImmediate(resolve));
}

test("content script filters initial and dynamically added cards", async () => {
  const ordinary = createCard("일반출판사", "ordinary");
  const preferred = createCard("가출판", "preferred");
  const blocked = createCard("선비북스", "blocked");
  const environment = createContentEnvironment(
    [ordinary, preferred, blocked],
    {
      blockedPublishers: ["선비북스"],
      preferredPublishers: ["가출판"],
    },
  );
  await flushPromises();

  assert.equal(blocked.classes.has("publisher-blocker-hidden"), true);
  assert.deepEqual(
    environment.cards.map((card) => card.id),
    ["preferred", "ordinary", "blocked"],
  );
  assert.equal(environment.getObserver().options.childList, true);
  assert.equal(environment.getObserver().options.subtree, true);
  assert.equal(environment.getObserver().target, environment.documentElement);

  const dynamicCard = createCard("가출판", "preferred-dynamic");
  environment.cards.push(dynamicCard);
  environment.getObserver().callback([
    { type: "childList", addedNodes: [{}] },
  ]);

  assert.deepEqual(
    environment.cards.map((card) => card.id),
    ["preferred", "preferred-dynamic", "ordinary", "blocked"],
  );
});

test("content script reapplies filters when local storage changes", async () => {
  const blockedBefore = createCard("선비북스");
  const blockedAfter = createCard("다른출판사");
  const environment = createContentEnvironment(
    [blockedBefore, blockedAfter],
    {
      blockedPublishers: ["선비북스"],
      preferredPublishers: [],
    },
  );
  await flushPromises();

  environment.getStorageListener()(
    {
      blockedPublishers: {
        oldValue: ["선비북스"],
        newValue: ["다른출판사"],
      },
      preferredPublishers: {
        oldValue: [],
        newValue: ["선비북스"],
      },
    },
    "local",
  );

  assert.equal(blockedBefore.classes.has("publisher-blocker-hidden"), false);
  assert.equal(blockedAfter.classes.has("publisher-blocker-hidden"), true);
  assert.deepEqual(environment.cards, [blockedBefore, blockedAfter]);
});

test("content script does not overwrite a storage change received during startup", async () => {
  const initiallyBlocked = createCard("선비북스");
  const newlyBlocked = createCard("다른출판사");
  const environment = createContentEnvironment(
    [initiallyBlocked, newlyBlocked],
    {
      blockedPublishers: ["선비북스"],
      preferredPublishers: [],
    },
    { deferStorageLoad: true },
  );

  assert.equal(typeof environment.getStorageListener(), "function");
  environment.setStoredSettings({
    blockedPublishers: ["다른출판사"],
    preferredPublishers: ["선비북스"],
  });
  environment.getStorageListener()(
    {
      blockedPublishers: {
        oldValue: ["선비북스"],
        newValue: ["다른출판사"],
      },
      preferredPublishers: {
        oldValue: [],
        newValue: ["선비북스"],
      },
    },
    "local",
  );
  environment.resolveStorageGet();
  await flushPromises();

  assert.equal(initiallyBlocked.classes.has("publisher-blocker-hidden"), false);
  assert.equal(newlyBlocked.classes.has("publisher-blocker-hidden"), true);
  assert.deepEqual(environment.cards, [initiallyBlocked, newlyBlocked]);
});

test("content script reloads complete settings after a partial startup storage event", async () => {
  const blocked = createCard("Blocked Publisher", "blocked");
  const preferred = createCard("Preferred Publisher", "preferred");
  const ordinary = createCard("Ordinary Publisher", "ordinary");
  const environment = createContentEnvironment(
    [ordinary, blocked, preferred],
    {
      blockedPublishers: ["Blocked Publisher"],
      preferredPublishers: [],
    },
    { deferStorageLoad: true },
  );

  environment.setStoredSettings({
    blockedPublishers: ["Blocked Publisher"],
    preferredPublishers: ["Preferred Publisher"],
  });
  environment.getStorageListener()(
    {
      preferredPublishers: {
        oldValue: [],
        newValue: ["Preferred Publisher"],
      },
    },
    "local",
  );
  environment.resolveStorageGet();
  await flushPromises();

  assert.equal(blocked.classes.has("publisher-blocker-hidden"), true);
  assert.deepEqual(
    environment.cards.map((card) => card.id),
    ["preferred", "ordinary", "blocked"],
  );
});

function createKeyEvent(key, interactive = false) {
  let prevented = 0;
  return {
    key,
    target: {
      closest() {
        return interactive ? this : null;
      },
    },
    preventDefault() {
      prevented += 1;
    },
    get prevented() {
      return prevented;
    },
  };
}

test("content script uses arrow keys to click adjacent pagination links", async () => {
  const environment = createContentEnvironment(
    [],
    {
      blockedPublishers: [],
      preferredPublishers: [],
    },
    { currentPage: 7, targetPages: [6, 8] },
  );
  await flushPromises();

  const rightEvent = createKeyEvent("ArrowRight");
  environment.getKeydownListener()(rightEvent);

  assert.equal(rightEvent.prevented, 1);
  assert.equal(environment.getPageLink(8).clicked, 1);
  assert.equal(environment.getPageLink(6).clicked, 0);
});

test("content script preserves default keys for inputs and unavailable pages", async () => {
  const environment = createContentEnvironment(
    [],
    {
      blockedPublishers: [],
      preferredPublishers: [],
    },
    { currentPage: 1, targetPages: [2] },
  );
  await flushPromises();

  const inputEvent = createKeyEvent("ArrowRight", true);
  environment.getKeydownListener()(inputEvent);
  const missingEvent = createKeyEvent("ArrowLeft");
  environment.getKeydownListener()(missingEvent);

  assert.equal(inputEvent.prevented, 0);
  assert.equal(missingEvent.prevented, 0);
  assert.equal(environment.getPageLink(2).clicked, 0);
});

test("content script auto-advances once when every loaded card is blocked", async () => {
  const first = createCard("Blocked Publisher", "first");
  const second = createCard("Blocked Publisher", "second");
  const environment = createContentEnvironment(
    [first, second],
    {
      blockedPublishers: ["Blocked Publisher"],
      preferredPublishers: [],
    },
    { currentPage: 2, targetPages: [3] },
  );
  await flushPromises();

  assert.equal(environment.getPageLink(3).clicked, 1);

  environment.getObserver().callback([
    { type: "childList", addedNodes: [{}] },
  ]);
  assert.equal(environment.getPageLink(3).clicked, 1);
});

test("content script does not auto-advance before load, with visible books, or at the endpoint", async () => {
  const visibleEnvironment = createContentEnvironment(
    [
      createCard("Blocked Publisher", "blocked"),
      createCard("Visible Publisher", "visible"),
    ],
    {
      blockedPublishers: ["Blocked Publisher"],
      preferredPublishers: [],
    },
    { currentPage: 2, targetPages: [3] },
  );
  const unloadedEnvironment = createContentEnvironment(
    [],
    {
      blockedPublishers: ["Blocked Publisher"],
      preferredPublishers: [],
    },
    { currentPage: 2, targetPages: [3] },
  );
  const endpointEnvironment = createContentEnvironment(
    [createCard("Blocked Publisher", "endpoint")],
    {
      blockedPublishers: ["Blocked Publisher"],
      preferredPublishers: [],
    },
    { currentPage: 9, targetPages: [] },
  );
  await flushPromises();

  assert.equal(visibleEnvironment.getPageLink(3).clicked, 0);
  assert.equal(unloadedEnvironment.getPageLink(3).clicked, 0);
  assert.equal(endpointEnvironment.getPageLink(10), undefined);
});
