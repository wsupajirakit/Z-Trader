import { tradeLog } from '../logging/logger.js';
import { parseStartPayload } from '../realtime/socket.js';

/**
 * RESUME_ENGINE=true, at start-up: starts the loop again if it was running when the process stopped
 * (a redeploy, a crash, a reboot) with the symbols and mode it had, and leaves it off if it was
 * stopped. A state that cannot be read leaves it off and says so: what was running is not known.
 *
 * @param {import('./TradingEngine.js').TradingEngine} engine
 * @returns {boolean} true when the loop was started again
 */
export function resumeEngine(engine) {
    const saved = engine.readSavedState();
    if (saved === null) return false; // never started or stopped under this setting: off, as without it
    if (saved === undefined) {
        tradeLog.error('[Exec] Could not read the saved loop state: the loop stays off');
        return false;
    }
    if (!saved.running) return false;
    const parsed = parseStartPayload({ symbols: saved.symbols, mode: saved.mode });
    if (parsed.error) {
        tradeLog.error(`[Exec] The saved loop state is not valid (${parsed.error}): the loop stays off`);
        return false;
    }
    tradeLog.info(
        `[Exec] Loop resumed after a restart (RESUME_ENGINE): ${parsed.value.symbols.join(', ')} ${parsed.value.mode}`,
    );
    engine.start(parsed.value.symbols, parsed.value.mode);
    return true;
}
