/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { copyWithToast } from "@utils/discord";
import { Modal, openModal, TextInput, useState } from "@webpack/common";

import { checkSecretStrength, generateChannelSecret } from "../crypto/channel";
import { setChannelSecret } from "../discord/actions";

interface Props {
    channelId: string;
    channelName: string;
    /** True when the channel already has a secret and the user is changing it. */
    changing: boolean;
    onError: (e: unknown) => void;
    transitionState: number;
    onClose(): void;
}

const column = { display: "flex", flexDirection: "column", gap: 10 } as const;
const muted = { color: "var(--text-muted, #949ba4)", fontSize: "0.85rem" } as const;

function SecretModal({ channelId, channelName, changing, onError, ...modal }: Props) {
    const [mode, setMode] = useState<"create" | "join">("create");
    const [generated] = useState(() => generateChannelSecret());
    const [typed, setTyped] = useState("");
    const [busy, setBusy] = useState(false);

    const secret = mode === "create" ? generated : typed;
    const check = checkSecretStrength(secret);
    const valid = secret.trim() !== "" && check.ok;

    const run = async () => {
        setBusy(true);
        try {
            await setChannelSecret(channelId, secret);
            modal.onClose();
        } catch (e) {
            setBusy(false);
            onError(e);
        }
    };

    return (
        <Modal
            {...modal}
            size="md"
            title={changing ? `Change the secret for #${channelName}` : `Encrypt #${channelName}`}
            subtitle="Everyone who has the same secret can read this channel's encrypted messages"
            actions={[
                { text: busy ? "Setting up…" : "Turn on encryption", variant: "primary", disabled: !valid || busy, onClick: run },
                { text: "Cancel", variant: "secondary", onClick: modal.onClose }
            ]}
        >
            <div style={column}>
                <div style={{ display: "flex", gap: 8 }}>
                    <Button size="small" variant={mode === "create" ? "primary" : "secondary"} onClick={() => setMode("create")}>Create a secret</Button>
                    <Button size="small" variant={mode === "join" ? "primary" : "secondary"} onClick={() => setMode("join")}>I was given a secret</Button>
                </div>

                {mode === "create"
                    ? (
                        <>
                            <Paragraph>Here is a new random secret. Copy it and share it <b>privately</b> with the people who should read this channel, for example in an encrypted Discrypt DM.</Paragraph>
                            <code style={{ userSelect: "all", fontSize: "1.05rem", background: "var(--background-secondary, rgba(0,0,0,0.2))", borderRadius: 6, padding: "10px 12px", wordBreak: "break-all" }}>
                                {generated}
                            </code>
                            <div>
                                <Button size="small" variant="secondary" onClick={() => void copyWithToast(generated, "Secret copied")}>Copy secret</Button>
                            </div>
                        </>
                    )
                    : (
                        <>
                            <Paragraph>Enter the secret you were given. Capitals and dashes don't matter for generated secrets.</Paragraph>
                            <TextInput type="password" value={typed} onChange={setTyped} placeholder="Channel secret" />
                            {typed && !check.ok && <span style={{ color: "var(--status-danger, #f23f43)", fontSize: "0.85rem" }}>{check.reason}</span>}
                        </>
                    )}

                <div style={muted}>
                    <div>• Anyone with the secret can read everything encrypted with it, including past messages. Anyone in the server can see the encrypted text and try to guess a weak secret.</div>
                    <div>• Never post the secret in this channel.</div>
                    <div>• People without Discrypt see only a line saying the message is encrypted.</div>
                    <div>• <code>@mentions</code> inside encrypted messages don't notify anyone, and bots and moderators can't read them.</div>
                    <div>• To stop someone reading new messages, set a new secret. They can still read what they already have.</div>
                </div>
            </div>
        </Modal>
    );
}

export function openChannelSecretDialog(channelId: string, channelName: string, changing: boolean, onError: (e: unknown) => void) {
    return openModal(props => (
        <SecretModal {...props} channelId={channelId} channelName={channelName} changing={changing} onError={onError} />
    ));
}
