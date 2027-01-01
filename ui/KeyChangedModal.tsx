/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Paragraph } from "@components/Paragraph";
import { Modal, openModal } from "@webpack/common";

import { acceptKeyChangeAndVerify, acknowledgeKeyChange } from "../discord/actions";
import { getMyUserId } from "../discord/context";
import { getIdentity } from "../store/identity";
import { getPeer } from "../store/peers";
import { SafetyNumberView } from "./SafetyNumber";

interface Props {
    channelId: string;
    peerId: string;
    peerName: string;
    onError: (e: unknown) => void;
    transitionState: number;
    onClose(): void;
}

function KeyChangedModal({ channelId, peerId, peerName, onError, ...modal }: Props) {
    const peer = getPeer(peerId);
    const myUserId = getMyUserId();
    const mine = getIdentity().current;
    const previous = peer?.previous[0];

    return (
        <Modal
            {...modal}
            size="md"
            title={`${peerName}'s encryption key changed`}
            subtitle="Sending is paused until you review this"
            notice={{
                type: "critical",
                message: "This can happen when they reinstall Discord or reset Discrypt. It can also mean someone is intercepting this chat."
            }}
            actions={[
                {
                    text: "Numbers match — accept and verify", variant: "primary",
                    onClick: () => void acceptKeyChangeAndVerify(channelId).then(modal.onClose).catch(onError)
                },
                {
                    text: "Accept without verifying", variant: "critical-primary",
                    onClick: () => void acknowledgeKeyChange(channelId).then(modal.onClose).catch(onError)
                },
                { text: "Keep blocked", variant: "secondary", onClick: modal.onClose }
            ]}
        >
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <Paragraph>
                    Don't trust the new key until you've checked it with {peerName} another way, such as a voice call.
                    Compare the new safety number below with the one they see.
                    {previous?.wasVerified && " You had verified their previous key, so this matters even more."}
                </Paragraph>
                {peer && myUserId && (
                    <SafetyNumberView
                        me={{ userId: myUserId, publicKey: mine.publicKey }}
                        peer={{ userId: peerId, publicKey: peer.current.publicKey }}
                    />
                )}
                <Paragraph style={{ color: "var(--text-muted, #949ba4)", fontSize: "0.8rem" }}>
                    {previous ? `Previous key ${previous.keyId} · ` : ""}New key {peer?.current.keyId ?? "unknown"}.
                    Messages you already have still decrypt with the previous key.
                </Paragraph>
            </div>
        </Modal>
    );
}

export function openKeyChangedReview(channelId: string, peerId: string, peerName: string, onError: (e: unknown) => void) {
    return openModal(props => (
        <KeyChangedModal {...props} channelId={channelId} peerId={peerId} peerName={peerName} onError={onError} />
    ));
}
