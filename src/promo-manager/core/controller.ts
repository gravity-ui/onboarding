import {createDebounceHandler} from '../../debounce';
import {Logger, createLogger} from '../../logger';
import type {
    PromoBaseState as BaseState,
    ConditionHelper,
    Conditions,
    EventTypes,
    EventsMap,
    Helpers,
    InitPromoManagerOptions,
    Nullable,
    ProgressInfoConfig,
    PromoProgressState as ProgressState,
    PromoGroupSlug,
    PromoManagerStatus,
    PromoOptions,
    PromoSlug,
    PromoState,
    PromoStatus,
} from './types';
import {getConditions} from './utils/getConditions';
import {getHelpers} from './utils/getHelpers';
import {checkCondition} from './condition/condition-checker';

import * as defaultConditionHelpers from './condition/condition-helpers';

import {EventEmitter} from '../../event-emitter';
import {EventsMap as OnboardingEventsMap} from '../../types';
import {Controller as OnboardingController} from '../../controller';

type Listener = () => void;

const defaultBaseState = {
    activePromo: null,
    activeQueue: [],
};

const defaultProgressState: ProgressState = {
    finishedPromos: [],
    progressInfoByPromo: {},
};

const defaultInitOptions: InitPromoManagerOptions = {
    initType: 'timeout',
    timeout: 0,
};

const defaultLoggerOptions = {
    context: 'Promo manager',
};

const delay = (timeout: number) =>
    new Promise<void>((resolve) => {
        setTimeout(resolve, timeout);
    });

export class Controller {
    options: PromoOptions;
    state: PromoState;
    conditions: Conditions;
    conditionHelpers: Record<string, ConditionHelper>;
    helpers: Helpers;
    stateListeners: Set<Listener>;
    promoPresets = new Set<string>();

    events: EventEmitter<EventTypes, EventsMap, any>;

    triggersMap: Record<string, PromoSlug[]>;

    progressStatePromise?: Promise<Partial<ProgressState>>;
    initPromise: Promise<void> | undefined;
    saveProgress: () => void;
    logger: Logger;
    dateNow: () => number;

    private status: PromoManagerStatus;
    private initializationPromise?: Promise<void>;
    private initializationResolve: (() => void) | undefined;
    private startRequestVersions = new Map<PromoSlug, number>();
    private initEventResolve: (() => void) | undefined;
    private initGeneration = 0;

    constructor(options: PromoOptions) {
        this.options = options;
        this.options.config.init = options.config.init ?? defaultInitOptions;

        this.status = 'idle';

        this.logger = createLogger({
            ...defaultLoggerOptions,
            ...this.options.logger,
        });
        this.logger.debug('Initialization started');

        this.dateNow = options.dateNow ?? Date.now;

        this.state = JSON.parse(
            JSON.stringify({
                base: defaultBaseState,
                progress: options.progressState
                    ? {
                          ...defaultProgressState,
                          ...options.progressState,
                      }
                    : undefined,
            }),
        ) as PromoState;

        if (!options.progressState) {
            this.fetchProgressState().catch((error) => {
                this.logger.error(error);
            });
        }

        this.conditionHelpers = {
            ...defaultConditionHelpers,
            ...this.options.conditionHelpers,
        };

        this.stateListeners = new Set();
        this.triggersMap = {};
        this.events = new EventEmitter<EventTypes, EventsMap, any>();

        this.conditions = getConditions(options.config.promoGroups);
        this.helpers = getHelpers(options.config.promoGroups);

        this.createInitPromise();

        // For timeout-based init the background cycle starts immediately.
        if (this.options.config.init.initType === 'timeout') {
            this.ensureInit().catch((error) => {
                this.logger.error(error);
            });
        }

        if (options.debugMode) {
            this.enterDebugMode();
        }

        this.initEventMap();

        if (this.options.plugins) {
            for (const plugin of this.options.plugins) {
                plugin.apply({promoManager: this});
                this.logger.debug('Init promoManager plugin', plugin.name);
            }
        }

        if (this.options.onboarding) {
            this.initOnboardingIntegration();
        }

        this.saveProgress = createDebounceHandler(async () => {
            this.logger.debug('Save progress');
            try {
                this.assertProgressLoaded();
                await this.options.onSave.progress(this.state.progress);
            } catch (error) {
                this.logger.error(error);
            }
        }, 100);

        this.logger.debug('Initialization started');
    }

    enterDebugMode = () => {
        // @ts-ignore
        window.promoManager = this;
        this.logger.debug('Controller available as window.promoManager', this);
    };

    ensureInit = async () => {
        if (this.status === 'initialized') {
            return;
        }

        if (!this.initializationPromise) {
            const generation = this.initGeneration;
            let outerResolve!: () => void;
            this.initializationPromise = new Promise<void>((resolve) => {
                outerResolve = resolve;
            });
            this.initializationResolve = outerResolve;

            (async () => {
                try {
                    await this.initPromise;
                    if (generation === this.initGeneration) {
                        this.status = 'initialized';
                        this.events.emit('init', {});
                        this.logger.debug('Initialized');
                        try {
                            this.triggerNextPromo();
                        } catch (triggerError) {
                            this.logger.error(triggerError);
                        }
                    }
                } finally {
                    if (generation === this.initGeneration) {
                        outerResolve();
                    }
                }
            })();
        }

        await this.initializationPromise;
    };

    reinitialize = () => {
        this.invalidateBaseState();

        this.initGeneration++;

        this.createInitPromise();
        this.status = 'idle';

        const prevResolve = this.initializationResolve;
        this.initializationPromise = undefined;
        this.initializationResolve = undefined;

        this.ensureInit().catch((error) => {
            this.logger.error(error);
        });

        prevResolve?.();
    };

    requestStart = async (slug: Nullable<PromoSlug>) => {
        this.logger.debug('Request start preset', slug);
        if (!slug || this.isInactiveTemporaryPreset(slug)) {
            return false;
        }

        // Skip, finish and cancel invalidate requests waiting for progress, init or activation.
        const requestVersion = this.startRequestVersions.get(slug);

        if (!this.state.progress) {
            await this.fetchProgressState();
        }

        if (requestVersion !== this.startRequestVersions.get(slug)) {
            return false;
        }

        if (this.state.base.activePromo === slug) {
            return true;
        }

        if (!this.isAbleToRun(slug)) {
            this.logger.debug('Not able to run promo', slug);
            return false;
        }

        this.addPromoToActiveQueue(slug);

        await this.ensureInit();

        if (requestVersion !== this.startRequestVersions.get(slug)) {
            return false;
        }

        await this.triggerNextPromo();

        return (
            requestVersion === this.startRequestVersions.get(slug) &&
            this.state.base.activePromo === slug
        );
    };

    finishPromo = (slug: Nullable<PromoSlug>, closeActiveTimeout = 0) => {
        this.logger.debug('Finish promo', slug);
        if (!slug) {
            return;
        }

        this.invalidateStartRequests(slug);
        this.stateActions.removeFromQueue(slug);

        this.runWithProgress(() => {
            if (this.getPromoStatus(slug) === 'finished') {
                return;
            }

            this.stateActions.addPromoToFinished(slug);
            this.updateProgressInfo(slug);
            this.closePromoWithTimeout(slug, closeActiveTimeout);

            this.events.emit('finishPromo', {slug});
        });
    };

    cancelPromo = (slug: Nullable<PromoSlug>, closeActiveTimeout = 0) => {
        this.logger.debug('Cancel promo', slug);
        if (!slug) {
            return;
        }

        this.invalidateStartRequests(slug);
        this.stateActions.removeFromQueue(slug);

        this.runWithProgress(() => {
            this.updateProgressInfo(slug);
            this.closePromoWithTimeout(slug, closeActiveTimeout);

            this.events.emit('cancelPromo', {slug});
        });
    };

    skipPromo = (slug: Nullable<PromoSlug>) => {
        this.logger.debug('Skip promo run', slug);
        if (!slug) {
            return;
        }

        this.invalidateStartRequests(slug);

        if (this.isActive(slug)) {
            this.closePromo(slug);
            return;
        }

        if (this.isPending(slug)) {
            this.stateActions.removeFromQueue(slug);
        }

        this.emitChange();
    };

    getPromoStatus = (slug: PromoSlug): PromoStatus => {
        if (!this.state.progress) {
            return 'forbidden';
        }

        if (this.isActive(slug)) {
            return 'active';
        }

        if (this.isFinished(slug) || this.isCancelled(slug)) {
            if (!this.isPromoRepeatable(slug)) {
                return 'finished';
            }

            if (this.checkPromoConditions(slug)) {
                return 'canReRun';
            } else {
                return 'forbidden';
            }
        }

        if (this.isPending(slug)) {
            return 'pending';
        }

        if (!this.checkPromoConditions(slug)) {
            return 'forbidden';
        }

        return 'canRun';
    };

    getActivePromo = (promoGroup?: PromoGroupSlug): Nullable<PromoSlug> => {
        const activePromo = this.state.base.activePromo;

        if (!promoGroup) return activePromo;

        return this.getGroupBySlug(activePromo) === promoGroup ? activePromo : null;
    };

    subscribe = (listener: Listener) => {
        this.stateListeners.add(listener);

        return () => {
            this.stateListeners.delete(listener);
        };
    };

    updateProgressInfo(slug: Nullable<PromoSlug>) {
        if (!slug) {
            return;
        }

        this.assertProgressLoaded();

        const type = this.getGroupBySlug(slug);

        if (!type) {
            return;
        }

        const info = {
            lastCallTime: this.dateNow(),
        };

        this.stateActions.updateProgressInfoByPromo(slug, info);

        this.emitChange();
        this.saveProgress();
    }

    async resetToDefaultState() {
        this.state.progress = JSON.parse(JSON.stringify(defaultProgressState)) as ProgressState;

        if (this.options.onboarding) {
            await this.options.onboarding
                .getInstance()
                .resetPresetProgress([...this.promoPresets], {removeFromSuggested: true});
        }

        this.state.base = {activePromo: null, activeQueue: []};
        for (const slug of [...this.startRequestVersions.keys()]) {
            this.invalidateStartRequests(slug);
        }

        this.emitChange();
        this.saveProgress();
    }

    getPromoMeta = (slug: Nullable<PromoSlug>) => {
        if (!slug) {
            return {};
        }

        return this.helpers.metaBySlug[slug] || {};
    };

    getGroupBySlug = (slug: Nullable<PromoSlug>): Nullable<PromoGroupSlug> => {
        if (!slug) {
            return null;
        }

        return this.helpers.typeBySlug[slug];
    };

    sendEvent = async (eventName: string) => {
        const initOptions = this.options.config.init;
        if (initOptions?.initType === 'event' && eventName === initOptions.event) {
            this.initEventResolve?.();
        }

        if (!this.triggersMap[eventName]) {
            return;
        }

        const requests: Promise<boolean>[] = [];
        for (const promoSlug of this.triggersMap[eventName]) {
            if (this.options.onboarding?.getInstance().isTemporaryPreset(promoSlug)) {
                continue;
            }

            const promo = this.helpers.promoBySlug[promoSlug];

            const timeout = promo.trigger?.timeout;
            if (timeout) {
                (async () => {
                    await delay(timeout);
                    await this.requestStart(promoSlug);
                })();
            } else {
                requests.push(this.requestStart(promoSlug));
            }
        }

        await Promise.all(requests);
    };

    invalidateBaseState = () => {
        const activePromo = this.state.base.activePromo;
        const previousPromos = [activePromo, ...this.state.base.activeQueue];

        const promoToValidate = previousPromos.filter(
            (slug): slug is string =>
                slug !== null &&
                slug !== activePromo &&
                !this.isInactiveTemporaryPreset(slug) &&
                this.isAbleToRun(slug),
        );

        this.state.base = {activePromo: null, activeQueue: []};

        if (activePromo) {
            this.stateActions.setActivePromo(activePromo);
        }

        promoToValidate.forEach((slug) => this.addPromoToActiveQueue(slug));
        previousPromos.forEach((slug) => {
            if (slug && slug !== activePromo && !this.isPending(slug)) {
                this.invalidateStartRequests(slug);
            }
        });

        this.emitChange();
    };

    private createInitPromise = () => {
        const initOptions = this.options.config.init ?? defaultInitOptions;

        if (initOptions.initType === 'timeout') {
            this.initPromise = delay(initOptions.timeout);
        } else {
            let eventFired = false;
            const eventPromise = new Promise<void>((resolve) => {
                this.initEventResolve = () => {
                    eventFired = true;
                    resolve();
                };
            });
            const fallback = delay(initOptions.timeout).then(() => {
                if (!eventFired) {
                    this.logger.debug(
                        `PromoManager: init() was not called within ${initOptions.timeout}ms — ` +
                            'activating via timeout fallback.',
                    );
                }
            });
            this.initPromise = Promise.race([eventPromise, fallback]);
        }
    };

    private checkPromoConditions = (slug: PromoSlug): boolean => {
        this.logger.debug('Promo', slug, 'Check conditions');
        const group = this.getGroupBySlug(slug);

        if (!group) {
            return false;
        }

        if (!this.checkConstraints(slug, group)) {
            this.logger.debug(`Not pass constraints`);
            return false;
        }

        const conditionsForType = this.conditions.typeConditions[group] ?? [];
        const conditionsForSlug = this.conditions.promoConditions[slug] ?? [];

        const resultForGroup = checkCondition(
            this.state,
            {
                promoGroup: group,
                currentDate: this.dateNow(),
                helpers: this.conditionHelpers,
                config: this.options.config,
            },
            conditionsForType,
            this.logger,
        );
        this.logger.debug('Result for group', resultForGroup);

        const resultForPromo = checkCondition(
            this.state,
            {
                promoGroup: group,
                promoSlug: slug,
                currentDate: this.dateNow(),
                helpers: this.conditionHelpers,
                config: this.options.config,
            },
            conditionsForSlug,
            this.logger,
        );
        this.logger.debug('Result for promo', resultForPromo);

        return resultForGroup && resultForPromo;
    };

    private async fetchProgressState() {
        if (!this.progressStatePromise) {
            this.progressStatePromise = this.options.getProgressState();
        }

        try {
            const newProgressState = await this.progressStatePromise;

            this.state.progress = JSON.parse(
                JSON.stringify({
                    ...defaultProgressState,
                    ...newProgressState,
                }),
            ) as ProgressState;
        } catch {
            throw new Error('Progress data loading error');
        }
    }

    private invalidateStartRequests = (slug: PromoSlug) => {
        this.startRequestVersions.set(slug, (this.startRequestVersions.get(slug) ?? 0) + 1);
    };

    private runWithProgress = (action: () => void) => {
        if (this.state.progress) {
            action();
            return;
        }

        this.fetchProgressState()
            .then(action)
            .catch((error) => {
                this.logger.error(error);
            });
    };

    private initEventMap = () => {
        for (const group of this.options.config.promoGroups) {
            for (const promo of group.promos) {
                if (promo.trigger) {
                    const triggerEvent = promo.trigger.on;

                    if (!this.triggersMap[triggerEvent]) {
                        this.triggersMap[triggerEvent] = [];
                    }
                    this.triggersMap[triggerEvent].push(promo.slug);
                }
            }
        }
    };

    private getOnboardingGroupSlugs = (): string[] => {
        const {groupSlug} = this.options.onboarding!;
        return Array.isArray(groupSlug) ? groupSlug : [groupSlug];
    };

    private initOnboardingIntegration = async () => {
        if (!this.options.onboarding) {
            return;
        }

        const groupSlugs = this.getOnboardingGroupSlugs();

        const promoGroupsToIntegrate = groupSlugs.map((slug) =>
            this.options.config.promoGroups.find((g) => g.slug === slug),
        );

        for (let i = 0; i < groupSlugs.length; i++) {
            if (!promoGroupsToIntegrate[i]) {
                this.logger.error(
                    `Promo group for onboarding integration with slug "${groupSlugs[i]}" not found in promo manager config`,
                );
                return;
            }
        }

        const instance = this.options.onboarding.getInstance();

        const presetMode = this.options.onboarding.mode === 'preset';

        for (const [presetKey, preset] of Object.entries(instance.options.config.presets)) {
            const isPromoPreset =
                preset?.type !== 'internal' && preset?.visibility === 'alwaysHidden';

            if (!isPromoPreset) {
                continue;
            }

            this.promoPresets.add(presetKey);

            if (presetMode) {
                continue;
            }

            const hasPromo = promoGroupsToIntegrate.some((group) =>
                group?.promos.some((promo) => promo.slug === presetKey),
            );

            if (!hasPromo) {
                promoGroupsToIntegrate[0]?.promos.push({
                    slug: presetKey,
                    conditions: [],
                });
            }
        }

        this.conditions = getConditions(this.options.config.promoGroups);
        this.helpers = getHelpers(this.options.config.promoGroups);

        let finishedVisiblePromo: string | undefined;

        instance.events.subscribe(
            'finishPreset',
            ({preset}: OnboardingEventsMap['finishPreset']) => {
                if (!this.promoPresets.has(preset) || !this.getGroupBySlug(preset)) return;

                const {hint} = instance.hintStore.state;

                if (
                    instance.isTemporaryPreset(preset) &&
                    hint?.preset === preset &&
                    hint.step.passMode === 'onShowHint'
                ) {
                    finishedVisiblePromo = preset;
                } else {
                    this.finishPromo(preset);
                }
            },
        );

        instance.events.subscribe(
            'cancelPreset',
            ({preset}: OnboardingEventsMap['cancelPreset']) => {
                if (this.promoPresets.has(preset)) {
                    this.skipPromo(preset);
                }
            },
        );

        instance.events.subscribe(
            'closeHint',
            ({hint, eventSource}: OnboardingEventsMap['closeHint']) => {
                if (!this.promoPresets.has(hint.preset)) return;

                if (finishedVisiblePromo === hint.preset) {
                    finishedVisiblePromo = undefined;
                    this.finishPromo(hint.preset);
                    return;
                }

                if (
                    !presetMode &&
                    (!instance.isTemporaryPreset(hint.preset) ||
                        (eventSource !== 'stepPassed' && eventSource !== 'interrupted'))
                ) {
                    this.skipPromo(hint.preset);
                }
            },
        );

        instance.events.subscribe(
            'resetPresetProgress',
            async ({presets}: OnboardingEventsMap['resetPresetProgress']) => {
                this.resetPromoProgress(presets);
            },
        );

        if (presetMode) {
            this.applyPresetModeIntegration(instance);
        }

        instance.events.subscribe(
            'beforeShowHint',
            async ({stepData: {preset, stepSlug}}: OnboardingEventsMap['beforeShowHint']) => {
                if (!this.promoPresets.has(preset) || (presetMode && this.isActive(preset)))
                    return true;
                if (
                    (presetMode || instance.isTemporaryPreset(preset)) &&
                    !instance.state.base.activePresets.includes(preset)
                ) {
                    return false;
                }

                const requestVersion = this.startRequestVersions.get(preset);
                const result = await this.requestStart(preset);
                // An obsolete hint attempt must not skip a newer run of the same promo.
                if (requestVersion !== this.startRequestVersions.get(preset)) {
                    return false;
                }

                const currentElement = instance.reachedElements.get(stepSlug);
                if (!result || !currentElement?.isConnected) {
                    this.skipPromo(preset);
                    return false;
                }
                return true;
            },
        );

        this.logger.debug('Onboarding integration applied');
    };

    private applyPresetModeIntegration = (instance: OnboardingController<any, any, any>) => {
        instance.events.subscribe(
            'beforeSuggestPreset',
            async ({preset}: OnboardingEventsMap['beforeSuggestPreset']) => {
                if (!this.promoPresets.has(preset)) {
                    return true;
                }
                const started = await this.requestStart(preset);
                if (!started) {
                    this.skipPromo(preset);
                }
                return started;
            },
        );

        instance.events.subscribe(
            'suggestPresetCancelled',
            async ({preset}: OnboardingEventsMap['suggestPresetCancelled']) => {
                if (!this.promoPresets.has(preset)) {
                    return;
                }
                const holdsSlot = this.isActive(preset) || this.isPending(preset);
                const config = instance.options.config.presets[preset];
                const activePresets = instance.state.base.activePresets;
                const presetSlugs = config?.type === 'combined' ? config.internalPresets : [preset];
                const ranInOnboarding = presetSlugs.some((slug) => activePresets.includes(slug));

                if (holdsSlot && !ranInOnboarding) {
                    this.skipPromo(preset);
                }
            },
        );

        instance.events.subscribe(
            'runPreset',
            async ({preset}: OnboardingEventsMap['runPreset']) => {
                if (!this.promoPresets.has(preset)) {
                    return;
                }
                // Fire-and-forget: result doesn't affect the run.
                this.requestStart(preset).catch((error) => {
                    this.logger.debug('requestStart error on runPreset', error);
                });
            },
        );
    };

    private checkConstraints(slug: PromoSlug, group: PromoGroupSlug) {
        if (!this.options.config.constraints) {
            return true;
        }

        return checkCondition(
            this.state,
            {
                promoSlug: slug,
                promoGroup: group,
                currentDate: this.dateNow(),
                helpers: this.conditionHelpers,
                config: this.options.config,
            },
            this.options.config.constraints,
            this.logger,
        );
    }

    private assertProgressLoaded(): asserts this is this & {
        state: {base: BaseState; progress: ProgressState};
    } {
        if (!this.state.progress) {
            throw new Error('Promo manager progress not loaded');
        }
    }

    private isAbleToRun = (slug: PromoSlug) => {
        const status = this.getPromoStatus(slug);

        return status === 'canRun' || status === 'canReRun' || status === 'pending';
    };

    private isInactiveTemporaryPreset(slug: PromoSlug) {
        const onboarding = this.options.onboarding?.getInstance();
        return Boolean(
            onboarding?.isTemporaryPreset(slug) &&
            !onboarding.state.base.activePresets.includes(slug),
        );
    }

    private isActive = (slug: PromoSlug) => {
        return this.state.base.activePromo === slug;
    };

    private isFinished = (slug: PromoSlug) => {
        this.assertProgressLoaded();

        return this.state.progress.finishedPromos.includes(slug);
    };

    private isCancelled = (slug: PromoSlug) => {
        this.assertProgressLoaded();

        if (this.isFinished(slug)) {
            return false;
        }

        return Boolean(this.state.progress?.progressInfoByPromo[slug]);
    };

    private isPending = (slug: PromoSlug) => {
        return this.state.base.activeQueue.includes(slug);
    };

    private isPromoRepeatable = (slug: PromoSlug) => {
        const groupSlug = this.getGroupBySlug(slug);
        const group = this.options.config.promoGroups.find(
            (currentGroup) => currentGroup.slug === groupSlug,
        );

        return Boolean(
            this.helpers.promoBySlug[slug]?.repeatable ||
            group?.repeatable ||
            this.options.onboarding?.getInstance().isTemporaryPreset(slug),
        );
    };

    private activatePromo = (slug: PromoSlug) => {
        this.logger.debug('Activate promo', slug);
        this.stateActions.setActivePromo(slug);
        this.stateActions.removeFromQueue(slug);

        const groupSlug = this.getGroupBySlug(slug);

        if (groupSlug && this.options.onboarding) {
            const onboardingGroupSlugs = this.getOnboardingGroupSlugs();
            if (onboardingGroupSlugs.includes(groupSlug)) {
                const instance = this.options.onboarding.getInstance();
                const preset = instance.options.config.presets[slug];
                if (preset?.type === 'lazy') {
                    instance
                        .loadPreset(slug)
                        .catch(() => {})
                        .then(() => {
                            instance.checkReachedHints();
                        });
                } else {
                    instance.checkReachedHints();
                }
            }
        }

        this.emitChange();
    };

    private triggerNextPromo = () => {
        if (this.status !== 'initialized') {
            return;
        }

        if (this.state.base.activeQueue.length === 0 || this.state.base.activePromo !== null) {
            return;
        }

        const nextPromoSlug = this.state.base.activeQueue.find(
            (slug) => !this.isInactiveTemporaryPreset(slug) && this.checkPromoConditions(slug),
        );

        if (!nextPromoSlug) {
            return;
        }

        this.activatePromo(nextPromoSlug);
    };

    private addPromoToActiveQueue = (slug: PromoSlug) => {
        this.logger.debug('Add promo to the queue', slug);
        this.assertProgressLoaded();

        if (this.state.base.activeQueue.includes(slug) || !this.checkPromoConditions(slug)) {
            return;
        }

        this.state.base.activeQueue.push(slug);
        this.state.base.activeQueue.sort(
            (a, b) =>
                (this.helpers.prioritiesBySlug[a] ?? 0) - (this.helpers.prioritiesBySlug[b] ?? 0),
        );
    };

    private emitChange = () => {
        this.state = JSON.parse(JSON.stringify(this.state)) as PromoState;

        for (const listener of this.stateListeners) {
            listener();
        }
    };

    private closePromoWithTimeout = (slug: PromoSlug, timeout = 0) => {
        if (timeout) {
            setTimeout(() => {
                this.closePromo(slug);
            }, timeout);
        } else {
            this.closePromo(slug);
        }
    };

    private closePromo = (slug: PromoSlug) => {
        this.logger.debug('Close promo', slug);

        if (!this.isActive(slug)) {
            return;
        }

        this.stateActions.clearActive();
        this.stateActions.removeFromQueue(slug);

        this.emitChange();
        this.triggerNextPromo();
    };

    private resetPromoProgress(promoSlugs: PromoSlug[]) {
        for (const slug of promoSlugs) {
            this.stateActions.deletePromoProgress(slug);
        }

        this.emitChange();
    }

    // eslint-disable-next-line @typescript-eslint/member-ordering
    stateActions = {
        setActivePromo: (slug: string) => {
            this.state.base.activePromo = slug;
        },
        clearActive: () => {
            this.state.base.activePromo = null;
        },
        removeFromQueue: (slug: PromoSlug) => {
            this.state.base.activeQueue = this.state.base.activeQueue.filter(
                (promoSlug: PromoSlug) => promoSlug !== slug,
            );
        },
        addPromoToFinished: (slug: PromoSlug) => {
            this.assertProgressLoaded();

            if (!this.state.progress.finishedPromos.includes(slug)) {
                this.state.progress.finishedPromos = [
                    ...new Set([...this.state.progress.finishedPromos, slug]),
                ];
            }
        },
        updateProgressInfoByPromo: (slug: PromoSlug, info: ProgressInfoConfig) => {
            this.assertProgressLoaded();

            this.state.progress.progressInfoByPromo[slug] = {
                ...this.state.progress.progressInfoByPromo[slug],
                ...info,
            };
        },
        deletePromoProgress: (slug: PromoSlug) => {
            this.assertProgressLoaded();

            this.state.progress.finishedPromos = this.state.progress.finishedPromos.filter(
                (currentPromo) => currentPromo !== slug,
            );
            delete this.state.progress.progressInfoByPromo[slug];
        },
    };
}
