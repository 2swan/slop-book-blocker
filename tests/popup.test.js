"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const core = require("../core.js");

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.listeners = new Map();
    this.textContent = "";
    this.value = "";
    this.hidden = false;
    this.focused = false;
  }

  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }

  append(...children) {
    this.children.push(...children);
  }

  replaceChildren(...children) {
    this.children = [...children];
  }

  querySelectorAll(selector) {
    if (selector !== ".delete-button") {
      return [];
    }

    return this.children.flatMap((child) =>
      child.children.filter(
        (grandchild) => grandchild.className === "delete-button",
      ),
    );
  }

  focus() {
    this.focused = true;
  }

  dispatch(type, event = {}) {
    return this.listeners.get(type)?.(event);
  }
}

function createPopupEnvironment(initialSettings) {
  const elements = {
    "blocked-form": new FakeElement("form"),
    "blocked-input": new FakeElement("input"),
    "blocked-list": new FakeElement("ul"),
    "blocked-empty": new FakeElement("p"),
    "preferred-form": new FakeElement("form"),
    "preferred-input": new FakeElement("input"),
    "preferred-list": new FakeElement("ul"),
    "preferred-empty": new FakeElement("p"),
    status: new FakeElement("p"),
  };
  const storageData = {
    publisherBlockerInitialized: true,
    blockedPublishers: [...initialSettings.blockedPublishers],
    preferredPublishers: [...initialSettings.preferredPublishers],
  };
  let failNextSet = false;
  let deferNextSet = false;
  let resolveDeferredSet;
  let setCount = 0;
  const storageArea = {
    async get(keys) {
      return Object.fromEntries(
        keys
          .filter((key) => Object.hasOwn(storageData, key))
          .map((key) => [key, storageData[key]]),
      );
    },
    async set(values) {
      if (deferNextSet) {
        deferNextSet = false;
        await new Promise((resolve) => {
          resolveDeferredSet = resolve;
        });
      }

      if (failNextSet) {
        failNextSet = false;
        throw new Error("storage unavailable");
      }
      setCount += 1;
      Object.assign(storageData, values);
    },
  };
  const context = {
    PublisherBlockerCore: core,
    chrome: {
      storage: {
        local: storageArea,
      },
    },
    document: {
      getElementById(id) {
        return elements[id];
      },
      createElement(tagName) {
        return new FakeElement(tagName);
      },
    },
    console: {
      error() {},
    },
  };

  const popupPath = path.join(__dirname, "..", "popup.js");
  const source = fs.readFileSync(popupPath, "utf8");
  vm.runInNewContext(source, context, { filename: popupPath });

  return {
    elements,
    storageData,
    getSetCount: () => setCount,
    failNextStorageWrite() {
      failNextSet = true;
    },
    deferNextStorageWrite() {
      deferNextSet = true;
    },
    resolveStorageWrite() {
      resolveDeferredSet();
    },
  };
}

function flushPromises() {
  return new Promise((resolve) => setImmediate(resolve));
}

test("popup renders blocked and preferred publishers separately", async () => {
  const { elements } = createPopupEnvironment({
    blockedPublishers: ["선비북스"],
    preferredPublishers: ["가출판", "나출판"],
  });
  await flushPromises();

  assert.equal(elements["blocked-list"].children.length, 1);
  assert.equal(
    elements["blocked-list"].children[0].children[0].textContent,
    "선비북스",
  );
  assert.equal(elements["preferred-list"].children.length, 2);
  assert.equal(
    elements["preferred-list"].children[0].children[0].textContent,
    "가출판",
  );
  assert.equal(elements["blocked-empty"].hidden, true);
  assert.equal(elements["preferred-empty"].hidden, true);
});

test("popup moves publishers between blocked and preferred lists", async () => {
  const { elements, storageData } = createPopupEnvironment({
    blockedPublishers: ["선비북스"],
    preferredPublishers: ["가출판"],
  });
  await flushPromises();

  elements["preferred-input"].value = " 선비북스 ";
  await elements["preferred-form"].dispatch("submit", {
    preventDefault() {},
  });

  assert.deepEqual(storageData.blockedPublishers, []);
  assert.deepEqual(storageData.preferredPublishers, ["가출판", "선비북스"]);
  assert.equal(elements["blocked-list"].children.length, 0);
  assert.equal(elements["preferred-list"].children.length, 2);

  elements["blocked-input"].value = "가출판";
  await elements["blocked-form"].dispatch("submit", {
    preventDefault() {},
  });

  assert.deepEqual(storageData.blockedPublishers, ["가출판"]);
  assert.deepEqual(storageData.preferredPublishers, ["선비북스"]);
});

test("popup deletes a publisher only from the selected list", async () => {
  const { elements, storageData } = createPopupEnvironment({
    blockedPublishers: ["차단출판사"],
    preferredPublishers: ["선호출판사"],
  });
  await flushPromises();

  const preferredDeleteButton =
    elements["preferred-list"].children[0].children[1];
  await preferredDeleteButton.dispatch("click");

  assert.deepEqual(storageData.blockedPublishers, ["차단출판사"]);
  assert.deepEqual(storageData.preferredPublishers, []);
  assert.equal(elements["blocked-list"].children.length, 1);
  assert.equal(elements["preferred-list"].children.length, 0);
  assert.equal(
    elements.status.textContent,
    "선호출판사 선호 등록을 해제했습니다.",
  );
});

test("popup ignores blank and duplicate submissions without saving", async () => {
  const { elements, getSetCount } = createPopupEnvironment({
    blockedPublishers: ["선비북스"],
    preferredPublishers: [],
  });
  await flushPromises();

  elements["blocked-input"].value = "   ";
  await elements["blocked-form"].dispatch("submit", {
    preventDefault() {},
  });
  elements["blocked-input"].value = " 선비북스 ";
  await elements["blocked-form"].dispatch("submit", {
    preventDefault() {},
  });

  assert.equal(getSetCount(), 0);
  assert.equal(elements["blocked-list"].children.length, 1);
});

test("popup restores both lists when a settings save fails", async () => {
  const { elements, storageData, failNextStorageWrite } =
    createPopupEnvironment({
      blockedPublishers: ["선비북스"],
      preferredPublishers: ["가출판"],
    });
  await flushPromises();

  failNextStorageWrite();
  const blockedDeleteButton =
    elements["blocked-list"].children[0].children[1];
  await blockedDeleteButton.dispatch("click");

  assert.deepEqual(storageData.blockedPublishers, ["선비북스"]);
  assert.deepEqual(storageData.preferredPublishers, ["가출판"]);
  assert.equal(elements["blocked-list"].children.length, 1);
  assert.equal(elements["preferred-list"].children.length, 1);
  assert.equal(
    elements.status.textContent,
    "저장하지 못했습니다. 다시 시도해 주세요.",
  );
});

test("popup ignores a second action while a settings save is pending", async () => {
  const {
    elements,
    storageData,
    getSetCount,
    deferNextStorageWrite,
    resolveStorageWrite,
  } = createPopupEnvironment({
    blockedPublishers: [],
    preferredPublishers: [],
  });
  await flushPromises();

  deferNextStorageWrite();
  elements["blocked-input"].value = "First Publisher";
  const firstSave = elements["blocked-form"].dispatch("submit", {
    preventDefault() {},
  });

  elements["preferred-input"].value = "Second Publisher";
  const secondSave = elements["preferred-form"].dispatch("submit", {
    preventDefault() {},
  });

  assert.equal(elements["blocked-input"].disabled, true);
  assert.equal(elements["preferred-input"].disabled, true);
  resolveStorageWrite();
  await Promise.all([firstSave, secondSave]);

  assert.equal(getSetCount(), 1);
  assert.deepEqual(storageData.blockedPublishers, ["First Publisher"]);
  assert.deepEqual(storageData.preferredPublishers, []);
  assert.equal(elements["blocked-input"].disabled, false);
  assert.equal(elements["preferred-input"].disabled, false);
});
