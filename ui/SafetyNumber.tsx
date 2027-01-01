/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { useEffect, useState } from "@webpack/common";

import { fromBase64Url } from "../crypto/encoding";
import { computeSafetyNumber, type SafetyNumber } from "../crypto/safetyNumber";
import { settings } from "../settings";

export interface SafetyNumberParty {
    userId: string;
    /** base64url raw public key */
    publicKey: string;
}

/**
 * Safety number for the pair (me, peer), as digits or emoji. Both sides compute the same value.
 * The style toggle only changes this view; the default comes from the safetyNumberStyle setting.
 */
export function SafetyNumberView({ me, peer }: { me: SafetyNumberParty; peer: SafetyNumberParty; }) {
    const [sn, setSn] = useState<SafetyNumber | null>(null);
    const [style, setStyle] = useState<"digits" | "emoji">(settings.store.safetyNumberStyle === "emoji" ? "emoji" : "digits");

    useEffect(() => {
        let alive = true;
        setSn(null);
        computeSafetyNumber(
            { userId: me.userId, publicKey: fromBase64Url(me.publicKey) },
            { userId: peer.userId, publicKey: fromBase64Url(peer.publicKey) }
        ).then(r => alive && setSn(r)).catch(() => alive && setSn(null));
        return () => void (alive = false);
    }, [me.userId, me.publicKey, peer.userId, peer.publicKey]);

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start" }}>
            <div
                style={{
                    userSelect: "all",
                    background: "var(--background-secondary, rgba(0,0,0,0.2))",
                    borderRadius: 8,
                    padding: "12px 16px",
                    minWidth: 260
                }}
                aria-label="Safety number"
            >
                {!sn && <span style={{ color: "var(--text-muted, #949ba4)" }}>Calculating…</span>}
                {sn && style === "digits" && (
                    <div style={{
                        fontFamily: "var(--font-code, monospace)", fontSize: "1.4rem", letterSpacing: 2,
                        display: "grid", gridTemplateColumns: "repeat(3, auto)", gap: "6px 18px"
                    }}>
                        {sn.groups.map((g, i) => <span key={i}>{g}</span>)}
                    </div>
                )}
                {sn && style === "emoji" && (
                    <div style={{ fontSize: "2rem", display: "grid", gridTemplateColumns: "repeat(4, auto)", gap: "4px 14px" }}>
                        {sn.emoji.map((e, i) => <span key={i}>{e}</span>)}
                    </div>
                )}
            </div>
            <Button variant="link" size="small" onClick={() => setStyle(s => (s === "digits" ? "emoji" : "digits"))}>
                {style === "digits" ? "Show as emoji (easier over a call)" : "Show as digits"}
            </Button>
        </div>
    );
}
