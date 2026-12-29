/* Storage Console – UI. Plain DOM; user data only ever goes into text nodes. */
"use strict";

const STORAGE_CONSOLE_VERSION = "0.10.0";

/* ---------------- tiny DOM helpers ---------------- */

function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
        if (v === null || v === undefined || v === false) continue;
        if (k === "class") el.className = v;
        else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k === "value") el.value = v;
        else if (k === "checked" || k === "disabled" || k === "readOnly") el[k] = !!v;
        else if (k === "style") el.style.cssText = v;  // CSSOM, which Cockpit's security policy allows; a style attribute is blocked
        else el.setAttribute(k, v === true ? "" : v);
    }
    add(el, kids);
    return el;
}
function add(el, kids) {
    for (const k of kids.flat(Infinity)) {
        if (k === null || k === undefined || k === false) continue;
        el.append(k instanceof Node ? k : document.createTextNode(String(k)));
    }
}

const ICONS = {
    log: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h7M9 16h7"/>',
    logo: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h6M9 11h6"/><circle cx="12" cy="16.5" r="1.2"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c2.2.6 3.5 2.4 3.5 5.2"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    smb: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    nfs: '<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/><path d="M7 7.5h.01M7 16.5h.01"/>',
    power: '<path d="M12 3v8"/><path d="M6.3 6.3a8 8 0 1 0 11.4 0"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
    warn: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
    disk: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 13h18"/><circle cx="17" cy="16" r="1"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    tree: '<rect x="3" y="3" width="7" height="5" rx="1"/><rect x="14" y="10" width="7" height="5" rx="1"/><rect x="14" y="17" width="7" height="4" rx="1"/><path d="M6.5 8v11h7.5M6.5 12.5h7.5"/>',
    pc: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 16v4"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z"/>',
    domain: '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M6 16v-4h12v4"/>',
};
function icon(name) {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("class", "ic");
    s.setAttribute("aria-hidden", "true");
    s.innerHTML = ICONS[name]; // constant strings only
    return s;
}
const btn = (label, onclick, { kind = "", ic, disabled } = {}) =>
    h("button", { class: `btn ${kind}`, onclick, disabled, type: "button" }, ic && icon(ic), label);
const iconBtn = (ic, title, onclick, kind = "") =>
    h("button", { class: `btn iconbtn ${kind}`, title, "aria-label": title, onclick, type: "button" }, icon(ic));
const badge = (text, kind = "") => h("span", { class: `badge ${kind}` }, text);

function field(label, ...ctl) {
    return [h("label", { class: "lbl" }, label), h("div", { class: "ctl" }, ...ctl)];
}
const helpText = t => h("div", { class: "help" }, t);
function textIn(obj, key, attrs = {}) {
    return h("input", { type: "text", value: obj[key] ?? "", oninput: e => { obj[key] = e.target.value; attrs.onedit?.(e) }, ...attrs, onedit: null });
}
function textareaIn(obj, key, attrs = {}) {
    return h("textarea", { rows: 4, value: obj[key] ?? "", oninput: e => { obj[key] = e.target.value }, ...attrs });
}
function checkIn(obj, key, label, onchange) {
    return h("label", { class: "check" },
        h("input", { type: "checkbox", checked: obj[key], onchange: e => { obj[key] = e.target.checked; onchange?.() } }), label);
}
function selectIn(obj, key, options, onchange) {
    return h("select", { onchange: e => { obj[key] = e.target.value; onchange?.() } },
        options.map(([v, l]) => h("option", { value: v, selected: obj[key] === v ? "" : null }, l)));
}
function switchIn(checked, onchange, disabled) {
    return h("label", { class: "switch" },
        h("input", { type: "checkbox", checked, disabled, onchange: e => onchange(e.target.checked) }), h("span"));
}

const toast = (msg, bad = false) => Kit.toast(msg, bad);

/* ---------------- modal ---------------- */

const modalStack = []; // so Escape only closes the topmost dialog

function openModal({ title, size = "", tabs, render, saveLabel = "Save", kind = "primary", onSave }) {
    let tab = tabs ? tabs[0].id : null;
    const err = h("div", { class: "err", role: "alert" });
    const body = h("div", { class: "modal-body" });
    const tabbar = tabs ? h("div", { class: "tabs", role: "tablist" }) : null;
    const saveBtn = saveLabel ? h("button", { class: `btn ${kind}`, type: "button", onclick: save }, saveLabel) : null;
    const esc = e => { if (e.key === "Escape" && modalStack[modalStack.length - 1] === ov) close() };
    const ov = h("div", { class: "overlay" },
        h("div", { class: `modal ${size}`, role: "dialog", "aria-label": title },
            h("div", { class: "modal-head" }, title, h("span", { class: "spacer" }), iconBtn("close", "Close", () => close())),
            tabbar, body,
            h("div", { class: "modal-foot" }, err, btn(saveLabel ? "Cancel" : "Close", () => close()), saveBtn)));
    let closed = false;
    function close() {
        if (closed) return;
        closed = true;
        ov.remove(); document.removeEventListener("keydown", esc);
        const i = modalStack.indexOf(ov); if (i >= 0) modalStack.splice(i, 1);
    }
    function draw() {
        if (closed) return;
        if (tabbar) tabbar.replaceChildren(...tabs.filter(t => !t.hidden).map(t =>
            h("button", { class: t.id === tab ? "on" : "", type: "button", onclick: () => { tab = t.id; draw() } }, t.label)));
        const content = tabs ? tabs.find(t => t.id === tab).render(draw) : render(draw);
        body.replaceChildren(...[content].flat());
    }
    async function save() {
        err.textContent = "";
        saveBtn.disabled = true;
        try { await onSave(); close() } catch (e) { err.textContent = e.message; console.error(e) } finally { saveBtn.disabled = false }
    }
    document.body.append(ov);
    modalStack.push(ov);
    document.addEventListener("keydown", esc);
    draw();
    ov.querySelector(".modal-body input:not([readonly]), .modal-body select")?.focus();
    return { draw, close };
}

function confirmModal(title, message, label, action, extra) {
    openModal({ title, size: "small", saveLabel: label, kind: "danger solid", render: () => [h("p", {}, message), extra || null], onSave: action });
}

/* ---------------- state ---------------- */

const S = {
    page: "overview", self: null, admin: null, busy: {}, changes: null,
    ids: null, shares: null, nfs: null, services: null, bindings: null, health: null, mounts: null, deps: null, err: {},
    updateSchedule: null,
    smbProtocol: null,
    quotas: null,
    chassis: null,
    chassisSelection: null,
    sel: { users: new Set(), groups: new Set(), shares: new Set() },
    q: { users: "", groups: "", shares: "", ous: "", computers: "", dns: "" },
    accountType: "all",
    directory: null,
    directoryHealth: null,
    userSort: { key: "name", direction: "asc" },
    shareSort: { key: "name", direction: "asc" },
    sizes: {}, // path -> { state: "pending"|"ok"|"err", bytes, partial, err, vol }
    installing: new Set(), // package names being installed
    nfsSwitching: null, // "kernel" | "ganesha" while switching
};

async function load(...what) {
    if (!what.length) {
        what = ["ids", "shares", "nfs", "services", "bindings", "health", "chassis", "mounts", "deps"];
        if (S.page === "smb" && S.admin === true) what.push("smbProtocol");
    }
    const fns = { ids: NAS.loadIdentities, shares: NAS.loadShares, nfs: NAS.loadNfs, services: NAS.loadServices, bindings: NAS.loadBindings, health: NAS.loadHostHealth, chassis: NAS.loadChassis, mounts: NAS.loadDataMounts, deps: NAS.loadDependencies, updateSchedule: NAS.updateScheduleStatus, smbProtocol: NAS.loadSmbProtocol };
    await Promise.all(what.map(async k => {
        try { S[k] = await fns[k](); delete S.err[k] } catch (e) { S.err[k] = e.message; S[k] = S[k] || null }
    }));
    if (what.includes("shares") || what.includes("quotas")) await loadShareQuotas();
    if (what.includes("ids") && ["overview", "users", "groups", "settings", ...DIRECTORY_PAGES].includes(S.page)) {
        await Promise.all([loadDirectory(), S.page === "overview" ? loadDirectoryHealth() : null]);
    }
    render();
}

const DIRECTORY_PAGES = ["domain", "ous", "computers", "dns", "policies"];

/* ZFS quotas of the shared folders, once the shares are known. Reading them needs the root helper. */
async function loadShareQuotas() {
    delete S.err.quotas;
    if (S.admin !== true || !S.shares) { S.quotas = null; return }
    try { S.quotas = await NAS.loadQuotas(S.shares.shares.map(s => s.path).filter(Boolean)) }
    catch (e) { S.quotas = null; S.err.quotas = e.message }
}

async function loadDirectoryHealth() {
    if (S.admin !== true) {
        S.directoryHealth = null;
        delete S.err.directoryHealth;
        return;
    }
    try {
        const health = await NAS.directorySetup("health");
        if (S.admin === true) {
            S.directoryHealth = health;
            delete S.err.directoryHealth;
        }
    } catch (e) {
        if (S.admin === true) {
            S.directoryHealth = null;
            S.err.directoryHealth = e.message;
        }
    }
}

async function loadDirectory() {
    const admin = S.admin;
    delete S.err.directory;
    if (!S.ids?.dc || admin !== true) {
        S.directory = null;
        return;
    }
    try {
        const result = await NAS.directory("list");
        if (S.admin === true) S.directory = result;
    } catch (e) {
        if (S.admin === true) {
            S.directory = null;
            S.err.directory = e.message;
        }
    }
}

/* Folder sizes: measured only on request (toolbar button or per-row link),
   two at a time, cached per path until recalculated. */
let measuring = 0;
const sizeQueue = [];
function measureSizes(paths) {
    for (const p of paths) {
        if (!p || S.sizes[p]?.state === "pending") continue;
        S.sizes[p] = { state: "pending" };
        sizeQueue.push(p);
    }
    if (S.page === "shares") render();
    pumpSizes();
}
function pumpSizes() {
    while (measuring < 2 && sizeQueue.length) measureOne(sizeQueue.shift());
}
async function measureOne(path) {
    measuring++;
    const z = S.sizes[path] = { state: "pending" };
    const [size, vol] = await Promise.allSettled([NAS.folderSize(path, S.admin === true), NAS.volumeOf(path)]);
    if (size.status === "fulfilled") Object.assign(z, size.value, { state: "ok" });
    else Object.assign(z, { state: "err", err: size.reason.message });
    if (vol.status === "fulfilled") z.vol = vol.value;
    measuring--;
    if (S.page === "shares") render();
    pumpSizes();
}

function fmtBytes(b) {
    if (!Number.isFinite(b)) return "—";
    const units = ["B", "KB", "MB", "GB", "TB", "PB"];
    let i = 0;
    while (b >= 1024 && i < units.length - 1) { b /= 1024; i++ }
    return `${i === 0 || b >= 100 ? Math.round(b) : b.toFixed(1)} ${units[i]}`;
}

function sizeCell(s) {
    const z = S.sizes[s.path];
    if (!s.path) return h("td", { class: "muted" }, "—");
    if (!z) return h("td", { class: "size" }, h("button", { class: "linkbtn", type: "button", onclick: () => measureSizes([s.path]) }, "Calculate"));
    if (z.state === "pending") return h("td", { class: "muted" }, "Calculating…");
    const kids = [z.state === "err"
        ? h("div", { class: "muted", title: z.err }, "Unknown")
        : h("div", { class: "name", title: z.partial ? "Some files couldn't be read, so the real size may be larger." : null },
            fmtBytes(z.bytes), z.partial ? "+" : "")];
    const v = z.vol;
    if (v && v.size) {
        const pct = Math.min(100, Math.round(v.used / v.size * 100));
        const fill = h("span", { class: pct >= 90 ? "hi" : pct >= 75 ? "mid" : "" });
        fill.style.width = `${pct}%`; // CSSOM, allowed under Cockpit's CSP (style attributes are not)
        kids.push(h("div", { class: "bar", title: `Volume ${v.mount} (${v.source}): ${fmtBytes(v.used)} used of ${fmtBytes(v.size)} (${pct}%)` }, fill),
            h("div", { class: "sub" }, `${fmtBytes(v.avail)} free on ${v.mount}`));
    }
    return h("td", { class: "size" }, kids);
}

async function act(fn, ok, ...reload) {
    try { await fn(); if (ok) toast(ok) } catch (e) { toast(e.message, true) }
    await load(...reload);
}

/* ---------------- shell ---------------- */

const NAV = [
    ["", [["overview", "Overview", "grid"]]],
    ["Privilege", [["users", "Users", "user"], ["groups", "User Groups", "users"], ["shares", "Shared Folders", "folder"]]],
    ["Active Directory", [["domain", "Domain", "domain"], ["ous", "Org Units", "tree"], ["computers", "Computers", "pc"], ["dns", "DNS", "globe"], ["policies", "Policies", "shield"]]],
    ["File Services", [["smb", "Win/Mac (SMB)", "smb"], ["nfs", "NFS", "nfs"], ["services", "Service Status", "power"], ["health", "Storage Health", "disk"]]],
    ["System", [["logs", "Logs", "log"], ["settings", "Settings", "gear"]]],
];
/* The Active Directory section shows only on a domain controller. */
const navSections = () => NAV.filter(([sec]) => sec !== "Active Directory" || S.ids?.dc);

function counts() {
    return {
        users: S.ids && S.ids.users.length + (S.directory?.users.length ?? 0),
        groups: S.ids && S.ids.groups.length + (S.directory?.groups.length ?? 0),
        shares: S.shares?.shares.length, nfs: S.nfs?.exports.length,
        ous: S.directory?.ous.length, computers: S.directory?.computers.length,
    };
}

function render() {
    const active = document.activeElement;
    const fk = active?.dataset?.fk, pos = active?.selectionStart;
    const c = counts();
    const adminChip = S.admin === false
        ? h("span", { class: "chip warn", title: "Turn on administrative access in Cockpit's top bar" }, icon("lock"), "Limited access")
        : S.admin ? h("span", { class: "chip" }, icon("shield"), "Administrator") : null;

    const app = document.getElementById("app");
    app.replaceChildren(
        h("header", { class: "topbar" },
            h("div", { class: "brand", title: `Storage Console ${STORAGE_CONSOLE_VERSION}` }, h("span", { class: "logo" }, icon("logo")), "Storage Console",
                h("span", { class: "sub" }, `v${STORAGE_CONSOLE_VERSION}`), typeof PluginUpdate === "undefined" || S.admin !== true ? null : PluginUpdate.badge({ name: "Storage Console", repo: "rzv1dk/cockpit-storage-console", installer: "storage-console", version: STORAGE_CONSOLE_VERSION, versionFile: "VERSION" })),
            h("span", { class: "spacer" }), adminChip,
            iconBtn("refresh", "Reload", () => load())),
        S.admin === false ? h("div", { class: "main locked-main" }, Kit.lockScreen("Storage Console", "manages this server's accounts, passwords and shared folders"))
        : h("div", { class: "main" },
            h("nav", { class: "sidebar" }, navSections().map(([sec, items]) => [
                sec ? h("div", { class: "sec" }, sec) : null,
                items.map(([id, label, ic]) => h("a", {
                    class: S.page === id ? "active" : "", href: `#/${id}`,
                    onclick: e => { e.preventDefault(); cockpit.location.go([id]) },
                }, icon(ic), h("span", {}, label), c[id] !== undefined ? h("span", { class: "count" }, c[id]) : null)),
            ])),
            h("main", { class: "content" }, (PAGES[S.page] || PAGES.overview)())));

    if (fk) {
        const el = document.querySelector(`[data-fk="${fk}"]`);
        if (el) { el.focus(); if (pos !== undefined && pos !== null) el.setSelectionRange(pos, pos) }
    }
}

function pageHead(title, desc, ...right) {
    return h("div", { class: "page-head" }, h("div", {}, h("h1", {}, title), desc ? h("p", {}, desc) : null),
        h("span", { class: "spacer" }), ...right);
}
function adminBanner() {
    if (S.admin !== false) return null;
    return h("div", { class: "banner warn" }, icon("lock"), h("div", { class: "txt" },
        h("b", {}, "Limited access. "), "Click ", h("b", {}, "Limited access"), " in Cockpit's top bar and enter your password to make changes."));
}
function errBanner(key) {
    return S.err[key] ? h("div", { class: "banner bad" }, icon("warn"), h("div", { class: "txt" }, S.err[key])) : null;
}
const loading = () => h("div", { class: "loading" }, "Loading…");
function searchBox(key, placeholder) {
    return h("div", { class: "search" }, icon("search"),
        h("input", { type: "search", placeholder, value: S.q[key], "data-fk": `q-${key}`, oninput: e => { S.q[key] = e.target.value; render() } }));
}
function selHeader(key, rows) {
    const all = rows.length > 0 && rows.every(r => S.sel[key].has(r));
    return h("th", { class: "chk" }, h("input", {
        type: "checkbox", checked: all, "aria-label": "Select all",
        onchange: e => { rows.forEach(r => e.target.checked ? S.sel[key].add(r) : S.sel[key].delete(r)); render() },
    }));
}
function selCell(key, id, disabled) {
    return h("td", { class: "chk" }, h("input", {
        type: "checkbox", checked: S.sel[key].has(id), disabled, "aria-label": `Select ${id}`,
        onchange: e => { e.target.checked ? S.sel[key].add(id) : S.sel[key].delete(id); render() },
    }));
}
const matches = (q, ...fields) => !q || fields.some(f => (f || "").toLowerCase().includes(q.toLowerCase()));
const groupLabel = g => g === "sudo" ? "administrators" : g;
