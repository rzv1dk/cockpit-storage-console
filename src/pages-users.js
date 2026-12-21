"use strict";
/* Storage Console – Users and User Groups pages. Loaded after app.js (helpers, state and the page shell), before boot.js. */

/* ----- Users ----- */

function downloadFile(name, text, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: name });
    document.body.append(a);
    a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const downloadJson = (name, data) => downloadFile(name, JSON.stringify(data, null, 2) + "\n", "application/json");

async function exportUsersCsv(type) {
    const domain = type === "domain";
    const headers = domain ? ["username", "groups"] : ["username", "uid", "full_name", "home", "groups"];
    const rows = domain ? (await NAS.directory("csv-users")).users.map(user => [user.username, user.groups.join(";")])
        : (await NAS.loadIdentities()).users.map(user => [user.name, user.uid, user.fullname, user.home, user.groups.join(";")]);
    const quote = value => {
        const text = String(value ?? "");
        const safe = /^\s*[=+\-@]/.test(text) ? "'" + text : text;
        return `"${safe.replace(/"/g, '""')}"`;
    };
    downloadFile(`storage-console-${domain ? "ad" : "local"}-users.csv`,
        [headers, ...rows].map(row => row.map(quote).join(",")).join("\r\n") + "\r\n", "text/csv;charset=utf-8");
    toast(`Exported ${rows.length} users; no passwords included.`);
}

function userCsvDialog() {
    const form = { type: S.accountType === "domain" ? "domain" : "local", mode: "export", file: null };
    const dialog = openModal({
        title: "User CSV import and export", size: "small", saveLabel: "Continue",
        render: redraw => h("div", { class: "form" },
            field("Action", selectIn(form, "mode", [["export", "Export CSV"], ["import", "Import CSV"]], redraw)),
            field("Account type", selectIn(form, "type", [["local", "Local accounts"],
                ...(S.directory ? [["domain", "Domain accounts (Active Directory)"]] : [])], redraw)),
            form.mode === "import" ? [
                field("CSV file", h("input", { type: "file", accept: ".csv,text/csv",
                    onchange: e => { form.file = e.target.files[0]; } })),
                helpText(form.type === "domain" ? "Columns: username,groups. Separate multiple group names with a semicolon."
                    : "Columns: username,uid,full_name,home,groups. Separate multiple group names with a semicolon."),
            ] : null),
        onSave: async () => {
            if (form.mode === "export") return exportUsersCsv(form.type);
            if (!form.file || form.file.size > 1024 * 1024) throw new Error("Choose a CSV file no larger than 1 MiB.");
            const rows = await NAS.parseUsersCsv(await form.file.text());
            const domain = form.type === "domain";
            const data = { format: "storage-console-users", version: 1, csv: true,
                users: rows.map(row => ({ name: row.username, uid: Number(row.uid), fullname: row.full_name ?? "", home: row.home, groups: row.groups })) };
            const preview = domain ? await previewDirectoryCsv(rows) : await NAS.previewUserImport(data);
            dialog.close();
            reviewUsersCsv(preview, domain, data);
        },
    });
}

async function previewDirectoryCsv(rows) {
    const directory = await NAS.directory("list");
    const users = new Set(directory.users.map(user => user.name.toLowerCase()));
    const groups = new Set(directory.groups.map(group => group.name.toLowerCase()));
    return rows.map(({ username: name, groups: membership }) => {
        const row = { name, groups: membership, status: "skip" };
        if (!/^[a-z0-9_][a-z0-9_.-]{0,19}$/i.test(name)) return { ...row, reason: "Invalid domain username" };
        if (users.has(name.toLowerCase())) return { ...row, reason: "Username already exists or is repeated in the file" };
        if (membership.some(group => !groups.has(group.toLowerCase()))) return { ...row, reason: "One or more groups do not exist" };
        users.add(name.toLowerCase());
        return { ...row, status: "ready" };
    });
}

function reviewUsersCsv(preview, domain, data) {
    const ready = preview.filter(row => row.status === "ready");
    const dialog = openModal({
        title: "Review CSV user import", size: "wide", saveLabel: ready.length ? `Import ${ready.length} users` : null,
        render: () => [
            h("p", {}, `${ready.length} ready · ${preview.length - ready.length} skipped. Existing users are skipped; no groups are created.`),
            helpText(domain ? "New domain users are disabled until you set a password and allow sign-in in Edit."
                : "New local users have a locked password and no-login shell. No home folders or SMB accounts are created."),
            helpText("Listed group memberships are applied to newly created users. Review any groups that grant administrative access."),
            h("div", { class: "dirlist" }, preview.map(row => h("div", { class: "pad" },
                h("b", {}, row.name), ` — ${row.reason || "Ready"}`, row.groups.length ? ` · Groups: ${row.groups.join(", ")}` : ""))),
        ],
        onSave: async () => {
            let results;
            if (domain) {
                results = await NAS.importDirectoryUsers(preview);
            } else {
                const imported = await NAS.importUsers({ ...data, users: data.users.filter((_, index) => preview[index].status === "ready") });
                let index = 0;
                results = preview.map(row => row.status === "ready" ? imported[index++] : row);
            }
            await load("ids");
            dialog.close();
            showImportResults(results, domain, true);
        },
    });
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
function showImportResults(results, domain = false, csv = false) {
    const created = results.filter(r => r.status === "created").length;
    const skipped = results.filter(r => r.status === "skip").length;
    const failed = results.filter(r => r.status === "failed").length;
    openModal({
        title: "User import results", saveLabel: null,
        render: () => [
            h("p", {}, `${created} created, ${skipped} skipped, ${failed} failed.`),
            h("p", { class: "help" }, domain ? "Created domain accounts are disabled. Set a password, then allow sign-in in Edit."
                : `Created accounts have locked passwords and a no-login shell. No SMB accounts, home folders or shares were created.${csv ? " Existing groups were assigned as listed." : " Supplementary groups were not assigned."}`),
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
            case "type": return u.directory ? "Domain" : "Local";
            case "fullname": return u.fullname || "";
            case "uid": return Number(u.uid);
            case "gid": return Number(u.gid);
            case "groups": return (u.groups || []).slice().sort().join(", ");
            case "login": return u.directory ? "Domain sign-in" : (u.shell || "").endsWith("nologin") || (u.shell || "").endsWith("false") ? "Files only" : "Shell";
            case "smb": return u.directory ? (u.enabled ? "Enabled" : "Disabled") : u.smb === "enabled" ? "Enabled" : u.smb === "disabled" ? "Disabled" : "No password";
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

function accountFilter() {
    return S.ids.dc ? h("label", { class: "row" }, "Show",
        selectIn(S, "accountType", [["all", "All accounts"], ["local", "Local"], ["domain", "Domain"]], render)) : null;
}

/* The shared toolbar: view controls on the left, a spacer, then actions with the primary one last. */
function accountToolbar(key, placeholder, ...actions) {
    return h("div", { class: "toolbar" }, searchBox(key, placeholder), accountFilter(), h("span", { class: "spacer" }), actions);
}

/* A row's buttons, as in every table of the collection: on one line in the last cell, Delete last. */
const accountActions = (...buttons) => h("td", { class: "act" }, buttons);

function accountVisible(row) {
    return !S.ids.dc || S.accountType === "all" || (S.accountType === "domain") === !!row.directory;
}

const qualifiedAccount = name => `${S.directory.domain}\\${name}`;
/* Selections hold local names as they are and domain accounts as ad:NAME, so the same name can be both. */
const AD = "ad:";
const adKey = name => AD + name;
const splitSelection = keys => ({ local: keys.filter(k => !k.startsWith(AD)), domain: keys.filter(k => k.startsWith(AD)).map(k => k.slice(AD.length)) });
const ADMIN_GROUPS = ["Domain Admins", "Enterprise Admins", "Schema Admins", "Administrators"];

function accountCreate(kind, local, domain) {
    if (!S.directory || S.accountType === "local") return local();
    if (S.accountType === "domain") return domain();
    const m = { type: "local" };
    const dialog = openModal({
        title: `Create ${kind}`, size: "small", saveLabel: "Continue",
        render: () => field("Account type", selectIn(m, "type", [["local", "Local account"], ["domain", "Domain account (Active Directory)"]])),
        onSave: () => {
            dialog.close();
            if (m.type === "domain") domain();
            else local();
        },
    });
}

/* The domain's groups as checkboxes, like groupPicker for local groups. The primary group is always a membership. */
function directoryGroupPicker(m, primary = "") {
    const groups = S.directory.groups.filter(g => g.name !== primary);
    return h("div", { class: "pick" }, groups.map(g => h("label", { class: "check" },
        h("input", { type: "checkbox", checked: m.groups.has(g.name), onchange: e => e.target.checked ? m.groups.add(g.name) : m.groups.delete(g.name) }),
        g.name, ADMIN_GROUPS.includes(g.name) ? h("span", { class: "muted" }, "(domain admin rights)") : !g.security ? h("span", { class: "muted" }, "(distribution)") : null)));
}

function directoryUserModal(user) {
    const isNew = !user;
    const settings = S.directory.settings;
    const save = async values => {
        const unix = values.uid || values.shell || values.unixHome ? { uid: values.uid, shell: values.shell, unixHome: values.unixHome } : undefined;
        if (isNew) {
            if (!values.password || values.password !== values.confirm) throw new Error("Passwords don't match.");
            const r = await NAS.createDirectoryUser(values.name, { ...values, groups: [...values.groups], unix });
            toast(`User ${qualifiedAccount(values.name)} created${r?.home ? `; home folder ${r.home}` : ""}`);
        } else {
            const { givenName, sn, displayName, mail, description, enabled, expires, ou } = values;
            await NAS.updateDirectoryUser(user.name, { givenName, sn, displayName, mail, description, expires, groups: [...values.groups],
                ...(user.builtin ? {} : { enabled, ou }), ...(unix && (settings.unixIds || user.uid) ? { unix } : {}) });
            toast(`User ${qualifiedAccount(user.name)} updated`);
        }
        await load("ids");
    };
    const general = values => h("div", { class: "form" },
        field("Username", isNew ? textIn(values, "name", { autocomplete: "off", spellcheck: "false" })
            : h("input", { type: "text", value: qualifiedAccount(user.name), readOnly: true }),
            isNew ? helpText("Can't be changed later.") : null),
        isNew ? field("Full name", textIn(values, "displayName", { maxlength: 256 })) : [
            field("First name", textIn(values, "givenName", { maxlength: 256 })),
            field("Last name", textIn(values, "sn", { maxlength: 256 })),
            field("Full name", textIn(values, "displayName", { maxlength: 256 })),
            field("Email", textIn(values, "mail", { maxlength: 256, spellcheck: "false" })),
            field("Description", textIn(values, "description", { maxlength: 256 })),
        ],
        isNew ? [
            field("Password", h("input", { type: "password", autocomplete: "new-password", oninput: e => values.password = e.target.value })),
            field("Confirm password", h("input", { type: "password", autocomplete: "new-password", oninput: e => values.confirm = e.target.value })),
            field("Options", h("div", { class: "checks" }, checkIn(values, "mustChange", "Require a password change at next sign-in"),
                settings.homeBase ? checkIn(values, "home", `Make a home folder in ${settings.homeBase}`) : null)),
        ] : null,
        user?.builtin ? null : field("Organisational unit", selectIn(values, "ou", ouOptions("user"))));
    const groupsTab = values => h("div", { class: "form" },
        field("User groups", directoryGroupPicker(values, user?.primaryGroup || "Domain Users"),
            helpText(`Always a member of ${user?.primaryGroup || "Domain Users"}, its primary group.`)));
    const account = values => h("div", { class: "form" },
        user.locked ? h("div", { class: "full banner warn" }, icon("lock"), h("div", { class: "txt" }, "Locked out after too many wrong passwords. ",
            btn("Unlock", async () => { await NAS.unlockDirectoryUser(user.name); toast(`Unlocked ${qualifiedAccount(user.name)}`); user.locked = false; await load("ids") }))) : null,
        field("Sign-in", user.builtin ? helpText("Built-in account: sign-in stays as it is.") : checkIn(values, "enabled", "Allow sign-in to the domain")),
        field("Account expires", h("div", { class: "row" }, h("input", { type: "date", value: values.expires, oninput: e => { values.expires = e.target.value } }),
            values.expires ? btn("Never", () => { values.expires = ""; dialog.draw() }) : null), helpText("Empty: never. The account stops working at the end of this day.")),
        field("Last signed in", h("div", {}, dateText(user.lastLogon)), helpText("Updated by the domain every week or two, so it can be a few days behind.")),
        field("Password set", h("div", {}, dateText(user.passwordSet))),
        field("Password expires", h("div", {}, user.passwordExpires ? dateText(user.passwordExpires) : "Never")));
    const unixTab = values => h("div", { class: "form" },
        field("UID", h("input", { type: "number", min: 1000, value: values.uid, placeholder: "Next free", oninput: e => { values.uid = e.target.value } })),
        field("Primary GID", h("div", {}, user?.gid || `${user?.primaryGroup || "Domain Users"}'s, given when saved`)),
        field("Login shell", selectIn(values, "shell", ["/bin/bash", "/bin/sh", "/usr/bin/zsh", "/usr/sbin/nologin", "/bin/false"].map(x => [x, x]))),
        field("Unix home folder", textIn(values, "unixHome", { placeholder: `${settings.homeBase || "/home"}/${user?.name || "name"}`, spellcheck: "false" })),
        helpText("Linux servers that read Unix IDs from the domain use these for this account."));
    const home = () => h("div", { class: "form" },
        field("Home folder", h("div", {}, settings.homeBase ? `${settings.homeBase}/${user.name}` : "Choose where home folders go on the Domain page.")),
        field("Home drive", h("div", {}, user.homeDirectory ? `${user.homeDrive} ${user.homeDirectory}` : "Not set")),
        field("", h("div", { class: "row" }, btn("Make home folder", async () => {
            const r = await NAS.makeDirectoryHome(user.name); toast(`Home folder ${r.home} ready`); await load("ids");
        }, { disabled: !settings.homeBase || S.admin !== true }))),
        helpText("Made if missing, owned by the user and private (0700). Existing files aren't touched."));
    let dialog;
    const open = values => {
        dialog = openModal({
            title: isNew ? "Create domain user" : `Edit user – ${qualifiedAccount(user.name)}`,
            saveLabel: isNew ? "Create" : "Save",
            tabs: [
                { id: "general", label: "General", render: () => general(values) },
                { id: "groups", label: "Groups", render: () => groupsTab(values) },
                { id: "account", label: "Account", hidden: isNew, render: () => account(values) },
                { id: "unix", label: "Unix", hidden: !settings.unixIds && !user?.uid, render: () => unixTab(values) },
                { id: "home", label: "Home folder", hidden: isNew, render: () => home() },
            ],
            onSave: () => save(values),
        });
    };
    if (isNew) return open({ name: "", displayName: "", password: "", confirm: "", mustChange: true, home: settings.autoHome, groups: new Set(),
        ou: `CN=Users,${S.directory.base}`, uid: "", shell: "/bin/bash", unixHome: "" });
    NAS.directory("profile", { name: user.name }).then(profile => open({ ...profile, enabled: user.enabled, expires: isoDay(user.expires), ou: user.ou,
        uid: user.uid, shell: user.shell || "/bin/bash", unixHome: user.unixHome, groups: new Set(user.groups.filter(g => g !== user.primaryGroup)) }),
    e => toast(e.message, true));
}

function directoryPasswordModal(user) {
    const m = { password: "", confirm: "", mustChange: false };
    openModal({
        title: `Change password – ${qualifiedAccount(user.name)}`, size: "small",
        render: () => h("div", { class: "form" },
            field("New password", h("input", { type: "password", autocomplete: "new-password", oninput: e => m.password = e.target.value })),
            field("Confirm", h("input", { type: "password", autocomplete: "new-password", oninput: e => m.confirm = e.target.value })),
            field("Options", h("div", { class: "checks" }, checkIn(m, "mustChange", "Require a password change at next sign-in")))),
        onSave: async () => {
            if (!m.password || m.password !== m.confirm) throw new Error("Passwords don't match.");
            await NAS.setDirectoryPassword(user.name, m.password, m.mustChange);
            toast(`Password changed for ${qualifiedAccount(user.name)}`);
            await load("ids");
        },
    });
}

PAGES.users = () => {
    const head = pageHead("Users", "Manage local and Active Directory accounts.");
    if (!S.ids) return [head, errBanner("ids") || loading()];
    const domainUsers = (S.directory?.users || []).map(u => ({ ...u, directory: true }));
    const rows = sortedUsers([...S.ids.users, ...domainUsers].filter(u => accountVisible(u) &&
        matches(S.q.users, u.directory ? qualifiedAccount(u.name) : u.name, u.fullname, String(u.uid), String(u.gid), ...(u.groups || []))), S.userSort);
    const sel = [...S.sel.users].filter(n => n.startsWith(AD) ? domainUsers.some(u => adKey(u.name) === n) : S.ids.users.some(u => u.name === n));
    const upload = h("input", { type: "file", accept: ".json,application/json", hidden: true,
        onchange: e => { const file = e.target.files?.[0]; e.target.value = ""; prepareUserImport(file) } });
    return [head, adminBanner(), errBanner("ids"), errBanner("directory"),
        h("div", { class: "panel" },
            accountToolbar("users", "Search users",
                btn("CSV import / export", userCsvDialog, { disabled: S.admin !== true }),
                accountVisible({}) ? btn(S.ids.dc ? "Export local users" : "Export users", exportUserList, { disabled: S.admin !== true }) : null,
                !S.ids.dc ? btn("Import users", () => upload.click(), { disabled: S.admin !== true }) : null,
                upload,
                btn(sel.length ? `Delete ${sel.length} selected` : "Delete selected", () => deleteUsers(sel), { kind: "danger", disabled: !sel.length }),
                btn("Create user", () => accountCreate("user", () => userModal(), () => directoryUserModal()),
                    { kind: "primary", ic: "plus", disabled: S.ids.dc && (S.admin !== true || (S.accountType === "domain" && !S.directory)) })),
            accountVisible({}) ? h("div", { class: "panel-body help" }, "Exports include local account names, IDs, home paths and group names, but no passwords. Keep the file private.") : null,
            rows.length ? h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, selHeader("users", rows.filter(u => u.directory ? !u.builtin : u.name !== S.self).map(u => u.directory ? adKey(u.name) : u.name)),
                    userSortHeader("Username", "name"), S.ids.dc ? userSortHeader("Type", "type") : null, userSortHeader("Full name", "fullname"),
                    userSortHeader("UID", "uid"), userSortHeader("Primary GID", "gid"),
                    userSortHeader("Groups", "groups"), userSortHeader("Login", "login"), userSortHeader("Win/Mac access", "smb"),
                    h("th", {}))),
                h("tbody", {}, rows.map(u => u.directory ? h("tr", { class: S.sel.users.has(adKey(u.name)) ? "sel" : "" },
                    selCell("users", adKey(u.name), u.builtin),
                    h("td", {}, h("div", { class: "name" }, qualifiedAccount(u.name)), h("div", { class: "sub" }, [u.builtin ? "Built-in account" : null, u.ouLabel !== "Users" ? u.ouLabel : null,
                        u.expires && u.expires * 1000 < Date.now() ? "Expired" : null].filter(Boolean).join(" · ") || null)),
                    h("td", {}, badge("Domain", "info")),
                    h("td", {}, u.fullname || "—"),
                    h("td", { class: "muted" }, "—"),
                    h("td", { class: "muted" }, "—"),
                    h("td", {}, h("div", { class: "tags" }, u.groups.filter(g => g !== u.primaryGroup).map(g => badge(g, ADMIN_GROUPS.includes(g) ? "warn" : "")))),
                    h("td", {}, "Domain sign-in"),
                    h("td", {}, u.locked ? badge("Locked out", "bad") : u.enabled ? badge("Enabled", "ok") : badge("Disabled", "bad")),
                    accountActions(
                        btn("Edit", () => directoryUserModal(u)),
                        btn("Password", () => directoryPasswordModal(u)),
                        u.builtin ? null : btn("Delete", () => deleteUsers([adKey(u.name)]), { kind: "danger" })))
                    : h("tr", { class: S.sel.users.has(u.name) ? "sel" : "" },
                    selCell("users", u.name, u.name === S.self),
                     h("td", {}, h("div", { class: "name" }, u.name, " ", u.name === S.self ? badge("you", "info") : null)),
                    S.ids.dc ? h("td", {}, badge("Local")) : null,
                    h("td", {}, u.fullname || "—"),
                    h("td", { class: "mono" }, u.uid),
                    h("td", { class: "mono" }, u.gid),
                    h("td", {}, h("div", { class: "tags" }, u.groups.map(g => badge(groupLabel(g), g === "sudo" ? "warn" : "")))),
                    h("td", {}, u.shell.endsWith("nologin") || u.shell.endsWith("false") ? "Files only" : "Shell"),
                     h("td", {}, S.ids.dc ? "—" : u.smb === "enabled" ? badge("Enabled", "ok") : u.smb === "disabled" ? badge("Disabled", "bad") : badge("No password")),
                    accountActions(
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
        ? { name: "", fullname: "", password: "", confirm: "", shell: "/usr/sbin/nologin", groups: new Set(), smb: !S.ids.dc, home: true, uid: "", homeMode: "default", homePath: "", existingShare: "" }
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
                 ...(S.ids.dc ? [] : [["existing", "Home inside an existing SMB share"], ["private", "New private SMB home share"]]),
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
                    S.ids.dc ? null : checkIn(m, "smb", "Allow Windows/Mac (SMB) file access", redraw),
                    checkIn(m, "home", "Create a home folder", redraw)),
                    m.homeMode === "existing" || m.homeMode === "private" ? helpText("The selected share option requires SMB access and home-folder creation.") : null)
                : S.ids.dc ? null : u.smb === "none"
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
    const m = { password: "", confirm: "", linux: true, smb: !S.ids.dc };
    openModal({
        title: `Change password – ${u.name}`, size: "small",
        render: () => h("div", { class: "form" },
            field("New password", h("input", { type: "password", autocomplete: "new-password", oninput: e => m.password = e.target.value })),
            field("Confirm", h("input", { type: "password", autocomplete: "new-password", oninput: e => m.confirm = e.target.value })),
            field("Apply to", h("div", { class: "checks" },
                checkIn(m, "linux", "Login password"),
                S.ids.dc ? null : checkIn(m, "smb", u.smb === "none" ? "SMB password (also enables Win/Mac access)" : "SMB password")))),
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

function deleteUsers(keys) {
    const o = { home: false };
    const { local, domain } = splitSelection(keys);
    const labels = [...local, ...domain.map(qualifiedAccount)];
    confirmModal(labels.length > 1 ? `Delete ${labels.length} users` : `Delete user ${labels[0]}`,
        [local.length ? `This removes ${local.join(", ")} and their SMB access. Shared folders are not deleted.` : null,
            domain.length ? `${domain.map(qualifiedAccount).join(", ")} ${domain.length > 1 ? "are" : "is"} deleted from the domain, everywhere it signs in.` : null]
            .filter(Boolean).join(" "), "Delete",
        async () => {
            for (const n of local) { await NAS.deleteUser(n, o.home, S.self); S.sel.users.delete(n) }
            for (const n of domain) { await NAS.deleteDirectoryUser(n); S.sel.users.delete(adKey(n)) }
            toast(`Deleted ${labels.join(", ")}`);
            await load("ids");
        },
        local.length ? checkIn(o, "home", "Also delete their home folders and all files in them") : null);
}

/* ----- Groups ----- */

function directoryGroupModal(g) {
    const isNew = !g;
    const primary = new Set(g?.primaryOf || []);
    const m = { name: g?.name || "", members: new Set(g?.members || []), description: g?.description || "",
        scope: g?.scope || "Global", security: g ? g.security : true, ou: g?.ou || `CN=Users,${S.directory.base}` };
    const picker = (items, label) => items.length ? h("div", { class: "pick" }, items.map(item => h("label", { class: "check" },
        h("input", { type: "checkbox", checked: m.members.has(item.name), disabled: primary.has(item.name),
            onchange: e => e.target.checked ? m.members.add(item.name) : m.members.delete(item.name) }),
        item.name, item.fullname ? h("span", { class: "muted" }, item.fullname) : null,
        primary.has(item.name) ? h("span", { class: "muted" }, "(primary group)") : null))) : helpText(`No ${label} yet.`);
    openModal({
        title: isNew ? "Create domain group" : `Edit group – ${qualifiedAccount(g.name)}`,
        saveLabel: isNew ? "Create" : "Save",
        tabs: [
            { id: "members", label: "Members", render: () => h("div", { class: "form" },
                isNew ? field("Group name", textIn(m, "name", { autocomplete: "off", spellcheck: "false" })) : null,
                ADMIN_GROUPS.includes(g?.name) ? h("div", { class: "full banner warn" }, icon("warn"),
                    h("div", { class: "txt" }, "Members of this group have administrator rights across the domain.")) : null,
                field("Users", picker(S.directory.users, "users")),
                field("Groups", picker(S.directory.groups.filter(x => x.name !== g?.name), "groups"),
                    helpText("Members of a group in this group are members too."))) },
            { id: "general", label: "General", render: redraw => h("div", { class: "form" },
                field("Description", textIn(m, "description", { maxlength: 256 })),
                field("Scope", isNew ? selectIn(m, "scope", [["Global", "Global"], ["Domain", "Domain local"], ["Universal", "Universal"]])
                    : h("div", {}, g.scope === "Domain" ? "Domain local" : g.scope)),
                field("Type", isNew ? selectIn(m, "security", [["true", "Security (can be given permissions)"], ["false", "Distribution (lists only)"]].map(([v, l]) => [v, l]), redraw)
                    : h("div", {}, g.security ? "Security" : "Distribution")),
                g?.builtin ? null : field("Organisational unit", selectIn(m, "ou", ouOptions("user")))) },
        ],
        onSave: async () => {
            if (isNew) await NAS.createDirectoryGroup(m.name, [...m.members], { description: m.description, scope: m.scope, security: String(m.security) !== "false", ou: m.ou });
            else {
                await NAS.setDirectoryGroupMembers(g.name, [...m.members]);
                if (m.description !== g.description || (!g.builtin && m.ou !== g.ou))
                    await NAS.updateDirectoryGroup(g.name, { description: m.description, ...(g.builtin ? {} : { ou: m.ou }) });
            }
            toast(isNew ? `Group ${qualifiedAccount(m.name)} created` : `Group ${qualifiedAccount(g.name)} updated`);
            await load("ids");
        },
    });
}

PAGES.groups = () => {
    const head = pageHead("User Groups", "Give the same folder permissions to many users at once.");
    if (!S.ids) return [head, errBanner("ids") || loading()];
    const domainGroups = (S.directory?.groups || []).map(g => ({ ...g, directory: true }));
    const rows = [...S.ids.groups, ...domainGroups].filter(g => accountVisible(g) &&
        matches(S.q.groups, g.name, g.directory ? qualifiedAccount(g.name) : groupLabel(g.name)));
    const sel = [...S.sel.groups].filter(n => n.startsWith(AD) ? domainGroups.some(g => adKey(g.name) === n) : S.ids.groups.some(g => g.name === n));
    return [head, adminBanner(), errBanner("ids"), errBanner("directory"),
        h("div", { class: "panel" },
            accountToolbar("groups", "Search groups",
                btn(sel.length ? `Delete ${sel.length} selected` : "Delete selected", () => deleteGroups(sel), { kind: "danger", disabled: !sel.length }),
                btn("Create group", () => accountCreate("group", () => groupModal(), () => directoryGroupModal()),
                    { kind: "primary", ic: "plus", disabled: S.ids.dc && (S.admin !== true || (S.accountType === "domain" && !S.directory)) })),
            h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, selHeader("groups", rows.filter(g => g.directory ? !g.builtin : g.name !== "sudo").map(g => g.directory ? adKey(g.name) : g.name)),
                    h("th", {}, "Group name"), S.ids.dc ? h("th", {}, "Type") : null, h("th", {}, "GID"), h("th", {}, "Members"),
                    h("th", {}))),
                h("tbody", {}, rows.map(g => g.directory ? h("tr", { class: S.sel.groups.has(adKey(g.name)) ? "sel" : "" },
                    selCell("groups", adKey(g.name), g.builtin),
                    h("td", {}, h("div", { class: "name" }, qualifiedAccount(g.name)),
                        h("div", { class: "sub" }, [ADMIN_GROUPS.includes(g.name) ? "Built-in – domain admin rights" : g.builtin ? "Built-in" : g.description,
                            `${g.scope === "Domain" ? "Domain local" : g.scope} ${g.security ? "security" : "distribution"} group`,
                            g.ouLabel !== "Users" && g.ouLabel !== "Builtin" ? g.ouLabel : null].filter(Boolean).join(" · "))),
                    h("td", {}, badge("Domain", "info")),
                    h("td", { class: "muted" }, "—"),
                    h("td", {}, h("div", { class: "tags" }, g.members.length ? g.members.map(m => badge(m)) : h("span", { class: "muted" }, "—"))),
                    accountActions(
                        btn("Members", () => directoryGroupModal(g)),
                        g.builtin ? null : btn("Delete", () => deleteGroups([adKey(g.name)]), { kind: "danger" })))
                    : h("tr", { class: S.sel.groups.has(g.name) ? "sel" : "" },
                    selCell("groups", g.name, g.name === "sudo"),
                    h("td", {}, h("div", { class: "name" }, groupLabel(g.name)),
                        g.name === "sudo" ? h("div", { class: "sub" }, "sudo – full admin rights")
                             : g.primaryOf.length ? h("div", { class: "sub" }, `Personal group of ${g.primaryOf.join(", ")}`) : null),
                    S.ids.dc ? h("td", {}, badge("Local")) : null,
                    h("td", { class: "mono" }, g.gid),
                    h("td", {}, h("div", { class: "tags" }, g.members.length ? g.members.map(m => badge(m)) : h("span", { class: "muted" }, "—"))),
                    accountActions(
                        btn("Members", () => groupModal(g)),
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

function deleteGroups(keys) {
    const { local, domain } = splitSelection(keys);
    const labels = [...local, ...domain.map(qualifiedAccount)];
    confirmModal(labels.length > 1 ? `Delete ${labels.length} groups` : `Delete group ${labels[0]}`,
        `Delete ${labels.join(", ")}? Users stay, but lose the permissions these groups gave them.`, "Delete",
        async () => {
            for (const n of local) { await NAS.deleteGroup(n); S.sel.groups.delete(n) }
            for (const n of domain) { await NAS.deleteDirectoryGroup(n); S.sel.groups.delete(adKey(n)) }
            toast(`Deleted ${labels.join(", ")}`);
            await load("ids");
        });
}
