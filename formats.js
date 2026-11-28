// Output formats the user can pick in the topic box. Labels are UI (Korean); `lines` is read by the model (English).
// Every format starts with "# Title" and keeps the <wN> name tags, so highlighting works the same everywhere.

const TITLE = '- Begin with an original title in exactly this format: # Title';

/** @type {{ id: string, label: string, icon: string, lines: (story: object) => string[] }[]} */
export const FORMATS = [
    {
        id: 'story',
        label: '소설',
        icon: 'book-open',
        lines: story => [
            story.episodesMin === story.episodesMax
                ? `- Write the story as narrative prose, structured into ${story.episodesMin} episodes.`
                : `- Write the story as narrative prose, structured into ${story.episodesMin} to ${story.episodesMax} episodes.`,
            `- Each episode must be at least ${story.wordsPerEpisode} words and consist of multiple paragraphs.`,
            '- The first episode shows how the worlds come together. Do not spend it on explanations; put the people straight into the situation.',
            '- Later episodes may jump hours, days or longer, and should differ in place, mood and what is at stake.',
            '- Something must happen and change in every episode through actions, decisions, dialogue, complications and consequences.',
            TITLE,
            '- Begin every episode exactly in this format: ###[ Episode 01 / Thematic Title💛 ] (change the number, the thematic title and the fitting emoji for each episode).',
            '- Separate every episode with a horizontal rule (---).',
        ],
    },
    {
        id: 'chat',
        label: '단톡방',
        icon: 'comments',
        lines: story => [
            '- Write it as the log of a group messenger chat room that the people from these worlds have ended up in together.',
            '- One message per line in exactly this format: **Name**: message',
            '- Everyone types in their own voice: speed, politeness, emoji and sticker habits, typos, how long they take to reply, who leaves others on read.',
            '- Use short system lines in italics for what the app shows (*someone joined*, *a photo was sent*, a time jump). No narration outside of those.',
            `- At least ${totalWords(story)} words in total.`,
            TITLE.replace('title', 'chat room name'),
        ],
    },
    {
        id: 'board',
        label: '커뮤',
        icon: 'clipboard-list',
        lines: story => [
            '- Write it as a thread on an online community board that exists where these worlds overlap.',
            '- Start with the post: a title line, the poster\'s handle, then the body. Then a numbered list of comments and replies from the others (and bystanders if it helps).',
            '- Handles are in-character nicknames; who is behind each one should be guessable from how they write. Real names appear when people call each other out.',
            '- Let the thread move: replies to replies, people arguing, someone getting exposed, the poster editing the post.',
            `- At least ${totalWords(story)} words in total.`,
            TITLE.replace('title', 'thread title'),
        ],
    },
    {
        id: 'interview',
        label: '인터뷰',
        icon: 'microphone',
        lines: story => [
            '- Write it as a joint interview in which people from these worlds are questioned together.',
            '- Each question as a line starting with **Q.** and each answer in exactly this format: **Name**: answer',
            '- 6 to 10 questions that fit the request. People react to, interrupt and contradict each other\'s answers.',
            '- Brief stage directions in italics are allowed (*looks away*, *the room goes quiet*). No other narration.',
            `- At least ${totalWords(story)} words in total.`,
            TITLE,
        ],
    },
    {
        id: 'versus',
        label: '밸런스게임',
        icon: 'scale-balanced',
        lines: story => [
            '- Write it as a round-based either-or game played by the people from these worlds.',
            '- 5 to 8 rounds. Begin every round exactly in this format: ### Round 01 / Option A vs Option B',
            '- The dilemmas are tailored to these people and to the request. In every round each participant picks a side and defends it in their own voice, as **Name**: line, and they push back on each other.',
            '- Close each round with a one-line result in italics.',
            `- At least ${totalWords(story)} words in total.`,
            TITLE,
        ],
    },
];

function totalWords(story) {
    return story.episodesMin * story.wordsPerEpisode;
}

export function getFormat(id) {
    return FORMATS.find(f => f.id === id) || FORMATS[0];
}
