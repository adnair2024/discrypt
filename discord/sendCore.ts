/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Fail-closed send/edit decision logic. This file has NO Vencord/Discord imports so it can be
// unit tested in plain Node. It decides what to do with an outgoing message and defaults to
// CANCEL: the only way plaintext leaves is an explicit "pass" for a channel that is positively
// known not to be encrypting.

import { sealChannelMessage } from "../crypto/channel";
import { DiscryptError } from "../crypto/errors";
import { sealMessage } from "../crypto/message";
import { formatMessageContent, parseMessageContent } from "../crypto/wire";
import type { ChannelState } from "../store/channels";
import type { ChannelSecretsRecord } from "../store/secrets";

export type SendMode =
    | { mode: "off"; }
    | { mode: "encrypt"; }
    | { mode: "blocked"; reason: string; };

export function modeForState(state: ChannelState | undefined): SendMode {
    switch (state) {
        case "KEYED":
        case "VERIFIED":
            return { mode: "encrypt" };
        case "KEY_CHANGED":
            return { mode: "blocked", reason: "Their key changed. Review it before sending." };
        case "PENDING":
            return { mode: "blocked", reason: "Waiting for their key. Disable encryption to send in plain text." };
        case "OFF":
        case "OFFERED":
        case undefined:
            return { mode: "off" };
        default: {
            // Unknown state (e.g. from a newer version): do not guess.
            const _never: never = state;
            return { mode: "blocked", reason: `Unknown encryption state ${String(_never)}` };
        }
    }
}

/** Session for a 1:1 DM: a key shared with one verified-or-not peer. */
export interface DmSendSession {
    kind?: "dm";
    key: CryptoKey;
    myUserId: string;
    myKeyId: string;
    peerKeyId: string;
}

/** Session for a server channel: a key derived from the shared channel secret. */
export interface ChannelSendSession {
    kind: "channel";
    key: CryptoKey;
    myUserId: string;
    secretId: string;
}

export type SendSession = DmSendSession | ChannelSendSession;

/** Server channels: encrypt only when a secret is set AND encryption is turned on for the channel. */
export function modeForChannelSecrets(rec: Pick<ChannelSecretsRecord, "enabled" | "current" | "keys"> | undefined): SendMode {
    if (!rec || !rec.enabled) return { mode: "off" };
    if (!rec.keys.some(k => k.keyId === rec.current)) {
        // Enabled but the current secret is missing: never fall back to plaintext.
        return { mode: "blocked", reason: "This channel's secret is missing. Set a secret or turn encryption off." };
    }
    return { mode: "encrypt" };
}

export interface SendDeps {
    /** False if the stores failed to load. */
    isReady(): boolean;
    /** True for 1:1 DM channels. */
    isDm(channelId: string): boolean;
    /**
     * Used only when the stores did not load: may this (non-DM) channel be encrypting? Must return true
     * when that cannot be ruled out. If it throws, the send is cancelled.
     */
    mayBeEncrypting?(channelId: string): boolean;
    getMode(channelId: string): SendMode;
    getSession(channelId: string): Promise<SendSession>;
    fallbackText(): string;
    /** Max message length in characters (2000, or 4000 with Nitro). Defaults to 2000. */
    messageLimit?(): number;
    /** Escape prefix that sends a message unencrypted (e.g. "!plain "). Empty or absent disables it. */
    plainPrefix?(): string;
    /** Asked before the first unencrypted send. Resolves false to cancel the send. */
    confirmPlain?(): Promise<boolean>;
}

export type Decision =
    | { action: "pass"; }
    | { action: "replace"; content: string; }
    | { action: "cancel"; reason: string; };

const cancel = (reason: string): Decision => ({ action: "cancel", reason });

function failureReason(e: unknown): string {
    // Only our own length message is safe/useful to show verbatim.
    if (e instanceof DiscryptError && e.code === "TOO_LONG") {
        return `${e.message}. Split it or shorten it.`;
    }
    return "Encryption failed, so the message was not sent.";
}

const NOT_READY = "Discrypt did not load correctly. Reload Discord or disable the plugin.";

/** Stores not loaded: we cannot tell whether this channel is encrypted, so do not risk plaintext. */
function blockedWhenNotReady(deps: SendDeps, channelId: string): boolean {
    return deps.isDm(channelId) || (deps.mayBeEncrypting?.(channelId) ?? false);
}

/** Shared gate: returns a final decision, or the mode when we must go on and encrypt. */
function gate(deps: SendDeps, channelId: string): Decision | "encrypt" {
    if (!deps.isReady()) {
        return blockedWhenNotReady(deps, channelId) ? cancel(NOT_READY) : { action: "pass" };
    }
    const m = deps.getMode(channelId);
    if (m.mode === "off") return { action: "pass" };
    if (m.mode === "blocked") return cancel(m.reason);
    return "encrypt";
}

async function seal(deps: SendDeps, channelId: string, plaintext: string): Promise<Decision> {
    const session = await deps.getSession(channelId);
    const fallbackText = deps.fallbackText();
    const limit = deps.messageLimit?.();
    const blob = session.kind === "channel"
        ? await sealChannelMessage({
            key: session.key,
            plaintext,
            channelId,
            senderUserId: session.myUserId,
            secretId: session.secretId,
            fallbackText,
            limit
        })
        : await sealMessage({
            key: session.key,
            plaintext,
            channelId,
            senderUserId: session.myUserId,
            senderKeyId: session.myKeyId,
            recipientKeyId: session.peerKeyId,
            fallbackText,
            limit
        });
    return { action: "replace", content: formatMessageContent(fallbackText, blob) };
}

export interface OutgoingMessage {
    channelId: string;
    content: string;
    hasAttachments: boolean;
    hasStickers: boolean;
}

/** Decide what to do with a new outgoing message. Never throws; any failure is a cancel. */
export async function encryptOutgoing(deps: SendDeps, msg: OutgoingMessage): Promise<Decision> {
    try {
        const g = gate(deps, msg.channelId);
        if (g !== "encrypt") return g;

        // Explicit escape hatch: the user typed the plain prefix, so this one message goes out unencrypted.
        const prefix = deps.plainPrefix?.() ?? "";
        if (prefix && msg.content.startsWith(prefix)) {
            const rest = msg.content.slice(prefix.length);
            if (rest.trim() === "" && !msg.hasAttachments && !msg.hasStickers) {
                return cancel("Nothing to send after the plain-text prefix.");
            }
            if (!deps.confirmPlain || !await deps.confirmPlain()) {
                return cancel("Not sent. Remove the prefix to send it encrypted.");
            }
            return { action: "replace", content: rest };
        }

        // Attachments and stickers are not encrypted in v1, so they must not ride along unencrypted.
        if (msg.hasAttachments || msg.hasStickers) {
            return cancel("Attachments and stickers can't be sent encrypted yet. Remove them or disable encryption.");
        }
        return await seal(deps, msg.channelId, msg.content);
    } catch (e) {
        return cancel(failureReason(e));
    }
}

export interface OutgoingEdit {
    channelId: string;
    content: string;
    /** Current content of the message being edited; undefined if it could not be looked up. */
    originalContent: string | undefined;
}

/**
 * Decide what to do with an edit. Editing an encrypted message must stay encrypted; if we cannot
 * tell what is being edited in an encrypting channel, cancel.
 */
export async function encryptEdit(deps: SendDeps, edit: OutgoingEdit): Promise<Decision> {
    try {
        if (!deps.isReady()) {
            return blockedWhenNotReady(deps, edit.channelId) ? cancel(NOT_READY) : { action: "pass" };
        }
        const m = deps.getMode(edit.channelId);
        const originalWasEncrypted = edit.originalContent !== undefined && parseMessageContent(edit.originalContent) !== null;

        if (m.mode === "blocked") return cancel(m.reason);
        if (m.mode === "off") {
            return originalWasEncrypted
                ? cancel("This message was encrypted. Turn encryption back on to edit it.")
                : { action: "pass" };
        }
        // Encrypting channel.
        if (edit.originalContent === undefined) {
            return cancel("Couldn't load the message being edited, so the edit was not sent.");
        }
        const prefix = deps.plainPrefix?.() ?? "";
        const hasPrefix = prefix !== "" && edit.content.startsWith(prefix);
        if (!originalWasEncrypted) {
            // An old plain-text message in an encrypted chat stays plain. The prefix only means "send
            // this unencrypted", which it already is, so it is dropped instead of being posted as text.
            if (!hasPrefix) return { action: "pass" };
            const rest = edit.content.slice(prefix.length);
            return rest.trim() === "" ? cancel("Nothing left after the plain-text prefix.") : { action: "replace", content: rest };
        }
        if (hasPrefix) {
            // An encrypted message can never be edited into plain text. Encrypting the prefix along with
            // the text would only show it to the other person, so ask the user to remove it.
            return cancel("An encrypted message stays encrypted. Remove the plain-text prefix to edit it.");
        }
        return await seal(deps, edit.channelId, edit.content);
    } catch (e) {
        return cancel(failureReason(e));
    }
}
