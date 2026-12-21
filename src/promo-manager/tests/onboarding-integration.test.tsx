import {Controller as OnboardingController} from '../../controller';
import {Controller} from '../core/controller';
import {testOptions} from './options';
import {getAnchorElement, getOptionsWithCombined, getOptionsWithPromo} from '../../tests/utils';
import {waitForNextTick} from './utils';
import {PromoPresetsPlugin} from '../../plugins/promo-presets';
import {MultiTabSyncPlugin} from '../../plugins/multi-tab-sync';
import {PromoTabSyncPlugin} from '../plugins/promo-tab-sync-plugin';
import type {Condition, OnboardingIntegrationOptions, PromoOptions} from '../core/types';
import type {LazyPreset} from '../../types';

const getData = () => {
    const onboardingController = new OnboardingController(
        getOptionsWithPromo({wizardState: 'hidden'}),
    );
    const options = {
        ...testOptions,
        config: {
            promoGroups: [
                {
                    slug: 'hintPromos',
                    conditions: [],
                    promos: [],
                },
            ],
        },
        onboarding: {
            getInstance: () => onboardingController,
            groupSlug: 'hintPromos',
        },
    };

    return {
        onboardingController,
        options,
    };
};

const getPresetModeData = () => {
    const onboardingController = new OnboardingController<any, string, string>({
        config: {
            presets: {
                coolNewFeature: {
                    name: 'Cool feature',
                    visibility: 'alwaysHidden' as const,
                    steps: [{slug: 'showCoolFeature', name: '', description: ''}],
                },
                coolNewFeature2: {
                    name: 'Cool feature 2',
                    visibility: 'alwaysHidden' as const,
                    steps: [{slug: 'showCoolFeature2', name: '', description: ''}],
                },
            },
        },
        baseState: {
            wizardState: 'hidden' as const,
            availablePresets: ['coolNewFeature', 'coolNewFeature2'],
            activePresets: ['coolNewFeature', 'coolNewFeature2'],
            suggestedPresets: [],
            enabled: true,
        },
        getProgressState: async () => ({}),
        onSave: {state: vi.fn(), progress: vi.fn()},
        logger: {
            level: 'error' as const,
            logger: {debug: () => {}, error: () => {}},
        },
        plugins: [new PromoPresetsPlugin()],
    });

    const options = {
        ...testOptions,
        config: {
            promoGroups: [
                {
                    slug: 'hintPromos',
                    conditions: [],
                    promos: [
                        {slug: 'coolNewFeature', conditions: []},
                        {slug: 'coolNewFeature2', conditions: []},
                    ],
                },
            ],
        },
        onboarding: {
            getInstance: () => onboardingController,
            groupSlug: 'hintPromos',
            mode: 'preset' as const,
        },
    };

    return {onboardingController, options};
};

const getSuggestRetryData = (
    promoGroups: PromoOptions['config']['promoGroups'],
    integrationOverrides: Partial<OnboardingIntegrationOptions> = {},
) => {
    const onboardingController = new OnboardingController<any, string, string>({
        config: {
            presets: {
                promoFeature: {
                    name: 'Promo feature',
                    visibility: 'alwaysHidden' as const,
                    steps: [{slug: 'showPromoFeature', name: '', description: ''}],
                },
            },
        },
        baseState: {
            wizardState: 'hidden' as const,
            availablePresets: [],
            activePresets: [],
            suggestedPresets: [],
            enabled: true,
        },
        getProgressState: async () => ({}),
        onSave: {state: vi.fn(), progress: vi.fn()},
        logger: {
            level: 'error' as const,
            logger: {debug: () => {}, error: () => {}},
        },
    });

    const options = {
        ...testOptions,
        config: {
            promoGroups,
            init: {initType: 'event' as const, timeout: 3000, event: 'ready'},
        },
        onboarding: {
            getInstance: () => onboardingController,
            groupSlug: 'hintPromos',
            mode: 'preset' as const,
            ...integrationOverrides,
        },
    };

    return {onboardingController, options};
};

describe('init', function () {
    it('no group -> error', async function () {
        const onboardingController = new OnboardingController(getOptionsWithPromo());

        const errorLoggerMock = vi.fn();

        const controller = new Controller({
            ...testOptions,
            config: {
                promoGroups: [],
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: 'hintPromos',
            },
            logger: {
                level: 'error',
                logger: {
                    error: errorLoggerMock,
                    debug: vi.fn(),
                },
            },
        });

        await controller.ensureInit();

        expect(errorLoggerMock).toHaveBeenCalled();
    });

    it('adds promos for every "alwaysHidden" preset', async function () {
        const {options} = getData();
        const controller = new Controller(options);

        await controller.ensureInit();

        const {promos} = controller.options.config.promoGroups[0];

        expect(promos).toEqual([
            {slug: 'coolNewFeature', conditions: []},
            {slug: 'coolNewFeature2', conditions: []},
        ]);
    });

    it('not duplicate existing promos', async function () {
        const onboardingController = new OnboardingController(getOptionsWithPromo());

        const existingPromo = {
            slug: 'coolNewFeature',
            conditions: [],
            meta: {a: 12},
        };
        const controller = new Controller({
            ...testOptions,
            config: {
                promoGroups: [
                    {
                        slug: 'hintPromos',
                        promos: [existingPromo],
                    },
                ],
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: 'hintPromos',
            },
        });

        await controller.ensureInit();

        const {promos} = controller.options.config.promoGroups[0];

        expect(promos[0]).toBe(existingPromo);
        expect(promos[1]).toEqual({slug: 'coolNewFeature2', conditions: []});
    });
});

describe('show hint', function () {
    it('reach element -> show hint', async function () {
        const onboardingController = new OnboardingController(
            getOptionsWithPromo({wizardState: 'hidden'}),
        );
        const options = {
            ...testOptions,
            config: {
                promoGroups: [
                    {
                        slug: 'hintPromos',
                        conditions: [],
                        promos: [],
                    },
                ],
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: 'hintPromos',
            },
        };

        const controller = new Controller(options);
        await controller.ensureInit();

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });

        expect(onboardingController.hintStore.state.open).toBe(true);
        expect(onboardingController.hintStore.state.hint?.step.slug).toBe('showCoolFeature');
    });

    it('2 reach element(race condition) -> show hint', async function () {
        const onboardingController = new OnboardingController(
            getOptionsWithPromo({wizardState: 'hidden'}),
        );
        const options = {
            ...testOptions,
            config: {
                promoGroups: [
                    {
                        slug: 'hintPromos',
                        conditions: [],
                        promos: [],
                    },
                ],
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: 'hintPromos',
            },
        };

        const controller = new Controller(options);
        await controller.ensureInit();

        const promise1 = onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        const promise2 = onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });

        await Promise.all([promise1, promise2]);

        expect(onboardingController.hintStore.state.open).toBe(true);
        expect(onboardingController.hintStore.state.hint?.step.slug).toBe('showCoolFeature');
    });

    it('false in promo condition -> no hint, no activePromo', async function () {
        const onboardingController = new OnboardingController(
            getOptionsWithPromo({wizardState: 'hidden'}),
        );

        const controller = new Controller({
            ...testOptions,
            config: {
                promoGroups: [
                    {
                        slug: 'hintPromos',
                        conditions: [() => false],
                        promos: [],
                    },
                ],
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: 'hintPromos',
            },
        });

        await controller.ensureInit();

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });

        expect(onboardingController.hintStore.state.open).toBe(false);
        expect(controller.state.base.activePromo).toBe(null);
    });

    it('return to onboarding promo -> show hint', async function () {
        const {options, onboardingController} = getData();
        const controller = new Controller(options);

        await controller.ensureInit();

        await controller.requestStart('someOtherPromo');
        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });

        await controller.finishPromo('someOtherPromo');

        await waitForNextTick();

        expect(controller.state.base.activePromo).toBe('coolNewFeature');
        expect(onboardingController.hintStore.state.open).toBe(true);
        expect(onboardingController.hintStore.state.hint?.step.slug).toBe('showCoolFeature');
    });

    it('should allow to show common preset', async function () {
        const onboardingController = new OnboardingController(
            getOptionsWithPromo({wizardState: 'visible'}),
        );
        const options = {
            ...testOptions,
            config: {
                promoGroups: [
                    {
                        slug: 'hintPromos',
                        conditions: [],
                        promos: [],
                    },
                ],
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: 'hintPromos',
            },
        };

        const controller = new Controller(options);
        await controller.ensureInit();

        await onboardingController.stepElementReached({
            stepSlug: 'openBoard',
            element: getAnchorElement(),
        });

        expect(onboardingController.hintStore.state.open).toBe(true);
        expect(onboardingController.hintStore.state.hint?.step.slug).toBe('openBoard');
    });
});

describe('promos behavior', function () {
    it('reach element -> activate promo', async function () {
        const {options, onboardingController} = getData();

        const controller = new Controller(options);

        await controller.ensureInit();

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });

        await expect(controller.state.base.activePromo).toBe('coolNewFeature');
    });

    it('pass preset -> finish promo', async function () {
        const {options, onboardingController} = getData();

        const controller = new Controller(options);

        await controller.ensureInit();

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        await onboardingController.passStep('showCoolFeature');

        expect(controller.state.base.activePromo).toBe(null);
        expect(controller.state.progress?.finishedPromos).toContain('coolNewFeature');
    });

    it('element disappears -> cancel start promo', async function () {
        const {options, onboardingController} = getData();

        const controller = new Controller(options);

        await controller.ensureInit();

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        await onboardingController.stepElementDisappeared('showCoolFeature');

        expect(controller.state.base.activePromo).toBe(null);
        expect(controller.state.progress?.finishedPromos).not.toContain('coolNewFeature');
    });

    it('anchor disappears during initialization -> skip promo and allow another attempt', async function () {
        vi.useFakeTimers();
        try {
            const {options, onboardingController} = getData();
            const controller = new Controller({
                ...options,
                config: {
                    ...options.config,
                    init: {initType: 'timeout', timeout: 3000},
                },
            });
            const element = getAnchorElement();
            const appearance = onboardingController.stepElementReached({
                stepSlug: 'showCoolFeature',
                element,
            });
            await vi.advanceTimersByTimeAsync(0);
            expect(controller.state.base.activeQueue).toEqual(['coolNewFeature']);
            expect(onboardingController.hintStore.state.open).toBe(false);

            element.remove();
            onboardingController.stepElementDisappeared('showCoolFeature');
            await vi.advanceTimersByTimeAsync(3000);
            await appearance;

            expect(controller.state.base.activePromo).toBe(null);
            expect(controller.state.base.activeQueue).toEqual([]);
            expect(controller.state.progress?.finishedPromos).toEqual([]);
            expect(controller.state.progress?.progressInfoByPromo).toEqual({});
            expect(onboardingController.hintStore.state.open).toBe(false);
            expect(onboardingController.state.progress?.finishedPresets).toEqual([]);
            expect(onboardingController.state.progress?.presetPassedSteps).toEqual({});

            await onboardingController.stepElementReached({
                stepSlug: 'showCoolFeature',
                element: getAnchorElement(),
            });

            expect(controller.state.base.activePromo).toBe('coolNewFeature');
            expect(onboardingController.hintStore.state.open).toBe(true);
            expect(onboardingController.hintStore.state.hint?.step.slug).toBe('showCoolFeature');
        } finally {
            vi.useRealTimers();
        }
    });

    it('anchor replaced during initialization -> show hint on the replacement', async function () {
        vi.useFakeTimers();
        try {
            const {options, onboardingController} = getData();
            const controller = new Controller({
                ...options,
                config: {
                    ...options.config,
                    init: {initType: 'timeout', timeout: 3000},
                },
            });
            const showHint = vi.fn();
            onboardingController.events.subscribe('showHint', showHint);
            const element = getAnchorElement();
            const originalAppearance = onboardingController.stepElementReached({
                stepSlug: 'showCoolFeature',
                element,
            });
            await vi.advanceTimersByTimeAsync(0);
            expect(controller.state.base.activeQueue).toEqual(['coolNewFeature']);

            element.remove();
            onboardingController.stepElementDisappeared('showCoolFeature');
            const replacement = getAnchorElement();
            const replacementAppearance = onboardingController.stepElementReached({
                stepSlug: 'showCoolFeature',
                element: replacement,
            });
            await vi.advanceTimersByTimeAsync(0);
            expect(onboardingController.reachedElements.get('showCoolFeature')).toBe(replacement);
            expect(onboardingController.hintStore.state.open).toBe(false);

            await vi.advanceTimersByTimeAsync(3000);
            await Promise.all([originalAppearance, replacementAppearance]);

            expect(controller.state.base.activePromo).toBe('coolNewFeature');
            expect(onboardingController.hintStore.state.open).toBe(true);
            expect(onboardingController.hintStore.state.anchorRef.current).toBe(replacement);
            expect(showHint).toHaveBeenCalledOnce();
            expect(controller.state.progress?.finishedPromos).toEqual([]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('cant run promo preset now -> delete from queue', async function () {
        const onboardingController = new OnboardingController(
            getOptionsWithPromo({wizardState: 'hidden'}),
        );

        const controller = new Controller({
            ...testOptions,
            config: {
                promoGroups: [
                    {
                        slug: 'somePromoGroup',
                        conditions: [],
                        promos: [{slug: 'someOtherPromo'}],
                    },
                    {
                        slug: 'hintPromos',
                        conditions: [],
                        promos: [],
                    },
                ],
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: 'hintPromos',
            },
        });

        await controller.ensureInit();

        await controller.requestStart('someOtherPromo');
        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });

        expect(controller.state.base.activeQueue).not.toContain('coolNewFeature');
    });

    it('cancelled hint -> not trigger promo run', async function () {
        const onboardingController = new OnboardingController(
            getOptionsWithPromo({wizardState: 'visible'}),
        );

        const options = {
            ...testOptions,
            config: {
                promoGroups: [
                    {
                        slug: 'hintPromos',
                        conditions: [],
                        promos: [],
                    },
                ],
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: 'hintPromos',
            },
            debugMode: true,
        };

        const controller = new Controller(options);
        await controller.ensureInit();

        // show promo hint with visible guide
        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });

        expect(controller.state.base.activePromo).toBe(null);
    });
});

describe('temporary presets', () => {
    it('releases a reserved preset-mode slot when a combined suggestion cannot start', async () => {
        const options = getOptionsWithCombined({activePresets: [], suggestedPresets: []});
        const presets = options.config.presets;
        const onboarding = new OnboardingController({
            ...options,
            config: {
                presets: {
                    ...presets,
                    internal1: {...presets.internal1, persistence: 'temporary'},
                    combinedPreset: {...presets.combinedPreset, visibility: 'alwaysHidden'},
                },
            },
            dateNow: () => new Date(Date.UTC(2025, 0, 1)),
        });
        const manager = new Controller({
            ...testOptions,
            config: {promoGroups: [{slug: 'guides', promos: [{slug: 'combinedPreset'}]}]},
            onboarding: {getInstance: () => onboarding, groupSlug: 'guides', mode: 'preset'},
            dateNow: () => Date.UTC(2025, 0, 1),
        });
        const reserved = vi.fn();
        onboarding.events.subscribe('beforeSuggestPreset', () =>
            reserved(manager.getActivePromo()),
        );
        await manager.ensureInit();

        expect(await onboarding.suggestPresetOnce('combinedPreset')).toBe(false);
        expect(reserved).toHaveBeenCalledWith('combinedPreset');
        expect(manager.getActivePromo()).toBe(null);
        expect(manager.state.base.activeQueue).toEqual([]);
    });

    const getTemporaryData = ({
        beforeShowHint,
        autoPass = false,
        internal = false,
        mode = 'hint',
    }: {
        beforeShowHint?: () => Promise<boolean>;
        autoPass?: boolean;
        internal?: boolean;
        mode?: OnboardingIntegrationOptions['mode'];
    } = {}) => {
        const options = getOptionsWithPromo({
            wizardState: 'hidden',
            availablePresets: [],
            activePresets: [],
            suggestedPresets: [],
        });
        const preset = options.config.presets.coolNewFeature;
        const onboardingController = new OnboardingController({
            ...options,
            dateNow: () => new Date(Date.UTC(2025, 0, 1)),
            plugins: internal ? [] : options.plugins,
            hooks: {beforeShowHint},
            config: {
                presets: {
                    ...options.config.presets,
                    coolNewFeature: {
                        ...preset,
                        ...(internal ? {type: 'internal' as const} : {}),
                        persistence: 'temporary',
                        steps: autoPass
                            ? [{...preset.steps[0], passMode: 'onShowHint'}]
                            : [
                                  ...preset.steps,
                                  {slug: 'showSecondStep', name: '', description: ''},
                              ],
                    },
                },
            },
        });
        const controller = new Controller({
            ...testOptions,
            config: {
                promoGroups: [
                    {
                        slug: 'hintPromos',
                        promos: [
                            {slug: 'coolNewFeature', trigger: {on: 'enterPage'}},
                            {slug: 'nextPromo'},
                        ],
                    },
                ],
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: 'hintPromos',
                mode,
            },
            dateNow: () => Date.UTC(2025, 0, 1),
        });
        return {onboardingController, controller, onSave: options.onSave};
    };

    const startTemporaryPreset = async () => {
        const {onboardingController, controller} = getTemporaryData();

        await controller.ensureInit();
        await onboardingController.runPreset('coolNewFeature');
        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        expect(controller.getActivePromo()).toBe('coolNewFeature');
        expect(onboardingController.hintStore.state.open).toBe(true);
        expect(await controller.requestStart('nextPromo')).toBe(false);

        return {onboardingController, controller};
    };

    it('does not start a temporary promo from a configured trigger', async () => {
        const {controller} = getTemporaryData();

        await controller.ensureInit();
        await controller.sendEvent('enterPage');

        expect(controller.getActivePromo()).toBe(null);
        expect(controller.state.base.activeQueue).toEqual([]);
    });

    it('holds the promo slot between steps and releases it on completion', async () => {
        const {onboardingController, controller} = await startTemporaryPreset();

        await onboardingController.passStep('showCoolFeature');
        expect(controller.getActivePromo()).toBe('coolNewFeature');
        expect(controller.state.base.activeQueue).toEqual(['nextPromo']);

        await onboardingController.stepElementReached({
            stepSlug: 'showSecondStep',
            element: getAnchorElement(),
        });
        expect(onboardingController.hintStore.state.hint?.step.slug).toBe('showSecondStep');
        await onboardingController.passStep('showSecondStep');

        expect(controller.getActivePromo()).toBe('nextPromo');
        expect(controller.state.progress?.finishedPromos).toEqual(['coolNewFeature']);
    });

    it.each([
        {mode: 'hint', internal: false},
        {mode: 'hint', internal: true},
        {mode: 'preset', internal: false},
    ] as const)(
        'preserves completion when a replay is cancelled in $mode mode, internal=$internal',
        async ({mode, internal}) => {
            const {onboardingController, controller} = getTemporaryData({mode, internal});
            const saveProgress = vi.spyOn(controller, 'saveProgress');
            const finished = vi.fn();
            onboardingController.events.subscribe('finishPreset', finished);

            if (internal) {
                onboardingController.events.subscribe('beforeShowHint', ({stepData}) =>
                    controller.requestStart(stepData.preset),
                );
                onboardingController.events.subscribe('finishPreset', ({preset}) =>
                    controller.finishPromo(preset),
                );
                onboardingController.events.subscribe('cancelPreset', ({preset}) =>
                    controller.skipPromo(preset),
                );
            }

            await controller.ensureInit();
            const start = async () => {
                expect(await onboardingController.runPreset('coolNewFeature')).toBe(true);
                await onboardingController.stepElementReached({
                    stepSlug: 'showCoolFeature',
                    element: getAnchorElement(),
                });
                expect(onboardingController.hintStore.state.hint?.step.slug).toBe(
                    'showCoolFeature',
                );
                expect(controller.getActivePromo()).toBe('coolNewFeature');
            };

            await start();
            await onboardingController.passStep('showCoolFeature');
            await onboardingController.passStep('showSecondStep');
            expect(saveProgress).toHaveBeenCalledOnce();
            expect(finished).toHaveBeenCalledOnce();

            await start();
            expect(await controller.requestStart('nextPromo')).toBe(false);
            expect(controller.state.base.activeQueue).toEqual(['nextPromo']);
            await onboardingController.cancelPreset('coolNewFeature');

            expect(controller.getActivePromo()).toBe('nextPromo');
            expect(finished).toHaveBeenCalledOnce();
            expect(onboardingController.state.progress?.finishedPresets).toEqual([
                'coolNewFeature',
            ]);
            expect(controller.state.progress).toEqual({
                finishedPromos: ['coolNewFeature'],
                progressInfoByPromo: {
                    coolNewFeature: {lastCallTime: Date.UTC(2025, 0, 1)},
                },
            });
            expect(saveProgress).toHaveBeenCalledOnce();
        },
    );

    it('replays after loading saved promo completion', async () => {
        const {onboardingController, options} = getData();
        const preset = onboardingController.options.config.presets.coolNewFeature;

        if (preset.type !== 'combined') preset.persistence = 'temporary';

        const saved = {
            finishedPromos: ['coolNewFeature', 'coolNewFeature2'],
            progressInfoByPromo: {
                coolNewFeature: {lastCallTime: 1},
                coolNewFeature2: {lastCallTime: 2},
            },
        };
        const controller = new Controller({
            ...options,
            progressState: undefined,
            getProgressState: async () => saved,
        });
        expect(await onboardingController.runPreset('coolNewFeature')).toBe(true);
        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });

        expect(onboardingController.hintStore.state.hint?.step.slug).toBe('showCoolFeature');
        expect(controller.getActivePromo()).toBe('coolNewFeature');
        expect(controller.state.progress).toEqual(saved);
    });

    it('releases the promo slot without saving progress when cancelled between hints', async () => {
        const {onboardingController, controller} = await startTemporaryPreset();

        await onboardingController.passStep('showCoolFeature');
        expect(onboardingController.hintStore.state.open).toBe(false);
        expect(controller.getActivePromo()).toBe('coolNewFeature');

        await onboardingController.cancelPreset('coolNewFeature');

        expect(controller.getActivePromo()).toBe('nextPromo');
        expect(controller.state.progress?.finishedPromos).toEqual([]);
        expect(controller.state.progress?.progressInfoByPromo).toEqual({});
    });

    it.each([
        {mode: 'hint', action: 'dismissed'},
        {mode: 'hint', action: 'cancelled'},
        {mode: 'preset', action: 'dismissed'},
        {mode: 'preset', action: 'cancelled'},
    ] as const)(
        'saves completion in $mode mode and releases the slot when the final hint is $action',
        async ({mode, action}) => {
            const {onboardingController, controller, onSave} = getTemporaryData({
                autoPass: true,
                mode,
            });
            const started = vi.fn();
            const finished = vi.fn();

            onboardingController.events.subscribe('runPreset', started);
            onboardingController.events.subscribe('finishPreset', finished);
            await controller.ensureInit();
            expect(await onboardingController.runPreset('coolNewFeature')).toBe(true);
            expect(controller.getActivePromo()).toBe(mode === 'preset' ? 'coolNewFeature' : null);
            await onboardingController.stepElementReached({
                stepSlug: 'showCoolFeature',
                element: getAnchorElement(),
            });
            expect(onSave.progress).toHaveBeenCalledWith({
                finishedPresets: ['coolNewFeature'],
                presetPassedSteps: {},
            });
            expect(onboardingController.hintStore.state.open).toBe(true);
            expect(started).toHaveBeenCalledOnce();
            expect(finished).toHaveBeenCalledOnce();
            expect(controller.getActivePromo()).toBe('coolNewFeature');
            expect(await controller.requestStart('nextPromo')).toBe(false);
            expect(controller.state.base.activeQueue).toEqual(['nextPromo']);

            if (action === 'dismissed') {
                onboardingController.closeHintByUser('showCoolFeature');
            } else {
                await onboardingController.cancelPreset('coolNewFeature');
            }

            expect(onboardingController.hintStore.state.open).toBe(false);
            expect(finished).toHaveBeenCalledOnce();
            expect(controller.getActivePromo()).toBe('nextPromo');
            expect(controller.state.progress?.finishedPromos).toEqual(['coolNewFeature']);
        },
    );

    it('does not acquire the slot after an earlier hint hook outlives a cancelled run', async () => {
        let notifyHookStarted!: () => void;
        let resolveHook!: (allow: boolean) => void;
        const hookStarted = new Promise<void>((resolve) => {
            notifyHookStarted = resolve;
        });
        const hookResult = new Promise<boolean>((resolve) => {
            resolveHook = resolve;
        });
        const {onboardingController, controller} = getTemporaryData({
            beforeShowHint: () => {
                notifyHookStarted();
                return hookResult;
            },
        });

        await controller.ensureInit();
        await onboardingController.runPreset('coolNewFeature');
        const appearance = onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        await hookStarted;

        await onboardingController.cancelPreset('coolNewFeature');
        resolveHook(true);
        await appearance;

        expect(controller.getActivePromo()).toBe(null);
        expect(controller.state.base.activeQueue).toEqual([]);
        expect(onboardingController.hintStore.state.open).toBe(false);
    });
});

describe('reset progress', function () {
    it('reset promoManager progress -> erase onboarding presets', async function () {
        const {options, onboardingController} = getData();
        const controller = new Controller(options);

        await controller.resetToDefaultState();

        expect(onboardingController.state.base.activePresets).toEqual(['createProject']);
        expect(onboardingController.state.base.suggestedPresets).toEqual(['createProject']);

        expect(onboardingController.state.progress).toEqual({
            finishedPresets: [],
            presetPassedSteps: {},
        });
    });

    it('reset promoManager -> clear active promo and queue', async function () {
        const {options, onboardingController} = getData();
        const controller = new Controller(options);

        await controller.ensureInit();
        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        expect(controller.state.base.activePromo).toBe('coolNewFeature');

        await controller.resetToDefaultState();

        expect(controller.state.base.activePromo).toBe(null);
        expect(controller.state.base.activeQueue).toEqual([]);
    });

    it('reset onboarding promo preset progress -> remove promo progress', async function () {
        const {options, onboardingController} = getData();
        const controller = new Controller(options);

        await controller.ensureInit();
        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        await onboardingController.passStep('showCoolFeature');

        await onboardingController.resetPresetProgress('coolNewFeature');

        expect(controller.state.progress?.finishedPromos).toEqual([]);
        expect(controller.state.progress?.progressInfoByPromo.coolNewFeature).toBe(undefined);
    });
});

describe('preset mode', function () {
    it('slot held across all steps — closing the hint does not release it', async function () {
        const {onboardingController, options} = getPresetModeData();
        const controller = new Controller(options);
        await controller.ensureInit();

        await controller.requestStart('coolNewFeature');
        expect(controller.state.base.activePromo).toBe('coolNewFeature');

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        expect(onboardingController.hintStore.state.open).toBe(true);

        onboardingController.closeHintByUser();
        await waitForNextTick();

        expect(controller.state.base.activePromo).toBe('coolNewFeature');
    });

    it('reinitialize() keeps an open hint visible and the promo active (anchor survives)', async function () {
        const {onboardingController, options} = getPresetModeData();
        const controller = new Controller(options);
        await controller.ensureInit();

        await controller.requestStart('coolNewFeature');
        expect(controller.state.base.activePromo).toBe('coolNewFeature');

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        expect(onboardingController.hintStore.state.open).toBe(true);

        controller.reinitialize();
        await waitForNextTick();

        expect(onboardingController.hintStore.state.open).toBe(true);
        expect(controller.state.base.activePromo).toBe('coolNewFeature');
    });

    it('anchor disappeared -> hint closed, promo slot still held', async function () {
        const {onboardingController, options} = getPresetModeData();
        const controller = new Controller(options);
        await controller.ensureInit();

        await controller.requestStart('coolNewFeature');
        expect(controller.state.base.activePromo).toBe('coolNewFeature');

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        expect(onboardingController.hintStore.state.open).toBe(true);

        onboardingController.stepElementDisappeared('showCoolFeature');
        await waitForNextTick();

        expect(onboardingController.hintStore.state.open).toBe(false);
        expect(controller.state.base.activePromo).toBe('coolNewFeature');
    });

    it('anchor disappeared + reinitialize() -> hint closed, slot still held (current behavior)', async function () {
        const {onboardingController, options} = getPresetModeData();
        const controller = new Controller(options);
        await controller.ensureInit();

        await controller.requestStart('coolNewFeature');
        expect(controller.state.base.activePromo).toBe('coolNewFeature');

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        expect(onboardingController.hintStore.state.open).toBe(true);

        onboardingController.stepElementDisappeared('showCoolFeature');
        controller.reinitialize();
        await waitForNextTick();

        expect(onboardingController.hintStore.state.open).toBe(false);
        expect(controller.state.base.activePromo).toBe('coolNewFeature');
    });

    it('finishPreset releases the promo slot', async function () {
        const {onboardingController, options} = getPresetModeData();
        const controller = new Controller(options);
        await controller.ensureInit();

        await controller.requestStart('coolNewFeature');
        expect(controller.state.base.activePromo).toBe('coolNewFeature');

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        expect(onboardingController.hintStore.state.open).toBe(true);

        await onboardingController.passStep('showCoolFeature');
        await waitForNextTick();

        expect(controller.state.base.activePromo).toBe(null);
        expect(controller.state.progress?.finishedPromos).toContain('coolNewFeature');
    });

    it('hints suppressed when promo slot is held by another promo', async function () {
        const {onboardingController, options} = getPresetModeData();
        const controller = new Controller({
            ...options,
            config: {
                promoGroups: [
                    {slug: 'otherPromos', conditions: [], promos: [{slug: 'otherPromo'}]},
                    {slug: 'hintPromos', conditions: [], promos: []},
                ],
            },
        });
        await controller.ensureInit();

        await controller.requestStart('otherPromo');
        expect(controller.state.base.activePromo).toBe('otherPromo');

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });

        expect(onboardingController.hintStore.state.open).toBe(false);
    });

    it('consumer-driven cancelPromo stops subsequent hints', async function () {
        const {onboardingController, options} = getPresetModeData();
        const controller = new Controller(options);
        await controller.ensureInit();

        await controller.requestStart('coolNewFeature');
        expect(controller.state.base.activePromo).toBe('coolNewFeature');

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        expect(onboardingController.hintStore.state.open).toBe(true);

        onboardingController.closeHintByUser();
        await waitForNextTick();
        controller.cancelPromo('coolNewFeature');
        await waitForNextTick();

        expect(controller.state.base.activePromo).toBe(null);

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        expect(onboardingController.hintStore.state.open).toBe(false);
    });

    it('beforeSuggestPreset vetoed when another promo holds the slot', async function () {
        const {onboardingController, options} = getPresetModeData();
        const controller = new Controller({
            ...options,
            config: {
                promoGroups: [
                    {slug: 'otherPromos', conditions: [], promos: [{slug: 'otherPromo'}]},
                    {slug: 'hintPromos', conditions: [], promos: []},
                ],
            },
        });
        await controller.ensureInit();

        await controller.requestStart('otherPromo');

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature2',
            element: getAnchorElement(),
        });

        expect(onboardingController.state.base.suggestedPresets).not.toContain('coolNewFeature2');
        expect(onboardingController.hintStore.state.open).toBe(false);
    });

    it('alwaysHidden preset without declared promo is vetoed and never suggested', async function () {
        const {onboardingController, options} = getPresetModeData();
        const controller = new Controller({
            ...options,
            config: {
                promoGroups: [{slug: 'hintPromos', conditions: [], promos: []}],
            },
        });
        await controller.ensureInit();

        const result = await onboardingController.suggestPresetOnce('coolNewFeature2');

        expect(result).toBe(false);
        expect(onboardingController.state.base.suggestedPresets).not.toContain('coolNewFeature2');
        expect(controller.state.base.activePromo).toBe(null);

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature2',
            element: getAnchorElement(),
        });
        expect(onboardingController.hintStore.state.open).toBe(false);
    });

    it('presets split across two groups with independent conditions', async function () {
        const onboardingController = new OnboardingController<any, string, string>({
            config: {
                presets: {
                    featureA: {
                        name: 'Feature A',
                        visibility: 'alwaysHidden' as const,
                        steps: [{slug: 'stepA', name: '', description: ''}],
                    },
                    featureB: {
                        name: 'Feature B',
                        visibility: 'alwaysHidden' as const,
                        steps: [{slug: 'stepB', name: '', description: ''}],
                    },
                },
            },
            baseState: {
                wizardState: 'hidden' as const,
                availablePresets: ['featureA', 'featureB'],
                activePresets: ['featureA', 'featureB'],
                suggestedPresets: [],
                enabled: true,
            },
            getProgressState: async () => ({}),
            onSave: {state: vi.fn(), progress: vi.fn()},
            logger: {
                level: 'error' as const,
                logger: {debug: () => {}, error: () => {}},
            },
            plugins: [new PromoPresetsPlugin()],
        });

        const conditionAAllowed = vi.fn().mockReturnValue(true);
        const conditionBAllowed = vi.fn().mockReturnValue(true);

        const controller = new Controller({
            ...testOptions,
            config: {
                promoGroups: [
                    {
                        slug: 'groupA',
                        conditions: [conditionAAllowed],
                        promos: [{slug: 'featureA', conditions: []}],
                    },
                    {
                        slug: 'groupB',
                        conditions: [conditionBAllowed],
                        promos: [{slug: 'featureB', conditions: []}],
                    },
                ],
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: ['groupA', 'groupB'],
                mode: 'preset',
            },
        });

        await controller.ensureInit();

        const groups = controller.options.config.promoGroups.filter(
            (g) => g.slug === 'groupA' || g.slug === 'groupB',
        );
        expect(groups).toHaveLength(2);
        const [groupA, groupB] = groups;
        expect(groupA?.promos.map((p) => p.slug)).toContain('featureA');
        expect(groupB?.promos.map((p) => p.slug)).toContain('featureB');
    });

    it('reinitialize() keeps an in-progress multi-step preset alive by default', async function () {
        const onboardingController = new OnboardingController<any, string, string>({
            config: {
                presets: {
                    multiStepFeature: {
                        name: 'Multi-step feature',
                        visibility: 'alwaysHidden' as const,
                        steps: [
                            {slug: 'stepOne', name: '', description: ''},
                            {slug: 'stepTwo', name: '', description: ''},
                        ],
                    },
                },
            },
            baseState: {
                wizardState: 'hidden' as const,
                availablePresets: ['multiStepFeature'],
                activePresets: ['multiStepFeature'],
                suggestedPresets: [],
                enabled: true,
            },
            getProgressState: async () => ({}),
            onSave: {state: vi.fn(), progress: vi.fn()},
            logger: {
                level: 'error' as const,
                logger: {debug: () => {}, error: () => {}},
            },
            plugins: [new PromoPresetsPlugin()],
        });

        const controller = new Controller({
            ...testOptions,
            config: {
                promoGroups: [
                    {
                        slug: 'hintPromos',
                        conditions: [],
                        promos: [{slug: 'multiStepFeature', conditions: []}],
                    },
                ],
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: 'hintPromos',
                mode: 'preset',
            },
        });
        await controller.ensureInit();

        await controller.requestStart('multiStepFeature');
        expect(controller.state.base.activePromo).toBe('multiStepFeature');

        await onboardingController.stepElementReached({
            stepSlug: 'stepOne',
            element: getAnchorElement(),
        });
        expect(onboardingController.hintStore.state.open).toBe(true);
        expect(onboardingController.hintStore.state.hint?.step.slug).toBe('stepOne');

        await onboardingController.passStep('stepOne');
        await waitForNextTick();
        expect(controller.state.base.activePromo).toBe('multiStepFeature');

        controller.reinitialize();
        await waitForNextTick();
        expect(controller.state.base.activePromo).toBe('multiStepFeature');

        await onboardingController.stepElementReached({
            stepSlug: 'stepTwo',
            element: getAnchorElement(),
        });
        expect(onboardingController.hintStore.state.open).toBe(true);
        expect(onboardingController.hintStore.state.hint?.step.slug).toBe('stepTwo');
    });
});

describe('hint mode (default) regression', function () {
    it('hint mode is unchanged when mode option is omitted', async function () {
        const {options, onboardingController} = getData();
        const controller = new Controller(options);
        await controller.ensureInit();

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });

        expect(controller.state.base.activePromo).toBe('coolNewFeature');
        expect(onboardingController.hintStore.state.open).toBe(true);

        onboardingController.closeHintByUser();
        await waitForNextTick();

        expect(controller.state.base.activePromo).toBe(null);
    });

    it('reinitialize() keeps the hint open and the slot held (navigation)', async function () {
        const {options, onboardingController} = getData();
        const controller = new Controller(options);
        await controller.ensureInit();

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        expect(controller.state.base.activePromo).toBe('coolNewFeature');
        expect(onboardingController.hintStore.state.open).toBe(true);

        controller.reinitialize();
        await waitForNextTick();

        // Pause parity: the hint stays, the slot stays held.
        expect(controller.state.base.activePromo).toBe('coolNewFeature');
        expect(onboardingController.hintStore.state.open).toBe(true);
    });

    it('tab-sync takeover (fresh progress finishes the active promo) releases it and closes its hint (anchor connected)', async function () {
        const {options, onboardingController} = getData();
        const sync = new MultiTabSyncPlugin({closeHintLSKey: 'tabSyncCloseHint'});
        sync.apply({onboarding: onboardingController});
        const controller = new Controller({
            ...options,
            dateNow: () => Date.UTC(2025, 0, 1),
            plugins: [
                new PromoTabSyncPlugin({
                    stateLSKey: 'tabSyncTest',
                    __UNSTABLE__syncState: true,
                }),
            ],
        });
        await controller.ensureInit();

        const anchor = getAnchorElement();
        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: anchor,
        });
        // Drain any fire-and-forget stepElementReached continuations spawned
        // by checkReachedHints during activatePromo before dispatching the
        // visibilitychange event.
        await waitForNextTick();
        await waitForNextTick();
        expect(controller.state.base.activePromo).toBe('coolNewFeature');
        expect(onboardingController.hintStore.state.open).toBe(true);
        expect(anchor.isConnected).toBe(true);

        // Another tab finished this promo — fresh progress lands in LS,
        // this tab becomes visible and pulls it.
        window.localStorage.setItem(
            'tabSyncTest',
            JSON.stringify({
                date: controller.dateNow() + 1,
                value: {
                    finishedPromos: ['coolNewFeature'],
                    progressInfoByPromo: {},
                },
            }),
        );
        document.dispatchEvent(new Event('visibilitychange'));
        await waitForNextTick();
        await waitForNextTick();

        // Released (the fresh progress invalidates it) and the hint is
        // closed — and stays closed: no checkReachedHints re-entry, the
        // close is at the hintStore level.
        expect(controller.state.base.activePromo).toBe(null);
        expect(onboardingController.hintStore.state.open).toBe(false);
        expect(localStorage.getItem(sync.options.closeHintLSKey)).toBeNull();
    });

    it('tab-sync pull of unrelated fresh progress keeps the hint open and the slot held', async function () {
        const {options, onboardingController} = getData();
        const controller = new Controller({
            ...options,
            config: {
                ...options.config,
                init: {initType: 'event' as const, timeout: 3000, event: 'ready'},
            },
            plugins: [
                new PromoTabSyncPlugin({
                    stateLSKey: 'tabSyncTest',
                    __UNSTABLE__syncState: true,
                }),
            ],
        });
        await controller.ensureInit();
        await controller.sendEvent('ready');

        await onboardingController.stepElementReached({
            stepSlug: 'showCoolFeature',
            element: getAnchorElement(),
        });
        expect(controller.state.base.activePromo).toBe('coolNewFeature');
        expect(onboardingController.hintStore.state.open).toBe(true);

        // Another tab finished a different promo — unrelated to this slot.
        window.localStorage.setItem(
            'tabSyncTest',
            JSON.stringify({
                date: controller.dateNow() + 1,
                value: {
                    finishedPromos: ['otherPromo'],
                    progressInfoByPromo: {otherPromo: {lastCallTime: controller.dateNow() + 1}},
                },
            }),
        );
        document.dispatchEvent(new Event('visibilitychange'));
        await waitForNextTick();

        // Active promo is local runtime state: preserved, hint stays open.
        expect(controller.state.base.activePromo).toBe('coolNewFeature');
        expect(onboardingController.hintStore.state.open).toBe(true);
    });
});

describe('preset mode reload continuation and suggest lifecycle', function () {
    it('preset restored from persisted onboarding state continues after a reload', async function () {
        const onboardingController = new OnboardingController<any, string, string>({
            config: {
                presets: {
                    promoFeature: {
                        name: 'Promo feature',
                        visibility: 'alwaysHidden' as const,
                        steps: [{slug: 'showPromoFeature', name: '', description: ''}],
                    },
                },
            },
            baseState: {
                wizardState: 'hidden' as const,
                availablePresets: ['promoFeature'],
                activePresets: ['promoFeature'],
                suggestedPresets: ['promoFeature'],
                enabled: true,
            },
            getProgressState: async () => ({}),
            onSave: {state: vi.fn(), progress: vi.fn()},
            logger: {
                level: 'error' as const,
                logger: {debug: () => {}, error: () => {}},
            },
        });

        const controller = new Controller({
            ...testOptions,
            config: {
                promoGroups: [
                    {slug: 'hintPromos', conditions: [], promos: [{slug: 'promoFeature'}]},
                ],
                init: {initType: 'event' as const, timeout: 3000, event: 'ready'},
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: 'hintPromos',
                mode: 'preset' as const,
            },
        });

        await controller.sendEvent('ready');
        await controller.ensureInit();

        expect(controller.state.base.activePromo).toBe(null);

        await onboardingController.stepElementReached({
            stepSlug: 'showPromoFeature',
            element: getAnchorElement(),
        });

        expect(controller.state.base.activePromo).toBe('promoFeature');
        expect(onboardingController.hintStore.state.open).toBe(true);
        expect(onboardingController.hintStore.state.hint?.step.slug).toBe('showPromoFeature');
    });

    it('refused suggest does not leave a ghost in the promo queue', async function () {
        const {onboardingController, options} = getSuggestRetryData([
            {slug: 'otherPromos', conditions: [], promos: [{slug: 'otherPromo'}]},
            {slug: 'hintPromos', conditions: [], promos: [{slug: 'promoFeature'}]},
        ]);
        const controller = new Controller(options);

        await controller.sendEvent('ready');
        await controller.ensureInit();

        await controller.requestStart('otherPromo');
        expect(controller.state.base.activePromo).toBe('otherPromo');

        const suggested = await onboardingController.suggestPresetOnce('promoFeature');
        expect(suggested).toBe(false);
        expect(onboardingController.state.base.suggestedPresets).not.toContain('promoFeature');
        expect(controller.state.base.activeQueue).not.toContain('promoFeature');

        await controller.finishPromo('otherPromo');
        await waitForNextTick();

        expect(controller.state.base.activePromo).toBe(null);
    });

    it('product veto after a won slot releases the slot', async function () {
        const {onboardingController, options} = getSuggestRetryData([
            {slug: 'hintPromos', conditions: [], promos: [{slug: 'promoFeature'}]},
        ]);
        const controller = new Controller(options);

        await controller.sendEvent('ready');
        await controller.ensureInit();

        onboardingController.events.subscribe('beforeSuggestPreset', () => false);

        const suggested = await onboardingController.suggestPresetOnce('promoFeature');
        expect(suggested).toBe(false);

        expect(controller.state.base.activePromo).toBe(null);
        expect(controller.state.base.activeQueue).toEqual([]);
        expect(onboardingController.state.base.activePresets).not.toContain('promoFeature');
        expect(onboardingController.state.base.suggestedPresets).not.toContain('promoFeature');
    });

    it('a later legitimate suggest runs after a refused suggest', async function () {
        let featureAllowed = false;
        const {onboardingController, options} = getSuggestRetryData([
            {
                slug: 'hintPromos',
                conditions: [() => featureAllowed],
                promos: [{slug: 'promoFeature'}],
            },
        ]);
        const controller = new Controller(options);

        await controller.sendEvent('ready');
        await controller.ensureInit();

        const refused = await onboardingController.suggestPresetOnce('promoFeature');
        expect(refused).toBe(false);
        expect(controller.state.base.activeQueue).toEqual([]);
        expect(onboardingController.state.base.suggestedPresets).not.toContain('promoFeature');

        featureAllowed = true;
        const suggested = await onboardingController.suggestPresetOnce('promoFeature');

        expect(suggested).toBe(true);
        expect(controller.state.base.activePromo).toBe('promoFeature');
        expect(onboardingController.state.base.suggestedPresets).toContain('promoFeature');
        expect(onboardingController.state.base.activePresets).toContain('promoFeature');
    });

    it('gate cycles never re-suggest a vetoed preset', async function () {
        const {onboardingController, options} = getSuggestRetryData([
            {slug: 'otherPromos', conditions: [], promos: [{slug: 'otherPromo'}]},
            {slug: 'hintPromos', conditions: [], promos: [{slug: 'promoFeature'}]},
        ]);
        const controller = new Controller(options);

        await controller.sendEvent('ready');
        await controller.ensureInit();
        await controller.requestStart('otherPromo');

        await onboardingController.suggestPresetOnce('promoFeature');
        expect(onboardingController.state.base.suggestedPresets).not.toContain('promoFeature');

        const suggestSpy = vi.spyOn(onboardingController, 'suggestPresetOnce');

        controller.reinitialize();
        await controller.sendEvent('ready');
        await waitForNextTick();

        expect(suggestSpy).not.toHaveBeenCalled();
        expect(onboardingController.state.base.suggestedPresets).not.toContain('promoFeature');
        suggestSpy.mockRestore();
    });

    it('a never-run promo preset with a reached element does not enter the promo queue', async function () {
        const {onboardingController, options} = getSuggestRetryData([
            {slug: 'hintPromos', conditions: [], promos: [{slug: 'promoFeature'}]},
        ]);
        const controller = new Controller(options);

        await controller.sendEvent('ready');
        await controller.ensureInit();

        await onboardingController.stepElementReached({
            stepSlug: 'showPromoFeature',
            element: getAnchorElement(),
        });

        expect(controller.state.base.activeQueue).toEqual([]);
        expect(controller.state.base.activePromo).toBe(null);
        expect(onboardingController.hintStore.state.open).toBe(false);
    });
});

describe('async preset resolution', function () {
    const asyncPresetBody = {
        name: 'Async hidden feature',
        visibility: 'alwaysHidden' as const,
        steps: [{slug: 'showAsyncFeature', name: '', description: ''}],
    };

    const getAsyncData = (opts?: {loader?: () => Promise<any>}) => {
        const loader = vi.fn(opts?.loader ?? (() => Promise.resolve(asyncPresetBody)));

        const onboardingBase = getOptionsWithPromo({
            wizardState: 'hidden',
            availablePresets: ['createProject', 'coolNewFeature', 'asyncHiddenFeature'],
            activePresets: ['createProject', 'coolNewFeature', 'asyncHiddenFeature'],
        });

        const onboardingController = new OnboardingController<any, string, string>({
            ...onboardingBase,
            config: {
                ...onboardingBase.config,
                presets: {
                    ...onboardingBase.config.presets,
                    asyncHiddenFeature: {
                        type: 'lazy' as const,
                        name: 'Async hidden feature',
                        visibility: 'alwaysHidden' as const,
                        steps: ['showAsyncFeature'],
                        load: loader,
                    },
                },
            },
        });

        const options = {
            ...testOptions,
            config: {
                promoGroups: [
                    {
                        slug: 'hintPromos',
                        conditions: [] as Condition[],
                        promos: [],
                    },
                ],
            },
            onboarding: {
                getInstance: () => onboardingController,
                groupSlug: 'hintPromos',
            },
        };

        return {onboardingController, options, loader};
    };

    it('lazy preset is auto-injected as a promo on init without loading its body', async function () {
        const {options, loader} = getAsyncData();
        const controller = new Controller(options);

        await controller.ensureInit();

        // The lazy-backed promo is auto-discovered and injected — no explicit declaration needed
        const {promos} = controller.options.config.promoGroups[0];
        expect(promos).toEqual([
            {slug: 'coolNewFeature', conditions: []},
            {slug: 'coolNewFeature2', conditions: []},
            {slug: 'asyncHiddenFeature', conditions: []},
        ]);

        // Nothing is loaded at init
        expect(loader).not.toHaveBeenCalled();
    });

    it('a lazy preset without alwaysHidden is not injected as a promo', async function () {
        const {options, onboardingController, loader} = getAsyncData();
        const asyncHiddenFeature = onboardingController.options.config.presets
            .asyncHiddenFeature as LazyPreset<any, string>;
        delete asyncHiddenFeature.visibility;
        const controller = new Controller(options);

        await controller.ensureInit();

        // Only the explicitly alwaysHidden presets joined the promo group
        const {promos} = controller.options.config.promoGroups[0];
        expect(promos).toEqual([
            {slug: 'coolNewFeature', conditions: []},
            {slug: 'coolNewFeature2', conditions: []},
        ]);
        expect(loader).not.toHaveBeenCalled();
    });

    it('requestStart activates the lazy-backed promo without loading its body', async function () {
        const {options, loader} = getAsyncData();
        const controller = new Controller(options);

        await controller.ensureInit();
        expect(loader).not.toHaveBeenCalled();

        const started = await controller.requestStart('asyncHiddenFeature');

        expect(started).toBe(true);
        expect(controller.state.base.activePromo).toBe('asyncHiddenFeature');

        // Activation alone does not download the body — it loads at
        // reach-time, behind the beforeShowHint gate.
        await waitForNextTick();
        expect(loader).not.toHaveBeenCalled();
    });

    it('reaching the lazy preset step activates the promo, then loads the body and shows the hint', async function () {
        const {options, onboardingController, loader} = getAsyncData();
        const controller = new Controller(options);

        await controller.ensureInit();

        // The reach goes through the beforeShowHint gate first: the promo
        // activates on demand, and only then the body loads and the hint
        // shows — all within the awaited reach call.
        await onboardingController.stepElementReached({
            stepSlug: 'showAsyncFeature',
            element: getAnchorElement(),
        });

        expect(controller.state.base.activePromo).toBe('asyncHiddenFeature');
        expect(loader).toHaveBeenCalledTimes(1);
        expect(onboardingController.hintStore.state.open).toBe(true);
        expect(onboardingController.hintStore.state.hint?.step.slug).toBe('showAsyncFeature');
    });

    it('a promo that fails its conditions does not trigger a body download', async function () {
        const {options, onboardingController, loader} = getAsyncData();
        options.config.promoGroups[0].conditions = [() => false];
        const controller = new Controller(options);

        await controller.ensureInit();

        await onboardingController.stepElementReached({
            stepSlug: 'showAsyncFeature',
            element: getAnchorElement(),
        });

        // The promo lost the gate — no activation, no chunk request, no hint
        expect(controller.state.base.activePromo).toBe(null);
        expect(loader).not.toHaveBeenCalled();
        expect(onboardingController.hintStore.state.open).toBe(false);
    });

    it('loader is called exactly once across repeated reaches and activations', async function () {
        const {options, onboardingController, loader} = getAsyncData();
        const controller = new Controller(options);

        await controller.ensureInit();

        const element = getAnchorElement();
        await onboardingController.stepElementReached({
            stepSlug: 'showAsyncFeature',
            element,
        });
        expect(loader).toHaveBeenCalledTimes(1);

        // A repeated reach with the hint open and a repeated requestStart
        // both reuse the already-loaded body.
        await onboardingController.stepElementReached({
            stepSlug: 'showAsyncFeature',
            element,
        });
        await controller.requestStart('asyncHiddenFeature');

        expect(loader).toHaveBeenCalledTimes(1);
    });

    it('loader failure is logged and no hint is shown', async function () {
        const {options, onboardingController} = getAsyncData({
            loader: () => Promise.reject(new Error('offline')),
        });
        const controller = new Controller(options);

        await controller.ensureInit();

        // The reach activates the promo, but the body download fails — the
        // promo stays active, no hint is shown, nothing crashes.
        await onboardingController.stepElementReached({
            stepSlug: 'showAsyncFeature',
            element: getAnchorElement(),
        });

        expect(controller.state.base.activePromo).toBe('asyncHiddenFeature');
        expect(onboardingController.hintStore.state.open).toBe(false);
    });
});
