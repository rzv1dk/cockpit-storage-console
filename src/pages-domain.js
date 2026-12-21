"use strict";
/* Storage Console – the Active Directory pages: Domain (health, controllers, backups, alerts, Unix IDs and home folders,
   demotion), Org Units, Computers, DNS and Policies. Loaded after app.js and pages-users.js, before boot.js. */

const dateText = at => at ? new Date(at * 1000).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "Never";
const dayText = at => at ? new Date(at * 1000).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "Never";
const isoDay = at => at ? new Date(at * 1000 - 1000).toISOString().slice(0, 10) : "";
const STATE_BADGE = { ok: ["OK", "ok"], warn: ["Check", "warn"], bad: ["Problem", "bad"] };

/* Organisational units to choose from: the default containers, then every OU by its path. */
function ouOptions(kind = "user", none = null) {
    const base = S.directory?.base || "";
    const defaults = kind === "computer" ? [[`CN=Computers,${base}`, "Computers (default)"]] : kind === "ou" ? [[base, "Top of the domain"]] : [[`CN=Users,${base}`, "Users (default)"]];
    return [...(none ? [["", none]] : []), ...defaults,
        ...(S.directory?.ous || []).filter(o => kind !== "user" || o.name !== "Domain Controllers").map(o => [o.dn, o.label])];
}

async function adRun(fn, ok, ...reload) {
    try {
        await fn();
        if (ok) toast(ok);
    } catch (e) { toast(e.message, true) }
    await Promise.all([load("ids"), ...reload.map(r => r())]);
}

function needsDomain(head) {
    if (S.directory) return null;
    return [head, adminBanner(), errBanner("directory"),
        S.ids?.dc ? loading() : h("div", { class: "panel" }, h("div", { class: "empty" },
            "This server isn't a domain controller. Set up or join a domain in ",
            h("a", { href: "#/settings" }, "Settings → Active Directory"), "."))];
}

/* ---------------- Domain ---------------- */

async function loadDomainPage() {
    if (S.admin !== true) return;
    S.busy.domain = true; render();
    const [checks, dcs, backups] = await Promise.allSettled([NAS.directorySetup("checks"), NAS.directoryDc("sync-status"), NAS.directoryDc("backups")]);
    S.adChecks = checks.status === "fulfilled" ? checks.value.checks : null;
    S.adControllers = dcs.status === "fulfilled" ? dcs.value : null;
    S.adBackups = backups.status === "fulfilled" ? backups.value.backups : null;
    S.err.adChecks = checks.status === "rejected" ? checks.reason.message : "";
    S.err.adControllers = dcs.status === "rejected" ? dcs.reason.message : "";
    S.err.adBackups = backups.status === "rejected" ? backups.reason.message : "";
    S.busy.domain = false; render();
}

/* A settings panel whose fields keep what was typed across redraws until it's saved. */
function settingsForm(title, ic, fields, describe) {
    S.adDraft = S.adDraft || {};
    const m = S.adDraft[title] = S.adDraft[title] || { ...S.directory.settings };
    return { m, panel: (...body) => h("div", { class: "panel" }, h("div", { class: "panel-title" }, icon(ic), title),
        h("div", { class: "panel-body" }, describe ? h("p", { class: "help" }, describe) : null,
            h("div", { class: "form" }, body),
            h("div", { class: "row mt" }, btn("Save", () => adRun(async () => {
                await NAS.saveDirectorySettings(Object.fromEntries(fields.map(k => [k, m[k]])));
                delete S.adDraft[title];
            }, `${title} saved`, loadDomainPage), { kind: "primary", disabled: S.admin !== true })))) };
}

function backupsPanel() {
    const { m, panel } = settingsForm("Backups", "download", ["backupFolder", "backupSchedule", "backupTime", "backupWeekday", "backupKeep"],
        "Offline backups of the whole domain (accounts, policies, DNS and SYSVOL). Keep them on another disk than the domain's own.");
    const list = S.adBackups;
    return [panel(
        field("Folder", h("div", { class: "row" }, textIn(m, "backupFolder", { placeholder: "/srv/data1/ad-backups", spellcheck: "false" }),
            btn("Browse…", () => browseFolder(m.backupFolder || mountedPaths()[0] || "/", p => { m.backupFolder = p; render() })),
            mountedPaths().map(path => btn(`Use ${path}`, () => { m.backupFolder = `${path}/ad-backups`; render() }))),
            helpText("Readable only by root.")),
        field("Automatic backups", selectIn(m, "backupSchedule", [["off", "Off"], ["daily", "Every day"], ["weekly", "Every week"]], render)),
        m.backupSchedule !== "off" ? field("At", h("div", { class: "row" },
            m.backupSchedule === "weekly" ? h("select", { onchange: e => { m.backupWeekday = Number(e.target.value) } },
                ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((d, i) => h("option", { value: i, selected: m.backupWeekday === i ? "" : null }, d))) : null,
            h("input", { type: "time", value: m.backupTime, oninput: e => { m.backupTime = e.target.value } })),
            helpText("Runs as the timer cockpit-storage-console-ad-backup, listed in Scheduled Tasks.")) : null,
        field("Keep", h("div", { class: "row" }, h("input", { type: "number", min: 1, max: 365, value: m.backupKeep, oninput: e => { m.backupKeep = Number(e.target.value) } }), "backups"))),
    h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("log"), "Domain backups", h("span", { class: "spacer" }),
            btn("Back up now", () => adRun(() => NAS.backupDomain(), "Domain backed up", loadDomainPage),
                { kind: "primary", ic: "download", disabled: S.admin !== true || !S.directory.settings.backupFolder })),
        errBanner("adBackups"),
        !list ? loading() : list.length ? h("table", { class: "grid" },
            h("thead", {}, h("tr", {}, h("th", {}, "Backup"), h("th", {}, "Made"), h("th", {}, "Size"), h("th", {}))),
            h("tbody", {}, list.map(b => h("tr", {},
                h("td", { class: "mono" }, b.name), h("td", {}, dateText(b.at)), h("td", {}, fmtBytes(b.size)),
                h("td", { class: "act" }, btn("Restore…", () => restoreModal(b)),
                    btn("Delete", () => confirmModal("Delete backup", `Delete ${b.name}? This can't be undone.`, "Delete",
                        () => adRun(() => NAS.deleteDomainBackup(b.name), "Backup deleted", loadDomainPage)), { kind: "danger" }))))))
            : h("div", { class: "empty" }, S.directory.settings.backupFolder ? "No backups yet." : "Choose a folder above, then back up."))];
}

function restoreModal(backup) {
    const realm = (S.directory.realm || "").toLowerCase();
    const m = { serverName: `${(S.adControllers?.controllers?.find(c => c.self)?.name || "DC").slice(0, 13)}R`, confirm: "" };
    openModal({
        title: "Restore the domain", saveLabel: "Restore", kind: "danger solid",
        render: () => h("div", { class: "form" },
            h("div", { class: "full banner warn" }, icon("warn"), h("div", { class: "txt" },
                `The domain goes back to ${dateText(backup.at)}: every change since then is lost. Use this only to recover a broken domain, with no other controllers running.`)),
            field("Backup", h("input", { type: "text", value: backup.name, readOnly: true })),
            field("New controller name", textIn(m, "serverName", { maxlength: 15, spellcheck: "false" }),
                helpText("A restore makes a new controller from the backup, so it needs a name no controller had. Computers find it through DNS.")),
            field("Type the domain name", textIn(m, "confirm", { placeholder: realm, spellcheck: "false" }))),
        onSave: async () => {
            await NAS.restoreDomain({ name: backup.name, serverName: m.serverName, confirm: m.confirm });
            toast("Domain restored");
            await Promise.all([load("ids"), loadDomainPage()]);
        },
    });
}

const ROLE_NAMES = { schema: "Schema master", naming: "Domain naming master", pdc: "PDC emulator", rid: "RID master",
    infrastructure: "Infrastructure master", domaindns: "Domain DNS zones master", forestdns: "Forest DNS zones master" };

function repair(action, fields, ok) {
    return adRun(async () => {
        const r = await NAS.repairReplication(action, fields);
        if (r?.direct) toast("Pulled directly from the other controller, because this one couldn't find it through DNS. Re-register DNS records to fix that.");
        if (r?.aliases?.length) toast(`Restored the replication DNS aliases of ${r.aliases.join(", ")}`);
        if (r?.remaining) toast(`${r.remaining} database errors are left; they need a terminal (samba-tool dbcheck).`, true);
    }, ok, loadDomainPage);
}

function typedModal(title, message, name, label, action) {
    const m = { confirm: "" };
    openModal({
        title, size: "small", saveLabel: label, kind: "danger solid",
        render: () => h("div", { class: "form" }, h("p", { class: "full" }, message),
            field(`Type ${name}`, textIn(m, "confirm", { placeholder: name, spellcheck: "false" }))),
        onSave: () => action(m.confirm),
    });
}

function controllersPanel() {
    const info = S.adControllers;
    const roles = info?.roles || {};
    const rolesOf = n => Object.entries(roles).filter(([, owner]) => owner.toLowerCase() === n.toLowerCase()).map(([r]) => ROLE_NAMES[r] || r);
    const peers = info?.peers || [];
    const pdc = roles.pdc;
    const linkRows = (links, direction) => links.map(n => h("tr", {},
        h("td", {}, direction === "in" ? `From ${n.peer}` : `To ${n.peer}`), h("td", { class: "mono" }, n.partition),
        h("td", {}, n.lastSuccess || (n.pending ? "Not yet" : "—")),
        h("td", {}, n.failures ? [badge(`${n.failures} failures`, "bad"), h("div", { class: "sub" }, n.message), n.hint ? h("div", { class: "sub" }, n.hint) : null]
            : n.pending ? badge("Waiting", "warn") : badge("OK", "ok"))));
    const off = S.admin !== true;
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("domain"), "Domain controllers and replication"),
        errBanner("adControllers"),
        !info ? loading() : [
            h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, h("th", {}, "Controller"), h("th", {}, "Address"), h("th", {}, "Clock"), h("th", {}, "Roles"), h("th", {}))),
                h("tbody", {}, info.controllers.map(c => {
                    const p = peers.find(x => x.name === c.name);
                    return h("tr", {},
                        h("td", {}, h("div", { class: "name" }, c.name, " ", c.self ? badge("this server", "info") : null), h("div", { class: "sub" }, `${c.dns || "—"} · ${c.site}`)),
                        h("td", {}, c.self ? "—" : p?.resolves ? h("span", { class: "mono" }, p.address) : badge("Doesn't resolve", "bad")),
                        h("td", {}, c.self || p?.offset === null || p?.offset === undefined ? "—"
                            : Math.abs(p.offset) > 240 ? badge(`${p.offset > 0 ? "+" : ""}${p.offset} s`, "bad") : badge(`${p.offset > 0 ? "+" : ""}${p.offset} s`, "ok")),
                        h("td", {}, h("div", { class: "tags" }, rolesOf(c.name).map(r => badge(r)))),
                        h("td", { class: "act" }, c.self ? null : [
                            !p?.resolves ? btn("Add its address…", () => peerAddressModal(c)) : null,
                            btn("Replicate now", () => repair("replicate", { peer: c.name }, `Replicated from ${c.name}`), { disabled: off }),
                            btn("Push changes", () => repair("push", { peer: c.name }, `Pushed changes to ${c.name}`), { disabled: off }),
                            btn("Full resync", () => confirmModal(`Full resync from ${c.name}`, `Copy every object again from ${c.name}, not only recent changes? This clears conflicts that stop replication, and can take a while on a big domain.`,
                                "Resync", () => repair("replicate", { peer: c.name, full: true }, `Full resync from ${c.name} done`)), { disabled: off }),
                        ]));
                }))),
            info.neighbors?.length ? h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, h("th", {}, "Replication"), h("th", {}, "Partition"), h("th", {}, "Last success"), h("th", {}, "Result"))),
                h("tbody", {}, linkRows(info.neighbors, "in"), linkRows(info.outbound || [], "out")))
                : h("div", { class: "panel-body help" }, "This is the domain's only controller. Add another (Settings → Active Directory on a second server, Join as a domain controller) so the domain survives losing this one."),
            info.missingAliases?.length ? h("div", { class: "banner warn" }, icon("warn"), h("div", { class: "txt" },
                `The replication DNS alias of ${info.missingAliases.join(", ")} is missing, so the controllers can't find each other to replicate. Use Re-register DNS records.`)) : null,
            info.sysvol?.missing?.length ? h("div", { class: "banner warn" }, icon("warn"), h("div", { class: "txt" },
                `${info.sysvol.missing.length} group policies are in the directory but not in this controller's SYSVOL. Samba doesn't copy SYSVOL between controllers: use Copy SYSVOL.`)) : null,
            h("div", { class: "panel-body" },
                h("p", { class: "help" }, "Fix replication problems, roughly in this order: names and clocks first, then the links, then the data."),
                h("div", { class: "row" },
                    btn("Re-register DNS records", () => repair("dns-register", {}, "DNS records re-registered"), { disabled: off }),
                    btn("Recalculate replication links", () => repair("kcc", {}, "Replication links recalculated"), { disabled: off }),
                    btn("Fix database errors", () => confirmModal("Fix database errors", "Check the whole directory and fix the errors Samba can fix by itself?", "Fix",
                        () => repair("dbcheck-fix", {}, "Database checked and fixed")), { disabled: off }),
                    peers.length && pdc && pdc !== info.self ? btn(`Copy SYSVOL from ${pdc}`, () => sysvolModal(pdc), { disabled: off }) : null),
                peers.length ? h("div", { class: "row mt" },
                    btn("Move roles…", () => moveRolesModal(info), { disabled: off }),
                    [...new Set(Object.values(roles))].filter(owner => owner !== info.self).map(owner => btn(`Seize roles from ${owner}…`, () => seizeRolesModal(info, owner),
                        { kind: "danger", disabled: off })),
                    peers.filter(p => !Object.values(roles).includes(p.name)).map(p => btn(`Remove ${p.name}…`, () => typedModal(`Remove dead controller ${p.name}`,
                        `Only for a controller that's gone for good and won't come back: its records are removed from the domain. To retire a working controller, demote it on its own Domain page instead.`,
                        p.name, "Remove", confirm => repair("remove-dead", { peer: p.name, confirm }, `Removed ${p.name} from the domain`)), { kind: "danger", disabled: off }))) : null)]);
}

const ROLE_HELP = { pdc: "Time, password changes and Group Policy editing", rid: "Hands out ID ranges for new accounts",
    infrastructure: "Keeps references to other domains up to date", schema: "The only place the schema can change",
    naming: "Adds and removes domains in the forest", domaindns: "The domain's DNS zones", forestdns: "The forest's DNS zones" };

/* Move each role to a chosen controller. Both the holder and the new controller must be running. */
function moveRolesModal(info) {
    const roles = info.roles || {};
    const m = { to: Object.fromEntries(Object.entries(roles).map(([r, owner]) => [r, owner])), adminUser: "Administrator", adminPassword: "" };
    const names = info.controllers.map(c => [c.name, c.self ? `${c.name} (this server)` : c.name]);
    openModal({
        title: "Move domain roles", saveLabel: "Move",
        render: redraw => h("div", { class: "form" },
            h("p", { class: "full help" }, "Choose which controller holds each role. The controller holding a role now, and the one it moves to, must both be running; for a controller that's gone, use Seize instead."),
            h("div", { class: "full" }, h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, h("th", {}, "Role"), h("th", {}, "Held by"), h("th", {}, "Move to"))),
                h("tbody", {}, Object.entries(roles).map(([r, owner]) => h("tr", {},
                    h("td", {}, h("div", { class: "name" }, ROLE_NAMES[r] || r), h("div", { class: "sub" }, ROLE_HELP[r] || "")),
                    h("td", {}, owner),
                    h("td", {}, selectIn(m.to, r, names, redraw))))))),
            h("div", { class: "full row" },
                btn("All to this server", () => { for (const r of Object.keys(roles)) m.to[r] = info.self; redraw() }),
                ...info.controllers.filter(c => !c.self).map(c => btn(`All to ${c.name}`, () => { for (const r of Object.keys(roles)) m.to[r] = c.name; redraw() }))),
            field("Domain administrator", textIn(m, "adminUser", { autocomplete: "off" })),
            field("Password", h("input", { type: "password", autocomplete: "current-password", oninput: e => { m.adminPassword = e.target.value } }),
                helpText("Used for this move only. Never recorded."))),
        onSave: async () => {
            const byTarget = {};
            for (const [r, target] of Object.entries(m.to)) if (target !== roles[r]) (byTarget[target] = byTarget[target] || []).push(r);
            if (!Object.keys(byTarget).length) throw new Error("Choose a new controller for at least one role.");
            for (const [target, list] of Object.entries(byTarget))
                await NAS.repairReplication("fsmo-move", { target, roles: list, adminUser: m.adminUser, adminPassword: m.adminPassword });
            toast(Object.entries(byTarget).map(([t, list]) => `${list.map(r => ROLE_NAMES[r] || r).join(", ")} moved to ${t}`).join("; "));
            await loadDomainPage();
        },
    });
}

/* Take roles from a controller that's gone for good, without asking it. */
function seizeRolesModal(info, owner) {
    const held = Object.entries(info.roles || {}).filter(([, o]) => o === owner).map(([r]) => r);
    const m = { roles: new Set(held), confirm: "" };
    openModal({
        title: `Seize roles from ${owner}`, saveLabel: "Seize", kind: "danger solid",
        render: () => h("div", { class: "form" },
            h("div", { class: "full banner bad" }, icon("warn"), h("div", { class: "txt" },
                `Only when ${owner} is gone for good: ${info.self} takes these roles without asking it. Never start ${owner} again afterwards; remove it from the domain instead.`)),
            field("Roles", h("div", { class: "checks" }, held.map(r => h("label", { class: "check" },
                h("input", { type: "checkbox", checked: m.roles.has(r), onchange: e => e.target.checked ? m.roles.add(r) : m.roles.delete(r) }), ROLE_NAMES[r] || r)))),
            field(`Type ${owner}`, textIn(m, "confirm", { placeholder: owner, spellcheck: "false" }))),
        onSave: async () => {
            if (!m.roles.size) throw new Error("Choose the roles to seize.");
            await NAS.repairReplication("fsmo-seize", { holder: owner, confirm: m.confirm, roles: [...m.roles] });
            toast(`${info.self} now holds ${[...m.roles].map(r => ROLE_NAMES[r] || r).join(", ")}`);
            await loadDomainPage();
        },
    });
}

function peerAddressModal(c) {
    const m = { address: "" };
    openModal({
        title: `Address of ${c.name}`, size: "small", saveLabel: "Add",
        render: () => h("div", { class: "form" }, h("p", { class: "full help" }, `${c.dns} has no address in this controller's DNS, so it can't be reached. Add it here; ${c.name} re-registers its own records once replication works.`),
            field("IPv4 address", textIn(m, "address", { placeholder: "192.168.1.11", spellcheck: "false" }))),
        onSave: async () => {
            const [label, ...zone] = (c.dns || c.name).toLowerCase().split(".");
            await NAS.changeDnsRecord("add-record", { zone: zone.join(".") || S.directory.realm.toLowerCase(), name: label, type: "A", data: m.address.trim() });
            toast(`Added ${c.dns} → ${m.address.trim()}`);
            await loadDomainPage();
        },
    });
}

function sysvolModal(source) {
    const m = { force: false };
    openModal({
        title: `Copy SYSVOL from ${source}`, saveLabel: "Copy", kind: "danger solid",
        render: () => h("div", { class: "form" },
            h("p", { class: "full" }, `Replace this controller's group policy files with ${source}'s. ${source} holds the PDC emulator role, where policies are edited. This controller's copy is kept beside it, renamed.`),
            checkIn(m, "force", `Copy even if ${source} is missing some policies`)),
        onSave: async () => { await NAS.repairReplication("sysvol-sync", { peer: source, force: m.force }); toast(`SYSVOL copied from ${source}`); await loadDomainPage() },
    });
}

function checksPanel() {
    const checks = S.adChecks;
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("shield"), "Health checks", h("span", { class: "spacer" }),
            checks?.some(c => c.id === "certificate") ? btn("Renew certificate…", renewCertificateModal, { disabled: S.admin !== true }) : null,
            checks?.some(c => c.id === "sysvol" && c.state !== "ok") ? btn("Fix SYSVOL permissions", () => adRun(() => NAS.fixSysvol(), "SYSVOL permissions reset", loadDomainPage), { disabled: S.admin !== true }) : null,
            btn(S.busy.domain ? "Checking…" : "Check again", () => void loadDomainPage(), { ic: "refresh", disabled: S.busy.domain })),
        errBanner("adChecks"),
        !checks ? loading() : h("table", { class: "grid" },
            h("thead", {}, h("tr", {}, h("th", {}, "Check"), h("th", {}, "Result"), h("th", {}, "Details"))),
            h("tbody", {}, checks.map(c => h("tr", {}, h("td", { class: "name" }, c.label), h("td", {}, badge(...STATE_BADGE[c.state])), h("td", {}, c.detail))))));
}

function renewCertificateModal() {
    const current = S.adChecks?.find(c => c.id === "certificate");
    openModal({
        title: "Renew the LDAPS certificate", size: "small", saveLabel: "Renew",
        render: () => h("div", { class: "form" },
            h("p", { class: "full" }, "Samba makes its own LDAPS certificate, valid for 700 days, and never renews it. Renewing makes a new one now: the controller restarts, so sign-ins pause for a few seconds."),
            current ? field("Now", h("div", {}, current.detail)) : null,
            h("p", { class: "full help" }, "The old certificate is kept beside the new one. Anything set up to trust the old certificate (a VPN, an app that checks passwords over LDAPS) needs the new one: it's ca.pem in the tls folder of the domain's private folder.")),
        onSave: async () => {
            const r = await NAS.renewCertificate();
            toast(`New certificate, valid until ${dayText(r.expires)}`);
            await loadDomainPage();
        },
    });
}

function alertsPanel() {
    const { m, panel } = settingsForm("Alerts", "warn", ["alerts"],
        "Every 15 minutes, check the domain and send an alert through Updates' notifications when a check starts failing, when it's fixed, and when an account is locked out. Turn on Storage Console events in Updates > Settings > Notifications.");
    return panel(field("Domain alerts", checkIn(m, "alerts", "Send alerts")),
        field("", h("div", { class: "row" }, btn("Open Notifications", () => cockpit.jump("/cockpit-updates/settings")))));
}

function unixHomePanel() {
    const { m, panel } = settingsForm("Unix IDs and home folders", "folder", ["unixIds", "idStart", "homeBase", "homeShare", "homeDrive", "autoHome"],
        "Unix IDs give each domain account the same UID and GID on every Linux server that reads them from the domain (RFC 2307). Home folders are made on this server, owned by the user.");
    return panel(
        field("Unix IDs", checkIn(m, "unixIds", "Give new domain users and groups Unix IDs"),
            helpText("Turning this on also tells this controller to use them (idmap_ldb:use rfc2307) and restarts it.")),
        field("First ID", h("input", { type: "number", min: 1000, value: m.idStart, oninput: e => { m.idStart = Number(e.target.value) } }),
            h("div", { class: "row" }, btn("Give existing accounts Unix IDs", () => confirmModal("Give existing accounts Unix IDs",
                "Give every domain user and security group without one the next free Unix ID? Existing IDs aren't changed.", "Continue",
                () => adRun(async () => { const r = await NAS.assignUnixIds(); toast(`${r.changed} accounts given Unix IDs`) }, null)), { disabled: S.admin !== true }))),
        field("Home folders in", h("div", { class: "row" }, textIn(m, "homeBase", { placeholder: "/srv/data1/homes", spellcheck: "false" }),
            mountedPaths().map(path => btn(`Use ${path}`, () => { m.homeBase = `${path}/homes`; render() }))),
            helpText("Also the Unix home folder given to new accounts.")),
        field("Home share", textIn(m, "homeShare", { placeholder: "homes", spellcheck: "false" }),
            helpText("A share on this server whose folder is the location above. With it, each user's home drive is set in the domain.")),
        field("Home drive", textIn(m, "homeDrive", { placeholder: "H:", maxlength: 2 })),
        field("New users", checkIn(m, "autoHome", "Make a home folder for each new domain user")));
}

function dangerPanel() {
    const others = (S.adControllers?.controllers || []).filter(c => !c.self);
    const realm = (S.directory.realm || "").toLowerCase();
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("power"), "Stop being a domain controller"),
        h("div", { class: "panel-body" },
            h("p", {}, others.length ? "Demote this controller: the other controllers keep the domain, and this server goes back to a standalone file server."
                : "This is the domain's only controller. Removing the domain deletes every domain account, group and policy; computers joined to it can't sign in any more."),
            h("div", { class: "row" }, others.length
                ? btn("Demote this controller…", () => {
                    const m = { server: others[0].dns || others[0].name, adminUser: "Administrator", adminPassword: "" };
                    openModal({
                        title: "Demote this domain controller", saveLabel: "Demote", kind: "danger solid",
                        render: () => h("div", { class: "form" },
                            field("Hand over to", selectIn(m, "server", others.map(c => [c.dns || c.name, c.name]))),
                            field("Domain administrator", textIn(m, "adminUser", { autocomplete: "off" })),
                            field("Password", h("input", { type: "password", autocomplete: "current-password", oninput: e => { m.adminPassword = e.target.value } }))),
                        onSave: async () => { await NAS.demoteController(m); toast("This server is no longer a domain controller"); await load() },
                    });
                }, { kind: "danger", disabled: S.admin !== true })
                : btn("Remove the domain…", () => {
                    const m = { confirm: "" };
                    openModal({
                        title: "Remove the domain", saveLabel: "Remove the domain", kind: "danger solid",
                        render: () => h("div", { class: "form" },
                            h("div", { class: "full banner bad" }, icon("warn"), h("div", { class: "txt" }, S.directory.settings.backupFolder
                                ? "A last backup is made first. The domain's folder is kept, renamed, so it can be recovered by hand."
                                : "No backup folder is set, so no last backup is made. The domain's folder is kept, renamed.")),
                            field("Type the domain name", textIn(m, "confirm", { placeholder: realm, spellcheck: "false" }))),
                        onSave: async () => { await NAS.removeDomain(m); toast("The domain was removed"); await load() },
                    });
                }, { kind: "danger", disabled: S.admin !== true }))));
}

PAGES.domain = () => {
    const head = pageHead("Domain", S.directory ? `${S.directory.realm} (${S.directory.domain}): health, controllers, backups and how accounts are set up.` : "");
    if (S.admin === true && S.directory && S.adChecks === undefined && !S.busy.domain) setTimeout(() => void loadDomainPage());
    return needsDomain(head) || [head, adminBanner(), errBanner("directory"),
        checksPanel(), controllersPanel(), backupsPanel(), alertsPanel(), unixHomePanel(), dangerPanel()];
};

/* ---------------- Org Units ---------------- */

function ouModal(ou) {
    const isNew = !ou;
    const m = { name: ou?.name || "", description: ou?.description || "", parent: ou?.ou || S.directory.base };
    openModal({
        title: isNew ? "Create organisational unit" : `Edit organisational unit – ${ou.label}`, saveLabel: isNew ? "Create" : "Save",
        render: () => h("div", { class: "form" },
            field("Name", textIn(m, "name", { autocomplete: "off" })),
            field("Description", textIn(m, "description", { maxlength: 256 })),
            field("Inside", selectIn(m, "parent", ouOptions("ou").filter(([dn]) => !ou || !dn.toLowerCase().endsWith(ou.dn.toLowerCase()))))),
        onSave: async () => {
            if (isNew) await NAS.createOu(m);
            else await NAS.updateOu(ou.dn, { name: m.name, description: m.description, ...(m.parent !== ou.ou ? { parent: m.parent } : {}) });
            toast(isNew ? `Organisational unit ${m.name} created` : `Organisational unit ${m.name} updated`);
            await load("ids");
        },
    });
}

function ouContents(dn) {
    const d = S.directory;
    const inside = x => x.ou.toLowerCase() === dn.toLowerCase();
    return { users: d.users.filter(inside), groups: d.groups.filter(inside), computers: d.computers.filter(inside), ous: d.ous.filter(inside) };
}

PAGES.ous = () => {
    const head = pageHead("Org Units", "Organisational units arrange domain accounts, so policies can apply to some of them.");
    const missing = needsDomain(head);
    if (missing) return missing;
    if (S.admin === true && !S.gpo && !S.busy.gpo) setTimeout(() => void loadPolicies());
    const linked = dn => (S.gpo?.policies || []).filter(p => p.links.some(l => l.container.toLowerCase() === dn.toLowerCase())).map(p => p.name);
    const rows = S.directory.ous.filter(o => matches(S.q.ous, o.label, o.description));
    return [head, adminBanner(), errBanner("directory"),
        h("div", { class: "panel" },
            h("div", { class: "toolbar" }, searchBox("ous", "Search organisational units"), h("span", { class: "spacer" }),
                btn("Create organisational unit", () => ouModal(), { kind: "primary", ic: "plus", disabled: S.admin !== true })),
            rows.length ? h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, h("th", {}, "Organisational unit"), h("th", {}, "Contains"), h("th", {}, "Policies"), h("th", {}))),
                h("tbody", {}, rows.map(o => {
                    const c = ouContents(o.dn);
                    const builtin = o.name === "Domain Controllers" && o.ou === S.directory.base;
                    return h("tr", {},
                        h("td", {}, h("div", { class: "name" }, o.label), o.description ? h("div", { class: "sub" }, o.description) : null),
                        h("td", {}, [`${c.users.length} users`, `${c.groups.length} groups`, `${c.computers.length} computers`, c.ous.length ? `${c.ous.length} units` : ""].filter(Boolean).join(" · ")),
                        h("td", {}, h("div", { class: "tags" }, linked(o.dn).map(n => badge(n)))),
                        h("td", { class: "act" }, builtin ? null : btn("Edit", () => ouModal(o)),
                            builtin ? null : btn("Delete", () => confirmModal("Delete organisational unit", `Delete ${o.label}? Only an empty one can be deleted.`, "Delete",
                                () => adRun(() => NAS.deleteOu(o.dn), `Deleted ${o.label}`)), { kind: "danger" })));
                })))
                : h("div", { class: "empty" }, S.q.ous ? "No organisational units match." : "No organisational units yet.")),
        h("p", { class: "help" }, "Move a user, group or computer into a unit in its Edit dialog.")];
};

/* ---------------- Computers ---------------- */

function computerModal(c) {
    const isNew = !c;
    const m = { name: c?.name || "", description: "", ou: c?.ou || `CN=Computers,${S.directory.base}`, enabled: c ? c.enabled : true };
    openModal({
        title: isNew ? "Create computer account" : `Edit computer – ${c.name}`, saveLabel: isNew ? "Create" : "Save",
        render: () => h("div", { class: "form" },
            field("Computer name", isNew ? textIn(m, "name", { maxlength: 15, spellcheck: "false" }) : h("input", { type: "text", value: c.name, readOnly: true }),
                isNew ? helpText("Pre-create the account, so the computer can join with this name. Up to 15 letters, digits and dashes.") : null),
            isNew ? field("Description", textIn(m, "description", { maxlength: 256 })) : null,
            field("Organisational unit", selectIn(m, "ou", ouOptions("computer"))),
            !isNew ? field("Options", checkIn(m, "enabled", "Allow this computer to sign in to the domain")) : null),
        onSave: async () => {
            if (isNew) await NAS.createComputer(m);
            else {
                if (m.ou !== c.ou) await NAS.moveDirectoryObject(c.account, m.ou);
                if (m.enabled !== c.enabled) await NAS.changeComputer(c.name, m.enabled ? "enable" : "disable");
            }
            toast(isNew ? `Computer ${m.name} created` : `Computer ${c.name} updated`);
            await load("ids");
        },
    });
}

PAGES.computers = () => {
    const head = pageHead("Computers", "Computers joined to the domain, and accounts made ready for computers about to join.");
    const missing = needsDomain(head);
    if (missing) return missing;
    const rows = S.directory.computers.filter(c => matches(S.q.computers, c.name, c.dns, c.os, c.ouLabel));
    return [head, adminBanner(), errBanner("directory"),
        h("div", { class: "panel" },
            h("div", { class: "toolbar" }, searchBox("computers", "Search computers"), h("span", { class: "spacer" }),
                btn("Create computer account", () => computerModal(), { kind: "primary", ic: "plus", disabled: S.admin !== true })),
            rows.length ? h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, h("th", {}, "Computer"), h("th", {}, "Operating system"), h("th", {}, "Organisational unit"),
                    h("th", {}, "Last signed in"), h("th", {}, "Status"), h("th", {}))),
                h("tbody", {}, rows.map(c => h("tr", {},
                    h("td", {}, h("div", { class: "name" }, c.name, " ", c.controller ? badge("domain controller", "info") : null), c.dns ? h("div", { class: "sub" }, c.dns) : null),
                    h("td", {}, c.os || "—"), h("td", {}, c.ouLabel), h("td", {}, dateText(c.lastLogon)),
                    h("td", {}, c.enabled ? badge("Enabled", "ok") : badge("Disabled", "bad")),
                    h("td", { class: "act" }, c.controller ? null : [
                        btn("Edit", () => computerModal(c)),
                        btn("Reset", () => confirmModal(`Reset ${c.name}`, `Reset the computer account? ${c.name} loses its trust with the domain until it's joined again with this account.`, "Reset",
                            () => adRun(() => NAS.changeComputer(c.name, "reset"), `Computer ${c.name} reset`))),
                        btn("Delete", () => confirmModal(`Delete ${c.name}`, `Delete the computer account? ${c.name} can't sign in to the domain until it's joined again.`, "Delete",
                            () => adRun(() => NAS.changeComputer(c.name, "delete"), `Deleted ${c.name}`)), { kind: "danger" })])))))
                : h("div", { class: "empty" }, S.q.computers ? "No computers match." : "No computers yet."))];
};

/* ---------------- DNS ---------------- */

const DNS_HELP = { A: "IPv4 address, such as 192.168.1.20", AAAA: "IPv6 address", CNAME: "Another name, such as nas.lab.example.test",
    MX: "Mail server and priority, such as mail.lab.example.test 10", TXT: "Text", PTR: "The name this address belongs to",
    SRV: "Target, port, priority and weight, such as host.lab.example.test 443 0 100", NS: "Name server" };

async function loadDns(zone) {
    if (S.admin !== true || !S.directory) return;
    S.busy.dns = true; render();
    try {
        const zones = await NAS.directoryDns("zones");
        S.dns = { ...zones, zone: zone || S.dns?.zone || zones.realm, names: null };
        S.dns.names = (await NAS.directoryDns("records", { zone: S.dns.zone })).names;
        delete S.err.dns;
    } catch (e) { S.err.dns = e.message }
    S.busy.dns = false; render();
}

function dnsRecordModal(name, record) {
    const isNew = !record;
    const m = { name: name || "", type: record?.type || "A", data: record?.data || "" };
    openModal({
        title: isNew ? `Add DNS record in ${S.dns.zone}` : `Edit DNS record – ${name}`, saveLabel: isNew ? "Add" : "Save",
        render: redraw => h("div", { class: "form" },
            field("Name", isNew ? textIn(m, "name", { placeholder: "nas (or @ for the zone itself)", spellcheck: "false" }) : h("input", { type: "text", value: name, readOnly: true })),
            field("Type", isNew ? selectIn(m, "type", Object.keys(DNS_HELP).map(t => [t, t]), redraw) : h("input", { type: "text", value: m.type, readOnly: true })),
            field("Value", textIn(m, "data", { spellcheck: "false" }), helpText(DNS_HELP[m.type]))),
        onSave: async () => {
            if (isNew) await NAS.changeDnsRecord("add-record", { zone: S.dns.zone, name: m.name, type: m.type, data: m.data });
            else await NAS.changeDnsRecord("update-record", { zone: S.dns.zone, name, type: m.type, data: record.data, newData: m.data });
            toast(isNew ? `DNS record ${m.name} added` : `DNS record ${name} updated`);
            await loadDns();
        },
    });
}

function reverseZone(network) {
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.0\/24$|^(\d{1,3})\.(\d{1,3})\.0\.0\/16$/.exec(network.trim());
    if (!match) return network.trim();
    return match[1] ? `${match[3]}.${match[2]}.${match[1]}.in-addr.arpa` : `${match[5]}.${match[4]}.in-addr.arpa`;
}

function dnsZoneModal() {
    const m = { kind: "reverse", zone: "" };
    openModal({
        title: "Create DNS zone", size: "small", saveLabel: "Create",
        render: redraw => h("div", { class: "form" },
            field("Kind", selectIn(m, "kind", [["reverse", "Reverse lookup (addresses to names)"], ["forward", "Forward lookup (names to addresses)"]], redraw)),
            field(m.kind === "reverse" ? "Network" : "Zone name", textIn(m, "zone", { placeholder: m.kind === "reverse" ? "192.168.1.0/24" : "office.example.test", spellcheck: "false" }),
                m.kind === "reverse" ? helpText("A /24 or /16 network, or the zone name itself (1.168.192.in-addr.arpa).") : null)),
        onSave: async () => {
            const zone = m.kind === "reverse" ? reverseZone(m.zone) : m.zone.trim();
            await NAS.changeDnsZone("create-zone", zone);
            toast(`DNS zone ${zone} created`);
            await loadDns(zone);
        },
    });
}

PAGES.dns = () => {
    const head = pageHead("DNS", "The domain's DNS: the names domain computers look up.");
    const missing = needsDomain(head);
    if (missing) return missing;
    if (S.admin === true && !S.dns && !S.busy.dns && !S.err.dns) setTimeout(() => void loadDns());
    const dns = S.dns;
    const showSystem = S.dnsSystem;
    const rows = (dns?.names || []).filter(n => (showSystem || !/^_|DnsZones$/.test(n.name)) && matches(S.q.dns, n.name, ...n.records.map(r => r.data)))
        .flatMap(n => n.records.length ? n.records.map(r => ({ name: n.name, record: r })) : []);
    const ownZone = z => z === dns?.realm || z === `_msdcs.${dns?.realm}`;
    return [head, adminBanner(), errBanner("dns"),
        h("div", { class: "panel" },
            h("div", { class: "toolbar" },
                dns ? h("select", { "aria-label": "Zone", onchange: e => void loadDns(e.target.value) },
                    dns.zones.map(z => h("option", { value: z.name, selected: z.name === dns.zone ? "" : null }, z.name))) : null,
                searchBox("dns", "Search records"),
                h("label", { class: "check" }, h("input", { type: "checkbox", checked: !!showSystem, onchange: e => { S.dnsSystem = e.target.checked; render() } }), "Show the domain's service records"),
                h("span", { class: "spacer" }),
                dns && !ownZone(dns.zone) ? btn("Delete zone", () => confirmModal("Delete DNS zone", `Delete ${dns.zone} and all its records?`, "Delete",
                    async () => { await NAS.changeDnsZone("delete-zone", dns.zone); toast(`Deleted ${dns.zone}`); S.dns.zone = dns.realm; await loadDns(dns.realm) }), { kind: "danger" }) : null,
                btn("Create zone", dnsZoneModal, { disabled: S.admin !== true }),
                btn("Add record", () => dnsRecordModal(), { kind: "primary", ic: "plus", disabled: S.admin !== true || !dns })),
            !dns?.names ? loading() : rows.length ? h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, h("th", {}, "Name"), h("th", {}, "Type"), h("th", {}, "Value"), h("th", {}, "TTL"), h("th", {}))),
                h("tbody", {}, rows.map(({ name, record }) => h("tr", {},
                    h("td", { class: "name" }, name), h("td", {}, badge(record.type)), h("td", { class: "mono" }, record.data), h("td", {}, record.ttl ? `${record.ttl} s` : "—"),
                    h("td", { class: "act" }, ["SOA", "NS"].includes(record.type) && name === "@" ? null : [
                        btn("Edit", () => dnsRecordModal(name, record)),
                        btn("Delete", () => confirmModal("Delete DNS record", `Delete ${name} ${record.type} ${record.data}?`, "Delete",
                            async () => { await NAS.changeDnsRecord("delete-record", { zone: dns.zone, name, type: record.type, data: record.data }); toast(`Deleted ${name}`); await loadDns() }), { kind: "danger" })])))))
                : h("div", { class: "empty" }, S.q.dns ? "No records match." : "No records yet.")),
        h("p", { class: "help" }, "Domain controllers register their own records; change those only if you know why. Point domain computers at this server's address for DNS.")];
};

/* ---------------- Policies ---------------- */

async function loadPolicies() {
    if (S.admin !== true || !S.directory) return;
    S.busy.gpo = true; render();
    const [gpo, policy] = await Promise.allSettled([NAS.directoryGpo("list"), NAS.directory("password-policy")]);
    S.gpo = gpo.status === "fulfilled" ? gpo.value : S.gpo;
    S.passwordPolicy = policy.status === "fulfilled" ? policy.value : S.passwordPolicy;
    S.err.gpo = gpo.status === "rejected" ? gpo.reason.message : "";
    S.err.passwordPolicy = policy.status === "rejected" ? policy.reason.message : "";
    S.busy.gpo = false; render();
}

function passwordPolicyPanel() {
    const p = S.passwordPolicy;
    if (!p) return h("div", { class: "panel" }, h("div", { class: "panel-title" }, icon("key"), "Password policy"), errBanner("passwordPolicy") || loading());
    const m = S.policyDraft = S.policyDraft || { ...p };
    const num = (key, unit, min, max) => h("div", { class: "row" }, h("input", { type: "number", min, max, value: m[key], oninput: e => { m[key] = Number(e.target.value) } }), unit);
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("key"), "Password policy"),
        h("div", { class: "panel-body" },
            h("div", { class: "form" },
                field("Complexity", h("label", { class: "check" }, h("input", { type: "checkbox", checked: m.complexity === "on", onchange: e => { m.complexity = e.target.checked ? "on" : "off" } }),
                    "Need three of: capitals, lower case, digits, symbols")),
                field("Minimum length", num("minLength", "characters", 0, 255)),
                field("Remember", num("historyLength", "previous passwords", 0, 24)),
                field("Change every", num("maxAge", "days (0: never)", 0, 999)),
                field("Keep at least", num("minAge", "days before changing again", 0, 998)),
                field("Lock out after", num("lockoutThreshold", "wrong passwords (0: never)", 0, 999)),
                field("Lock out for", num("lockoutDuration", "minutes", 0, 99999)),
                field("Count wrong passwords for", num("lockoutReset", "minutes", 0, 99999))),
            h("div", { class: "row mt" }, btn("Save", () => adRun(async () => {
                const changed = Object.fromEntries(Object.entries(m).filter(([k, v]) => v !== p[k]));
                await NAS.savePasswordPolicy(changed);
                S.policyDraft = null;
            }, "Password policy saved", loadPolicies), { kind: "primary", disabled: S.admin !== true }))));
}

function policyModal(policy) {
    const isNew = !policy;
    const containers = [[S.directory.base, "Whole domain"], ...S.directory.ous.map(o => [o.dn, o.label])];
    const m = { name: policy?.name || "", link: "", enforced: false, letter: "S:", path: "", label: "" };
    if (isNew) {
        return openModal({
            title: "Create group policy", saveLabel: "Create", size: "small",
            render: () => h("div", { class: "form" }, field("Name", textIn(m, "name", { autocomplete: "off" })),
                field("Apply to", selectIn(m, "link", [["", "Nothing yet"], ...containers]))),
            onSave: async () => {
                const r = await NAS.changePolicy("create", { name: m.name });
                if (m.link) await NAS.changePolicy("link", { guid: r.guid, name: m.name, container: m.link });
                toast(`Group policy ${m.name} created`);
                await loadPolicies();
            },
        });
    }
    const current = () => S.gpo.policies.find(p => p.guid === policy.guid) || policy;
    const dialog = openModal({
        title: `Edit group policy – ${policy.name}`, saveLabel: null,
        tabs: [
            { id: "links", label: "Applies to", render: redraw => h("div", { class: "form" },
                field("Linked to", h("div", { class: "tags" }, current().links.length ? current().links.map(l => h("span", { class: "badge" }, l.label, l.enforced ? " (enforced)" : "", " ",
                    h("button", { type: "button", class: "linkbtn", "aria-label": `Unlink from ${l.label}`, onclick: async () => {
                        await NAS.changePolicy("unlink", { guid: policy.guid, name: policy.name, container: l.container }); await loadPolicies(); redraw();
                    } }, "×"))) : "Nothing")),
                field("Add a link", h("div", { class: "row" }, selectIn(m, "link", [["", "Choose…"], ...containers]),
                    h("label", { class: "check" }, h("input", { type: "checkbox", onchange: e => { m.enforced = e.target.checked } }), "Enforced"),
                    btn("Link", async () => {
                        if (!m.link) return toast("Choose where it applies.", true);
                        await NAS.changePolicy("link", { guid: policy.guid, name: policy.name, container: m.link, enforced: m.enforced });
                        await loadPolicies(); redraw();
                    })))) },
            { id: "drives", label: "Drive maps", hidden: policy.builtin, render: redraw => h("div", { class: "form" },
                field("Mapped drives", current().drives.length ? h("div", { class: "dirlist" }, current().drives.map(d => h("div", { class: "pad row" },
                    h("b", {}, d.letter), ` ${d.path}${d.label ? ` (${d.label})` : ""}`, h("span", { class: "spacer" }),
                    btn("Remove", async () => { await NAS.changePolicy("remove-drive", { guid: policy.guid, name: policy.name, letter: d.letter }); await loadPolicies(); redraw() }, { kind: "danger" }))))
                    : helpText("None yet.")),
                field("Drive letter", selectIn(m, "letter", "DEFGHIJKLMNOPQRSTUVWXYZ".split("").map(l => [`${l}:`, `${l}:`]))),
                field("Share", textIn(m, "path", { placeholder: "\\\\nas\\Shared", spellcheck: "false" }), helpText("Users of computers in the linked units get this drive when they sign in to Windows.")),
                field("Label", textIn(m, "label", { maxlength: 60 })),
                field("", h("div", { class: "row" }, btn("Add drive", async () => {
                    await NAS.changePolicy("add-drive", { guid: policy.guid, name: policy.name, letter: m.letter, path: m.path, label: m.label });
                    m.path = m.label = ""; await loadPolicies(); redraw();
                })))) },
            { id: "name", label: "Name", hidden: policy.builtin, render: () => h("div", { class: "form" },
                field("Name", textIn(m, "name")),
                field("", h("div", { class: "row" }, btn("Rename", async () => {
                    await NAS.changePolicy("rename", { guid: policy.guid, name: m.name }); toast(`Group policy renamed to ${m.name}`); await loadPolicies(); dialog.close();
                })))) },
        ],
    });
}

PAGES.policies = () => {
    const head = pageHead("Policies", "Password rules for every domain account, and group policies for computers and users in organisational units.");
    const missing = needsDomain(head);
    if (missing) return missing;
    if (S.admin === true && !S.gpo && !S.busy.gpo) setTimeout(() => void loadPolicies());
    const list = S.gpo?.policies;
    return [head, adminBanner(),
        passwordPolicyPanel(),
        h("div", { class: "panel" },
            h("div", { class: "panel-title" }, icon("shield"), "Group policies", h("span", { class: "spacer" }),
                btn("Create group policy", () => policyModal(), { kind: "primary", ic: "plus", disabled: S.admin !== true })),
            errBanner("gpo"),
            !list ? loading() : h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, h("th", {}, "Policy"), h("th", {}, "Applies to"), h("th", {}, "Drive maps"), h("th", {}))),
                h("tbody", {}, list.map(p => h("tr", {},
                    h("td", {}, h("div", { class: "name" }, p.name), p.builtin ? h("div", { class: "sub" }, "Built in") : null),
                    h("td", {}, h("div", { class: "tags" }, p.links.length ? p.links.map(l => badge(`${l.label}${l.enforced ? " (enforced)" : ""}`)) : h("span", { class: "muted" }, "Not linked"))),
                    h("td", {}, p.drives.length ? p.drives.map(d => d.letter).join(" ") : "—"),
                    h("td", { class: "act" }, btn("Edit", () => policyModal(p)),
                        btn("Back up", () => adRun(async () => { const r = await NAS.changePolicy("backup", { guid: p.guid, name: p.name }); toast(`Saved to ${r.folder}`) }, null, loadPolicies),
                            { disabled: !S.directory.settings.backupFolder }),
                        p.builtin ? null : btn("Delete", () => confirmModal("Delete group policy", `Delete ${p.name}? It stops applying everywhere it's linked.`, "Delete",
                            () => adRun(() => NAS.changePolicy("delete", { guid: p.guid, name: p.name }), `Deleted ${p.name}`, loadPolicies)), { kind: "danger" }))))))),
        h("p", { class: "help" }, "Backing up a single policy needs the backup folder on the Domain page. Edit other settings of a policy with Windows' Group Policy Management, which reads the same policies.")];
};
