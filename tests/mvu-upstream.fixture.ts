// Copied into the official MVU test harness by scripts/mvu-compat.mjs.
// Host storage/events are provided by upstream's test setup; its parsers and update engine are real.
import fs from 'node:fs';
import { loadInitVarData } from '@/function/initvar/variable_init';
import { generateSchema, cleanUpMetadata } from '@/function/schema';
import { updateVariables } from '@/function/update_variables';
import { variable_events } from '@/variable_def';
const fixture = JSON.parse(fs.readFileSync(process.env.CW_MVU_FIXTURE!, 'utf8'));

async function initialize() {
    (globalThis as any).getLorebookEntries = jest.fn(async () => Object.values(fixture.world.entries));
    (globalThis as any).substitudeMacros = (s: string) => s;
    const data: any = { stat_data: {}, initialized_lorebooks: {}, schema: { type: 'object', properties: {} } };
    expect(await loadInitVarData(data, ['工坊测试'])).toBe(true);
    expect(data.stat_data.角色.信任).toBe(10);
    expect(data.stat_data.$meta.strictSet).toBe(true);
    data.schema = generateSchema(structuredClone(data.stat_data));
    data.schema.strictSet = data.stat_data.$meta.strictSet;
    cleanUpMetadata(data.stat_data);
    return data;
}
async function installGuard() {
    (globalThis as any).Mvu = { events: variable_events };
    (globalThis as any).waitGlobalInitialized = async () => {};
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    await new AsyncFunction(fixture.assets.scripts[0].content)();
}

test('official MVU reads the disabled InitVar book and applies generated JSON Patch', async () => {
    const data = await initialize(), errors: string[] = [];
    expect(Object.values(fixture.world.entries).some((e: any) => e.comment.includes('[InitVar]') && e.disable)).toBe(true);
    await updateVariables(fixture.patch, data, errors);
    expect(errors).toEqual([]);
    expect(data.stat_data.角色.信任).toBe(90);
    expect(data.stat_data.世界.地点).toBe('码头');
});
test('official MVU supports the generated legacy format with plain scalar values', async () => {
    const data = await initialize(), errors: string[] = [];
    await updateVariables(fixture.legacy, data, errors);
    expect(errors).toEqual([]); expect(data.stat_data.角色.信任).toBe(20); expect(data.stat_data.世界.地点).toBe('钟楼');
});
test('exported guard clamps the official update event before persistence', async () => {
    const data = await initialize(); await installGuard();
    await updateVariables(fixture.patch, data, []);
    expect(data.stat_data.角色.信任).toBe(15); expect(data.stat_data.世界.地点).toBe('码头');
    await updateVariables('<UpdateVariable><JSONPatch>[{"op":"replace","path":"/角色/信任","value":"bad"}]</JSONPatch></UpdateVariable>', data, []);
    expect(data.stat_data.角色.信任).toBe(15);
});
