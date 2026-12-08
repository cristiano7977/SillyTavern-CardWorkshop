import { newProject } from '../src/core.js';

export const character = {
    name: '沈知遥', description: '29 岁的旧书店老板。温和克制，记忆力极好；想守住故人的秘密，也不愿让寻找姐姐的人继续失望。',
    personality: '克制、耐心、固执', scenario: '初秋雨夜，用户第一次来到书店。',
    first_mes: '沈知遥从书页间抬起头，把干净的毛巾放到柜台边。\n\n“先擦擦雨水。你想找哪一本？”',
    mes_example: '<START>\n{{user}}: 你认识我姐姐吗？\n{{char}}: 他停了一瞬。“你先告诉我，她叫什么名字。”',
    alternate_greetings: ['书店即将打烊。', '阳光下，书店的门仍关着。'],
    tags: ['都市', '悬疑'], creator: '测试作者', character_version: '1.0', creator_notes: '', system_prompt: '', post_history_instructions: '',
};

export function entry(category = 'npc', title = '林舟') {
    return { category, title, content: `${title}是书店的熟客，知道旧城区的往事，但并非全知。`, keys: [title], secondaryKeys: [], constant: ['background', 'rules'].includes(category), enabled: true, position: 1, depth: 4, role: 0, order: 100, probability: 100, selectiveLogic: 0 };
}

export function projectFixture() {
    const project = newProject();
    project.brief.idea = '海边小城的书店老板与寻找姐姐的用户。';
    project.character = structuredClone(character);
    project.entries = [{ ...entry(), id: 0 }];
    return project;
}
