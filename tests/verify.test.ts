/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { canVerify, stateOnRemoveVerification, stateOnVerify } from "../discord/handshakeCore";
import type { ChannelState } from "../store/channels";

const ALL: Array<ChannelState | undefined> = [undefined, "OFF", "PENDING", "OFFERED", "KEYED", "VERIFIED", "KEY_CHANGED"];

test("verify: only an encrypting chat can be verified; KEY_CHANGED must be reviewed first", () => {
    assert.deepEqual(ALL.filter(canVerify), ["KEYED", "VERIFIED"]);
    assert.equal(canVerify("KEY_CHANGED"), false);
    assert.equal(canVerify("OFFERED"), false);
});

test("verify: KEYED becomes VERIFIED and nothing else changes state", () => {
    assert.equal(stateOnVerify("KEYED"), "VERIFIED");
    for (const s of ALL.filter(x => x !== "KEYED")) assert.equal(stateOnVerify(s), s, String(s));
});

test("verify: removing verification takes VERIFIED back to KEYED and nothing else changes state", () => {
    assert.equal(stateOnRemoveVerification("VERIFIED"), "KEYED");
    for (const s of ALL.filter(x => x !== "VERIFIED")) assert.equal(stateOnRemoveVerification(s), s, String(s));
});
