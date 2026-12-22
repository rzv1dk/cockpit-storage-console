// Simulated Cockpit APIs; never executes real account or storage commands.
const fs=require("fs"),path=require("path"),vm=require("vm"),assert=require("assert");
const root=path.resolve(__dirname,"..");
let calls=[], pw="existing:x:1001:1001:Existing:/home/existing:/bin/bash\n", gr="existing:x:1001:\nsudo:x:27:existing\n", smb="orphan:1012:Orphan\n", sambaError=false, race=false;
const reject=code=>Promise.reject({exit_status:code,message:`exit ${code}`});
const cockpit={
    spawn(argv, opts) {
        if(argv[0]==="/usr/local/sbin/cockpit-storage-console-runner") {
            if(argv[1]==="version") return Promise.resolve(JSON.stringify({version:15}));
            if(argv[1]==="exec") { let done; const p=new Promise(r=>{done=r}); p.input=data=>{const q=JSON.parse(data); const inner=cockpit.spawn(q.argv,opts); if(q.input!==undefined&&inner.input) inner.input(q.input); done(inner)}; return p }
            if(argv[1]==="make-home") { calls.push(["make-home",...argv.slice(2)]); return Promise.resolve(JSON.stringify({made:argv[2]})) }
            const r=Promise.resolve(JSON.stringify({done:[]})); r.input=()=>{}; return r;
        }
        const a=Array.from(argv); calls.push(a);
        if(a[0]==="getent" && a[1]==="passwd") {
            if(a.length===2) return Promise.resolve(pw);
            if(race && a[2]==="newuser") return Promise.resolve("newuser:x:1002:1002::/home/newuser:/bin/bash\n");
            const lines=pw.trim().split("\n").filter(Boolean);
            const found=lines.find(line=>{const f=line.split(":"); return f[0]===String(a[2]) || f[2]===String(a[2])});
            return found?Promise.resolve(found+"\n"):reject(2);
        }
        if(a[0]==="getent" && a[1]==="group") {
            if(a.length===2) return Promise.resolve(gr);
            const found=gr.trim().split("\n").find(line=>line.split(":")[0]===String(a[2]));
            return found?Promise.resolve(found+"\n"):reject(2);
        }
        if(a[0]==="pdbedit" && a[1]==="-L") return sambaError?reject(1):Promise.resolve(smb);
        const result=Promise.resolve(""); result.input=()=>{}; return result;
    },
};
class N { constructor(tag){this.tag=tag;this.children=[];this.events={};this.classList={toggle(){}}} append(...xs){this.children.push(...xs)} setAttribute(k,v){this[k]=v} addEventListener(k,v){this.events[k]=v} }
const document={createElement:t=>new N(t),createElementNS:(_,t)=>new N(t),createTextNode:t=>String(t),addEventListener(){},querySelector(){return null}};
const ctx=vm.createContext({cockpit,document,Node:N,console,location:{hostname:"test"},setTimeout,clearTimeout});
vm.runInContext(["src/nas.js",...["app.js", "pages-system.js", "pages-users.js", "pages-shares.js", "pages-services.js", "pages-domain.js", "boot.js"].map(f=>`src/${f}`)].map(f=>fs.readFileSync(path.join(root,f),"utf8")).join("\n"),ctx);
const NAS=vm.runInContext("NAS",ctx);
const users=[
    {name:"existing",uid:1001,gid:1001,fullname:"Existing",home:"/home/existing",shell:"/bin/bash",groups:["sudo"],smb:"enabled",password:"NEVER_EXPORT"},
    {name:"newuser",uid:1002,gid:1002,fullname:"New User",home:"/srv/data1/newuser",shell:"/bin/bash",groups:["sudo"],smb:"enabled",password:"NEVER_EXPORT"},
    {name:"orphan",uid:1012,gid:1012,fullname:"Orphan",home:"/home/orphan",shell:"/bin/bash"},
    {name:"collision",uid:1001,fullname:"Collision",home:"/home/collision",shell:"/bin/bash"},
    {name:"newuser",uid:1003,fullname:"Duplicate",home:"/home/duplicate",shell:"/bin/bash"},
    {name:"badname",uid:1004,fullname:"Bad",home:"/etc/secret",shell:"/bin/bash"},
];
const file=NAS.exportUsers(users);
assert(!JSON.stringify(file).includes("NEVER_EXPORT"));
const share=NAS.exportShares([{name:"test",path:"/srv/test",perms:{alice:"rw"},params:{"read only":"yes",password:"NEVER_EXPORT","private secret":"NEVER_EXPORT"}}]);
assert(!JSON.stringify(share).includes("NEVER_EXPORT"));
assert.strictEqual(share.shares[0].sambaSettings["read only"],"yes");
(async()=>{
    const preview=await NAS.previewUserImport(file);
    assert.deepStrictEqual(Array.from(preview,r=>r.status),["skip","ready","skip","skip","skip","skip"]);
    assert.match(preview[0].reason,/already exists/);
    assert.match(preview[2].reason,/Samba account/);
    calls=[];
    const results=await NAS.importUsers(file);
    assert.deepStrictEqual(Array.from(results,r=>r.status),["skip","created","skip","skip","skip","skip"]);
    const adds=calls.filter(a=>a[0]==="useradd");
    assert.strictEqual(adds.length,1);
    const a=adds[0];
    assert(a.includes("newuser")&&a.includes("--uid")&&a.includes("1002")&&a.includes("--no-create-home"));
    assert.strictEqual(a[a.indexOf("--password")+1],"!");
    assert.strictEqual(a[a.indexOf("--shell")+1],"/usr/sbin/nologin");
    assert(!a.includes("--groups")&&!a.includes("--create-home"));
    assert(!calls.some(c=>["usermod","smbpasswd","groupmod","mkdir","chmod","chown"].includes(c[0])));
    calls=[]; race=true;
    const raced=await NAS.importUsers(file);
    assert.strictEqual(raced[1].status,"skip");
    assert(!calls.some(c=>c[0]==="useradd"));
    race=false; sambaError=true; calls=[];
    await assert.rejects(NAS.previewUserImport(file),/Cannot check existing Samba accounts/);
    assert(!calls.some(c=>c[0]==="useradd"));
    sambaError=false;
    calls=[];
    await assert.rejects(NAS.previewUserImport({format:"storage-console-shares",version:1,users:[]}),/users export/);
    assert.strictEqual(calls.length,0);
    const other=NAS.exportUsers([{name:"another",uid:4000,gid:4000,fullname:"Another",home:"/home/another",shell:"/bin/bash",groups:[]}]);
    let modal;ctx.capture=x=>{modal=x};vm.runInContext("openModal=o=>capture(o)",ctx);
    await vm.runInContext("prepareUserImport",ctx)({size:200,text:async()=>JSON.stringify(other)});
    assert(modal && modal.title==="Review user import" && modal.saveLabel==="Import 1 users");
    console.log("Export secrecy, duplicate/UID/Samba conflicts, locked no-login import, no modification and preview tests passed.");
})().catch(e=>{console.error(e);process.exitCode=1});
