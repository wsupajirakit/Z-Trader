import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CtraderService } from '../ctrader/ctrader.service';
import { errorMessage } from '../common/utils/errors';
import { DomainError } from './domain/domain-error';
import {
    DEFAULT_INSTRUMENT,
    INSTRUMENT_KEYS,
    INSTRUMENTS,
    InstrumentKey,
    InstrumentProfile,
    getProfile,
    isInstrumentKey,
} from './domain/instruments';
import { readSwap, type SwapRates } from './domain/swap';

/**
 * ตราสารที่บอทกำลังเทรด ("active instrument") + การหา symbolId บน cTrader
 *
 * - ค่าเริ่มต้นจาก env TRADE_INSTRUMENT (default XAUUSD) · เปลี่ยนได้ตอนรันจาก dashboard
 * - symbolId: env override (<profile.symbolIdEnv>) → ค่า default ของโปรไฟล์ (ทอง=41)
 *   → ค้นจาก ProtoOASymbolsListReq ด้วยชื่อ symbol (แคชไว้จนกว่าจะรีสตาร์ท)
 * - เก็บ map symbolId → profile ไว้ให้ตัวจัดการ position ดูแลไม้ทุกตราสารพร้อมกันได้
 */
@Injectable()
export class GoldInstrumentService {
    private readonly logger = new Logger(GoldInstrumentService.name);
    private runtimeKey: InstrumentKey | null = null;
    private idCache = new Map<InstrumentKey, number>();
    private idByNumber = new Map<number, InstrumentKey>();
    /** overnight swap of each instrument as the broker reported it at start-up (domain/swap.ts) */
    private swaps = new Map<InstrumentKey, SwapRates>();
    private listPromise: Promise<any[]> | null = null;
    private resolvedAll = false;

    constructor(
        private configService: ConfigService,
        private ctraderService: CtraderService,
    ) {}

    /** โปรไฟล์ของตราสารที่เลือกอยู่ตอนนี้ */
    get active(): InstrumentProfile {
        if (this.runtimeKey) return INSTRUMENTS[this.runtimeKey];
        return getProfile(this.configService.get<string>('TRADE_INSTRUMENT', DEFAULT_INSTRUMENT));
    }

    get activeKey(): InstrumentKey {
        return this.active.key;
    }

    list() {
        return INSTRUMENT_KEYS.map((k) => {
            const p = INSTRUMENTS[k];
            return {
                key: k,
                name_th: p.name_th,
                emoji: p.emoji,
                kind: p.kind,
                digits: p.digits,
                pip: p.pip,
                units_per_lot: p.unitsPerLot,
                quote_ccy: p.quoteCcy,
                daily_range_th: p.typicalDailyRange_th,
                symbol_id: this.idCache.get(k) ?? this.knownSymbolId(p),
                active: k === this.activeKey,
            };
        });
    }

    /** เปลี่ยนตราสาร — ผู้เรียก (automate) ต้องเช็คก่อนว่า loop หยุดอยู่ */
    setActive(key: string): InstrumentProfile {
        const k = (key ?? '').toUpperCase();
        if (!isInstrumentKey(k))
            throw new DomainError(`Unknown instrument "${key}" — choose one of: ${INSTRUMENT_KEYS.join(', ')}`);
        this.runtimeKey = k;
        this.logger.log(`active instrument → ${k}`);
        return INSTRUMENTS[k];
    }

    /** symbolId ที่รู้โดยไม่ต้องถาม broker (env หรือ default ของโปรไฟล์) — null = ต้องค้น */
    knownSymbolId(p: InstrumentProfile): number | null {
        const raw = this.configService.get<string>(p.symbolIdEnv);
        if (raw !== undefined && raw !== '') {
            const v = parseInt(raw, 10);
            if (Number.isFinite(v) && v > 0) return v;
        }
        return p.defaultSymbolId;
    }

    /**
     * symbolId ของตราสาร — ถามจาก cTrader ครั้งแรกแล้วแคช
     * โยน error ถ้าหาไม่เจอ (ผู้เรียกต้องไม่เทรดต่อ)
     */
    async resolveSymbolId(p: InstrumentProfile = this.active): Promise<number> {
        const cached = this.idCache.get(p.key);
        if (cached) return cached;
        const known = this.knownSymbolId(p);
        if (known) {
            this.remember(p.key, known);
            return known;
        }
        if (!this.ctraderService.isAuthorized)
            throw new DomainError(`Cannot resolve symbolId for ${p.key}: cTrader is not authorized yet`);
        const symbols = await this.symbolList();
        const hit = symbols.find((s) => String(s.symbolName ?? '').toUpperCase() === p.symbolName.toUpperCase());
        if (!hit)
            throw new Error(
                `Symbol ${p.symbolName} not found on this cTrader account (set ${p.symbolIdEnv} in env if the name differs)`,
            );
        const id = Number(hit.symbolId);
        this.remember(p.key, id);
        this.logger.log(`resolved ${p.key} → symbolId ${id}`);
        return id;
    }

    /** symbolId ที่แคชไว้แล้ว (ไม่ถาม broker) — ใช้ใน hot path เช่น onSpot */
    cachedSymbolId(p: InstrumentProfile = this.active): number | null {
        return this.idCache.get(p.key) ?? this.knownSymbolId(p);
    }

    /** โปรไฟล์จาก symbolId (เฉพาะที่เคย resolve/รู้ค่าแล้ว) — ใช้ดูแล position ทุกตราสาร */
    profileBySymbolId(symbolId: number): InstrumentProfile | null {
        const k = this.idByNumber.get(symbolId);
        if (k) return INSTRUMENTS[k];
        for (const key of INSTRUMENT_KEYS) {
            const known = this.knownSymbolId(INSTRUMENTS[key]);
            if (known === symbolId) {
                this.remember(key, known);
                return INSTRUMENTS[key];
            }
        }
        return null;
    }

    /**
     * resolve symbolId ของ "ทุก" ตราสารครั้งเดียวหลัง cTrader authorized
     *
     * ที่ต้องมี: profileBySymbolId คืน null สำหรับตราสารที่ยังไม่เคย resolve
     * → หลังรีสตาร์ท active กลับเป็น XAUUSD ไม้ FX ที่ค้างอยู่จะกลายเป็น "ไม้กำพร้า":
     *   manageOpenPositions ข้ามทิ้ง (ไม่ล็อกกันทุนที่ +1R ไม่ trail) และหน้า positions
     *   กรองออกจนคนดูเห็นว่า "ไม่มีไม้ค้าง" ทั้งที่มีจริง
     * ล้มตัวไหนข้ามตัวนั้น (broker บางเจ้าไม่มีคู่เงินครบ) แล้วให้ลองใหม่รอบหน้า
     */
    async resolveAll(): Promise<void> {
        if (this.resolvedAll || !this.ctraderService.isAuthorized) return;
        let ok = 0;
        for (const key of INSTRUMENT_KEYS) {
            if (this.idCache.has(key)) {
                ok++;
                continue;
            }
            try {
                await this.resolveSymbolId(INSTRUMENTS[key]);
                ok++;
            } catch (e) {
                this.logger.warn(
                    `Failed to resolve ${key}: ${errorMessage(e)} — positions in this instrument cannot be managed until it resolves`,
                );
            }
        }
        // ครบทุกตัวแล้วค่อยหยุดลอง — ไม่งั้นลองใหม่ทุกรอบ tick
        if (ok === INSTRUMENT_KEYS.length) {
            this.resolvedAll = true;
            this.logger.log(`Resolved symbolId for all instruments (${INSTRUMENT_KEYS.length})`);
            void this.verifyDigits();
        }
    }

    /**
     * เทียบ digits ที่ broker บอก กับ digits ที่ hardcode ไว้ใน profile — "แจ้งเตือนอย่างเดียว"
     *
     * เราปัดราคา (roundPrice) และส่ง SL/TP เป็น double ตาม profile.digits ที่เขียนตายไว้
     * (XAU 2 · EUR/GBP 5 · JPY 3) โดยไม่เคยอ่านค่าจริงจาก broker เลย ทั้งที่ ProtoOASymbolByIdRes
     * ส่งมาให้อยู่แล้ว · ถ้า broker ใช้ทศนิยมไม่เท่ากัน order จะโดนปฏิเสธหรือปัดผิดโดยไม่มีอะไรฟ้อง
     * และยังไม่เคยยิง order คู่เงินจริงสักไม้ = ข้อสันนิษฐานนี้ไม่เคยถูกตรวจ
     *
     * จงใจไม่เอาค่า broker มาใช้แทนอัตโนมัติ — เปลี่ยนการปัดราคาเงียบ ๆ อันตรายกว่าปล่อยให้คนตัดสิน
     * ตรงนี้แค่ทำให้ "ถ้าไม่ตรง จะรู้ก่อนเสียเงิน"
     */
    private async verifyDigits(): Promise<void> {
        for (const key of INSTRUMENT_KEYS) {
            const prof = INSTRUMENTS[key];
            const id = this.idCache.get(key);
            if (!id) continue;
            try {
                const res: any = await this.ctraderService.getSymbolById(id);
                const sym = (res?.symbol ?? [])[0];
                const swap = readSwap(sym);
                if (swap) {
                    this.swaps.set(key, swap);
                    this.logger.log(
                        `swap for ${key}: long ${swap.long} / short ${swap.short} ${swap.unit} per night as the broker reports it` +
                            (swap.tripleDay != null ? ` (charged three times on day ${swap.tripleDay})` : ''),
                    );
                }
                const d = sym?.digits;
                if (d == null) continue;
                if (Number(d) !== prof.digits) {
                    this.logger.error(
                        `⚠ ${key}: broker uses ${d} decimal places but the profile is set to ${prof.digits} ` +
                            '— prices/SL/TP may be rounded wrongly or rejected by the broker; check instruments.ts before trading this pair',
                    );
                } else {
                    this.logger.log(`digits for ${key} match the broker (${d})`);
                }
            } catch (e) {
                this.logger.warn(`Could not check digits for ${key}: ${errorMessage(e)}`);
            }
        }
    }

    /** overnight swap the broker reported for this instrument; null before the first sign-in */
    swapOf(key: InstrumentKey): SwapRates | null {
        return this.swaps.get(key) ?? null;
    }

    private remember(key: InstrumentKey, id: number) {
        this.idCache.set(key, id);
        this.idByNumber.set(id, key);
    }

    /** what the broker calls a symbol id, asked once per id */
    private readonly brokerNames = new Map<number, { name: string; digits: number | null }>();

    /**
     * The broker's own name and price decimals of a symbol the bot has no profile for (a position
     * opened by hand or by another program on the same account: the trade ledger lists those too).
     * null = not signed in, the broker does not list the id, or it could not be asked.
     */
    async brokerSymbol(symbolId: number): Promise<{ name: string; digits: number | null } | null> {
        const known = this.brokerNames.get(symbolId);
        if (known) return known;
        if (!this.ctraderService.isAuthorized) return null;
        try {
            const hit = (await this.symbolList()).find((s) => Number(s.symbolId) === symbolId);
            // letters, digits, dot, dash and underscore only: the name is also a filter value
            const name = String(hit?.symbolName ?? '')
                .trim()
                .replace(/[^A-Za-z0-9._-]/g, '')
                .slice(0, 24);
            if (!name) return null;
            let digits: number | null = null;
            try {
                const res: any = await this.ctraderService.getSymbolById(symbolId);
                const d = Number((res?.symbol ?? [])[0]?.digits);
                if (Number.isInteger(d) && d >= 0 && d <= 8) digits = d;
            } catch {
                // the name alone is worth having; the decimals stay as they were
            }
            const out = { name, digits };
            this.brokerNames.set(symbolId, out);
            return out;
        } catch (e) {
            this.logger.warn(`Could not ask the broker for the name of symbol ${symbolId}: ${errorMessage(e)}`);
            return null;
        }
    }

    private symbolList(): Promise<any[]> {
        if (!this.listPromise) {
            this.listPromise = this.ctraderService
                .request<any>(
                    'ProtoOASymbolsListReq',
                    {
                        ctidTraderAccountId: this.ctraderService.activeAccountId,
                        includeArchivedSymbols: false,
                    },
                    20_000,
                )
                .then((res) => (res?.symbol ?? []) as any[])
                .catch((e) => {
                    this.listPromise = null;
                    throw e;
                });
        }
        return this.listPromise;
    }
}
