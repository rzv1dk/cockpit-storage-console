"use strict";
/* Storage Console – Overview, Storage Health, Logs and Settings pages. Loaded after app.js (helpers, state and the page shell), before boot.js. */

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
        zone ? h("p", { class: "help zone-note" }, `Times are in the server's time zone, ${zone}.`) : null,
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
        h("div", { class: "panel" }, h("div", { class: "panel-title" }, icon("log"), "Keep logs"), h("div", { class: "panel-body" }, Kit.logControls({ name: "Storage Console", helper: ["/usr/local/sbin/cockpit-storage-console-runner"], onChange: () => void loadChanges() }))),
    ];
};

function quotaPanel() {
    const q = S.quotas;
    const state = S.admin !== true ? "Needs administrative access."
        : S.err.quotas ? S.err.quotas
        : !q ? "Checking…"
        : q.mode === "local" ? "This server has ZFS, so quotas are set directly."
        : q.mode === "off" ? "Not set up. On Proxmox, install the host quota service (see the README), share its folder with this container, then choose that folder here."
        : q.error || `Set by the quota service on ${q.host || "the host"}, through ${q.folder}.`;
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("folder"), "ZFS quotas", h("span", { class: "spacer" }),
            btn("Quota folder…", configureQuotaFolder, { ic: "edit", disabled: S.admin !== true }),
            btn("Refresh", () => load("quotas"), { ic: "refresh" })),
        h("div", { class: "panel-body" },
            h("p", {}, state),
            h("p", { class: "help" }, "A quota limits a shared folder that is its own ZFS dataset. Set it by editing the folder under Shared Folders.")));
}

function configureQuotaFolder() {
    NAS.quotaFolder().then(current => {
        const form = { path: current };
        openModal({
            title: "ZFS quota folder", saveLabel: "Save",
            render: () => h("div", { class: "form" }, field("Folder", textIn(form, "path", { spellcheck: "false" }),
                helpText("Where the host's quota folder is mounted on this server. Leave empty if this server has ZFS itself, or to turn quotas off."))),
            onSave: async () => { await NAS.saveQuotaFolder(form.path); await load("quotas"); },
        });
    }, e => toast(e.message, true));
}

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
        quotaPanel(),
        directorySettingsPanel(),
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
                h("p", { class: "help" }, "ZFS and SMART checks and ZFS quotas run on the Proxmox host, not in this container. The host tools, collector and quota service must be installed or maintained on Proxmox; this page cannot install them."))),
        updatesPanel(),
    ];
};

function directorySettingsPanel() {
    const directory = S.directory;
    const setup = S.directorySetup;
    const standalone = setup && ["", "standalone server"].includes(setup.role);
    const member = setup?.role === "member server";
    const installing = S.installing.has("samba-ad-dc");
    const off = S.admin !== true;
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("domain"), "Active Directory", " ",
            setup ? badge(setup.role === "active directory domain controller" ? "Domain controller" : member ? (setup.trusted ? "Domain member" : "Domain member: trust failed")
                : setup.installed ? "Installed, no domain" : "Not set up", setup.role === "active directory domain controller" || (member && setup.trusted) ? "ok" : member ? "bad" : "") : null),
        errBanner("directory"),
        errBanner("directorySetup"),
        h("div", { class: "panel-body" },
            h("p", {}, directory ? `This server is a domain controller for ${directory.realm} (${directory.domain}). Domain users and groups are on the Users and User Groups pages, beside local accounts; the domain itself is under Active Directory in the sidebar.`
                : member ? `This server is a member of ${setup.realm} (${setup.workgroup}). Domain users and groups can be given access to its shared folders.`
                    : S.ids?.dc ? "This server is a Samba domain controller."
                        : "Make this server the controller of a new domain, another controller of an existing one, or a member file server of an existing domain."),
            h("div", { class: "row" },
                directory ? btn("Open the domain", () => cockpit.location.go(["domain"]), { kind: "primary" }) : null,
                member ? btn("Leave the domain…", () => adminModal("Leave the domain", `Leave ${setup.realm}? Domain accounts lose access to this server's shares; local accounts keep theirs.`,
                    "Leave", fields => NAS.leaveDomain(fields), "Left the domain"), { kind: "danger", disabled: off }) : null,
                standalone && !setup.installed ? btn(installing ? "Installing…" : "Install Samba AD", directoryInstallModal,
                    { ic: "download", disabled: off || S.installing.size > 0 }) : null,
                standalone && setup.installed ? btn("Set up a new domain…", directoryProvisionModal, { kind: "primary", disabled: off }) : null,
                standalone && setup.installed ? btn("Join as a domain controller…", () => directoryJoinModal(true), { disabled: off }) : null,
                standalone ? btn("Join a domain as a member…", () => directoryJoinModal(false), { disabled: off }) : null,
                standalone && setup.installed ? btn("Uninstall Samba AD", directoryUninstallModal, { kind: "danger", disabled: off }) : null),
            setup?.role === "active directory domain controller"
                ? h("p", { class: "help" }, "To stop being a domain controller, use the Domain page.") : null,
            standalone ? h("p", { class: "help" }, "A domain controller needs Samba AD installed, a static IPv4 address, a free DNS port (53) and, in an unprivileged LXC, UID/GID mappings that cover 3000000–3007999. A member only needs to reach the domain's controllers.") : null));
}

/* A dialog asking for a domain administrator's name and password, for joining, leaving and demoting. */
function adminModal(title, message, label, action, done) {
    const m = { adminUser: "Administrator", adminPassword: "" };
    openModal({
        title, size: "small", saveLabel: label, kind: "danger solid",
        render: () => h("div", { class: "form" }, h("p", { class: "full" }, message),
            field("Domain administrator", textIn(m, "adminUser", { autocomplete: "off" })),
            field("Password", h("input", { type: "password", autocomplete: "current-password", oninput: e => { m.adminPassword = e.target.value } }))),
        onSave: async () => {
            await action(m); toast(done); await load(); await loadDirectorySetup();
            if (S.page === "domain") await loadDomainPage();
        },
    });
}

function directoryJoinModal(controller) {
    const m = { realm: "", domain: "", server: "", address: "", forwarder: "", adminUser: "Administrator", adminPassword: "", confirm: false };
    openModal({
        title: controller ? "Join a domain as a domain controller" : "Join a domain as a member", saveLabel: "Join",
        render: () => h("div", { class: "form" },
            h("p", { class: "full help" }, controller
                ? "This server becomes another controller of an existing domain: it copies the whole directory and shares the load. Use it so the domain survives losing one controller."
                : "This file server joins an existing domain, so domain users and groups can be given access to its shared folders. Its local accounts stay."),
            field("DNS domain", textIn(m, "realm", { placeholder: "lab.example.test", spellcheck: "false" })),
            field("Short domain name", textIn(m, "domain", { placeholder: "LAB", spellcheck: "false" })),
            field("A domain controller's address", textIn(m, "server", { placeholder: "192.168.1.10", spellcheck: "false" })),
            controller ? [
                field("This server's static IPv4 address", textIn(m, "address", { placeholder: "192.168.1.11", spellcheck: "false" })),
                field("Upstream DNS IPv4 address", textIn(m, "forwarder", { placeholder: "192.168.1.1", spellcheck: "false" })),
            ] : null,
            field("Domain administrator", textIn(m, "adminUser", { autocomplete: "off" })),
            field("Password", h("input", { type: "password", autocomplete: "current-password", oninput: e => { m.adminPassword = e.target.value } }),
                helpText("Used once to join, then forgotten. Never recorded.")),
            checkIn(m, "confirm", controller ? "I want this server to become a controller of this domain" : "I want this server to join this domain")),
        onSave: async () => {
            if (!m.confirm) throw new Error("Confirm that you want to join the domain.");
            const { realm, domain, server, address, forwarder, adminUser, adminPassword } = m;
            if (controller) await NAS.joinDomainController({ realm, domain, server, address, forwarder, adminUser, adminPassword });
            else await NAS.joinDomainMember({ realm, domain, server, adminUser, adminPassword });
            toast(controller ? `This server is now a controller of ${realm}` : `Joined ${realm}`);
            await load("ids", "services");
            await loadDirectorySetup();
        },
    });
}

async function loadDirectorySetup() {
    S.directorySetup = null;
    delete S.err.directorySetup;
    if (S.admin === true) {
        try {
            const setup = await NAS.directorySetup("status");
            if (S.admin === true) S.directorySetup = setup;
        } catch (e) { S.err.directorySetup = e.message; }
    }
    render();
}

function directoryInstallModal() {
    openModal({
        title: "Install Samba AD", size: "small", saveLabel: "Install",
        render: () => h("p", {}, "Install the Samba AD domain controller package (samba-ad-dc) from the NAS container's configured apt repositories? This doesn't create or join a domain."),
        onSave: async () => {
            S.installing.add("samba-ad-dc"); render();
            try {
                await NAS.installDirectory();
                toast("samba-ad-dc installed");
            } finally { S.installing.delete("samba-ad-dc"); render() }
            await loadDirectorySetup();
        },
    });
}

function directoryUninstallModal() {
    confirmModal("Uninstall Samba AD", "Remove the samba-ad-dc package from this standalone server? Its configuration files are kept.",
        "Uninstall", async () => {
            await NAS.uninstallDirectory();
            toast("samba-ad-dc removed");
            await loadDirectorySetup();
        });
}

function directoryProvisionModal() {
    const m = { realm: "", domain: "", address: "", forwarder: "", password: "", confirmation: "", confirm: false };
    openModal({
        title: "Set up a new Active Directory domain", saveLabel: "Create domain",
        render: () => h("div", { class: "form" },
            h("p", { class: "full help" }, "This creates a new domain and switches this standalone Samba server to a domain controller. It does not join an existing domain."),
            field("DNS domain", textIn(m, "realm", { placeholder: "lab.example.test" })),
            field("Short domain name", textIn(m, "domain", { placeholder: "LAB" })),
            field("Static server IPv4 address", textIn(m, "address", { placeholder: "192.168.1.10", spellcheck: "false" })),
            field("Upstream DNS IPv4 address", textIn(m, "forwarder", { placeholder: "192.168.1.1", spellcheck: "false" }),
                helpText("Names outside the domain are looked up here.")),
            field("Domain Administrator password", h("input", { type: "password", autocomplete: "new-password", oninput: e => { m.password = e.target.value; } })),
            field("Confirm password", h("input", { type: "password", autocomplete: "new-password", oninput: e => { m.confirmation = e.target.value; } })),
            checkIn(m, "confirm", "I want this standalone server to become a controller for a new domain")),
        onSave: async () => {
            if (!m.password || m.password !== m.confirmation) throw new Error("Passwords don't match.");
            if (!m.confirm) throw new Error("Confirm that you want to create a new domain.");
            const { realm, domain, address, forwarder, password } = m;
            const result = await NAS.provisionDirectory({ realm, domain, address, forwarder, password });
            toast(`Domain ${result.realm} created. Point this server and domain computers at ${result.address} for DNS.`);
            await load("ids", "services");
            await loadDirectorySetup();
        },
    });
}

function accountTotals(ids, directory) {
    if (!ids || (ids.dc && !directory)) return {};
    return {
        users: ids.users.length + (directory?.users.length ?? 0),
        groups: ids.groups.length + (directory?.groups.length ?? 0),
    };
}

function directoryHealthPanel() {
    const health = S.directoryHealth;
    if (health?.configured === false || (!health && !S.ids?.dc && !S.err.directoryHealth)) return null;
    let label = "Unavailable", detail = "Enable administrative access to check domain health.", tone = "";
    if (S.err.directoryHealth) detail = S.err.directoryHealth;
    if (health?.configured) {
        if (!health.running) {
            label = "Stopped"; detail = "The local Active Directory service is not running."; tone = "bad";
        } else if (health.trusted !== undefined) {
            label = health.trusted ? "Healthy" : "Trust check failed";
            detail = "Domain member · Winbind and machine-account trust"; tone = health.trusted ? "ok" : "bad";
        } else if (health.replicationError) {
            label = "Replication unavailable"; detail = "Samba is running but did not return replication status."; tone = "warn";
        } else if (health.failures || health.pending) {
            label = "Replication needs attention"; tone = "warn";
            detail = `${health.failures} failed · ${health.pending} pending partition checks`;
        } else {
            label = health.partitions ? "Healthy" : "Running"; tone = "ok";
            detail = health.partitions ? `${health.partitions} inbound partition checks passed · ${health.peers} peer(s)`
                : "Domain controller · no replication peers reported";
        }
    }
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("domain"), "Active Directory", " ", badge(label, tone),
            h("span", { class: "spacer" }), btn("Refresh", () => loadDirectoryHealth().then(render), { ic: "refresh", disabled: S.admin !== true })),
        h("div", { class: "panel-body" }, health?.realm ? h("p", {}, `Domain: ${health.realm}`) : null, h("p", {}, detail)));
}

/* Expected data mounts: the folders where data lives, each checked to be really mounted (and, optionally, to be the
   filesystem type expected) before Storage Console offers it or makes home folders there. */
function dataMountsPanel() {
    const list = S.mounts;
    const off = S.admin !== true || !list;
    const save = async (next, message) => {
        await NAS.saveDataMounts(next.filter(m => !m.invalid).map(({ path, type }) => ({ path, type })));
        toast(message);
        await load("mounts");
    };
    const status = m => m.invalid ? badge("Can't be read", "bad")
        : m.mounted ? badge(`Mounted (${m.actual})`, "ok")
            : m.actual ? badge(`${m.actual}, expected ${m.type}`, "bad")
                : m.missing ? badge("Folder missing", "bad") : badge("Not mounted", "bad");
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("folder"), "Expected data mounts", h("span", { class: "spacer" }),
            btn("Check again", () => load("mounts"), { ic: "refresh" }),
            btn("Add data mount", () => dataMountModal(null, list || [], save), { kind: "primary", ic: "plus", disabled: off })),
        errBanner("mounts"),
        !list ? (S.err.mounts ? null : loading()) : list.length ? h("table", { class: "grid" },
            h("thead", {}, h("tr", {}, h("th", {}, "Folder"), h("th", {}, "Expected type"), h("th", {}, "Status"), h("th", {}, "Disk"), h("th", {}, "Free"), h("th", {}))),
            h("tbody", {}, list.map(m => h("tr", {},
                h("td", {}, h("div", { class: "name mono" }, m.path), m.real ? h("div", { class: "sub" }, `Link to ${m.real}`) : null,
                    m.invalid ? h("div", { class: "sub" }, "Not a valid line: remove it and add the mount again.") : null),
                h("td", {}, m.type || h("span", { class: "muted" }, "Any")),
                h("td", {}, status(m)),
                h("td", { class: "mono" }, m.source || "—"),
                h("td", {}, m.size ? `${fmtBytes(m.avail)} of ${fmtBytes(m.size)}` : "—"),
                h("td", { class: "act" },
                    m.invalid ? null : btn("Edit", () => dataMountModal(m, list, save), { disabled: off }),
                    btn("Remove", () => confirmModal("Remove data mount", `Stop expecting ${m.path}? Its files aren't touched; it's no longer offered in folder pickers.`, "Remove",
                        () => save(list.filter(x => x !== m), `Stopped expecting ${m.path}`)), { kind: "danger", disabled: off }))))))
            : h("div", { class: "empty" }, "No data mounts yet. Add the folders where your data disks are mounted."),
        h("div", { class: "panel-body" }, h("p", { class: "help" },
            "Mounted ones appear in folder pickers. Home folders, shared folders and domain backups under them are only made while the mount is there, so nothing is written to the system disk by mistake.")));
}

async function dataMountModal(current, list, save) {
    let found = [];
    try { found = await NAS.listMountPoints() } catch (_) { /* typed by hand instead */ }
    const taken = new Set(list.filter(m => m !== current).map(m => m.path));
    const choices = found.filter(f => !taken.has(f.path));
    const m = { path: current?.path || choices[0]?.path || "", type: current?.type ?? choices[0]?.type ?? "", pick: current ? "" : choices[0]?.path || "" };
    const typeOf = path => found.find(f => f.path === path)?.type || "";
    openModal({
        title: current ? `Edit data mount – ${current.path}` : "Add data mount", saveLabel: current ? "Save" : "Add",
        render: redraw => h("div", { class: "form" },
            !current && choices.length ? field("Mounted now", selectIn(m, "pick", [...choices.map(f => [f.path, `${f.path} — ${f.type}, ${fmtBytes(f.size)} (${f.source})`]), ["", "Another folder…"]], () => {
                if (m.pick) { m.path = m.pick; m.type = typeOf(m.pick) }
                redraw();
            })) : null,
            current || !m.pick || !choices.length ? field("Folder", h("div", { class: "row" },
                textIn(m, "path", { placeholder: "/srv/data1", spellcheck: "false" }),
                btn("Browse…", () => browseFolder(m.path || "/", p => { m.path = p; m.type = m.type || typeOf(p); redraw() }))),
                helpText("Where the disk is mounted, or a folder that must be on it.")) : null,
            field("Expected type", selectIn(m, "type", [["", "Any filesystem"], ...[...new Set([typeOf(m.path), m.type, "zfs", "ext4", "xfs", "btrfs", "nfs4", "cifs"].filter(Boolean))].map(t => [t, t])]),
                helpText("With a type, a different filesystem mounted there (or the bare folder) isn't accepted."))),
        onSave: async () => {
            const path = (m.path || "").trim().replace(/\/+$/, "");
            if (!path.startsWith("/") || path === "") throw new Error("Choose the folder where the disk is mounted.");
            if (taken.has(path)) throw new Error(`${path} is already in the list.`);
            const entry = { path, type: m.type };
            await save(current ? list.map(x => x === current ? entry : x) : [...list, entry], current ? `Data mount ${path} saved` : `Data mount ${path} added`);
        },
    });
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
    const totals = accountTotals(S.ids, S.directory);
    return [
        pageHead("Overview", "Who can access this NAS, what they can see, and how its file services and disks are doing."),
        adminBanner(),
        unhealthy.length ? h("div", { class: "banner bad" }, icon("warn"), h("div", { class: "txt" }, h("b", {}, "Storage problem: "),
            unhealthy.map(p => `${p.name} (${p.state})`).join(", "), ". ", h("a", { href: "#/health", onclick: e => { e.preventDefault(); cockpit.location.go(["health"]) } }, "See Storage Health"))) : null,
        Kit.tiles([
            { icon: icon("user"), color: "blue", label: "Users", value: count(totals.users),
                sub: S.ids?.dc && !S.directory ? (S.admin === true ? "Domain totals unavailable" : "Domain totals require administrative access")
                    : `accounts · ${count(totals.groups)} groups`, onclick: go("users") },
            { icon: icon("folder"), color: "amber", label: "Shared folders", value: count(S.shares?.shares.length), sub: "SMB shares", onclick: go("shares") },
            { icon: icon("smb"), color: !smb ? "slate" : running(smb) ? "green" : "amber", label: "Win/Mac (SMB)", value: state(smb), sub: "Samba", onclick: go("smb") },
            { icon: icon("nfs"), color: !nfs ? "slate" : running(nfs) ? "green" : "slate", label: "NFS", value: state(nfs), sub: `${count(S.nfs?.exports.length)} exports`, onclick: go("nfs") },
            { icon: icon("disk"), color: !S.health ? "slate" : unhealthy.length ? "red" : "green", label: "Storage health",
              value: !S.health ? "Unknown" : unhealthy.length ? "Problem" : "Healthy", sub: S.health ? `${pools.length} host pool${pools.length === 1 ? "" : "s"}` : "no host report", onclick: go("health") }], "Status"),
        directoryHealthPanel(),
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
