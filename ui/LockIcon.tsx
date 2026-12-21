/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { IconComponent } from "@utils/types";

import type { ChannelState } from "../store/channels";

// Colours come from Discord's own CSS variables so themes keep working. Discord renames these now and
// then, so each has a fallback (its default dark-theme value) and the lock never loses its colour.
export const COLORS: Record<ChannelState, string> = {
    OFF: "var(--interactive-normal, #b5bac1)",
    PENDING: "var(--interactive-normal, #b5bac1)",
    OFFERED: "var(--text-link, #00a8fc)",
    KEYED: "var(--status-warning, #f0b232)",
    VERIFIED: "var(--status-positive, #23a55a)",
    KEY_CHANGED: "var(--status-danger, #f23f43)"
};

interface LockIconProps {
    state?: ChannelState;
    /** Shared channel secret: always a closed lock, in the link colour. */
    shared?: boolean;
    className?: string;
    width?: number | string;
    height?: number | string;
}

/** Padlock drawn from primitives so it scales and follows `currentColor`. */
export const LockIcon: IconComponent = ({ state = "OFF", shared = false, className, width = 20, height = 20 }: LockIconProps) => {
    const open = !shared && (state === "OFF" || state === "PENDING");
    const color = shared ? "var(--text-link, #00a8fc)" : COLORS[state];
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
