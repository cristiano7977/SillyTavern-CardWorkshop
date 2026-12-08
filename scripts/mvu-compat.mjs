// Optional upstream integration: MVU_ROOT must contain the pinned official source + npm dependencies.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { newStudioProject, addRevision } from '../src/studio-model.js';
import { compileWorld } from '../src/studio-export.js';
import { mvuAssets, updateBlock, MVU_VERSION } from '../src/mvu.js';
const root = process.env.MVU_ROOT;
if (!root) throw new Error('Set MVU_ROOT to an official MagVarUpdate checkout with dependencies installed.');
const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
if (commit !== MVU_VERSION) throw new Error(`Expected official MVU ${MVU_VERSION}; got ${commit}`);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-mvu-compat-'));
const p = newStudioProject(); p.mvu.enabled = true;
addRevision(p, 'world', { title: '雨城', content: '海边旧城' });
const fixture = { world: compileWorld(p), assets: mvuAssets(p.mvu), patch: updateBlock({ '角色.信任': 90, '世界.地点': '码头' }, p.mvu), legacy: updateBlock({ '角色.信任': 20, '世界.地点': '钟楼' }, { ...p.mvu, dialect: 'legacy' }) };
const fixturePath = path.join(temp, 'fixture.json'); fs.writeFileSync(fixturePath, JSON.stringify(fixture));
const name = `cw_compat_${Date.now()}.test.ts`, testPath = path.join(root, 'tests', name);
fs.copyFileSync(new URL('../tests/mvu-upstream.fixture.ts', import.meta.url), testPath);
const config = { preset: 'ts-jest', testEnvironment: 'jsdom', testEnvironmentOptions: { customExportConditions: ['node', 'node-addons'] }, rootDir: root, testMatch: [`**/${name}`], transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: path.join(root, 'tsconfig.test.json'), diagnostics: false }] }, moduleNameMapper: { '^@/(.*)\\?raw$': '<rootDir>/tests/mocks/rawTextMock.ts', '\\.txt\\?raw$': '<rootDir>/tests/mocks/rawTextMock.ts', '^@util/(.*)$': '<rootDir>/util/$1', '^@/(.*)$': '<rootDir>/src/$1' }, setupFiles: ['jest-localstorage-mock'], setupFilesAfterEnv: ['<rootDir>/tests/setup.ts'] };
try {
    const result = spawnSync(process.execPath, ['node_modules/jest/bin/jest.js', '--runInBand', '--config', JSON.stringify(config)], { cwd: root, stdio: 'inherit', env: { ...process.env, CW_MVU_FIXTURE: fixturePath } });
    process.exitCode = result.status || 0;
} finally { fs.unlinkSync(testPath); }
