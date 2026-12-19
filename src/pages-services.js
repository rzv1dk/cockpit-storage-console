"use strict";
/* Storage Console – Win/Mac (SMB), NFS and Service Status pages. Loaded after app.js (helpers, state and the page shell), before boot.js. */

/* ----- SMB / NFS / services ----- */

function installService(s) {
    openModal({
        title: `Install ${s.pkg}`, size: "small", saveLabel: "Install",
        render: () => h("p", {}, `This installs the ${s.pkg} package (and anything it needs) from your configured package sources. ` +
            "On Ubuntu the service usually starts automatically once installed."),
        onSave: async () => {
            S.installing.add(s.pkg); render();
            // Not awaited: the dialog closes and progress shows in the service row.
            act(() => NAS.installService(s.unit), `${s.pkg} installed`, "services", "shares", "nfs")
                .finally(() => { S.installing.delete(s.pkg); render() });
        },
    });
}

function serviceCard(units, showBindings = false) {
    if (!S.services) return h("div", { class: "panel" }, errBanner("services") || loading());
    const list = S.services.filter(s => units.includes(s.key));
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("power"), "Services"),
        h("table", { class: "grid" },
            h("thead", {}, h("tr", {}, h("th", {}, "Service"), h("th", {}, "Status"), h("th", {}, "Starts at boot"),
                showBindings ? h("th", {}, "Configured binding") : null, h("th", {}))),
            h("tbody", {}, list.map(s => {
                const binding = showBindings ? S.bindings?.find(b => b.units.includes(s.unit)) : null;
                return h("tr", {},
                h("td", {}, h("div", { class: "name" }, s.label), h("div", { class: "sub" }, `${s.desc} · ${s.unit}`),
                    s.alternatives?.length ? h("div", { class: "sub" }, `Also present: ${s.alternatives.join(", ")}`) : null),
                h("td", {}, !s.installed ? badge("Not installed") : s.enabled === "masked"
                    ? h("span", { title: `${s.unit} is masked (deliberately disabled). Unmask it with: systemctl unmask ${s.unit}` }, badge("Masked", "bad"))
                    : h("span", { class: "row" }, h("span", { class: `dot ${s.active === "active" ? "ok" : s.active === "failed" ? "bad" : ""}` }),
                        s.active === "active" ? "Running" : s.active === "failed" ? "Failed" : "Stopped")),
                h("td", {}, s.installed ? switchIn(s.enabled === "enabled", on =>
                    act(() => NAS.serviceAction(s.unit, on ? "enable" : "disable"), `${s.label} ${on ? "enabled" : "disabled"}`, "services"),
                    S.admin === false || s.enabled === "masked" || s.enabled === "static") : null),
                showBindings ? h("td", {},
                    h("div", {}, s.installed ? bindingText(binding) : "—"),
                    binding?.installed && binding.supported ? btn("Configure", () => bindingModal(binding),
                        { disabled: S.admin !== true }) : null) : null,
                h("td", { class: "act" }, !s.installed ? (s.pkg ? btn(S.installing.has(s.pkg) ? "Installing…" : `Install ${s.pkg}`, () => installService(s),
                    { kind: "primary", ic: "download", disabled: S.admin === false || S.installing.size > 0 }) : null)
                    : s.enabled !== "masked" ? [
                    s.active === "active"
                        ? btn("Stop", () => confirmModal(`Stop ${s.label}`, `Stopping ${s.label} can disconnect clients. It will not change whether the service starts at boot.`, "Stop",
                            async () => { await NAS.serviceAction(s.unit, "stop"); await load("services") }), { disabled: S.admin === false })
                        : btn("Start", () => act(() => NAS.serviceAction(s.unit, "start"), `${s.label} started`, "services"), { disabled: S.admin === false }),
                    " ",
                    btn("Restart", () => confirmModal(`Restart ${s.label}`, `Restarting ${s.label} can disconnect clients.`, "Restart",
                        async () => { await NAS.serviceAction(s.unit, "restart"); await load("services") }), { disabled: S.admin === false || s.active !== "active" }),
                ] : null));
            }))));
}

const UNRESTRICTED_BINDING = "0.0.0.0/0 (all IPv4 interfaces)";

function interfaceBindingLabel(target) {
    return `${target.name} (${target.addresses.join(", ") || "no IP address"})`;
}

function bindingText(binding) {
    if (!binding) return "Unavailable";
    if (!binding.installed) return "—";
    if (!binding.supported) return "Not supported";
    if (binding.mode !== "restricted") return UNRESTRICTED_BINDING;
    return binding.entries.map(value => {
        const target = binding.targets.find(t => t.name === value || t.addresses.includes(value));
        return target ? (target.name === value ? interfaceBindingLabel(target) : `${target.name} (${value})`) : value;
    }).join(", ");
}

function bindingModal(b) {
    const single = b.spec.max === 1;
    const current = b.mode === "restricted" ? b.entries : [];
    const targets = b.targets.map(target => {
        const addresses = target.addresses;
        const value = b.spec.allowInterface ? target.name
            : addresses.find(address => current.includes(address)) || addresses.find(address => !address.includes(":")) || addresses[0];
        return { label: interfaceBindingLabel(target), value, hint: !b.spec.allowInterface && value ? `Binds to ${value}` : "" };
    });
    const values = new Set(targets.map(target => target.value));
    const existing = current.filter(value => !values.has(value))
        .map(value => ({ label: value, value, hint: "Existing binding" }));
    const selected = new Set(current);
    let restricted = b.mode === "restricted";
    const external = restricted && b.source !== "Storage Console";
    openModal({
        title: `${b.label} — Network binding`, saveLabel: "Apply binding", kind: "primary",
        render: () => {
            const preview = h("span", { "aria-live": "polite" });
            const updatePreview = () => {
                preview.textContent = restricted ? [...selected].join(", ") || "Select an interface"
                    : external ? "Existing external restriction remains" : UNRESTRICTED_BINDING;
            };
            const inputs = [];
            const choices = h("fieldset", { class: "binding-interface", disabled: !restricted },
                h("legend", {}, single ? "Choose one interface" : "Choose interfaces"),
                [...targets, ...existing].map(target => {
                    const input = h("input", { type: single ? "radio" : "checkbox", name: "binding-target",
                        checked: selected.has(target.value), disabled: !target.value, value: target.value,
                        onchange: event => {
                            if (single) selected.clear();
                            if (event.target.checked) selected.add(target.value);
                            else selected.delete(target.value);
                            if (single) inputs.forEach(other => { other.checked = selected.has(other.value) });
                            updatePreview();
                        },
                    });
                    inputs.push(input);
                    return h("label", { class: "binding-choice" }, input, target.label,
                        target.hint ? h("small", {}, target.hint) : null);
                }),
                b.targetError ? helpText(`Interface detection failed: ${b.targetError}`) : null,
                !targets.length && !b.targetError ? helpText("No interfaces detected.") : null);
            updatePreview();
            return h("div", { class: "binding-editor" },
                h("div", { class: "binding-summary" },
                    h("div", {}, h("strong", {}, "Current binding"), bindingText(b)),
                    h("div", {}, h("strong", {}, "Proposed binding"), preview)),
                h("label", { class: "binding-choice" }, h("input", { type: "checkbox", checked: restricted,
                    onchange: event => { restricted = event.target.checked; choices.disabled = !restricted; updatePreview(); },
                }), "Restrict to selected interfaces"),
                choices,
                external ? helpText(`This service has a restriction in ${b.source}. Clearing the checkbox only removes Storage Console settings.`) : null,
                h("div", { class: "binding-impact" }, b.spec.warning));
        },
        onSave: async () => {
            if (!restricted && external) throw new Error(`Remove the existing restriction in ${b.source} to allow all interfaces.`);
            const next = [...selected];
            if (restricted && b.mode === "restricted" && next.length === current.length &&
                current.every(value => selected.has(value))) return;
            if (restricted && (!next.length || next.length > b.spec.max))
                throw new Error(single ? "Choose one binding target." : `Choose between 1 and ${b.spec.max} targets.`);
            if (!restricted && b.mode === "all") return;
            await NAS.saveBinding(b.key, restricted ? "restricted" : "all", next.join("\n"));
            toast(`Network binding updated for ${b.label}`);
            await load("bindings", "services");
        },
    });
}

function bindingPanel(keys) {
    if (!S.bindings) return h("div", { class: "panel" }, errBanner("bindings") || loading());
    const list = keys ? S.bindings.filter(b => keys.includes(b.key)) : S.bindings;
    const rows = list.map(b => {
        const listener = bindingText(b);
        const source = !b.installed ? badge("Not installed", "bad")
            : !b.supported ? badge("Not supported", "bad")
                : h("span", { class: "muted" }, b.source || "default");
        const action = btn(b.mode === "restricted" ? "Edit" : "Configure", () => bindingModal(b),
            { disabled: S.admin !== true || !b.installed || !b.supported });
        return h("tr", {},
            h("td", {}, h("div", { class: "name" }, b.label), h("div", { class: "sub" }, b.note || "")),
            h("td", {}, listener),
            h("td", {}, source),
            h("td", { class: "act" }, action));
    });
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("shield"), "Network bindings",
            h("span", { class: "muted" }, " · local listeners, not client permissions")),
        h("div", { class: "panel-body" }, helpText(
            "Restrict where a service listens or advertises itself. Share permissions, NFS exports and passwords still decide which clients can access data.")),
        h("table", { class: "grid" },
            h("thead", {}, h("tr", {}, h("th", {}, "Service"), h("th", {}, "Listener"), h("th", {}, "Source"), h("th", {}))),
            h("tbody", {}, rows)));
}

function smbProtocolPanel() {
    const protocol = S.err.smbProtocol ? null : S.smbProtocol;
    return h("div", { class: "panel" },
        h("div", { class: "panel-title" }, icon("smb"), "SMB protocol"),
        h("div", { class: "panel-body" }, S.admin !== true ? helpText("Turn on administrative access to read Samba’s configured protocol range.")
            : [errBanner("smbProtocol"),
            protocol ? [
                h("p", {}, `Configured range: ${protocol.min} to ${protocol.max}`),
                h("p", {}, `Server signing: ${protocol.signing} · Server encryption: ${protocol.encryption} · Multichannel: ${protocol.multichannel}`),
                helpText("Clients negotiate the highest version they both support. The minimum applies to all SMB shares."),
                h("div", { class: "row" },
                btn("Configure SMB version", () => {
                    const form = { min: protocol.managed ? protocol.min : "" };
                    openModal({
                        title: "SMB protocol", saveLabel: "Apply", kind: "primary",
                        render: () => h("div", { class: "form" },
                            field("Minimum SMB version", selectIn(form, "min", NAS.SMB_PROTOCOLS),
                                helpText("The maximum stays as configured in Samba. Older clients may no longer connect.")),
                            h("p", { class: "help" }, "Applying a change restarts SMB if it is running and can disconnect clients.")),
                        onSave: async () => {
                            await NAS.saveSmbProtocol(form.min);
                            await load("smbProtocol");
                            toast("SMB protocol settings saved.");
                        },
                    });
                }, { disabled: S.admin !== true }),
                btn("Configure SMB signing", () => {
                    const form = { signing: protocol.signingManaged ? "mandatory" : "" };
                    openModal({
                        title: "SMB signing", saveLabel: "Apply", kind: "primary",
                        render: () => h("div", { class: "form" },
                            field("Server signing", selectIn(form, "signing", [
                                ["", "Use existing Samba configuration"], ["mandatory", "Require signing"],
                            ]), helpText("Requiring signing protects against tampering. Clients must support signing to connect.")),
                            helpText("Applying a change restarts SMB if it is running and can disconnect clients.")),
                        onSave: async () => {
                            await NAS.saveSmbSigning(form.signing);
                            await load("smbProtocol");
                            toast("SMB signing settings saved.");
                        },
                    });
                })),
            ] : S.err.smbProtocol ? btn("Retry", () => load("smbProtocol")) : loading()]));
}

PAGES.smb = () => {
    const shares = S.shares?.shares || [];
    return [
        pageHead("Win/Mac (SMB)", "Windows, macOS and Linux connect to shared folders over SMB."),
        adminBanner(),
        smbProtocolPanel(),
        bindingPanel(["samba", "avahi", "wsdd"]),
        serviceCard(["smbd.service", "nmbd.service", "avahi-daemon.service", "wsdd.service"]),
        h("div", { class: "panel" },
            h("div", { class: "panel-title" }, icon("info"), "How to connect"),
            h("div", { class: "panel-body" },
                h("p", {}, h("b", {}, "Windows: "), "File Explorer → address bar → ", h("code", {}, `\\\\${location.hostname}\\<folder>`)),
                h("p", {}, h("b", {}, "macOS: "), "Finder → Go → Connect to Server → ", h("code", {}, `smb://${location.hostname}/<folder>`)),
                h("p", { class: "muted" }, `${shares.length} shared folder${shares.length === 1 ? "" : "s"}. Users need an SMB password – set it under Users → Change password.`),
                btn("Manage shared folders", () => cockpit.location.go(["shares"]), { ic: "folder" }))),
    ];
};

PAGES.nfs = () => {
    const head = pageHead("NFS", "Exports for Linux/Unix clients. Edit a shared folder's NFS tab to change its clients.");
    const n = S.nfs;
    return [head, adminBanner(), errBanner("nfs"),
        bindingPanel(["nfs"]),
        nfsServerPanel(),
        n ? h("div", { class: "panel" },
            h("div", { class: "panel-title" }, icon("nfs"), "Exports managed here", h("span", { class: "muted" }, ` · ${n.file}${n.ganesha?.configured ? ` + ${n.ganesha.file}` : ""}`)),
            n.exports.length ? h("table", { class: "grid" },
                h("thead", {}, h("tr", {}, h("th", {}, "Path"), h("th", {}, "Shared folder"), h("th", {}, "Clients"), h("th", {}))),
                h("tbody", {}, n.exports.map(e => {
                    const share = S.shares?.shares.find(s => s.path.replace(/\/+$/, "") === e.path && s.source === "registry");
                    return h("tr", {},
                        h("td", { class: "mono" }, e.path),
                        h("td", {}, share ? share.name : h("span", { class: "muted" }, "—")),
                        h("td", {}, h("div", { class: "tags" }, e.rules.map(r => badge(`${r.host} · ${r.rw ? "RW" : "RO"}${r.squash === "no_root_squash" ? " · root" : ""}`, r.rw ? "info" : "")))),
                        h("td", { class: "act" },
                            share ? iconBtn("edit", "Edit", () => shareModal(share, "nfs")) : null,
                            iconBtn("trash", "Remove export", () => confirmModal("Remove NFS export", `Stop exporting ${e.path} over NFS?`, "Remove",
                                async () => { await NAS.saveNfs(n.exports.filter(x => x !== e)); toast("Export removed"); await load("nfs") }), "danger")));
                }))
            ) : h("div", { class: "empty" }, "No NFS exports yet. Open a shared folder and use its NFS tab.")) : null,
        n && n.ganeshaSystem?.length ? h("div", { class: "panel" },
            h("div", { class: "panel-title" }, `Other exports (${n.ganesha.conf}, read-only, NFS-Ganesha only)`),
            h("table", { class: "grid" }, h("tbody", {}, n.ganeshaSystem.map(e => h("tr", {},
                h("td", { class: "mono" }, e.path),
                h("td", {}, h("div", { class: "tags" }, e.rules.length ? e.rules.map(r => badge(`${r.host} · ${r.rw ? "RW" : "RO"}`)) : h("span", { class: "muted" }, "no client access")))))))) : null,
        n && n.system.length ? h("div", { class: "panel" },
            h("div", { class: "panel-title" }, "Other exports (/etc/exports, read-only, kernel NFS only)"),
            h("table", { class: "grid" }, h("tbody", {}, n.system.map(e => h("tr", {},
                h("td", { class: "mono" }, e.path),
                h("td", {}, h("div", { class: "tags" }, e.rules.map(r => badge(`${r.host} · ${r.rw ? "RW" : "RO"}`))))))))) : null,
    ];
};

PAGES.services = () => [
    pageHead("Service Status", "File-sharing services on this server."),
    adminBanner(),
    errBanner("bindings"),
    serviceCard(NAS_SERVICE_UNITS, true),
];
const NAS_SERVICE_UNITS = ["smbd.service", "nmbd.service", "nfs-server.service", "avahi-daemon.service", "wsdd.service"];
