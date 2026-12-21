/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Message } from "@vencord/discord-types";
import { Parser, SelectedChannelStore, useEffect, useState } from "@webpack/common";

import { parseMessageContent } from "../crypto/wire";
import { settings } from "../settings";
import { decryptedCache, onKeysChanged } from "./cache";
import { VIEW_CLASS } from "./constants";
import { getDmPeerId, getMyUserId } from "./context";
import { decryptContent,type DecryptOutcome } from "./decrypt";

// Decrypted text is rendered through the message accessory API: it appears under the message and
// needs no patch, so it cannot break on a Discord update. The original content (fallback line and
// ciphertext spoiler) is hidden by style.css only while this view is on screen, so if rendering fails
// the original message shows again.
//
// Message objects in Flux stores are never mutated; plaintext lives only in an in-memory LRU cache.

// Explicit colours and sizes: the accessory area does not inherit Discord's message text styling, which
// left decrypted text nearly invisible on dark themes. Discord renames its colour variables now and
// then, so each one has fallbacks.
const TEXT_COLOR = "var(--text-default, var(--text-normal, #dbdee1))";
const GREEN = "var(--text-positive, var(--status-positive, #23a55a))";
const MUTED_COLOR = "var(--text-muted, #949ba4)";

const muted = { color: MUTED_COLOR, fontSize: "0.875rem" } as const;
const body = (green: boolean) => ({ color: green ? GREEN : TEXT_COLOR, fontSize: "1rem", lineHeight: "1.375rem" }) as const;

function Badge({ verified, shared }: { verified: boolean; shared?: boolean; }) {
    // Shared channel secrets have no per-person verification, so they get their own colour and wording.
    const color = shared ? "var(--text-link, #00a8fc)" : verified ? "var(--status-positive, #23a55a)" : "var(--status-warning, #f0b232)";
    const label = shared ? "shared channel secret" : verified ? "verified" : "unverified";
    return (
        <span
            title={`Encrypted with Discrypt · ${label}`}
            style={{ marginRight: 6, color, cursor: "default" }}
        >
            🔒
        </span>
    );
}

/**
 * Render decrypted text with Discord's own markdown parser, called the way Vencord's other plugins
 * render message bodies (inline + message state). If the parser throws or returns nothing visible,
 * fall back to the plain text so decrypted content can never silently disappear.
 */
function renderMarkdown(text: string, message: Message): React.ReactNode {
    try {
        const parsed: unknown = Parser.parse(text, true, {
            channelId: message.channel_id,
            messageId: message.id,
            allowLinks: true,
            allowHeading: true,
            allowList: true,
            allowEmojiLinks: true,
            viewingChannelId: SelectedChannelStore.getChannelId()
        });
        const empty = parsed == null || parsed === "" || (Array.isArray(parsed) && parsed.length === 0);
        if (text !== "" && !empty) return parsed as React.ReactNode;
    } catch {
        // use the plain text below
    }
    return <span style={{ whiteSpace: "pre-wrap" }}>{text}</span>;
}

export function DecryptedAccessory({ message }: { message: Message; }) {
    const [epoch, setEpoch] = useState(0);
    const [outcome, setOutcome] = useState<DecryptOutcome | null | undefined>(undefined);
    const { showRawCiphertext, showBadges, greenText } = settings.use(["showRawCiphertext", "showBadges", "greenText"]);

    useEffect(() => onKeysChanged(() => setEpoch(n => n + 1)), []);

    const content: string = message.content ?? "";
    const edited = String(message.editedTimestamp ?? "");
    // Cheap synchronous check so ordinary messages never trigger any work.
    const isOurs = !showRawCiphertext && parseMessageContent(content) !== null;

    useEffect(() => {
        if (!isOurs) {
            setOutcome(null);
            return;
        }
        const cacheKey = `${message.id}:${edited}:${content.length}`;
        const hit = decryptedCache.get(cacheKey);
        if (hit) {
            setOutcome({ ok: true, ...hit });
            return;
        }

        let alive = true;
        const myUserId = getMyUserId();
        if (!myUserId) {
            setOutcome(null);
            return;
        }
        setOutcome(undefined);
        decryptContent({
            content,
            channelId: message.channel_id,
            authorId: message.author.id,
            myUserId,
            peerUserId: getDmPeerId(message.channel_id)
        }).then(result => {
            if (!alive) return;
            if (result?.ok) decryptedCache.set(cacheKey, { text: result.text, verified: result.verified, shared: result.shared });
            setOutcome(result);
        });
        return () => void (alive = false);
    }, [message.id, content, edited, epoch, isOurs]);

    if (!isOurs || outcome === null) return null;
    if (outcome === undefined) return <div className={VIEW_CLASS} style={muted}>🔒 Decrypting…</div>;
    if (!outcome.ok) return <div className={VIEW_CLASS} style={muted}>{outcome.label}</div>;

    return (
        <div className={VIEW_CLASS} style={body(greenText)}>
            {showBadges && <Badge verified={outcome.verified} shared={outcome.shared} />}
            {renderMarkdown(outcome.text, message)}
            {edited && <span style={{ ...muted, fontSize: "0.625rem", marginLeft: 4 }}>(edited)</span>}
        </div>
    );
}
