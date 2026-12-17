import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { loadConfig } from '../src/config/env.js';
import { tradeFeed } from '../src/logging/logger.js';
import { resumeEngine } from '../src/services/resumeEngine.js';
import { TradingEngine } from '../src/services/TradingEngine.js';

/** the loop that remembers: what start, stop, a restart and a shutdown do to what is written */
describe('RESUME_ENGINE: a loop that was running comes back after a restart', () => {
    let dir;
    let file;
    const engines = [];
    const quiet = () => {};
    const origLog = console.log;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-resume-'));
        file = path.join(dir, 'data', 'engine-state.json');
        tradeFeed.on('entry', quiet);
        console.log = quiet;
    });
    afterEach(() => {
        for (const e of engines.splice(0)) e.close();
        console.log = origLog;
        tradeFeed.off('entry', quiet);
        fs.rmSync(dir, { recursive: true, force: true });
    });

    /** a new process: a new engine on the same file */
    function boot(stateFile = file) {
        const strategy = { setMode() {}, async run() {} };
        const feed = Object.assign(new EventEmitter(), { connect() {}, close() {} });
        const engine = new TradingEngine({
            strategy,
            marketFeed: feed,
            trading: { symbols: ['XAUUSD'], mode: 'Sonic', maxPositions: 1 },
            stateFile,
        });
        engines.push(engine);
        return engine;
    }

    test('running when the process stops: running again, with the same symbols and mode', () => {
        const first = boot();
        first.start(['EURUSD', 'GBPUSD'], 'Scalper');
        first.close(); // a redeploy: the shutdown is not an operator's stop
        const second = boot();
        assert.equal(resumeEngine(second), true);
        assert.deepEqual(second.getState(), { isRunning: true, symbols: ['EURUSD', 'GBPUSD'], mode: 'Scalper' });
    });

    test('stopped by the operator: stays stopped', () => {
        const first = boot();
        first.start(['XAUUSD'], 'Sonic');
        first.stop();
        const second = boot();
        assert.equal(resumeEngine(second), false);
        assert.equal(second.getState().isRunning, false);
    });

    test('never started under this setting: off, as without it', () => {
        assert.equal(resumeEngine(boot()), false);
        assert.equal(fs.existsSync(file), false);
    });

    test('a state that cannot be read, or is not valid, leaves it off', () => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '{not json');
        assert.equal(resumeEngine(boot()), false);
        fs.writeFileSync(file, JSON.stringify({ running: true, symbols: ['bad symbol!'], mode: 'Sonic' }));
        assert.equal(resumeEngine(boot()), false);
        fs.writeFileSync(file, JSON.stringify({ running: true, symbols: ['XAUUSD'], mode: 'Nope' }));
        const e = boot();
        assert.equal(resumeEngine(e), false);
        assert.equal(e.getState().isRunning, false);
    });

    test('without a state file nothing is written', () => {
        const e = boot(null);
        e.start(['XAUUSD'], 'Sonic');
        e.stop();
        assert.equal(fs.existsSync(file), false);
    });

    test('the setting comes from RESUME_ENGINE; off (the default) has no state file', () => {
        const base = { API_TRADER_URL: 'http://service:6500', API_KEY: 'k'.repeat(40) };
        assert.equal(loadConfig(base).resume, false);
        assert.equal(loadConfig(base).stateFile, null);
        assert.equal(loadConfig({ ...base, RESUME_ENGINE: '' }).resume, false);
        const on = loadConfig({ ...base, RESUME_ENGINE: 'true', ENGINE_STATE_FILE: '/app/data/x.json' });
        assert.equal(on.resume, true);
        assert.equal(on.stateFile, '/app/data/x.json');
        // on with no file named: the default place
        assert.equal(loadConfig({ ...base, RESUME_ENGINE: 'true' }).stateFile, 'data/engine-state.json');
        // quotes and case, as a deploy tool may keep them
        for (const v of ['"true"', "'true'", 'TRUE', ' True '])
            assert.equal(loadConfig({ ...base, RESUME_ENGINE: v }).resume, true, v);
        for (const v of ['false', '"false"', '1', 'yes'])
            assert.equal(loadConfig({ ...base, RESUME_ENGINE: v }).resume, false, v);
    });

    test('off but with a file named (the server): start and stop are written all the same, so turning the setting on later keeps a running loop', () => {
        const base = { API_TRADER_URL: 'http://service:6500', API_KEY: 'k'.repeat(40) };
        const off = loadConfig({ ...base, ENGINE_STATE_FILE: '/app/data/x.json' });
        assert.equal(off.resume, false);
        assert.equal(off.stateFile, '/app/data/x.json');
        // the loop runs and the setting is off: it is written down; a deploy that brings the setting resumes it
        const first = boot();
        first.start(['XAUUSD'], 'Sonic');
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).running, true);
        first.close(); // the deploy that brings the setting
        assert.equal(resumeEngine(boot()), true);
    });
});
