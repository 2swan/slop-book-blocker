(function () {
  "use strict";

  const core = globalThis.PublisherBlockerCore;
  const status = document.getElementById("status");
  const sections = {
    blocked: {
      form: document.getElementById("blocked-form"),
      input: document.getElementById("blocked-input"),
      list: document.getElementById("blocked-list"),
      empty: document.getElementById("blocked-empty"),
      settingsKey: "blockedPublishers",
      noun: "차단",
    },
    preferred: {
      form: document.getElementById("preferred-form"),
      input: document.getElementById("preferred-input"),
      list: document.getElementById("preferred-list"),
      empty: document.getElementById("preferred-empty"),
      settingsKey: "preferredPublishers",
      noun: "선호 등록",
    },
  };
  let publisherSettings = {
    blockedPublishers: [],
    preferredPublishers: [],
  };
  let saveInProgress = false;

  function setStatus(message) {
    status.textContent = message;
  }

  function setControlsDisabled(disabled) {
    for (const section of Object.values(sections)) {
      section.input.disabled = disabled;
      for (const button of section.list.querySelectorAll(".delete-button")) {
        button.disabled = disabled;
      }
    }
  }

  async function persistSettings(nextSettings, successMessage, input) {
    if (saveInProgress) {
      return false;
    }

    const previousSettings = publisherSettings;
    let saved = false;
    saveInProgress = true;
    setControlsDisabled(true);

    try {
      publisherSettings = await core.savePublisherSettings(
        chrome.storage.local,
        nextSettings,
      );
      setStatus(successMessage);
      saved = true;
    } catch (error) {
      publisherSettings = previousSettings;
      console.error(
        "[출판사 설정] 출판사 목록을 저장하지 못했습니다.",
        error,
      );
      setStatus("저장하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      saveInProgress = false;
      render();
      setControlsDisabled(false);
      input.focus();
    }

    return saved;
  }

  function renderSection(target) {
    const section = sections[target];
    const publishers = publisherSettings[section.settingsKey];
    section.list.replaceChildren();
    section.empty.hidden = publishers.length > 0;

    for (const publisher of publishers) {
      const item = document.createElement("li");
      item.className = "publisher-item";

      const name = document.createElement("span");
      name.className = "publisher-name";
      name.textContent = publisher;

      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "delete-button";
      deleteButton.textContent = "삭제";
      deleteButton.ariaLabel = `${publisher} ${section.noun} 해제`;
      deleteButton.addEventListener("click", () => {
        if (saveInProgress) {
          return false;
        }

        const nextSettings = core.removePublisher(
          publisherSettings,
          publisher,
          target,
        );
        return persistSettings(
          nextSettings,
          `${publisher} ${section.noun}을 해제했습니다.`,
          section.input,
        );
      });

      item.append(name, deleteButton);
      section.list.append(item);
    }
  }

  function render() {
    renderSection("blocked");
    renderSection("preferred");
  }

  async function handleSubmit(event, target) {
    event.preventDefault();
    if (saveInProgress) {
      return;
    }

    const section = sections[target];
    const publisher = core.normalizePublisherName(section.input.value);

    if (!publisher) {
      setStatus("출판사명을 입력해 주세요.");
      section.input.focus();
      return;
    }

    if (publisherSettings[section.settingsKey].includes(publisher)) {
      setStatus(`이미 ${section.noun} 중인 출판사입니다.`);
      section.input.focus();
      return;
    }

    const nextSettings = core.movePublisher(
      publisherSettings,
      publisher,
      target,
    );
    const saved = await persistSettings(
      nextSettings,
      `${publisher} ${section.noun}을 추가했습니다.`,
      section.input,
    );

    if (saved) {
      section.input.value = "";
    }
  }

  function bindSection(target) {
    sections[target].form.addEventListener("submit", (event) => {
      return handleSubmit(event, target).catch((error) => {
        console.error(
          "[출판사 설정] 출판사 목록을 저장하지 못했습니다.",
          error,
        );
        setStatus("저장하지 못했습니다. 다시 시도해 주세요.");
      });
    });
  }

  async function start() {
    publisherSettings = await core.loadPublisherSettings(chrome.storage.local);
    render();
  }

  bindSection("blocked");
  bindSection("preferred");
  start().catch((error) => {
    console.error("[출판사 설정] 출판사 목록을 불러오지 못했습니다.", error);
    setStatus("출판사 목록을 불러오지 못했습니다.");
  });
})();
