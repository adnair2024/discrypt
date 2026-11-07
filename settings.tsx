/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { OptionType } from "@utils/types";
import { SelectedChannelStore, TextInput, useState } from "@webpack/common";

import { DEFAULT_FALLBACK_TEXT } from "./crypto/wire";
import { notifyKeysChanged } from "./discord/cache";
import { getDmPeerId } from "./discord/context";
import { setChannelState } from "./store/channels";
import { getIdentity } from "./store/identity";
import { setPeerKey } from "./store/peers";
import { ChannelsSettings } from "./ui/ChannelsSettings";
import { IdentitySettings } from "./ui/IdentitySettings";
import { PeersSettings } from "./ui/PeersSettings";

export const settings = definePluginSettings({
    fallbackText: {
        type: OptionType.STRING,
        description: "Line shown to people without Discrypt, above the hidden ciphertext",
        default: DEFAULT_FALLBACK_TEXT
    },
    plainPrefix: {
        type: OptionType.STRING,
        description: "Start a message with this to send it WITHOUT encryption (asks once). Leave empty to disable. Keep the trailing space.",
        default: "!plain "
    },
    plainConfirmed: {
        type: OptionType.BOOLEAN,
        description: "Whether the plain-text prefix warning was already confirmed",
        default: false,
        hidden: true
    },
    autoReplyHandshake: {
        type: OptionType.BOOLEAN,
        description: "Automatically reply with your key when someone offers to encrypt (sends a message without asking you first). Off by default.",
        default: false
    },
    showBadges: {
        type: OptionType.BOOLEAN,
        description: "Show a lock badge next to decrypted messages (green when verified, yellow when not)",
        default: true
    },
    greenText: {
        type: OptionType.BOOLEAN,
        description: "Show decrypted messages in green so they stand out from normal messages",
        default: true
    },
    safetyNumberStyle: {
        type: OptionType.SELECT,
        description: "How safety numbers are shown by default",
        options: [
            { label: "Digits", value: "digits", default: true },
            { label: "Emoji", value: "emoji" }
        ]
    },
    showRawCiphertext: {
        type: OptionType.BOOLEAN,
        description: "Show the raw ciphertext instead of decrypting (debugging)",
        default: false
    },
    debug: {
        type: OptionType.BOOLEAN,
        description: "Debug logging (never logs plaintext or key material)",
        default: false
    },
    identitySection: {
        type: OptionType.COMPONENT,
        component: () => <IdentitySettings />
    },
    peersSection: {
        type: OptionType.COMPONENT,
        component: () => <PeersSettings />
    },
    channelsSection: {
        type: OptionType.COMPONENT,
        component: () => <ChannelsSettings />
    },
    devMode: {
        type: OptionType.BOOLEAN,
        description: "Developer mode: manually paste a peer's public key (bypasses the handshake; for debugging)",
        default: false
    },
    devPanel: {
        type: OptionType.COMPONENT,
        component: () => <DevPanel />
    }
});

function DevPanel() {
    const { devMode } = settings.use(["devMode"]);
    const [peerKeyInput, setPeerKeyInput] = useState("");
    const [status, setStatus] = useState("");

    if (!devMode) return null;

    let mine: { keyId: string; publicKey: string; } | undefined;
    try {
        mine = getIdentity().current;
    } catch {
        // not loaded
    }

    const currentDm = () => {
        const channelId = SelectedChannelStore.getChannelId();
        const peerId = channelId ? getDmPeerId(channelId) : undefined;
        return channelId && peerId ? { channelId, peerId } : undefined;
    };

    const enable = async () => {
        const dm = currentDm();
        if (!dm) return setStatus("Open a 1:1 DM first, then come back here.");
        try {
            const { keyId, changed } = await setPeerKey(dm.peerId, peerKeyInput.trim());
            await setChannelState(dm.channelId, dm.peerId, "KEYED");
            notifyKeysChanged();
            setStatus(`Encrypting in this DM with peer key ${keyId}${changed ? "" : " (unchanged)"}.`);
        } catch {
            setStatus("That doesn't look like a valid public key.");
        }
    };

    const disable = async () => {
        const dm = currentDm();
        if (!dm) return setStatus("Open a 1:1 DM first.");
        await setChannelState(dm.channelId, dm.peerId, "OFF");
        notifyKeysChanged();
        setStatus("Encryption is off in this DM.");
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div>Your key id: <code>{mine?.keyId ?? "not loaded"}</code></div>
            <div>Your public key (send this to your peer):</div>
            <code style={{ userSelect: "all", wordBreak: "break-all" }}>{mine?.publicKey ?? ""}</code>
            <div>Peer's public key (for the DM currently open):</div>
            <TextInput value={peerKeyInput} onChange={setPeerKeyInput} placeholder="base64url public key" />
            <div style={{ display: "flex", gap: 8 }}>
                <Button onClick={enable}>Encrypt current DM</Button>
                <Button variant="secondary" onClick={disable}>Turn off</Button>
            </div>
            {status && <div>{status}</div>}
        </div>
    );
}
