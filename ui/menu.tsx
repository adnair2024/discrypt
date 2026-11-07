/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ContextMenuApi, Menu } from "@webpack/common";

export interface MenuEntry {
    id: string;
    label: string;
    action: () => void;
    danger?: boolean;
}

/** Small context menu next to the lock button. */
export function openMenu(e: React.MouseEvent, items: MenuEntry[]) {
    ContextMenuApi.openContextMenu(e, () => (
        <Menu.Menu navId="discrypt-lock" onClose={ContextMenuApi.closeContextMenu} aria-label="Discrypt">
            {items.map(i => (
                <Menu.MenuItem key={i.id} id={i.id} label={i.label} action={i.action} color={i.danger ? "danger" : undefined} />
            ))}
        </Menu.Menu>
    ));
}
