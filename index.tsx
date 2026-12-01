/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Paragraph } from "@components/Paragraph";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import { findComponentByCodeLazy } from "@webpack";
import { AccessibilityStore, FluxDispatcher, MediaEngineStore, React, SelectedChannelStore, showToast, useState, useStateFromStores } from "@webpack/common";
import type { ReactNode } from "react";

const VoicePanelButton = findComponentByCodeLazy<{
    icon: ReactNode;
    tooltipText: string;
    "aria-label": string;
    "aria-checked": boolean;
    role: "switch";
    onClick(): void;
}>(".GREEN,positionKeyStemOverride:");

const REASON = "vencord_mic_monitor";
let running = false;
let lastChannel: string | undefined;

function changeMonitoring(enabled: boolean) {
    try {
        setMonitoring(enabled);
    } catch (error) {
        showToast({ text: error instanceof Error ? error.message : "Mic monitoring failed.", variant: "critical" });
    }
}

function syncVoiceChannel() {
    // Store notifications run during Flux dispatch; defer our dispatch until it ends.
    queueMicrotask(() => {
        if (!running) return;
        const channel = SelectedChannelStore.getVoiceChannelId();
        if (channel === lastChannel) return;
        lastChannel = channel;
        if (channel) changeMonitoring(true);
        else stopMonitoring();
    });
}

const cl = classNameFactory("vc-micmonitor-");

/**
 * The ear, struck through while monitoring is off. Like Discord's own voice panel icons, the slash draws in and
 * out when the state changes (with a gap cut into the ear along it), and the ear gives a small wiggle on hover.
 */
function MonitorIcon({ active }: { active: boolean; }) {
    const reducedMotion = useStateFromStores([AccessibilityStore], () => AccessibilityStore.useReducedMotion);
    const mask = `vc-micmonitor-${React.useId().replace(/:/g, "")}`;
    return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"
            className={cl("icon", active ? "active" : "off", reducedMotion && "still")}>
            {/* Larger than the icon, so the ear is not cut off while it wiggles. */}
            <mask id={mask} maskUnits="userSpaceOnUse" x="-4" y="-4" width="32" height="32">
                <rect x="-4" y="-4" width="32" height="32" fill="white" />
                <line className={cl("slash-path")} x1="3" y1="3" x2="21" y2="21" pathLength={1} stroke="black" strokeWidth="5" />
            </mask>
            <g mask={`url(#${mask})`}>
                <g className={cl("ear")}>
                    <path d="M8 14c0-2-3-2.5-3-6a7 7 0 0 1 14 0c0 4-3 5-4 7-1 2-1 6-5 6a4 4 0 0 1-4-4"
                        stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M9 8a3 3 0 0 1 6 0c0 2-3 2-3 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </g>
            </g>
            <line className={cl("slash-path", "slash")} x1="3" y1="3" x2="21" y2="21" pathLength={1}
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
    );
}

function MonitorButton() {
    const active = useStateFromStores([MediaEngineStore], isMonitoring);
    return (
        <VoicePanelButton
            role="switch" aria-checked={active}
            aria-label="Mic monitoring"
            tooltipText={active ? "Stop mic monitoring" : "Start mic monitoring"}
            onClick={() => changeMonitoring(!active)}
            icon={<MonitorIcon active={active} />}
        />
    );
}

function isMonitoring() {
    return MediaEngineStore.getLoopbackReasons().has(REASON);
}

function setMonitoring(enabled: boolean) {
    if (enabled && !running) throw new Error("Enable the plugin first.");
    if (enabled && !MediaEngineStore.getMediaEngine().supports("LOOPBACK")) {
        throw new Error("Mic monitoring is unavailable on this client.");
    }
    FluxDispatcher.dispatch({ type: "AUDIO_SET_LOOPBACK", loopbackReason: REASON, enabled });
}

function Controls() {
    const active = useStateFromStores([MediaEngineStore], isMonitoring);
    const [error, setError] = useState("");
    return (
        <section>
            <Paragraph>Listen to your microphone through Discord’s mic-test audio path. Use headphones.</Paragraph>
            <Paragraph>Monitoring during calls is experimental. This is not a copy of another person's received audio.</Paragraph>
            <Button variant={active ? "dangerPrimary" : "primary"} onClick={() => {
                try {
                    setMonitoring(!active);
                    setError("");
                } catch (e) {
                    setError(e instanceof Error ? e.message : "Could not change monitoring.");
                }
            }}>{active ? "Stop monitoring" : "Start monitoring"}</Button>
            {error && <Paragraph role="alert">{error}</Paragraph>}
        </section>
    );
}

const settings = definePluginSettings({
    controls: {
        type: OptionType.COMPONENT,
        component: Controls
    }
});

function stopMonitoring() {
    if (isMonitoring()) setMonitoring(false);
}

export default definePlugin({
    name: "MicMonitor",
    description: "Hear your microphone using Discord's built-in loopback.",
    authors: [{ name: "komi-juru", id: 682762388143210549n }],
    settings,
    patches: [{
        find: "hasRemoteVoiceState:",
        replacement: {
            match: /(hasRemoteVoiceState:\i\}\)\}\),\(0,\i\.jsxs\)\(\i\.\i,\{grow:0,shrink:0,className:\i\.\i,children:\[)/,
            replace: "$1$self.renderMonitorButton(),"
        }
    }],
    renderMonitorButton: ErrorBoundary.wrap(MonitorButton, { noop: true }),
    start() {
        running = true;
        lastChannel = undefined;
        SelectedChannelStore.addChangeListener(syncVoiceChannel);
        syncVoiceChannel();
        window.addEventListener("beforeunload", stopMonitoring);
    },
    stop() {
        running = false;
        SelectedChannelStore.removeChangeListener(syncVoiceChannel);
        lastChannel = undefined;
        window.removeEventListener("beforeunload", stopMonitoring);
        stopMonitoring();
    },
    flux: {
        LOGOUT() {
            // Flux does not allow dispatching from inside another dispatch.
            queueMicrotask(stopMonitoring);
        }
    }
});
