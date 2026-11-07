/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ChatBarButton } from "@api/ChatButtons";
import { copyWithToast } from "@utils/discord";
import { ChannelStore, useEffect, useState } from "@webpack/common";

import { disableChannelEncryption, enableChannelEncryption } from "../discord/actions";
import { onKeysChanged } from "../discord/cache";
import { currentChannelKey, getChannelSecrets } from "../store/secrets";
import { openChannelSecretDialog } from "./ChannelSecretDialog";
import { reportError } from "./errors";
import { LockIcon } from "./LockIcon";
import { openMenu } from "./menu";

/** Lock button for server channels, which use one shared secret instead of a key exchange. */
export function ChannelLockButton({ channelId }: { channelId: string; }) {
    const [, rerender] = useState(0);
    useEffect(() => onKeysChanged(() => rerender(n => n + 1)), []);

    const rec = getChannelSecrets(channelId);
    const on = !!rec?.enabled;
    const hasSecrets = !!rec && rec.keys.length > 0;
    const name = ChannelStore.getChannel(channelId)?.name ?? "this channel";

    const run = (fn: () => Promise<void>) => fn().catch(reportError);
    const copySecret = {
        id: "discrypt-copy-secret",
        label: "Copy secret",
        action: () => {
            const cur = currentChannelKey(channelId);
            if (cur) void copyWithToast(cur.secret, "Secret copied. Share it only privately, never in this channel.");
        }
    };
    const change = { id: "discrypt-change-secret", label: "Change secret…", action: () => void openChannelSecretDialog(channelId, name, true, reportError) };

    const onClick = (e: React.MouseEvent) => {
        if (!hasSecrets) return void openChannelSecretDialog(channelId, name, false, reportError);
        if (on) {
            return openMenu(e, [
                copySecret,
                change,
                { id: "discrypt-off", label: "Turn off encryption", danger: true, action: () => run(() => disableChannelEncryption(channelId)) }
            ]);
        }
        return openMenu(e, [
            { id: "discrypt-on", label: "Turn on encryption", action: () => run(() => enableChannelEncryption(channelId)) },
            copySecret,
            change
        ]);
    };

    const tooltip = on
        ? "Encrypted with a shared secret: anyone with the secret can read this"
        : hasSecrets ? "Encryption off. Click to turn it on" : "Encrypt this channel with a shared secret";

    return (
        <ChatBarButton tooltip={tooltip} onClick={onClick}>
            <LockIcon state={on ? "KEYED" : "OFF"} shared={on} />
        </ChatBarButton>
    );
}
