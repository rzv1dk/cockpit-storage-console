/* Storage Console – system layer.
 *
 * Every privileged action is an argv array (never a shell string), validated before use, and run through the root
 * helper (cockpit-storage-console-runner exec), which runs only the programs Storage Console uses. It runs with
 * superuser:"require" so it fails loudly instead of half-succeeding. Configuration files are written by the helper too.
 */
"use strict";

const NAS = (() => {
    const NFS_FILE = "/etc/exports.d/storage-console.exports";
    const UPDATER = "/usr/local/sbin/storage-console-updater";
    const UID_MIN = 1000, UID_MAX = 59999;

    /* ---------- process helpers ---------- */

    /* With administrative access, a program runs through the root helper's allowlist; the helper itself, and its
       installation, run directly. The output, errors and exit status are the program's own either way. */
    async function run(argv, { input, admin = true, environ, direct = false } = {}) {
        if (admin && !direct && argv[0] !== RUNNER) {
            await ensureHelper();
            return spawnOnce([RUNNER, "exec"], { admin, input: JSON.stringify({ argv, input, environ }), label: argv[0] });
        }
        return spawnOnce(argv, { input, admin, environ });
    }
    function spawnOnce(argv, { input, admin, environ, label = argv[0] }) {
        return new Promise((resolve, reject) => {
            const opts = { err: "message" };
            if (admin) opts.superuser = "require";
            if (environ) opts.environ = environ;
            const proc = cockpit.spawn(argv, opts);
            proc.then(out => resolve(out), ex => {
                const msg = (ex && (ex.message || ex.problem)) || String(ex);
                const err = new Error(`${label}: ${msg}`.trim());
                err.exitStatus = ex && ex.exit_status;
                reject(err);
            });
            if (input !== undefined) proc.input(input);
        });
    }
    const tryRun = (argv, opts) => run(argv, opts).catch(() => "");

    /* The root helper (cockpit-storage-console-runner): settings files, change records and a few checks.
       It ships beside this file and is installed as root when missing or out of date. */
    const RUNNER = "/usr/local/sbin/cockpit-storage-console-runner";
    const RUNNER_VERSION = 16;
    const helper = async (args, opts = {}) => JSON.parse(await run([RUNNER, ...args], opts));
    let helperReady = null;
    /* The helper is backward compatible: one at least as new as this page is used as it is. After an update, a page
       still open from before finds a newer helper (or a newer bundled one) and asks to be reloaded, instead of failing. */
    let staleNotice = false;
    const noticeStale = () => {
        if (staleNotice) return;
        staleNotice = true;
        if (typeof toast === "function") toast("Storage Console was updated. Reload the page (Ctrl+Shift+R) to use the new version.", true);
    };
    function ensureHelper() {
        if (!helperReady) helperReady = (async () => {
            const current = await helper(["version"]).then(r => r.version, () => 0);
            if (current > RUNNER_VERSION) noticeStale();
            if (current < RUNNER_VERSION) {
                const response = await fetch("cockpit-storage-console-runner", { cache: "no-store" });
                const text = response.ok ? await response.text() : "";
                const bundled = Number((/\n# version: (\d+)\n/.exec(text) || [])[1] || 0);
                if (!text.startsWith("#!/usr/bin/python3") || bundled < RUNNER_VERSION)
                    fail("The bundled root helper is missing or older than this page. Reinstall Storage Console.");
                if (bundled > RUNNER_VERSION) noticeStale();
                await run(["install", "-d", "-m", "0755", "/usr/local/sbin"], { direct: true });
                await cockpit.file(RUNNER, { superuser: "require" }).replace(text);
                await run(["chmod", "0755", RUNNER], { direct: true });
            }
            await helper(["migrate"]);
            return true;
        })().catch(e => { helperReady = null; throw e });
        return helperReady;
    }
    /* Every change is recorded with who made it; passwords never are. */
    async function recordChange(action, details = "", error = null) {
        try {
            await ensureHelper();
            const user = (await cockpit.user()).name;
            await run([RUNNER, "record"], { input: JSON.stringify({ action, details, status: error ? "failed" : "ok", error: error ? String(error.message || error) : "" }),
                environ: [`COCKPIT_STORAGE_CONSOLE_USER=${user}`] });
        } catch (_) { /* a missing record never blocks the change itself */ }
    }
    const changes = async hours => { await ensureHelper(); return helper(["logs", String(hours)]) };
    const change = async id => helper(["log", id]);
    const about = async () => { await ensureHelper(); return helper(["about"]) };

    async function updateScheduleStatus() {
        if (!await run(["test", "-x", UPDATER], { admin: false }).then(() => true, () => false))
            return { available: false };
        const [schedule, last] = await Promise.all([
            run([UPDATER, "status"], { admin: false }),
            tryRun([UPDATER, "last"], { admin: false }),
        ]);
        return { available: true, schedule: JSON.parse(schedule), last: last ? JSON.parse(last) : null };
    }

    const saveUpdateSchedule = (user, settings) => run([UPDATER, "schedule", user, JSON.stringify(settings)]);

    function readFile(path, admin = false) {
        const f = cockpit.file(path, admin ? { superuser: "require" } : {});
        return f.read().finally(() => f.close());
    }
    /* Configuration files are written (or, with null, removed) by the root helper. With expect, the file must still
       hold that text, or nothing is written. */
    async function writeFile(path, content, expect) {
        await ensureHelper();
        return helper(["write-file"], { input: JSON.stringify({ path, text: content, ...(expect !== undefined ? { expect } : {}) }) });
    }

    /* ---------- validation ---------- */

    const NAME_RE = /^[a-z_][a-z0-9_-]{0,31}$/;
    const SHARE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/;
    const RESERVED_SHARES = ["global", "homes", "printers", "print$", "ipc$"];
    const SYSTEM_DIRS = ["/", "/bin", "/boot", "/dev", "/etc", "/lib", "/lib64", "/proc",
        "/root", "/run", "/sbin", "/sys", "/usr", "/var", "/var/lib", "/var/log"];
    const HOST_RE = /^[A-Za-z0-9.*?:/\[\]_-]{1,255}$/;
    const SHELLS = { "/usr/sbin/nologin": "File access only (no shell)", "/bin/bash": "Shell login (bash)" };

    function fail(msg) { throw new Error(msg) }
    function checkName(n, what = "Name") {
        if (!NAME_RE.test(n))
            fail(`${what} must start with a lowercase letter or "_" and contain only a–z, 0–9, "_" or "-" (max 32).`);
    }
    function checkPassword(p) {
        if (!p) fail("Password cannot be empty.");
        if (/[\0\n\r]/.test(p)) fail("Password cannot contain line breaks.");
    }
    function checkText(t, what) {
        if (/[\0\n\r:,]/.test(t)) fail(`${what} cannot contain line breaks, ":" or ",".`);
    }
    function checkShareName(n) {
        if (!SHARE_RE.test(n)) fail("Folder name must start with a letter or digit and use only letters, digits, spaces, . _ -");
        if (RESERVED_SHARES.includes(n.toLowerCase())) fail(`"${n}" is a reserved name.`);
    }
    function normPath(p) {
        p = (p || "").trim().replace(/\/+$/, "") || "/";
        if (!p.startsWith("/") || /[\0\n\r"]/.test(p) || p.split("/").includes(".."))
            fail("Path must be absolute, without '..', quotes or line breaks.");
        if (SYSTEM_DIRS.includes(p)) fail(`Refusing to share system directory ${p}.`);
        return p;
    }

    /* ---------- users & groups ---------- */

    /* Asked of the root helper: testparm run as the signed-in account can fail on a domain controller (its files
       aren't all readable by other accounts), which made the page treat the controller as a standalone server.
       Without administrative access, testparm as the account is the fallback. */
    async function serverRole() {
        const asRoot = await ensureHelper().then(() => helper(["role"])).then(r => r.role, () => null);
        if (asRoot !== null) return asRoot;
        return (await tryRun(["testparm", "-s", "--parameter-name=server role"], { admin: false })).trim();
    }
    const isDomainController = async () => (await serverRole()) === "active directory domain controller";

    async function directory(action, fields = {}) {
        await ensureHelper();
        return helper(["directory"], { input: JSON.stringify({ action, ...fields }) });
    }
    async function directorySetup(action, fields = {}) {
        await ensureHelper();
        return helper(["directory-setup"], { input: JSON.stringify({ action, ...fields }) });
    }
    /* Domain accounts and setup. Changes go through the change-record wrapper below, like local accounts. */
    const createDirectoryUser = (name, { password, displayName = "", groups = [], mustChange = false }) =>
        directory("create-user", { name, password, displayName, groups, mustChange });
    const updateDirectoryUser = (name, fields) => directory("update-user", { name, ...fields });
    const setDirectoryPassword = (name, password, mustChange = false) => directory("password", { name, password, mustChange });
    const deleteDirectoryUser = name => directory("delete-user", { name });
    const createDirectoryGroup = (name, members = [], fields = {}) => directory("create-group", { name, members, ...fields });
    const setDirectoryGroupMembers = (name, members) => directory("set-members", { name, members });
    const deleteDirectoryGroup = name => directory("delete-group", { name });
    async function importDirectoryUsers(rows) {
        const results = [];
        for (const row of rows) {
            if (row.status !== "ready") { results.push(row); continue }
            try {
                await directory("import-user", { name: row.name, groups: row.groups });
                results.push({ ...row, status: "created", reason: "Disabled until a password is set and sign-in is allowed" });
            } catch (e) { results.push({ ...row, status: "failed", reason: e.message }) }
        }
        return results;
    }
    const directoryCall = (command, action, fields = {}) => ensureHelper().then(() => helper([command], { input: JSON.stringify({ action, ...fields }) }));
    const directoryDns = (action, fields) => directoryCall("directory-dns", action, fields);
    const directoryGpo = (action, fields) => directoryCall("directory-gpo", action, fields);
    const directoryDc = (action, fields) => directoryCall("directory-dc", action, fields);
    // Changes, recorded below like every other change.
    const unlockDirectoryUser = name => directory("unlock", { name });
    const makeDirectoryHome = name => directory("make-home", { name });
    const createOu = fields => directory("create-ou", fields);
    const updateOu = (dn, fields) => directory("update-ou", { dn, ...fields });
    const deleteOu = dn => directory("delete-ou", { dn });
    const moveDirectoryObject = (name, ou) => directory("move", { name, ou });
    const updateDirectoryGroup = (name, fields) => directory("update-group", { name, ...fields });
    const createComputer = fields => directory("create-computer", fields);
    const changeComputer = (name, action) => directory(`${action}-computer`, { name });
    const savePasswordPolicy = policy => directory("password-policy", { policy });
    const assignUnixIds = () => directory("assign-unix-ids");
    const saveDirectorySettings = settings => directoryDc("settings", { settings });
    const changeDnsRecord = (action, fields) => directoryDns(action, fields);
    const changeDnsZone = (action, zone) => directoryDns(action, { zone });
    const changePolicy = (action, fields) => directoryGpo(action, fields);
    const backupDomain = () => directoryDc("backup");
    const deleteDomainBackup = name => directoryDc("delete-backup", { name });
    const restoreDomain = fields => directoryDc("restore", fields);
    const replicateNow = () => directoryDc("replicate");
    const fixSysvol = () => directoryDc("fix-sysvol");
    const renewCertificate = () => directoryDc("renew-cert");
    const repairReplication = (action, fields = {}) => directoryDc(action, fields);
    const demoteController = fields => directoryDc("demote", fields);
    const removeDomain = fields => directoryDc("remove-domain", fields);
    const joinDomainController = fields => directorySetup("join-dc", { ...fields, confirm: true });
    const joinDomainMember = fields => directorySetup("join-member", { ...fields, confirm: true });
    const leaveDomain = fields => directorySetup("leave", fields);
    const installDirectory = () => directorySetup("install");
    const uninstallDirectory = () => directorySetup("uninstall", { confirm: true });
    const provisionDirectory = fields => directorySetup("provision", { ...fields, confirm: true });
    async function parseUsersCsv(text) {
        await ensureHelper();
        return (await helper(["users-csv"], { input: text })).users;
    }
    async function shareDirectory() {
        const dc = await isDomainController();
        if (dc) { const list = await directory("list"); return { ...list, groups: list.groups.map(group => group.name) } }
        const domain = (await tryRun(["wbinfo", "--own-domain"], { admin: false })).trim();
        const role = await serverRole();
        if (!domain || role !== "member server") return null;
        const [users, groups] = await Promise.all(["-u", "-g"].map(flag => run(["wbinfo", flag], { admin: false })));
        const accounts = text => text.trim().split("\n").filter(Boolean).map(name =>
            name.toUpperCase().startsWith(`${domain.toUpperCase()}\\`) ? name.slice(domain.length + 1) : name)
            .filter(name => !name.includes("\\"));
        return { domain, users: accounts(users).map(name => ({ name })), groups: accounts(groups) };
    }

    function parseColon(text) {
        return text.split("\n").filter(Boolean).map(l => l.split(":"));
    }

    async function loadIdentities() {
        const dc = await isDomainController();
        const [pw, gr, smb] = await Promise.all([
            run(["getent", "passwd", "-s", "files"], { admin: false }),
            run(["getent", "group", "-s", "files"], { admin: false }),
            dc ? "" : tryRun(["pdbedit", "-L", "-w"]),
        ]);
        const smbState = {};
        for (const f of parseColon(smb))
            if (f.length > 4) smbState[f[0]] = /D/.test(f[4]) ? "disabled" : "enabled";

        const groupsByGid = {}, allGroups = [];
        for (const f of parseColon(gr)) {
            const g = { name: f[0], gid: +f[2], members: (f[3] || "").split(",").filter(Boolean), primaryOf: [] };
            groupsByGid[g.gid] = g;
            allGroups.push(g);
        }
        const users = [];
        for (const f of parseColon(pw)) {
            const uid = +f[2];
            if (uid < UID_MIN || uid > UID_MAX) continue;
            const primary = groupsByGid[+f[3]];
            const u = {
                name: f[0], uid, gid: +f[3], fullname: (f[4] || "").split(",")[0],
                home: f[5], shell: f[6], smb: smbState[f[0]] || "none",
                primaryGroup: primary ? primary.name : String(f[3]),
                groups: allGroups.filter(g => g.members.includes(f[0])).map(g => g.name),
            };
            if (primary) primary.primaryOf.push(u.name);
            users.push(u);
        }
        // Groups shown in the UI: regular groups, plus sudo as "administrators".
        const groups = allGroups.filter(g => (g.gid >= UID_MIN && g.gid <= UID_MAX) || g.name === "sudo");
        users.sort((a, b) => a.name.localeCompare(b.name));
        groups.sort((a, b) => (a.name === "sudo" ? -1 : b.name === "sudo" ? 1 : a.name.localeCompare(b.name)));
        return { users, groups, dc };
    }

    async function setLinuxPassword(name, pw) {
        checkName(name, "Username"); checkPassword(pw);
        await run(["chpasswd"], { input: `${name}:${pw}\n` });
    }
    async function setSambaPassword(name, pw) {
        checkName(name, "Username"); checkPassword(pw);
        if (await isDomainController()) fail("Use the Active Directory account to change its SMB password.");
        await run(["smbpasswd", "-a", "-s", name], { input: `${pw}\n${pw}\n` });
        await run(["smbpasswd", "-e", name]);
    }
    async function setSambaEnabled(name, on) {
        checkName(name, "Username");
        if (await isDomainController()) fail("Use the Active Directory account to change its sign-in status.");
        await run(["smbpasswd", on ? "-e" : "-d", name]);
    }

    async function createEmptyHome(path, name, parent) {
        await ensureHelper();
        await helper(["make-home", path, name, parent]);
    }

    async function createUser({ name, fullname = "", password, groups = [], shell, smb, home = true, uid = "", homePath = "", homeMode = "default", existingShare = "" }) {
        checkName(name, "Username"); checkPassword(password); checkText(fullname, "Full name");
        if (smb && await isDomainController()) fail("Create an Active Directory user for SMB access on this server.");
        if (!SHELLS[shell]) fail("Unknown login type.");
        if (!["default", "custom", "existing", "private"].includes(homeMode)) fail("Unknown home option.");
        groups.forEach(g => checkName(g, "Group"));
        let uidValue = "";
        if (uid !== "" && uid !== null && uid !== undefined) {
            if (!/^\d+$/.test(String(uid)) || Number(uid) < UID_MIN || Number(uid) > UID_MAX)
                fail(`UID must be an unused integer from ${UID_MIN} to ${UID_MAX}.`);
            uidValue = String(Number(uid));
            let taken = false;
            try { await run(["getent", "passwd", uidValue], { admin: false }); taken = true }
            catch (e) { if (e.exitStatus !== 2) throw e }
            if (taken) fail(`UID ${uidValue} is already in use.`);
        }
        let path = "", privateParent = "";
        if (homeMode !== "default") {
            if (!homePath) fail("Enter an absolute home folder path.");
            path = normPath(homePath);
            if (SYSTEM_DIRS.some(p => p !== "/" && (path === p || path.startsWith(p + "/"))))
                fail("Choose a home folder outside system directories.");
            await requireDataMount(path);
            if (homeMode === "existing" || homeMode === "private") {
                if (!home) fail("Creating a home folder is required for this option.");
                const shares = await loadShares();
                if (homeMode === "existing") {
                    if (!smb) fail("Using an existing SMB share requires Windows/Mac access.");
                    const share = shares.shares.find(s => s.name === existingShare);
                    if (!share || !share.path) fail("Choose an existing share.");
                    const base = share.path.replace(/\/+$/, "");
                    if (path !== base && !path.startsWith(base + "/")) fail("Home folder must be the selected share or inside it.");
                } else {
                    if (!smb) fail("A private SMB share requires Windows/Mac access.");
                    checkShareName(name);
                    if (shares.shares.some(s => s.name.toLowerCase() === name.toLowerCase())) fail(`A share named ${name} already exists.`);
                    let exists = false;
                    await ensureHelper();
                    exists = (await helper(["path-exists", path])).exists;
                    if (exists) fail("The private home path already exists; choose a new folder to avoid exposing existing data.");
                    const parent = path.slice(0, path.lastIndexOf("/")) || "/";
                    const resolved = (await run(["realpath", "-e", "--", parent])).trim();
                    const bases = await homeBases();
                    if (!underBase(resolved, bases))
                        fail(`For a private share choose an existing parent under ${describeBases(bases)}.`);
                    if (resolved !== parent) fail("The private home parent must not contain symlinks or redundant path components.");
                    privateParent = resolved;
                }
            }
        }
        const argv = ["useradd", home && homeMode !== "private" ? "--create-home" : "--no-create-home", "--user-group",
            "--shell", shell, "--comment", fullname];
        if (uidValue) argv.push("--uid", uidValue);
        if (path) argv.push("--home-dir", path);
        if (groups.length) argv.push("--groups", groups.join(","));
        argv.push("--", name);
        await run(argv);
        try {
            await setLinuxPassword(name, password);
            if (smb) await setSambaPassword(name, password);
        } catch (e) {
            throw new Error(`User ${name} was created, but setting the password failed: ${e.message}`);
        }
        if (homeMode === "private") {
            try {
                await createEmptyHome(path, name, privateParent);
                await saveShare({ name, path, comment: `Home folder for ${name}`, everyone: "none",
                    perms: { [name]: "rw" }, guest: false, hidden: false, recycle: false,
                    timeMachine: false, tmMaxSize: "", vfs: [], params: {} }, true, null);
            } catch (e) {
                throw new Error(`User ${name} was created, but home folder/share setup did not complete: ${e.message}. The folder or SMB share may exist; inspect them before retrying.`);
            }
        }
    }

    // `managed` = the groups the UI shows; memberships outside it are preserved.
    async function updateUser(name, { fullname, groups, shell, homePath, createHome = false }, current, managed, self) {
        checkName(name, "Username"); checkText(fullname, "Full name");
        if (!SHELLS[shell] && shell !== current.shell) fail("Unknown login type.");
        groups.forEach(g => checkName(g, "Group"));
        if (name === self && current.groups.includes("sudo") && !groups.includes("sudo"))
            fail("You can't remove your own administrator rights from here – you would lock yourself out.");
        const keep = current.groups.filter(g => !managed.includes(g));
        const finalGroups = [...new Set([...keep, ...groups])].filter(g => g !== current.primaryGroup);
        let newHome = "", created = false;
        if (homePath !== undefined && homePath !== current.home) {
            if (!homePath) fail("Home folder path cannot be empty.");
            newHome = normPath(homePath);
            if (SYSTEM_DIRS.some(p => p !== "/" && (newHome === p || newHome.startsWith(p + "/"))))
                fail("Choose a home folder outside system directories.");
            const live = (await run(["getent", "passwd", name], { admin: false })).trim().split(":");
            if (live.length < 7 || live[5] !== current.home) fail("The account's home has changed since this form was opened. Refresh and try again.");
            await requireDataMount(newHome);
            let isDir = false;
            try { await run(["test", "-d", newHome]); isDir = true }
            catch (e) { if (e.exitStatus !== 1) throw e }
            if (!isDir) {
                if (!createHome) fail("The new home folder does not exist. Select the create option or choose an existing folder.");
                const parent = newHome.slice(0, newHome.lastIndexOf("/")) || "/";
                const resolved = (await run(["realpath", "-e", "--", parent])).trim();
                const bases = await homeBases();
                if (!underBase(resolved, bases) || resolved !== parent)
                    fail(`Choose an existing parent under ${describeBases(bases)} without symlinks.`);
                try { await createEmptyHome(newHome, name, parent); created = true }
                catch (e) { throw new Error(`Could not create the new home folder; the account was not changed. A folder may have been created: ${e.message}`) }
            }
        }
        const argv = ["usermod", "--comment", fullname, "--groups", finalGroups.join(",")];
        if (shell !== current.shell) argv.push("--shell", shell);
        if (newHome) argv.push("--home", newHome);
        argv.push("--", name);
        try { await run(argv) }
        catch (e) {
            if (created) throw new Error(`The account was not updated, but the new empty home folder ${newHome} was created: ${e.message}`);
            throw e;
        }
    }

    async function deleteUser(name, removeHome, self) {
        checkName(name, "Username");
        if (name === self) fail("You can't delete the account you are logged in with.");
        if (!await isDomainController()) await tryRun(["smbpasswd", "-x", name]);
        await run(["userdel", ...(removeHome ? ["--remove"] : []), "--", name]);
    }

    async function createGroup(name, members) {
        checkName(name, "Group name");
        await run(["groupadd", "--", name]);
        if (members.length) await setGroupMembers(name, members);
    }
    async function setGroupMembers(name, members, self) {
        checkName(name, "Group name");
        members.forEach(m => checkName(m, "Username"));
        if (name === "sudo" && self && !members.includes(self))
            fail("You can't remove yourself from administrators – you would lock yourself out.");
        await run(["gpasswd", "-M", members.join(","), name]);
    }
    async function deleteGroup(name) {
        checkName(name, "Group name");
        if (name === "sudo") fail("The administrators group can't be deleted.");
        await run(["groupdel", "--", name]);
    }

    /* ---------- Samba shared folders (registry via `net conf`) ---------- */

    const truthy = v => /^(yes|true|1|on)$/i.test((v || "").trim());
    const splitList = v => (v || "").split(/[\s,]+/).filter(Boolean);
    const normPrincipal = p => p.replace(/^[@+&]+/, "@");
    const principalList = text => (text || "").match(/(?:[^\s,"]+|"[^"]*")+/g)?.map(
        token => normPrincipal(token.replace(/"/g, ""))) || [];

    function formatPrincipal(principal) {
        const name = principal.replace(/^@/, "");
        if (!name.includes("\\")) {
            checkName(name, "User/group");
            return principal;
        }
        if (!/^[a-z0-9][a-z0-9.-]{0,62}\\(?!-)[^\\/",\x00-\x1f\x7f]{1,128}$/i.test(name))
            fail("Invalid Active Directory user or group.");
        return principal.startsWith("@") ? `@"${name}"` : `"${name}"`;
    }

    function parseIni(text) {
        const out = [];
        let cur = null;
        for (const raw of text.split("\n")) {
            const l = raw.trim();
            if (!l || l[0] === "#" || l[0] === ";") continue;
            const m = l.match(/^\[(.+)\]$/);
            if (m) { cur = { name: m[1], params: {} }; out.push(cur); continue }
            const i = l.indexOf("=");
            if (cur && i > 0) cur.params[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim();
        }
        return out;
    }

    function shareFromParams(name, p, source) {
        const ro = p["read only"] !== undefined ? truthy(p["read only"])
            : ["writeable", "writable", "write ok"].some(k => p[k] !== undefined) ? !truthy(p.writeable ?? p.writable ?? p["write ok"])
                : true;
        const valid = principalList(p["valid users"]);
        const readL = principalList(p["read list"]);
        const writeL = principalList(p["write list"]);
        const deny = principalList(p["invalid users"]);
        const everyone = valid.length ? "none" : ro ? "ro" : "rw";
        const perms = {};
        for (const x of new Set([...valid, ...readL, ...writeL, ...deny])) {
            if (deny.includes(x)) perms[x] = "deny";
            else if (valid.length && !valid.includes(x)) continue;
            else if (writeL.includes(x) || (!ro && !readL.includes(x))) perms[x] = "rw";
            else perms[x] = "ro";
        }
        const vfs = splitList(p["vfs objects"]);
        return {
            name, source, params: p,
            path: p.path || "", comment: p.comment || "",
            everyone, perms,
            guest: truthy(p["guest ok"] ?? p.public),
            smbEncryption: p["server smb encrypt"] ?? p["smb encrypt"] ?? "",
            smbAccessEnum: p["access based share enum"] ?? "",
            hidden: (p.browseable ?? p.browsable) !== undefined && !truthy(p.browseable ?? p.browsable),
            recycle: vfs.includes("recycle"),
            timeMachine: truthy(p["fruit:time machine"]),
            tmMaxSize: p["fruit:time machine max size"] || "",
            vfs,
        };
    }

    async function loadShares() {
        const [reg, conf] = await Promise.all([
            run(["net", "conf", "list"]).catch(e => { e.registry = true; throw e }),
            readFile("/etc/samba/smb.conf").catch(() => ""),
        ]);
        const registry = parseIni(reg).filter(s => s.name.toLowerCase() !== "global")
            .map(s => shareFromParams(s.name, s.params, "registry"));
        const fileShares = parseIni(conf || "").filter(s => !["global", "homes", "printers", "print$"].includes(s.name.toLowerCase()))
            .map(s => shareFromParams(s.name, s.params, "file"));
        const registryEnabled = hasRegistryShares(conf) || await sambaSetting("registry shares").then(truthy, () => false);
        const shares = [...registry, ...fileShares.filter(f => !registry.some(r => r.name.toLowerCase() === f.name.toLowerCase()))];
        shares.sort((a, b) => a.name.localeCompare(b.name));
        return { shares, registryEnabled };
    }

    function hasRegistryShares(conf) {
        return parseIni(conf || "").some(({ name, params }) => name.toLowerCase() === "global" &&
            (params.include?.toLowerCase() === "registry" || params["config backend"]?.toLowerCase() === "registry" ||
             truthy(params["registry shares"]))) ||
            /^\s*include\s*=\s*registry\s*$/im.test((conf || "").split(/^\s*\[(?!global\])/im)[0]);
    }

    async function enableRegistryShares() {
        const path = "/etc/samba/smb.conf";
        const before = await readFile(path, true);
        if (!before) fail("No Samba configuration was found.");
        if (hasRegistryShares(before) || await sambaSetting("registry shares").then(truthy, () => false)) return { backup: null };
        const marker = "# Storage Console registry shares", end = "# end Storage Console registry shares";
        const text = insertInSection(before.replace(/\n*$/, "\n"), "global", [marker, "    include = registry", end, ""], marker, end);
        const role = await isDomainController();
        return applyBindingFile(path, before, text, [role ? "samba-ad-dc.service" : "smbd.service"],
            candidate => run(["testparm", "-s", "--", candidate]));
    }

    const MANAGED_VFS = ["catia", "fruit", "streams_xattr", "recycle"];

    async function saveShare(s, isNew, folder) {
        checkShareName(s.name);
        const path = normPath(s.path);
        checkText(s.comment, "Description");
        const ro = [], rw = [], deny = [];
        for (const [who, acc] of Object.entries(s.perms)) {
            ({ ro, rw, deny })[acc]?.push(formatPrincipal(who));
        }
        if (s.everyone === "none" && !ro.length && !rw.length)
            fail("Nobody would have access. Give at least one user or group Read or Read/Write, or allow everyone.");
        if (s.tmMaxSize && !/^\d+(\.\d+)?\s*[KMGT]?B?$/i.test(s.tmMaxSize)) fail("Time Machine size must look like 500G or 2T.");

        const existing = s.params || {};
        const shareOptions = {};
        if (s.smbEncryption !== undefined && s.smbEncryption !== (existing["server smb encrypt"] ?? existing["smb encrypt"] ?? "")) {
            if (!["", "required"].includes(s.smbEncryption)) fail("Invalid SMB encryption setting.");
            if (s.smbEncryption === "required") {
                const [encryption, max] = await Promise.all([sambaSetting("server smb encrypt"), smbProtocol("max")]);
                if (["off", "no", "disabled"].includes(encryption.toLowerCase()) || !max.startsWith("SMB3"))
                    fail("This share requires SMB 3 and server-wide encryption negotiation.");
            }
            shareOptions["server smb encrypt"] = s.smbEncryption || null;
            shareOptions["smb encrypt"] = null;
        }
        if (s.smbAccessEnum !== undefined && s.smbAccessEnum !== (existing["access based share enum"] ?? "")) {
            if (!["", "yes", "no"].includes(s.smbAccessEnum)) fail("Invalid SMB share visibility setting.");
            shareOptions["access based share enum"] = s.smbAccessEnum || null;
        }

        if (isNew) await enableRegistryShares();
        if (folder && folder.create) {
            // Made, and given to the group, by the root helper without following a link another user could change.
            if (folder.group) checkName(folder.group, "Group");
            await ensureHelper();
            await helper(["share-folder", path, ...(folder.group ? [folder.group] : [])]);
        } else {
            await run(["test", "-d", path]).catch(() => fail(`Folder ${path} does not exist or cannot be read.`));
        }

        const set = {
            path, comment: s.comment || null,
            "read only": s.everyone === "rw" ? "no" : "yes",
            "guest ok": s.guest ? "yes" : "no",
            browseable: s.hidden ? "no" : "yes",
            ...shareOptions,
            "valid users": s.everyone === "none" ? [...ro, ...rw].join(" ") : null,
            "write list": s.everyone !== "rw" && rw.length ? rw.join(" ") : null,
            "read list": s.everyone === "rw" && ro.length ? ro.join(" ") : null,
            "invalid users": deny.length ? deny.join(" ") : null,
            "fruit:time machine": s.timeMachine ? "yes" : null,
            "fruit:time machine max size": s.timeMachine && s.tmMaxSize ? s.tmMaxSize.toUpperCase().replace(/\s/g, "") : null,
            "recycle:repository": s.recycle ? ".recycle/%U" : null,
            "recycle:keeptree": s.recycle ? "yes" : null,
            "recycle:versions": s.recycle ? "yes" : null,
            "recycle:touch": s.recycle ? "yes" : null,
            // legacy aliases we normalise away
            writeable: null, writable: null, "write ok": null, public: null, browsable: null,
        };
        const others = (s.vfs || []).filter(v => !MANAGED_VFS.includes(v));
        const vfs = [...(s.timeMachine ? ["catia", "fruit", "streams_xattr"] : []), ...others, ...(s.recycle ? ["recycle"] : [])];
        set["vfs objects"] = vfs.length ? vfs.join(" ") : null;

        if (isNew) await run(["net", "conf", "addshare", s.name, path, "writeable=N", "guest_ok=N"]);
        for (const [k, v] of Object.entries(set)) {
            if (v === null) {
                if (!isNew && existing[k] !== undefined) await run(["net", "conf", "delparm", s.name, k]);
            } else if (isNew || existing[k] !== v) {
                await run(["net", "conf", "setparm", s.name, k, v]);
            }
        }
        await tryRun(["smbcontrol", "smbd", "reload-config"]);
    }

    async function deleteShare(name) {
        checkShareName(name);
        await tryRun(["smbcontrol", "smbd", "close-share", name]);
        await run(["net", "conf", "delshare", name]);
        await tryRun(["smbcontrol", "smbd", "reload-config"]);
    }

    /* ---------- NFS (own file in /etc/exports.d, validated + rolled back) ---------- */

    function parseExports(text) {
        const out = [];
        for (const raw of (text || "").split("\n")) {
            const l = raw.replace(/#.*/, "").trim();
            if (!l) continue;
            const m = l.match(/^("([^"]+)"|(\S+))\s*(.*)$/);
            if (!m) continue;
            const rules = [];
            for (const tok of m[4].split(/\s+/).filter(Boolean)) {
                const t = tok.match(/^([^(]*)(?:\((.*)\))?$/);
                const opts = (t[2] || "").split(",").filter(Boolean);
                rules.push({
                    host: t[1] || "*",
                    rw: opts.includes("rw"),
                    squash: opts.find(o => /^(no_root|root|all)_squash$/.test(o)) || "root_squash",
                    insecure: opts.includes("insecure"),
                    extra: opts.filter(o => !/^(rw|ro|sync|async|no_subtree_check|subtree_check|insecure|secure|(no_root|root|all)_squash)$/.test(o)),
                });
            }
            out.push({ path: m[2] || m[3], rules });
        }
        return out;
    }

    function formatExports(list) {
        const lines = ["# Managed by Storage Console (Cockpit). Edits here may be overwritten."];
        for (const e of list) {
            const path = normPath(e.path);
            if (!e.rules.length) continue;
            // exportfs reads \ooo in a path as an octal character code, so "\056\056" would export a parent folder.
            if (path.includes("\\")) fail(`NFS can't export ${path} (backslash in path).`);
            const rules = e.rules.map(r => {
                if (!HOST_RE.test(r.host)) fail(`Invalid NFS client "${r.host}".`);
                const opts = [r.rw ? "rw" : "ro", "sync", "no_subtree_check", r.squash, ...(r.insecure ? ["insecure"] : []), ...(r.extra || [])];
                return `${r.host}(${opts.join(",")})`;
            });
            lines.push(`"${path}" ${rules.join(" ")}`);
        }
        return lines.join("\n") + "\n";
    }

    /* One list of exports, kept in sync for both NFS servers:
     *   kernel NFS  -> NFS_FILE (exports(5) format), applied with exportfs
     *   NFS-Ganesha -> GANESHA_FILE (EXPORT blocks), %include'd from ganesha.conf, applied with SIGHUP
     * Both files are rewritten on every save; only the running server is reloaded. */
    const GANESHA_CONF = "/etc/ganesha/ganesha.conf";
    const GANESHA_FILE = "/etc/ganesha/storage-console.conf";
    const GANESHA_LOG = "/var/log/ganesha/ganesha.log";
    const GANESHA_INCLUDE_RE = /^\s*%include\s+"?\/etc\/ganesha\/storage-console\.conf"?\s*$/m;
    const NFS_UNITS = { kernel: "nfs-server.service", ganesha: "nfs-ganesha.service" };
    const KERNEL_UNITS = ["nfs-server.service", "nfs-kernel-server.service"];
    const NFS_NAMES = { kernel: "the kernel NFS server", ganesha: "NFS-Ganesha" };
    const sleep = ms => new Promise(r => setTimeout(r, ms));

    // Export_Id per path from our previous file, so ids stay stable across saves
    // (clients' file handles include the export id).
    function ganeshaIds(text) {
        const ids = {};
        for (const e of exportsFromGanesha(text, "")) if (Number.isInteger(e.id)) ids[e.path] = e.id;
        return ids;
    }

    function formatGanesha(list, prevText, mainText) {
        const prev = ganeshaIds(prevText);
        const used = new Set([...(mainText || "").matchAll(/Export_Id\s*=\s*(\d+)/gi)].map(m => +m[1]));
        const entries = list.filter(e => e.rules.length).map(e => ({ path: normPath(e.path), rules: e.rules }));
        for (const e of entries) if (prev[e.path] !== undefined && !used.has(prev[e.path])) { e.id = prev[e.path]; used.add(e.id) }
        let next = 1000;
        for (const e of entries) if (e.id === undefined) { while (used.has(next)) next++; e.id = next; used.add(next) }
        const out = [`# Managed by Storage Console (Cockpit), kept in sync with ${NFS_FILE}.`,
            "# Edits here will be overwritten. Included from " + GANESHA_CONF + ".", ""];
        for (const e of entries) {
            if (/[\\"]/.test(e.path)) fail(`NFS-Ganesha can't export ${e.path} (backslash or quote in path).`);
            out.push("EXPORT {", `    Export_Id = ${e.id};`, `    Path = "${e.path}";`, `    Pseudo = "${e.path}";`,
                "    Access_Type = None;", "    FSAL { Name = VFS; }");
            for (const r of e.rules) {
                if (!HOST_RE.test(r.host)) fail(`Invalid NFS client "${r.host}".`);
                out.push("    CLIENT {", `        Clients = "${r.host}";`, `        Access_Type = ${r.rw ? "RW" : "RO"};`,
                    `        Squash = ${r.squash};`, `        PrivilegedPort = ${r.insecure ? "false" : "true"};`);
                for (const x of r.extra || []) {
                    const m = x.match(/^anon(uid|gid)=(-?\d+)$/);
                    if (m) out.push(`        Anonymous_${m[1]} = ${m[2]};`);
                }
                out.push("    }");
            }
            out.push("}", "");
        }
        return out.join("\n") + "\n";
    }

    /* Minimal Ganesha config reader: blocks `NAME { ... }`, params `key = v1, v2;`,
     * "#" comments, quoted strings; %include/%dir lines are skipped. Keys are lowercased. */
    function parseGaneshaConf(text) {
        const toks = [];
        const src = (text || "").replace(/^\s*%.*$/gm, "");
        for (let i = 0; i < src.length;) {
            const c = src[i];
            if (/\s/.test(c)) { i++; continue }
            if (c === "#") { while (i < src.length && src[i] !== "\n") i++; continue }
            if ("{}=;,".includes(c)) { toks.push({ p: c }); i++; continue }
            if (c === '"' || c === "'") {
                let j = i + 1; while (j < src.length && src[j] !== c) j++;
                toks.push({ w: src.slice(i + 1, j) }); i = j + 1; continue;
            }
            let j = i; while (j < src.length && !/[\s{}=;,#"']/.test(src[j])) j++;
            toks.push({ w: src.slice(i, j) }); i = j;
        }
        let k = 0;
        function block() {
            const b = { params: {}, blocks: [] };
            while (k < toks.length && toks[k].p !== "}") {
                const t = toks[k++];
                if (t.w === undefined) continue; // stray punctuation
                if (toks[k]?.p === "{") { k++; const sub = block(); k++; b.blocks.push({ name: t.w.toLowerCase(), ...sub }); continue }
                if (toks[k]?.p === "=") {
                    k++;
                    const vals = [];
                    while (k < toks.length && toks[k].p !== ";" && toks[k].p !== "}") { if (toks[k].w !== undefined) vals.push(toks[k].w); k++ }
                    if (toks[k]?.p === ";") k++;
                    (b.params[t.w.toLowerCase()] ||= []).push(...vals);
                }
            }
            return b;
        }
        return block();
    }

    const SQUASH_FROM_GANESHA = v => {
        v = (v || "root_squash").toLowerCase();
        if (["no_root_squash", "none", "noidsquash"].includes(v)) return "no_root_squash";
        if (["all", "all_squash", "allsquash", "all_anonymous", "allanonymous", "all_anomnymous"].includes(v)) return "all_squash";
        return "root_squash";
    };

    // EXPORT blocks -> the same {path, rules} shape parseExports() returns.
    function exportsFromGanesha(text, defaultsText) {
        const defs = parseGaneshaConf(defaultsText).blocks.find(b => b.name === "export_defaults")?.params || {};
        const out = [];
        for (const ex of parseGaneshaConf(text).blocks.filter(b => b.name === "export")) {
            const P = ex.params, path = P.path?.[0];
            if (!path) continue;
            const pick = (c, key) => c?.[key]?.[0] ?? P[key]?.[0] ?? defs[key]?.[0];
            const clients = ex.blocks.filter(b => b.name === "client");
            const sources = clients.length ? clients.map(c => c.params) : [{ clients: ["*"] }];
            const rules = [];
            for (const c of sources) {
                const access = (pick(c, "access_type") || "None").toUpperCase();
                if (access === "NONE" || access === "MDONLY") continue;
                const priv = /^(true|yes|1|on)$/i.test(pick(c, "privilegedport") || "false");
                const extra = [];
                const au = pick(c, "anonymous_uid"), ag = pick(c, "anonymous_gid");
                if (au !== undefined) extra.push(`anonuid=${au}`);
                if (ag !== undefined) extra.push(`anongid=${ag}`);
                for (const host of c.clients || [])
                    rules.push({ host, rw: access === "RW", squash: SQUASH_FROM_GANESHA(pick(c, "squash")), insecure: !priv, extra });
            }
            out.push({ path: path.replace(/\/+$/, "") || "/", id: +(P.export_id?.[0] ?? NaN), rules });
        }
        return out;
    }

    // Kernel NFS can't run in an LXC container (no nfsd in the container's kernel view).
    async function nfsEnvironment() {
        const container = (await tryRun(["cat", "/run/systemd/container"], { admin: false })).trim();
        const lxc = /^lxc/.test(container);
        return { container, lxc, kernelSupported: !lxc };
    }

    function serverInfo(p) {
        return { installed: present(p), masked: p.LoadState === "masked" || p.UnitFileState === "masked", active: p.ActiveState === "active", enabled: p.UnitFileState };
    }

    /* The running server's config is the primary: exports are read from it, and
     * the other server's file is generated from it. With nothing running, the
     * server that would be used (Ganesha in LXC) is primary. Ganesha can only be
     * primary once our file exists and is included from ganesha.conf. */
    async function loadNfs() {
        const [mine, sys, gMain, gMine, k, g, env] = await Promise.all([
            readFile(NFS_FILE), readFile("/etc/exports").catch(() => ""),
            readFile(GANESHA_CONF).catch(() => null), readFile(GANESHA_FILE).catch(() => null),
            unitState(NFS_UNITS.kernel), unitState(NFS_UNITS.ganesha), nfsEnvironment(),
        ]);
        const servers = { kernel: serverInfo(k), ganesha: serverInfo(g) };
        servers.kernel.supported = env.kernelSupported;
        servers.ganesha.supported = true;
        const active = servers.ganesha.active ? "ganesha" : servers.kernel.active && env.kernelSupported ? "kernel" : null;
        const recommended = env.kernelSupported ? "kernel" : "ganesha";

        const ganesha = { configured: gMain !== null, conf: GANESHA_CONF, file: GANESHA_FILE, included: false, inSync: false };
        if (ganesha.configured) ganesha.included = GANESHA_INCLUDE_RE.test(gMain);
        const ganeshaReady = ganesha.included && gMine !== null;
        const want = active || (servers.ganesha.installed && (!env.kernelSupported || servers.ganesha.enabled === "enabled") ? "ganesha" : "kernel");
        const primary = want === "ganesha" && ganeshaReady ? "ganesha" : "kernel";

        const exports = primary === "ganesha" ? exportsFromGanesha(gMine, gMain) : parseExports(mine);
        try {
            ganesha.inSync = !ganesha.configured ? true
                : primary === "ganesha" ? (mine || "") === formatExports(exports)
                    : ganesha.included && gMine === formatGanesha(exports, gMine, gMain);
        } catch (e) { ganesha.err = e.message }

        return {
            exports, system: parseExports(sys), file: NFS_FILE, ganesha, servers, active, primary, recommended, env,
            // exports written straight into ganesha.conf by other tools (read-only here)
            ganeshaSystem: gMain ? exportsFromGanesha(gMain, gMain) : [],
        };
    }

    // Writes both files; returns a function that puts the previous contents back.
    async function writeNfsFiles(list) {
        const content = formatExports(list);
        const [old, gMain, gOld] = await Promise.all([readFile(NFS_FILE),
            readFile(GANESHA_CONF).catch(() => null), readFile(GANESHA_FILE).catch(() => null)]);
        const gContent = gMain !== null ? formatGanesha(list, gOld, gMain) : null;
        await run(["mkdir", "-p", "/etc/exports.d"]);
        await writeFile(NFS_FILE, content);
        if (gContent !== null) {
            await writeFile(GANESHA_FILE, gContent); // must exist before ganesha.conf includes it
            if (!GANESHA_INCLUDE_RE.test(gMain)) {
                await tryRun(["cp", "--update=none", "--", GANESHA_CONF, GANESHA_CONF + ".storage-console.bak"]);
                await writeFile(GANESHA_CONF, gMain.replace(/\n*$/, "\n") +
                    `\n# Exports managed by Storage Console (Cockpit)\n%include "${GANESHA_FILE}"\n`);
            }
        }
        return async () => {
            await writeFile(NFS_FILE, old); // null removes the file
            // Never remove the Ganesha file: ganesha.conf includes it now.
            if (gContent !== null) await writeFile(GANESHA_FILE, gOld ?? formatGanesha([], null, gMain));
        };
    }

    // SIGHUP Ganesha, then check its log for errors written since.
    async function reloadGanesha() {
        const size = async () => parseInt(await tryRun(["stat", "-c", "%s", "--", GANESHA_LOG]), 10) || 0;
        const before = await size();
        await run(["systemctl", "reload", NFS_UNITS.ganesha]);
        await sleep(1500);
        const after = await size();
        const text = await tryRun(["tail", "-c", `+${after < before ? 1 : before + 1}`, "--", GANESHA_LOG]);
        const errs = text.split("\n").filter(l => /:(CRIT|MAJ|FATAL) :/.test(l))
            .map(l => l.replace(/^.*?:(CRIT|MAJ|FATAL) :/, "").trim());
        if (errs.length) fail(`NFS-Ganesha reported: ${errs.slice(-3).join(" · ")}`);
        if ((await unitState(NFS_UNITS.ganesha)).ActiveState !== "active") fail("NFS-Ganesha stopped after reloading its configuration.");
    }

    async function applyNfs(which) {
        if (which === "kernel") await run(["exportfs", "-ra"]);
        if (which === "ganesha") await reloadGanesha();
    }
    async function activeNfs() {
        const [k, g] = await Promise.all([unitState(NFS_UNITS.kernel), unitState(NFS_UNITS.ganesha)]);
        return k.ActiveState === "active" ? "kernel" : g.ActiveState === "active" ? "ganesha" : null;
    }

    async function saveNfs(list) {
        const active = await activeNfs();
        const restore = await writeNfsFiles(list);
        try {
            await applyNfs(active);
        } catch (e) {
            await restore();
            await applyNfs(active).catch(() => { });
            throw new Error(`The NFS server rejected the change, previous exports restored. ${e.message}`);
        }
    }

    async function startNfs(target) {
        if (target === "ganesha") {
            await tryRun(["systemctl", "disable", "--now", NFS_UNITS.kernel]);
            await run(["systemctl", "mask", ...KERNEL_UNITS]); // as this host was originally set up
            await run(["systemctl", "enable", "--now", NFS_UNITS.ganesha]);
        } else {
            await tryRun(["systemctl", "disable", "--now", NFS_UNITS.ganesha]);
            await run(["systemctl", "unmask", ...KERNEL_UNITS]);
            await run(["systemctl", "enable", "--now", NFS_UNITS.kernel]);
        }
    }

    // Make `target` the NFS server: sync both configs, stop and disable the other
    // server (masking kernel NFS when Ganesha takes over), enable and start target.
    async function switchNfs(target) {
        if (!NFS_UNITS[target]) fail("Unknown NFS server.");
        if (target === "kernel" && !(await nfsEnvironment()).kernelSupported)
            fail("The kernel NFS server can't run in an LXC container. Use NFS-Ganesha.");
        if (!present(await unitState(NFS_UNITS[target]))) fail(`${NFS_NAMES[target]} isn't installed.`);
        const before = await activeNfs();
        const { exports } = await loadNfs();
        await writeNfsFiles(exports);
        try {
            await startNfs(target);
            await sleep(1000);
            if ((await unitState(NFS_UNITS[target])).ActiveState !== "active") fail(`${NFS_NAMES[target]} didn't start.`);
            if (target === "ganesha") await reloadGanesha(); // surfaces export errors from the log
        } catch (e) {
            let back = "";
            if (before && before !== target) back = await startNfs(before).then(() => ` Switched back to ${NFS_NAMES[before]}.`, () => "");
            throw new Error(`Switching to ${NFS_NAMES[target]} failed: ${e.message}${back}`);
        }
    }

    /* ---------- services ---------- */

    const SERVICES = [
        { unit: "smbd.service", label: "SMB file service", desc: "Windows, macOS and Linux file sharing", pkg: "samba" },
        { unit: "nmbd.service", label: "NetBIOS name service", desc: "Legacy Windows network browsing", pkg: "samba" },
        // Two possible NFS servers; whichever is running wins. The kernel server is
        // listed first, so it is the one offered for install when neither exists.
        {
            unit: "nfs-server.service", label: "NFS server", desc: "Linux/Unix file sharing",
            variants: [
                { unit: "nfs-server.service", pkg: "nfs-kernel-server", backend: "kernel", label: "NFS server (kernel)" },
                { unit: "nfs-ganesha.service", pkg: "nfs-ganesha", backend: "ganesha", label: "NFS server (NFS-Ganesha)" },
            ],
        },
        { unit: "avahi-daemon.service", label: "Bonjour / mDNS", desc: "Lets Macs discover this NAS", pkg: "avahi-daemon" },
        // Debian/Ubuntu split wsdd: newer releases ship the daemon as wsdd-server
        // (wsdd-server.service); older ones ship wsdd.service in the wsdd package.
        {
            unit: "wsdd.service", label: "WS-Discovery", desc: "Lets Windows 10/11 discover this NAS",
            variants: [{ unit: "wsdd-server.service", pkg: "wsdd-server" }, { unit: "wsdd.service", pkg: "wsdd" }],
        },
    ];
    // `unit` above is the stable key the UI uses; variants are the real unit/package pairs.
    const variantsOf = s => s.variants || [{ unit: s.unit, pkg: s.pkg }];
    const ALL_UNITS = SERVICES.flatMap(s => variantsOf(s).map(v => v.unit));
    const APT_ENV = ["DEBIAN_FRONTEND=noninteractive", "NEEDRESTART_MODE=a"];

    async function unitState(unit) {
        const out = await tryRun(["systemctl", "show", "--property=LoadState,ActiveState,UnitFileState", unit], { admin: false });
        return Object.fromEntries(out.split("\n").filter(Boolean).map(l => l.split("=")));
    }
    // Masked units still exist (they are deliberately turned off), so they count as installed.
    const present = p => !!p.LoadState && p.LoadState !== "not-found";
    const aptHas = pkg => run(["apt-cache", "show", "--no-all-versions", pkg], { admin: false }).then(() => true, () => false);

    // Each result: key (stable id), unit/pkg (the variant in use, or the one
    // to install), installed, active, enabled.
    async function loadServices() {
        const env = await nfsEnvironment();
        return Promise.all(SERVICES.map(async s => {
            // In LXC the kernel NFS server can't run: never pick or offer it.
            const vs = variantsOf(s).filter(v => !(v.backend === "kernel" && !env.kernelSupported));
            const states = await Promise.all(vs.map(v => unitState(v.unit)));
            // Pick the variant in use: running > enabled > installed > masked.
            const rank = p => !present(p) ? -1 : p.UnitFileState === "masked" || p.LoadState === "masked" ? 0
                : p.ActiveState === "active" ? 3 : p.UnitFileState === "enabled" ? 2 : 1;
            let i = -1, best = -1;
            states.forEach((p, j) => { const r = rank(p); if (r > best) { best = r; i = j } });
            const installed = i >= 0;
            if (!installed) {
                i = 0; // prefer the first variant whose package the repos offer
                if (vs.length > 1) for (let j = 0; j < vs.length; j++) if (await aptHas(vs[j].pkg)) { i = j; break }
            }
            const p = states[i];
            return {
                key: s.unit, label: vs[i].label || s.label, desc: s.desc, unit: vs[i].unit, pkg: vs[i].pkg,
                backend: vs[i].backend,
                // other variants that exist on this host, e.g. a masked kernel NFS next to Ganesha
                alternatives: vs.filter((v, j) => j !== i && present(states[j])).map(v => v.unit),
                installed, active: p.ActiveState, enabled: p.UnitFileState,
            };
        }));
    }
    async function serviceAction(unit, action) {
        if (!ALL_UNITS.includes(unit) || !["start", "stop", "restart", "enable", "disable"].includes(action)) fail("Invalid service action.");
        await run(["systemctl", action, unit]);
    }

    /* ---------- service network bindings ---------- */

    // These restrict the local address a service listens/discovers on. They are
    // not client ACLs: shares, exports and passwords still control access.
    const BIND_START = "# Storage Console network binding (managed)";
    const BIND_END = "# End Storage Console network binding";
    const BIND_PATHS = {
        samba: "/etc/samba/smb.conf",
        nfs: "/etc/ganesha/ganesha.conf",
        avahi: "/etc/avahi/avahi-daemon.conf",
        wsddServer: "/etc/wsdd-server/defaults",
        wsddLegacy: "/etc/default/wsdd",
    };
    const BIND_SPECS = {
        samba: {
            label: "interface name, IPv4/IPv6 address or local subnet", placeholder: "eth0\n192.0.2.10\n192.0.2.0/24",
            help: "One entry per line (commas or spaces also work). Subnets select local addresses in that network; they do not allow clients.",
            allowInterface: true, allowIp: true, allowCidr: true, max: 16,
            units: ["smbd.service", "nmbd.service"], path: BIND_PATHS.samba,
            warning: "Applies to both SMB and NetBIOS, which share smb.conf. Samba will be restarted if it is running.",
        },
        nfs: {
            label: "one IPv4/IPv6 address", placeholder: "192.0.2.10",
            help: "NFS-Ganesha binds one local address. Enter the address clients should use to reach this NAS.",
            allowInterface: false, allowIp: true, allowCidr: false, max: 1,
            units: ["nfs-ganesha.service"], path: BIND_PATHS.nfs,
            warning: "NFS-Ganesha will be restarted if it is running. Exports are unchanged.",
        },
        avahi: {
            label: "interface name", placeholder: "eth0",
            help: "One interface per line. Avahi restricts mDNS/browsing to those interfaces; use its own config for other options.",
            allowInterface: true, allowIp: false, allowCidr: false, max: 16,
            units: ["avahi-daemon.service"], path: BIND_PATHS.avahi,
            warning: "Avahi will be restarted if it is running.",
        },
        wsdd: {
            label: "one interface name or IP address", placeholder: "eth0",
            help: "WSD accepts one interface or address. Other existing WSDD_PARAMS are preserved.",
            allowInterface: true, allowIp: true, allowCidr: false, max: 1,
            units: ["wsdd-server.service"], path: BIND_PATHS.wsddServer,
            warning: "WS-Discovery will be restarted if it is running.",
        },
    };
    const IFACE_RE = /^[A-Za-z0-9_.:@-]{1,64}$/;

    const isIPv4 = s => {
        const p = String(s).split(".");
        return p.length === 4 && p.every(x => /^(0|[1-9]\d{0,2})$/.test(x) && Number(x) <= 255);
    };
    const isIPv6 = s => {
        if (!/^[0-9a-fA-F:.]+$/.test(String(s))) return false;
        try { new URL(`http://[${s}]/`); return true } catch (_) { return false }
    };
    const isIp = s => isIPv4(s) || isIPv6(s);
    const isCidr = s => {
        const i = String(s).lastIndexOf("/");
        if (i < 1) return false;
        const base = s.slice(0, i), bits = s.slice(i + 1);
        if (!/^\d{1,3}$/.test(bits)) return false;
        const max = isIPv4(base) ? 32 : isIPv6(base) ? 128 : 0;
        return max > 0 && Number(bits) <= max;
    };
    function shellWords(s) {
        const out = []; let cur = "", quote = "";
        for (const c of String(s || "")) {
            if (quote) { if (c === quote) quote = ""; else cur += c }
            else if (c === "'" || c === '"') quote = c;
            else if (/\s/.test(c)) { if (cur) { out.push(cur); cur = "" } }
            else cur += c;
        }
        if (cur) out.push(cur);
        return out;
    }
    const shellQuote = s => "'" + String(s).replace(/'/g, "'\\''") + "'";

    function stripManaged(text, start = BIND_START, end = BIND_END) {
        const out = []; let inside = false;
        for (const line of String(text).split("\n")) {
            const t = line.trim();
            if (t === start) { inside = true; continue }
            if (inside && t === end) { inside = false; continue }
            if (!inside) out.push(line);
        }
        return out.join("\n").replace(/\n{3,}/g, "\n\n");
    }
    function managedValue(text, re) {
        let inside = false;
        for (const line of String(text).split("\n")) {
            const t = line.trim();
            if (t === BIND_START) { inside = true; continue }
            if (inside && t === BIND_END) break;
            if (inside) { const m = re.exec(t); if (m) return m[1].trim() }
        }
        return "";
    }
    function linesFor(entries, render) {
        return entries.length ? [BIND_START, ...render(entries), BIND_END] : [];
    }
    function insertInSection(text, section, block, startMarker, endMarker) {
        const lines = stripManaged(text, startMarker, endMarker).split("\n");
        const wanted = `[${section}]`.toLowerCase();
        let start = -1, end = -1;
        for (let i = 0; i < lines.length; i++) {
            const t = lines[i].trim();
            if (!/^\[[^\]]+\]/.test(t)) continue;
            if (start < 0) { if (t.toLowerCase() === wanted) start = i; continue }
            end = i; break;
        }
        if (start < 0) return [`[${section}]`, ...block, ""].concat(lines).join("\n");
        if (end < 0) end = lines.length;
        lines.splice(end, 0, ...block);
        return lines.join("\n");
    }
    function insertInNamedBlock(text, name, block) {
        const lines = stripManaged(text).split("\n");
        const re = new RegExp(`^\\s*${name}\\s*{`, "i");
        let start = -1, end = -1, depth = 0;
        for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) { start = i; depth = 1; break }
        if (start >= 0) {
            for (let i = start + 1; i < lines.length; i++) {
                depth += (lines[i].match(/{/g) || []).length;
                depth -= (lines[i].match(/}/g) || []).length;
                if (depth <= 0) { end = i; break }
            }
        }
        if (start >= 0 && end > start) { lines.splice(end, 0, ...block); return lines.join("\n") }
        return lines.join("\n").replace(/\s*$/, "") + `\n\n${name} {\n${block.join("\n")}\n}\n`;
    }
    async function interfaceNames() {
        const out = await tryRun(["ls", "-1", "/sys/class/net"], { admin: false });
        return new Set(out.split("\n").map(s => s.trim()).filter(Boolean));
    }
    function subnetOf(cidr) {
        const [addr, bitsText] = String(cidr || "").split("/");
        if (!isIPv4(addr) || !/^\d{1,2}$/.test(bitsText || "")) return "";
        const bits = Number(bitsText);
        if (bits > 32) return "";
        const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
        const ip = addr.split(".").reduce((n, x) => (((n << 8) + Number(x)) >>> 0), 0);
        const net = (ip & mask) >>> 0;
        return `${(net >>> 24) & 255}.${(net >>> 16) & 255}.${(net >>> 8) & 255}.${net & 255}/${bits}`;
    }
    async function loadBindingTargets() {
        const interfaces = JSON.parse(await run(["ip", "-j", "address"], { admin: false }));
        return interfaces.filter(i => i.ifname !== "lo").map(i => {
            const addresses = (i.addr_info || []).filter(a => isIp(a.local) && a.scope !== "link");
            return {
                name: i.ifname, addresses: addresses.map(a => a.local),
                subnets: [...new Set(addresses.filter(a => a.family === "inet")
                    .map(a => subnetOf(`${a.local}/${a.prefixlen}`)).filter(Boolean))],
            };
        });
    }
    async function validateBindingEntries(key, raw) {
        const spec = BIND_SPECS[key];
        if (!spec) fail("Unknown service.");
        const items = [...new Set(String(raw ?? "").split(/[\s,]+/).filter(Boolean))];
        if (!items.length) fail("Enter at least one entry.");
        if (items.length > spec.max) fail(`Use at most ${spec.max} entr${spec.max === 1 ? "y" : "ies"}.`);
        const ifaces = spec.allowInterface ? await interfaceNames() : new Set();
        return items.map(token => {
            if (spec.allowIp && isIp(token)) return { kind: "ip", value: token };
            if (spec.allowCidr && isCidr(token)) return { kind: "cidr", value: token };
            if (spec.allowInterface && IFACE_RE.test(token)) {
                if (ifaces.size && !ifaces.has(token)) fail(`Interface "${token}" was not found on this server.`);
                return { kind: "interface", value: token };
            }
            fail(`"${token}" is not a valid ${spec.label}.`);
        });
    }
    function wsddPath(unit) {
        return unit === "wsdd-server.service" ? BIND_PATHS.wsddServer : BIND_PATHS.wsddLegacy;
    }
    async function sambaBinding(s) {
        const base = {
            key: "samba", label: "SMB / NetBIOS", units: ["smbd.service", "nmbd.service"],
            installed: !!s?.installed, supported: true, spec: BIND_SPECS.samba,
            note: "SMB and NetBIOS share one Samba configuration and are always restricted together.",
        };
        if (!base.installed) return { ...base, mode: "all", entries: [], source: "default" };
        const [text, ifaceOut, bindOut] = await Promise.all([
            readFile(BIND_PATHS.samba, true).catch(() => ""),
            tryRun(["testparm", "-s", "--parameter-name=interfaces"]),
            tryRun(["testparm", "-s", "--parameter-name=bind interfaces only"]),
        ]);
        const managed = managedValue(text, /^interfaces\s*=\s*(.*)$/i);
        const effective = ifaceOut.trim().split(/\s+/).filter(Boolean);
        const restricted = /^(yes|true|1)$/i.test(bindOut.trim()) && effective.length > 0;
        return {
            ...base, mode: restricted ? "restricted" : "all",
            entries: managed ? managed.split(/\s+/).filter(Boolean) : effective,
            source: managed ? "Storage Console" : effective.length ? "smb.conf" : "default",
        };
    }
    async function nfsBinding(s) {
        const supported = s?.backend === "ganesha";
        const base = {
            key: "nfs", label: "NFS-Ganesha", units: [s?.unit || "nfs-ganesha.service"],
            installed: !!s?.installed, supported, spec: BIND_SPECS.nfs,
            note: supported ? "One local IP address; kernel NFS cannot be bound this way."
                : "Kernel NFS has no interface bind option. Use export client rules or switch to NFS-Ganesha.",
        };
        if (!base.installed || !supported) return { ...base, mode: "all", entries: [], source: "default" };
        const text = await readFile(BIND_PATHS.nfs, true).catch(() => "");
        const managed = managedValue(text, /^Bind_addr\s*=\s*([^;\s]+)\s*;/i);
        const effective = (/^\s*Bind_addr\s*=\s*([^;\s]+)/im.exec(text) || [])[1] || "";
        const address = managed || effective;
        return {
            ...base, mode: address && !["0.0.0.0", "::"].includes(address) ? "restricted" : "all",
            entries: [managed || effective].filter(Boolean),
            source: managed ? "Storage Console" : effective ? "ganesha.conf" : "default",
        };
    }
    async function avahiBinding(s) {
        const base = {
            key: "avahi", label: "Bonjour / mDNS", units: ["avahi-daemon.service"],
            installed: !!s?.installed, supported: true, spec: BIND_SPECS.avahi,
            note: "Avahi accepts interface names only, not addresses or subnets.",
        };
        if (!base.installed) return { ...base, mode: "all", entries: [], source: "default" };
        const text = await readFile(BIND_PATHS.avahi, true).catch(() => "");
        const managed = managedValue(text, /^allow-interfaces\s*=\s*(.*)$/i);
        const effective = (/^\s*allow-interfaces\s*=\s*(.*)$/im.exec(text) || [])[1] || "";
        const entries = (managed || effective).split(/[\s,]+/).map(x => x.trim()).filter(Boolean);
        return { ...base, mode: entries.length ? "restricted" : "all", entries, source: managed ? "Storage Console" : entries.length ? "avahi-daemon.conf" : "default" };
    }
    async function wsddBinding(s) {
        const path = wsddPath(s?.unit || "wsdd-server.service");
        const base = {
            key: "wsdd", label: "WS-Discovery", units: [s?.unit || "wsdd-server.service"],
            installed: !!s?.installed, supported: true, spec: BIND_SPECS.wsdd,
            note: "WSD accepts one interface or address and keeps other WSDD_PARAMS.",
        };
        if (!base.installed) return { ...base, mode: "all", entries: [], source: "default" };
        const text = await readFile(path, true).catch(() => "");
        const managed = managedValue(text, /^WSDD_PARAMS=(.*)$/);
        const words = wsddWords(managed || (/^\s*WSDD_PARAMS=(.*)$/m.exec(text) || [])[1] || "");
        let entry = "";
        for (let i = 0; i < words.length; i++) {
            if (words[i] === "-i" || words[i] === "--interface") { entry = words[i + 1] || ""; break }
            if (words[i].startsWith("--interface=")) { entry = words[i].slice("--interface=".length); break }
        }
        return { ...base, mode: entry ? "restricted" : "all", entries: entry ? [entry] : [], source: managed ? "Storage Console" : entry ? "wsdd defaults" : "default" };
    }
    function wsddWords(value) {
        const outer = /^"((?:[^"\\]|\\.)*)"$/.exec(value.trim());
        return shellWords(outer ? outer[1].replace(/\\([\\"])/g, "$1") : value);
    }
    async function loadBindings() {
        const [services, discovery] = await Promise.all([loadServices(),
            loadBindingTargets().then(targets => ({ targets }), e => ({ targets: [], targetError: e.message })),
        ]);
        const by = key => services.find(s => s.key === key);
        const rows = await Promise.all([
            sambaBinding(by("smbd.service")), nfsBinding(by("nfs-server.service")),
            avahiBinding(by("avahi-daemon.service")), wsddBinding(by("wsdd.service")),
        ]);
        return rows.map(r => ({ ...r, ...discovery }));
    }
    async function applyBindingFile(path, before, text, units, validate) {
        if (before === text) return { backup: null, restarted: [] };
        const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "") + "-" + Math.random().toString(36).slice(2, 8);
        const backup = `/var/backups/storage-console/${path.split("/").pop()}.${stamp}`;
        if (validate) {
            const candidate = (await run(["mktemp", "/run/storage-console-binding.XXXXXXXX"])).trim();
            try {
                await writeFile(candidate, text);
                await validate(candidate);
            } finally { await run(["rm", "-f", "--", candidate]) }
        }
        await run(["install", "-d", "-m", "0700", "/var/backups/storage-console"]);
        const running = [];
        for (const unit of units) if ((await unitState(unit)).ActiveState === "active") running.push(unit);
        const attempted = [];
        let applied = false;
        try {
            if (await readFile(path, true) !== before) fail("Configuration changed while preparing the update. Reload and retry.");
            await run(["cp", "-a", "--", path, backup]);
            await writeFile(path, text, before);
            applied = true;
            for (const unit of running) {
                attempted.push(unit);
                await run(["systemctl", "restart", unit]);
                if ((await unitState(unit)).ActiveState !== "active") fail(`${unit} did not reach active state.`);
            }
        } catch (e) {
            if (!applied) throw e;
            try { await writeFile(path, before, text) }
            catch (restore) { throw new Error(`${e.message} Config restore failed: ${restore.message}. Backup: ${backup}`) }
            const failures = [];
            for (const unit of attempted) {
                try {
                    await run(["systemctl", "restart", unit]);
                    if ((await unitState(unit)).ActiveState !== "active") failures.push(unit);
                } catch (_) { failures.push(unit) }
            }
            throw new Error(`${e.message} Configuration restored. ${failures.length ? `Service recovery failed: ${failures.join(", ")}.` : "Affected services recovered."} Backup: ${backup}`);
        }
        return { backup, restarted: attempted };
    }
    const SMB_PROTOCOLS = [
        ["", "Use existing Samba configuration"],
        ["SMB2_02", "SMB 2.0.2"],
        ["SMB2_10", "SMB 2.1"],
        ["SMB3_00", "SMB 3.0"],
        ["SMB3_02", "SMB 3.0.2"],
        ["SMB3_11", "SMB 3.1.1"],
    ];
    const SMB_PROTOCOL_START = "# Storage Console SMB protocol";
    const SMB_PROTOCOL_END = "# End Storage Console SMB protocol";
    const SMB_SIGNING_START = "# Storage Console SMB signing";
    const SMB_SIGNING_END = "# End Storage Console SMB signing";
    const hasMarker = (text, marker) => (text || "").split("\n").some(line => line.trim() === marker);
    const managesSmbProtocol = text => hasMarker(text, SMB_PROTOCOL_START);
    const canonicalSmbProtocol = value => ({ SMB2: "SMB2_10", SMB3: "SMB3_11" }[value] || value);
    const sambaSetting = (key, path = BIND_PATHS.samba) =>
        run(["testparm", "-s", `--parameter-name=${key}`, "--", path]).then(out => out.trim());
    const smbProtocol = (which, path) =>
        sambaSetting(`server ${which} protocol`, path).then(out => canonicalSmbProtocol(out.toUpperCase()));

    async function loadSmbProtocol() {
        const path = BIND_PATHS.samba;
        const [min, max, signing, encryption, multichannel, text] = await Promise.all([
            smbProtocol("min"), smbProtocol("max"), sambaSetting("server signing"), sambaSetting("server smb encrypt"),
            sambaSetting("server multi channel support"), readFile(path, true),
        ]);
        return { min, max, signing, encryption, multichannel, managed: managesSmbProtocol(text),
            signingManaged: hasMarker(text, SMB_SIGNING_START) };
    }

    async function saveSmbSigning(value) {
        if (!["", "mandatory"].includes(value)) fail("Invalid SMB signing setting.");
        const path = BIND_PATHS.samba;
        const before = await readFile(path, true);
        if (before === null) fail("Samba configuration was not found.");
        if (!value && !hasMarker(before, SMB_SIGNING_START)) return;
        const block = value ? [SMB_SIGNING_START, "    server signing = mandatory", SMB_SIGNING_END] : [];
        const text = insertInSection(before, "global", block, SMB_SIGNING_START, SMB_SIGNING_END);
        await applyBindingFile(path, before, text, ["smbd.service"], async candidate => {
            const effective = await sambaSetting("server signing", candidate);
            if (value && !["mandatory", "required"].includes(effective.toLowerCase()))
                fail("Another Samba setting overrides required signing.");
        });
    }

    async function saveSmbProtocol(value) {
        if (!SMB_PROTOCOLS.some(([protocol]) => protocol === value)) fail("Invalid minimum SMB version.");
        const path = BIND_PATHS.samba;
        const before = await readFile(path, true);
        if (before === null) fail("Samba configuration was not found.");
        if (!value && !managesSmbProtocol(before)) return;
        const block = value ? [SMB_PROTOCOL_START, `    server min protocol = ${value}`, SMB_PROTOCOL_END] : [];
        const text = insertInSection(before, "global", block, SMB_PROTOCOL_START, SMB_PROTOCOL_END);
        await applyBindingFile(path, before, text, ["smbd.service"], async candidate => {
            await run(["testparm", "-s", "--", candidate]);
            const [min, max] = await Promise.all([smbProtocol("min", candidate), smbProtocol("max", candidate)]);
            if (!value) return;
            if (min !== value) fail("Another Samba setting overrides the selected minimum.");
            const maxRank = SMB_PROTOCOLS.findIndex(([protocol]) => protocol === max);
            if (maxRank < SMB_PROTOCOLS.findIndex(([protocol]) => protocol === value))
                fail(`The selected minimum exceeds, or cannot be checked against, Samba's maximum (${max}).`);
        });
    }

    async function saveBinding(key, mode, raw) {
        if (!["all", "restricted"].includes(mode)) fail("Invalid binding mode.");
        const row = (await loadBindings()).find(r => r.key === key);
        if (!row || !row.installed || !row.supported) fail("This service is not installed or cannot be bound here.");
        const spec = row.spec;
        const path = key === "wsdd" ? wsddPath(row.units[0]) : spec.path;
        const entries = mode === "restricted" ? await validateBindingEntries(key, raw) : [];
        let text, validate;
        const before = await readFile(path, true);
        if (key === "samba") {
            text = insertInSection(before, "global", linesFor(entries, es => [`    interfaces = ${es.map(x => x.value).join(" ")}`, "    bind interfaces only = yes"]));
            validate = candidate => run(["testparm", "-s", "--", candidate]);
        } else if (key === "nfs") {
            text = insertInNamedBlock(before, "NFS_CORE_PARAM", linesFor(entries, es => [`    Bind_addr = ${es[0].value};`]));
        } else if (key === "avahi") {
            text = insertInSection(before, "server", linesFor(entries, es => [`allow-interfaces=${es.map(x => x.value).join(",")}`]));
        } else if (key === "wsdd") {
            const current = /^\s*WSDD_PARAMS=(.*)$/m.exec(before)?.[1] || "";
            const kept = wsddWords(current).filter((w, i, a) =>
                w !== "-i" && w !== "--interface" && !w.startsWith("--interface=") &&
                a[i - 1] !== "-i" && a[i - 1] !== "--interface");
            if (entries.length) kept.push("--interface", entries[0].value);
            const line = `WSDD_PARAMS="${kept.map(shellQuote).join(" ").replace(/[\\"]/g, "\\$&")}"`;
            const lines = stripManaged(before).split("\n");
            const replacement = mode === "restricted" ? [BIND_START, line, BIND_END] : [line];
            let done = false;
            for (let i = 0; i < lines.length; i++) if (/^\s*WSDD_PARAMS=/.test(lines[i])) { lines.splice(i, 1, ...replacement); done = true; break }
            if (!done) lines.push(...replacement);
            text = lines.join("\n");
        } else fail("Unknown service.");
        const result = await applyBindingFile(path, before, text, row.units, validate);
        return { key, mode, entries: entries.map(e => e.value), ...result };
    }

    /* Where the host's read-only health report is visible to this server. Chosen in
       Storage Health; nothing is assumed. */
    const ETC = "/etc/cockpit-storage-console";  // /etc/storage-console before 0.5.0; the helper moves it
    const HEALTH_FEED_FILE = `${ETC}/health-feed.conf`;
    async function healthFeedPath() {
        const line = ((await readFile(HEALTH_FEED_FILE, false)) || "").split("\n")
            .map(l => l.trim()).find(l => l && !l.startsWith("#"));
        return line || null;
    }
    async function saveHealthFeed(path) {
        path = (path || "").trim();
        if (path && (!path.startsWith("/") || /[\x00-\x1f]/.test(path) || path.split("/").some(p => p === "." || p === "..")
                || !path.endsWith(".json")))
            fail("Enter the absolute path of the report's .json file, or leave it empty to turn the feed off.");
        await ensureHelper();
        await run([RUNNER, "write-setting", "health-feed"], { input: `# Storage Console host health report file\n${path}\n` });
    }
    async function loadHostHealth() {
        const path = await healthFeedPath();
        if (!path) throw new Error("No host health report file is set. Choose it with Report file.");
        const text = await readFile(path);
        if (!text) throw new Error(`The host health report ${path} is unavailable.`);
        const data = JSON.parse(text);
        if (data.version !== 1 || !Array.isArray(data.pools)) throw new Error("Host health feed has an unsupported format.");
        return data;
    }
    /* ZFS quotas: the helper sets them directly where this server has ZFS, otherwise through the host's quota service. */
    const QUOTA_FOLDER_FILE = `${ETC}/quota-folder.conf`;
    async function quotaFolder() {
        const line = ((await readFile(QUOTA_FOLDER_FILE, false)) || "").split("\n")
            .map(l => l.trim()).find(l => l && !l.startsWith("#"));
        return line || "";
    }
    async function saveQuotaFolder(path) {
        path = (path || "").trim().replace(/\/+$/, "");
        if (path && (!path.startsWith("/") || /[\x00-\x1f]/.test(path) || path.split("/").some(p => p === "." || p === "..")))
            fail("Enter the absolute path of the folder shared with the host, or leave it empty.");
        await ensureHelper();
        await run([RUNNER, "write-setting", "quota-folder"], { input: `# Storage Console ZFS quota folder, shared with the host\n${path}\n` });
    }
    async function loadQuotas(paths) {
        await ensureHelper();
        return helper(["quota-status"], { input: JSON.stringify({ paths: [...new Set(paths)].slice(0, 500) }) });
    }
    /* "2T", "500 GB" or "1.5TiB" in bytes (binary units, as ZFS counts them); empty is 0, no limit. */
    function parseSize(text) {
        text = String(text || "").trim();
        if (!text) return 0;
        const match = /^(\d+(?:\.\d+)?)\s*([MGTP])(?:i?B)?$/i.exec(text);
        const bytes = match ? Math.round(Number(match[1]) * 1024 ** (" MGTP".indexOf(match[2].toUpperCase()) + 1)) : 0;
        if (!bytes || bytes > 2 ** 60) fail("Enter a size such as 500G or 2T, or leave it empty for no limit.");
        return bytes;
    }
    async function setQuota(path, size) {
        const bytes = parseSize(size);
        await ensureHelper();
        await helper(["quota-set"], { input: JSON.stringify({ path, bytes }) });
    }
    async function loadChassis() {
        const yaml = await readFile(`${ETC}/chassis.yaml`);
        if (yaml !== null) {
            if (yaml.length > 8192) fail("The chassis configuration exceeds 8 KiB.");
            const parsed = await run(["python3", "-I", "-c",
                "import json, sys, yaml; print(json.dumps(yaml.safe_load(sys.stdin)))"],
                { admin: false, input: yaml });
            const config = JSON.parse(parsed);
            if (config?.image !== "minisforum-n5-front" || !config.bays ||
                typeof config.bays !== "object" || Array.isArray(config.bays))
                fail("Choose the minisforum-n5-front image and provide a bay mapping.");
            const bays = {}, emptyPorts = {}, ports = new Set();
            for (const [bay, drive] of Object.entries(config.bays)) {
                if (!/^[1-5]$/.test(bay) || !drive || !Number.isInteger(drive.sata_port) ||
                    drive.sata_port < 1 || drive.sata_port > 5 || ports.has(drive.sata_port))
                    fail("Each configured bay must have a unique SATA port from 1 to 5.");
                ports.add(drive.sata_port);
                if (drive.wwn === null) emptyPorts[bay] = drive.sata_port;
                else bays[bay] = drive.wwn;
            }
            return validateChassis(config.model, bays, emptyPorts);
        }
        const text = await readFile(`${ETC}/chassis.json`);
        if (!text) return null;
        const { model, bays = {} } = JSON.parse(text);
        return validateChassis(model, bays, {});
    }
    function validateChassis(model, bays, emptyPorts) {
        if (!["N5", "N5 Pro", "N5 Air", "N5 Max"].includes(model) ||
            !bays || typeof bays !== "object" || Array.isArray(bays))
            fail("Invalid N5 chassis configuration.");
        const ids = Object.entries(bays);
        if (ids.some(([bay, id]) => !/^[1-5]$/.test(bay) || typeof id !== "string" ||
            !/^wwn-0x[0-9a-f]+$/i.test(id)) ||
            new Set(ids.map(([, id]) => id.toLowerCase())).size !== ids.length)
            fail("Use a unique whole-disk WWN for each mapped bay (1–5).");
        return { model, bays: Object.fromEntries(ids.map(([bay, id]) => [bay, id.toLowerCase()])), emptyPorts };
    }
    async function folderPermissions(path, admin) {
        path = normPath(path);
        const stat = await run(["stat", "-Lc", "Owner: %U (UID %u)\nGroup: %G (GID %g)\nMode: %a (%A)", "--", path], { admin });
        let acl;
        try { acl = await run(["getfacl", "-cp", "--", path], { admin }) }
        catch (_) { acl = "ACL details unavailable (getfacl missing or access denied)."; }
        return { stat, acl };
    }
    const DATA_MOUNTS_FILE = `${ETC}/data-mounts.conf`;

    function parseDataMounts(text) {
        const mounts = new Map();
        for (const line of (text || "").split("\n")) {
            if (!line.trim() || line.trimStart().startsWith("#")) continue;
            const [raw, type = "", ...extra] = line.trim().split("|").map(part => part.trim());
            if (extra.length || !raw.startsWith("/") || /[\x00-\x1f]/.test(raw) ||
                raw.split("/").some(part => part === "." || part === "..") || !/^[a-zA-Z0-9._-]*$/.test(type))
                fail("Enter one absolute mount path per line, optionally followed by | and a filesystem type.");
            const path = raw.replace(/\/+/g, "/").replace(/\/$/, "");
            if (!path || mounts.has(path)) fail("Mount paths must be unique and cannot be /.");
            mounts.set(path, type);
        }
        return mounts;
    }

    const configuredDataMounts = async () => parseDataMounts(await readFile(DATA_MOUNTS_FILE));

    /* Mounted filesystems that could hold data: real ones, not the system's own or pseudo filesystems. */
    const PSEUDO_FS = /^(proc|sysfs|tmpfs|devtmpfs|devpts|cgroup2?|mqueue|securityfs|debugfs|tracefs|pstore|bpf|autofs|hugetlbfs|configfs|ramfs|nsfs|binfmt_misc|squashfs|fusectl|efivarfs|rpc_pipefs|nfsd|overlay|fuse\.lxcfs|fuse\.portal|fuse\.gvfsd-fuse)$/;
    const SYSTEM_MOUNTS = /^\/(boot(\/.*)?|proc(\/.*)?|sys(\/.*)?|dev(\/.*)?|run(\/.*)?|snap\/.*|var\/lib\/(docker|containers|snapd)\/.*|etc\/.*)$/;
    const unescapeMount = text => text.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    async function listMountPoints() {
        const out = await tryRun(["findmnt", "-rn", "-b", "-o", "TARGET,FSTYPE,SOURCE,SIZE,AVAIL"], { admin: false });
        return out.split("\n").filter(Boolean).map(line => {
            const [target, type, source, size, avail] = line.split(" ").map(unescapeMount);
            return { path: target, type, source, size: Number(size) || 0, avail: Number(avail) || 0 };
        }).filter(m => m.path !== "/" && !PSEUDO_FS.test(m.type) && !SYSTEM_MOUNTS.test(m.path))
            .filter((m, i, all) => all.findIndex(x => x.path === m.path) === i)
            .sort((a, b) => a.path.localeCompare(b.path));
    }

    /* Home folders may be created under the system's own home base (from useradd's
       defaults) and under the configured data mounts. No folder is built in. */
    async function homeBases() {
        const bases = new Set();
        const defaults = (await readFile("/etc/default/useradd", false)) || "";
        let home = /^\s*HOME=(\/\S*)\s*$/m.exec(defaults)?.[1];
        if (!home) home = /^HOME=(\/\S*)$/m.exec((await tryRun(["useradd", "-D"], { admin: false })) || "")?.[1];
        if (home && home !== "/") bases.add(home.replace(/\/+$/, ""));
        for (const [mount] of await configuredDataMounts()) bases.add(mount);
        return [...bases];
    }
    const underBase = (path, bases) => bases.some(base => path === base || path.startsWith(base + "/"));
    const describeBases = bases => bases.length ? bases.join(", ")
        : "a configured data mount (add one under Settings, Expected data mounts)";
    const mountType = path => tryRun(["findmnt", "-n", "-o", "FSTYPE", "--mountpoint", path], { admin: false })
        .then(out => out.trim());

    async function requireDataMount(path) {
        path = path.replace(/\/+/g, "/").replace(/\/\.(?=\/|$)/g, "");
        for (const [mount, type] of await configuredDataMounts()) {
            if (path !== mount && !path.startsWith(mount + "/")) continue;
            const actual = await mountType(mount);
            if (!actual || (type && type !== actual))
                fail(`Required data mount ${mount}${type ? ` (${type})` : ""} is unavailable.`);
        }
    }

    /* The configured mounts with what's there now. A path given through a link is checked where the link points.
       A line that can't be read is shown as such, so the list can still be fixed from the page. */
    async function loadDataMounts() {
        const text = await readFile(DATA_MOUNTS_FILE) || "";
        const entries = [];
        for (const line of text.split("\n")) {
            if (!line.trim() || line.trimStart().startsWith("#")) continue;
            try { entries.push(...parseDataMounts(line)) } catch (_) { entries.push([line.trim(), "", true]) }
        }
        const mounts = await listMountPoints();
        return Promise.all(entries.map(async ([path, type, invalid]) => {
            if (invalid) return { path, type: "", actual: "", mounted: false, invalid: true };
            const real = (await tryRun(["realpath", "-e", "--", path], { admin: false })).trim() || path;
            const actual = await mountType(real);
            const info = mounts.find(m => m.path === real) || {};
            return { path, type, actual, real: real !== path ? real : "", mounted: !!actual && (!type || actual === type),
                missing: !(await run(["test", "-d", path], { admin: false }).then(() => true, () => false)),
                source: info.source || "", size: info.size || 0, avail: info.avail || 0 };
        }));
    }

    async function saveDataMounts(list) {
        // A list of { path, type }, or the text of the settings file as before.
        const mounts = parseDataMounts(Array.isArray(list) ? list.map(m => m.type ? `${m.path} | ${m.type}` : m.path).join("\n") : list);
        const content = [...mounts].map(([path, type]) => type ? `${path} | ${type}` : path).join("\n");
        await ensureHelper();
        await run([RUNNER, "write-setting", "data-mounts"], { input: `# Storage Console expected data mounts\n${content}\n` });
    }
    function exportUsers(users) {
        return { format: "storage-console-users", version: 1, exportedAt: new Date().toISOString(),
            users: users.map(u => ({
                name: u.name, uid: u.uid, gid: u.gid, fullname: u.fullname,
                home: u.home, shell: u.shell, primaryGroup: u.primaryGroup,
                groups: [...(u.groups || [])], smb: u.smb,
            })) };
    }
    function exportShares(shares) {
        const safeParams = ["path", "comment", "read only", "guest ok", "browseable", "valid users",
            "access based share enum", "server smb encrypt", "smb encrypt",
            "write list", "read list", "invalid users", "create mask", "directory mask",
            "inherit permissions", "force user", "force group", "vfs objects",
            "fruit:time machine", "fruit:time machine max size", "recycle:repository",
            "recycle:keeptree", "recycle:versions", "recycle:touch"];
        return { format: "storage-console-shares", version: 1, exportedAt: new Date().toISOString(),
            shares: shares.map(s => ({
                name: s.name, path: s.path, comment: s.comment, source: s.source,
                everyone: s.everyone, permissions: { ...(s.perms || {}) }, guest: !!s.guest,
                hidden: !!s.hidden, recycle: !!s.recycle, timeMachine: !!s.timeMachine,
                timeMachineMaxSize: s.tmMaxSize || "", sambaSettings: Object.fromEntries(
                    safeParams.filter(k => typeof s.params?.[k] === "string").map(k => [k, s.params[k]])),
            })) };
    }
    function validateUserImport(data) {
        if (!data || data.format !== "storage-console-users" || data.version !== 1 || !Array.isArray(data.users))
            fail("Choose a Storage Console users export (format version 1).");
        if (data.users.length > 500) fail("The import is limited to 500 users.");
        return data.users;
    }
    async function importLookup(kind, value) {
        try { return await run(["getent", kind, String(value)], { admin: false }) }
        catch (e) { if (e.exitStatus === 2) return ""; throw e }
    }
    async function previewUserImport(data) {
        const users = validateUserImport(data);
        const dc = await isDomainController();
        const [passwords, groups, samba] = await Promise.all([
            run(["getent", "passwd"], { admin: false }),
            run(["getent", "group"], { admin: false }),
            dc ? "" : run(["pdbedit", "-L"]).catch(() => fail("Cannot check existing Samba accounts. Install Samba and enable administrative access before importing users.")),
        ]);
        const accounts = parseColon(passwords), groupEntries = parseColon(groups);
        const existingNames = new Set(accounts.map(f => f[0]));
        const existingUids = new Set(accounts.map(f => Number(f[2])));
        const existingGroups = new Set(groupEntries.map(f => f[0]));
        const sambaNames = new Set(parseColon(samba).map(f => f[0]));
        const seenNames = new Set(), plannedUids = new Set();
        return users.map(u => {
            const name = typeof u?.name === "string" ? u.name : "";
            const row = { name: name || "(invalid name)", uid: u?.uid, home: u?.home, groups: data.csv ? u.groups : [], status: "ready", reason: "" };
            if (existingNames.has(name)) return { ...row, status: "skip", reason: "User already exists; unchanged" };
            if (seenNames.has(name)) return { ...row, status: "skip", reason: "Duplicate username in file" };
            seenNames.add(name);
            try {
                checkName(name, "Username");
                if (!Number.isInteger(u.uid) || u.uid < UID_MIN || u.uid > UID_MAX)
                    fail(`UID must be an integer from ${UID_MIN} to ${UID_MAX}.`);
                if (typeof u.fullname !== "string") fail("Full name is missing or invalid.");
                checkText(u.fullname, "Full name");
                if (typeof u.home !== "string") fail("Home path is missing.");
                const home = normPath(u.home);
                if (SYSTEM_DIRS.some(p => p !== "/" && (home === p || home.startsWith(p + "/"))))
                    fail("Home path is inside a system directory.");
                if (existingUids.has(u.uid) || plannedUids.has(u.uid)) fail("UID is already in use or duplicated in the file.");
                if (existingGroups.has(name)) fail("A group with this username already exists.");
                if (sambaNames.has(name)) fail("A Samba account with this name already exists; inspect it before importing.");
                for (const group of row.groups) {
                    checkName(group, "Group");
                    if (!existingGroups.has(group)) fail(`Group ${group} does not exist.`);
                }
                plannedUids.add(u.uid);
                row.home = home;
            } catch (e) { row.status = "skip"; row.reason = e.message }
            return row;
        });
    }
    async function importUsers(data) {
        const preview = await previewUserImport(data);
        const source = validateUserImport(data);
        const results = [];
        for (let i = 0; i < preview.length; i++) {
            const row = preview[i], u = source[i];
            if (row.status !== "ready") { results.push(row); continue }
            try {
                if (await importLookup("passwd", u.name)) {
                    results.push({ ...row, status: "skip", reason: "User already exists; unchanged" }); continue;
                }
                if (await importLookup("passwd", u.uid)) {
                    results.push({ ...row, status: "skip", reason: "UID is already in use" }); continue;
                }
                if (await importLookup("group", u.name)) {
                    results.push({ ...row, status: "skip", reason: "A group with this username already exists" }); continue;
                }
                const samba = await isDomainController() ? "" : await run(["pdbedit", "-L"]);
                if (parseColon(samba).some(f => f[0] === u.name)) {
                    results.push({ ...row, status: "skip", reason: "A Samba account with this name already exists" }); continue;
                }
                // '!' is a locked password marker, not a credential; no home or Samba account is created.
                await run(["useradd", "--no-create-home", "--user-group", "--password", "!",
                    "--uid", String(u.uid), "--home-dir", row.home, "--shell", "/usr/sbin/nologin",
                    "--comment", u.fullname, ...(row.groups.length ? ["--groups", row.groups.join(",")] : []), "--", u.name]);
                results.push({ ...row, status: "created", reason: "Password locked; shell disabled; no home folder or SMB account created" });
            } catch (e) {
                results.push({ ...row, status: "failed", reason: `Check for a partially created account or group before retrying: ${e.message}` });
            }
        }
        return results;
    }
    const DEPENDENCIES = [
        { package: "findutils", label: "Folder browser", commands: ["find"] },
        { package: "util-linux", label: "Mount checks", commands: ["findmnt"] },
        { package: "coreutils", label: "Folder details and size", commands: ["stat", "du", "df", "timeout", "realpath", "mkdir", "chmod", "chgrp"] },
        { package: "libc-bin", label: "User and group lookup", commands: ["getent"] },
        { package: "python3", label: "Private home folder creation", commands: ["python3"] },
        { package: "acl", label: "Filesystem ACL details", commands: ["getfacl"] },
        { package: "curl", label: "GitHub version checks", commands: ["curl"] },
        { package: "passwd", label: "User and group management", commands: ["useradd", "usermod", "userdel", "groupadd", "groupdel", "gpasswd", "chpasswd"] },
        { package: "samba-common-bin", label: "Samba share management", commands: ["net", "smbcontrol"] },
        { package: "samba", label: "Samba account management", commands: ["pdbedit", "smbpasswd"] },
    ];
    async function loadDependencies() {
        return Promise.all(DEPENDENCIES.map(async dep => {
            const missing = [];
            for (const command of dep.commands) {
                const found = await helper(["has-command", command], { admin: false }).then(r => r.found, () => null);
                if (found === false || (found === null && !await run(["which", command], { admin: false }).then(() => true, () => false))) missing.push(command);
            }
            return { ...dep, missing };
        }));
    }
    async function installDependency(pkg) {
        const allowed = DEPENDENCIES.find(dep => dep.package === pkg);
        if (!allowed) fail("Unknown dependency.");
        const current = (await loadDependencies()).find(dep => dep.package === pkg);
        if (!current.missing.length) fail("This dependency is already available; nothing was installed.");
        await run(["apt-get", "-y", "-q", "-o", "DPkg::Lock::Timeout=120",
            "-o", "Dpkg::Options::=--force-confdef", "-o", "Dpkg::Options::=--force-confold", "install", pkg],
            { environ: ["DEBIAN_FRONTEND=noninteractive", "NEEDRESTART_MODE=l"] });
    }
    async function latestGithubRelease() {
        const out = await run(["curl", "-fsSL", "--connect-timeout", "10", "--max-time", "20",
            "--proto", "=https", "--proto-redir", "=https",
            "https://api.github.com/repos/rzv1dk/cockpit-storage-console/releases/latest"], { admin: false });
        const result = JSON.parse(out);
        if (!/^v\d+\.\d+\.\d+$/.test(result.tag_name || "")) fail("GitHub did not return a valid release version.");
        return { tag: result.tag_name, published: result.published_at || "" };
    }
    function compareRelease(local, remote) {
        const parse = v => /^v?(\d+)\.(\d+)\.(\d+)(?:-local)?$/.exec(v || "");
        const a = parse(local), b = parse(remote);
        if (!a || !b) return null;
        for (let i = 1; i <= 3; i++) {
            if (Number(a[i]) !== Number(b[i])) return Number(a[i]) > Number(b[i]) ? 1 : -1;
        }
        return 0;
    }
    // Installs the package that provides a known unit (apt only). If the
    // package lists are stale, refreshes them once and retries.
    async function installService(unit) {
        const s = SERVICES.flatMap(variantsOf).find(v => v.unit === unit);
        if (!s) fail("Unknown service.");
        await run(["test", "-x", "/usr/bin/apt-get"], { admin: false })
            .catch(() => fail("Automatic install needs apt-get. Install the package manually."));
        const apt = (...args) => run(["apt-get", "-y", "-q", "-o", "DPkg::Lock::Timeout=120",
            "-o", "Dpkg::Options::=--force-confdef", "-o", "Dpkg::Options::=--force-confold", ...args], { environ: APT_ENV });
        const tail = e => new Error(`Installing ${s.pkg} failed: ${e.message.trim().split("\n").slice(-3).join(" ")}`);
        try {
            await apt("install", s.pkg);
        } catch (_) {
            try { await apt("update"); await apt("install", s.pkg) } catch (e) { throw tail(e) }
        }
        await run(["systemctl", "daemon-reload"]).catch(() => { });
        const st = await unitState(s.unit);
        if (!present(st))
            fail(`${s.pkg} was installed, but it doesn't provide ${s.unit}. Install the right package manually.`);
        if (st.LoadState === "masked")
            fail(`${s.pkg} is installed, but ${s.unit} is masked (deliberately disabled). Unmask it with "systemctl unmask ${s.unit}" if you want to use it.`);
        return s.pkg;
    }

    /* ---------- folder browser ---------- */

    // Subdirectory names of `path` (symlinks to directories included).
    async function listDirs(path, admin) {
        path = (path || "").replace(/\/+$/, "") || "/";
        if (!path.startsWith("/") || /[\0\n\r]/.test(path)) fail("Path must be absolute.");
        const out = await run(["find", path, "-mindepth", "1", "-maxdepth", "1", "-xtype", "d", "-printf", "%f\\0"], { admin });
        return out.split("\0").filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }));
    }

    /* ---------- sizes ---------- */

    // du exits non-zero when it can't read some files but still prints a total,
    // so collect stdout via stream() instead of relying on the promise value.
    function folderSize(path, admin) {
        return new Promise((resolve, reject) => {
            const opts = { err: "message" };
            if (admin) opts.superuser = "require";
            let out = "";
            const proc = cockpit.spawn(["timeout", "120", "du", "-s", "-x", "-B1", "--", path], opts);
            proc.stream(d => { out += d });
            const done = ex => {
                const bytes = parseInt(out, 10);
                if (ex && ex.exit_status === 124) reject(new Error("Too large to measure (over 2 minutes)"));
                else if (!isNaN(bytes)) resolve({ bytes, partial: !!ex });
                else reject(new Error((ex && ex.message) || "Couldn't measure folder"));
            };
            proc.then(() => done(null), done);
        });
    }

    async function volumeOf(path) {
        const out = await run(["df", "-B1", "--output=source,size,used,avail,target", "--", path], { admin: false });
        const f = out.trim().split("\n")[1].trim().split(/\s+/);
        return { source: f[0], size: +f[1], used: +f[2], avail: +f[3], mount: f.slice(4).join(" ") };
    }

    const who = a => typeof a === "string" ? a : a?.name || a?.user || "";
    const CHANGES = {
        createUser: a => `created user ${who(a)}`, updateUser: a => `changed user ${who(a)}`, deleteUser: a => `deleted user ${who(a)}`,
        setLinuxPassword: a => `set the login password of ${who(a)}`, setSambaPassword: a => `set the SMB password of ${who(a)}`,
        setSambaEnabled: (a, on) => `${on === false ? "turned off" : "turned on"} SMB access for ${who(a)}`,
        createGroup: a => `created group ${who(a)}`, setGroupMembers: a => `changed the members of ${who(a)}`, deleteGroup: a => `deleted group ${who(a)}`,
        saveShare: a => `saved shared folder ${who(a)}`, deleteShare: a => `deleted shared folder ${who(a)}`,
        saveNfs: () => "saved NFS exports", switchNfs: () => "switched the NFS server",
        serviceAction: (a, b) => `${typeof b === "string" ? b : "changed"} ${who(a) || "a service"}`, installService: a => `installed ${who(a) || "a service"}`,
        saveBinding: a => `changed where ${who(a) || "a service"} listens`, saveSmbProtocol: () => "changed the SMB protocol versions",
        saveSmbSigning: () => "changed SMB signing", saveHealthFeed: () => "set the host health report file",
        saveDataMounts: () => "changed the expected data mounts", saveQuotaFolder: () => "set the ZFS quota folder",
        setQuota: (path, size) => String(size || "").trim() ? `set a ${String(size).trim()} quota on ${path}` : `removed the quota on ${path}`, installDependency: a => `installed ${who(a) || "a package"}`,
        importUsers: () => "imported users",
        createDirectoryUser: a => `created domain user ${who(a)}`, updateDirectoryUser: a => `changed domain user ${who(a)}`,
        setDirectoryPassword: a => `set the domain password of ${who(a)}`, deleteDirectoryUser: a => `deleted domain user ${who(a)}`,
        createDirectoryGroup: a => `created domain group ${who(a)}`, setDirectoryGroupMembers: a => `changed the members of domain group ${who(a)}`,
        deleteDirectoryGroup: a => `deleted domain group ${who(a)}`, importDirectoryUsers: () => "imported domain users",
        installDirectory: () => "installed Samba AD", uninstallDirectory: () => "removed Samba AD",
        provisionDirectory: a => `created Active Directory domain ${a?.realm || ""}`,
        unlockDirectoryUser: a => `unlocked domain user ${who(a)}`, makeDirectoryHome: a => `made the home folder of domain user ${who(a)}`,
        createOu: a => `created organisational unit ${who(a)}`, updateOu: a => `changed organisational unit ${String(a).split(",")[0].slice(3)}`,
        deleteOu: a => `deleted organisational unit ${String(a).split(",")[0].slice(3)}`,
        moveDirectoryObject: (a, ou) => `moved ${who(a)} to ${String(ou || "").split(",")[0].replace(/^(OU|CN)=/, "")}`,
        updateDirectoryGroup: a => `changed domain group ${who(a)}`, createComputer: a => `created computer account ${who(a)}`,
        changeComputer: (a, action) => `${{ enable: "enabled", disable: "disabled", reset: "reset", delete: "deleted" }[action] || action} computer ${who(a)}`,
        savePasswordPolicy: () => "changed the domain password policy", assignUnixIds: () => "gave domain accounts Unix IDs",
        saveDirectorySettings: () => "changed the Active Directory settings",
        changeDnsRecord: (action, a) => `${{ "add-record": "added", "update-record": "changed", "delete-record": "deleted" }[action] || action} DNS record ${a?.name || ""} ${a?.type || ""} in ${a?.zone || ""}`,
        changeDnsZone: (action, zone) => `${action === "create-zone" ? "created" : "deleted"} DNS zone ${zone}`,
        changePolicy: (action, a) => `${{ create: "created", rename: "renamed", delete: "deleted", link: "linked", unlink: "unlinked", "add-drive": "added a drive map to", "remove-drive": "removed a drive map from", backup: "backed up" }[action] || action} group policy ${a?.name || a?.guid || ""}`,
        backupDomain: () => "backed up the Active Directory domain", deleteDomainBackup: a => `deleted domain backup ${who(a)}`,
        restoreDomain: a => `restored the Active Directory domain from ${a?.name || "a backup"}`, replicateNow: () => "replicated the domain now",
        fixSysvol: () => "reset SYSVOL permissions", renewCertificate: () => "renewed the domain controller's LDAPS certificate",
        repairReplication: (action, a) => ({ replicate: `replicated now${a?.full ? " (full resync)" : ""} from ${a?.peer || "every controller"}`,
            push: `pushed changes to ${a?.peer || "every controller"}`, kcc: "recalculated the replication links", "dns-register": "re-registered this controller's DNS records",
            "dbcheck-fix": "fixed directory database errors", "sysvol-sync": `copied SYSVOL from ${a?.peer || "the PDC emulator"}`,
            "fsmo-transfer": "took over the domain's roles", "fsmo-move": `moved ${(a?.roles || []).join(", ")} to ${a?.target || ""}`,
            "fsmo-seize": `seized ${(a?.roles || ["the roles"]).join(", ")} held by ${a?.holder || ""}`,
            "remove-dead": `removed dead domain controller ${a?.peer || ""}` }[action] || action), demoteController: () => "demoted this domain controller",
        removeDomain: () => "removed the Active Directory domain", joinDomainController: a => `joined ${a?.realm || "a domain"} as a domain controller`,
        joinDomainMember: a => `joined ${a?.realm || "a domain"} as a member`, leaveDomain: () => "left the domain",
    };
    /* Details for a record: the arguments, without anything secret. */
    const SECRET = /pass(word)?|secret|token|key/i;
    const describeArgs = args => (JSON.stringify(args, (k, v) => SECRET.test(k) ? undefined : v, 2) || "").slice(0, 8000);
    const recorded = (name, fn) => async (...args) => {
        const details = /Password$/.test(name) ? describeArgs(args.slice(0, 1)) : describeArgs(args);
        try {
            const result = await fn(...args);
            void recordChange(CHANGES[name](...args).trim(), details);
            return result;
        } catch (e) {
            void recordChange(CHANGES[name](...args).trim(), details, e);
            throw e;
        }
    };
    const RECORDED = { createUser, updateUser, deleteUser, setLinuxPassword, setSambaPassword, setSambaEnabled, createGroup, setGroupMembers, deleteGroup, saveShare, deleteShare, saveNfs, switchNfs, serviceAction, installService, saveBinding, saveSmbProtocol, saveSmbSigning, saveHealthFeed, saveDataMounts, saveQuotaFolder, setQuota, installDependency, importUsers,
        createDirectoryUser, updateDirectoryUser, setDirectoryPassword, deleteDirectoryUser, createDirectoryGroup, setDirectoryGroupMembers,
        deleteDirectoryGroup, importDirectoryUsers, installDirectory, uninstallDirectory, provisionDirectory,
        unlockDirectoryUser, makeDirectoryHome, createOu, updateOu, deleteOu, moveDirectoryObject, updateDirectoryGroup, createComputer,
        changeComputer, savePasswordPolicy, assignUnixIds, saveDirectorySettings, changeDnsRecord, changeDnsZone, changePolicy, backupDomain,
        deleteDomainBackup, restoreDomain, replicateNow, fixSysvol, renewCertificate, repairReplication, demoteController, removeDomain, joinDomainController, joinDomainMember, leaveDomain };
    const R = Object.fromEntries(Object.entries(RECORDED).map(([name, fn]) => [name, recorded(name, fn)]));

    return {
        SHELLS, NFS_FILE, run, normPath, folderSize, volumeOf,
        loadIdentities, createUser, updateUser, deleteUser, setLinuxPassword, setSambaPassword, setSambaEnabled, directory, directorySetup,
        shareDirectory, enableRegistryShares, parseUsersCsv,
        createGroup, setGroupMembers, deleteGroup,
        loadShares, saveShare, deleteShare,
        loadNfs, saveNfs, switchNfs, parseExports, nfsEnvironment,
        loadServices, serviceAction, installService, loadBindings, loadBindingTargets, saveBinding, validateBindingEntries,
        SMB_PROTOCOLS, loadSmbProtocol, saveSmbProtocol, saveSmbSigning,
        listDirs, loadQuotas, parseSize, quotaFolder, loadHostHealth, healthFeedPath, saveHealthFeed, homeBases, loadChassis, folderPermissions, loadDataMounts, saveDataMounts,
        loadDependencies, installDependency, latestGithubRelease, compareRelease, updateScheduleStatus, saveUpdateSchedule,
        exportUsers, exportShares, validateUserImport, previewUserImport, importUsers,
        ensureHelper, recordChange, changes, change, about, directoryDns, directoryGpo, directoryDc, listMountPoints,
        ...R,
    };
})();
