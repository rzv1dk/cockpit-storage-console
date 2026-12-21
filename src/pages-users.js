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
            field("Account type", selectIn(form, "type", [["local", "Local Accounts"],
                ...(S.directory ? [["domain", "Active Directory"]] : [])], redraw)),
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
    const groups = new Set(directory.groups.map(group => group.toLowerCase()));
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
            helpText(domain ? "New AD users are disabled until you set their passwords and enable them."
                : "New local users have a locked password and no-login shell. No home folders or SMB accounts are created."),
            helpText("Listed group memberships are applied to newly created users. Review any groups that grant administrative access."),
            h("div", { class: "dirlist" }, preview.map(row => h("div", { class: "pad" },
                h("b", {}, row.name), ` — ${row.reason || "Ready"}`, row.groups.length ? ` · Groups: ${row.groups.join(", ")}` : ""))),
        ],
        onSave: async () => {
            let results;
            if (domain) {
                for (const row of ready) {
                    try {
                        await NAS.directory("import-user", { name: row.name, groups: row.groups });
                        row.status = "created";
                        row.reason = "Disabled AD user created";
                    } catch (e) { row.status = "failed"; row.reason = e.message; }
                }
                results = preview;
                await NAS.recordChange(`Imported ${results.filter(row => row.status === "created").length} AD users from CSV`);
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
            h("p", { class: "help" }, domain ? "Created AD accounts are disabled. Set a password and enable sign-in when ready."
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
            case "type": return u.directory ? "Active Directory" : "Local Accounts";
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

function accountFilter() {
    return S.ids.dc ? h("label", { class: "row" }, "Show",
        selectIn(S, "accountType", [["all", "All"], ["local", "Local Accounts"], ["domain", "Active Directory"]], render)) : null;
}

function accountToolbar(key, placeholder, ...actions) {
    return h("div", { class: "toolbar account-toolbar" },
        h("div", { class: "row" }, searchBox(key, placeholder), accountFilter()),
        h("div", { class: "row account-toolbar-actions" }, actions));
}

function accountActions(type, ...buttons) {
    return h("td", { class: "act" }, h("div", { class: `account-actions ${type}` },
        buttons.map(button => button || h("span", { "aria-hidden": "true" }))));
}

function accountVisible(row) {
    return !S.ids.dc || S.accountType === "all" || (S.accountType === "domain") === !!row.directory;
}

const qualifiedAccount = name => `${S.directory.domain}\\${name}`;

function accountCreate(kind, local, domain) {
    if (!S.directory || S.accountType === "local") return local();
    if (S.accountType === "domain") return domain();
    const m = { type: "local" };
    const dialog = openModal({
        title: `Create ${kind}`, size: "small", saveLabel: "Continue",
        render: () => field("Account type", selectIn(m, "type", [["local", "Local Accounts"], ["domain", "Active Directory"]])),
        onSave: () => {
            dialog.close();
            if (m.type === "domain") domain();
            else local();
        },
    });
}

async function changeDirectory(action, fields, message) {
    await NAS.directory(action, fields);
    await NAS.recordChange(message);
    toast(message);
    await loadDirectory();
    render();
}

function directoryPassword(user) {
    const m = { name: user?.name || "", password: "", confirm: "", mustChange: false };
    openModal({
        title: user ? `Reset password – ${qualifiedAccount(user.name)}` : "Create Active Directory user",
        size: "small",
        saveLabel: user ? "Reset password" : "Create",
        render: () => h("div", { class: "form" },
            user ? null : field("Username", textIn(m, "name", { autocomplete: "off" })),
            field("Password", h("input", { type: "password", autocomplete: "new-password", oninput: e => { m.password = e.target.value; } })),
            field("Confirm password", h("input", { type: "password", autocomplete: "new-password", oninput: e => { m.confirm = e.target.value; } })),
            checkIn(m, "mustChange", "Require password change at next sign-in")),
        onSave: async () => {
            if (!m.password || m.password !== m.confirm) throw new Error("Enter matching passwords.");
            const { name, password, mustChange } = m;
            await changeDirectory(user ? "password" : "create-user", { name, password, mustChange },
                `${user ? "Reset password for" : "Created"} ${qualifiedAccount(name)}`);
        },
    });
}

async function editDirectoryUser(user) {
    try {
        const account = qualifiedAccount(user.name);
        const m = await NAS.directory("profile", { name: user.name });
        const fields = [
            ["givenName", "First name"], ["sn", "Last name"], ["displayName", "Display name"],
            ["mail", "Email"], ["description", "Description"],
        ];
        openModal({
            title: `Edit user – ${account}`,
            render: () => h("div", { class: "form" },
                field("Username", h("input", { type: "text", value: account, readOnly: true })),
                fields.map(([key, label]) => field(label, textIn(m, key, { maxlength: 256 })))),
            onSave: () => changeDirectory("update-profile", { name: user.name, ...m }, `Updated ${account}`),
        });
    } catch (e) {
        toast(e.message, true);
    }
}

function directoryToggle(user) {
    const action = user.enabled ? "disable" : "enable";
    const label = user.enabled ? "Disable" : "Enable";
    const account = qualifiedAccount(user.name);
    confirmModal(`${label} ${account}`, `${label} sign-in for this account across the domain?`, label,
        () => changeDirectory(action, { name: user.name }, `${label}d ${account}`));
}

PAGES.users = () => {
    const head = pageHead("Users", "Manage local and Active Directory accounts.");
    if (!S.ids) return [head, errBanner("ids") || loading()];
    const domainUsers = (S.directory?.users || []).map(u => ({ ...u, directory: true }));
    const rows = sortedUsers([...S.ids.users, ...domainUsers].filter(u => accountVisible(u) &&
        matches(S.q.users, u.directory ? qualifiedAccount(u.name) : u.name, u.fullname, String(u.uid), String(u.gid), ...(u.groups || []))), S.userSort);
    const sel = [...S.sel.users].filter(n => S.ids.users.some(u => u.name === n));
    const upload = h("input", { type: "file", accept: ".json,application/json", hidden: true,
        onchange: e => { const file = e.target.files?.[0]; e.target.value = ""; prepareUserImport(file) } });
    return [head, adminBanner(), errBanner("ids"), errBanner("directory"),
        h("div", { class: "panel" },
            accountToolbar("users", "Search users",
                btn("CSV import / export", userCsvDialog, { disabled: S.admin !== true }),
                accountVisible({}) ? btn(S.ids.dc ? "Export local users" : "Export users", exportUserList, { disabled: S.admin !== true }) : null,
                !S.ids.dc ? btn("Import users", () => upload.click(), { disabled: S.admin !== true }) : null,
                upload,
                accountVisible({}) ? btn(sel.length ? `Delete ${sel.length} selected` : "Delete selected", () => deleteUsers(sel), { kind: "danger", disabled: !sel.length }) : null,
                btn("Create user", () => accountCreate("user", () => userModal(), () => directoryPassword()),
                    { kind: "primary", ic: "plus", disabled: S.ids.dc && (S.admin !== true || (S.accountType === "domain" && !S.directory)) })),
            accountVisible({}) ? h("div", { class: "panel-body help" }, "Exports include local account names, IDs, home paths and group names, but no passwords. Keep the file private.") : null,
            rows.length ? h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, selHeader("users", rows.filter(u => !u.directory && u.name !== S.self).map(u => u.name)),
                    userSortHeader("Username", "name"), userSortHeader("Type", "type"), userSortHeader("Full name", "fullname"),
                    userSortHeader("UID", "uid"), userSortHeader("Primary GID", "gid"),
                    userSortHeader("Groups", "groups"), userSortHeader("Login", "login"), userSortHeader("Win/Mac access", "smb"),
                    h("th", { class: "account-actions-heading" }, "Actions"))),
                h("tbody", {}, rows.map(u => u.directory ? h("tr", {},
                    h("td", { class: "chk" }), h("td", { class: "name" }, qualifiedAccount(u.name)), h("td", {}, badge("Active Directory", "info")),
                    h("td", {}, "—"), h("td", {}, "—"), h("td", {}, "—"), h("td", {}, "—"),
                    h("td", {}, u.enabled ? badge("Enabled", "ok") : badge("Disabled", "bad")),
                    h("td", {}, "Domain account"),
                    accountActions("user-actions", btn("Edit", () => editDirectoryUser(u)), btn("Password", () => directoryPassword(u)),
                        btn(u.enabled ? "Disable" : "Enable", () => directoryToggle(u))))
                    : h("tr", { class: S.sel.users.has(u.name) ? "sel" : "" },
                    selCell("users", u.name, u.name === S.self),
                     h("td", {}, h("div", { class: "name" }, u.name, " ", u.name === S.self ? badge("you", "info") : null)),
                    h("td", {}, badge("Local Accounts")),
                    h("td", {}, u.fullname || "—"),
                    h("td", { class: "mono" }, u.uid),
                    h("td", { class: "mono" }, u.gid),
                    h("td", {}, h("div", { class: "tags" }, u.groups.map(g => badge(groupLabel(g), g === "sudo" ? "warn" : "")))),
                    h("td", {}, u.shell.endsWith("nologin") || u.shell.endsWith("false") ? "Files only" : "Shell"),
                     h("td", {}, S.ids.dc ? "—" : u.smb === "enabled" ? badge("Enabled", "ok") : u.smb === "disabled" ? badge("Disabled", "bad") : badge("No password")),
                    accountActions("user-actions",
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

function createDirectoryGroup() {
    const m = { name: "" };
    openModal({
        title: "Create Active Directory group", size: "small", saveLabel: "Create",
        render: () => field("Group name", textIn(m, "name", { autocomplete: "off" })),
        onSave: () => changeDirectory("create-group", { name: m.name }, `Created ${qualifiedAccount(m.name)}`),
    });
}

async function directoryGroup(name) {
    try {
        const { members } = await NAS.directory("members", { name });
        const users = S.directory.users.map(u => u.name);
        const m = { action: "add-member", member: "" };
        openModal({
            title: `Members – ${qualifiedAccount(name)}`, saveLabel: "Apply",
            render: redraw => h("div", { class: "form" },
                field("Direct members", h("div", { class: "tags" }, members.length ? members.map(member => badge(member)) : "None")),
                field("Action", selectIn(m, "action", [["add-member", "Add user"], ["remove-member", "Remove member"]], () => {
                    m.member = "";
                    redraw();
                })),
                field("Domain account", selectIn(m, "member", [["", "Choose an account"],
                    ...(m.action === "add-member" ? users.filter(user => !members.includes(user)) : members)
                        .sort((a, b) => a.localeCompare(b)).map(member => [member, member])])),
            ),
            onSave: async () => {
                if (!m.member) throw new Error("Choose a domain account.");
                const description = m.action === "add-member" ? `Added ${m.member} to` : `Removed ${m.member} from`;
                await changeDirectory(m.action, { name, member: m.member }, `${description} ${qualifiedAccount(name)}`);
            },
        });
    } catch (e) {
        toast(e.message, true);
    }
}

PAGES.groups = () => {
    const head = pageHead("User Groups", "Give the same folder permissions to many users at once.");
    if (!S.ids) return [head, errBanner("ids") || loading()];
    const domainGroups = (S.directory?.groups || []).map(name => ({ name, directory: true }));
    const rows = [...S.ids.groups, ...domainGroups].filter(g => accountVisible(g) &&
        matches(S.q.groups, g.name, g.directory ? qualifiedAccount(g.name) : groupLabel(g.name)));
    const sel = [...S.sel.groups].filter(n => S.ids.groups.some(g => g.name === n));
    return [head, adminBanner(), errBanner("ids"), errBanner("directory"),
        h("div", { class: "panel" },
            accountToolbar("groups", "Search groups",
                accountVisible({}) ? btn(sel.length ? `Delete ${sel.length} selected` : "Delete selected", () => deleteGroups(sel), { kind: "danger", disabled: !sel.length }) : null,
                btn("Create group", () => accountCreate("group", () => groupModal(), createDirectoryGroup),
                    { kind: "primary", ic: "plus", disabled: S.ids.dc && (S.admin !== true || (S.accountType === "domain" && !S.directory)) })),
            h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, selHeader("groups", rows.filter(g => !g.directory && g.name !== "sudo").map(g => g.name)),
                    h("th", {}, "Group name"), h("th", {}, "Type"), h("th", {}, "GID"), h("th", {}, "Members"),
                    h("th", { class: "account-actions-heading" }, "Actions"))),
                h("tbody", {}, rows.map(g => g.directory ? h("tr", {},
                    h("td", { class: "chk" }), h("td", { class: "name" }, qualifiedAccount(g.name)), h("td", {}, badge("Active Directory", "info")),
                    h("td", {}, "—"), h("td", {}, "—"), accountActions("group-actions", btn("Members", () => directoryGroup(g.name)), null))
                    : h("tr", { class: S.sel.groups.has(g.name) ? "sel" : "" },
                    selCell("groups", g.name, g.name === "sudo"),
                    h("td", {}, h("div", { class: "name" }, groupLabel(g.name)),
                        g.name === "sudo" ? h("div", { class: "sub" }, "sudo – full admin rights")
                             : g.primaryOf.length ? h("div", { class: "sub" }, `Personal group of ${g.primaryOf.join(", ")}`) : null),
                    h("td", {}, badge("Local Accounts")),
                    h("td", { class: "mono" }, g.gid),
                    h("td", {}, h("div", { class: "tags" }, g.members.length ? g.members.map(m => badge(m)) : h("span", { class: "muted" }, "—"))),
                    accountActions("group-actions",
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

function deleteGroups(names) {
    confirmModal(names.length > 1 ? `Delete ${names.length} groups` : `Delete group ${names[0]}`,
        `Delete ${names.join(", ")}? Users stay, but lose the permissions these groups gave them.`, "Delete",
        async () => {
            for (const n of names) { await NAS.deleteGroup(n); S.sel.groups.delete(n) }
            toast(`Deleted ${names.join(", ")}`);
            await load("ids");
        });
}
