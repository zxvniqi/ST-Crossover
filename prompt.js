// Builds the crossover prompt. Everything the model reads here is English.

import { cleanText, clipHead, clipTail, fillNames } from './util.js';
import { loadChat, worldCharacters, worldDisplayName } from './sources.js';
import { resolvePersona } from './persona.js';
import { findSummaries, pickSummary } from './summaries.js';
import { collectLore } from './lore.js';
import { worldColor } from './highlight.js';
import { worldInclude } from './settings.js';

// Per-item caps (characters) so one huge card or summary cannot crowd out the others,
// kept modest because the user's whole preset is sent along. No cap on how many people take part.
const LIMIT = Object.freeze({
    card: 2000,
    member: 1200,
    settingEntry: 800,
    persona: 1000,
    summary: 3000,
    recentChars: 3500,
    recentMessages: 12,
});

/** Push markdown headings inside card/summary text below our own section levels. */
function demote(text) {
    return String(text ?? '').replace(/^#{1,3}(?=\s)/gm, '####');
}

function cardText(char, userName) {
    const d = char.data || {};
    const parts = [
        ['Description', char.description ?? d.description],
        ['Personality', char.personality ?? d.personality],
        ['Scenario', char.scenario ?? d.scenario],
    ];
    return parts
        .map(([k, v]) => (v && String(v).trim() ? `${k}: ${cleanText(fillNames(v, char.name, userName))}` : ''))
        .filter(Boolean)
        .join('\n');
}

/** Newest-first walk that stops when the budget is spent; returns chronological lines. */
function recentScenes(messages, count, budget, userName) {
    const lines = [];
    let used = 0;
    for (let i = messages.length - 1; i >= 0 && lines.length < count; i--) {
        const m = messages[i];
        if (!m || m.is_system || !m.mes) continue; // hidden / system / summarized-and-hidden
        const name = m.is_user ? userName : (m.name || 'Character');
        const line = `${name}: ${cleanText(m.mes)}`;
        if (used + line.length > budget) {
            if (lines.length === 0) lines.push(clipTail(line, budget));
            break;
        }
        lines.push(line);
        used += line.length;
    }
    return lines.reverse().join('\n\n');
}

/**
 * Gather everything for one world. Errors bubble up with the world label so the UI can point at it.
 * @returns {Promise<object>}
 */
export async function collectWorld(world, index) {
    const label = world.label?.trim() || `${worldDisplayName(world)} #${index + 1}`;
    try {
        const chat = await loadChat(world);
        const persona = resolvePersona(world, chat);
        const chars = await worldCharacters(world);
        const candidates = await findSummaries(chat);
        const summary = pickSummary(candidates, world.summary);

        const scanText = chat.messages.slice(-30).map(m => m?.mes || '').join('\n') + '\n' + (summary?.text || '');
        const lore = await collectLore(chars, scanText, world.members);
        const fill = text => cleanText(fillNames(text, chars[0]?.name, persona.name));

        // A card whose people live in its lorebook (multi-character bot) is a setting, not a person.
        const ownersWithMembers = new Set(lore.members.map(m => m.owner));
        const cast = [
            ...chars.map(c => ({
                name: c.name,
                avatar: c.avatar,
                isSetting: ownersWithMembers.has(c.avatar),
                card: clipHead(cardText(c, persona.name), LIMIT.card),
            })),
            ...lore.members.map(m => ({
                name: m.name,
                loreId: m.id,
                card: clipHead(fill(m.content), LIMIT.member),
            })),
        ];
        const settings = lore.setting.map(s => ({ name: s.name, text: clipHead(fill(s.content), LIMIT.settingEntry) }));
        const personaText = clipHead(fill(persona.description), LIMIT.persona);
        const summaryText = summary ? clipTail(summary.text, LIMIT.summary) : '';
        const recent = recentScenes(chat.messages, LIMIT.recentMessages, LIMIT.recentChars, persona.name);

        return {
            ok: true,
            index,
            worldId: world.id,
            label,
            include: worldInclude(world),
            color: worldColor(world, index),
            cast,
            settings,
            loreCandidates: lore.candidates,
            persona: { name: persona.name, avatar: persona.avatar || '', via: persona.via, description: personaText },
            summary: summary ? { id: summary.id, label: summary.label, text: summaryText } : null,
            candidates: candidates.map(({ id, label: l, text }) => ({ id, label: l, size: text.length })),
            recent,
            messageCount: chat.messages.length,
        };
    } catch (err) {
        return { ok: false, index, label, error: err?.message || String(err) };
    }
}

/**
 * Names carried by more than one appearing person (the same character or persona in several worlds).
 */
function assignAliases(worlds) {
    const count = new Map();
    const bump = name => count.set(name, (count.get(name) || 0) + 1);
    // Only people who actually appear can be confused with each other.
    for (const w of worlds) {
        if (w.include.bot) w.cast.filter(c => !c.isSetting).forEach(c => bump(c.name));
        if (w.include.user) bump(w.persona.name);
    }
    return [...count.entries()].filter(([, n]) => n > 1).map(([name]) => name);
}

/**
 * Every profile-like piece a world would print, as { key, kind, name, text }.
 * Identical pieces (same bot card, lorebook entry or persona in two chats) share a key,
 * so they can be printed once instead of once per world.
 */
function worldPieces(w) {
    const pieces = [];
    for (const c of w.cast) {
        if (c.isSetting) pieces.push({ kind: 'card', name: c.name, text: c.card });
        else if (w.include.bot) pieces.push({ kind: 'person', name: c.name, text: c.card });
    }
    for (const s of w.settings) pieces.push({ kind: 'setting', name: s.name, text: s.text });
    if (w.include.user) pieces.push({ kind: 'user', name: w.persona.name, text: w.persona.description });
    pieces.forEach(p => { p.key = `${p.kind}|${p.name}|${p.text}`; });
    return pieces;
}

const PIECE_HEAD = {
    card: p => `### ${p.name} (story card)`,
    setting: p => `### ${p.name} (world setting)`,
    person: p => `### ${p.name}`,
    user: p => `### ${p.name} (the user's character)`,
};

function printPiece(p) {
    return [PIECE_HEAD[p.kind](p), demote(p.text)].filter(Boolean).join('\n');
}

function worldBlock(w, n, sharedKeys) {
    const pieces = worldPieces(w);
    const own = pieces.filter(p => !sharedKeys.has(p.key));
    const background = own.filter(p => p.kind === 'card' || p.kind === 'setting').map(printPiece);
    // Appearing people: full profile when it is this world's own, a one-line pointer when it is shared.
    const appearing = pieces.filter(p => p.kind === 'person' || p.kind === 'user').map(p => (sharedKeys.has(p.key)
        ? `- ${p.name}${p.kind === 'user' ? " (the user's character)" : ''}: this world's own version; base profile under SHARED PROFILES`
        : printPiece(p)));
    const usesShared = pieces.some(p => sharedKeys.has(p.key) && (p.kind === 'card' || p.kind === 'setting'));

    // Partial crossovers: people who stay home are named as background only (no card, saves tokens).
    const staying = [
        ...(w.include.bot ? [] : w.cast.filter(c => !c.isSetting).map(c => c.name)),
        ...(w.include.user ? [] : [`${w.persona.name} (the user's character)`]),
    ];

    return [
        `=== WORLD ${n}: "${w.label}" ===`,
        background.length || usesShared
            ? `## World setting\n${[usesShared ? '(Same setting as under SHARED PROFILES.)' : '', ...background].filter(Boolean).join('\n\n')}`
            : '',
        '## Appearing in this story',
        appearing.join('\n\n'),
        staying.length ? `## Not appearing (background only)\n${staying.join(', ')}` : '',
        w.summary ? `## Story so far (summary)\n${demote(w.summary.text)}` : '',
        w.recent ? `## Most recent scenes (chat log, oldest first)\n${w.recent}` : '',
        `=== END OF WORLD ${n} ===`,
    ].filter(Boolean).join('\n\n');
}

/** Profiles used by two or more worlds, printed once. */
function sharedBlock(worlds) {
    const seen = new Map(); // key → { piece, count }
    for (const w of worlds) {
        for (const p of worldPieces(w)) {
            if (!p.text) continue;
            const hit = seen.get(p.key);
            if (hit) hit.count++;
            else seen.set(p.key, { piece: p, count: 1 });
        }
    }
    const shared = [...seen.values()].filter(x => x.count > 1).map(x => x.piece);
    const text = shared.length
        ? [
            '=== SHARED PROFILES ===',
            'These base profiles are the same in more than one world. Each world still has its own separate version of these people, '
                + "shaped by that world's story below.",
            ...shared.map(printPiece),
            '=== END OF SHARED PROFILES ===',
        ].join('\n\n')
        : '';
    return { text, keys: new Set(shared.map(p => p.key)) };
}

/**
 * Crossover-specific text only. Language, length and style come from the user's preset (preset.js).
 * @returns {{ parts: { system: string, material: string, request: string }, worlds: object[], failed: object[],
 *   sizes: { profile: string, chat: string, summary: string } }} sizes = the text behind each token estimate
 */
export function buildPrompt(collected, topic, story) {
    const worlds = collected.filter(w => w.ok);
    const failed = collected.filter(w => !w.ok);
    const sameNames = assignAliases(worlds);
    const n = worlds.length;

    const system = [
        '[Crossover side story] Temporarily pause the ongoing RP and write a self-contained crossover side story.',
        `The characters below come from ${n} separate stories ("worlds"). In this side story their worlds collide and they meet.`,
        'Keep every character true to their own world: personality, speech style, relationships and what they know.',
        'Characters only know what happened in their own world unless the story shows them learning it.',
        'The user\'s characters are written as full characters in the story, consistent with their logs.',
        worlds.some(w => !w.include.bot || !w.include.user)
            ? 'Only the people listed under "Appearing in this story" take part. People listed as not appearing stay in their own world: '
              + 'they may be remembered or mentioned, but never appear, speak or act. The summaries and chat logs are background for the appearing people.'
            : '',
        'This is a side story. Do not continue or change any world\'s canon, and do not resolve its open plotlines.',
        'Headings below are labels for you, possibly in another language. In the prose, write every name the way it is naturally written in the language you write in.',
    ].filter(Boolean).join('\n');

    const twins = sameNames.length ? [
        '',
        `Telling the versions apart (${sameNames.map(s => `"${s}"`).join(', ')} exist in more than one world):`,
        '- Each version is a different person with their own history, relationships and memories. Never merge them.',
        '- The reader must always know which version is acting or speaking from the prose alone. Do not rely on the name tags or on colour.',
        '- Early on, give each version a natural handle that fits the scene: a visible difference, a title, or a nickname the characters themselves start using, and keep using it. '
            + 'When both versions are present, never leave a bare shared name ambiguous.',
        '- Never write world names, labels or numbers in brackets next to a name.',
        '- Make their differences the fun: they compare notes, argue, envy or dislike what the other one has or has become.',
    ] : [];

    const request = [
        '=== STORY REQUEST ===',
        `What the user wants to see: ${topic.trim() || 'Surprise the reader with a fun, natural reason for these worlds to meet.'}`,
        '',
        'Make it fun:',
        '- The request above is the engine. Build every episode around a concrete situation that grows out of it, not around introducing people.',
        '- The cast is a pool, not a checklist. Use whoever makes a scene work; anyone else can be absent, a brief cameo, or only mentioned. '
            + 'Never give each character a turn, and never build the episodes around one featured character after another.',
        '- Play the worlds against each other: clashing habits and common sense, different relationships with the same person, secrets one side knows, '
            + 'jealousy, rivalry, misunderstandings, unlikely alliances, gossip, people ganging up.',
        '- Let people from different worlds actually deal with each other inside a scene: talk over each other, take sides, scheme, tease, bargain. '
            + 'Avoid scenes where each world just reacts in turn.',
        '- Keep running gags and consequences alive across episodes, escalate, and end each episode on a punchline, a turn or a small cliffhanger.',
        ...twins,
        '',
        'Structure:',
        story.episodesMin === story.episodesMax
            ? `- Write the story as narrative prose, structured into ${story.episodesMin} episodes.`
            : `- Write the story as narrative prose, structured into ${story.episodesMin} to ${story.episodesMax} episodes.`,
        `- Each episode must be at least ${story.wordsPerEpisode} words and consist of multiple paragraphs.`,
        '- The first episode shows how the worlds collide. Do not spend it on explanations; drop the people straight into trouble.',
        '- Later episodes may jump hours, days or longer, and should differ in place, mood and what is at stake.',
        '- Something must happen and change in every episode through actions, decisions, dialogue, complications and consequences.',
        '',
        'Format:',
        '- Begin with an original overall title in exactly this format: # Story Title',
        '- Begin every episode exactly in this format: ###[ Episode 01 / Thematic Title💛 ] (change the number, the thematic title and the fitting emoji for each episode).',
        '- Separate every episode with a horizontal rule (---).',
        '- Do not use 「」 brackets.',
        '- Output only the story. No explanations, notes, summaries, content warnings or code blocks.',
        '',
        'Name tags (required; they are turned into a colour mark for the reader):',
        `- Wrap EVERY occurrence of a person's name in <wN></wN>, where N (1 to ${n}) is the number of the world that person comes from.`,
        '- This includes names inside dialogue, short forms and nicknames, and possessive or particle forms (tag only the name part).',
        '- When two versions of the same person are present, each occurrence gets the number of the version it refers to.',
        '- Tag people only. Never tag places, organisations, titles, species, items or other words, and never tag inside the story title or episode headings.',
        '- Example: <w1>Alice</w1> handed the key to <w2>Alice</w2>. "Thanks, <w1>Al</w1>," said <w2>Alice</w2>.',
    ].join('\n');

    const shared = sharedBlock(worlds);
    const material = [shared.text, ...worlds.map((w, i) => worldBlock(w, i + 1, shared.keys))].filter(Boolean).join('\n\n');
    const sizes = {
        profile: [shared.text, ...worlds.flatMap(w => worldPieces(w).filter(p => !shared.keys.has(p.key)).map(printPiece))].join('\n'),
        chat: worlds.map(w => w.recent).join('\n'),
        summary: worlds.map(w => w.summary?.text || '').join('\n'),
    };
    return { parts: { system, material, request }, worlds, failed, sizes };
}
