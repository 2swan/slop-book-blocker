(function (globalScope) {
  "use strict";

  const DEFAULT_BLOCKED_PUBLISHERS = ["선비북스"];
  const STORAGE_KEYS = {
    initialized: "publisherBlockerInitialized",
    blockedPublishers: "blockedPublishers",
    preferredPublishers: "preferredPublishers",
  };
  const CARD_SELECTOR = "ul.book_resultList > li";
  const CARD_LIST_SELECTOR = "ul.book_resultList";
  const PUBLISHER_SELECTOR = "li.writer > span";
  const HIDDEN_CLASS = "publisher-blocker-hidden";
  const INTERACTIVE_SELECTOR =
    'input, textarea, select, button, a, [contenteditable]:not([contenteditable="false"])';
  const originalOrderByCard = new WeakMap();
  const publisherCollator = new Intl.Collator("ko-KR");
  let nextOriginalOrder = 0;

  function normalizePublisherName(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function sanitizeBlockedPublishers(value) {
    if (!Array.isArray(value)) {
      return [];
    }

    const publishers = [];
    const seen = new Set();

    for (const entry of value) {
      const publisher = normalizePublisherName(entry);
      if (publisher && !seen.has(publisher)) {
        seen.add(publisher);
        publishers.push(publisher);
      }
    }

    return publishers;
  }

  function addBlockedPublisher(list, name) {
    const publishers = sanitizeBlockedPublishers(list);
    const publisher = normalizePublisherName(name);

    if (publisher && !publishers.includes(publisher)) {
      publishers.push(publisher);
    }

    return publishers;
  }

  function removeBlockedPublisher(list, name) {
    const publisher = normalizePublisherName(name);
    return sanitizeBlockedPublishers(list).filter((entry) => entry !== publisher);
  }

  function sanitizePublisherSettings(value) {
    const source =
      value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const blockedPublishers = sanitizeBlockedPublishers(
      source.blockedPublishers,
    );
    const blockedSet = new Set(blockedPublishers);
    const preferredPublishers = sanitizeBlockedPublishers(
      source.preferredPublishers,
    ).filter((publisher) => !blockedSet.has(publisher));

    return {
      blockedPublishers,
      preferredPublishers,
    };
  }

  function movePublisher(settings, name, target) {
    const current = sanitizePublisherSettings(settings);
    const publisher = normalizePublisherName(name);

    if (!publisher || (target !== "blocked" && target !== "preferred")) {
      return current;
    }

    if (target === "blocked") {
      return {
        blockedPublishers: addBlockedPublisher(
          current.blockedPublishers,
          publisher,
        ),
        preferredPublishers: removeBlockedPublisher(
          current.preferredPublishers,
          publisher,
        ),
      };
    }

    return {
      blockedPublishers: removeBlockedPublisher(
        current.blockedPublishers,
        publisher,
      ),
      preferredPublishers: addBlockedPublisher(
        current.preferredPublishers,
        publisher,
      ),
    };
  }

  function removePublisher(settings, name, target) {
    const current = sanitizePublisherSettings(settings);

    if (target === "blocked") {
      return {
        blockedPublishers: removeBlockedPublisher(
          current.blockedPublishers,
          name,
        ),
        preferredPublishers: current.preferredPublishers,
      };
    }

    if (target === "preferred") {
      return {
        blockedPublishers: current.blockedPublishers,
        preferredPublishers: removeBlockedPublisher(
          current.preferredPublishers,
          name,
        ),
      };
    }

    return current;
  }

  function arraysEqual(left, right) {
    return (
      Array.isArray(left) &&
      left.length === right.length &&
      left.every((entry, index) => entry === right[index])
    );
  }

  async function saveBlockedPublishers(storageArea, list) {
    const publishers = sanitizeBlockedPublishers(list);
    await storageArea.set({
      [STORAGE_KEYS.initialized]: true,
      [STORAGE_KEYS.blockedPublishers]: publishers,
    });
    return publishers;
  }

  async function loadBlockedPublishers(storageArea) {
    const stored = await storageArea.get([
      STORAGE_KEYS.initialized,
      STORAGE_KEYS.blockedPublishers,
    ]);

    if (stored[STORAGE_KEYS.initialized] !== true) {
      return saveBlockedPublishers(storageArea, DEFAULT_BLOCKED_PUBLISHERS);
    }

    const rawPublishers = stored[STORAGE_KEYS.blockedPublishers];
    const publishers = sanitizeBlockedPublishers(rawPublishers);

    if (!arraysEqual(rawPublishers, publishers)) {
      await saveBlockedPublishers(storageArea, publishers);
    }

    return publishers;
  }

  async function savePublisherSettings(storageArea, settings) {
    const sanitized = sanitizePublisherSettings(settings);
    await storageArea.set({
      [STORAGE_KEYS.initialized]: true,
      [STORAGE_KEYS.blockedPublishers]: sanitized.blockedPublishers,
      [STORAGE_KEYS.preferredPublishers]: sanitized.preferredPublishers,
    });
    return sanitized;
  }

  async function loadPublisherSettings(storageArea) {
    const stored = await storageArea.get([
      STORAGE_KEYS.initialized,
      STORAGE_KEYS.blockedPublishers,
      STORAGE_KEYS.preferredPublishers,
    ]);

    if (stored[STORAGE_KEYS.initialized] !== true) {
      return savePublisherSettings(storageArea, {
        blockedPublishers: DEFAULT_BLOCKED_PUBLISHERS,
        preferredPublishers: [],
      });
    }

    const rawSettings = {
      blockedPublishers: stored[STORAGE_KEYS.blockedPublishers],
      preferredPublishers: stored[STORAGE_KEYS.preferredPublishers],
    };
    const settings = sanitizePublisherSettings(rawSettings);
    const needsRepair =
      !arraysEqual(
        rawSettings.blockedPublishers,
        settings.blockedPublishers,
      ) ||
      !arraysEqual(
        rawSettings.preferredPublishers,
        settings.preferredPublishers,
      );

    if (needsRepair) {
      await savePublisherSettings(storageArea, settings);
    }

    return settings;
  }

  function applyBlockedPublishers(root, list) {
    const blockedPublishers = new Set(sanitizeBlockedPublishers(list));
    const cards = root.querySelectorAll(CARD_SELECTOR);
    let hidden = 0;

    for (const card of cards) {
      const publisherElement = card.querySelector(PUBLISHER_SELECTOR);
      const publisher = normalizePublisherName(publisherElement?.textContent);
      const shouldHide = publisher !== "" && blockedPublishers.has(publisher);
      card.classList.toggle(HIDDEN_CLASS, shouldHide);

      if (shouldHide) {
        hidden += 1;
      }
    }

    return {
      total: cards.length,
      hidden,
      visible: cards.length - hidden,
    };
  }

  function applyPublisherSettings(root, value) {
    const settings = sanitizePublisherSettings(value);
    const blockedPublishers = new Set(settings.blockedPublishers);
    const preferredPublishers = new Set(settings.preferredPublishers);
    const cards = Array.from(root.querySelectorAll(CARD_SELECTOR));
    const records = cards.map((card) => {
      if (!originalOrderByCard.has(card)) {
        originalOrderByCard.set(card, nextOriginalOrder);
        nextOriginalOrder += 1;
      }

      const publisherElement = card.querySelector(PUBLISHER_SELECTOR);
      const publisher = normalizePublisherName(publisherElement?.textContent);
      const shouldHide = publisher !== "" && blockedPublishers.has(publisher);
      card.classList.toggle(HIDDEN_CLASS, shouldHide);

      return {
        card,
        publisher,
        preferred:
          publisher !== "" && preferredPublishers.has(publisher),
        hidden: shouldHide,
        originalOrder: originalOrderByCard.get(card),
      };
    });

    const desiredRecords = [...records].sort((left, right) => {
      if (left.preferred !== right.preferred) {
        return left.preferred ? -1 : 1;
      }

      if (left.preferred && right.preferred) {
        const publisherOrder = publisherCollator.compare(
          left.publisher,
          right.publisher,
        );
        if (publisherOrder !== 0) {
          return publisherOrder;
        }
      }

      return left.originalOrder - right.originalOrder;
    });
    const desiredCards = desiredRecords.map((record) => record.card);
    const reordered = desiredCards.some((card, index) => card !== cards[index]);

    if (reordered) {
      root.querySelector(CARD_LIST_SELECTOR)?.append(...desiredCards);
    }

    const hidden = records.filter((record) => record.hidden).length;
    return {
      total: cards.length,
      hidden,
      visible: cards.length - hidden,
      reordered,
    };
  }

  function getPaginationDelta(event) {
    if (
      !event ||
      event.repeat ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.metaKey ||
      event.target?.closest?.(INTERACTIVE_SELECTOR)
    ) {
      return 0;
    }

    if (event.key === "ArrowLeft") {
      return -1;
    }

    if (event.key === "ArrowRight") {
      return 1;
    }

    return 0;
  }

  function findAdjacentPageLink(root, delta) {
    if (delta !== -1 && delta !== 1) {
      return null;
    }

    const currentElement = root.querySelector(
      "#contentList_pageNavi li.on a",
    );
    const currentPage = Number(
      normalizePublisherName(currentElement?.textContent),
    );

    if (!Number.isInteger(currentPage) || currentPage < 1) {
      return null;
    }

    const targetPage = currentPage + delta;
    if (targetPage < 1) {
      return null;
    }

    return root.querySelector(
      `#contentList_pageNavi a[targetpage="${targetPage}"]`,
    );
  }

  function findAutoAdvanceLink(root, filterResult) {
    if (
      !filterResult ||
      filterResult.total <= 0 ||
      filterResult.visible !== 0
    ) {
      return null;
    }

    return findAdjacentPageLink(root, 1);
  }

  const api = {
    DEFAULT_BLOCKED_PUBLISHERS,
    STORAGE_KEYS,
    normalizePublisherName,
    sanitizeBlockedPublishers,
    addBlockedPublisher,
    removeBlockedPublisher,
    sanitizePublisherSettings,
    movePublisher,
    removePublisher,
    loadBlockedPublishers,
    saveBlockedPublishers,
    loadPublisherSettings,
    savePublisherSettings,
    applyBlockedPublishers,
    applyPublisherSettings,
    getPaginationDelta,
    findAdjacentPageLink,
    findAutoAdvanceLink,
  };

  globalScope.PublisherBlockerCore = api;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
