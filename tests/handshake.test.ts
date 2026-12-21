/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { fromBase64Url } from "../crypto/encoding";
import { generateIdentity } from "../crypto/keys";
import { encodeAnnouncement, formatAnnouncementContent, formatMessageContent } from "../crypto/wire";
import {
    type AnnouncementInput, findNewestAnnouncement, offerReplacesVerifiedKey, onPeerAnnouncement, parseAnnouncement,
type ParsedAnnouncement, type ScannedMessage, stateOnAccept, stateOnEnable
} from "../discord/handshakeCore";
import type { ChannelState } from "../store/channels";

const ME = "111111111111111111";
const PEER = "222222222222222222";
const STRANGER = "999999999999999999";

async function announcementFrom(authorId: string, ts: number, id: string, isReply = false) {
    const key = await generateIdentity();
    const content = formatAnnouncementContent(encodeAnnouncement({ publicKey: fromBase64Url(key.publicKey), isReply }));
    const msg: ScannedMessage = { id, authorId, content, timestamp: ts };
    return { key, msg };
}

function ann(keyId: string, ts: number): ParsedAnnouncement {
    return { publicKey: "unused", keyId, isReply: false, timestamp: ts, messageId: String(ts) };
}

test("parseAnnouncement: valid, reply flag, and everything malformed is null", async () => {
    const { key, msg } = await announcementFrom(PEER, 100, "1");
    const a = await parseAnnouncement(msg);
    assert.ok(a);
    assert.equal(a.keyId, key.keyId);
    assert.equal(a.publicKey, key.publicKey);
    assert.equal(a.isReply, false);
    assert.equal((await parseAnnouncement((await announcementFrom(PEER, 100, "2", true)).msg))?.isReply, true);

    for (const content of [
        "hello", "", "||DCK1:AAAA||", "||DCK1:!!!||",
        "```\n" + msg.content + "\n```", // inside a code block
        formatMessageContent("x", new Uint8Array(60)) // a message blob is not an announcement
    ]) {
        assert.equal(await parseAnnouncement({ ...msg, content }), null, content);
    }
});

test("parseAnnouncement: unknown version is ignored, not parsed", async () => {
    const bytes = encodeAnnouncement({ publicKey: new Uint8Array(32).fill(7), isReply: false });
    bytes[0] = 2;
    const content = formatAnnouncementContent(bytes);
    assert.equal(await parseAnnouncement({ id: "1", authorId: PEER, content, timestamp: 1 }), null);
});

test("findNewestAnnouncement: only the peer's, newest wins, ours and strangers' are ignored", async () => {
    const old = await announcementFrom(PEER, 100, "10");
    const newest = await announcementFrom(PEER, 300, "30");
    const mine = await announcementFrom(ME, 500, "50");
    const stranger = await announcementFrom(STRANGER, 600, "60");
    const found = await findNewestAnnouncement([old.msg, mine.msg, newest.msg, stranger.msg], PEER);
    assert.equal(found?.keyId, newest.key.keyId);
    assert.equal(found?.messageId, "30");
});

test("findNewestAnnouncement: newest by timestamp even if listed out of order; ties break on message id", async () => {
    const a = await announcementFrom(PEER, 200, "5");
    const b = await announcementFrom(PEER, 200, "9");
    assert.equal((await findNewestAnnouncement([b.msg, a.msg], PEER))?.messageId, "9");
    assert.equal((await findNewestAnnouncement([a.msg, b.msg], PEER))?.messageId, "9");
});

test("findNewestAnnouncement: nothing valid gives null (garbage never throws)", async () => {
    const junk: ScannedMessage[] = [
        { id: "1", authorId: PEER, content: "hi", timestamp: 1 },
        { id: "2", authorId: PEER, content: "||DCK1:xx||", timestamp: 2 }
    ];
    assert.equal(await findNewestAnnouncement(junk, PEER), null);
    assert.equal(await findNewestAnnouncement([], PEER), null);
    // a valid announcement from us only
    assert.equal(await findNewestAnnouncement([(await announcementFrom(ME, 5, "3")).msg], PEER), null);
});

function t(input: Partial<AnnouncementInput> & { announcement: ParsedAnnouncement; }) {
    return onPeerAnnouncement({ state: undefined, lastAnnouncementTs: undefined, peer: undefined, ...input });
}

test("transition: first announcement while off becomes an OFFER (a prompt), storing the key", () => {
    for (const state of [undefined, "OFF", "OFFERED"] as const) {
        assert.deepEqual(t({ state, announcement: ann("K1", 10) }), { handle: true, state: "OFFERED", storeKey: true });
    }
});

test("transition: PENDING + peer key becomes KEYED; VERIFIED if that same key was verified before", () => {
    assert.deepEqual(t({ state: "PENDING", announcement: ann("K1", 10) }), { handle: true, state: "KEYED", storeKey: true });
    assert.deepEqual(
        t({ state: "PENDING", peer: { keyId: "K1", verified: true }, announcement: ann("K1", 10) }),
        { handle: true, state: "VERIFIED", storeKey: false }
    );
    // a different key than the verified one must not inherit verification
    assert.deepEqual(
        t({ state: "PENDING", peer: { keyId: "K1", verified: true }, announcement: ann("K2", 10) }),
        { handle: true, state: "KEYED", storeKey: true }
    );
});

test("transition: same key while keyed or verified changes nothing", () => {
    for (const state of ["KEYED", "VERIFIED"] as const) {
        assert.deepEqual(
            t({ state, peer: { keyId: "K1", verified: state === "VERIFIED" }, announcement: ann("K1", 10) }),
            { handle: true, state, storeKey: false }
        );
    }
});

test("transition: a DIFFERENT key while keyed or verified becomes KEY_CHANGED", () => {
    for (const state of ["KEYED", "VERIFIED"] as const) {
        assert.deepEqual(
            t({ state, peer: { keyId: "K1", verified: state === "VERIFIED" }, announcement: ann("K2", 10) }),
            { handle: true, state: "KEY_CHANGED", storeKey: true }
        );
    }
});

test("transition: KEY_CHANGED stays KEY_CHANGED (another change just replaces the key)", () => {
    assert.deepEqual(
        t({ state: "KEY_CHANGED", peer: { keyId: "K2", verified: false }, announcement: ann("K3", 10) }),
        { handle: true, state: "KEY_CHANGED", storeKey: true }
    );
    assert.deepEqual(
        t({ state: "KEY_CHANGED", peer: { keyId: "K2", verified: false }, announcement: ann("K2", 10) }),
        { handle: true, state: "KEY_CHANGED", storeKey: false }
    );
});

test("transition: announcements that are not newer than the last handled one are ignored", () => {
    for (const state of ["OFF", "OFFERED", "PENDING", "KEYED", "VERIFIED", "KEY_CHANGED"] as const) {
        assert.deepEqual(t({ state, lastAnnouncementTs: 100, announcement: ann("K9", 100) }), { handle: false }, `${state} equal`);
        assert.deepEqual(t({ state, lastAnnouncementTs: 100, announcement: ann("K9", 50) }), { handle: false }, `${state} older`);
    }
    assert.equal(t({ state: "OFF", lastAnnouncementTs: 100, announcement: ann("K9", 101) }).handle, true);
});

test("transition: a declined offer is not offered again from history, but a NEW announcement is", () => {
    // user declined: state OFF, lastAnnouncementTs recorded
    assert.deepEqual(t({ state: "OFF", lastAnnouncementTs: 100, announcement: ann("K1", 100) }), { handle: false });
    assert.deepEqual(t({ state: "OFF", lastAnnouncementTs: 100, announcement: ann("K1", 200) }), { handle: true, state: "OFFERED", storeKey: true });
});

test("transition never auto-replies: no transition returns anything but a state change", () => {
    // The core has no way to express "send a message"; sending lives only in actions.ts behind user actions.
    const r = t({ state: undefined, announcement: ann("K1", 1) });
    assert.deepEqual(Object.keys(r).sort(), ["handle", "state", "storeKey"]);
});

test("stateOnEnable / stateOnAccept", () => {
    assert.equal(stateOnEnable(undefined), "PENDING");
    assert.equal(stateOnEnable({ verified: false }), "KEYED");
    assert.equal(stateOnEnable({ verified: true }), "VERIFIED");
    assert.equal(stateOnAccept(undefined), "KEYED");
    assert.equal(stateOnAccept({ verified: true }), "VERIFIED");
});

test("scenario: full lifecycle driven by announcements and user actions", async () => {
    // A tiny in-memory model of one channel + peer record, driven only by the pure functions.
    let state: ChannelState | undefined;
    let last: number | undefined;
    let peerKey: { keyId: string; verified: boolean; } | undefined;

    const see = (keyId: string, ts: number) => {
        const r = onPeerAnnouncement({ state, lastAnnouncementTs: last, peer: peerKey, announcement: ann(keyId, ts) });
        if (!r.handle) return false;
        if (r.storeKey) peerKey = { keyId, verified: false };
        state = r.state;
        last = ts;
        return true;
    };

    assert.equal(see("B1", 10), true);
    assert.equal(state, "OFFERED");
    state = stateOnAccept(peerKey); // user accepts
    assert.equal(state, "KEYED");

    assert.equal(see("B1", 10), false); // history re-scan: ignored
    assert.equal(state, "KEYED");

    peerKey = { ...peerKey!, verified: true };
    state = "VERIFIED"; // Phase 4 will do this via the verify modal

    assert.equal(see("B2", 20), true); // peer reset their identity
    assert.equal(state, "KEY_CHANGED");
    assert.equal(peerKey?.verified, false, "verification must be cleared for the new key");

    assert.equal(see("B2", 20), false); // re-scan ignored
    state = "KEYED"; // user acknowledges
    assert.equal(see("B2", 20), false);

    state = "OFF"; // user disables, key retained
    assert.equal(see("B2", 20), false); // old announcement is not re-offered
    assert.equal(see("B2", 30), true); // a fresh one is
    assert.equal(state, "OFFERED");
});

test("offerReplacesVerifiedKey: warns only when an earlier verified key was replaced by an unverified one", () => {
    assert.equal(offerReplacesVerifiedKey(undefined), false);
    // First contact: nothing was verified before.
    assert.equal(offerReplacesVerifiedKey({ current: { verified: false }, previous: [] }), false);
    // They reset Discrypt after being verified: the new key is unverified, the old one was verified.
    assert.equal(offerReplacesVerifiedKey({ current: { verified: false }, previous: [{ wasVerified: true }] }), true);
    // Encryption was switched off and they offer the SAME verified key again: no warning.
    assert.equal(offerReplacesVerifiedKey({ current: { verified: true }, previous: [{ wasVerified: true }] }), false);
    // Earlier keys were never verified.
    assert.equal(offerReplacesVerifiedKey({ current: { verified: false }, previous: [{ wasVerified: false }, {}] }), false);
});
