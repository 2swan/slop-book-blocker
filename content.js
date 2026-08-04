(function () {
  "use strict";

  const core = globalThis.PublisherBlockerCore;
  let publisherSettings = {
    blockedPublishers: [],
    preferredPublishers: [],
  };
  let storageRevision = 0;
  let settingsReady = false;
  let autoAdvancePending = false;

  function applyFilters() {
    const filterResult = core.applyPublisherSettings(
      document,
      publisherSettings,
    );

    if (autoAdvancePending) {
      return;
    }

    const nextLink = core.findAutoAdvanceLink(document, filterResult);
    if (!nextLink) {
      return;
    }

    autoAdvancePending = true;
    nextLink.click();
  }

  function observeBookList() {
    const observer = new MutationObserver((mutations) => {
      const hasAddedNodes = mutations.some(
        (mutation) => mutation.type === "childList" && mutation.addedNodes.length > 0,
      );

      if (hasAddedNodes) {
        applyFilters();
      }
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  function observeStorage() {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      const blockedChange =
        changes[core.STORAGE_KEYS.blockedPublishers];
      const preferredChange =
        changes[core.STORAGE_KEYS.preferredPublishers];

      if (
        areaName !== "local" ||
        (!blockedChange && !preferredChange)
      ) {
        return;
      }

      storageRevision += 1;
      if (!settingsReady) {
        return;
      }

      publisherSettings = core.sanitizePublisherSettings({
        blockedPublishers: blockedChange
          ? blockedChange.newValue
          : publisherSettings.blockedPublishers,
        preferredPublishers: preferredChange
          ? preferredChange.newValue
          : publisherSettings.preferredPublishers,
      });
      applyFilters();
    });
  }

  function observeKeyboard() {
    document.addEventListener("keydown", (event) => {
      const delta = core.getPaginationDelta(event);
      if (delta === 0) {
        return;
      }

      const link = core.findAdjacentPageLink(document, delta);
      if (!link) {
        return;
      }

      event.preventDefault();
      link.click();
    });
  }

  async function start() {
    observeStorage();
    observeKeyboard();
    let loadedSettings;

    while (true) {
      const revisionBeforeLoad = storageRevision;
      loadedSettings = await core.loadPublisherSettings(chrome.storage.local);
      if (storageRevision === revisionBeforeLoad) {
        break;
      }
    }

    publisherSettings = loadedSettings;
    settingsReady = true;
    applyFilters();
    observeBookList();
  }

  start().catch((error) => {
    console.error("[출판사 차단기] 시작하지 못했습니다.", error);
  });
})();
