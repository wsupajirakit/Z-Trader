import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import { AccountService } from '../account/account.service';
import { GoldAutomateService } from '../gold/gold-automate.service';
import {
    BUILT_IN_PROFILES,
    parseProfileValues,
    resolveProfile,
    strategySessions,
    type ProfileStrategy,
    type RiskProfileValues,
    type SettingsBody,
} from './risk-profile-values';
import { RiskProfile, RiskProfileDocument } from './schemas/risk-profile.schema';
import type { CreateRiskProfileDto, UpdateRiskProfileDto } from './risk-profiles.dto';

export interface RiskProfileView {
    id: string;
    name: string;
    description: string;
    builtIn: boolean;
    values: RiskProfileValues;
    /** the settings this profile would set for the current balance; null when a % needs a balance we do not have */
    resolved: SettingsBody | null;
    createdBy: string | null;
    updatedAt: string | null;
}

@Injectable()
export class RiskProfilesService {
    constructor(
        @InjectModel(RiskProfile.name) private readonly model: Model<RiskProfileDocument>,
        private readonly automate: GoldAutomateService,
        private readonly account: AccountService,
    ) {}

    async list(): Promise<{
        balance: number | null;
        active: ReturnType<GoldAutomateService['riskProfileState']>;
        profiles: RiskProfileView[];
    }> {
        const { balance } = await this.account.summary();
        const custom = await this.model.find().sort({ name: 1 }).lean();
        const profiles: RiskProfileView[] = [
            ...BUILT_IN_PROFILES.map((p) => ({
                id: p.id,
                name: p.name,
                description: p.description,
                builtIn: true,
                values: p.values,
                resolved: resolveProfile(p.values, balance),
                createdBy: null,
                updatedAt: null,
            })),
            ...custom.map((d) => ({
                id: String(d._id),
                name: d.name,
                description: d.description ?? '',
                builtIn: false,
                values: d.values,
                resolved: resolveProfile(d.values, balance),
                createdBy: d.createdBy,
                updatedAt: d.updatedAt ? new Date(d.updatedAt).toISOString() : null,
            })),
        ];
        return { balance, active: this.automate.riskProfileState(), profiles };
    }

    async create(dto: CreateRiskProfileDto, username: string): Promise<RiskProfileView> {
        const values = parseProfileValues(dto.values);
        this.assertNotBuiltInName(dto.name);
        try {
            const doc = await this.model.create({
                name: dto.name.trim(),
                description: dto.description?.trim() ?? '',
                values,
                createdBy: username,
                updatedBy: username,
            });
            return this.view(doc.toObject(), (await this.account.summary()).balance);
        } catch (e: any) {
            if (e?.code === 11000) throw new ConflictException('A risk profile with this name already exists');
            throw e;
        }
    }

    async update(id: string, dto: UpdateRiskProfileDto, username: string): Promise<RiskProfileView> {
        if (id.startsWith('builtin:')) throw new BadRequestException('Built-in profiles cannot be changed');
        const doc = await this.find(id);
        if (dto.name !== undefined) {
            this.assertNotBuiltInName(dto.name);
            doc.name = dto.name.trim();
        }
        if (dto.description !== undefined) doc.description = dto.description.trim();
        if (dto.values !== undefined) {
            doc.values = parseProfileValues(dto.values);
            doc.markModified('values');
        }
        doc.updatedBy = username;
        try {
            await doc.save();
        } catch (e: any) {
            if (e?.code === 11000) throw new ConflictException('A risk profile with this name already exists');
            throw e;
        }
        return this.view(doc.toObject(), (await this.account.summary()).balance);
    }

    async remove(id: string): Promise<{ deleted: true }> {
        if (id.startsWith('builtin:')) throw new BadRequestException('Built-in profiles cannot be deleted');
        const doc = await this.find(id);
        await doc.deleteOne();
        return { deleted: true };
    }

    /**
     * Resolve against the live balance and apply through setSettings (validated all-or-nothing,
     * persisted): the limits, and the AI, the rules and the selection when the profile carries
     * them. The loop is never started here.
     */
    async apply(id: string): Promise<{
        profile: { id: string; name: string };
        applied: SettingsBody;
        strategy: ProfileStrategy | null;
        /** what was applied differently from the profile, and why (an AI check without its key) */
        notes: string[];
        settings: unknown;
    }> {
        const { id: pid, name, values } = await this.profileById(id);
        // What a running loop trades changes only by stopping it first. Checked before anything is
        // set, so that the profile applies whole or not at all; a profile whose selection is the one
        // already running changes nothing there and may be applied (its limits apply at once).
        if (
            values.strategy &&
            this.automate.isEnabled() &&
            !this.automate.selectionIs(
                values.strategy.modes,
                values.strategy.instruments,
                strategySessions(values.strategy),
            )
        ) {
            throw new ConflictException(
                'Stop the loop first: this profile also sets the modes, instruments and intraday sessions it trades',
            );
        }
        const { balance } = await this.account.summary(0);
        const body = resolveProfile(values, balance);
        if (!body) {
            throw new BadRequestException(
                'This profile uses a % of the account balance, and the balance is not available (cTrader not connected)',
            );
        }
        // A profile that asks for the AI check on a service that cannot run it still applies: the
        // limits must not wait for an API key. It goes on with the rules alone, and says so.
        const notes: string[] = [];
        if (body.ai_mode !== undefined && body.ai_mode !== 'off') {
            const blocker = this.automate.aiAssistBlocker();
            if (blocker) {
                body.ai_mode = 'off';
                delete body.ai_strictness;
                notes.push(`This profile uses the AI check, but ${blocker}: applied with the AI off.`);
            }
        }
        const settings = this.automate.setSettings(body, { riskProfile: { id: pid, name, applied: body } });
        // the selection only: the loop is not started here, the owner presses Start
        if (values.strategy && !this.automate.isEnabled()) {
            this.automate.setSelection(
                values.strategy.modes,
                values.strategy.instruments,
                strategySessions(values.strategy),
            );
        }
        return { profile: { id: pid, name }, applied: body, strategy: values.strategy ?? null, notes, settings };
    }

    private async profileById(id: string): Promise<{ id: string; name: string; values: RiskProfileValues }> {
        const builtIn = BUILT_IN_PROFILES.find((p) => p.id === id);
        if (builtIn) return { id: builtIn.id, name: builtIn.name, values: builtIn.values };
        const doc = await this.find(id);
        return { id: String(doc._id), name: doc.name, values: doc.values };
    }

    private async find(id: string): Promise<RiskProfileDocument> {
        if (!isValidObjectId(id)) throw new NotFoundException('Risk profile not found');
        const doc = await this.model.findById(id);
        if (!doc) throw new NotFoundException('Risk profile not found');
        return doc;
    }

    private assertNotBuiltInName(name: string) {
        const n = name.trim().toLowerCase();
        if (BUILT_IN_PROFILES.some((p) => p.name.toLowerCase() === n)) {
            throw new ConflictException('This name belongs to a built-in profile');
        }
    }

    private view(d: any, balance: number | null): RiskProfileView {
        return {
            id: String(d._id),
            name: d.name,
            description: d.description ?? '',
            builtIn: false,
            values: d.values,
            resolved: resolveProfile(d.values, balance),
            createdBy: d.createdBy,
            updatedAt: d.updatedAt ? new Date(d.updatedAt).toISOString() : null,
        };
    }
}
