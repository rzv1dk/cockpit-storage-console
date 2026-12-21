"use strict";
/* Storage Console – start-up: theme, routing and the administrative access watch. Loaded last. */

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
    if (S.page === "settings") {
        load("updateSchedule");
        void loadDirectorySetup();
    }
    if (S.page === "logs" && S.admin === true) void loadChanges();
    if (["overview", "users", "groups", "settings", "shares", ...DIRECTORY_PAGES].includes(S.page)) void loadDirectory().then(render);
    if (S.page === "domain" && S.admin === true) void loadDomainPage();
    if (S.page === "dns" && S.admin === true) void loadDns();
    if (["policies", "ous"].includes(S.page) && S.admin === true) void loadPolicies();
    if (S.page === "overview") void loadDirectoryHealth().then(render);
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
                if (S.page === "settings") void loadDirectorySetup();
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
