/*
 * DeviceSpoofer - Vencord user plugin
 * Copyright (c) 2026 Babou
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Changes Discord Gateway IDENTIFY client properties, not hardware identifiers.
 */

import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";
import { findByProps } from "@webpack";

type Platform = "off" | "desktop" | "web" | "android" | "ios" | "vr";
type ClientProperties = { os: string; browser: string; device: string; };

type GatewaySocket = {
    sessionId?: string | null;
    seq?: number | null;
    webSocket?: WebSocket | null;
    close?: () => void;
    connect?: () => void;
};

const profiles: Record<Exclude<Platform, "off">, ClientProperties> = {
    desktop: { os: "Windows", browser: "Discord Client", device: "" },
    web: { os: "Windows", browser: "Chrome", device: "" },
    android: { os: "Android", browser: "Discord Android", device: "Discord Android" },
    ios: { os: "iOS", browser: "Discord iOS", device: "Discord iOS" },
    vr: { os: "Android", browser: "Discord VR", device: "Meta Quest" }
};

let running = false;
let lastIdentify: Platform | null = null;
let fastConnectBlocked = false;

const settings = definePluginSettings({
    platform: {
        type: OptionType.SELECT,
        description: "Choose the platform Discord reports to other users. A Gateway reconnect may be required.",
        default: "off",
        restartNeeded: false,
        options: [
            { label: "Disabled (Use Real Platform)", value: "off" },
            { label: "Windows Desktop", value: "desktop" },
            { label: "Web Browser", value: "web" },
            { label: "Android Mobile", value: "android" },
            { label: "iPhone / iOS", value: "ios" },
            { label: "Meta Quest / VR", value: "vr" }
        ],
        onChange: () => {
            if (running) reconnectWithCurrentPlatform();
        }
    }
});

function getProfile(): ClientProperties | null {
    const selected = settings.store.platform as Platform;
    if (selected === "off") return null;
    return profiles[selected] ?? null;
}

function getGateway(): any {
    try {
        return findByProps("getSocket", "isConnected");
    } catch {
        return null;
    }
}

function getSocket(): GatewaySocket | null {
    try {
        return getGateway()?.getSocket?.() ?? null;
    } catch (error) {
        console.warn("[DeviceSpoofer] Failed to access the Gateway socket", error);
        return null;
    }
}

function reconnect(socket: GatewaySocket) {
    socket.sessionId = null;
    socket.seq = 0;
    const ws = socket.webSocket;

    if (ws && ws.readyState < WebSocket.CLOSING) {
        ws.close(1000, "DeviceSpoofer platform changed");
        return;
    }
    if (typeof socket.close === "function" && typeof socket.connect === "function") {
        socket.close();
        setTimeout(() => socket.connect?.(), 500);
        return;
    }
    console.warn("[DeviceSpoofer] Restart Discord to apply the selected platform");
}

function reconnectWithCurrentPlatform() {
    const socket = getSocket();
    if (!socket) {
        console.warn("[DeviceSpoofer] Gateway socket not found. Restart Discord");
        return;
    }
    reconnect(socket);
}

function debugStatus() {
    const status = {
        selected: settings.store.platform,
        lastIdentify: lastIdentify ?? "none",
        fastConnectBlocked,
        connected: Boolean(getGateway()?.isConnected?.())
    };
    console.table(status);
    return status;
}

function debugSessions() {
    const source = findByProps("getSessions");
    const sessions = source?.getSessions?.();
    if (!sessions) {
        console.warn("[DeviceSpoofer] Session data is unavailable");
        return [];
    }
    const rows = Object.values(sessions).map((session: any) => ({
        client: session?.clientInfo?.client ?? session?.client_info?.client ?? "unknown",
        os: session?.clientInfo?.os ?? session?.client_info?.os ?? "unknown"
    }));
    console.table(rows);
    return rows;
}

export default definePlugin({
    name: "DeviceSpoofer",
    description: "Change your reported Discord client platform. Includes Meta Quest / VR support.",
    authors: [{ name: "Babou", id: 0n }],
    settings,

    patches: [
        {
            find: "_doFastConnectIdentify(){",
            replacement: [
                {
                    match: /(?<=let \i=)window\._ws(?=,)/,
                    replace: "$self.takeFastConnectSocket()"
                },
                {
                    match: /(?<=capabilities:\d+,properties:)(\i)(?=,presence:)/,
                    replace: "$self.spoofProperties($1)"
                }
            ]
        }
    ],

    takeFastConnectSocket() {
        const fastConnect = (window as any)._ws;
        if (fastConnect == null || getProfile() == null) return fastConnect;

        (window as any)._ws = null;
        try {
            fastConnect.ws?.close(1000);
        } catch { }
        fastConnectBlocked = true;
        console.info("[DeviceSpoofer] Discarded the fast connect socket so the spoofed IDENTIFY is used");
        return null;
    },

    spoofProperties(properties: Record<string, any> | null | undefined) {
        const spoof = getProfile();
        if (!spoof) {
            lastIdentify = "off";
            return properties;
        }

        const patched: Record<string, any> = { ...properties, ...spoof };
        for (const key of ["os", "browser", "device"] as const) {
            const legacyKey = "$" + key;
            if (legacyKey in patched) patched[legacyKey] = spoof[key];
        }

        lastIdentify = settings.store.platform as Platform;
        console.info("[DeviceSpoofer] Gateway IDENTIFY updated:", lastIdentify);
        return patched;
    },

    start() {
        const selected = settings.store.platform as string;
        if (selected !== "off" && !(selected in profiles)) {
            settings.store.platform = "off";
        }

        running = true;

        (window as any).__deviceSpoofer = {
            status: debugStatus,
            sessions: debugSessions,
            reconnect: reconnectWithCurrentPlatform
        };
    },

    stop() {
        running = false;
        delete (window as any).__deviceSpoofer;
    }
});
