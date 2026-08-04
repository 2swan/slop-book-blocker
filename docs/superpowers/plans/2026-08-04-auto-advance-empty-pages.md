# Empty-Page Auto-Advance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automatically move to the next results page when filtering leaves no visible books, continuing across consecutive empty pages and stopping when content appears or no next page exists.

**Architecture:** Add a testable `core.js` helper that decides whether an empty filtered result has a next-page link. Integrate it into `content.js` with a document-scoped pending flag so MutationObserver and storage events cannot click twice before navigation completes.

**Tech Stack:** Chrome Extension Manifest V3, browser DOM APIs, `chrome.storage.local`, Node.js built-in test runner.

## Global Constraints

- Auto-advance only when `total > 0` and `visible === 0`.
- Never advance while the list has not loaded (`total === 0`).
- Continue naturally across consecutive empty pages because each navigation starts a fresh content script.
- Stop when at least one book is visible or the next-page link does not exist.
- Click at most once per loaded document.
- Preserve keyboard pagination, full hiding, preferred-publisher ordering, storage format, and the single `storage` permission.
- Set the extension version to `1.2.0`.

---

### Task 1: Pure auto-advance decision

**Files:**
- Modify: `core.js:324-368`
- Test: `tests/core.test.js:476-515`

**Interfaces:**
- Consumes: `findAdjacentPageLink(root, 1)` and filter result `{ total: number, visible: number }`.
- Produces: `findAutoAdvanceLink(root, filterResult): Element | null`, exported from `PublisherBlockerCore`.

- [ ] **Step 1: Write failing core tests**

Append tests that cover the exact decision boundary:

```js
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
```

- [ ] **Step 2: Run the focused test and confirm RED**

Run:

```powershell
node --test tests/core.test.js
```

Expected: FAIL because `core.findAutoAdvanceLink` is not defined.

- [ ] **Step 3: Add the minimal helper and export**

Add after `findAdjacentPageLink`:

```js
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
```

Add `findAutoAdvanceLink` to the `api` object.

- [ ] **Step 4: Run core tests and confirm GREEN**

Run:

```powershell
node --test tests/core.test.js
```

Expected: all core tests pass.

- [ ] **Step 5: Commit the core decision**

```powershell
git add -- core.js tests/core.test.js
git commit -m "Add empty-page advance decision"
```

---

### Task 2: Content-script navigation and duplicate guard

**Files:**
- Modify: `content.js:5-14`
- Test: `tests/content.test.js:168-363`

**Interfaces:**
- Consumes: `core.applyPublisherSettings(document, publisherSettings)` and `core.findAutoAdvanceLink(document, filterResult)`.
- Produces: one `link.click()` per document when all loaded cards are hidden.

- [ ] **Step 1: Write a failing content integration test**

Append:

```js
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
```

- [ ] **Step 2: Run the focused test and confirm RED**

Run:

```powershell
node --test tests/content.test.js
```

Expected: FAIL because the next-page link has `clicked === 0`.

- [ ] **Step 3: Implement the document-scoped guard**

Add state beside the existing startup state:

```js
let autoAdvancePending = false;
```

Replace `applyFilters()` with:

```js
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
```

- [ ] **Step 4: Run the focused test and confirm GREEN**

Run:

```powershell
node --test tests/content.test.js
```

Expected: all content tests pass, including exactly one automatic click.

- [ ] **Step 5: Add negative integration coverage**

Append a test proving unloaded, partially visible, and last-page states do not navigate:

```js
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
```

- [ ] **Step 6: Run all tests and commit the integration**

Run:

```powershell
node --test tests/*.test.js
```

Expected: all tests pass with zero failures.

Commit:

```powershell
git add -- content.js tests/content.test.js
git commit -m "Auto-advance fully blocked pages"
```

---

### Task 3: Release metadata and documentation

**Files:**
- Modify: `manifest.json:4-5`
- Modify: `README.md:5-10,58-69,88-96`

**Interfaces:**
- Produces: user-visible version `1.2.0` and documented automatic navigation behavior.

- [ ] **Step 1: Update manifest metadata**

Set:

```json
"version": "1.2.0",
"description": "출판사별 도서 숨김·선호 상단 배치, 빈 페이지 자동 넘김과 방향키 이동을 제공합니다."
```

Keep the permissions array exactly:

```json
"permissions": [
  "storage"
]
```

- [ ] **Step 2: Document the behavior**

Add a feature bullet:

```markdown
- 차단 후 현재 페이지에 보이는 도서가 없으면 다음 페이지로 자동 이동합니다.
```

Add a section before keyboard pagination:

```markdown
## 빈 페이지 자동 이동

차단 적용 후 현재 페이지의 모든 도서가 숨겨지면 다음 페이지로 자동 이동합니다.
빈 페이지가 연속되면 보이는 도서가 나올 때까지 계속 이동합니다.

아직 도서 목록이 로드되지 않은 상태에서는 이동하지 않습니다. 마지막 페이지처럼
다음 페이지가 없으면 현재 페이지에 머뭅니다.
```

Update the automatic-test description to include empty-page navigation.

- [ ] **Step 3: Validate metadata and run the full suite**

Run:

```powershell
node --check core.js
node --check content.js
node --check popup.js
node --test tests/*.test.js
$manifest = Get-Content -Raw -Encoding utf8 manifest.json | ConvertFrom-Json
if ($manifest.version -ne "1.2.0") { throw "Unexpected version" }
if (($manifest.permissions.Count -ne 1) -or ($manifest.permissions[0] -ne "storage")) { throw "Unexpected permissions" }
```

Expected: syntax checks and tests pass; manifest validation exits without error.

- [ ] **Step 4: Commit release metadata**

```powershell
git add -- manifest.json README.md
git commit -m "Document empty-page auto-advance"
```

---

### Task 4: Deliverable sync, archive verification, and GitHub publication

**Files:**
- Update exact copies under: `outputs/publisher-blocker-extension/`
- Rebuild: `outputs/publisher-blocker-extension.zip`

**Interfaces:**
- Consumes: the committed runtime, README, and tests from the feature branch.
- Produces: an installable unpacked extension, matching ZIP, and published GitHub branch/PR or merged `main`.

- [ ] **Step 1: Copy the verified extension files to the deliverable folder**

Copy only these 11 files, preserving `tests/`:

```text
README.md
content.css
content.js
core.js
manifest.json
popup.css
popup.html
popup.js
tests/content.test.js
tests/core.test.js
tests/popup.test.js
```

Do not include `docs/` in the browser extension package.

- [ ] **Step 2: Rebuild the ZIP**

Delete only the existing exact file
`outputs/publisher-blocker-extension.zip`, then run `Compress-Archive` on
the contents of `outputs/publisher-blocker-extension` so `manifest.json`
is at the ZIP root.

- [ ] **Step 3: Verify deliverable integrity**

Run all tests from the deliverable folder, parse its manifest, verify
`manifest.json` is a root ZIP entry, and compare SHA-256 for all 11 source
files against their archived entries.

Expected:

```text
tests: 0 failures
manifest version: 1.2.0
permissions: storage
ZIP files: 11
manifest.json at ZIP root: true
source/archive hash mismatches: 0
```

- [ ] **Step 4: Review and publish**

Run:

```powershell
git status -sb
git log --oneline main..HEAD
git diff --stat main...HEAD
```

Request independent code review, fix any Critical or Important findings
with a failing regression test first, rerun the full verification, then
push `agent/auto-advance-empty-pages`. Create a draft PR against `main`
unless the user explicitly requests direct merge. Report the branch,
commit SHA, PR URL, test count, and installable ZIP location.
