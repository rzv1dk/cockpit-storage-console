"use strict";
// Simulated Cockpit backend and DOM. No real accounts, shares or files are changed.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");
const root = path.resolve(__dirname, "..");
let calls = [], targetExists = true, liveHome = "/home/testuser", uidTaken = false;
let smbInterfaces = "", smbBind = "";
let failRestart = "";
const files = {
    "/etc/samba/smb.conf": "[global]\ninclude = registry\n",
    "/etc/ganesha/ganesha.conf": "NFS_CORE_PARAM {\n    Protocols = 4;\n}\n%include \"/etc/ganesha/storage-console.conf\"\n",
    "/etc/avahi/avahi-daemon.conf": "[server]\nuse-ipv4=yes\n\n[reflector]\nenable-reflector=no\n",
    "/etc/wsdd-server/defaults": "WSDD_PARAMS=\"\"\n",
    "/etc/default/useradd": "SHELL=/bin/sh\nHOME=/home\n",
};
const rejected = code => Promise.reject({ exit_status: code, message: `exit ${code}` });
let smbMax = "SMB3";
const cockpit = {
    user: () => Promise.resolve({ name: "tester" }),
    file(p) {
        return {
            read: () => ({ then: resolve => Promise.resolve(resolve(files[p] ?? null, "old")), finally: fn => Promise.resolve(files[p] ?? null).finally(fn) }),
            replace: async value => { files[p] = String(value); return "new" },
            close() {},
        };
    },
    spawn(argv, opts) {
        // Commands with administrative access go through the helper's exec: answer as the program would.
        if (argv[0] === "/usr/local/sbin/cockpit-storage-console-runner" && argv[1] === "exec") {
            let resolve;
            const p = new Promise(r => { resolve = r });
            p.input = data => {
                const request = JSON.parse(data);
                const inner = cockpit.spawn(request.argv, opts);
                if (request.input !== undefined && inner.input) inner.input(request.input);
                resolve(inner);
            };
            return p;
        }
        calls.push(Array.from(argv));
        if (argv[0] === "ls" && argv[2] === "/sys/class/net") return Promise.resolve("lo\neth0\nwg0\n");
        if (argv[0] === "ip" && argv[1] === "-j" && argv[2] === "address")
            return Promise.resolve(JSON.stringify([
                { ifname: "lo" },
                { ifname: "eth0", link_index: 10, addr_info: [{ family: "inet", local: "192.0.2.13", prefixlen: 26 }, { family: "inet6", local: "fe80::1", scope: "link" }] },
                { ifname: "wg0", addr_info: [{ family: "inet", local: "198.51.100.83", prefixlen: 32 }] },
            ]));
        if (argv[0] === "mktemp") return Promise.resolve("/run/storage-console-binding.test\n");
        if (argv[0] === "systemctl" && argv[1] === "restart" && argv[2] === failRestart) {
            failRestart = "";
            return rejected(1);
        }
        if (argv[0] === "testparm" && argv[2] === "--parameter-name=interfaces") return Promise.resolve(smbInterfaces);
        if (argv[0] === "testparm" && argv[2] === "--parameter-name=bind interfaces only") return Promise.resolve(smbBind);
        if (argv[0] === "testparm" && argv[2]?.startsWith("--parameter-name=server ") && opts.superuser !== "require")
            return Promise.reject(new Error("Samba registry permission denied"));
        if (argv[0] === "testparm" && argv[2] === "--parameter-name=server max protocol") return Promise.resolve(smbMax);
        if (argv[0] === "testparm" && argv[2] === "--parameter-name=server min protocol") {
            const min = [...files[argv.at(-1)].matchAll(/server min protocol = (\w+)/g)].at(-1)?.[1] || "SMB2_02";
            return Promise.resolve({ SMB3_11: "SMB3", SMB2_10: "SMB2" }[min] || min);
        }
        if (argv[0] === "testparm" && argv[2] === "--parameter-name=server signing")
            return Promise.resolve(files[argv.at(-1)].includes("server signing = mandatory") ? "required" : "default");
        if (argv[0] === "testparm" && argv[2] === "--parameter-name=server smb encrypt")
            return Promise.resolve("default");
        if (argv[0] === "systemctl" && argv[1] === "show") {
            const unit = argv[argv.length - 1];
            const missing = unit === "nfs-server.service" || unit === "wsdd.service";
            return Promise.resolve(missing ? "LoadState=not-found\n" : "LoadState=loaded\nActiveState=active\nUnitFileState=enabled\n");
        }
        if (argv[0] === "getent" && argv[1] === "passwd") {
            if (argv[2] === "testuser") return Promise.resolve(`testuser:x:1234:1234:Test:${liveHome}:/usr/sbin/nologin\n`);
            return uidTaken ? Promise.resolve("used") : rejected(2);
        }
        if (argv[0] === "test" && argv[1] === "-d" && argv[2] === "/srv/data1/testuser")
            return targetExists ? Promise.resolve("") : rejected(1);
        if (argv[0] === "findmnt") return Promise.resolve("zfs\n");
        if (argv[0] === "realpath") return Promise.resolve(argv[argv.length - 1] + "\n");
        if (argv[0] === "/usr/local/sbin/cockpit-storage-console-runner") {
            if (argv[1] === "write-file") {
                let resolve;
                const p = new Promise(r => { resolve = r });
                p.input = data => {
                    const { path: target, text, expect } = JSON.parse(data);
                    calls.push(["write-file", target]);
                    if (expect !== undefined && (files[target] ?? null) !== expect) { resolve(Promise.reject({ exit_status: 1, message: "The configuration changed" })); return }
                    if (text === null) delete files[target]; else files[target] = text;
                    resolve(JSON.stringify({ saved: target }));
                };
                return p;
            }
            if (argv[1] === "make-home") { calls.push(["make-home", ...argv.slice(2)]); return Promise.resolve(JSON.stringify({ made: argv[2] })); }
            if (argv[1] === "share-folder") { calls.push(["share-folder", ...argv.slice(2)]); return Promise.resolve(JSON.stringify({ folder: argv[2] })); }
            const answers = { version: { version: 16 }, migrate: { done: [] }, record: { id: "x" }, "path-exists": { exists: false },
                "has-command": { found: true }, "write-setting": { saved: argv[2] } };
            if (answers[argv[1]]) {
                const p = Promise.resolve(JSON.stringify(answers[argv[1]]));
                const target = { "health-feed": "health-feed.conf", "data-mounts": "data-mounts.conf" }[argv[2]];
                p.input = data => { if (argv[1] === "write-setting" && target) files[`/etc/cockpit-storage-console/${target}`] = data };
                return p;
            }
        }
        if (argv[0] === "net" && argv[1] === "conf" && argv[2] === "list")
            return Promise.resolve("[global]\n[Media]\npath = /srv/data2/Media\n");
        if (argv[0] === "curl") return Promise.resolve('{"tag_name":"v0.1.0","published_at":"2026-11-24T00:00:00Z"}');
        const p = Promise.resolve("");
        p.input = () => {};
        return p;
    },
};
class NodeMock {
    constructor(tag) { this.tag = tag; this.children = []; this.events = {}; this.classList = { toggle() {} }; }
    append(...items) { this.children.push(...items); }
    setAttribute(k, v) { this[k] = v; }
    addEventListener(k, v) { this.events[k] = v; }
}
const document = {
    createElement: t => new NodeMock(t),
    createElementNS: (_, t) => new NodeMock(t),
    createTextNode: t => String(t),
    addEventListener() {},
    querySelector() { return null; },
};
const ctx = vm.createContext({ cockpit, document, Node: NodeMock, console, location: { hostname: "test" }, setTimeout, clearTimeout });
// The page's scripts, in the order index.html loads them.
vm.runInContext(["src/nas.js", ...["app.js", "pages-system.js", "pages-users.js", "pages-shares.js", "pages-services.js", "pages-domain.js", "boot.js"].map(f => `src/${f}`)].map(f => fs.readFileSync(path.join(root, f), "utf8")).join("\n"), ctx);
const NAS = vm.runInContext("NAS", ctx);
const names = expression => Array.from(vm.runInContext(expression, ctx), item => item.name);
ctx.users = [
    { name: "zoe", fullname: "Alice", uid: 10000, gid: 2000, groups: [], shell: "/bin/bash", smb: "enabled" },
    { name: "alice", fullname: "Zoe", uid: 1001, gid: 3000, groups: [], shell: "/usr/sbin/nologin", smb: "disabled" },
    { name: "bob", fullname: "Bob", uid: 2000, gid: 1000, groups: [], shell: "/bin/bash", smb: "none" },
];
ctx.shares = [
    { name: "Zebra", path: "/a", everyone: "rw", perms: {}, source: "registry" },
    { name: "Archive", path: "/z", everyone: "ro", perms: {}, source: "registry" },
    { name: "Media", path: "/m", everyone: "none", perms: {}, source: "registry" },
];
ctx.sizes = { "/a": { state: "ok", bytes: 10000 }, "/z": { state: "ok", bytes: 200 }, "/m": { state: "pending" } };
const current = { home: "/home/testuser", shell: "/usr/sbin/nologin", groups: [], primaryGroup: "testuser" };
const change = { fullname: "Test", groups: [], shell: current.shell, homePath: "/srv/data1/testuser", createHome: false };
const user = { name: "testuser", password: "test", shell: "/usr/sbin/nologin", groups: [], smb: true, home: true, uid: "1234" };

assert.deepStrictEqual(Array.from(vm.runInContext(`(() => {
    S.ids = { dc: true };
    const accounts = [users[0], { ...users[0], directory: true }];
    return ["all", "local", "domain"].map(type => {
        S.accountType = type;
        return accounts.filter(accountVisible).map(account => account.directory ? "AD" : "local").join(",");
    });
})()`, ctx)), ["local,AD", "local", "AD"]);
vm.runInContext('S.ids = null; S.accountType = "all";', ctx);
assert.equal(vm.runInContext(`accountTotals({dc: true, users: [1], groups: [1, 2]}, {users: [1, 2], groups: [1]}).users`, ctx), 3);
assert.equal(vm.runInContext(`accountTotals({dc: true, users: [1], groups: [1, 2]}, {users: [1, 2], groups: [1]}).groups`, ctx), 3);

(async () => {
    assert.strictEqual((await NAS.loadDataMounts()).length, 0);
    const mountConfig = "/etc/cockpit-storage-console/data-mounts.conf";
    files[mountConfig] = "/mnt/portable | ext4\n/mnt/archive\n";
    const mounts = await NAS.loadDataMounts();
    assert(!mounts[0].mounted && mounts[0].actual === "zfs");
    assert(mounts[1].mounted);
    await assert.rejects(NAS.saveDataMounts("/mnt/../srv"), /absolute mount path/);
    delete files[mountConfig];
    assert.deepStrictEqual(names('sortedUsers(users,{key:"uid",direction:"asc"})'), ["alice", "bob", "zoe"]);
    assert.deepStrictEqual(names('sortedUsers(users,{key:"gid",direction:"desc"})'), ["alice", "zoe", "bob"]);
    assert.deepStrictEqual(names('sortedShares(shares,{key:"size",direction:"asc"},sizes)'), ["Archive", "Zebra", "Media"]);
    assert.deepStrictEqual(names('sortedShares(shares,{key:"size",direction:"desc"},sizes)'), ["Zebra", "Archive", "Media"]);
    assert.strictEqual(NAS.compareRelease("0.2.5", "v0.1.0"), 1);
    assert.strictEqual(NAS.compareRelease("0.2.5", "v0.2.5"), 0);
    assert.strictEqual((await NAS.latestGithubRelease()).tag, "v0.1.0");
    assert((await NAS.loadDependencies()).every(dep => !dep.missing.length));
    calls = [];
    await assert.rejects(NAS.installDependency("unknown-package"));
    assert(!calls.some(c => c[0] === "apt-get"));
    calls = [];
    uidTaken = true;
    await assert.rejects(NAS.createUser(user), /already in use/);
    assert(!calls.some(c => c[0] === "useradd"));
    uidTaken = false;
    calls = [];
    await NAS.createUser({ ...user, homeMode: "custom", homePath: "/home/testuser" });
    const add = calls.find(c => c[0] === "useradd");
    assert(add.includes("--uid") && add.includes("1234") && add.includes("--home-dir") && add.includes("/home/testuser"));
    calls = [];
    await NAS.createUser({ ...user, homeMode: "existing", existingShare: "Media", homePath: "/srv/data2/Media/testuser" });
    assert(!calls.some(c => c[0] === "net" && c[1] === "conf" && ["addshare", "setparm", "delparm"].includes(c[2])));
    calls = [];
    await assert.rejects(NAS.createUser({ ...user, homeMode: "private", homePath: "/srv/data1/testuser" }),
        /choose an existing parent under \/home\b/);
    files[mountConfig] = "/srv/data1\n/srv/data2\n";
    calls = [];
    await NAS.createUser({ ...user, homeMode: "private", homePath: "/srv/data1/testuser" });
    assert(calls.find(c => c[0] === "useradd").includes("--no-create-home"));
    // Home parents come from useradd's defaults and the configured data mounts, nothing built in.
    const savedMounts = files["/etc/cockpit-storage-console/data-mounts.conf"];
    files["/etc/cockpit-storage-console/data-mounts.conf"] = "/srv/data1\n/srv/data2 | zfs\n";
    assert.deepStrictEqual(Array.from(await NAS.homeBases()), ["/home", "/srv/data1", "/srv/data2"]);
    files["/etc/cockpit-storage-console/data-mounts.conf"] = "";
    assert.deepStrictEqual(Array.from(await NAS.homeBases()), ["/home"]);
    files["/etc/default/useradd"] = "";
    assert.deepStrictEqual(Array.from(await NAS.homeBases()), [], "no folder is assumed when the system names none");
    files["/etc/default/useradd"] = "SHELL=/bin/sh\nHOME=/home\n";
    files["/etc/cockpit-storage-console/data-mounts.conf"] = savedMounts;
    // The host health report is read only from the configured file.
    await assert.rejects(NAS.loadHostHealth(), /No host health report file is set/);
    await assert.rejects(NAS.saveHealthFeed("relative.json"), /absolute path/);
    await assert.rejects(NAS.saveHealthFeed("/a/../b.json"), /absolute path/);
    await NAS.saveHealthFeed("/srv/host-report/health.json");
    assert.strictEqual(await NAS.healthFeedPath(), "/srv/host-report/health.json");
    // Every change is recorded through the root helper, with what changed.
    await new Promise(r => setTimeout(r, 20));
    assert.ok(calls.some(c => c[0] === "/usr/local/sbin/cockpit-storage-console-runner" && c[1] === "record"), "a change record is written");
    files["/srv/host-report/health.json"] = JSON.stringify({ version: 1, pools: [] });
    assert.strictEqual((await NAS.loadHostHealth()).version, 1);
    // ZFS quota sizes: binary units; empty removes the quota; anything unclear is refused before anything is saved.
    assert.deepStrictEqual(["", "500G", "2 TB", "1.5TiB"].map(NAS.parseSize), [0, 500 * 1024 ** 3, 2 * 1024 ** 4, 1.5 * 1024 ** 4]);
    for (const bad of ["lots", "500", "0G", "-1G", "2T; rm", "999999999P"]) assert.throws(() => NAS.parseSize(bad), /Enter a size/);
    await NAS.saveHealthFeed("");
    assert.strictEqual(await NAS.healthFeedPath(), null);
    assert(calls.some(c => c[0] === "make-home"), "the empty home folder is made by the helper");
    assert(calls.some(c => c[0] === "net" && c[2] === "setparm" && c[4] === "valid users" && c[5] === "testuser"));
    calls = [];
    await NAS.updateUser("testuser", change, current, [], "otheruser");
    const mod = calls.find(c => c[0] === "usermod");
    assert(mod.includes("--home") && !mod.includes("-m") && !mod.includes("--move-home"));
    assert(!calls.some(c => ["python3", "make-home", "mv", "chown", "chmod"].includes(c[0])));
    calls = [];
    targetExists = false;
    await assert.rejects(NAS.updateUser("testuser", change, current, [], "otheruser"), /does not exist/);
    assert(!calls.some(c => c[0] === "usermod"));
    calls = [];
    await NAS.updateUser("testuser", { ...change, createHome: true }, current, [], "otheruser");
    assert(calls.some(c => c[0] === "make-home") && calls.some(c => c[0] === "usermod"));
    calls = [];
    liveHome = "/home/changed";
    await assert.rejects(NAS.updateUser("testuser", change, current, [], "otheruser"), /changed since/);
    assert(!calls.some(c => c[0] === "usermod"));
    calls = [];
    await NAS.serviceAction("smbd.service", "disable");
    assert.deepStrictEqual(calls.at(-1), ["systemctl", "disable", "smbd.service"]);

    // Network bindings are generated in memory only; no live service is changed.
    assert.deepStrictEqual(Array.from(await NAS.validateBindingEntries("samba", "eth0 192.0.2.13 192.0.2.0/26"), e => e.kind),
        ["interface", "ip", "cidr"]);
    await assert.rejects(NAS.validateBindingEntries("samba", "bad$name"), /not a valid/);
    await assert.rejects(NAS.validateBindingEntries("nfs", "eth0 192.0.2.13"), /at most 1/);
    const rows = await NAS.loadBindings();
    assert.deepStrictEqual(Array.from(rows, r => r.key), ["samba", "nfs", "avahi", "wsdd"]);
    assert.strictEqual(rows.find(r => r.key === "nfs").supported, true);
    const targets = await NAS.loadBindingTargets();
    assert.deepStrictEqual(Array.from(targets, t => t.name), ["eth0", "wg0"]);
    assert.strictEqual(targets[0].addresses[0], "192.0.2.13");
    assert.strictEqual(targets[0].subnets[0], "192.0.2.0/26");
    assert(rows.every(r => Array.isArray(r.targets)));

    calls = []; smbInterfaces = "eth0"; smbBind = "yes";
    await NAS.saveBinding("samba", "restricted", "eth0");
    assert.match(files["/etc/samba/smb.conf"], /interfaces = eth0/);
    assert.match(files["/etc/samba/smb.conf"], /bind interfaces only = yes/);
    assert(calls.some(c => c[0] === "testparm"));
    assert(calls.some(c => c[0] === "systemctl" && c[1] === "restart" && c[2] === "smbd.service"));
    assert(calls.some(c => c[0] === "systemctl" && c[1] === "restart" && c[2] === "nmbd.service"));
    calls = []; smbInterfaces = ""; smbBind = "no";
    await NAS.saveBinding("samba", "all", "");
    assert(!files["/etc/samba/smb.conf"].includes("Storage Console network binding"));
    calls = [];
    const originalSamba = files["/etc/samba/smb.conf"];
    failRestart = "nmbd.service";
    await assert.rejects(NAS.saveBinding("samba", "restricted", "eth0"), /Affected services recovered/);
    assert.strictEqual(files["/etc/samba/smb.conf"], originalSamba);
    assert.strictEqual(calls.filter(c => c[0] === "systemctl" && c[1] === "restart").length, 4);

    await NAS.saveBinding("samba", "restricted", "eth0");
    await NAS.saveSmbProtocol("SMB3_00");
    assert.match(files["/etc/samba/smb.conf"], /interfaces = eth0/);
    assert.strictEqual((await NAS.loadSmbProtocol()).min, "SMB3_00");
    assert((await NAS.loadSmbProtocol()).managed);
    smbMax = "SMB2";
    await assert.rejects(NAS.saveSmbProtocol("SMB3_11"), /maximum/);
    assert.strictEqual((await NAS.loadSmbProtocol()).min, "SMB3_00");
    smbMax = "SMB3";
    await NAS.saveSmbProtocol("SMB3_11");
    assert.strictEqual((await NAS.loadSmbProtocol()).min, "SMB3_11");
    await NAS.saveSmbProtocol("");
    assert.strictEqual((await NAS.loadSmbProtocol()).min, "SMB2_02");
    assert.match(files["/etc/samba/smb.conf"], /interfaces = eth0/);

    await NAS.saveSmbSigning("mandatory");
    assert.strictEqual((await NAS.loadSmbProtocol()).signing, "required");
    assert.match(files["/etc/samba/smb.conf"], /interfaces = eth0/);
    await NAS.saveSmbProtocol("SMB3_00");
    assert.match(files["/etc/samba/smb.conf"], /server signing = mandatory/);
    await NAS.saveSmbSigning("");
    assert.strictEqual((await NAS.loadSmbProtocol()).min, "SMB3_00");
    const share = { name: "Example", path: "/mnt/example", everyone: "ro", perms: {}, params: {} };
    calls = [];
    await NAS.saveShare({ ...share, smbEncryption: "required", smbAccessEnum: "yes" }, false);
    assert(calls.some(c => c.join("|") === "net|conf|setparm|Example|server smb encrypt|required"));
    assert(calls.some(c => c.join("|") === "net|conf|setparm|Example|access based share enum|yes"));
    calls = [];
    await NAS.saveShare({ ...share, params: { "server smb encrypt": "desired" }, smbEncryption: "desired" }, false);
    assert(!calls.some(c => c[4] === "server smb encrypt"));
    // A new share's folder is made and given to its group by the helper, which never follows a link a user could
    // change; never with mkdir, chgrp or chmod as root, which follow links.
    calls = [];
    await NAS.saveShare({ ...share, name: "Team" }, true, { create: true, group: "family" });
    assert(calls.some(c => c.join("|") === "share-folder|/mnt/example|family"), calls);
    assert(!calls.some(c => ["mkdir", "chgrp", "chmod"].includes(c[0])), calls);
    calls = [];
    await NAS.saveShare({ ...share, name: "Plain" }, true, { create: true, group: "" });
    assert(calls.some(c => c.join("|") === "share-folder|/mnt/example"), calls);
    await assert.rejects(NAS.saveShare({ ...share, name: "Bad" }, true, { create: true, group: "-x" }), /Group must start/);
    // exportfs reads \ooo as an octal character code, so a folder named \056\056 would export its parent.
    files["/etc/exports.d/storage-console.exports"] = "";
    await assert.rejects(NAS.saveNfs([{ path: "/srv/data1/x/\\056\\056", rules: [{ host: "*", rw: false }] }]), /backslash/);
    assert.strictEqual(files["/etc/exports.d/storage-console.exports"], "", "nothing written");

    calls = [];
    await NAS.saveBinding("nfs", "restricted", "192.0.2.13");
    assert.match(files["/etc/ganesha/ganesha.conf"], /Bind_addr = 192\.0\.2\.13;/);
    assert(calls.some(c => c[0] === "systemctl" && c[1] === "restart" && c[2] === "nfs-ganesha.service"));

    calls = [];
    await NAS.saveBinding("avahi", "restricted", "eth0");
    assert.match(files["/etc/avahi/avahi-daemon.conf"], /allow-interfaces=eth0/);

    files["/etc/wsdd-server/defaults"] = "WSDD_PARAMS=\"-4\"\n";
    calls = [];
    await NAS.saveBinding("wsdd", "restricted", "eth0");
    assert.match(files["/etc/wsdd-server/defaults"], /'-4' '--interface' 'eth0'/);
    assert(calls.some(c => c[0] === "systemctl" && c[1] === "restart" && c[2] === "wsdd-server.service"));

    ctx.captureModal = modal => { ctx.modal = modal; };
    ctx.binding = rows.find(r => r.key === "nfs");
    vm.runInContext("openModal = captureModal; bindingModal(binding)", ctx);
    const nodes = node => node instanceof NodeMock ? [node, ...node.children.flatMap(nodes)] : [];
    const editor = ctx.modal.render(() => {});
    const choices = nodes(editor).filter(n => n.tag === "input" && n.name === "binding-target");
    const toggle = nodes(editor).find(n => n.tag === "input" && n.type === "checkbox");
    const fieldset = nodes(editor).find(n => n.tag === "fieldset");
    assert(!toggle.checked);
    assert.strictEqual(fieldset.disabled, true);
    assert(JSON.stringify(editor).includes("eth0 (192.0.2.13)"));
    assert(JSON.stringify(editor).includes("0.0.0.0/0"));
    await ctx.modal.onSave();
    toggle.events.change({ target: { checked: true } });
    assert.strictEqual(fieldset.disabled, false);
    assert.deepStrictEqual(choices.map(n => n.type), ["radio", "radio"]);
    choices[0].events.change({ target: { checked: true } });
    choices[1].events.change({ target: { checked: true } });
    assert.strictEqual(choices[0].checked, false);
    assert.strictEqual(choices[1].checked, true);
    assert(!nodes(editor).some(n => n.tag === "textarea" || n.tag === "details"));
    ctx.binding = { ...ctx.binding, mode: "restricted", entries: ["192.0.2.99"], source: "Storage Console" };
    vm.runInContext("bindingModal(binding)", ctx);
    const existing = nodes(ctx.modal.render()).find(n => n.tag === "input" && n.value === "192.0.2.99");
    assert(existing.checked);
    await ctx.modal.onSave();

    ctx.binding = rows.find(r => r.key === "samba");
    vm.runInContext("bindingModal(binding)", ctx);
    const smbChoices = nodes(ctx.modal.render(() => {})).filter(n => n.name === "binding-target");
    assert.strictEqual(smbChoices.length, 2);
    assert(smbChoices.every(n => n.type === "checkbox"));
    for (const input of smbChoices) {
        input.checked = true;
        input.events.change({ target: input });
    }
    assert(smbChoices[0].checked && smbChoices[1].checked);
    const clients = vm.runInContext(`(() => {
        S.nfs = { active: "ganesha", exports: [{ path: "/data", rules: [{ host: "10.0.0.1", rw: true }] }],
            ganeshaSystem: [{ path: "/data/", rules: [{ host: "10.0.1.0/24", rw: false }] }],
            system: [{ path: "/data", rules: [{ host: "other-backend", rw: true }] }] };
        return [nfsClientsCell("/data/"), nfsClientsCell("/other")];
    })()`, ctx);
    assert(JSON.stringify(clients).includes("10.0.0.1 · RW"));
    assert(JSON.stringify(clients).includes("10.0.1.0/24 · RO"));
    assert(!JSON.stringify(clients).includes("other-backend"));
    assert(JSON.stringify(clients[1]).includes("—"));
    console.log("Simulated sorting, dependency, UID, home-path, service and network-binding tests passed.");
})().catch(e => { console.error(e); process.exitCode = 1; });
