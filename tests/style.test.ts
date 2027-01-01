/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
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

test("every Discord colour variable used in the UI has a fallback", () => {
    // Discord renames its CSS variables now and then. Without a fallback the text or icon loses its
    // colour and can end up unreadable, so each var() must name one.
    const dirs = ["../ui/", "../discord/"];
    const missing: string[] = [];
    for (const dir of dirs) {
        const url = new URL(dir, import.meta.url);
        for (const name of readdirSync(url).filter(f => f.endsWith(".tsx") || f.endsWith(".ts"))) {
            const src = readFileSync(new URL(name, url), "utf8");
            for (const m of src.matchAll(/var\(--[\w-]+\)/g)) missing.push(`${dir.slice(3)}${name}: ${m[0]}`);
        }
    }
    assert.deepEqual(missing, [], "add a fallback colour to these");
});
