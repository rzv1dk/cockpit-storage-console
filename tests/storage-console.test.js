"use strict";
// Simulated Cockpit backend and DOM. No real accounts, shares or files are changed.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");
const root = path.resolve(__dirname, "..");
let calls = [], targetExists = true, liveHome = "/home/testuser", uidTaken = false;
const rejected = code => Promise.reject({ exit_status: code, message: `exit ${code}` });
const cockpit = {
    file(p) {
        return { read: async () => p === "/etc/samba/smb.conf" ? "[global]\ninclude = registry\n" : null, close() {} };
    },
    spawn(argv) {
        calls.push(Array.from(argv));
        if (argv[0] === "getent" && argv[1] === "passwd") {
            if (argv[2] === "testuser") return Promise.resolve(`testuser:x:1234:1234:Test:${liveHome}:/usr/sbin/nologin\n`);
            return uidTaken ? Promise.resolve("used") : rejected(2);
        }
        if (argv[0] === "test" && argv[1] === "-d" && argv[2] === "/mnt/local-zfs1/Data1/testuser")
            return targetExists ? Promise.resolve("") : rejected(1);
        if (argv[0] === "findmnt") return Promise.resolve("zfs\n");
        if (argv[0] === "realpath") return Promise.resolve(argv[argv.length - 1] + "\n");
        if (argv[0] === "sh" && argv[3] === "home-check") return rejected(1);
        if (argv[0] === "net" && argv[1] === "conf" && argv[2] === "list")
            return Promise.resolve("[global]\n[Media]\npath = /mnt/local-zfs2/Data1/Media\n");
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
vm.runInContext(fs.readFileSync(path.join(root, "src/nas.js"), "utf8") + "\n" +
    fs.readFileSync(path.join(root, "src/app.js"), "utf8"), ctx);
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
const change = { fullname: "Test", groups: [], shell: current.shell, homePath: "/mnt/local-zfs1/Data1/testuser", createHome: false };
const user = { name: "testuser", password: "test", shell: "/usr/sbin/nologin", groups: [], smb: true, home: true, uid: "1234" };

(async () => {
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
    await NAS.createUser({ ...user, homeMode: "existing", existingShare: "Media", homePath: "/mnt/local-zfs2/Data1/Media/testuser" });
    assert(!calls.some(c => c[0] === "net" && c[1] === "conf" && ["addshare", "setparm", "delparm"].includes(c[2])));
    calls = [];
    await NAS.createUser({ ...user, homeMode: "private", homePath: "/mnt/local-zfs1/Data1/testuser" });
    assert(calls.find(c => c[0] === "useradd").includes("--no-create-home"));
    assert(calls.some(c => c[0] === "python3"));
    assert(calls.some(c => c[0] === "net" && c[2] === "setparm" && c[4] === "valid users" && c[5] === "testuser"));
    calls = [];
    await NAS.updateUser("testuser", change, current, [], "otheruser");
    const mod = calls.find(c => c[0] === "usermod");
    assert(mod.includes("--home") && !mod.includes("-m") && !mod.includes("--move-home"));
    assert(!calls.some(c => ["python3", "mv", "chown", "chmod"].includes(c[0])));
    calls = [];
    targetExists = false;
    await assert.rejects(NAS.updateUser("testuser", change, current, [], "otheruser"), /does not exist/);
    assert(!calls.some(c => c[0] === "usermod"));
    calls = [];
    await NAS.updateUser("testuser", { ...change, createHome: true }, current, [], "otheruser");
    assert(calls.some(c => c[0] === "python3") && calls.some(c => c[0] === "usermod"));
    calls = [];
    liveHome = "/home/changed";
    await assert.rejects(NAS.updateUser("testuser", change, current, [], "otheruser"), /changed since/);
    assert(!calls.some(c => c[0] === "usermod"));
    calls = [];
    await NAS.serviceAction("smbd.service", "disable");
    assert.deepStrictEqual(calls.at(-1), ["systemctl", "disable", "smbd.service"]);
    console.log("Simulated sorting, dependency, UID, home-path and service tests passed.");
})().catch(e => { console.error(e); process.exitCode = 1; });
