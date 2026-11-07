/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { VIEW_CLASS } from "../discord/constants";

test("style.css hides the ciphertext only next to Discrypt's own view", () => {
    const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
    // The class the component renders must be the one the stylesheet keys on.
    assert.ok(css.includes(`:has(.${VIEW_CLASS})`), "stylesheet and VIEW_CLASS are out of sync");
    assert.ok(css.includes("display: none"));
    // It must never hide message content unconditionally.
    assert.ok(!/^\s*(li|div)\[id\^="message-content-"\]\s*\{/m.test(css), "unconditional hide rule");
});
