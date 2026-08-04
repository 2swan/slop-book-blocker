"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const core = require("../core.js");

test("normalizePublisherName trims strings and rejects non-strings", () => {
  assert.equal(core.normalizePublisherName("  선비북스  "), "선비북스");
  assert.equal(core.normalizePublisherName("   "), "");
  assert.equal(core.normalizePublisherName(null), "");
  assert.equal(core.normalizePublisherName(123), "");
});

test("sanitizeBlockedPublishers removes blanks, non-strings, and normalized duplicates", () => {
  assert.deepEqual(
    core.sanitizeBlockedPublishers([
      " 선비북스 ",
      "",
      null,
      "다른출판사",
      "선비북스",
      "   ",
    ]),
    ["선비북스", "다른출판사"],
  );
  assert.deepEqual(core.sanitizeBlockedPublishers("선비북스"), []);
});

test("addBlockedPublisher adds a normalized exact name only once", () => {
  assert.deepEqual(
    core.addBlockedPublisher(["선비북스"], " 새출판사 "),
    ["선비북스", "새출판사"],
  );
  assert.deepEqual(
    core.addBlockedPublisher(["선비북스"], " 선비북스 "),
    ["선비북스"],
  );
  assert.deepEqual(core.addBlockedPublisher(["선비북스"], "   "), ["선비북스"]);
});

test("removeBlockedPublisher removes only the normalized exact name", () => {
  assert.deepEqual(
    core.removeBlockedPublisher(
      ["선비북스", "선비북스미디어", "다른출판사"],
      " 선비북스 ",
    ),
    ["선비북스미디어", "다른출판사"],
  );
});

test("sanitizePublisherSettings cleans both lists and gives blocked publishers priority", () => {
  assert.deepEqual(
    core.sanitizePublisherSettings({
      blockedPublishers: [" 선비북스 ", "차단출판사", null, "선비북스"],
      preferredPublishers: [
        " 선호출판사 ",
        "선비북스",
        "",
        "선호출판사",
      ],
    }),
    {
      blockedPublishers: ["선비북스", "차단출판사"],
      preferredPublishers: ["선호출판사"],
    },
  );
  assert.deepEqual(core.sanitizePublisherSettings(null), {
    blockedPublishers: [],
    preferredPublishers: [],
  });
});

test("movePublisher moves a publisher to the selected list without mutating input", () => {
  const settings = {
    blockedPublishers: ["선비북스", "차단출판사"],
    preferredPublishers: ["선호출판사"],
  };

  const preferred = core.movePublisher(settings, " 선비북스 ", "preferred");
  const blocked = core.movePublisher(settings, " 선호출판사 ", "blocked");

  assert.deepEqual(preferred, {
    blockedPublishers: ["차단출판사"],
    preferredPublishers: ["선호출판사", "선비북스"],
  });
  assert.deepEqual(blocked, {
    blockedPublishers: ["선비북스", "차단출판사", "선호출판사"],
    preferredPublishers: [],
  });
  assert.deepEqual(settings, {
    blockedPublishers: ["선비북스", "차단출판사"],
    preferredPublishers: ["선호출판사"],
  });
});

test("removePublisher removes a publisher only from the selected list", () => {
  const settings = {
    blockedPublishers: ["선비북스", "차단출판사"],
    preferredPublishers: ["선호출판사", "다른선호"],
  };

  assert.deepEqual(core.removePublisher(settings, "차단출판사", "blocked"), {
    blockedPublishers: ["선비북스"],
    preferredPublishers: ["선호출판사", "다른선호"],
  });
  assert.deepEqual(core.removePublisher(settings, "선호출판사", "preferred"), {
    blockedPublishers: ["선비북스", "차단출판사"],
    preferredPublishers: ["다른선호"],
  });
});

function createStorage(initialData = {}) {
  const data = { ...initialData };
  const setCalls = [];

  return {
    data,
    setCalls,
    async get(keys) {
      const result = {};
      for (const key of keys) {
        if (Object.hasOwn(data, key)) {
          result[key] = data[key];
        }
      }
      return result;
    },
    async set(values) {
      setCalls.push(values);
      Object.assign(data, values);
    },
  };
}

test("loadPublisherSettings migrates an existing blocked-only installation", async () => {
  const storage = createStorage({
    publisherBlockerInitialized: true,
    blockedPublishers: ["기존차단"],
  });

  const settings = await core.loadPublisherSettings(storage);

  assert.deepEqual(settings, {
    blockedPublishers: ["기존차단"],
    preferredPublishers: [],
  });
  assert.deepEqual(storage.data, {
    publisherBlockerInitialized: true,
    blockedPublishers: ["기존차단"],
    preferredPublishers: [],
  });
});

test("loadPublisherSettings initializes both publisher lists on first use", async () => {
  const storage = createStorage();

  const settings = await core.loadPublisherSettings(storage);

  assert.deepEqual(settings, {
    blockedPublishers: ["선비북스"],
    preferredPublishers: [],
  });
  assert.deepEqual(storage.data, {
    publisherBlockerInitialized: true,
    blockedPublishers: ["선비북스"],
    preferredPublishers: [],
  });
});

test("loadPublisherSettings repairs cross-list conflicts in favor of blocked", async () => {
  const storage = createStorage({
    publisherBlockerInitialized: true,
    blockedPublishers: [" 선비북스 "],
    preferredPublishers: ["선비북스", " 선호출판사 "],
  });

  const settings = await core.loadPublisherSettings(storage);

  assert.deepEqual(settings, {
    blockedPublishers: ["선비북스"],
    preferredPublishers: ["선호출판사"],
  });
  assert.deepEqual(storage.data.preferredPublishers, ["선호출판사"]);
});

test("savePublisherSettings writes both sanitized lists atomically", async () => {
  const storage = createStorage();

  const settings = await core.savePublisherSettings(storage, {
    blockedPublishers: [" 차단출판사 ", "차단출판사"],
    preferredPublishers: [" 선호출판사 ", null],
  });

  assert.deepEqual(settings, {
    blockedPublishers: ["차단출판사"],
    preferredPublishers: ["선호출판사"],
  });
  assert.equal(storage.setCalls.length, 1);
  assert.deepEqual(storage.setCalls[0], {
    publisherBlockerInitialized: true,
    blockedPublishers: ["차단출판사"],
    preferredPublishers: ["선호출판사"],
  });
});

test("loadBlockedPublishers initializes 선비북스 only on first use", async () => {
  const storage = createStorage();

  const publishers = await core.loadBlockedPublishers(storage);

  assert.deepEqual(publishers, ["선비북스"]);
  assert.deepEqual(storage.data, {
    publisherBlockerInitialized: true,
    blockedPublishers: ["선비북스"],
  });
});

test("loadBlockedPublishers preserves an initialized empty list", async () => {
  const storage = createStorage({
    publisherBlockerInitialized: true,
    blockedPublishers: [],
  });

  const publishers = await core.loadBlockedPublishers(storage);

  assert.deepEqual(publishers, []);
  assert.deepEqual(storage.data.blockedPublishers, []);
});

test("loadBlockedPublishers repairs malformed stored publisher entries", async () => {
  const storage = createStorage({
    publisherBlockerInitialized: true,
    blockedPublishers: [" 선비북스 ", null, "", "선비북스", "다른출판사"],
  });

  const publishers = await core.loadBlockedPublishers(storage);

  assert.deepEqual(publishers, ["선비북스", "다른출판사"]);
  assert.deepEqual(storage.data.blockedPublishers, ["선비북스", "다른출판사"]);
});

test("saveBlockedPublishers stores an initialized sanitized list", async () => {
  const storage = createStorage();

  const publishers = await core.saveBlockedPublishers(storage, [
    " 새출판사 ",
    "새출판사",
    42,
  ]);

  assert.deepEqual(publishers, ["새출판사"]);
  assert.deepEqual(storage.data, {
    publisherBlockerInitialized: true,
    blockedPublishers: ["새출판사"],
  });
});

function createCard(publisher, initiallyHidden = false, id = publisher) {
  const classes = new Set(initiallyHidden ? ["publisher-blocker-hidden"] : []);

  return {
    id,
    classes,
    querySelector(selector) {
      assert.equal(selector, "li.writer > span");
      if (publisher === undefined) {
        return null;
      }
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

function createRoot(cards) {
  const root = {
    cards: [...cards],
    appendCount: 0,
    querySelectorAll(selector) {
      assert.equal(selector, "ul.book_resultList > li");
      return this.cards;
    },
    querySelector(selector) {
      assert.equal(selector, "ul.book_resultList");
      return {
        append: (...nextCards) => {
          root.cards = [...nextCards];
          root.appendCount += 1;
        },
      };
    },
  };

  return root;
}

test("applyBlockedPublishers hides only exact publisher matches", () => {
  const blocked = createCard(" 선비북스 ");
  const similar = createCard("선비북스미디어");
  const other = createCard("다른출판사");
  const root = createRoot([blocked, similar, other]);

  const result = core.applyBlockedPublishers(root, ["선비북스"]);

  assert.equal(blocked.classes.has("publisher-blocker-hidden"), true);
  assert.equal(similar.classes.has("publisher-blocker-hidden"), false);
  assert.equal(other.classes.has("publisher-blocker-hidden"), false);
  assert.deepEqual(result, { total: 3, hidden: 1, visible: 2 });
});

test("applyBlockedPublishers leaves missing publisher cards visible", () => {
  const missing = createCard(undefined, true);
  const root = createRoot([missing]);

  const result = core.applyBlockedPublishers(root, ["선비북스"]);

  assert.equal(missing.classes.has("publisher-blocker-hidden"), false);
  assert.deepEqual(result, { total: 1, hidden: 0, visible: 1 });
});

test("applyBlockedPublishers restores cards after a publisher is unblocked", () => {
  const card = createCard("선비북스", true);
  const root = createRoot([card]);

  const result = core.applyBlockedPublishers(root, []);

  assert.equal(card.classes.has("publisher-blocker-hidden"), false);
  assert.deepEqual(result, { total: 1, hidden: 0, visible: 1 });
});

test("applyPublisherSettings moves preferred publishers to the top in Korean order", () => {
  const ordinaryOne = createCard("한빛미디어", false, "ordinary-1");
  const naOne = createCard("나출판", false, "na-1");
  const gaOne = createCard("가출판", false, "ga-1");
  const ordinaryTwo = createCard("애스커스", false, "ordinary-2");
  const gaTwo = createCard("가출판", false, "ga-2");
  const root = createRoot([
    ordinaryOne,
    naOne,
    gaOne,
    ordinaryTwo,
    gaTwo,
  ]);

  const result = core.applyPublisherSettings(root, {
    blockedPublishers: [],
    preferredPublishers: ["나출판", "가출판"],
  });

  assert.deepEqual(
    root.cards.map((card) => card.id),
    ["ga-1", "ga-2", "na-1", "ordinary-1", "ordinary-2"],
  );
  assert.deepEqual(result, {
    total: 5,
    hidden: 0,
    visible: 5,
    reordered: true,
  });
});

test("applyPublisherSettings preserves stable order and restores original order", () => {
  const ordinaryOne = createCard("한빛미디어", false, "ordinary-1");
  const preferredOne = createCard("가출판", false, "preferred-1");
  const ordinaryTwo = createCard("애스커스", false, "ordinary-2");
  const preferredTwo = createCard("가출판", false, "preferred-2");
  const root = createRoot([
    ordinaryOne,
    preferredOne,
    ordinaryTwo,
    preferredTwo,
  ]);

  core.applyPublisherSettings(root, {
    blockedPublishers: [],
    preferredPublishers: ["가출판"],
  });
  const secondResult = core.applyPublisherSettings(root, {
    blockedPublishers: [],
    preferredPublishers: ["가출판"],
  });

  assert.deepEqual(
    root.cards.map((card) => card.id),
    ["preferred-1", "preferred-2", "ordinary-1", "ordinary-2"],
  );
  assert.equal(root.appendCount, 1);
  assert.equal(secondResult.reordered, false);

  const restored = core.applyPublisherSettings(root, {
    blockedPublishers: [],
    preferredPublishers: [],
  });

  assert.deepEqual(
    root.cards.map((card) => card.id),
    ["ordinary-1", "preferred-1", "ordinary-2", "preferred-2"],
  );
  assert.equal(restored.reordered, true);
});

test("applyPublisherSettings still hides blocked cards while sorting preferences", () => {
  const blocked = createCard("차단출판사", false, "blocked");
  const preferred = createCard("가출판", false, "preferred");
  const root = createRoot([blocked, preferred]);

  const result = core.applyPublisherSettings(root, {
    blockedPublishers: ["차단출판사"],
    preferredPublishers: ["가출판"],
  });

  assert.equal(blocked.classes.has("publisher-blocker-hidden"), true);
  assert.deepEqual(root.cards.map((card) => card.id), ["preferred", "blocked"]);
  assert.equal(result.hidden, 1);
});

function createKeyTarget(interactive = false) {
  return {
    closest(selector) {
      assert.equal(
        selector,
        'input, textarea, select, button, a, [contenteditable]:not([contenteditable="false"])',
      );
      return interactive ? this : null;
    },
  };
}

test("getPaginationDelta maps eligible left and right arrow keys", () => {
  const target = createKeyTarget(false);

  assert.equal(core.getPaginationDelta({ key: "ArrowLeft", target }), -1);
  assert.equal(core.getPaginationDelta({ key: "ArrowRight", target }), 1);
  assert.equal(core.getPaginationDelta({ key: "ArrowUp", target }), 0);
});

test("getPaginationDelta ignores interactive targets, modifiers, and repeats", () => {
  assert.equal(
    core.getPaginationDelta({
      key: "ArrowLeft",
      target: createKeyTarget(true),
    }),
    0,
  );

  for (const modifier of ["ctrlKey", "altKey", "shiftKey", "metaKey"]) {
    assert.equal(
      core.getPaginationDelta({
        key: "ArrowRight",
        target: createKeyTarget(false),
        [modifier]: true,
      }),
      0,
    );
  }

  assert.equal(
    core.getPaginationDelta({
      key: "ArrowRight",
      target: createKeyTarget(false),
      repeat: true,
    }),
    0,
  );
});

test("findAdjacentPageLink returns the exact neighboring target page", () => {
  const nextLink = { id: "page-8" };
  const root = {
    querySelector(selector) {
      if (selector === "#contentList_pageNavi li.on a") {
        return { textContent: "7" };
      }
      if (selector === '#contentList_pageNavi a[targetpage="8"]') {
        return nextLink;
      }
      return null;
    },
  };

  assert.equal(core.findAdjacentPageLink(root, 1), nextLink);
  assert.equal(core.findAdjacentPageLink(root, -1), null);
  assert.equal(core.findAdjacentPageLink(root, 0), null);
});

test("findAdjacentPageLink returns null for invalid current pages and endpoints", () => {
  const invalidRoot = {
    querySelector(selector) {
      if (selector === "#contentList_pageNavi li.on a") {
        return { textContent: "현재" };
      }
      return { id: "unexpected" };
    },
  };
  const firstPageRoot = {
    querySelector(selector) {
      if (selector === "#contentList_pageNavi li.on a") {
        return { textContent: "1" };
      }
      return null;
    },
  };

  assert.equal(core.findAdjacentPageLink(invalidRoot, 1), null);
  assert.equal(core.findAdjacentPageLink(firstPageRoot, -1), null);
});

test("findAutoAdvanceLink returns next link only when loaded cards are all hidden", () => {
  const nextLink = { id: "page-3" };
  const root = {
    querySelector(selector) {
      if (selector === "#contentList_pageNavi li.on a") {
        return { textContent: "2" };
      }
      if (selector === '#contentList_pageNavi a[targetpage="3"]') {
        return nextLink;
      }
      return null;
    },
  };

  assert.equal(
    core.findAutoAdvanceLink(root, { total: 20, hidden: 20, visible: 0 }),
    nextLink,
  );
  assert.equal(
    core.findAutoAdvanceLink(root, { total: 20, hidden: 19, visible: 1 }),
    null,
  );
  assert.equal(
    core.findAutoAdvanceLink(root, { total: 0, hidden: 0, visible: 0 }),
    null,
  );
});

test("findAutoAdvanceLink returns null when an empty last page has no next link", () => {
  const root = {
    querySelector(selector) {
      if (selector === "#contentList_pageNavi li.on a") {
        return { textContent: "9" };
      }
      return null;
    },
  };

  assert.equal(
    core.findAutoAdvanceLink(root, { total: 20, hidden: 20, visible: 0 }),
    null,
  );
});
