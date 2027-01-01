/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { confirmAction, copyWithToast } from "@utils/discord";
import { ChannelStore, GuildStore, useEffect, useState } from "@webpack/common";

import { forgetChannelSecrets } from "../discord/actions";
import { onKeysChanged } from "../discord/cache";
import { getAllChannelSecrets } from "../store/secrets";
import { reportError } from "./errors";

function describe(channelId: string): string {
    const channel = ChannelStore.getChannel(channelId);
    if (!channel) return `Channel ${channelId}`;
    const guild = channel.guild_id ? GuildStore.getGuild(channel.guild_id)?.name : undefined;
    return `#${channel.name}${guild ? ` in ${guild}` : ""}`;
}

export function ChannelsSettings() {
    const [, rerender] = useState(0);
    useEffect(() => onKeysChanged(() => rerender(n => n + 1)), []);

    const entries = Object.entries(getAllChannelSecrets());

    const forget = (channelId: string) => confirmAction({
        title: `Forget the secret for ${describe(channelId)}?`,
        subtitle: "The secret is deleted from this device and encryption is turned off there. You won't be able to read its encrypted messages until you enter the secret again.",
        confirmText: "Forget",
        onConfirm: () => forgetChannelSecrets(channelId).catch(reportError)
    });

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 16 }}>
            <Heading tag="h4">Channel secrets</Heading>
            {entries.length === 0 && <span style={{ color: "var(--text-muted, #949ba4)" }}>None yet. Click the lock in a server channel to encrypt it with a shared secret.</span>}
            {entries.map(([channelId, rec]) => {
                const cur = rec.keys.find(k => k.keyId === rec.current);
                return (
                    <div key={channelId} style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                        <div style={{ flex: "1 1 220px" }}>
                            <div>{describe(channelId)}</div>
                            <div style={{ color: "var(--text-muted, #949ba4)", fontSize: "0.8rem" }}>
                                {rec.enabled ? "Encrypting" : "Off"} · {rec.keys.length} secret{rec.keys.length === 1 ? "" : "s"}
                            </div>
                        </div>
                        {cur && <Button size="small" onClick={() => void copyWithToast(cur.secret, "Secret copied. Share it only privately.")}>Copy secret</Button>}
                        <Button size="small" variant="dangerSecondary" onClick={() => forget(channelId)}>Forget</Button>
                    </div>
                );
            })}
        </div>
    );
}
