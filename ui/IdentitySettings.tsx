/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { confirmAction } from "@utils/discord";
import { useEffect, useState } from "@webpack/common";

import { fromBase64Url } from "../crypto/encoding";
import { computeFingerprint } from "../crypto/keys";
import { resetMyIdentity } from "../discord/actions";
import { onKeysChanged } from "../discord/cache";
import { getIdentity } from "../store/identity";
import { openExportDialog, startImport } from "./BackupDialogs";
import { reportError } from "./errors";

const mono = { fontFamily: "var(--font-code, monospace)", userSelect: "all", wordBreak: "break-all" } as const;

export function IdentitySettings() {
    const [, rerender] = useState(0);
    const [fingerprint, setFingerprint] = useState("");
    useEffect(() => onKeysChanged(() => rerender(n => n + 1)), []);

    let id: ReturnType<typeof getIdentity> | undefined;
    try {
        id = getIdentity();
    } catch {
        // not loaded yet
    }
    const publicKey = id?.current.publicKey;

    useEffect(() => {
        if (!publicKey) return;
        let alive = true;
        computeFingerprint(fromBase64Url(publicKey)).then(f => alive && setFingerprint(f)).catch(() => alive && setFingerprint(""));
        return () => void (alive = false);
    }, [publicKey]);

    const reset = () => confirmAction({
        title: "Reset your Discrypt identity?",
        subtitle: "You get a new key. Your old key is kept, so messages you already have stay readable. " +
            "Encryption is switched off in your chats until you turn it back on, and your contacts will see that your key changed " +
            "and have to verify you again. Export a backup first if you haven't.",
        confirmText: "Reset identity",
        onConfirm: () => resetMyIdentity().catch(reportError)
    });

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
            <Heading tag="h4">Identity</Heading>
            {!id
                ? <span style={{ color: "var(--text-muted, #949ba4)" }}>Not loaded yet.</span>
                : (
                    <>
                        <div>Key ID: <code style={mono}>{id.current.keyId}</code></div>
                        <div>Fingerprint: <code style={mono}>{fingerprint || "…"}</code></div>
                        <div style={{ color: "var(--text-muted, #949ba4)" }}>
                            {id.retired.length} retired key{id.retired.length === 1 ? "" : "s"} kept so old messages stay readable.
                        </div>
                    </>
                )}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Button onClick={() => openExportDialog(reportError)} disabled={!id}>Export backup</Button>
                <Button variant="secondary" onClick={() => void startImport(reportError)} disabled={!id}>Import backup</Button>
                <Button variant="dangerSecondary" onClick={reset} disabled={!id}>Reset identity</Button>
            </div>
        </div>
    );
}
