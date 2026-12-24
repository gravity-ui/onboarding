import {Controller} from '../controller';
import {createControlledPromise} from '../debounce';
import type {PresetPersistence} from '../types';
import {getAnchorElement, getOptions, getOptionsWithCombined} from './utils';

const NOW_DATE = new Date(2025, 2, 7);

describe('init with not full data', function () {
    it('empty progress, reachElement -> show hint', async function () {
        const options = getOptions();
        // @ts-ignore
        options.getProgressState = () => Promise.resolve({});

        const controller = new Controller(options);
        await controller.stepElementReached({
            stepSlug: 'openBoard',
            element: getAnchorElement(),
        });

        expect(options.showHint).toHaveBeenCalled();
    });

    it('should init with empty base state', async function () {
        const options = getOptions();
        // @ts-ignore
        options.baseState = undefined;

        const controller = new Controller(options);
        await controller.stepElementReached({
            stepSlug: 'openBoard',
            element: getAnchorElement(),
        });

        // not throw error
    });

    it('empty base state -> set lastUserActivity=now date', async function () {
        const options = getOptions();
        options.dateNow = () => NOW_DATE;
        // @ts-ignore
        options.baseState = undefined;

        const controller = new Controller(options);
        await controller.stepElementReached({
            stepSlug: 'openBoard',
            element: getAnchorElement(),
        });

        expect(controller.state.base.lastUserActivity).toBe(NOW_DATE.toUTCString());
    });

    it('base state without lastUserActivity field -> set lastUserActivity=now date', async function () {
        const options = getOptions();
        options.dateNow = () => NOW_DATE;
        // @ts-ignore
        options.baseState = {
            wizardState: 'visible',
            availablePresets: [],
            activePresets: [],
            suggestedPresets: [],
            enabled: true,
        };

        const controller = new Controller(options);
        await controller.stepElementReached({
            stepSlug: 'openBoard',
            element: getAnchorElement(),
        });

        expect(controller.state.base.lastUserActivity).toBe(NOW_DATE.toUTCString());
    });
});

describe('store api', function () {
    it('no changes -> same snapshot', function () {
        const options = getOptions();

        const controller = new Controller(options);

        const snapshot1 = controller.getSnapshot();
        const snapshot2 = controller.getSnapshot();

        expect(snapshot1).toBe(snapshot2);
    });

    it('init -> no callback calls', function () {
        const options = getOptions();

        const controller = new Controller(options);
        const cb = vi.fn();

        controller.subscribe(cb);

        expect(cb).not.toHaveBeenCalled();
    });

    it('load progress -> trigger callback', async function () {
        const options = getOptions();

        const controller = new Controller(options);
        const cb = vi.fn();
        controller.subscribe(cb);

        await controller.stepElementReached({
            stepSlug: 'createSprint',
            element: getAnchorElement(),
        });

        expect(cb).toHaveBeenCalled();
    });

    it('change state -> trigger callback', async function () {
        const options = getOptions();

        const controller = new Controller(options);

        const cb = vi.fn();
        controller.subscribe(cb);

        await controller.addPreset('createQueue');

        expect(cb).toHaveBeenCalled();
    });

    it('change state -> new state object', async function () {
        const options = getOptions();

        const controller = new Controller(options);

        const snapshot1 = controller.getSnapshot();
        await controller.addPreset('createQueue');
        const snapshot2 = controller.getSnapshot();

        expect(Object.is(snapshot1, snapshot2)).toBe(false);
    });

    it('change state -> deep field updates', async function () {
        const options = getOptions();

        const controller = new Controller(options);

        const snapshot1 = controller.getSnapshot();
        await controller.addPreset('createQueue');
        const snapshot2 = controller.getSnapshot();

        expect(Object.is(snapshot1.base.activePresets, snapshot2.base.activePresets)).toBe(false);
        expect(Object.is(snapshot1.base.availablePresets, snapshot2.base.availablePresets)).toBe(
            false,
        );
        expect(Object.is(snapshot1.base.suggestedPresets, snapshot2.base.suggestedPresets)).toBe(
            false,
        );
    });

    it('change progress -> trigger callback', async function () {
        const options = getOptions();

        const controller = new Controller(options);

        const cb = vi.fn();
        controller.subscribe(cb);

        await controller.passStep('createSprint');

        expect(cb).toHaveBeenCalled();
    });

    it('change progress -> new state object', async function () {
        const options = getOptions();

        const controller = new Controller(options);

        const snapshot1 = controller.getSnapshot();
        await controller.passStep('createSprint');
        const snapshot2 = controller.getSnapshot();

        expect(Object.is(snapshot1, snapshot2)).toBe(false);
    });

    it('change progress -> deep field updates', async function () {
        const options = getOptions();

        const controller = new Controller(options);

        const snapshot1 = controller.getSnapshot();
        await controller.passStep('createSprint');
        const snapshot2 = controller.getSnapshot();

        expect(
            Object.is(snapshot1.progress?.presetPassedSteps, snapshot2.progress?.presetPassedSteps),
        ).toBe(false);
        expect(
            Object.is(snapshot1.progress?.finishedPresets, snapshot2.progress?.finishedPresets),
        ).toBe(false);
    });

    it('unsubscribe -> no cb', async function () {
        const options = getOptions();

        const controller = new Controller(options);

        const cb = vi.fn();
        const unsubscribe = controller.subscribe(cb);
        unsubscribe();

        await controller.addPreset('createQueue');

        expect(cb).not.toHaveBeenCalled();
    });

    describe('batching update', () => {
        it('base state manipulation -> 1 onSave.state call', async function () {
            const options = getOptions({availablePresets: []});

            const controller = new Controller(options);
            const promise1 = controller.addPreset('createQueue');
            const promise2 = controller.addPreset('createProject');
            const promise3 = controller.setWizardState('invisible');

            await Promise.all([promise1, promise2, promise3]);

            expect(options.onSave.state).toHaveBeenCalledTimes(1);
        });

        it('progress manipulation -> 1 onSave.progress call', async function () {
            const options = getOptions(
                {
                    availablePresets: ['createProject'],
                    activePresets: ['createProject'],
                    wizardState: 'hidden',
                },
                {finishedPresets: []},
            );

            const controller = new Controller(options);

            const promise1 = controller.finishPreset('createProject');
            const promise2 = controller.resetPresetProgress('createProject');
            const promise3 = controller.runPreset('createProject');

            await Promise.all([promise1, promise2, promise3]);

            expect(options.onSave.progress).toHaveBeenCalledTimes(1);
        });

        it('preserves step and preset updates when the progress save fails', async () => {
            const options = getOptions();
            options.dateNow = () => NOW_DATE;
            const error = new Error('progress save failed');
            options.onSave.progress.mockRejectedValue(error);
            const controller = new Controller(options);
            options.logger.logger.error.mockClear();

            await expect(controller.passStep('createSprint')).resolves.toBeUndefined();
            expect(controller.state.progress?.presetPassedSteps.createProject).toEqual([
                'openBoard',
                'createSprint',
            ]);
            await expect(controller.finishPreset('createProject')).resolves.toBe(true);
            expect(controller.state.progress?.finishedPresets).toContain('createProject');

            await expect(controller.runPreset('createQueue')).resolves.toBe(true);
            expect(options.onSave.progress).toHaveBeenCalledTimes(2);
            expect(options.logger.logger.error.mock.calls).toEqual([
                ['Failed to save onboarding progress', error],
                ['Failed to save onboarding progress', error],
            ]);
        });

        it('dispatches later steps and a full reset while an earlier save is still pending', async () => {
            const options = getOptions();
            options.dateNow = () => NOW_DATE;
            const saving = createControlledPromise();
            options.onSave.progress.mockReturnValueOnce(saving.promise);
            const controller = new Controller(options);

            try {
                await controller.passStep('createSprint');
                expect(options.onSave.progress).toHaveBeenCalledTimes(1);
                await controller.passStep('createIssue');
                expect(options.onSave.progress).toHaveBeenNthCalledWith(2, {
                    presetPassedSteps: {
                        createProject: ['openBoard', 'createSprint', 'createIssue'],
                    },
                    finishedPresets: ['createProject'],
                });
                await controller.completeAction('exportReport');
                expect(options.onSave.progress).toHaveBeenNthCalledWith(
                    3,
                    expect.objectContaining({completedActions: ['exportReport']}),
                );
                await controller.resetToDefaultState();
                expect(options.onSave.progress).toHaveBeenNthCalledWith(4, {
                    presetPassedSteps: {},
                    finishedPresets: [],
                });
            } finally {
                saving.resolve();
            }
        });

        it('keeps the action and step in memory when their shared save fails', async () => {
            const options = getOptions();
            options.dateNow = () => NOW_DATE;
            options.config.presets.createProject.steps[1].targetAction = 'sprintCreated';
            const error = new Error('shared save failed');
            options.onSave.progress.mockRejectedValueOnce(error);
            const targetActionCompleted = vi.fn();
            const controller = new Controller({...options, hooks: {targetActionCompleted}});
            options.logger.logger.error.mockClear();
            await controller.stepElementReached({
                stepSlug: 'createSprint',
                element: getAnchorElement(),
            });

            await expect(controller.completeAction('sprintCreated')).resolves.toBeUndefined();
            expect(options.onSave.progress).toHaveBeenCalledExactlyOnceWith({
                presetPassedSteps: {createProject: ['openBoard', 'createSprint']},
                finishedPresets: [],
                completedActions: ['sprintCreated'],
            });
            expect(options.logger.logger.error).toHaveBeenCalledExactlyOnceWith(
                'Failed to save onboarding progress',
                error,
            );
            expect(controller.hasCompletedAction('sprintCreated')).toBe(true);
            expect(targetActionCompleted).toHaveBeenCalledExactlyOnceWith(
                {actionId: 'sprintCreated', firstCompletion: true},
                controller,
            );
        });
    });
});

describe('temporary presets', () => {
    const getTemporaryPresetOptions = (
        persistence: PresetPersistence = 'temporary',
        finalPassMode?: 'onShowHint',
    ) => {
        const options = getOptions();

        return {
            ...options,
            dateNow: () => NOW_DATE,
            config: {
                presets: {
                    ...options.config.presets,
                    temporaryPreset: {
                        name: 'Temporary preset',
                        persistence,
                        steps: [
                            {slug: 'firstHint', name: '', description: ''},
                            {
                                slug: 'secondHint',
                                name: '',
                                description: '',
                                passMode: finalPassMode,
                            },
                        ],
                    },
                },
            },
        };
    };

    it('does not offer temporary presets through suggestions or the wizard', async () => {
        const options = getTemporaryPresetOptions();
        const controller = new Controller(options);

        expect(await controller.suggestPresetOnce('temporaryPreset')).toBe(false);
        expect(controller.userPresets.map(({slug}) => slug)).not.toContain('temporaryPreset');
        await controller.stepElementReached({stepSlug: 'firstHint', element: getAnchorElement()});

        expect(options.showHint).not.toHaveBeenCalled();
        expect(options.onSave.state).not.toHaveBeenCalled();
    });

    it('rejects a combined preset that selects a temporary preset', async () => {
        const options = getOptionsWithCombined({activePresets: [], suggestedPresets: []});
        const controller = new Controller({
            ...options,
            dateNow: () => NOW_DATE,
            config: {
                presets: {
                    ...options.config.presets,
                    internal1: {...options.config.presets.internal1, persistence: 'temporary'},
                },
            },
        });
        const onRunPreset = vi.fn();
        controller.events.subscribe('runPreset', onRunPreset);

        expect(await controller.suggestPresetOnce('combinedPreset')).toBe(false);
        expect(await controller.runPreset('combinedPreset')).toBe(false);
        expect(onRunPreset).not.toHaveBeenCalled();
    });

    it('starts from the first step when stored progress exists for a preset changed to temporary', async () => {
        const options = getTemporaryPresetOptions();
        options.baseState.availablePresets.push('temporaryPreset');
        options.baseState.activePresets.push('temporaryPreset');
        options.baseState.suggestedPresets.push('temporaryPreset');
        options.getProgressState.mockResolvedValueOnce({
            presetPassedSteps: {createProject: ['openBoard'], temporaryPreset: ['firstHint']},
            finishedPresets: ['createQueue', 'temporaryPreset'],
        });
        const controller = new Controller(options);

        await controller.stepElementReached({stepSlug: 'firstHint', element: getAnchorElement()});
        await controller.stepElementReached({stepSlug: 'secondHint', element: getAnchorElement()});
        expect(options.showHint).not.toHaveBeenCalled();

        expect(await controller.runPreset('temporaryPreset')).toBe(true);
        await controller.stepElementReached({stepSlug: 'firstHint', element: getAnchorElement()});
        expect(controller.hintStore.state.hint?.step.slug).toBe('firstHint');
        expect(controller.getSnapshot().progress?.presetPassedSteps).toEqual({
            createProject: ['openBoard'],
        });
        expect(controller.getSnapshot().progress?.finishedPresets).toEqual([
            'createQueue',
            'temporaryPreset',
        ]);
    });

    it('keeps steps in memory and saves completion alongside persistent progress', async () => {
        const options = getTemporaryPresetOptions();
        const controller = new Controller(options);
        const onFinish = vi.fn();
        controller.events.subscribe('finishPreset', onFinish);

        expect(await controller.runPreset('temporaryPreset')).toBe(true);
        await controller.stepElementReached({stepSlug: 'firstHint', element: getAnchorElement()});
        expect(controller.hintStore.state.hint?.step.slug).toBe('firstHint');
        await controller.passStep('firstHint');

        await controller.setWizardState('collapsed');
        await controller.passStep('createSprint');

        const snapshot = controller.getSnapshot();
        expect(snapshot.base.activePresets).toContain('temporaryPreset');
        expect(snapshot.progress?.presetPassedSteps.temporaryPreset).toEqual(['firstHint']);
        expect(options.onSave.state).toHaveBeenLastCalledWith(
            expect.objectContaining({
                availablePresets: ['createProject'],
                activePresets: ['createProject'],
                suggestedPresets: ['createProject'],
            }),
        );
        expect(options.onSave.progress).toHaveBeenLastCalledWith({
            presetPassedSteps: {createProject: ['openBoard', 'createSprint']},
            finishedPresets: [],
        });

        await controller.stepElementReached({stepSlug: 'secondHint', element: getAnchorElement()});
        expect(controller.hintStore.state.hint?.step.slug).toBe('secondHint');
        await controller.passStep('secondHint');

        expect(options.onSave.progress).toHaveBeenLastCalledWith({
            presetPassedSteps: {createProject: ['openBoard', 'createSprint']},
            finishedPresets: ['temporaryPreset'],
        });
        expect(onFinish).toHaveBeenCalledTimes(1);

        expect(await controller.runPreset('temporaryPreset')).toBe(true);
        await controller.stepElementReached({stepSlug: 'firstHint', element: getAnchorElement()});
        expect(controller.hintStore.state.hint?.step.slug).toBe('firstHint');
        expect(controller.state.progress?.finishedPresets).toEqual(['temporaryPreset']);

        await controller.passStep('firstHint');
        await controller.stepElementReached({stepSlug: 'secondHint', element: getAnchorElement()});
        await controller.passStep('secondHint');

        expect(onFinish).toHaveBeenCalledTimes(2);
        expect(options.onSave.progress).toHaveBeenLastCalledWith({
            presetPassedSteps: {createProject: ['openBoard', 'createSprint']},
            finishedPresets: ['temporaryPreset'],
        });
    });

    it.each(['persistent', 'temporary'] as const)(
        'finishes a %s preset as soon as its final auto-passed hint is shown',
        async (persistence) => {
            const options = getTemporaryPresetOptions(persistence, 'onShowHint');
            const controller = new Controller(options);
            const onFinish = vi.fn();
            const onCancel = vi.fn();
            controller.events.subscribe('cancelPreset', onCancel);
            controller.events.subscribe('finishPreset', () => {
                const {base, progress} = controller.getSnapshot();

                onFinish({
                    active: base.activePresets.includes('temporaryPreset'),
                    finished: progress?.finishedPresets.includes('temporaryPreset'),
                    hintOpen: controller.hintStore.state.open,
                });
            });

            await controller.runPreset('temporaryPreset');
            await controller.stepElementReached({
                stepSlug: 'firstHint',
                element: getAnchorElement(),
            });
            await controller.passStep('firstHint');
            await controller.stepElementReached({
                stepSlug: 'secondHint',
                element: getAnchorElement(),
            });

            expect(onFinish).toHaveBeenCalledExactlyOnceWith({
                active: true,
                finished: false,
                hintOpen: true,
            });
            expect(controller.getSnapshot().base.activePresets).not.toContain('temporaryPreset');
            expect(controller.hintStore.state.hint?.step.slug).toBe('secondHint');
            expect(controller.hintStore.state.open).toBe(true);
            expect(options.onSave.progress).toHaveBeenLastCalledWith({
                presetPassedSteps:
                    persistence === 'temporary'
                        ? {createProject: ['openBoard']}
                        : {
                              createProject: ['openBoard'],
                              temporaryPreset: ['firstHint', 'secondHint'],
                          },
                finishedPresets: ['temporaryPreset'],
            });

            if (persistence === 'temporary') {
                await controller.cancelPreset('temporaryPreset');
            } else {
                controller.closeHint();
            }

            expect(controller.hintStore.state.open).toBe(false);
            expect(onCancel).not.toHaveBeenCalled();
            expect(onFinish).toHaveBeenCalledTimes(1);
        },
    );

    it('restarts an active temporary run from its first step', async () => {
        const options = getTemporaryPresetOptions();
        options.getProgressState.mockResolvedValueOnce({
            presetPassedSteps: {createProject: ['openBoard']},
            finishedPresets: ['temporaryPreset'],
        });
        const onBeforeStart = vi.fn();
        const controller = new Controller({
            ...options,
            config: {
                presets: {
                    ...options.config.presets,
                    temporaryPreset: {
                        ...options.config.presets.temporaryPreset,
                        hooks: {onBeforeStart},
                    },
                },
            },
        });

        await controller.runPreset('temporaryPreset');
        await controller.stepElementReached({stepSlug: 'firstHint', element: getAnchorElement()});
        await controller.passStep('firstHint');
        await controller.stepElementReached({stepSlug: 'secondHint', element: getAnchorElement()});

        expect(await controller.suggestPresetOnce('temporaryPreset')).toBe(false);
        expect(controller.hintStore.state.hint?.step.slug).toBe('secondHint');

        const observe = vi.fn();
        const observeState = (event: string) => {
            const {base, progress} = controller.getSnapshot();

            observe(event, {
                active: base.activePresets.includes('temporaryPreset'),
                passedSteps: progress?.presetPassedSteps.temporaryPreset,
                finished: progress?.finishedPresets.includes('temporaryPreset'),
            });
        };
        onBeforeStart.mockImplementation(() => observeState('onBeforeStart'));
        controller.events.subscribe('beforeRunPreset', () => observeState('beforeRunPreset'));

        expect(await controller.runPreset('temporaryPreset')).toBe(true);
        await controller.stepElementReached({stepSlug: 'firstHint', element: getAnchorElement()});

        const resetState = {active: false, passedSteps: undefined, finished: true};
        expect(observe.mock.calls).toEqual([
            ['onBeforeStart', resetState],
            ['beforeRunPreset', resetState],
        ]);
        expect(controller.hintStore.state.hint?.step.slug).toBe('firstHint');
    });

    it('closes an open persistent hint before announcing the temporary run', async () => {
        const controller = new Controller(getTemporaryPresetOptions());

        await controller.stepElementReached({
            stepSlug: 'createSprint',
            element: getAnchorElement(),
        });
        expect(controller.hintStore.state.hint?.preset).toBe('createProject');

        const observe = vi.fn();
        controller.events.subscribe('closeHint', ({hint, eventSource}) => {
            observe('closeHint', hint.preset, eventSource);
        });
        controller.events.subscribe('runPreset', ({preset}) => {
            observe('runPreset', preset, controller.hintStore.state.open);
        });

        expect(await controller.runPreset('temporaryPreset')).toBe(true);
        expect(observe.mock.calls).toEqual([
            ['closeHint', 'createProject', 'externalEvent'],
            ['runPreset', 'temporaryPreset', false],
        ]);
    });

    it.each([
        {run: 'a first run', finishedPresets: []},
        {run: 'a replay', finishedPresets: ['temporaryPreset']},
    ])('discards temporary progress on cancellation of $run', async ({finishedPresets}) => {
        const options = getTemporaryPresetOptions();
        options.getProgressState.mockResolvedValueOnce({
            presetPassedSteps: {createProject: ['openBoard']},
            finishedPresets,
        });
        const controller = new Controller(options);
        const onCancel = vi.fn();
        const onFinish = vi.fn();
        controller.events.subscribe('cancelPreset', onCancel);
        controller.events.subscribe('finishPreset', onFinish);

        await controller.runPreset('temporaryPreset');
        await controller.stepElementReached({stepSlug: 'firstHint', element: getAnchorElement()});
        await controller.passStep('firstHint');
        await controller.stepElementReached({stepSlug: 'secondHint', element: getAnchorElement()});
        expect(controller.hintStore.state.hint?.step.slug).toBe('secondHint');

        await controller.cancelPreset('temporaryPreset');

        expect(controller.hintStore.state.open).toBe(false);
        expect(onCancel).toHaveBeenCalledExactlyOnceWith({preset: 'temporaryPreset'}, controller);
        expect(onFinish).not.toHaveBeenCalled();
        const snapshot = controller.getSnapshot();
        expect(snapshot.base.activePresets).not.toContain('temporaryPreset');
        expect(snapshot.progress?.presetPassedSteps).not.toHaveProperty('temporaryPreset');
        expect(snapshot.progress?.finishedPresets).toEqual(finishedPresets);

        expect(await controller.runPreset('temporaryPreset')).toBe(true);
        await controller.stepElementReached({stepSlug: 'firstHint', element: getAnchorElement()});
        expect(controller.hintStore.state.hint?.step.slug).toBe('firstHint');
    });

    it('saves both parts of a full reset while temporary cancellation is pending', async () => {
        const options = getTemporaryPresetOptions();
        const cancellation = createControlledPromise();
        const controller = new Controller({
            ...options,
            hooks: {cancelPreset: () => cancellation.promise},
        });
        await controller.runPreset('temporaryPreset');
        options.onSave.state.mockClear();
        vi.useFakeTimers({now: NOW_DATE});
        const reset = controller.resetToDefaultState();
        try {
            await vi.runAllTimersAsync();
            expect(options.onSave.state).toHaveBeenCalledExactlyOnceWith(controller.state.base);
            expect(options.onSave.progress).toHaveBeenCalledExactlyOnceWith({
                presetPassedSteps: {},
                finishedPresets: [],
            });
        } finally {
            cancellation.resolve();
            await vi.runAllTimersAsync();
            vi.useRealTimers();
        }
        await reset;
    });

    it('dispatches both reset saves even if a cancellation listener throws', async () => {
        const options = getTemporaryPresetOptions();
        const error = new Error('Cancellation failed');
        const controller = new Controller({
            ...options,
            hooks: {
                cancelPreset: () => {
                    throw error;
                },
            },
        });
        await controller.runPreset('temporaryPreset');
        options.onSave.state.mockClear();
        vi.useFakeTimers({now: NOW_DATE});
        try {
            const reset = expect(controller.resetToDefaultState()).rejects.toBe(error);
            await vi.runAllTimersAsync();
            await reset;
            expect(options.onSave.state).toHaveBeenCalledExactlyOnceWith(controller.state.base);
            expect(options.onSave.progress).toHaveBeenCalledExactlyOnceWith({
                presetPassedSteps: {},
                finishedPresets: [],
            });
        } finally {
            vi.useRealTimers();
        }
    });

    it('passes a default preset step started during cancellation of a temporary preset on reset', async () => {
        const options = getTemporaryPresetOptions();
        const cancellation = createControlledPromise();
        const cancelPreset = vi.fn(() => cancellation.promise);
        const stepPass = vi.fn();
        const controller = new Controller({
            ...options,
            baseState: {enabled: true, availablePresets: [], activePresets: []},
            customDefaultState: {
                enabled: true,
                availablePresets: ['createProject'],
                activePresets: ['createProject'],
            },
            hooks: {cancelPreset, stepPass},
        });
        expect(await controller.runPreset('temporaryPreset')).toBe(true);

        const reset = controller.resetToDefaultState();
        const pass = controller.passStep('openBoard');
        expect(cancelPreset).toHaveBeenCalledExactlyOnceWith(
            {preset: 'temporaryPreset'},
            controller,
        );
        cancellation.resolve();
        await Promise.all([reset, pass]);

        expect(stepPass).toHaveBeenCalledExactlyOnceWith(
            {preset: 'createProject', step: 'openBoard'},
            controller,
        );
        expect(options.onSave.progress).toHaveBeenLastCalledWith({
            presetPassedSteps: {createProject: ['openBoard']},
            finishedPresets: [],
        });
    });

    it('does not show a hint when its temporary run is cancelled during preparation', async () => {
        const options = getTemporaryPresetOptions();
        const controller = new Controller(options);
        const preparing = createControlledPromise();
        const prepared = createControlledPromise();

        controller.events.subscribe('beforeShowHint', async () => {
            preparing.resolve();
            await prepared.promise;
        });

        await controller.runPreset('temporaryPreset');
        const showHint = controller.stepElementReached({
            stepSlug: 'firstHint',
            element: getAnchorElement(),
        });
        await preparing.promise;

        await controller.cancelPreset('temporaryPreset');
        prepared.resolve();
        await showHint;

        expect(options.showHint).not.toHaveBeenCalled();
        expect(controller.hintStore.state.open).toBe(false);
    });
});

describe('wrong data', function () {
    it('add not existed preset', async function () {
        const options = getOptions();
        const controller = new Controller(options);
        options.logger.logger.error.mockClear();

        await controller.addPreset('unknownPreset');

        expect(options.logger.logger.error).not.toHaveBeenCalled();
    });

    it('suggest not existed preset -> error', async function () {
        expect.assertions(2);

        const options = getOptions();
        const controller = new Controller(options);
        options.logger.logger.error.mockClear();

        try {
            await controller.suggestPresetOnce('unknownPreset');
        } catch (e: unknown) {
            // @ts-ignore
            expect(e.message).toBe('No preset in config');

            expect(options.logger.logger.error).toHaveBeenCalled();
        }
    });

    it('run not existed preset -> throw error', async function () {
        expect.assertions(1);

        const options = getOptions();
        const controller = new Controller(options);
        options.logger.logger.error.mockClear();

        try {
            await controller.runPreset('unknownPreset');
        } catch {
            expect(options.logger.logger.error).toHaveBeenCalled();
        }
    });

    it('reach not existed step', async function () {
        const options = getOptions();
        const controller = new Controller(options);
        options.logger.logger.error.mockClear();

        await controller.stepElementReached({
            element: getAnchorElement(),
            stepSlug: 'unknownStep',
        });

        expect(options.logger.logger.error).not.toHaveBeenCalled();
    });

    it('pass not existed step', async function () {
        const options = getOptions();
        const controller = new Controller(options);
        options.logger.logger.error.mockClear();

        await controller.passStep('unknownStep');

        expect(options.logger.logger.error).not.toHaveBeenCalled();
    });

    describe('ignoreUnknownPresets=true', () => {
        const prepareOptions = () => {
            const options = getOptions();
            options.ignoreUnknownPresets = true;

            return options;
        };
        let options = prepareOptions();

        beforeEach(() => {
            options = prepareOptions();
        });

        it('run preset -> nothing', async function () {
            const controller = new Controller(options);

            const result = await controller.runPreset('createQueue123');

            expect(result).toBe(false);
            expect(options.onSave.state).not.toHaveBeenCalled();
            expect(options.onSave.progress).not.toHaveBeenCalled();
        });

        it('suggest not existed preset -> false', async function () {
            const controller = new Controller(options);
            options.logger.logger.error.mockClear();

            const result = await controller.suggestPresetOnce('unknownPreset');

            expect(result).toBe(false);
            expect(options.logger.logger.error).toHaveBeenCalled();
        });

        it('run not existed preset -> return false', async function () {
            const controller = new Controller(options);
            options.logger.logger.error.mockClear();

            const result = await controller.runPreset('unknownPreset');

            expect(result).toBe(false);
            expect(options.logger.logger.error).toHaveBeenCalled();
        });
    });
});

it('resetToDefaultState -> hidden and empty ', async function () {
    const options = getOptions();
    options.dateNow = () => NOW_DATE;

    const controller = new Controller(options);
    await controller.ensureRunning();

    await controller.resetToDefaultState();

    expect(controller.state).toEqual({
        base: {
            activePresets: [],
            availablePresets: [],
            suggestedPresets: [],
            wizardState: 'hidden',
            enabled: false,
            lastUserActivity: NOW_DATE.toUTCString(),
        },
        progress: {
            finishedPresets: [],
            presetPassedSteps: {},
        },
    });
});

describe('full reset during pending operations', () => {
    const emptyProgress = {presetPassedSteps: {}, finishedPresets: []};

    it.each(['onAction', 'onShowHint'] as const)(
        'discards a pending %s hint after a full reset',
        async (passMode) => {
            const options = getOptions({}, emptyProgress);
            options.config.presets.createProject.steps[0].passMode = passMode;
            if (passMode === 'onShowHint') options.customDefaultState = options.baseState;
            const started = createControlledPromise();
            const release = createControlledPromise();
            const controller = new Controller({
                ...options,
                dateNow: () => NOW_DATE,
                hooks: {
                    beforeShowHint: () => {
                        started.resolve();
                        return release.promise;
                    },
                },
            });

            const show = controller.stepElementReached({
                stepSlug: 'openBoard',
                element: getAnchorElement(),
            });
            await started.promise;
            await controller.resetToDefaultState();
            release.resolve();
            await show;

            expect(options.showHint).not.toHaveBeenCalled();
            expect(controller.hintStore.state.open).toBe(false);
            expect(controller.state.progress).toEqual(emptyProgress);
            expect(options.onSave.progress).toHaveBeenCalledExactlyOnceWith(emptyProgress);
        },
    );

    it('does not activate a preset waiting for beforeRunPreset when progress is reset', async () => {
        const options = getOptions({activePresets: []});
        const started = createControlledPromise();
        const release = createControlledPromise();
        const runPreset = vi.fn();
        const controller = new Controller({
            ...options,
            dateNow: () => NOW_DATE,
            hooks: {
                beforeRunPreset: () => {
                    started.resolve();
                    return release.promise;
                },
                runPreset,
            },
        });

        const run = controller.runPreset('createProject');
        await started.promise;
        await controller.resetToDefaultState();
        release.resolve();

        expect(await run).toBe(false);
        expect(runPreset).not.toHaveBeenCalled();
        expect(controller.state.base.activePresets).toEqual([]);
        expect(options.onSave.state).toHaveBeenCalledExactlyOnceWith(controller.state.base);
    });

    it('ignores a step waiting for the initial progress read', async () => {
        const options = getOptions();
        const started = createControlledPromise();
        const release = createControlledPromise();
        const stepPass = vi.fn();
        const controller = new Controller({
            ...options,
            dateNow: () => NOW_DATE,
            getProgressState: () => {
                started.resolve();
                return release.promise.then(options.getProgressState);
            },
            hooks: {stepPass},
        });

        const pass = controller.passStep('createSprint');
        await started.promise;
        await controller.resetToDefaultState();
        release.resolve();
        await pass;

        expect(stepPass).not.toHaveBeenCalled();
        expect(controller.state.progress).toEqual(emptyProgress);
        expect(options.onSave.progress).toHaveBeenCalledExactlyOnceWith(emptyProgress);
    });

    it('does not announce a preset finish that started before the reset', async () => {
        const options = getOptions();
        const release = createControlledPromise();
        const finishPreset = vi.fn();
        const controller = new Controller({
            ...options,
            dateNow: () => NOW_DATE,
            config: {...options.config, asyncPresets: () => release.promise.then(() => ({}))},
            hooks: {finishPreset},
        });
        await controller.ensureRunning();

        const finish = controller.finishPreset('createProject');
        await controller.resetToDefaultState();
        release.resolve();

        expect(await finish).toBe(false);
        expect(finishPreset).not.toHaveBeenCalled();
        expect(controller.state.progress).toEqual(emptyProgress);
    });

    it('keeps progress empty when a finish listener resets it on the last step', async () => {
        const options = getOptions(
            {},
            {presetPassedSteps: {createProject: ['openBoard', 'createSprint']}},
        );
        const controller = new Controller({...options, dateNow: () => NOW_DATE});
        let reset: Promise<void> | undefined;
        controller.events.subscribe('finishPreset', () => {
            reset = controller.resetToDefaultState();
        });

        await controller.passStep('createIssue');
        expect(reset).toBeDefined();
        await reset;

        expect(controller.state.progress).toEqual(emptyProgress);
        expect(options.onSave.progress).toHaveBeenLastCalledWith(emptyProgress);
    });
});

it('set onboarding state = false', async function () {
    const options = getOptions();

    const controller = new Controller(options);
    await controller.setOnboardingEnabled(false);

    const newState = options.onSave.state.mock.calls[options.onSave.state.mock.calls.length - 1][0];

    expect(controller.state.base.enabled).toBe(false);
    expect(newState.enabled).toBe(false);
});

it('set onboarding state = true', async function () {
    const options = getOptions({enabled: false});

    const controller = new Controller(options);
    await controller.setOnboardingEnabled(true);

    const newState = options.onSave.state.mock.calls[options.onSave.state.mock.calls.length - 1][0];

    expect(controller.state.base.enabled).toBe(true);
    expect(newState.enabled).toBe(true);
});

describe('goNextStep and goNextStep', function () {
    it('goNextStep -> pass next step in preset', async function () {
        const options = getOptions();
        const controller = new Controller(options);

        await controller.ensureRunning();
        await controller['goNextStep']('createProject');

        expect(controller.state.progress?.presetPassedSteps.createProject).toEqual([
            'openBoard',
            'createSprint',
        ]);
    });

    describe('goPrevStep', function () {
        it('goPrevStep -> delete step from presetPassedSteps', async function () {
            const options = getOptions(
                {},
                {
                    presetPassedSteps: {
                        createProject: ['openBoard', 'createSprint'],
                    },
                },
            );
            const controller = new Controller(options);

            await controller.ensureRunning();
            await controller['goPrevStep']('createProject');

            expect(controller.state.progress?.presetPassedSteps.createProject).toEqual([
                'openBoard',
            ]);
        });

        it('goPrevStep -> show previous hint', async function () {
            const options = getOptions(
                {},
                {
                    presetPassedSteps: {
                        createProject: ['openBoard', 'createSprint'],
                    },
                },
            );
            const controller = new Controller(options);

            await controller.stepElementReached({
                stepSlug: 'createSprint',
                element: getAnchorElement(),
            });

            await controller['goPrevStep']('createProject');

            expect(controller.hintStore.state.open).toBe(true);
            expect(controller.hintStore.state.hint?.step.slug).toBe('createSprint');
        });

        it('no passed steps -> empty list', async function () {
            const options = getOptions(
                {},
                {
                    presetPassedSteps: {},
                },
            );
            const controller = new Controller(options);

            await controller.ensureRunning();
            await controller['goPrevStep']('createProject');

            expect(controller.state.progress?.presetPassedSteps.createProject).toBe(undefined);
        });

        it('skipped step -> add skipped step', async function () {
            const options = getOptions(
                {},
                {
                    presetPassedSteps: {
                        createProject: ['openBoard', 'createIssue'],
                    },
                },
            );
            const controller = new Controller(options);

            await controller.ensureRunning();
            await controller['goPrevStep']('createProject');

            expect(controller.state.progress?.presetPassedSteps.createProject).toEqual([
                'openBoard',
                'createSprint',
            ]);
        });

        it('skipped first step -> add skipped step', async function () {
            const options = getOptions(
                {},
                {
                    presetPassedSteps: {
                        createProject: ['createIssue'],
                    },
                },
            );
            const controller = new Controller(options);

            await controller.ensureRunning();
            await controller['goPrevStep']('createProject');

            expect(controller.state.progress?.presetPassedSteps.createProject).toEqual([
                'openBoard',
                'createSprint',
            ]);
        });

        describe('combine with other actions', function () {
            it('passed only first step -> empty list', async function () {
                const options = getOptions(
                    {},
                    {
                        presetPassedSteps: {
                            createProject: ['openBoard'],
                        },
                    },
                );
                const controller = new Controller(options);

                await controller.ensureRunning();
                await controller['goPrevStep']('createProject');

                expect(controller.state.progress?.presetPassedSteps.createProject).toEqual([]);
            });

            it('pass step, goPrevStep -> show previous hint', async function () {
                // Timers can finish before Date.now advances by the debounce interval.
                const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
                try {
                    const options = getOptions(
                        {},
                        {
                            presetPassedSteps: {
                                createProject: ['openBoard'],
                            },
                        },
                    );
                    const controller = new Controller(options);

                    await controller.stepElementReached({
                        stepSlug: 'createSprint',
                        element: getAnchorElement(),
                    });
                    await controller.stepElementReached({
                        stepSlug: 'createIssue',
                        element: getAnchorElement(),
                    });

                    await controller.passStep('createSprint');

                    await controller.ensureRunning();
                    await controller['goPrevStep']('createProject');

                    expect(controller.hintStore.state.open).toBe(true);
                    expect(controller.hintStore.state.hint?.step.slug).toBe('createSprint');
                } finally {
                    clock.mockRestore();
                }
            });

            it('goPrevStep, pass step -> show initial hint', async function () {
                const options = getOptions(
                    {},
                    {
                        presetPassedSteps: {
                            createProject: ['openBoard'],
                        },
                    },
                );
                const controller = new Controller(options);

                await controller.stepElementReached({
                    stepSlug: 'openBoard',
                    element: getAnchorElement(),
                });
                await controller.stepElementReached({
                    stepSlug: 'createSprint',
                    element: getAnchorElement(),
                });

                await controller['goPrevStep']('createProject');
                await controller.passStep('openBoard');

                expect(controller.hintStore.state.open).toBe(true);
                expect(controller.hintStore.state.hint?.step.slug).toBe('createSprint');
            });

            it('goPrevStep, goNextStep -> show initial hint', async function () {
                const options = getOptions(
                    {},
                    {
                        presetPassedSteps: {
                            createProject: ['openBoard'],
                        },
                    },
                );
                const controller = new Controller(options);

                await controller.stepElementReached({
                    stepSlug: 'openBoard',
                    element: getAnchorElement(),
                });
                await controller.stepElementReached({
                    stepSlug: 'createSprint',
                    element: getAnchorElement(),
                });

                expect(controller.hintStore.state.open).toBe(true);
                expect(controller.hintStore.state.hint?.step.slug).toBe('createSprint');

                const promise1 = controller['goPrevStep']('createProject');
                const promise2 = controller['goNextStep']('createProject');

                await Promise.all([promise1, promise2]);

                expect(controller.hintStore.state.open).toBe(true);
                expect(controller.hintStore.state.hint?.step.slug).toBe('createSprint');
            });
        });
    });
});

describe('custom default state', () => {
    it('can use empty custom state', () => {
        const options = getOptions();
        options.dateNow = () => NOW_DATE;
        // @ts-ignore
        options.baseState = {};
        options.customDefaultState = {};

        const controller = new Controller(options);
        expect(controller.state.base).toEqual({
            wizardState: 'hidden',
            enabled: false,
            activePresets: [],
            availablePresets: [],
            suggestedPresets: [],
            lastUserActivity: NOW_DATE.toUTCString(),
        });
    });

    it('can apply custom state', () => {
        const options = getOptions();
        options.customDefaultState = {
            wizardState: 'visible',
            enabled: true,
        };

        const controller = new Controller(options);
        expect(controller.state.base.wizardState).toBe('visible');
        expect(controller.state.base.enabled).toBe(true);
    });

    it('has saved value -> dont apply custom default', () => {
        const options = getOptions({wizardState: 'collapsed'});
        options.customDefaultState = {
            wizardState: 'visible',
        };

        const controller = new Controller(options);
        expect(controller.state.base.wizardState).toBe('collapsed');
    });

    it('applies custom defaults on reset without activating temporary presets', async () => {
        const options = getOptions();
        options.dateNow = () => NOW_DATE;
        const presets = ['createProject', 'temporaryPreset'];
        options.customDefaultState = {
            wizardState: 'visible',
            enabled: true,
            availablePresets: presets,
            activePresets: presets,
            suggestedPresets: presets,
        };

        const controller = new Controller({
            ...options,
            config: {
                presets: {
                    ...options.config.presets,
                    temporaryPreset: {
                        name: 'Temporary preset',
                        persistence: 'temporary',
                        steps: [{slug: 'temporaryStep', name: '', description: ''}],
                    },
                },
                asyncPresets: async () => ({}),
            },
        });
        await controller.resetToDefaultState();
        expect(controller.state.base.activePresets).toEqual(['createProject']);
        await controller.stepElementReached({
            stepSlug: 'temporaryStep',
            element: getAnchorElement(),
        });

        expect(controller.state.base.wizardState).toBe('visible');
        expect(controller.state.base.enabled).toBe(true);
        expect(controller.state.base.availablePresets).toEqual(['createProject']);
        expect(controller.state.base.suggestedPresets).toEqual(['createProject']);
        expect(options.showHint).not.toHaveBeenCalled();
    });
});

describe('progressState init', function () {
    it('backs off after failed automatic loads and shares the next attempt', async () => {
        const options = getOptions();
        let now = NOW_DATE.getTime();
        options.dateNow = () => new Date(now);
        options.getProgressState.mockRejectedValueOnce(new Error('offline'));
        const controller = new Controller(options);
        const reach = () =>
            controller.stepElementReached({stepSlug: 'createSprint', element: getAnchorElement()});

        for (let i = 0; i < 5; i++) await reach();
        now += 4999;
        await reach();
        expect(options.getProgressState).toHaveBeenCalledTimes(1);
        expect(options.showHint).not.toHaveBeenCalled();

        now += 1;
        await Promise.all([reach(), reach()]);
        expect(options.getProgressState).toHaveBeenCalledTimes(2);
        expect(options.showHint).toHaveBeenCalledTimes(1);
    });

    it('allows an explicit load during the automatic retry delay', async () => {
        const options = getOptions();
        options.dateNow = () => NOW_DATE;
        options.getProgressState.mockRejectedValueOnce(new Error('offline'));
        const controller = new Controller(options);
        const anchor = {stepSlug: 'createSprint', element: getAnchorElement()};

        await controller.stepElementReached(anchor);
        await controller.loadProgress();
        await controller.stepElementReached(anchor);

        expect(options.getProgressState).toHaveBeenCalledTimes(2);
        expect(options.showHint).toHaveBeenCalledTimes(1);
    });

    it('init -> call getProgressState ', async function () {
        const options = getOptions();

        const controller = new Controller(options);
        await controller.ensureRunning();

        expect(options.getProgressState).toHaveBeenCalled();
    });

    it('has progressState in options -> dont call getProgressState ', async function () {
        const options = getOptions();
        // @ts-ignore
        options.progressState = {
            presetPassedSteps: {},
            finishedPresets: [],
        };

        const controller = new Controller(options);
        await controller.ensureRunning();

        expect(options.getProgressState).not.toHaveBeenCalled();
    });

    it('has progressState in options -> use progressState value', async function () {
        const options = getOptions();
        const progressState = {
            presetPassedSteps: {},
            finishedPresets: [],
        };
        // @ts-ignore
        options.progressState = progressState;

        const controller = new Controller(options);
        await controller.ensureRunning();

        expect(controller.state.progress).toEqual(progressState);
    });
});

describe('global switch = off. No requests. No errors', () => {
    it('init', async () => {
        const options = getOptions();
        // @ts-ignore
        options.globalSwitch = 'off';

        const controller = new Controller(options);
        await controller.ensureRunning();

        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(options.onSave.state).not.toHaveBeenCalled();
        expect(options.onSave.progress).not.toHaveBeenCalled();
    });

    it('reach element', async () => {
        const options = getOptions();
        // @ts-ignore
        options.globalSwitch = 'off';

        const controller = new Controller(options);
        await controller.stepElementReached({
            stepSlug: 'createSprint',
            element: getAnchorElement(),
        });

        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(options.onSave.state).not.toHaveBeenCalled();
        expect(options.onSave.progress).not.toHaveBeenCalled();
    });

    it('pass step', async () => {
        const options = getOptions();
        // @ts-ignore
        options.globalSwitch = 'off';

        const controller = new Controller(options);
        await controller.passStep('createSprint');

        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(options.onSave.state).not.toHaveBeenCalled();
        expect(options.onSave.progress).not.toHaveBeenCalled();
    });

    it('add preset', async () => {
        const options = getOptions();
        // @ts-ignore
        options.globalSwitch = 'off';

        const controller = new Controller(options);
        await controller.addPreset('createQueue');

        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(options.onSave.state).not.toHaveBeenCalled();
        expect(options.onSave.progress).not.toHaveBeenCalled();
    });

    it('run preset', async () => {
        const options = getOptions();
        // @ts-ignore
        options.globalSwitch = 'off';

        const controller = new Controller(options);
        await controller.runPreset('createQueue');

        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(options.onSave.state).not.toHaveBeenCalled();
        expect(options.onSave.progress).not.toHaveBeenCalled();
    });

    it('suggest preset', async () => {
        const options = getOptions();
        // @ts-ignore
        options.globalSwitch = 'off';

        const controller = new Controller(options);
        await controller.runPreset('createQueue');

        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(options.onSave.state).not.toHaveBeenCalled();
        expect(options.onSave.progress).not.toHaveBeenCalled();
    });

    it('run preset', async () => {
        const options = getOptions();
        // @ts-ignore
        options.globalSwitch = 'off';

        const controller = new Controller(options);
        await controller.runPreset('createProject');

        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(options.onSave.state).not.toHaveBeenCalled();
        expect(options.onSave.progress).not.toHaveBeenCalled();
    });

    it('finish preset', async () => {
        const options = getOptions();
        // @ts-ignore
        options.globalSwitch = 'off';

        const controller = new Controller(options);
        await controller.runPreset('createProject');

        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(options.onSave.state).not.toHaveBeenCalled();
        expect(options.onSave.progress).not.toHaveBeenCalled();
    });

    it('setWizard', async () => {
        const options = getOptions();
        // @ts-ignore
        options.globalSwitch = 'off';

        const controller = new Controller(options);
        await controller.setWizardState('hidden');

        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(options.onSave.state).not.toHaveBeenCalled();
        expect(options.onSave.progress).not.toHaveBeenCalled();
    });

    it('setEnabled', async () => {
        const options = getOptions();
        // @ts-ignore
        options.globalSwitch = 'off';

        const controller = new Controller(options);
        await controller.setOnboardingEnabled(false);

        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(options.onSave.state).not.toHaveBeenCalled();
        expect(options.onSave.progress).not.toHaveBeenCalled();
    });

    it('resetPresetProgress', async () => {
        const options = getOptions();
        // @ts-ignore
        options.globalSwitch = 'off';

        const controller = new Controller(options);
        await controller.resetPresetProgress('createProject');

        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(options.onSave.state).not.toHaveBeenCalled();
        expect(options.onSave.progress).not.toHaveBeenCalled();
    });
});
