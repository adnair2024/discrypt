/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ChatBarButton, type ChatBarButtonFactory } from "@api/ChatButtons";
import type { IconComponent } from "@utils/types";
import { ContextMenuApi, Menu, showToast, useEffect, UserStore, useState } from "@webpack/common";

import { disableEncryption, enableEncryption, resendKey } from "../discord/actions";
import { onKeysChanged } from "../discord/cache";
import { getDmPeerId } from "../discord/context";
import { type ChannelState,getChannelRecord } from "../store/channels";
import { openKeyChangedReview } from "./KeyChangedModal";
import { openOfferDialog } from "./OfferDialog";
import { openVerifyModal } from "./VerifyModal";

// Colours come from Discord's own CSS variables so themes keep working.
const COLORS: Record<ChannelState, string> = {
    OFF: "var(--interactive-normal)",
    PENDING: "var(--interactive-normal)",
    OFFERED: "var(--text-link)",
    KEYED: "var(--status-warning)",
    VERIFIED: "var(--status-positive)",
    KEY_CHANGED: "var(--status-danger)"
};

function tooltipFor(state: ChannelState, peer: string): string {
    switch (state) {
        case "OFF": return "Encryption off";
        case "PENDING": return `Waiting for ${peer}'s key`;
        case "OFFERED": return `${peer} sent a key`;
        case "KEYED": return "Encrypted — not verified";
        case "VERIFIED": return "Encrypted — verified";
        case "KEY_CHANGED": return "Key changed — review";
    }
}

interface LockIconProps {
    state?: ChannelState;
    className?: string;
    width?: number | string;
    height?: number | string;
}

/** Padlock drawn from primitives so it scales and follows `currentColor`. */
export const LockIcon: IconComponent = ({ state = "OFF", className, width = 20, height = 20 }: LockIconProps) => {
    const open = state === "OFF" || state === "PENDING";
    const color = COLORS[state];
    return (
        <svg className={className} width={width} height={height} viewBox="0 0 24 24" aria-hidden="true" style={{ color }}>
            <rect x="4" y="10" width="16" height="11" rx="2.5" fill="currentColor" />
            <path
                d={open ? "M8 10V7a4 4 0 0 1 7.5-1.9" : "M8 10V7a4 4 0 0 1 8 0v3"}
                fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
            />
            {state === "PENDING" && (
                <g fill="currentColor">
                    <circle cx="8" cy="15.5" r="1.3" fill="var(--background-primary, #313338)" />
                    <circle cx="12" cy="15.5" r="1.3" fill="var(--background-primary, #313338)" />
                    <circle cx="16" cy="15.5" r="1.3" fill="var(--background-primary, #313338)" />
                </g>
            )}
            {state === "OFFERED" && <circle cx="19" cy="5" r="3.5" fill="var(--status-danger, #f23f43)" />}
            {state === "KEY_CHANGED" && (
                <g>
                    <circle cx="19" cy="5" r="4" fill="currentColor" />
                    <text x="19" y="8" fontSize="8" fontWeight="700" textAnchor="middle" fill="#fff">!</text>
                </g>
            )}
        </svg>
    );
};

function reportError(e: unknown) {
    const message = e instanceof Error ? e.message : "Something went wrong";
    showToast({ text: `Discrypt: ${message}`, variant: "critical" });
}

function openMenu(e: React.MouseEvent, items: Array<{ id: string; label: string; action: () => void; danger?: boolean; }>) {
    ContextMenuApi.openContextMenu(e, () => (
        <Menu.Menu navId="discrypt-lock" onClose={ContextMenuApi.closeContextMenu} aria-label="Discrypt">
            {items.map(i => (
                <Menu.MenuItem key={i.id} id={i.id} label={i.label} action={i.action} color={i.danger ? "danger" : undefined} />
            ))}
        </Menu.Menu>
    ));
}

export const LockButton: ChatBarButtonFactory = ({ channel, isMainChat }) => {
    // Re-render whenever keys or channel state change.
    const [, rerender] = useState(0);
    useEffect(() => onKeysChanged(() => rerender(n => n + 1)), []);

    if (!isMainChat) return null;
    const peerId = getDmPeerId(channel.id);
    if (!peerId) return null; // only 1:1 DMs

    const state: ChannelState = getChannelRecord(channel.id)?.state ?? "OFF";
    const peerUser = UserStore.getUser(peerId);
    const peerName = peerUser?.globalName ?? peerUser?.username ?? "your contact";

    const run = (fn: () => Promise<void>) => fn().catch(reportError);
    const turnOff = { id: "discrypt-off", label: "Turn off encryption", danger: true, action: () => run(() => disableEncryption(channel.id)) };
    const resend = { id: "discrypt-resend", label: "Re-send my key", action: () => run(() => resendKey(channel.id)) };

    const onClick = (e: React.MouseEvent) => {
        switch (state) {
            case "OFF":
                return void run(() => enableEncryption(channel.id));
            case "OFFERED":
                return void openOfferDialog(channel.id, peerId, peerName, reportError);
            case "KEY_CHANGED":
                return void openKeyChangedReview(channel.id, peerId, peerName, reportError);
            case "KEYED":
                return void openVerifyModal(channel.id, peerId, peerName, reportError);
            case "VERIFIED":
                return openMenu(e, [
                    { id: "discrypt-show", label: "Show safety number", action: () => void openVerifyModal(channel.id, peerId, peerName, reportError) },
                    resend,
                    turnOff
                ]);
            case "PENDING":
                return openMenu(e, [resend, turnOff]);
        }
    };

    return (
        <ChatBarButton tooltip={tooltipFor(state, peerName)} onClick={onClick}>
            <LockIcon state={state} />
        </ChatBarButton>
    );
};
