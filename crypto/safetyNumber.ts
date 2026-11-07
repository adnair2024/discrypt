/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { type Bytes, concatBytes, utf8Encode } from "./encoding";

export interface SafetyParty {
    userId: string;
    /** Raw 32-byte X25519 public key. */
    publicKey: Uint8Array;
}

export interface SafetyNumber {
    /** 6 groups of 5 digits. */
    groups: string[];
    /** 8 emoji from the fixed 256-entry table. */
    emoji: string[];
    digest: Bytes;
}

/**
 * Exactly 256 distinct single-code-point emoji, chosen to avoid variation selectors and
 * ZWJ sequences so every entry renders as one glyph. The table is part of the protocol:
 * never reorder or edit it, add a new version instead.
 */
const EMOJI_ROWS = [
    "🐶🐱🐭🐹🐰🦊🐻🐼🐨🐯🦁🐮🐷🐸🐵🐔",
    "🐧🐦🐤🦆🦅🦉🦇🐺🐗🐴🦄🐝🐛🦋🐌🐞",
    "🐜🦟🦗🐊🦂🐢🐍🦎🦖🦕🐙🦑🦐🦞🦀🐡",
    "🐠🐟🐬🐳🐋🦈🐅🐆🦓🦍🐘🦛🦏🐪🐫🦒",
    "🦘🐃🐂🐄🐎🐖🐏🐑🦙🐐🦌🐕🐩🐈🐓🦃",
    "🦚🦜🦢🦩🐇🦝🦨🦡🦫🐁🐀🦔🐉🐲🌵🎄",
    "🌲🌳🌴🌱🌿🍀🍁🍂🍃🍄🌾💐🌷🌹🌺🌸",
    "🌼🌻🌞🌝🌛🌜🌚🌕🌖🌗🌘🌑🌒🌓🌔🌙",
    "🍎🍐🍊🍋🍌🍉🍇🍓🍈🍒🍑🥭🍍🥥🥝🍅",
    "🍆🥑🥦🥬🥒🌽🥕🧄🧅🥔🍠🥐🥯🍞🥖🥨",
    "🧀🥚🍳🥞🥓🥩🍗🍖🌭🍔🍟🍕🥪🥙🌮🌯",
    "🥗🥘🥫🍝🍜🍲🍛🍣🍱🥟🍤🍙🍚🍘🍥🥠",
    "🍢🍡🍧🍨🍦🥧🧁🍰🎂🍮🍭🍬🍫🍿🍩🍪",
    "🌰🥜🍯🥛🍼🍵🧃🥤🍶🍺🍻🥂🍷🥃🍸🍹",
    "⚽🏀🏈⚾🎾🏐🏉🎱🏓🏸🥅🏒🏑🥍🏏⛳",
    "🎯🎳🎮🎲🧩🎨🎭🎪🎤🎧🎷🎸🎹🎺🎻🥁"
];
export const EMOJI_TABLE: readonly string[] = EMOJI_ROWS.flatMap(row => [...row]);

const DOMAIN = utf8Encode("discrypt-safety-v1");

/**
 * digest = SHA-256("discrypt-safety-v1" || a || b), where a = userIdA || pubA, b = userIdB || pubB,
 * ordered by userId so both sides compute the same value.
 *
 * Note: the user id is concatenated without a length prefix, as specified. Discord ids are
 * decimal strings and public keys are a fixed 32 bytes, so in practice this is unambiguous.
 */
export async function computeSafetyNumber(me: SafetyParty, peer: SafetyParty): Promise<SafetyNumber> {
    const [first, second] = [me, peer].sort((x, y) => (x.userId < y.userId ? -1 : x.userId > y.userId ? 1 : 0));
    const input = concatBytes(
        DOMAIN,
        utf8Encode(first.userId), first.publicKey,
        utf8Encode(second.userId), second.publicKey
    );
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", input));

    // 6 groups of 5 digits from 5-byte (40-bit) chunks mod 100000. 40 bits is exact in a double.
    const groups: string[] = [];
    for (let i = 0; i < 6; i++) {
        let n = 0;
        for (let j = 0; j < 5; j++) n = n * 256 + digest[i * 5 + j];
        groups.push(String(n % 100000).padStart(5, "0"));
    }

    const emoji: string[] = [];
    for (let i = 0; i < 8; i++) emoji.push(EMOJI_TABLE[digest[i]]);

    return { groups, emoji, digest };
}

export function formatDigits(sn: SafetyNumber): string {
    return sn.groups.join(" ");
}

export function formatEmoji(sn: SafetyNumber): string {
    return sn.emoji.join(" ");
}
