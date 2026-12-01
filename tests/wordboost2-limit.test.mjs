import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const SCRIPT_PATH = path.resolve(
  import.meta.dirname,
  "../scripts/pages/profile/wordboost2.js"
);
const SCRIPT_CODE = fs.readFileSync(SCRIPT_PATH, "utf8");

function makeWords(count, prefix = "terme") {
  return Array.from({ length: count }, (_, i) => `${prefix}${String(i + 1).padStart(3, "0")}`);
}

function createHarness({ edition, limit } = {}) {
  const apiCalls = [];
  const toasts = [];
  const docListeners = {};
  const storage = new Map();

  class FakeOption {
    constructor(text = "", value = "", _defaultSelected = false, selected = false) {
      this.textContent = text;
      this.value = value;
      this.selected = selected;
      this.disabled = false;
    }
  }

  class FakeElement {
    constructor(tagName = "div") {
      this.tagName = tagName.toUpperCase();
      this.id = "";
      this.className = "";
      this.style = {};
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = {};
      this.value = "";
      this.disabled = false;
      this.readOnly = false;
      this.checked = false;
      this.options = [];
      this._textContent = "";
      this._innerHTML = "";
    }
    get textContent() {
      if (this._textContent) return this._textContent;
      return this.children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this._textContent = String(v ?? "");
      this.children = [];
    }
    get innerHTML() {
      return this._innerHTML;
    }
    set innerHTML(v) {
      this._innerHTML = String(v ?? "");
      if (v === "") {
        this.children = [];
        this.options = [];
      }
    }
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (!this.parentNode) return;
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
    add(opt) {
      this.options.push(opt);
      this.appendChild(opt);
      if (opt.selected || this.options.length === 1) {
        this.value = opt.value;
      }
    }
    cloneNode() {
      const clone = new FakeElement(this.tagName);
      clone.className = this.className;
      const slot = new FakeElement("span");
      slot.className = "mots_cles_raw";
      clone.appendChild(slot);
      return clone;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    removeAttribute(k) {
      this.attributes.delete(k);
    }
    focus() {}
    click() {}
    addEventListener(ev, fn) {
      if (!this.listeners[ev]) this.listeners[ev] = [];
      this.listeners[ev].push(fn);
    }
    async dispatch(ev, eventObj = {}) {
      for (const fn of this.listeners[ev] || []) {
        await fn({ preventDefault() {}, target: this, ...eventObj });
      }
    }
    closest(sel) {
      if (sel.startsWith(".") && this.className.split(/\s+/).includes(sel.slice(1))) return this;
      return this.parentNode ? this.parentNode.closest(sel) : null;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children || []) {
          if (matches(c, sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
  }

  function matches(el, sel) {
    if (sel.startsWith("#")) return el.id === sel.slice(1);
    if (sel.startsWith(".")) return el.className.split(/\s+/).includes(sel.slice(1));
    const attrMatch = /^\[name="([^"]+)"\]$/.exec(sel);
    if (attrMatch) return el.attributes.get("name") === attrMatch[1];
    return false;
  }

  const byId = new Map();
  const byClass = new Map();
  const allElements = [];

  function reg(el, id, cls, extraAttr) {
    if (id) {
      el.id = id;
      byId.set(id, el);
    }
    if (cls) {
      el.className = cls;
      for (const c of cls.split(/\s+/)) {
        if (!byClass.has(c)) byClass.set(c, []);
        byClass.get(c).push(el);
      }
    }
    if (extraAttr) {
      for (const [k, v] of Object.entries(extraAttr)) el.setAttribute(k, v);
    }
    allElements.push(el);
    return el;
  }

  const body = new FakeElement("body");
  const originalAppend = body.appendChild.bind(body);
  body.appendChild = (el) => {
    const text = el.textContent;
    if (el.tagName === "DIV" && text) toasts.push(text);
    return originalAppend(el);
  };

  reg(new FakeElement("select"), "wb2-select");
  reg(new FakeElement("button"), "wb2-default");
  reg(new FakeElement("button"), "wb2-new");
  reg(new FakeElement("button"), "wb2-delete");
  const $name = reg(new FakeElement("input"), "wb2-name-edit");
  reg(new FakeElement("div"), "status-ready");
  reg(new FakeElement("div"), "status-pending");
  reg(new FakeElement("div"), "status-error");
  const $inp = reg(new FakeElement("input"), null, "chip-input");
  const $btnAdd = reg(new FakeElement("button"), "add-chip");
  const $chips = reg(new FakeElement("div"), null, "chips-container");
  reg(new FakeElement("div"), null, "chip-template");
  const $count = reg(new FakeElement("span"), "wb-count");
  const $save = reg(new FakeElement("button"), "save-wordboost");
  const $bulkTextarea = reg(new FakeElement("textarea"), "wb2-bulk-textarea");
  const $bulkBtn = reg(new FakeElement("button"), "wb2-bulk-apply");
  reg(new FakeElement("input"), "wb2-bulk-replace");
  reg(new FakeElement("div"), "wb2-bulk-panel");
  reg(new FakeElement("button"), "wb2-upload-btn");
  reg(new FakeElement("input"), "wb2-file-input");
  reg(new FakeElement("div"), "wb2-upload-msg");
  const emailEl = reg(new FakeElement("input"), null, null, { name: "memberEmail" });
  emailEl.value = "bauerwebpro@gmail.com";

  const documentObj = {
    body,
    createElement: (tag) => new FakeElement(tag),
    createTextNode: (txt) => {
      const t = new FakeElement("#text");
      t.textContent = txt;
      return t;
    },
    querySelector: (sel) => {
      if (sel.startsWith("#")) return byId.get(sel.slice(1)) || null;
      if (sel.startsWith(".")) return (byClass.get(sel.slice(1)) || [])[0] || null;
      const m = /^\[name="([^"]+)"\]$/.exec(sel);
      if (m) return allElements.find((e) => e.attributes.get("name") === m[1]) || null;
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel.startsWith("#")) {
        const one = byId.get(sel.slice(1));
        return one ? [one] : [];
      }
      if (sel.startsWith(".")) return byClass.get(sel.slice(1)) || [];
      return [];
    },
    addEventListener: (ev, fn) => {
      if (!docListeners[ev]) docListeners[ev] = [];
      docListeners[ev].push(fn);
    },
  };

  const windowObj = {
    globalToken: "tok_test_123",
  };
  if (edition !== undefined) windowObj.AGILO_WORDBOOST_EDITION = edition;
  if (limit !== undefined) windowObj.AGILO_WORDBOOST_LIMIT = limit;

  const fetchMock = async (url, opts = {}) => {
    const route = url.split("/").pop();
    const params = Object.fromEntries(new URLSearchParams(opts.body || ""));
    apiCalls.push({ route, params });

    let payload = { status: "OK" };
    if (route === "getWordBoostInfo2") {
      payload = { status: "OK", defaultBoostId: 0, boostNamesDTOList: [] };
    } else if (route === "setWordBoost2") {
      payload = { status: "OK", boostId: 77 };
    } else if (route === "getStatusWordBoost2") {
      payload = { status: "OK", wordboostStatus: "READY" };
    } else if (route === "getWordBoost2") {
      const saved = JSON.parse(
        apiCalls.findLast((c) => c.route === "setWordBoost2")?.params.wordBoost || '{"wordBoost":[]}'
      );
      payload = { status: "OK", wordBoost: saved.wordBoost };
    }
    return { text: async () => JSON.stringify(payload) };
  };

  const context = vm.createContext({
    window: windowObj,
    document: documentObj,
    Option: FakeOption,
    URLSearchParams,
    FileReader: function () {},
    confirm: () => true,
    requestAnimationFrame: (fn) => fn(),
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    fetch: fetchMock,
    console,
    setTimeout: (fn, ms) => {
      if (ms >= 2000) return 0; // skip toast fade-out / long polls
      return setTimeout(fn, 0);
    },
    clearTimeout,
    Date,
    Math,
    Number,
    String,
    Array,
    Map,
    Set,
    RegExp,
    JSON,
    Promise,
    Error,
  });

  vm.runInContext(SCRIPT_CODE, context, { filename: "wordboost2.js" });

  return {
    async boot() {
      for (const fn of docListeners.DOMContentLoaded || []) {
        await fn();
      }
    },
    $name,
    $inp,
    $btnAdd,
    $chips,
    $count,
    $save,
    $bulkTextarea,
    $bulkBtn,
    apiCalls,
    toasts,
    async addSingleWord(word) {
      $inp.value = word;
      await $btnAdd.dispatch("click");
    },
    async bulkImport(words) {
      $bulkTextarea.value = words.join("\n");
      await $bulkBtn.dispatch("click");
    },
    async saveTheme(name) {
      $name.value = name;
      await $name.dispatch("input");
      await $save.dispatch("click");
    },
  };
}

test("ent default allows 200 then 300 words, blocks 301st word, and saves all 300 words", async () => {
  const h = await createHarness({ edition: "ent" });
  await h.boot();

  assert.equal(h.$count.textContent, "0 / 300");

  await h.bulkImport(makeWords(200));
  assert.equal(h.$count.textContent, "200 / 300");
  assert.equal(h.$chips.children.length, 200);
  assert.equal(h.$btnAdd.disabled, false);

  await h.bulkImport(makeWords(100, "extra"));
  assert.equal(h.$count.textContent, "300 / 300");
  assert.equal(h.$chips.children.length, 300);
  assert.equal(h.$btnAdd.disabled, true);
  assert.equal(h.$inp.disabled, true);

  await h.addSingleWord("MotTroisCentUn");
  assert.equal(h.$count.textContent, "300 / 300");
  assert.equal(h.$chips.children.length, 300);
  assert.ok(
    h.toasts.some((t) => /Limite atteinte \(300 termes maximum\)/i.test(t)),
    `Expected explicit 300 limit toast, got: ${JSON.stringify(h.toasts)}`
  );

  await h.saveTheme("Atelier Client X");
  const saveCall = h.apiCalls.find((c) => c.route === "setWordBoost2");
  assert.ok(saveCall, "setWordBoost2 should be called");
  const sent = JSON.parse(saveCall.params.wordBoost).wordBoost;
  assert.equal(sent.length, 300);
});

test("business edition defaults to 300 and blocks 301st word", async () => {
  const h = await createHarness({ edition: "business" });
  await h.boot();

  assert.equal(h.$count.textContent, "0 / 300");
  await h.bulkImport(makeWords(305));
  assert.equal(h.$count.textContent, "300 / 300");
  assert.ok(h.toasts.some((t) => /limite 300 atteinte/i.test(t)));
});

test("pro edition keeps 40-word limit and blocks 41st word", async () => {
  const h = await createHarness({ edition: "pro" });
  await h.boot();

  assert.equal(h.$count.textContent, "0 / 40");
  await h.bulkImport(makeWords(41));
  assert.equal(h.$count.textContent, "40 / 40");
  assert.equal(h.$btnAdd.disabled, true);
  assert.ok(h.toasts.some((t) => /limite 40 atteinte/i.test(t)));
});

test("free edition keeps 0-word limit and blocks adding words", async () => {
  const h = await createHarness({ edition: "free" });
  await h.boot();

  assert.equal(h.$count.textContent, "0 / 0");
  assert.equal(h.$btnAdd.disabled, true);
  await h.addSingleWord("Interdit");
  assert.equal(h.$chips.children.length, 0);
  assert.ok(h.toasts.some((t) => /offre ne permet pas/i.test(t)));
});

test("single word longer than 100 chars is still rejected in ent", async () => {
  const h = await createHarness({ edition: "ent" });
  await h.boot();

  await h.addSingleWord("a".repeat(101));
  assert.equal(h.$count.textContent, "0 / 300");
  assert.ok(h.toasts.some((t) => /100 caractères maximum/i.test(t)));
});

test("explicit AGILO_WORDBOOST_LIMIT overrides edition fallback", async () => {
  const h = await createHarness({ edition: "ent", limit: 40 });
  await h.boot();

  assert.equal(h.$count.textContent, "0 / 40");
  await h.bulkImport(makeWords(45));
  assert.equal(h.$count.textContent, "40 / 40");
});
