/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { confirmAction } from "@utils/discord";
import { ChannelStore, showToast, useEffect, UserStore, useState } from "@webpack/common";

import { forgetPeer } from "../discord/actions";
import { onKeysChanged } from "../discord/cache";
import { getAllPeers } from "../store/peers";
import { reportError } from "./errors";
import { openVerifyModal } from "./VerifyModal";

function nameOf(userId: string): string {
    const u = UserStore.getUser(userId);
    return u?.globalName ?? u?.username ?? `User ${userId}`;
}

export function PeersSettings() {
    const [, rerender] = useState(0);
    useEffect(() => onKeysChanged(() => rerender(n => n + 1)), []);

    const peers = Object.entries(getAllPeers());

    const showNumber = (userId: string) => {
        const channelId = ChannelStore.getDMFromUserId(userId);
        if (!channelId) return showToast({ text: "Discrypt: open a DM with them first.", variant: "default" });
        openVerifyModal(channelId, userId, nameOf(userId), reportError);
    };

    const forget = (userId: string) => confirmAction({
        title: `Forget ${nameOf(userId)}?`,
        subtitle: "Their saved keys are deleted and encryption is switched off in your DM with them. " +
            "You won't be able to read their encrypted messages until you receive their key again.",
        confirmText: "Forget",
        onConfirm: () => forgetPeer(userId).catch(reportError)
    });

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 16 }}>
            <Heading tag="h4">Peers</Heading>
            {peers.length === 0 && <span style={{ color: "var(--text-muted, #949ba4)" }}>No one yet. Turn on encryption in a DM to exchange keys.</span>}
            {peers.map(([userId, rec]) => (
                <div key={userId} style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                    <div style={{ flex: "1 1 200px" }}>
                        <div>{nameOf(userId)}</div>
                        <div style={{ color: "var(--text-muted, #949ba4)", fontSize: "0.8rem" }}>
                            Key {rec.current.keyId} ·{" "}
                            <span style={{ color: rec.current.verified ? "var(--status-positive, #23a55a)" : "var(--status-warning, #f0b232)" }}>
                                {rec.current.verified ? "verified" : "not verified"}
                            </span>
                            {rec.previous.length > 0 && ` · ${rec.previous.length} earlier key${rec.previous.length === 1 ? "" : "s"}`}
                        </div>
                    </div>
                    <Button size="small" onClick={() => showNumber(userId)}>Safety number</Button>
                    <Button size="small" variant="dangerSecondary" onClick={() => forget(userId)}>Forget</Button>
                </div>
            ))}
        </div>
    );
}
