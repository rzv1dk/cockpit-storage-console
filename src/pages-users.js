"use strict";
/* Storage Console – Users and User Groups pages. Loaded after app.js (helpers, state and the page shell), before boot.js. */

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
                searchBox("users", "Search users"), h("span", { class: "spacer" }),
                btn("Export users", exportUserList, { disabled: S.admin !== true }),
                btn("Import users", () => upload.click(), { disabled: S.admin !== true }),
                upload,
                btn(sel.length ? `Delete ${sel.length} selected` : "Delete selected", () => deleteUsers(sel), { kind: "danger", disabled: !sel.length }),
                btn("Create user", () => userModal(), { kind: "primary", ic: "plus" })),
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
                        btn("Edit", () => userModal(u)),
                        btn("Password", () => passwordModal(u)),
                        u.name !== S.self ? btn("Delete", () => deleteUsers([u.name]), { kind: "danger" }) : null))))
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
                searchBox("groups", "Search groups"), h("span", { class: "spacer" }),
                btn(sel.length ? `Delete ${sel.length} selected` : "Delete selected", () => deleteGroups(sel), { kind: "danger", disabled: !sel.length }),
                btn("Create group", () => groupModal(), { kind: "primary", ic: "plus" })),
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
                        btn("Edit", () => groupModal(g)),
                        g.name !== "sudo" ? btn("Delete", () => deleteGroups([g.name]), { kind: "danger" }) : null)))))),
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
