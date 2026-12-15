/* Storage Console – UI. Plain DOM; user data only ever goes into text nodes. */
"use strict";

const STORAGE_CONSOLE_VERSION = "0.6.0";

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
    chassis: null,
    chassisSelection: null,
    sel: { users: new Set(), groups: new Set(), shares: new Set() },
    q: { users: "", groups: "", shares: "" },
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
    render();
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
    ["File Services", [["smb", "Win/Mac (SMB)", "smb"], ["nfs", "NFS", "nfs"], ["services", "Service Status", "power"], ["health", "Storage Health", "disk"]]],
    ["System", [["logs", "Logs", "log"], ["settings", "Settings", "gear"]]],
];

function counts() {
    return {
        users: S.ids?.users.length, groups: S.ids?.groups.length,
        shares: S.shares?.shares.length, nfs: S.nfs?.exports.length,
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
                h("span", { class: "sub" }, `v${STORAGE_CONSOLE_VERSION}`)),
            h("span", { class: "spacer" }), adminChip,
            iconBtn("refresh", "Reload", () => load())),
        S.admin === false ? h("div", { class: "main locked-main" }, Kit.lockScreen("Storage Console", "manages this server's accounts, passwords and shared folders"))
        : h("div", { class: "main" },
            h("nav", { class: "sidebar" }, NAV.map(([sec, items]) => [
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

/* ---------------- pages ---------------- */

const PAGES = {};

/* Updates are installed from Settings' Plugins page, the one place for every plugin. A schedule
   set up with the earlier updater keeps running until it's turned off here. */
function turnOffOldSchedule(schedule) {
    confirmModal("Turn off automatic updates",
        "Stop the earlier automatic updater? Storage Console is then updated only from Settings' Plugins page, together with the other plugins.",
        "Turn off", async () => {
            await NAS.saveUpdateSchedule(schedule.user || S.self, { ...schedule, enabled: false });
            await load("updateSchedule");
            toast("Automatic updates turned off.");
        });
}
function updatesPanel() {
    const schedule = S.updateSchedule?.schedule;
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("info"), "About"),
        h("div", { class: "panel-body" },
            h("p", {}, `Storage Console ${STORAGE_CONSOLE_VERSION}`),
            h("p", { class: "muted" }, "Settings: /etc/cockpit-storage-console · Change records: /var/log/cockpit-storage-console · Root helper: /usr/local/sbin/cockpit-storage-console-runner"),
            h("p", {}, "Install, update and remove Storage Console in ",
                h("a", { href: "#", onclick: e => { e.preventDefault(); cockpit.jump("/cockpit-updates/plugins") } }, "Updates → Plugins"),
                ", together with the other plugins, or with Update now on the Overview."),
            schedule?.enabled ? h("div", { class: "banner warn" }, icon("warn"), h("div", { class: "txt" },
                h("b", {}, "The earlier automatic updater is still on. "),
                `It installs new releases ${schedule.frequency === "weekly" ? `weekly on ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][schedule.weekday]}`
                    : schedule.frequency === "monthly" ? `monthly on day ${schedule.day}` : "daily"} at ${schedule.time}. `,
                "Turn it off so updates come only from Settings.",
                h("div", { class: "row mt" }, btn("Turn off", () => turnOffOldSchedule(schedule),
                    { kind: "primary", disabled: S.admin !== true })))) : null,
            h("a", { href: "https://github.com/rzv1dk/cockpit-storage-console/releases", target: "_blank", rel: "noopener noreferrer" }, "Release notes on GitHub ↗")));
}
function installDependency(dep) {
    openModal({
        title: `Install ${dep.package}`, size: "small", saveLabel: "Install",
        render: () => h("p", {}, `Install ${dep.package} and its dependencies from the NAS container's configured apt repositories? Package installation may start services. Nothing will be installed on the Proxmox host.`),
        onSave: async () => {
            S.installing.add(dep.package); render();
            try {
                await NAS.installDependency(dep.package);
                toast(`${dep.package} installed`);
                await load("deps", "services");
            } finally { S.installing.delete(dep.package); render() }
        },
    });
}
/* ----- Logs: every change made in Storage Console, with who made it ----- */
const SC_LOG_HOURS = [[1, "Last hour"], [6, "6 hours"], [24, "24 hours"], [168, "7 days"], [720, "30 days"]];
async function loadChanges() {
    S.busy.changes = true; render();
    try { S.changes = await NAS.changes(S.changeHours || 168); S.err.changes = "" } catch (e) { S.err.changes = e.message }
    finally { S.busy.changes = false; render() }
}
PAGES.logs = () => {
    if (S.admin === true && S.changes === null && !S.busy.changes && !S.err.changes) setTimeout(() => void loadChanges());
    const data = S.changes, q = (S.changeSearch || "").trim().toLowerCase();
    const list = (data?.entries || []).filter(e => !q || `${e.title} ${e.user}`.toLowerCase().includes(q));
    const zone = data?.timezone || undefined;
    const when = at => new Date(at * 1000).toLocaleString([], { timeZone: zone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    return [
        pageHead("Logs", "Every change made in Storage Console (accounts, groups, shared folders, NFS, services), with who made it. Passwords are never recorded."),
        errBanner("changes"),
        h("div", { class: "panel" },
            h("div", { class: "toolbar" },
                h("select", { "aria-label": "Time", onchange: e => { S.changeHours = Number(e.target.value); void loadChanges() } },
                    SC_LOG_HOURS.map(([v, l]) => h("option", { value: v, selected: v === (S.changeHours || 168) ? "" : null }, l))),
                h("input", { type: "search", placeholder: "Search", value: S.changeSearch || "", "aria-label": "Search logs", "data-fk": "changesearch",
                    oninput: e => { S.changeSearch = e.target.value; render() } }),
                h("span", { class: "spacer" }),
                btn(S.busy.changes ? "Loading…" : "Refresh", () => void loadChanges(), { ic: "refresh", disabled: S.busy.changes })),
            !data ? h("div", { class: "empty" }, S.busy.changes ? "Loading…" : "")
                : list.length ? h("table", { class: "grid log-table" },
                    h("thead", {}, h("tr", {}, h("th", {}, "When"), h("th", {}, "What"), h("th", {}, "By"), h("th", {}))),
                    h("tbody", {}, list.slice(0, 500).map(e => h("tr", {},
                        h("td", { class: "nowrap" }, when(e.at)),
                        h("td", {}, h("div", { class: "name" }, e.title), e.status === "failed" ? h("div", { class: "sub" }, badge("Failed", "bad"), " ", e.error) : null),
                        h("td", {}, e.user || "—"),
                        h("td", { class: "act" }, btn("Details", () => {
                            openModal({ title: e.title, saveLabel: null, render: () => [h("pre", { class: "change-log" }, "Loading…")] });
                            NAS.change(e.ref).then(r => { const pre = document.querySelector(".change-log"); if (pre) pre.textContent = r.text },
                                err => { const pre = document.querySelector(".change-log"); if (pre) pre.textContent = err.message });
                        }, { kind: "small" }))))))
                    : h("div", { class: "empty" }, "No changes in this time range.")),
        h("p", { class: "help" }, "Changes from every plugin, sign-ins and the whole system journal are together in Updates > Logs."),
    ];
};

PAGES.settings = () => {
    return [
        pageHead("Settings", "Alerts, data mounts, NAS-container dependencies, and where things are kept."),
        adminBanner(),
        h("div", { class: "panel" },
            h("div", { class: "panel-title" }, icon("warn"), "Alerts"),
            h("div", { class: "panel-body" },
                h("p", {}, "Updates' notifications can tell you when the host health report shows a pool, disk or SMART problem, with the other plugins' alerts (Updates > Settings > Notifications)."),
                h("div", { class: "row" }, btn("Open Notifications", () => cockpit.jump("/cockpit-updates/settings"))))),
        dataMountsPanel(),
        h("div", { class: "panel" },
            h("div", { class: "panel-title" }, icon("download"), "NAS-container dependencies",
                h("span", { class: "spacer" }), btn("Refresh", () => load("deps"), { ic: "refresh" })),
            errBanner("deps"),
            S.deps ? h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, h("th", {}, "Feature"), h("th", {}, "Package"), h("th", {}, "Status"), h("th", {}))),
                h("tbody", {}, S.deps.map(dep => h("tr", {},
                    h("td", {}, dep.label), h("td", { class: "mono" }, dep.package),
                    h("td", {}, dep.missing.length ? [badge("Missing", "bad"), h("div", { class: "sub" }, dep.missing.join(", "))] : badge("Available", "ok")),
                    h("td", { class: "act" }, dep.missing.length ? btn(S.installing.has(dep.package) ? "Installing…" : "Install",
                        () => installDependency(dep), { ic: "download", disabled: S.admin !== true || S.installing.size > 0 }) : null)))))
                : loading(),
            h("div", { class: "panel-body" },
                h("p", { class: "help" }, "Install buttons require Cockpit administrative access and use the NAS container's apt repositories. Some packages can start services."),
                h("p", { class: "help" }, "Optional file-sharing services such as NFS, Avahi and WS-Discovery can be installed on the Service Status page. Cockpit, systemd and apt are platform requirements and are not installed here."),
                h("p", { class: "help" }, "ZFS and SMART checks run on the Proxmox host, not in this container. Host tools and the read-only host collector must be installed or maintained on Proxmox; this page cannot install them."))),
        updatesPanel(),
    ];
};

function dataMountsPanel() {
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("folder"), "Expected data mounts"),
        h("div", { class: "panel-body" }, errBanner("mounts"),
            S.mounts?.length ? S.mounts.map(({ path, type, actual, mounted }) =>
                h("div", {}, h("code", {}, path), " ", badge(mounted ? `Mounted (${actual})`
                    : actual ? `Found ${actual}; expected ${type}` : "Not mounted", mounted ? "ok" : "bad")))
                : helpText("No data mounts configured."),
            helpText("Configured paths appear in folder pickers when mounted. Home-folder changes under these paths require the expected mount."),
            btn("Configure data mounts", () => {
                const form = { mounts: (S.mounts || []).map(({ path, type }) => type ? `${path} | ${type}` : path).join("\n") };
                openModal({
                    title: "Expected data mounts", saveLabel: "Save",
                    render: () => h("div", { class: "form" }, field("Mounts", textareaIn(form, "mounts",
                        { placeholder: "/srv/data | ext4\n/mnt/archive" }),
                        helpText("One absolute mount path per line. Add | and a filesystem type to check for that type."))),
                    onSave: async () => { await NAS.saveDataMounts(form.mounts); await load("mounts"); },
                });
            }, { disabled: S.admin !== true || !S.mounts || !!S.err.mounts })));
}

const mountedPaths = () => S.err.mounts ? [] : (S.mounts || []).filter(m => m.mounted).map(m => m.path);

function chassisPanel(chassis, data, stale) {
    if (!chassis || S.err.chassis) return errBanner("chassis");
    const svg = (tag, attrs, ...children) => {
        const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
        for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
        add(el, children);
        return el;
    };
    const byId = new Map();
    for (const pool of data?.pools || []) {
        for (const disk of pool.disks || []) {
            const id = /(?:^|\/)(wwn-0x[0-9a-f]+)(?:-part\d+)?$/i.exec(disk.path || "") ||
                /(?:^|\/)(wwn-0x[0-9a-f]+)(?:-part\d+)?$/i.exec(disk.name || "");
            if (id) {
                const key = id[1].toLowerCase();
                byId.set(key, { id: key, disk, pool: pool.name });
            }
        }
    }
    const bays = Array.from({ length: 5 }, (_, i) => {
        const id = chassis.bays[i + 1];
        const port = chassis.emptyPorts?.[i + 1];
        const item = byId.get(id);
        const disk = item?.disk;
        if (!id) return { color: "unknown", status: port ? `Expected empty · SATA port ${port}` : "Unmapped", port };
        if (stale) return { ...item, id, color: "unknown", status: "Health data unavailable or stale" };
        if (!disk) return { id, color: "unknown", status: "Mapped drive not found in health report" };
        const state = String(disk.state || "Unknown").toUpperCase();
        const smart = String(disk.smart?.state || "Unknown").toUpperCase();
        const errors = [disk.read_errors, disk.write_errors, disk.checksum_errors];
        const fault = ["FAULTED", "UNAVAIL", "DEGRADED", "REMOVED"].includes(state) || smart === "FAILED" ||
            errors.some(value => Number(value) > 0);
        const healthy = state === "ONLINE" && smart === "PASSED" &&
            errors.every(value => value !== null && value !== undefined && value !== "" && Number(value) === 0);
        const status = `${state} · SMART ${smart}${errors.some(value => Number(value) > 0) ? " · ZFS errors reported" : ""}`;
        return { ...item, color: fault ? "fault" : healthy ? "healthy" : "unknown", status };
    });
    const unmapped = [...byId.values()].filter(item => !Object.values(chassis.bays).includes(item.id));
    const configured = Object.keys(chassis.bays).length + Object.keys(chassis.emptyPorts || {}).length;
    const occupiedBays = bays.filter(bay => !bay.port);
    const chassisStatus = occupiedBays.some(bay => bay.color === "fault") ? badge("Fault", "bad")
        : occupiedBays.length && occupiedBays.every(bay => bay.color === "healthy") && !unmapped.length
            ? badge("Healthy", "ok") : badge("Health unavailable");
    const model = `Minisforum ${chassis.model}`;
    const smartDetails = h("div", { class: "n5-smart-panel", "aria-live": "polite" });
    const controls = new Map();
    function select(key) {
        S.chassisSelection = key;
        for (const [id, control] of controls) control.setAttribute("aria-pressed", String(id === key));
        const bay = typeof key === "number" ? bays[key] : null;
        const item = bay || byId.get(key);
        const smart = item?.disk?.smart;
        const fields = [
            ["Result", smart?.state],
            ["Model", smart?.model],
            ["Disk type", smart?.disk_type && (smart.rotation_rpm ? `${smart.disk_type} · ${smart.rotation_rpm} RPM` : smart.disk_type)],
            ["Capacity", smart?.capacity_bytes != null ? fmtBytes(smart.capacity_bytes) : null],
            ["Power-on hours", smart?.hours],
            ["Power cycles", smart?.power_cycles],
            ["Temperature", smart?.temperature_c != null ? `${smart.temperature_c} °C` : null],
            ["Power mode", smart?.power_mode],
            ["SMART error log entries", smart?.logged_errors],
            ["Reallocated sectors", smart?.reallocated_sectors],
            ["Pending sectors", smart?.pending_sectors],
            ["Reported uncorrectable errors", smart?.reported_uncorrectable],
            ["Offline uncorrectable sectors", smart?.offline_uncorrectable],
            ["Interface CRC errors", smart?.interface_crc_errors],
            ["Report collected", data?.collected_at],
        ];
        smartDetails.replaceChildren(
            h("strong", {}, bay ? `SMART — Bay ${key + 1}` : item ? `SMART — ${item.id}` : "SMART details"),
            ...(!item ? [helpText("Select a caddy or a detected drive.")]
                : !item.disk ? [helpText(bay?.port ? `Expected empty (SATA port ${bay.port}). No SMART data is assigned.`
                    : bay && !bay.id ? "No drive has been assigned to this bay."
                    : "The mapped drive isn’t in the current report.")]
                    : [
                        h("dl", { class: "n5-disk-details" }, fields.flatMap(([label, value]) =>
                            [h("dt", {}, label), h("dd", {}, value === "" ? "Unavailable" : value ?? "Unavailable")])),
                        ...(stale ? [helpText("Showing the last reported values. The report is stale or could not be refreshed.")] : []),
                    ]));
    }
    const detectedDrives = unmapped.length ? h("div", {},
        h("strong", {}, "Detected drives without a bay assignment"),
        h("ul", { class: "n5-drive-list" }, unmapped.map(item => {
            const control = btn(item.id, () => select(item.id), { kind: "small" });
            controls.set(item.id, control);
            return h("li", {}, control, " ", item.pool);
        }))) : null;
    const panel = h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("folder"), model, " · Front drive bays"),
        h("div", { class: "panel-body n5-chassis" },
            svg("svg", { viewBox: "0 0 360 318", role: "group", "aria-label": `${model} drive caddies` },
                svg("rect", { x: 17, y: 10, width: 326, height: 292, rx: 21, fill: "#252832", stroke: "#6a7281", "stroke-width": 3 }),
                svg("rect", { x: 29, y: 32, width: 302, height: 193, rx: 9, fill: "#15181e" }),
                ...bays.map((bay, i) => {
                    const { color, status } = bay;
                    const x = 38 + i * 58;
                    const label = `Bay ${i + 1}: ${status}`;
                    const open = () => select(i);
                    const caddy = svg("g", { class: "n5-bay", role: "button", tabindex: 0, "aria-label": label },
                        svg("title", {}, `Bay ${i + 1}: ${status}`),
                        svg("rect", { x, y: 43, width: 52, height: 170, rx: 5, class: `n5-caddy ${color}` }),
                        svg("path", { d: `M${x + 9} 174h34v22h-34z`, fill: "#202532", opacity: ".65" }),
                        svg("path", { d: `M${x + 14} 190h24`, stroke: "#d4dae2", "stroke-width": 2 }),
                        svg("text", { x: x + 26, y: 161, fill: "#fff", "text-anchor": "middle" }, String(i + 1)));
                    caddy.addEventListener("click", open);
                    caddy.addEventListener("keydown", event => {
                        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); }
                    });
                    controls.set(i, caddy);
                    return caddy;
                }),
                svg("rect", { x: 30, y: 235, width: 300, height: 55, rx: 8, fill: "#535c6d" }),
                svg("rect", { x: 45, y: 248, width: 21, height: 12, rx: 2, fill: "#292e39" }),
                ...bays.map(({ color }, i) => svg("circle", { cx: 89 + i * 16, cy: 254, r: 3, class: `n5-caddy ${color}` })),
                svg("rect", { x: 263, y: 250, width: 18, height: 7, rx: 3, fill: "#222631" }),
                svg("rect", { x: 291, y: 248, width: 23, height: 10, rx: 2, fill: "#222631" }),
                svg("text", { x: 180, y: 278, fill: "#fff", "text-anchor": "middle", "font-size": 12 }, model)),
            h("div", { class: "n5-sidebar" },
                chassisStatus,
                smartDetails,
                configured < bays.length ? h("p", { class: "help" },
                    configured ? `${bays.length - configured} bays don’t have a verified drive assignment.`
                        : "Physical bay order isn’t verified yet. Detected drives are listed below.") : null,
                detectedDrives)));
    select(controls.has(S.chassisSelection) ? S.chassisSelection : null);
    return panel;
}

function configureHealthFeed() {
    NAS.healthFeedPath().then(current => {
        const form = { path: current || "" };
        openModal({
            title: "Host health report file", saveLabel: "Save",
            render: () => h("div", { class: "form" }, field("Report file", textIn(form, "path", { spellcheck: "false" }),
                helpText("Where the host's health.json is readable on this server, for example through a read-only bind mount. Leave empty to turn the feed off."))),
            onSave: async () => { await NAS.saveHealthFeed(form.path); await load("health"); },
        });
    }, e => toast(e.message, true));
}

PAGES.health = () => {
    const head = pageHead("Storage Health", "Read-only status collected on the Proxmox host.",
        btn("Report file…", configureHealthFeed, { ic: "edit", disabled: S.admin !== true }),
        btn("Refresh", () => load("health", "chassis", "mounts"), { ic: "refresh" }));
    const data = S.health;
    if (!data) return [head, chassisPanel(S.chassis, null, true), dataMountsPanel(), errBanner("health") || h("div", { class: "empty" }, "Optional host health is unavailable.")];
    const when = Date.parse(data.collected_at || "");
    const stale = !Number.isFinite(when) || Date.now() - when > 45 * 60 * 1000 || when - Date.now() > 5 * 60 * 1000;
    return [head, errBanner("health"), errBanner("mounts"),
        h("div", { class: `banner ${stale ? "warn" : "info"}` }, icon(stale ? "warn" : "info"),
            h("div", { class: "txt" }, stale ? "Status is stale or has an invalid timestamp. " : "",
                `Host: ${data.host || "unknown"} · Collected: ${Number.isFinite(when) ? new Date(when).toLocaleString() : "unknown"}. `,
                "The Refresh button reloads the latest host report; the host collects a new report every 15 minutes.")),
        chassisPanel(S.chassis, data, stale || !!S.err.health),
        dataMountsPanel(),
        data.pools.map(pool => {
            const space = pool.space;
            const scan = pool.scan || {};
            return h("div", { class: "panel" },
                h("div", { class: "panel-title" }, icon("folder"), pool.name, " ", badge(pool.state, pool.state === "ONLINE" ? "ok" : "bad")),
                h("div", { class: "panel-body" },
                    h("p", {}, space ? `Raw pool capacity: ${fmtBytes(space.allocated)} used of ${fmtBytes(space.size)} (${space.capacity}%), ${fmtBytes(space.free)} free.` : "Capacity unavailable."),
                    h("p", {}, `Last scan: ${scan.function || "unknown"} · ${scan.state || "unknown"} · ${scan.end_time || scan.start_time || "time unavailable"} · errors: ${scan.errors || "unknown"}`),
                    h("p", {}, `ZFS reported data errors: ${pool.error_count || "unknown"}`),
                    h("table", { class: "grid" }, h("thead", {}, h("tr", {}, h("th", {}, "Disk"), h("th", {}, "ZFS"), h("th", {}, "SMART"), h("th", {}, "Read / write / checksum errors"))),
                        h("tbody", {}, (pool.disks || []).map(d => h("tr", {},
                            h("td", {}, h("div", { class: "name" }, d.name || d.path), h("div", { class: "sub mono" }, d.path)),
                            h("td", {}, badge(d.state, d.state === "ONLINE" ? "ok" : "bad")),
                            h("td", {}, badge(d.smart?.state || "UNKNOWN", d.smart?.state === "PASSED" ? "ok" : d.smart?.state === "FAILED" ? "bad" : "")),
                            h("td", { class: "mono" }, `${d.read_errors} / ${d.write_errors} / ${d.checksum_errors}`)))))));
        }),
        h("div", { class: "help" }, "SMART UNKNOWN or STANDBY is not a pass. Status is read-only; no pool or disk commands can be issued here."),
    ];
};

PAGES.overview = () => {
    const smb = S.services?.find(s => s.key === "smbd.service");
    const nfs = S.services?.find(s => s.key === "nfs-server.service");
    const state = s => !s ? "…" : !s.installed ? "Not installed" : s.active === "active" ? "Running" : "Stopped";
    const go = page => () => cockpit.location.go([page]);
    const count = v => v === undefined || v === null ? "…" : String(v);
    const running = s => s?.installed && s.active === "active";
    const pools = S.health?.pools || [];
    const unhealthy = pools.filter(p => p.state !== "ONLINE" || (p.disks || []).some(d => (d.state && d.state !== "ONLINE") || d.smart?.state === "FAILED"));
    if (S.admin === true && S.changes === null && !S.busy.changes && !S.err.changes) setTimeout(() => void loadChanges());
    const recent = (S.changes?.entries || []).slice(0, 6);
    const services = (S.services || []).filter(s => s.installed);
    return [
        pageHead("Overview", "Who can access this NAS, what they can see, and how its file services and disks are doing."),
        adminBanner(),
        unhealthy.length ? h("div", { class: "banner bad" }, icon("warn"), h("div", { class: "txt" }, h("b", {}, "Storage problem: "),
            unhealthy.map(p => `${p.name} (${p.state})`).join(", "), ". ", h("a", { href: "#/health", onclick: e => { e.preventDefault(); cockpit.location.go(["health"]) } }, "See Storage Health"))) : null,
        Kit.tiles([
            { icon: icon("user"), color: "blue", label: "Users", value: count(S.ids?.users.length), sub: `accounts · ${count(S.ids?.groups.length)} groups`, onclick: go("users") },
            { icon: icon("folder"), color: "amber", label: "Shared folders", value: count(S.shares?.shares.length), sub: "SMB shares", onclick: go("shares") },
            { icon: icon("smb"), color: !smb ? "slate" : running(smb) ? "green" : "amber", label: "Win/Mac (SMB)", value: state(smb), sub: "Samba", onclick: go("smb") },
            { icon: icon("nfs"), color: !nfs ? "slate" : running(nfs) ? "green" : "slate", label: "NFS", value: state(nfs), sub: `${count(S.nfs?.exports.length)} exports`, onclick: go("nfs") },
            { icon: icon("disk"), color: !S.health ? "slate" : unhealthy.length ? "red" : "green", label: "Storage health",
              value: !S.health ? "Unknown" : unhealthy.length ? "Problem" : "Healthy", sub: S.health ? `${pools.length} host pool${pools.length === 1 ? "" : "s"}` : "no host report", onclick: go("health") }], "Status"),
        h("div", { class: "cols ov-cols" },
            h("div", { class: "panel" }, h("div", { class: "panel-title" }, icon("log"), "Recent changes"),
                recent.length ? h("table", { class: "grid" }, h("tbody", {}, recent.map(e => h("tr", { class: "click", onclick: go("logs") },
                    h("td", {}, h("div", { class: "name" }, e.title), h("div", { class: "sub" }, e.user ? `by ${e.user}` : "")),
                    h("td", { class: "nowrap sub" }, new Date(e.at * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })),
                    h("td", {}, e.status === "failed" ? badge("Failed", "bad") : null)))))
                    : h("div", { class: "empty" }, S.changes ? "No changes in the last 7 days." : "Loading…")),
            h("div", { class: "panel" }, h("div", { class: "panel-title" }, icon("power"), "Services"),
                services.length ? h("table", { class: "grid" }, h("tbody", {}, services.slice(0, 8).map(sv => h("tr", { class: "click", onclick: go("services") },
                    h("td", {}, h("div", { class: "name" }, sv.label || sv.name || sv.key), h("div", { class: "sub mono" }, sv.key)),
                    h("td", {}, badge(sv.active === "active" ? "Running" : "Stopped", sv.active === "active" ? "ok" : ""))))))
                    : h("div", { class: "empty" }, S.services ? "No file-sharing services installed." : "Loading…"))),
        typeof PluginUpdate === "undefined" ? null : h("div", { class: "panel ov-version" },
            h("div", { class: "panel-title" }, icon("refresh"), "Storage Console version"),
            h("div", { class: "panel-body" }, PluginUpdate.panel({ name: "Storage Console", repo: "rzv1dk/cockpit-storage-console",
                installer: "storage-console", version: STORAGE_CONSOLE_VERSION, versionFile: "VERSION" }))),
    ];
};

/* ----- Users ----- */

function downloadJson(name, data) {
    const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: name });
    document.body.append(a);
    a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function exportUserList() {
    try {
        const identities = await NAS.loadIdentities();
        downloadJson("storage-console-users.json", NAS.exportUsers(identities.users));
        toast(`Exported ${identities.users.length} users; no passwords included.`);
    } catch (e) { toast(`Could not export users: ${e.message}`, true) }
}
async function exportShareList() {
    try {
        const result = await NAS.loadShares();
        downloadJson("storage-console-shares.json", NAS.exportShares(result.shares));
        toast(`Exported ${result.shares.length} shares.`);
    } catch (e) { toast(`Could not export shares: ${e.message}`, true) }
}
function showImportResults(results) {
    const created = results.filter(r => r.status === "created").length;
    const skipped = results.filter(r => r.status === "skip").length;
    const failed = results.filter(r => r.status === "failed").length;
    openModal({
        title: "User import results", saveLabel: null,
        render: () => [
            h("p", {}, `${created} created, ${skipped} skipped, ${failed} failed.`),
            h("p", { class: "help" }, "Created accounts have locked passwords and a no-login shell; no SMB accounts were created. Review access and set passwords separately. Home folders, supplementary groups and shares were not created or changed. Password locks alone may not prevent every form of non-password authentication."),
            h("div", { class: "dirlist" }, results.map(r => h("div", { class: "pad" },
                h("b", {}, r.name), ` — ${r.status}: ${r.reason}`))),
        ],
    });
}
async function prepareUserImport(file) {
    try {
        if (!file) return;
        if (file.size > 1024 * 1024) throw new Error("File is larger than 1 MiB.");
        const data = JSON.parse(await file.text());
        NAS.validateUserImport(data);
        const preview = await NAS.previewUserImport(data);
        const ready = preview.filter(r => r.status === "ready").length;
        openModal({
            title: "Review user import", size: "wide", saveLabel: ready ? `Import ${ready} users` : null,
            render: () => [
                h("p", {}, `${ready} ready to import; ${preview.length - ready} will be skipped. Existing users are never changed.`),
                h("p", { class: "help" }, "Only username, unused UID, full name and home path are imported. New accounts have locked passwords and a no-login shell; no SMB accounts are created. Password locks alone may not prevent every form of non-password authentication. No home folders or shares are created; supplementary groups are not assigned, and primary GIDs may differ. Existing home folders and their files are not touched."),
                h("div", { class: "dirlist" }, preview.map(r => h("div", { class: "pad" },
                    h("b", {}, r.name), ` · UID ${r.uid ?? "?"} · ${r.status === "ready" ? `Ready — ${r.home}` : `Skipped — ${r.reason}`}`))),
            ],
            onSave: async () => {
                const results = await NAS.importUsers(data);
                await load("ids");
                setTimeout(() => showImportResults(results), 0);
            },
        });
    } catch (e) { toast(`Could not prepare user import: ${e.message}`, true) }
}

function sortedUsers(users, sort) {
    const value = (u, key) => {
        switch (key) {
            case "name": return u.name || "";
            case "fullname": return u.fullname || "";
            case "uid": return Number(u.uid);
            case "gid": return Number(u.gid);
            case "groups": return (u.groups || []).slice().sort().join(", ");
            case "login": return (u.shell || "").endsWith("nologin") || (u.shell || "").endsWith("false") ? "Files only" : "Shell";
            case "smb": return u.smb === "enabled" ? "Enabled" : u.smb === "disabled" ? "Disabled" : "No password";
            default: return u.name || "";
        }
    };
    return users.slice().sort((a, b) => {
        const av = value(a, sort.key), bv = value(b, sort.key);
        const cmp = typeof av === "number" && typeof bv === "number" ? av - bv
            : String(av).localeCompare(String(bv), undefined, { sensitivity: "base", numeric: true });
        return (cmp * (sort.direction === "desc" ? -1 : 1)) ||
            (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base", numeric: true });
    });
}
function sortHeader(label, key, stateKey) {
    const active = S[stateKey].key === key;
    const direction = active ? S[stateKey].direction : null;
    return h("th", { "aria-sort": direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none" },
        h("button", { type: "button", class: "linkbtn",
            "aria-label": `Sort by ${label}${active ? direction === "asc" ? ", currently ascending" : ", currently descending" : ""}`,
            onclick: () => {
                S[stateKey] = { key, direction: active && direction === "asc" ? "desc" : "asc" };
                render();
            } }, label, active ? direction === "asc" ? " ▲" : " ▼" : ""));
}
const userSortHeader = (label, key) => sortHeader(label, key, "userSort");
const shareSortHeader = (label, key) => sortHeader(label, key, "shareSort");

PAGES.users = () => {
    const head = pageHead("Users", "Local accounts that can sign in to shared folders.");
    if (!S.ids) return [head, errBanner("ids") || loading()];
    const rows = sortedUsers(S.ids.users.filter(u => matches(S.q.users, u.name, u.fullname, String(u.uid), String(u.gid), ...(u.groups || []))), S.userSort);
    const sel = [...S.sel.users].filter(n => S.ids.users.some(u => u.name === n));
    const upload = h("input", { type: "file", accept: ".json,application/json", hidden: true,
        onchange: e => { const file = e.target.files?.[0]; e.target.value = ""; prepareUserImport(file) } });
    return [head, adminBanner(), errBanner("ids"),
        h("div", { class: "panel" },
            h("div", { class: "toolbar" },
                btn("Create user", () => userModal(), { kind: "primary", ic: "plus" }),
                btn("Export users", exportUserList, { ic: "download", disabled: S.admin !== true }),
                btn("Import users", () => upload.click(), { ic: "up", disabled: S.admin !== true }),
                upload,
                btn("Delete", () => deleteUsers(sel), { kind: "danger", ic: "trash", disabled: !sel.length }),
                h("span", { class: "spacer" }), searchBox("users", "Search users")),
            h("div", { class: "panel-body help" }, "Exports include account names, IDs, home paths and group names, but no passwords. Keep the file private."),
            rows.length ? h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, selHeader("users", rows.filter(u => u.name !== S.self).map(u => u.name)),
                    userSortHeader("Username", "name"), userSortHeader("Full name", "fullname"),
                    userSortHeader("UID", "uid"), userSortHeader("Primary GID", "gid"),
                    userSortHeader("Groups", "groups"), userSortHeader("Login", "login"), userSortHeader("Win/Mac access", "smb"), h("th", {}))),
                h("tbody", {}, rows.map(u => h("tr", { class: S.sel.users.has(u.name) ? "sel" : "" },
                    selCell("users", u.name, u.name === S.self),
                    h("td", {}, h("div", { class: "name" }, u.name, " ", u.name === S.self ? badge("you", "info") : null)),
                    h("td", {}, u.fullname || "—"),
                    h("td", { class: "mono" }, u.uid),
                    h("td", { class: "mono" }, u.gid),
                    h("td", {}, h("div", { class: "tags" }, u.groups.map(g => badge(groupLabel(g), g === "sudo" ? "warn" : "")))),
                    h("td", {}, u.shell.endsWith("nologin") || u.shell.endsWith("false") ? "Files only" : "Shell"),
                    h("td", {}, u.smb === "enabled" ? badge("Enabled", "ok") : u.smb === "disabled" ? badge("Disabled", "bad") : badge("No password")),
                    h("td", { class: "act" },
                        iconBtn("edit", "Edit", () => userModal(u)),
                        iconBtn("key", "Change password", () => passwordModal(u)),
                        u.name !== S.self ? iconBtn("trash", "Delete", () => deleteUsers([u.name]), "danger") : null))))
            ) : h("div", { class: "empty" }, S.q.users ? "No users match." : "No users yet.")),
    ];
};

function groupPicker(m, exclude = []) {
    const groups = S.ids.groups.filter(g => !exclude.includes(g.name));
    if (!groups.length) return h("div", { class: "help" }, "No groups yet.");
    return h("div", { class: "pick" }, groups.map(g => h("label", { class: "check" },
        h("input", { type: "checkbox", checked: m.groups.has(g.name), onchange: e => e.target.checked ? m.groups.add(g.name) : m.groups.delete(g.name) }),
        groupLabel(g.name), g.name === "sudo" ? h("span", { class: "muted" }, "(full admin rights)") : null)));
}

function userModal(u) {
    const isNew = !u;
    const m = isNew
        ? { name: "", fullname: "", password: "", confirm: "", shell: "/usr/sbin/nologin", groups: new Set(), smb: true, home: true, uid: "", homeMode: "default", homePath: "", existingShare: "" }
        : { name: u.name, fullname: u.fullname, shell: u.shell, groups: new Set(u.groups), smb: u.smb === "enabled",
            homePath: u.home, confirmHomeChange: false, createHomeIfMissing: false };
    const shells = Object.entries(NAS.SHELLS);
    if (!isNew && !NAS.SHELLS[u.shell]) shells.push([u.shell, `Other (${u.shell})`]);
    const chooseHomeParent = (parent, redraw) => {
        if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(m.name)) {
            toast("Enter a valid username before choosing a home parent folder.", true);
            return;
        }
        m.homePath = `${parent.replace(/\/+$/, "")}/${m.name}`;
        redraw();
    };

    openModal({
        title: isNew ? "Create user" : `Edit user – ${u.name}`,
        saveLabel: isNew ? "Create" : "Save",
        render: redraw => h("div", { class: "form" },
            field("Username", textIn(m, "name", { readOnly: !isNew, autocomplete: "off", spellcheck: "false" }),
                isNew ? helpText("Lowercase letters, digits, _ and -. Can't be changed later.") : null),
            isNew ? field("UID (optional)", h("input", { type: "number", min: "1000", max: "59999", step: "1", value: m.uid, oninput: e => { m.uid = e.target.value } }),
                helpText("Leave blank for automatic allocation. Use an unused UID from 1000 to 59999. In an unprivileged LXC, the host UID is mapped; this does not change ownership of existing files.")) : null,
            field("Full name", textIn(m, "fullname")),
            isNew ? [
                field("Password", h("input", { type: "password", autocomplete: "new-password", oninput: e => m.password = e.target.value })),
                field("Confirm password", h("input", { type: "password", autocomplete: "new-password", oninput: e => m.confirm = e.target.value })),
            ] : null,
            field("Login type", selectIn(m, "shell", shells),
                helpText("“File access only” users can use shared folders but can't open a terminal.")),
            field("User groups", groupPicker(m, isNew ? [] : [u.primaryGroup])),
            isNew ? field("Home folder and share", selectIn(m, "homeMode", [
                ["default", "Default home; no new share"], ["custom", "Choose home path; no new share"],
                ["existing", "Home inside an existing SMB share"], ["private", "New private SMB home share"],
            ], redraw),
                helpText("Choosing an existing share does not change its Samba permissions. Both Samba and filesystem permissions must allow access.")) : null,
            isNew && m.homeMode === "existing" ? field("Existing SMB share",
                selectIn(m, "existingShare", [["", "Choose a share"], ...(S.shares?.shares || []).filter(s => s.path).map(s => [s.name, `${s.name} — ${s.path}`])], () => {
                    const s = S.shares?.shares.find(x => x.name === m.existingShare);
                    if (s && m.name) m.homePath = s.path.replace(/\/+$/, "") + "/" + m.name;
                    redraw();
                }),
                !S.shares ? helpText("Share list is unavailable. Load Shared Folders before selecting an existing share.") : null) : null,
            isNew && m.homeMode !== "default" ? field("Home folder path", h("div", { class: "row" },
                textIn(m, "homePath", { placeholder: "/srv/data/username", spellcheck: "false" }),
                btn("Browse parent…", () => {
                    if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(m.name)) {
                        toast("Enter a valid username before choosing a home parent folder.", true);
                        return;
                    }
                    browseFolder(m.homePath || mountedPaths()[0] || "/", p => chooseHomeParent(p, redraw));
                }),
                m.homeMode !== "existing" ? mountedPaths().map(path => btn(`Use ${path}`, () => chooseHomeParent(path, redraw))) : null),
                helpText("The full path includes the new home folder name. Choosing a parent appends the username; you can edit the path."),
                helpText(m.homeMode === "private"
                    ? "Choose a new path with an existing parent; a same-named SMB share restricted to this user will be created. Existing folders are not accepted."
                    : "Specify the exact Linux home path. Existing folders and permissions are not changed now. If the user is later deleted with the home-removal option, that folder and its files could be deleted.")) : null,
            !isNew ? field("Home folder path", h("div", { class: "row" },
                textIn(m, "homePath", { placeholder: "/srv/data/username", spellcheck: "false" }),
                btn("Browse existing…", () => browseFolder(m.homePath || mountedPaths()[0] || "/", p => { m.homePath = p; redraw() })),
                mountedPaths().map(path => btn(`Use ${path}`, () => chooseHomeParent(path, redraw)))),
                helpText("Changing the account path does not move files, modify an existing folder's ownership or permissions, or change SMB shares."),
                checkIn(m, "createHomeIfMissing", "Create a new empty private folder if the path does not exist"),
                checkIn(m, "confirmHomeChange", "I understand that existing files will not be moved or deleted"),
                helpText("The new folder, if requested, is created with mode 0700 and owned by this user. If you later delete the user with home removal, the home folder and its files can be deleted.")) : null,
            isNew
                ? field("Options", h("div", { class: "checks" },
                    checkIn(m, "smb", "Allow Windows/Mac (SMB) file access", redraw),
                    checkIn(m, "home", "Create a home folder", redraw)),
                    m.homeMode === "existing" || m.homeMode === "private" ? helpText("The selected share option requires SMB access and home-folder creation.") : null)
                : u.smb === "none"
                    ? field("Win/Mac access", helpText("Not set up yet – use Change password and tick “SMB password” to enable it."))
                    : field("Win/Mac access", checkIn(m, "smb", "Allow Windows/Mac (SMB) file access"))),
        onSave: async () => {
            if (isNew) {
                if (m.password !== m.confirm) throw new Error("Passwords don't match.");
                await NAS.createUser({ ...m, groups: [...m.groups] });
                toast(`User ${m.name} created`);
            } else {
                if (m.homePath !== u.home && !m.confirmHomeChange) throw new Error("Confirm that files will not be moved before changing the home path.");
                await NAS.updateUser(u.name, { fullname: m.fullname, groups: [...m.groups], shell: m.shell, homePath: m.homePath, createHome: m.createHomeIfMissing },
                    u, S.ids.groups.map(g => g.name), S.self);
                if (u.smb !== "none" && m.smb !== (u.smb === "enabled")) await NAS.setSambaEnabled(u.name, m.smb);
                toast(`User ${u.name} updated`);
            }
            await load("ids", "shares");
        },
    });
}

function passwordModal(u) {
    const m = { password: "", confirm: "", linux: true, smb: true };
    openModal({
        title: `Change password – ${u.name}`, size: "small",
        render: () => h("div", { class: "form" },
            field("New password", h("input", { type: "password", autocomplete: "new-password", oninput: e => m.password = e.target.value })),
            field("Confirm", h("input", { type: "password", autocomplete: "new-password", oninput: e => m.confirm = e.target.value })),
            field("Apply to", h("div", { class: "checks" },
                checkIn(m, "linux", "Login password"),
                checkIn(m, "smb", u.smb === "none" ? "SMB password (also enables Win/Mac access)" : "SMB password")))),
        onSave: async () => {
            if (m.password !== m.confirm) throw new Error("Passwords don't match.");
            if (!m.linux && !m.smb) throw new Error("Choose at least one password to change.");
            if (m.linux) await NAS.setLinuxPassword(u.name, m.password);
            if (m.smb) await NAS.setSambaPassword(u.name, m.password);
            toast(`Password changed for ${u.name}`);
            await load("ids");
        },
    });
}

function deleteUsers(names) {
    const o = { home: false };
    confirmModal(names.length > 1 ? `Delete ${names.length} users` : `Delete user ${names[0]}`,
        `This removes ${names.join(", ")} and their SMB access. Shared folders are not deleted.`, "Delete",
        async () => {
            for (const n of names) { await NAS.deleteUser(n, o.home, S.self); S.sel.users.delete(n) }
            toast(`Deleted ${names.join(", ")}`);
            await load("ids");
        },
        checkIn(o, "home", "Also delete their home folders and all files in them"));
}

/* ----- Groups ----- */

PAGES.groups = () => {
    const head = pageHead("User Groups", "Give the same folder permissions to many users at once.");
    if (!S.ids) return [head, errBanner("ids") || loading()];
    const rows = S.ids.groups.filter(g => matches(S.q.groups, g.name, groupLabel(g.name)));
    const sel = [...S.sel.groups].filter(n => S.ids.groups.some(g => g.name === n));
    return [head, adminBanner(), errBanner("ids"),
        h("div", { class: "panel" },
            h("div", { class: "toolbar" },
                btn("Create group", () => groupModal(), { kind: "primary", ic: "plus" }),
                btn("Delete", () => deleteGroups(sel), { kind: "danger", ic: "trash", disabled: !sel.length }),
                h("span", { class: "spacer" }), searchBox("groups", "Search groups")),
            h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, selHeader("groups", rows.filter(g => g.name !== "sudo").map(g => g.name)),
                    h("th", {}, "Group name"), h("th", {}, "GID"), h("th", {}, "Members"), h("th", {}))),
                h("tbody", {}, rows.map(g => h("tr", { class: S.sel.groups.has(g.name) ? "sel" : "" },
                    selCell("groups", g.name, g.name === "sudo"),
                    h("td", {}, h("div", { class: "name" }, groupLabel(g.name)),
                        g.name === "sudo" ? h("div", { class: "sub" }, "sudo – full admin rights")
                            : g.primaryOf.length ? h("div", { class: "sub" }, `Personal group of ${g.primaryOf.join(", ")}`) : null),
                    h("td", { class: "mono" }, g.gid),
                    h("td", {}, h("div", { class: "tags" }, g.members.length ? g.members.map(m => badge(m)) : h("span", { class: "muted" }, "—"))),
                    h("td", { class: "act" },
                        iconBtn("edit", "Edit members", () => groupModal(g)),
                        g.name !== "sudo" ? iconBtn("trash", "Delete", () => deleteGroups([g.name]), "danger") : null)))))),
    ];
};

function groupModal(g) {
    const isNew = !g;
    const m = { name: g?.name || "", members: new Set(g?.members || []) };
    openModal({
        title: isNew ? "Create group" : `Edit group – ${groupLabel(g.name)}`,
        saveLabel: isNew ? "Create" : "Save",
        render: () => h("div", { class: "form" },
            field("Group name", textIn(m, "name", { readOnly: !isNew, spellcheck: "false" })),
            g?.name === "sudo" ? h("div", { class: "full banner warn" }, icon("warn"),
                h("div", { class: "txt" }, "Members of this group have full administrator rights on the server.")) : null,
            field("Members", S.ids.users.length ? h("div", { class: "pick" }, S.ids.users.map(u => h("label", { class: "check" },
                h("input", { type: "checkbox", checked: m.members.has(u.name), onchange: e => e.target.checked ? m.members.add(u.name) : m.members.delete(u.name) }),
                u.name, u.fullname ? h("span", { class: "muted" }, u.fullname) : null))) : helpText("No users yet."))),
        onSave: async () => {
            if (isNew) await NAS.createGroup(m.name, [...m.members]);
            else await NAS.setGroupMembers(g.name, [...m.members], S.self);
            toast(isNew ? `Group ${m.name} created` : `Group ${groupLabel(g.name)} updated`);
            await load("ids");
        },
    });
}

function deleteGroups(names) {
    confirmModal(names.length > 1 ? `Delete ${names.length} groups` : `Delete group ${names[0]}`,
        `Delete ${names.join(", ")}? Users stay, but lose the permissions these groups gave them.`, "Delete",
        async () => {
            for (const n of names) { await NAS.deleteGroup(n); S.sel.groups.delete(n) }
            toast(`Deleted ${names.join(", ")}`);
            await load("ids");
        });
}

/* ----- Shared folders ----- */

const ACCESS_LABEL = { none: "No access", ro: "Read only", rw: "Read/Write", deny: "Deny" };

function exportFor(path) {
    return S.nfs?.exports.find(e => e.path === path.replace(/\/+$/, ""));
}

function nfsClientsCell(path) {
    if (S.err.nfs || !S.nfs)
        return h("td", { class: "muted", title: S.err.nfs || "" }, S.err.nfs ? "Unavailable" : "Loading…");
    const normalized = path.replace(/\/+$/, "") || "/";
    const external = (S.nfs.active || S.nfs.primary) === "ganesha" ? S.nfs.ganeshaSystem : S.nfs.system;
    const rules = [...S.nfs.exports, ...(external || [])]
        .filter(e => (e.path.replace(/\/+$/, "") || "/") === normalized)
        .flatMap(e => e.rules);
    const labels = [...new Set(rules.map(r => `${r.host} · ${r.rw ? "RW" : "RO"}`))];
    return h("td", {}, labels.length ? h("div", { class: "tags" }, labels.map(label => badge(label, "info")))
        : h("span", { class: "muted" }, "—"));
}

function sortedShares(shares, sort, sizes) {
    const value = s => {
        switch (sort.key) {
            case "name": return s.name || "";
            case "path": return s.path || "";
            case "size": {
                const measured = sizes[s.path];
                return measured?.state === "ok" && Number.isFinite(measured.bytes) ? measured.bytes : null;
            }
            case "access": return ACCESS_LABEL[s.everyone] || "";
            case "features": return [
                s.hidden && "Hidden", s.guest && "Guest", s.recycle && "Recycle bin",
                s.timeMachine && "Time Machine", s.path && exportFor(s.path) && "NFS",
                s.source !== "registry" && "smb.conf",
            ].filter(Boolean).join(", ");
            default: return s.name || "";
        }
    };
    return shares.slice().sort((a, b) => {
        const av = value(a), bv = value(b);
        if (av === null || bv === null) {
            if (av === null && bv !== null) return 1;
            if (bv === null && av !== null) return -1;
        }
        const cmp = typeof av === "number" && typeof bv === "number" ? av - bv
            : String(av ?? "").localeCompare(String(bv ?? ""), undefined, { sensitivity: "base", numeric: true });
        return (cmp * (sort.direction === "desc" ? -1 : 1)) ||
            (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base", numeric: true });
    });
}

PAGES.shares = () => {
    const head = pageHead("Shared Folders", "Folders shared over the network, and who can use them.");
    if (!S.shares) {
        const e = S.err.shares;
        return [head, adminBanner(), e ? h("div", { class: "banner bad" }, icon("warn"), h("div", { class: "txt" },
            S.admin === false ? "Shared folders can only be read with administrative access." : e)) : loading()];
    }
    const rows = sortedShares(S.shares.shares.filter(s => matches(S.q.shares, s.name, s.path, s.comment)), S.shareSort, S.sizes);
    const sel = [...S.sel.shares].filter(n => S.shares.shares.some(s => s.name === n && s.source === "registry"));
    return [head, adminBanner(), errBanner("shares"),
        S.shares.registryEnabled ? null : h("div", { class: "banner warn" }, icon("warn"), h("div", { class: "txt" },
            h("b", {}, "Shares created here won't be active. "), "Add ", h("code", {}, "include = registry"),
            " to the [global] section of /etc/samba/smb.conf.")),
        h("div", { class: "panel" },
            h("div", { class: "toolbar" },
                btn("Create shared folder", () => shareModal(), { kind: "primary", ic: "plus" }),
                btn("Export shares", exportShareList, { ic: "download", disabled: S.admin !== true }),
                btn("Delete", () => deleteShares(sel), { kind: "danger", ic: "trash", disabled: !sel.length }),
                btn("Calculate sizes", () => measureSizes(rows.map(s => s.path)), { ic: "refresh", disabled: !rows.some(s => s.path) || rows.every(s => S.sizes[s.path]?.state === "pending") }),
                h("span", { class: "spacer" }), searchBox("shares", "Search folders")),
            h("div", { class: "panel-body help" }, "Share export contains paths, access rules and selected Samba settings, not passwords or a complete restorable Samba/NFS configuration. Keep it private."),
            rows.length ? h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, selHeader("shares", rows.filter(s => s.source === "registry").map(s => s.name)),
                    shareSortHeader("Share name", "name"), shareSortHeader("Path", "path"),
                    shareSortHeader("Size", "size"), shareSortHeader("Everyone access", "access"),
                     h("th", {}, "NFS Clients"), shareSortHeader("Features", "features"), h("th", {}))),
                h("tbody", {}, rows.map(s => {
                    const editable = s.source === "registry";
                    const rules = Object.keys(s.perms).length;
                    return h("tr", { class: S.sel.shares.has(s.name) ? "sel" : "" },
                        selCell("shares", s.name, !editable),
                        h("td", {}, h("div", { class: "name" }, s.name), h("div", { class: "sub" }, s.comment || "—")),
                        h("td", { class: "mono" }, s.path),
                        sizeCell(s),
                         h("td", {}, h("div", {}, `Everyone: ${ACCESS_LABEL[s.everyone]}`),
                             rules ? h("div", { class: "sub" }, `${rules} user/group rule${rules > 1 ? "s" : ""}`) : null),
                         nfsClientsCell(s.path),
                        h("td", {}, h("div", { class: "tags" },
                            s.hidden ? badge("Hidden") : null,
                            s.guest ? badge("Guest", "warn") : null,
                            s.recycle ? badge("Recycle bin", "info") : null,
                            s.timeMachine ? badge("Time Machine", "info") : null,
                            exportFor(s.path) ? badge("NFS", "ok") : null,
                            editable ? null : badge("smb.conf"))),
                        h("td", { class: "act" }, [
                            iconBtn("info", "Show filesystem permissions", () => showFolderPermissions(s)),
                            ...(editable ? [
                            iconBtn("edit", "Edit", () => shareModal(s)),
                            iconBtn("lock", "Edit permissions", () => shareModal(s, "perm")),
                            iconBtn("trash", "Delete", () => deleteShares([s.name]), "danger"),
                            ] : [h("span", { class: "sub", title: "Defined directly in /etc/samba/smb.conf" }, "Read-only")])]));
                }))
            ) : h("div", { class: "empty" }, S.q.shares ? "No folders match." : "No shared folders yet.")),
    ];
};

function showFolderPermissions(share) {
    const st = { result: null, error: "" };
    const ctl = openModal({ title: `Filesystem permissions – ${share.name}`, saveLabel: null,
        render: () => [
            h("p", {}, "Read-only view of the folder itself. Samba share rules and filesystem permissions both affect access; this is not an effective-access test."),
            h("p", { class: "mono" }, share.path),
            st.error ? h("div", { class: "banner bad" }, st.error) : st.result
                ? [h("pre", {}, st.result.stat), h("pre", {}, st.result.acl)] : h("p", {}, "Loading…"),
        ] });
    NAS.folderPermissions(share.path, S.admin === true).then(result => { st.result = result; ctl.draw() },
        err => { st.error = err.message; ctl.draw() });
}

function suggestBase() {
    const paths = (S.shares?.shares || []).map(s => s.path).filter(Boolean);
    if (!paths.length) return "/srv";
    const parent = p => p.replace(/\/[^/]+\/?$/, "") || "/";
    const first = parent(paths[0]);
    return paths.every(p => parent(p) === first) && first !== "/" ? first : "/srv";
}

function permMatrix(m, redraw) {
    const f = m._filter;
    const principals = [
        ...S.ids.users.map(u => ({ id: u.name, label: u.name, sub: u.fullname, type: "User" })),
        ...S.ids.groups.map(g => ({ id: `@${g.name}`, label: groupLabel(g.name), sub: g.name === "sudo" ? "sudo" : "", type: "Group" })),
    ];
    for (const id of Object.keys(m.perms))
        if (!principals.some(p => p.id === id)) principals.push({ id, label: id.replace(/^@/, ""), sub: "no longer exists", type: id.startsWith("@") ? "Group" : "User" });
    const shown = principals.filter(p => (f.type === "all" || p.type === f.type) && matches(f.q, p.label, p.sub));
    const cell = (p, acc) => h("td", { class: "c" }, h("input", {
        type: "checkbox", checked: m.perms[p.id] === acc, "aria-label": `${p.label}: ${ACCESS_LABEL[acc]}`,
        onchange: e => { if (e.target.checked) m.perms[p.id] = acc; else delete m.perms[p.id]; redraw() },
    }));
    const evCell = acc => h("td", { class: "c" }, h("input", {
        type: "radio", name: "everyone", checked: m.everyone === acc, "aria-label": `Everyone else: ${ACCESS_LABEL[acc]}`,
        onchange: () => { m.everyone = acc; redraw() },
    }));
    return [
        h("div", { class: "perm-filter" },
            selectIn(f, "type", [["all", "Users and groups"], ["User", "Users"], ["Group", "Groups"]], redraw),
            h("div", { class: "search" }, icon("search"),
                h("input", { type: "search", placeholder: "Filter", value: f.q, "data-fk": "permq", oninput: e => { f.q = e.target.value; redraw(); const el = document.querySelector('[data-fk="permq"]'); el?.focus(); el?.setSelectionRange(f.q.length, f.q.length) } }))),
        h("div", { class: "perm-wrap" }, h("table", { class: "perm" },
            h("thead", {}, h("tr", {}, h("th", {}, "Name"), h("th", {}, "Type"),
                h("th", { class: "c" }, "Read only"), h("th", { class: "c" }, "Read/Write"), h("th", { class: "c" }, "Deny"))),
            h("tbody", {},
                h("tr", { class: "everyone" }, h("td", {}, "Everyone else"), h("td", {}, h("span", { class: "muted" }, "all signed-in users")),
                    evCell("ro"), evCell("rw"), h("td", { class: "c" }, h("label", { class: "check" },
                        h("input", { type: "radio", name: "everyone", checked: m.everyone === "none", onchange: () => { m.everyone = "none"; redraw() } }), "No access"))),
                shown.map(p => h("tr", {},
                    h("td", {}, h("span", { class: "name" }, p.label), p.sub ? h("span", { class: "muted" }, "  ", p.sub) : null),
                    h("td", {}, p.type), cell(p, "ro"), cell(p, "rw"), cell(p, "deny")))))),
        h("div", { class: "checks" },
            h("p", { class: "help" }, "Deny always wins. Read/Write beats Read only. The folder's Linux permissions must also allow access."),
            checkIn(m, "guest", "Allow guest access (no password) – uses the “Everyone else” level")),
    ];
}

/* ----- NFS server choice (kernel NFS or NFS-Ganesha), exports kept in sync for both ----- */

const NFS_SERVERS = [
    { id: "kernel", name: "Kernel NFS server", unit: "nfs-server.service", pkg: "nfs-kernel-server", desc: "Built into Linux. NFSv3 and NFSv4." },
    { id: "ganesha", name: "NFS-Ganesha", unit: "nfs-ganesha.service", pkg: "nfs-ganesha", desc: "User-space server, configured under /etc/ganesha." },
];
const nfsName = id => NFS_SERVERS.find(x => x.id === id)?.name || "No NFS server";

// One line for the share dialog's NFS tab.
function nfsAppliesNote() {
    const n = S.nfs;
    if (!n?.servers) return null;
    return h("p", { class: "help" }, n.active
        ? `Applied to ${nfsName(n.active)} (running). Kept in sync for both NFS servers.`
        : "No NFS server is running. Exports are saved for both servers and apply once one is started.");
}

function nfsServerPanel() {
    const n = S.nfs;
    if (!n?.servers) return null;
    const g = n.ganesha;
    const fileOf = id => id === "ganesha" ? g.file : n.file;
    const other = n.primary === "ganesha" ? "kernel" : "ganesha";
    const status = srv => !srv.supported ? badge("Unavailable in LXC", "bad") : !srv.installed ? badge("Not installed")
        : srv.active ? badge("Running", "ok") : srv.masked ? badge("Masked") : badge("Stopped");
    const busy = S.installing.size > 0 || S.nfsSwitching;
    const syncBtn = () => btn("Sync now", () => act(() => NAS.saveNfs(n.exports), "NFS exports synced", "nfs"), { disabled: S.admin === false || busy });

    let sync;
    if (!g.configured)
        sync = h("div", { class: "sub" }, `Exports are written to ${n.file}. Install NFS-Ganesha to also keep its configuration in sync.`);
    else if (g.err)
        sync = h("div", { class: "row" }, h("span", { class: "dot bad" }), h("span", {}, `Can't generate the other server's configuration: ${g.err}`));
    else if (!g.included && n.primary === "kernel" && n.recommended === "ganesha")
        sync = h("div", { class: "row" }, h("span", { class: "dot bad" }),
            h("span", {}, `NFS-Ganesha isn't set up yet (${g.file} isn't included from ${g.conf}).`), syncBtn());
    else
        sync = h("div", { class: "row" }, h("span", { class: `dot ${g.inSync ? "ok" : "bad"}` }),
            h("span", {}, g.inSync ? "In sync. " : `${nfsName(other)}'s configuration differs. `,
                h("b", {}, `Primary: ${nfsName(n.primary)}`), n.active === n.primary ? " (running)" : "",
                ` — exports are read from ${fileOf(n.primary)} and copied to ${fileOf(other)}.`),
            g.inSync ? null : syncBtn());

    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("nfs"), "NFS server", h("span", { class: "muted" }, " · only one can run at a time")),
        n.env?.lxc ? h("div", { class: "panel-body" }, h("div", { class: "banner info" }, icon("info"), h("div", { class: "txt" },
            h("b", {}, "Running in an LXC container. "), "The kernel NFS server can't run here, so NFS-Ganesha is used. ",
            "Its exports are still written for the kernel server, in case this system moves to a VM or bare metal."))) : null,
        h("table", { class: "grid" },
            h("tbody", {}, NFS_SERVERS.map(x => {
                const srv = n.servers[x.id];
                const inUse = n.active === x.id;
                return h("tr", { class: inUse ? "sel" : !srv.supported ? "off" : "" },
                    h("td", {}, h("div", { class: "name" }, x.name, " ",
                        inUse ? badge("In use", "info") : null, " ",
                        n.recommended === x.id ? badge("Recommended", "ok") : null),
                        h("div", { class: "sub" }, srv.supported ? `${x.desc} · ${x.unit}` : "Needs the host kernel's nfsd, which LXC containers can't use.")),
                    h("td", {}, status(srv)),
                    h("td", { class: "act" },
                        !srv.supported || inUse ? null
                            : !srv.installed
                                ? btn(S.installing.has(x.pkg) ? "Installing…" : `Install ${x.pkg}`, () => installService({ unit: x.unit, pkg: x.pkg }),
                                    { ic: "download", disabled: S.admin === false || busy })
                                : btn(S.nfsSwitching === x.id ? "Switching…" : "Use this server", () => switchNfsModal(x.id),
                                    { kind: "primary", disabled: S.admin === false || busy })));
            }))),
        h("div", { class: "panel-body" }, sync));
}

function switchNfsModal(id) {
    const other = id === "kernel" ? "ganesha" : "kernel";
    const otherOn = S.nfs?.servers[other]?.installed;
    openModal({
        title: `Use ${nfsName(id)}`, size: "small", saveLabel: "Switch",
        render: () => h("div", {},
            h("p", {}, `Both servers' configuration is brought up to date first, then:`),
            h("ul", {},
                otherOn ? h("li", {}, `${nfsName(other)} is stopped and disabled${other === "kernel" ? " (and masked, so it can't start alongside Ganesha)" : ""}.`) : null,
                h("li", {}, `${nfsName(id)} is ${id === "kernel" ? "unmasked, " : ""}enabled and started.`)),
            h("p", { class: "muted" }, "Connected NFS clients are interrupted briefly and may need to remount. If the new server doesn't start, the previous one is turned back on.")),
        onSave: async () => {
            S.nfsSwitching = id; render();
            act(() => NAS.switchNfs(id), `NFS is now served by ${nfsName(id)}`, "nfs", "services")
                .finally(() => { S.nfsSwitching = null; render() });
        },
    });
}

function nfsRules(m, redraw) {
    if (!S.nfs) return h("div", { class: "banner bad" }, icon("warn"), h("div", { class: "txt" }, S.err.nfs || "NFS settings unavailable."));
    return [
        nfsAppliesNote(),
        h("p", { class: "help" }, "Let Linux/Unix computers mount this folder over NFS. Clients are IP addresses, networks (192.168.1.0/24), hostnames or * for any."),
        m.nfs.length ? h("table", { class: "perm" },
            h("thead", {}, h("tr", {}, h("th", {}, "Client"), h("th", {}, "Permission"), h("th", {}, "Root access"), h("th", {}, "Insecure ports"), h("th", {}))),
            h("tbody", {}, m.nfs.map((r, i) => h("tr", {},
                h("td", {}, textIn(r, "host", { placeholder: "192.168.1.0/24", spellcheck: "false" })),
                h("td", {}, h("select", { onchange: e => r.rw = e.target.value === "rw" },
                    h("option", { value: "ro", selected: r.rw ? null : "" }, "Read only"),
                    h("option", { value: "rw", selected: r.rw ? "" : null }, "Read/Write"))),
                h("td", {}, selectIn(r, "squash", [["root_squash", "Map root to nobody"], ["no_root_squash", "Allow root"], ["all_squash", "Map everyone to nobody"]])),
                h("td", { class: "c" }, h("input", { type: "checkbox", checked: r.insecure, "aria-label": "Allow insecure ports (needed by macOS)", onchange: e => r.insecure = e.target.checked })),
                h("td", { class: "act" }, iconBtn("trash", "Remove client", () => { m.nfs.splice(i, 1); redraw() }, "danger")))))
        ) : h("div", { class: "empty" }, "NFS is off for this folder."),
        h("div", { class: "row" }, btn("Add client", () => { m.nfs.push({ host: "", rw: true, squash: "root_squash", insecure: false, extra: [] }); redraw() }, { ic: "plus" })),
    ];
}

/* Folder picker: browses the server's directories (as root when admin access is on). */
function browseFolder(start, onPick) {
    const st = { path: "/", typed: "/", dirs: null, err: "", hidden: false, filter: "", fallback: "" };
    let redraw = () => { }, token = 0;
    const join = (p, d) => p === "/" ? `/${d}` : `${p}/${d}`;
    const parent = p => { const i = p.lastIndexOf("/"); return i > 0 ? p.slice(0, i) : "/" }; // always shrinks, ends at "/"
    const clean = p => (p || "").trim().replace(/\/+$/, "") || "/";

    async function go(p, fallback = false) {
        const my = ++token;
        p = clean(p);
        Object.assign(st, { path: p, typed: p, dirs: null, err: "", filter: "", fallback: "" });
        redraw();
        for (;;) {
            try {
                const dirs = await NAS.listDirs(st.path, S.admin === true);
                if (my === token) { st.dirs = dirs; redraw() }
                return;
            } catch (e) {
                if (my !== token) return;
                // On open, walk up to the nearest folder that exists.
                if (fallback && st.path !== "/") { st.fallback = p; st.path = st.typed = parent(st.path); continue }
                st.dirs = []; st.err = e.message; redraw();
                return;
            }
        }
    }

    function crumbs() {
        const parts = st.path.split("/").filter(Boolean);
        const out = [h("button", { class: "linkbtn", type: "button", onclick: () => go("/") }, "/")];
        parts.forEach((part, i) => {
            if (i) out.push(h("span", { class: "muted" }, "/"));
            out.push(h("button", { class: "linkbtn", type: "button", onclick: () => go("/" + parts.slice(0, i + 1).join("/")) }, part));
        });
        return h("div", { class: "crumbs" }, out);
    }

    openModal({
        title: "Choose a folder", saveLabel: "Select folder",
        render: draw => {
            redraw = draw;
            const shown = (st.dirs || []).filter(d => (st.hidden || !d.startsWith(".")) && d.toLowerCase().includes(st.filter.toLowerCase()));
            const shortcuts = [...new Set([...mountedPaths(), ...(S.shares?.shares || []).map(s => s.path).filter(Boolean)])];
            return h("div", { class: "browser" },
                h("div", { class: "row" }, h("span", { class: "muted" }, "Quick locations:"),
                    shortcuts.map(p => btn(p, () => go(p), { kind: "small" }))),
                h("div", { class: "pathrow" },
                    iconBtn("up", "Parent folder", () => go(parent(st.path))),
                    h("input", {
                        type: "text", value: st.typed, spellcheck: "false", "aria-label": "Folder path",
                        oninput: e => { st.typed = e.target.value },
                        onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); go(st.typed) } },
                    }),
                    btn("Go", () => go(st.typed)),
                    iconBtn("refresh", "Refresh folder", () => go(st.path))),
                crumbs(),
                st.fallback ? h("div", { class: "banner warn" }, icon("warn"), h("div", { class: "txt" },
                    `Could not open ${st.fallback}; showing ${st.path} instead. Navigate to a folder or confirm this location.`,
                    btn("Use this location", () => go(st.path), { kind: "small" }))) : null,
                h("input", { type: "search", class: "folder-filter", value: st.filter, placeholder: "Filter folders in this location", "aria-label": "Filter folders",
                    oninput: e => {
                        const value = e.target.value, pos = e.target.selectionStart;
                        st.filter = value; draw();
                        const input = document.querySelector(".folder-filter");
                        if (input) { input.focus(); input.setSelectionRange(pos, pos) }
                    } }),
                h("div", { class: "dirlist" },
                    st.dirs === null ? h("div", { class: "muted pad" }, "Loading…")
                        : st.err ? h("div", { class: "banner bad" }, icon("warn"), h("div", { class: "txt" }, st.err))
                            : shown.length ? shown.map(d => h("button", { class: "dir", type: "button", title: join(st.path, d), onclick: () => go(join(st.path, d)) }, icon("folder"), h("span", {}, d),
                                (S.shares?.shares || []).some(s => s.path === join(st.path, d)) ? badge("Shared", "info") : null))
                                : h("div", { class: "muted pad" }, st.filter ? "No matching folders." : "No subfolders.")),
                h("div", { class: "row between" },
                    checkIn(st, "hidden", "Show hidden folders", draw),
                    h("span", { class: "help" }, "Selected: ", h("code", {}, st.path))),
                S.admin === false ? helpText("Limited access: folders you can't read aren't listed.") : null);
        },
        onSave: async () => {
            if (st.err || st.dirs === null) throw new Error("Choose a folder that exists and wait for it to load.");
            if (st.fallback) throw new Error("Confirm the fallback location or navigate to the folder you want.");
            onPick(NAS.normPath(st.path)); // rejects system folders
        },
    });
    go(start, true);
}

function shareModal(s, startTab) {
    const isNew = !s;
    const m = isNew
        ? { name: "", comment: "", path: suggestBase() + "/", everyone: "none", perms: S.self ? { [S.self]: "rw" } : {}, guest: false, hidden: false, recycle: true, timeMachine: false, tmMaxSize: "", vfs: [], params: {} }
        : { ...structuredClone({ ...s, params: undefined }), params: s.params };
    m._filter = { type: "all", q: "" };
    m.smbEncryption ??= "";
    m.smbAccessEnum ??= "";
    const smbShareOptions = (key, options) => {
        const value = m[key];
        return selectIn(m, key, options.some(([v]) => v === value) ? options
            : [...options, [value, `Keep existing setting (${value})`]]);
    };
    const folder = { create: true, group: "" };
    const origExport = !isNew ? exportFor(s.path) : null;
    m.nfs = structuredClone(origExport?.rules || []);
    const origNfs = JSON.stringify(m.nfs);
    let pathTouched = !isNew;

    const tabs = [
        {
            id: "general", label: "General", render: () => h("div", { class: "form" },
                field("Folder name", textIn(m, "name", {
                    readOnly: !isNew, spellcheck: "false", "data-fk": "sharename",
                    onedit: () => {
                        if (pathTouched) return;
                        m.path = `${suggestBase()}/${m.name}`;
                        const p = document.querySelector('[data-fk="sharepath"]');
                        if (p) p.value = m.path;
                    },
                }), isNew ? helpText("The name people see on the network. Can't be changed later.") : null),
                field("Description", textIn(m, "comment")),
                field("Path", h("div", { class: "pathrow" },
                    textIn(m, "path", { spellcheck: "false", "data-fk": "sharepath", onedit: () => { pathTouched = true } }),
                    btn("Browse…", () => browseFolder(m.path, p => {
                        m.path = p; pathTouched = true;
                        const el = document.querySelector('[data-fk="sharepath"]');
                        if (el) el.value = p;
                    }), { ic: "folder" }))),
                isNew ? [
                    field("", checkIn(folder, "create", "Create the folder if it doesn't exist")),
                    field("Folder owner group", selectIn(folder, "group", [["", "Leave unchanged"], ...S.ids.groups.filter(g => g.name !== "sudo").map(g => [g.name, g.name])]),
                        helpText("Gives this group read/write on disk (chgrp + chmod 2770). Recommended, so the permissions below actually work.")),
                ] : null),
        },
        { id: "perm", label: "Permissions", render: redraw => permMatrix(m, redraw) },
        {
            id: "smb", label: "SMB", render: () => h("div", { class: "form" },
                field("SMB encryption", smbShareOptions("smbEncryption", [
                    ["", "Inherit server setting"], ["required", "Require encryption"],
                ]), helpText("Clients need SMB 3 encryption support to open this share.")),
                field("Share visibility", smbShareOptions("smbAccessEnum", [
                    ["", "Inherit server setting"], ["yes", "Hide from users without access"], ["no", "Do not filter by access"],
                ]), helpText("Filters share listings based on Samba share permissions. It does not change who can access the share."))),
        },
        {
            id: "adv", label: "Advanced", render: redraw => h("div", { class: "form" },
                field("Network browsing", checkIn(m, "hidden", "Hide this folder (users must type its name)")),
                field("Recycle bin", checkIn(m, "recycle", "Keep deleted files in .recycle instead of deleting them")),
                field("Time Machine", checkIn(m, "timeMachine", "Use as a Time Machine backup destination for Macs", redraw),
                    m.timeMachine ? helpText("Also adds macOS compatibility (catia, fruit, streams_xattr).") : null),
                m.timeMachine ? field("Backup size limit", textIn(m, "tmMaxSize", { placeholder: "e.g. 2T (empty = no limit)" })) : null),
        },
        { id: "nfs", label: "NFS", render: redraw => nfsRules(m, redraw) },
    ];
    if (startTab) { const t = tabs.find(x => x.id === startTab); tabs.splice(tabs.indexOf(t), 1); tabs.unshift(t) }

    openModal({
        title: isNew ? "Create shared folder" : `Edit shared folder – ${s.name}`, size: "wide", tabs,
        saveLabel: isNew ? "Create" : "Save",
        onSave: async () => {
            const perms = m.perms;
            await NAS.saveShare({ ...m, perms }, isNew, isNew ? folder : null);
            const nfsChanged = JSON.stringify(m.nfs) !== origNfs || (origExport && NAS.normPath(m.path) !== origExport.path);
            if (S.nfs && nfsChanged) {
                const path = NAS.normPath(m.path);
                const list = S.nfs.exports.filter(e => e !== origExport && e.path !== path);
                if (m.nfs.length) list.push({ path, rules: m.nfs.map(r => ({ ...r, host: r.host.trim() })) });
                try { await NAS.saveNfs(list) } catch (e) {
                    await load("shares", "nfs");
                    throw new Error(`Folder saved, but NFS failed: ${e.message}`);
                }
            }
            toast(isNew ? `Shared folder ${m.name} created` : `Shared folder ${s.name} saved`);
            await load("shares", "nfs");
        },
    });
}

function deleteShares(names) {
    const o = { nfs: true };
    const withNfs = names.map(n => S.shares.shares.find(s => s.name === n)).filter(s => s && exportFor(s.path));
    confirmModal(names.length > 1 ? `Delete ${names.length} shared folders` : `Delete shared folder ${names[0]}`,
        `Stop sharing ${names.join(", ")}? The folders and their files stay on disk.`, "Stop sharing",
        async () => {
            for (const n of names) { await NAS.deleteShare(n); S.sel.shares.delete(n) }
            if (o.nfs && withNfs.length) await NAS.saveNfs(S.nfs.exports.filter(e => !withNfs.some(s => exportFor(s.path) === e)));
            toast(`Stopped sharing ${names.join(", ")}`);
            await load("shares", "nfs");
        },
        withNfs.length ? checkIn(o, "nfs", "Also remove their NFS exports") : null);
}

/* ----- SMB / NFS / services ----- */

function installService(s) {
    openModal({
        title: `Install ${s.pkg}`, size: "small", saveLabel: "Install",
        render: () => h("p", {}, `This installs the ${s.pkg} package (and anything it needs) from your configured package sources. ` +
            "On Ubuntu the service usually starts automatically once installed."),
        onSave: async () => {
            S.installing.add(s.pkg); render();
            // Not awaited: the dialog closes and progress shows in the service row.
            act(() => NAS.installService(s.unit), `${s.pkg} installed`, "services", "shares", "nfs")
                .finally(() => { S.installing.delete(s.pkg); render() });
        },
    });
}

function serviceCard(units, showBindings = false) {
    if (!S.services) return h("div", { class: "panel" }, errBanner("services") || loading());
    const list = S.services.filter(s => units.includes(s.key));
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("power"), "Services"),
        h("table", { class: "grid" },
            h("thead", {}, h("tr", {}, h("th", {}, "Service"), h("th", {}, "Status"), h("th", {}, "Starts at boot"),
                showBindings ? h("th", {}, "Configured binding") : null, h("th", {}))),
            h("tbody", {}, list.map(s => {
                const binding = showBindings ? S.bindings?.find(b => b.units.includes(s.unit)) : null;
                return h("tr", {},
                h("td", {}, h("div", { class: "name" }, s.label), h("div", { class: "sub" }, `${s.desc} · ${s.unit}`),
                    s.alternatives?.length ? h("div", { class: "sub" }, `Also present: ${s.alternatives.join(", ")}`) : null),
                h("td", {}, !s.installed ? badge("Not installed") : s.enabled === "masked"
                    ? h("span", { title: `${s.unit} is masked (deliberately disabled). Unmask it with: systemctl unmask ${s.unit}` }, badge("Masked", "bad"))
                    : h("span", { class: "row" }, h("span", { class: `dot ${s.active === "active" ? "ok" : s.active === "failed" ? "bad" : ""}` }),
                        s.active === "active" ? "Running" : s.active === "failed" ? "Failed" : "Stopped")),
                h("td", {}, s.installed ? switchIn(s.enabled === "enabled", on =>
                    act(() => NAS.serviceAction(s.unit, on ? "enable" : "disable"), `${s.label} ${on ? "enabled" : "disabled"}`, "services"),
                    S.admin === false || s.enabled === "masked" || s.enabled === "static") : null),
                showBindings ? h("td", {},
                    h("div", {}, s.installed ? bindingText(binding) : "—"),
                    binding?.installed && binding.supported ? btn("Configure", () => bindingModal(binding),
                        { disabled: S.admin !== true }) : null) : null,
                h("td", { class: "act" }, !s.installed ? (s.pkg ? btn(S.installing.has(s.pkg) ? "Installing…" : `Install ${s.pkg}`, () => installService(s),
                    { kind: "primary", ic: "download", disabled: S.admin === false || S.installing.size > 0 }) : null)
                    : s.enabled !== "masked" ? [
                    s.active === "active"
                        ? btn("Stop", () => confirmModal(`Stop ${s.label}`, `Stopping ${s.label} can disconnect clients. It will not change whether the service starts at boot.`, "Stop",
                            async () => { await NAS.serviceAction(s.unit, "stop"); await load("services") }), { disabled: S.admin === false })
                        : btn("Start", () => act(() => NAS.serviceAction(s.unit, "start"), `${s.label} started`, "services"), { disabled: S.admin === false }),
                    " ",
                    btn("Restart", () => confirmModal(`Restart ${s.label}`, `Restarting ${s.label} can disconnect clients.`, "Restart",
                        async () => { await NAS.serviceAction(s.unit, "restart"); await load("services") }), { disabled: S.admin === false || s.active !== "active" }),
                ] : null));
            }))));
}

const UNRESTRICTED_BINDING = "0.0.0.0/0 (all IPv4 interfaces)";

function interfaceBindingLabel(target) {
    return `${target.name} (${target.addresses.join(", ") || "no IP address"})`;
}

function bindingText(binding) {
    if (!binding) return "Unavailable";
    if (!binding.installed) return "—";
    if (!binding.supported) return "Not supported";
    if (binding.mode !== "restricted") return UNRESTRICTED_BINDING;
    return binding.entries.map(value => {
        const target = binding.targets.find(t => t.name === value || t.addresses.includes(value));
        return target ? (target.name === value ? interfaceBindingLabel(target) : `${target.name} (${value})`) : value;
    }).join(", ");
}

function bindingModal(b) {
    const single = b.spec.max === 1;
    const current = b.mode === "restricted" ? b.entries : [];
    const targets = b.targets.map(target => {
        const addresses = target.addresses;
        const value = b.spec.allowInterface ? target.name
            : addresses.find(address => current.includes(address)) || addresses.find(address => !address.includes(":")) || addresses[0];
        return { label: interfaceBindingLabel(target), value, hint: !b.spec.allowInterface && value ? `Binds to ${value}` : "" };
    });
    const values = new Set(targets.map(target => target.value));
    const existing = current.filter(value => !values.has(value))
        .map(value => ({ label: value, value, hint: "Existing binding" }));
    const selected = new Set(current);
    let restricted = b.mode === "restricted";
    const external = restricted && b.source !== "Storage Console";
    openModal({
        title: `${b.label} — Network binding`, saveLabel: "Apply binding", kind: "primary",
        render: () => {
            const preview = h("span", { "aria-live": "polite" });
            const updatePreview = () => {
                preview.textContent = restricted ? [...selected].join(", ") || "Select an interface"
                    : external ? "Existing external restriction remains" : UNRESTRICTED_BINDING;
            };
            const inputs = [];
            const choices = h("fieldset", { class: "binding-interface", disabled: !restricted },
                h("legend", {}, single ? "Choose one interface" : "Choose interfaces"),
                [...targets, ...existing].map(target => {
                    const input = h("input", { type: single ? "radio" : "checkbox", name: "binding-target",
                        checked: selected.has(target.value), disabled: !target.value, value: target.value,
                        onchange: event => {
                            if (single) selected.clear();
                            if (event.target.checked) selected.add(target.value);
                            else selected.delete(target.value);
                            if (single) inputs.forEach(other => { other.checked = selected.has(other.value) });
                            updatePreview();
                        },
                    });
                    inputs.push(input);
                    return h("label", { class: "binding-choice" }, input, target.label,
                        target.hint ? h("small", {}, target.hint) : null);
                }),
                b.targetError ? helpText(`Interface detection failed: ${b.targetError}`) : null,
                !targets.length && !b.targetError ? helpText("No interfaces detected.") : null);
            updatePreview();
            return h("div", { class: "binding-editor" },
                h("div", { class: "binding-summary" },
                    h("div", {}, h("strong", {}, "Current binding"), bindingText(b)),
                    h("div", {}, h("strong", {}, "Proposed binding"), preview)),
                h("label", { class: "binding-choice" }, h("input", { type: "checkbox", checked: restricted,
                    onchange: event => { restricted = event.target.checked; choices.disabled = !restricted; updatePreview(); },
                }), "Restrict to selected interfaces"),
                choices,
                external ? helpText(`This service has a restriction in ${b.source}. Clearing the checkbox only removes Storage Console settings.`) : null,
                h("div", { class: "binding-impact" }, b.spec.warning));
        },
        onSave: async () => {
            if (!restricted && external) throw new Error(`Remove the existing restriction in ${b.source} to allow all interfaces.`);
            const next = [...selected];
            if (restricted && b.mode === "restricted" && next.length === current.length &&
                current.every(value => selected.has(value))) return;
            if (restricted && (!next.length || next.length > b.spec.max))
                throw new Error(single ? "Choose one binding target." : `Choose between 1 and ${b.spec.max} targets.`);
            if (!restricted && b.mode === "all") return;
            await NAS.saveBinding(b.key, restricted ? "restricted" : "all", next.join("\n"));
            toast(`Network binding updated for ${b.label}`);
            await load("bindings", "services");
        },
    });
}

function bindingPanel(keys) {
    if (!S.bindings) return h("div", { class: "panel" }, errBanner("bindings") || loading());
    const list = keys ? S.bindings.filter(b => keys.includes(b.key)) : S.bindings;
    const rows = list.map(b => {
        const listener = bindingText(b);
        const source = !b.installed ? badge("Not installed", "bad")
            : !b.supported ? badge("Not supported", "bad")
                : h("span", { class: "muted" }, b.source || "default");
        const action = btn(b.mode === "restricted" ? "Edit" : "Configure", () => bindingModal(b),
            { disabled: S.admin !== true || !b.installed || !b.supported });
        return h("tr", {},
            h("td", {}, h("div", { class: "name" }, b.label), h("div", { class: "sub" }, b.note || "")),
            h("td", {}, listener),
            h("td", {}, source),
            h("td", { class: "act" }, action));
    });
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("shield"), "Network bindings",
            h("span", { class: "muted" }, " · local listeners, not client permissions")),
        h("div", { class: "panel-body" }, helpText(
            "Restrict where a service listens or advertises itself. Share permissions, NFS exports and passwords still decide which clients can access data.")),
        h("table", { class: "grid" },
            h("thead", {}, h("tr", {}, h("th", {}, "Service"), h("th", {}, "Listener"), h("th", {}, "Source"), h("th", {}))),
            h("tbody", {}, rows)));
}

function smbProtocolPanel() {
    const protocol = S.err.smbProtocol ? null : S.smbProtocol;
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("smb"), "SMB protocol"),
        h("div", { class: "panel-body" }, S.admin !== true ? helpText("Turn on administrative access to read Samba’s configured protocol range.")
            : [errBanner("smbProtocol"),
            protocol ? [
                h("p", {}, `Configured range: ${protocol.min} to ${protocol.max}`),
                h("p", {}, `Server signing: ${protocol.signing} · Server encryption: ${protocol.encryption} · Multichannel: ${protocol.multichannel}`),
                helpText("Clients negotiate the highest version they both support. The minimum applies to all SMB shares."),
                h("div", { class: "row" },
                btn("Configure SMB version", () => {
                    const form = { min: protocol.managed ? protocol.min : "" };
                    openModal({
                        title: "SMB protocol", saveLabel: "Apply", kind: "primary",
                        render: () => h("div", { class: "form" },
                            field("Minimum SMB version", selectIn(form, "min", NAS.SMB_PROTOCOLS),
                                helpText("The maximum stays as configured in Samba. Older clients may no longer connect.")),
                            h("p", { class: "help" }, "Applying a change restarts SMB if it is running and can disconnect clients.")),
                        onSave: async () => {
                            await NAS.saveSmbProtocol(form.min);
                            await load("smbProtocol");
                            toast("SMB protocol settings saved.");
                        },
                    });
                }, { disabled: S.admin !== true }),
                btn("Configure SMB signing", () => {
                    const form = { signing: protocol.signingManaged ? "mandatory" : "" };
                    openModal({
                        title: "SMB signing", saveLabel: "Apply", kind: "primary",
                        render: () => h("div", { class: "form" },
                            field("Server signing", selectIn(form, "signing", [
                                ["", "Use existing Samba configuration"], ["mandatory", "Require signing"],
                            ]), helpText("Requiring signing protects against tampering. Clients must support signing to connect.")),
                            helpText("Applying a change restarts SMB if it is running and can disconnect clients.")),
                        onSave: async () => {
                            await NAS.saveSmbSigning(form.signing);
                            await load("smbProtocol");
                            toast("SMB signing settings saved.");
                        },
                    });
                })),
            ] : S.err.smbProtocol ? btn("Retry", () => load("smbProtocol")) : loading()]));
}

PAGES.smb = () => {
    const shares = S.shares?.shares || [];
    return [
        pageHead("Win/Mac (SMB)", "Windows, macOS and Linux connect to shared folders over SMB."),
        adminBanner(),
        smbProtocolPanel(),
        bindingPanel(["samba", "avahi", "wsdd"]),
        serviceCard(["smbd.service", "nmbd.service", "avahi-daemon.service", "wsdd.service"]),
        h("div", { class: "panel" },
            h("div", { class: "panel-title" }, icon("info"), "How to connect"),
            h("div", { class: "panel-body" },
                h("p", {}, h("b", {}, "Windows: "), "File Explorer → address bar → ", h("code", {}, `\\\\${location.hostname}\\<folder>`)),
                h("p", {}, h("b", {}, "macOS: "), "Finder → Go → Connect to Server → ", h("code", {}, `smb://${location.hostname}/<folder>`)),
                h("p", { class: "muted" }, `${shares.length} shared folder${shares.length === 1 ? "" : "s"}. Users need an SMB password – set it under Users → Change password.`),
                btn("Manage shared folders", () => cockpit.location.go(["shares"]), { ic: "folder" }))),
    ];
};

PAGES.nfs = () => {
    const head = pageHead("NFS", "Exports for Linux/Unix clients. Edit a shared folder's NFS tab to change its clients.");
    const n = S.nfs;
    return [head, adminBanner(), errBanner("nfs"),
        bindingPanel(["nfs"]),
        nfsServerPanel(),
        n ? h("div", { class: "panel" },
            h("div", { class: "panel-title" }, icon("nfs"), "Exports managed here", h("span", { class: "muted" }, ` · ${n.file}${n.ganesha?.configured ? ` + ${n.ganesha.file}` : ""}`)),
            n.exports.length ? h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, h("th", {}, "Path"), h("th", {}, "Shared folder"), h("th", {}, "Clients"), h("th", {}))),
                h("tbody", {}, n.exports.map(e => {
                    const share = S.shares?.shares.find(s => s.path.replace(/\/+$/, "") === e.path && s.source === "registry");
                    return h("tr", {},
                        h("td", { class: "mono" }, e.path),
                        h("td", {}, share ? share.name : h("span", { class: "muted" }, "—")),
                        h("td", {}, h("div", { class: "tags" }, e.rules.map(r => badge(`${r.host} · ${r.rw ? "RW" : "RO"}${r.squash === "no_root_squash" ? " · root" : ""}`, r.rw ? "info" : "")))),
                        h("td", { class: "act" },
                            share ? iconBtn("edit", "Edit", () => shareModal(share, "nfs")) : null,
                            iconBtn("trash", "Remove export", () => confirmModal("Remove NFS export", `Stop exporting ${e.path} over NFS?`, "Remove",
                                async () => { await NAS.saveNfs(n.exports.filter(x => x !== e)); toast("Export removed"); await load("nfs") }), "danger")));
                }))
            ) : h("div", { class: "empty" }, "No NFS exports yet. Open a shared folder and use its NFS tab.")) : null,
        n && n.ganeshaSystem?.length ? h("div", { class: "panel" },
            h("div", { class: "panel-title" }, `Other exports (${n.ganesha.conf}, read-only, NFS-Ganesha only)`),
            h("table", { class: "grid" }, h("tbody", {}, n.ganeshaSystem.map(e => h("tr", {},
                h("td", { class: "mono" }, e.path),
                h("td", {}, h("div", { class: "tags" }, e.rules.length ? e.rules.map(r => badge(`${r.host} · ${r.rw ? "RW" : "RO"}`)) : h("span", { class: "muted" }, "no client access")))))))) : null,
        n && n.system.length ? h("div", { class: "panel" },
            h("div", { class: "panel-title" }, "Other exports (/etc/exports, read-only, kernel NFS only)"),
            h("table", { class: "grid" }, h("tbody", {}, n.system.map(e => h("tr", {},
                h("td", { class: "mono" }, e.path),
                h("td", {}, h("div", { class: "tags" }, e.rules.map(r => badge(`${r.host} · ${r.rw ? "RW" : "RO"}`))))))))) : null,
    ];
};

PAGES.services = () => [
    pageHead("Service Status", "File-sharing services on this server."),
    adminBanner(),
    errBanner("bindings"),
    serviceCard(NAS_SERVICE_UNITS, true),
];
const NAS_SERVICE_UNITS = ["smbd.service", "nmbd.service", "nfs-server.service", "avahi-daemon.service", "wsdd.service"];

/* ---------------- boot ---------------- */

function applyTheme() {
    let style = "auto";
    try { style = localStorage.getItem("shell:style") || "auto" } catch (_) { }
    const dark = style === "dark" || (style === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
}

function route() {
    const p = cockpit.location.path[0];
    S.page = PAGES[p] ? p : "overview";
    render();
    if (S.page === "smb" && S.admin === true) load("smbProtocol");
    if (S.page === "settings") load("updateSchedule");
    if (S.page === "logs" && S.admin === true) void loadChanges();
}

function watchSuperuser() {
    try {
        const proxy = cockpit.dbus(null, { bus: "internal" }).proxy("cockpit.Superuser", "/superuser");
        const update = () => {
            const was = S.admin;
            S.admin = proxy.Current === "init" ? null : proxy.Current !== "none";
            if (was !== S.admin) {
                if (S.admin === true) NAS.ensureHelper().catch(e => toast(e.message, true));
                load();
            }
        };
        proxy.wait(update);
        proxy.addEventListener("changed", update);
    } catch (e) {
        console.warn("superuser state unavailable", e);
        load();
    }
}

document.addEventListener("DOMContentLoaded", () => {
    applyTheme();
    window.addEventListener("storage", applyTheme);
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
    cockpit.addEventListener("locationchanged", route);
    cockpit.user().then(u => { S.self = u.name; render() });
    route();
    watchSuperuser();
    load();
});
