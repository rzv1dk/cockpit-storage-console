"use strict";
/* Storage Console – Shared Folders page, with NFS rules and the folder browser. Loaded after app.js (helpers, state and the page shell), before boot.js. */

/* ----- Shared folders ----- */

const ACCESS_LABEL = { none: "No access", ro: "Read only", rw: "Read/Write", deny: "Deny" };

const quotaFor = path => S.quotas?.folders?.[path];

/* A quota as text for the field, in the largest unit that keeps it short. */
function quotaText(bytes) {
    if (!bytes) return "";
    const power = bytes >= 1024 ** 4 ? 4 : bytes >= 1024 ** 3 ? 3 : 2;
    return `${Number((bytes / 1024 ** power).toFixed(2))}${"  MGT"[power]}`;
}

function quotaField(m, share) {
    const q = share && quotaFor(share.path);
    const note = !share ? "Save the folder first, then edit it to set a quota."
        : S.err.quotas || S.quotas?.error || (S.quotas?.mode === "off" ? "ZFS quotas aren't set up. See Settings, ZFS quotas."
            : !q ? "Quota information needs administrative access." : q.reason);
    if (note) return field("Quota", helpText(note));
    return field("Quota", textIn(m, "quota", { placeholder: "e.g. 2T (empty = no limit)", spellcheck: "false" }),
        helpText(`A hard limit set by ZFS on ${q.dataset}. ${fmtBytes(q.used)} used now.`));
}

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
            h("b", {}, "Registry shares are off. "),
            "Storage Console enables them when you create a share. You can also enable them now.",
            h("div", { class: "row mt" }, btn("Enable registry shares…", () => confirmModal(
                "Enable registry shares", "Back up Samba’s configuration, enable registry shares and restart the running Samba service? Existing registry shares may become active.",
                "Enable", async () => {
                    await NAS.enableRegistryShares();
                    await NAS.recordChange("Enabled Samba registry shares");
                    await load("shares");
                    toast("Samba registry shares are enabled.");
                }), { disabled: S.admin !== true })))),
        h("div", { class: "panel" },
            h("div", { class: "toolbar" },
                searchBox("shares", "Search folders"), h("span", { class: "spacer" }),
                btn("Calculate sizes", () => measureSizes(rows.map(s => s.path)), { disabled: !rows.some(s => s.path) || rows.every(s => S.sizes[s.path]?.state === "pending") }),
                btn("Export shares", exportShareList, { disabled: S.admin !== true }),
                btn(sel.length ? `Delete ${sel.length} selected` : "Delete selected", () => deleteShares(sel), { kind: "danger", disabled: !sel.length }),
                btn("Create shared folder", () => shareModal(), { kind: "primary", ic: "plus" })),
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
                            quotaFor(s.path)?.quota ? badge(`Quota ${fmtBytes(quotaFor(s.path).quota)}`, "info") : null,
                            exportFor(s.path) ? badge("NFS", "ok") : null,
                            editable ? null : badge("smb.conf"))),
                        h("td", { class: "act" }, [
                            btn("Files", () => showFolderPermissions(s), { title: "Show filesystem permissions" }),
                            ...(editable ? [
                            btn("Edit", () => shareModal(s)),
                            btn("Permissions", () => shareModal(s, "perm")),
                            btn("Delete", () => deleteShares([s.name]), { kind: "danger" }),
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
        ...S.ids.users.map(u => ({ id: u.name, label: u.name, sub: u.fullname, type: "User", source: "Local Accounts" })),
        ...S.ids.groups.map(g => ({ id: `@${g.name}`, label: groupLabel(g.name), sub: g.name === "sudo" ? "sudo" : "", type: "Group", source: "Local Accounts" })),
    ];
    if (m._directory) {
        const { domain, users, groups } = m._directory;
        for (const [type, names] of [["User", users.map(user => user.name)], ["Group", groups]]) {
            for (const name of names) {
                const label = `${domain}\\${name}`;
                const id = type === "Group" ? `@${label}` : label;
                const existing = Object.keys(m.perms).find(key => key.toLowerCase() === id.toLowerCase());
                principals.push({ id: existing || id, label, type, source: "Active Directory" });
            }
        }
    }
    for (const id of Object.keys(m.perms))
        if (!principals.some(p => p.id === id)) principals.push({ id, label: id.replace(/^@/, ""), sub: "Existing rule", type: id.startsWith("@") ? "Group" : "User",
            source: id.includes("\\") ? "Active Directory" : "Local Accounts" });
    const shown = principals.filter(p => (f.type === "all" || p.type === f.type) &&
        (f.source === "all" || f.source === p.source) && matches(f.q, p.label, p.sub));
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
            selectIn(f, "source", [["all", "All accounts"], ["Local Accounts", "Local"], ["Active Directory", "Domain"]], redraw),
            h("div", { class: "search" }, icon("search"),
                h("input", { type: "search", placeholder: "Filter", value: f.q, "data-fk": "permq", oninput: e => { f.q = e.target.value; redraw(); const el = document.querySelector('[data-fk="permq"]'); el?.focus(); el?.setSelectionRange(f.q.length, f.q.length) } }))),
        m._directoryError ? helpText(`Could not list Active Directory accounts: ${m._directoryError}`) : null,
        h("div", { class: "perm-wrap" }, h("table", { class: "perm" },
            h("thead", {}, h("tr", {}, h("th", {}, "Name"), h("th", {}, "Type"), h("th", {}, "Account source"),
                h("th", { class: "c" }, "Read only"), h("th", { class: "c" }, "Read/Write"), h("th", { class: "c" }, "Deny"))),
            h("tbody", {},
                h("tr", { class: "everyone" }, h("td", {}, "Everyone else"), h("td", {}, h("span", { class: "muted" }, "all signed-in users")), h("td", {}, "—"),
                    evCell("ro"), evCell("rw"), h("td", { class: "c" }, h("label", { class: "check" },
                        h("input", { type: "radio", name: "everyone", checked: m.everyone === "none", onchange: () => { m.everyone = "none"; redraw() } }), "No access"))),
                shown.map(p => h("tr", {},
                    h("td", {}, h("span", { class: "name" }, p.label), p.sub ? h("span", { class: "muted" }, "  ", p.sub) : null),
                    h("td", {}, p.type), h("td", {}, p.source === "Active Directory" ? badge("Domain", "info") : badge("Local")), cell(p, "ro"), cell(p, "rw"), cell(p, "deny")))))),
        h("div", { class: "checks" },
            h("p", { class: "help" }, "Deny always wins. Read/Write beats Read only. The account must be able to authenticate to Samba, and Linux folder permissions must also allow access. On an AD domain controller, local accounts do not have SMB sign-in."),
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
                h("td", { class: "act" }, btn("Remove", () => { m.nfs.splice(i, 1); redraw() }, { kind: "danger" })))))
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

async function shareModal(s, startTab) {
    const isNew = !s;
    const m = isNew
        ? { name: "", comment: "", path: suggestBase() + "/", everyone: "none", perms: S.self ? { [S.self]: "rw" } : {}, guest: false, hidden: false, recycle: true, timeMachine: false, tmMaxSize: "", vfs: [], params: {} }
        : { ...structuredClone({ ...s, params: undefined }), params: s.params };
    m._filter = { type: "all", source: "all", q: "" };
    if (S.admin === true) {
        try { m._directory = await NAS.shareDirectory(); }
        catch (e) { m._directoryError = e.message; }
    }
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
    m.quota = quotaText(!isNew && quotaFor(s.path)?.quota);
    const origQuota = m.quota;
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
                quotaField(m, isNew ? null : s),
                isNew && !S.shares?.registryEnabled ? helpText("Creating this share enables registry shares and restarts the running Samba service. Existing registry shares may also become active.") : null,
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
                m.timeMachine ? field("Time Machine size limit", textIn(m, "tmMaxSize", { placeholder: "e.g. 2T (empty = no limit)" }),
                    helpText("Only limits the size Macs see for their backups. For a hard limit, use Quota on the General tab.")) : null),
        },
        { id: "nfs", label: "NFS", render: redraw => nfsRules(m, redraw) },
    ];
    if (startTab) { const t = tabs.find(x => x.id === startTab); tabs.splice(tabs.indexOf(t), 1); tabs.unshift(t) }

    openModal({
        title: isNew ? "Create shared folder" : `Edit shared folder – ${s.name}`, size: "wide", tabs,
        saveLabel: isNew ? "Create" : "Save",
        onSave: async () => {
            const perms = m.perms;
            // Checked before anything is saved, so a mistyped size changes nothing.
            const quotaChanged = m.quota.trim() !== origQuota;
            if (quotaChanged) {
                NAS.parseSize(m.quota);
                if (NAS.normPath(m.path) !== NAS.normPath(s.path)) throw new Error("Save the new path first, then set its quota.");
            }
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
            if (quotaChanged) {
                try { await NAS.setQuota(s.path, m.quota) } catch (e) {
                    await load("shares", "nfs");
                    throw new Error(`Folder saved, but the quota failed: ${e.message}`);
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
