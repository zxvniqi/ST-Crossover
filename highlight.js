// Name highlighting ("형광펜"): one colour per world.
// The model wraps every character name in <wN>…</wN> while writing, and the tags stay in the message
// text, so they survive translation and editing. A message-format hook turns them into <mark data-xo="N">
// when the message is drawn (ST would otherwise strip the unknown tags); no user regex is involved.

import { ctx } from './util.js';
import { h } from './dom.js';

const MIN_NAME_LENGTH = 2; // a one-letter name would also match inside other words
export const WORLD_COLORS = ['#f6c344', '#7ec8e3', '#f28fad'];
const TAG = /<w(\d+)>([^<\n]*?)<\/w\1>/gi;
const STRAY_TAG = /<\/?w\d+>/gi;
// As the hook sees them: raw, or entity-encoded when ST's "encode tags" option is on.
const TAG_IN_HTML = /(?:<|&lt;)w(\d+)(?:>|&gt;)([^<\n]*?)(?:<|&lt;)\/w\1(?:>|&gt;)/gi;

export function worldColor(world, index) {
    return world?.color || WORLD_COLORS[index % WORLD_COLORS.length];
}

export function hexToRgba(hex, alpha) {
    const n = parseInt(String(hex).replace('#', ''), 16);
    if (Number.isNaN(n)) return `rgba(246, 195, 68, ${alpha})`;
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

let hooked = false;

/** Whether tags can stay in the message text (the draw-time hook is in place). */
export function canKeepTags() {
    return hooked;
}

/** Draw-time hook: <wN>name</wN> → <mark data-xo="N">name</mark>. Not available on older ST builds. */
export function registerTagHook() {
    const formatter = ctx().messageFormatter;
    if (hooked || typeof formatter?.addHook !== 'function') return;
    hooked = true;
    formatter.addHook(
        mes => (typeof mes === 'string' ? mes.replace(TAG_IN_HTML, '<mark data-xo="$1">$2</mark>') : mes),
        { stage: formatter.stage.AFTER_MARKDOWN, order: formatter.order.LATE },
    );
    return true;
}

/**
 * Clean up the model output, keeping the tags.
 * - tags with a world number that does not exist are removed (text kept)
 * - names the model tagged somewhere but left bare elsewhere get tagged too:
 *   with their only world, or for a name used by two worlds, the world of the nearest earlier tag
 * @param {string} raw
 * @param {{ label: string, color: string }[]} worlds in prompt order (world N = worlds[N-1])
 * @param {boolean} keepTags false on ST builds without format hooks: tags are stripped, names matched at draw time
 * @returns {{ text: string, hl: object }}
 */
export function parseEpisode(raw, worlds, keepTags = true) {
    const valid = n => Number(n) >= 1 && Number(n) <= worlds.length;
    const body = String(raw ?? '');

    const worldsOf = new Map(); // name → world numbers in order of first use
    for (const m of body.matchAll(TAG)) {
        const name = m[2].trim();
        if (!valid(m[1]) || name.length < MIN_NAME_LENGTH) continue;
        if (!worldsOf.has(name)) worldsOf.set(name, []);
        if (!worldsOf.get(name).includes(Number(m[1]))) worldsOf.get(name).push(Number(m[1]));
    }
    const hlWorlds = worlds.map(w => ({ label: w.label, color: w.color }));

    if (!keepTags) {
        const names = {};
        for (const [name, list] of worldsOf) if (list.length === 1) names[name] = list[0] - 1;
        return { text: body.replace(TAG, '$2').replace(STRAY_TAG, '').trim(), hl: { worlds: hlWorlds, names } };
    }

    const names = [...worldsOf.keys()].sort((a, b) => b.length - a.length); // longest first
    const bare = `|(${names.length ? names.map(escapeRegex).join('|') : '(?!)'})`; // (?!) never matches
    const scan = new RegExp(`<w(\\d+)>([^<\\n]*?)<\\/w\\1>|<\\/?w\\d+>${bare}`, 'gi');
    const lastWorld = new Map();
    const isLetter = ch => !!ch && /[A-Za-z0-9]/.test(ch);

    const text = body.replace(scan, (all, n, inner, name, offset) => {
        if (n !== undefined) { // a complete tag
            if (!valid(n)) return inner;
            lastWorld.set(inner.trim(), Number(n));
            return `<w${Number(n)}>${inner}</w${Number(n)}>`;
        }
        if (name === undefined) return ''; // a stray opening/closing tag
        // A bare name: leave headings alone, and do not cut Latin names out of longer words.
        const lineStart = body.lastIndexOf('\n', offset - 1) + 1;
        if (body[lineStart] === '#') return all;
        if (isLetter(name[0]) && isLetter(body[offset - 1])) return all;
        if (isLetter(name[name.length - 1]) && isLetter(body[offset + name.length])) return all;
        const key = [...worldsOf.keys()].find(k => k.toLowerCase() === name.toLowerCase());
        const world = lastWorld.get(key) ?? worldsOf.get(key)?.[0];
        return world ? `<w${world}>${name}</w${world}>` : all;
    }).trim();

    return { text, hl: { worlds: hlWorlds, tagged: true } };
}

/** Colour and label the marks the hook produced inside one drawn message. */
export function paintMarks(root, hl) {
    for (const mark of root.querySelectorAll('mark[data-xo]')) {
        const world = hl.worlds?.[Number(mark.dataset.xo) - 1];
        if (!world) continue;
        mark.style.setProperty('--xo-hl', hexToRgba(world.color, 0.55));
        mark.title = world.label;
    }
}

/** Messages saved by 0.2.x stored `marks: [{ world, color, names }]`; read them as name lists. */
export function normalizeHl(data) {
    if (data?.hl) return data.hl;
    if (!Array.isArray(data?.marks)) return null;
    const names = {};
    data.marks.forEach((m, i) => (m.names || []).forEach(n => { names[n] = i; }));
    return { worlds: data.marks.map(m => ({ label: m.world, color: m.color })), names };
}

// Characters translators and models swap freely: full/half-width brackets and middle dots.
const LOOSE_CHARS = { '(': '[(（]', '（': '[(（]', ')': '[)）]', '）': '[)）]', '・': '[・·･]', '·': '[・·･]', '･': '[・·･]' };

/** Spacing and bracket width are ignored, so a translator's "아델 스타인" still matches "아델스타인". */
function loosePattern(name) {
    return [...name].filter(ch => !/\s/.test(ch)).map(ch => LOOSE_CHARS[ch] || escapeRegex(ch)).join('\\s*');
}

/**
 * Older messages (saved without tags) and ST builds without hooks: wrap the stored names in <mark>
 * inside already-drawn content (text nodes only). A spelling used by two worlds is coloured per
 * occurrence when the count still matches the original text, and left plain otherwise.
 */
export function applyHighlights(root, hl) {
    if (!hl?.names) return;
    const entries = Object.entries(hl.names)
        .filter(([name]) => name.length >= MIN_NAME_LENGTH)
        .sort((a, b) => b[0].length - a[0].length);
    if (!entries.length) return;
    const pattern = new RegExp(entries.map(([name]) => `(${loosePattern(name)})`).join('|'), 'g');

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: node => (node.parentElement?.closest('code, pre, mark') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const found = []; // [{ node, matches: [{ match, entry }] }]
    const counts = new Map();
    while (walker.nextNode()) {
        const node = walker.currentNode;
        const matches = [...node.nodeValue.matchAll(pattern)].map(match => {
            const entry = entries[match.slice(1).findIndex(g => g !== undefined)];
            counts.set(entry[0], (counts.get(entry[0]) || 0) + 1);
            return { match, entry };
        });
        if (matches.length) found.push({ node, matches });
    }

    const used = new Map();
    const worldOf = ([name, value]) => {
        if (!Array.isArray(value)) return value;
        if (counts.get(name) !== value.length) return -1; // text changed (translation): can't tell which world
        const k = used.get(name) || 0;
        used.set(name, k + 1);
        return value[k];
    };

    for (const { node, matches } of found) {
        const text = node.nodeValue;
        const parts = [];
        let last = 0;
        for (const { match, entry } of matches) {
            const idx = worldOf(entry);
            const world = hl.worlds?.[idx];
            if (!world) continue;
            if (match.index > last) parts.push(text.slice(last, match.index));
            parts.push(h('mark.xo-hl', { title: world.label, style: `--xo-hl: ${hexToRgba(world.color, 0.55)}` }, match[0]));
            last = match.index + match[0].length;
        }
        if (!parts.length) continue;
        parts.push(text.slice(last));
        node.replaceWith(...parts);
    }
}
