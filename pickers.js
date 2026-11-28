// Pickers in the style of ST's own lists: bots with round profile pictures, chats like the chat history view.

import { h, icon } from './dom.js';
import { cleanText, formatDate, log } from './util.js';
import { listCharacters, listGroups, listChats, listRecentChats, avatarUrl } from './sources.js';
import { openModal, button } from './modal.js';

function avatarImg(src) {
    return h('div.rf-avatar', {}, src ? h('img', { src, loading: 'lazy', alt: '', onerror: e => e.target.remove() }) : icon('user'));
}

/**
 * Choose a character or a group.
 * @param {'char'|'group'} kind tab to open on
 * @returns {Promise<{ kind: 'char'|'group', id: string } | null>}
 */
export function pickSource(kind = 'char') {
    const search = h('input.rf-input', { type: 'search', placeholder: '이름으로 검색…' });
    const list = h('div.rf-pick-grid');
    const tabs = h('div.rf-seg');

    const draw = () => {
        const q = search.value.trim().toLowerCase();
        const items = kind === 'group'
            ? listGroups().map(g => ({ id: g.id, name: g.name, src: g.avatar }))
            : listCharacters().map(c => ({ id: c.avatar, name: c.label, src: avatarUrl(c.avatar) }));
        const shown = q ? items.filter(x => x.name.toLowerCase().includes(q)) : items;
        list.replaceChildren(...(shown.length
            ? shown.map(x => h('button.rf-pick', { type: 'button', title: x.name, onclick: () => m.close({ kind, id: x.id }) },
                avatarImg(x.src), h('span.rf-pick-name', {}, x.name)))
            : [h('div.rf-empty', {}, kind === 'group' ? '그룹이 없어요' : '찾는 캐릭터가 없어요')]));
        tabs.replaceChildren(...[['char', '캐릭터'], ['group', '그룹']].map(([k, label]) =>
            h('button', { type: 'button', className: k === kind ? 'rf-on' : '', onclick: () => { kind = k; draw(); } }, label)));
    };
    search.addEventListener('input', draw);
    draw();

    const m = openModal({
        title: '봇 고르기',
        width: '640px',
        themeButton: true,
        body: h('div.rf-stack', {}, h('div.rf-row', {}, search, tabs), list),
    });
    setTimeout(() => search.focus(), 0);
    return m.done;
}

/**
 * Choose one chat of a world, shown like ST's chat history (name, date, last message), without its buttons.
 * @returns {Promise<string|null>} chat file id
 */
export function pickChat(world) {
    const list = h('div.rf-chat-list', {}, h('div.rf-empty', {}, '불러오는 중…'));
    const m = openModal({ title: '채팅 고르기', width: '640px', themeButton: true, body: list });

    listChats(world).then(chats => {
        if (!chats.length) {
            list.replaceChildren(h('div.rf-empty', {}, '채팅이 없어요'));
            return;
        }
        list.replaceChildren(...chats.map(c => h('button.rf-chat', {
            type: 'button',
            className: `rf-chat${c.file === world.file ? ' rf-on' : ''}`,
            onclick: () => m.close(c.file),
        },
        h('div.rf-chat-top', {},
            h('span.rf-chat-name', {}, c.label),
            h('span.rf-muted', {}, c.last ? formatDate(c.last) : '')),
        c.preview ? h('div.rf-chat-preview', {}, cleanText(c.preview)) : null,
        h('div.rf-muted', {}, [c.count && `메시지 ${c.count}개`, c.size].filter(Boolean).join(' · ')))));
    }).catch(err => {
        log.error('chat list failed', err);
        list.replaceChildren(h('div.rf-empty.rf-warn', {}, '채팅 목록을 불러오지 못했어요'));
    });
    return m.done;
}

/**
 * Quick pick of the other chat: recent chats of every bot in one list (the open chat left out),
 * with saved sets and the hand-built configuration as chips on top.
 * @param {{ open: object|null, sets: {id: string, name: string}[] }} opts
 * @returns {Promise<{ type: 'chat', source: object } | { type: 'set', id: string } | { type: 'custom' } | null>}
 */
export function pickRecent({ open, sets }) {
    const list = h('div.rf-chat-list', {}, h('div.rf-empty', {}, '불러오는 중…'));
    const same = c => open && c.kind === open.kind && c.avatar === open.avatar && c.groupId === open.groupId && c.file === open.file;

    async function browse() {
        const picked = await pickSource('char');
        if (!picked) return;
        const world = picked.kind === 'group' ? { kind: 'group', groupId: picked.id, avatar: '' } : { kind: 'char', avatar: picked.id, groupId: '' };
        const file = await pickChat({ ...world, file: '' });
        if (file) m.close({ type: 'chat', source: { ...world, file } });
    }

    const chips = h('div.rf-row.rf-chips', {},
        ...sets.map(s => h('button.rf-chip', { type: 'button', title: '저장한 세트 쓰기', onclick: () => m.close({ type: 'set', id: s.id }) }, icon('layer-group'), s.name)),
        h('button.rf-chip', { type: 'button', title: '설정에서 직접 짠 구성 쓰기', onclick: () => m.close({ type: 'custom' }) }, icon('sliders'), '직접 구성'));

    const m = openModal({
        title: '함께 쓸 채팅',
        width: '640px',
        themeButton: true,
        body: h('div.rf-stack', {}, chips, list),
        actions: [button('다른 봇에서 찾기', { iconName: 'magnifying-glass', onclick: browse })],
    });

    listRecentChats().then(chats => {
        const shown = chats.filter(c => !same(c));
        list.replaceChildren(...(shown.length ? shown.map(c => h('button.rf-chat.rf-chat-row', {
            type: 'button',
            onclick: () => m.close({ type: 'chat', source: { kind: c.kind, avatar: c.avatar, groupId: c.groupId, file: c.file } }),
        },
        avatarImg(c.src),
        h('div.rf-chat-body', {},
            h('div.rf-chat-top', {},
                h('span.rf-chat-name', {}, c.name),
                h('span.rf-muted', {}, c.last ? formatDate(c.last) : '')),
            h('div.rf-muted.rf-ellipsis', {}, c.file),
            c.preview ? h('div.rf-chat-preview', {}, cleanText(c.preview)) : null)))
            : [h('div.rf-empty', {}, '최근 채팅이 없어요')]));
    }).catch(err => {
        log.error('recent chats failed', err);
        list.replaceChildren(h('div.rf-empty.rf-warn', {}, '채팅 목록을 불러오지 못했어요'));
    });
    return m.done;
}
