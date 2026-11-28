// Generation pipeline shared by the popup and the slash command.

import { ctx, log } from './util.js';
import { collectWorld, buildPrompt } from './prompt.js';
import { assemble } from './preset.js';
import { parseEpisode, canKeepTags } from './highlight.js';
import { MAX_WORLDS, getStory, getSettings, newWorld } from './settings.js';
import { getFormat } from './formats.js';
import { openChatSource } from './sources.js';
import { assertChatOpen, insertIntoChat } from './chat-insert.js';

let running = false;
let cancelled = false;

export function isRunning() {
    return running;
}

/** Stops the request if the backend supports it; the result is discarded either way. */
export function cancel() {
    if (!running || cancelled) return; // stopGeneration emits GENERATION_STOPPED, which calls us again
    cancelled = true;
    try {
        ctx().stopGeneration?.();
    } catch (err) {
        log.debug('stopGeneration failed', err);
    }
    ctx().activateSendButtons?.(); // give the input back right away; a late reply is ignored
}

/** While writing, show ST's own stop button in place of Send (like a normal reply). */
function busyButtons(on) {
    const c = ctx();
    if (on) c.deactivateSendButtons?.();
    else c.activateSendButtons?.();
}

const sameChat = (a, b) => a.kind === b.kind && a.avatar === b.avatar && a.groupId === b.groupId && a.file === b.file;

/**
 * What a generation uses right now: the open chat × the chosen partner chat (quick mode),
 * or the configuration built in the settings window.
 * @returns {{ worlds: object[] }}
 */
export function activeConfig() {
    const settings = getSettings();
    if (settings.source === 'set') return settings.draft;
    const open = openChatSource();
    const partner = settings.partner;
    if (!open) throw new Error('채팅을 먼저 열어 주세요.');
    if (!partner) throw new Error('함께 쓸 채팅을 골라 주세요.');
    if (sameChat(open, partner)) throw new Error('지금 채팅과 다른 채팅을 골라 주세요.');
    return { worlds: [{ ...newWorld(), ...open, id: 'quick-open' }, { ...newWorld(), ...partner, id: 'quick-partner' }] };
}

/** @param {{ worlds: object[] }} config the active configuration or a saved set */
function usableWorlds(config) {
    return (config?.worlds || []).slice(0, MAX_WORLDS).filter(w => w.file && (w.kind === 'group' ? w.groupId : w.avatar));
}

/**
 * Collect + build + wrap in the preset (for preview and for generation).
 * @returns {Promise<{ request: object, worlds: object[], failed: object[] }>} request = generateRaw arguments
 */
export async function prepare(set, topic) {
    const worlds = usableWorlds(set);
    if (worlds.length < 2) throw new Error('채팅을 2개 이상 선택해 주세요.');
    const collected = await Promise.all(worlds.map((w, i) => collectWorld(w, i)));
    const built = buildPrompt(collected, topic, getStory(), getFormat(getSettings().format));
    if (built.worlds.length < 2) {
        const why = built.failed.map(f => `${f.label}: ${f.error}`).join('\n');
        throw new Error(`불러온 채팅이 2개보다 적어요.\n${why}`);
    }
    const assembled = assemble(built.parts);
    const request = assembled.messages ? { prompt: assembled.messages } : assembled;
    return { request, worlds: built.worlds, failed: built.failed, sizes: built.sizes };
}

/**
 * Generates the episode and puts it into the open chat as a hidden message.
 * @returns {Promise<{ text: string, failed: object[] } | null>} null when cancelled
 */
export async function runCrossover(set, topic, onStatus = () => {}) {
    if (running) throw new Error('이미 생성 중이에요.');
    assertChatOpen();
    running = true;
    cancelled = false;
    const { eventSource, event_types } = ctx();
    const onStop = () => cancel();
    eventSource.on(event_types.GENERATION_STOPPED, onStop); // ST's stop button
    busyButtons(true);
    try {
        onStatus('채팅 불러오는 중…');
        const built = await prepare(set, topic);
        if (cancelled) return null;

        onStatus('에피소드 쓰는 중…');
        const raw = String(await ctx().generateRaw(built.request) ?? '');
        if (cancelled) return null;
        const { text, hl } = parseEpisode(raw, built.worlds, canKeepTags());
        if (!text) throw new Error('모델이 빈 응답을 보냈어요. API 연결과 응답 길이 설정을 확인해 주세요.');
        await insertIntoChat({ text, topic, hl });
        return { text, failed: built.failed };
    } finally {
        running = false;
        eventSource.removeListener(event_types.GENERATION_STOPPED, onStop);
        if (!cancelled) busyButtons(false);
    }
}
