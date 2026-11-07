/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Message } from "@vencord/discord-types";
import { Parser, useEffect, useState } from "@webpack/common";

import { parseMessageContent } from "../crypto/wire";
import { settings } from "../settings";
import { decryptedCache, onKeysChanged } from "./cache";
import { getDmPeerId, getMyUserId } from "./context";
import { decryptContent,type DecryptOutcome } from "./decrypt";

// Phase 2 renders decrypted text through the message accessory API: it appears under the message and
// needs no patch, so it cannot break on a Discord update. The raw ciphertext spoiler stays visible
// above it for now. Hiding it needs a targeted patch on the message content renderer (later phase).
//
// Message objects in Flux stores are never mutated; plaintext lives only in an in-memory LRU cache.

/** Marks Discrypt's own view of a message; the stylesheet in index.tsx hides the ciphertext next to it. */
export const VIEW_CLASS = "vc-discrypt-view";

const muted = { color: "var(--text-muted)", fontSize: "0.875rem" } as const;

function Badge({ verified }: { verified: boolean; }) {
    return (
        <span
            title={`Encrypted with Discrypt · ${verified ? "verified" : "unverified"}`}
            style={{ marginRight: 6, color: verified ? "var(--status-positive)" : "var(--status-warning)", cursor: "default" }}
        >
            🔒
        </span>
    );
}

export function DecryptedAccessory({ message }: { message: Message; }) {
    const [epoch, setEpoch] = useState(0);
    const [outcome, setOutcome] = useState<DecryptOutcome | null | undefined>(undefined);
    const { showRawCiphertext, showBadges } = settings.use(["showRawCiphertext", "showBadges"]);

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
            if (result?.ok) decryptedCache.set(cacheKey, { text: result.text, verified: result.verified });
            setOutcome(result);
        });
        return () => void (alive = false);
    }, [message.id, content, edited, epoch, isOurs]);

    if (!isOurs || outcome === null) return null;
    if (outcome === undefined) return <div className={VIEW_CLASS} style={muted}>🔒 Decrypting…</div>;
    if (!outcome.ok) return <div className={VIEW_CLASS} style={muted}>{outcome.label}</div>;

    let body: unknown = outcome.text;
    try {
        body = Parser.parse(outcome.text);
    } catch {
        // fall back to plain text if the parser fails
    }
    return (
        <div className={VIEW_CLASS}>
            {showBadges && <Badge verified={outcome.verified} />}
            {body as React.ReactNode}
            {edited && <span style={{ ...muted, fontSize: "0.625rem", marginLeft: 4 }}>(edited)</span>}
        </div>
    );
}
