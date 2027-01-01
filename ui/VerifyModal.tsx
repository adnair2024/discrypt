/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Paragraph } from "@components/Paragraph";
import { Modal, openModal } from "@webpack/common";

import { confirmVerified, removeVerification } from "../discord/actions";
import { getMyUserId } from "../discord/context";
import { canVerify } from "../discord/handshakeCore";
import { getChannelRecord } from "../store/channels";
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

function VerifyModal({ channelId, peerId, peerName, onError, ...modal }: Props) {
    const peer = getPeer(peerId)?.current;
    const myUserId = getMyUserId();
    const mine = getIdentity().current;
    const state = getChannelRecord(channelId)?.state;

    if (!peer || !myUserId) {
        return (
            <Modal {...modal} size="md" title="Verify safety number" actions={[{ text: "Close", variant: "secondary", onClick: modal.onClose }]}>
                <Paragraph>There is no key from {peerName} yet.</Paragraph>
            </Modal>
        );
    }

    // The key id we are SHOWING. If their key changes while this is open, verifying fails instead of
    // marking a key the user never compared.
    const shownKeyId = peer.keyId;
    const { verified } = peer;
    const canAct = canVerify(state);

    return (
        <Modal
            {...modal}
            size="md"
            title={verified ? `Verified with ${peerName}` : `Verify ${peerName}`}
            subtitle="Safety number"
            actions={!canAct && !verified
                ? [{ text: "Close", variant: "secondary", onClick: modal.onClose }]
                : verified
                ? [
                    {
                        text: "Remove verification", variant: "critical-primary",
                        onClick: () => void removeVerification(channelId).then(modal.onClose).catch(onError)
                    },
                    { text: "Close", variant: "secondary", onClick: modal.onClose }
                ]
                : [
                    {
                        text: "They match — mark as verified", variant: "primary",
                        onClick: () => void confirmVerified(channelId, shownKeyId).then(modal.onClose).catch(onError)
                    },
                    { text: "Close", variant: "secondary", onClick: modal.onClose }
                ]}
        >
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <Paragraph>
                    {verified
                        ? `You confirmed this number with ${peerName}. If their key ever changes you'll be warned.`
                        : !canAct
                        ? `Turn encryption on in your DM with ${peerName} to verify this number. You can still compare it now.`
                        : `To be sure nobody is in the middle, compare this number with the one ${peerName} sees. ` +
                        "Do it somewhere other than this chat: a voice call or in person. If every part is identical, they match."}
                </Paragraph>
                <SafetyNumberView
                    me={{ userId: myUserId, publicKey: mine.publicKey }}
                    peer={{ userId: peerId, publicKey: peer.publicKey }}
                />
                <Paragraph style={{ color: "var(--text-muted, #949ba4)", fontSize: "0.8rem" }}>
                    Your key {mine.keyId} · their key {peer.keyId}
                </Paragraph>
            </div>
        </Modal>
    );
}

export function openVerifyModal(channelId: string, peerId: string, peerName: string, onError: (e: unknown) => void) {
    return openModal(props => (
        <VerifyModal {...props} channelId={channelId} peerId={peerId} peerName={peerName} onError={onError} />
    ));
}
