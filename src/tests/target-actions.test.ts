import {Controller} from '../controller';
import {createControlledPromise} from '../debounce';
import {Controller as PromoController} from '../promo-manager/core/controller';
import {testOptions as promoOptions} from '../promo-manager/tests/options';
import type {ProgressState} from '../types';
import {getAnchorElement, getOptions, getSameStepsOptions} from './utils';

const getSharedActionOptions = (activePreset: string) => {
    const options = getSameStepsOptions({
        availablePresets: ['preset1', 'preset2'],
        activePresets: [activePreset],
    });

    for (const preset of Object.values(options.config.presets)) {
        preset.steps[0].targetAction = 'starDocument';
    }

    return options;
};

describe('target actions', () => {
    beforeEach(() => {
        vi.useFakeTimers({toFake: ['Date']});
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
        document.body.replaceChildren();
    });

    it('records concurrent reports once while disabled and restores progress for hint conditions', async () => {
        const options = getOptions();
        let persisted: ProgressState = {
            presetPassedSteps: {createProject: ['openBoard']},
            finishedPresets: ['createQueue'],
            completedActions: ['documentCreated'],
        };
        const read = createControlledPromise();
        const getProgressState = vi.fn(async () => {
            await read.promise;
            return structuredClone(persisted);
        });
        const saveProgress = vi.fn(async (progress: ProgressState) => {
            persisted = structuredClone(progress);
        });
        const targetActionCompleted = vi.fn();
        const controller = new Controller({
            ...options,
            globalSwitch: 'off',
            getProgressState,
            onSave: {...options.onSave, progress: saveProgress},
            hooks: {targetActionCompleted},
        });

        const loading = controller.loadProgress();
        const first = controller.completeAction('filterSaved');
        const second = controller.completeAction('filterSaved');
        read.resolve();
        await Promise.all([loading, first, second]);

        expect(controller.status).toBe('disabled');
        expect(getProgressState).toHaveBeenCalledTimes(1);
        expect(saveProgress).toHaveBeenCalledTimes(1);
        expect(persisted).toEqual({
            presetPassedSteps: {createProject: ['openBoard']},
            finishedPresets: ['createQueue'],
            completedActions: ['documentCreated', 'filterSaved'],
        });
        expect(controller.hasCompletedAction('documentCreated')).toBe(true);
        expect(targetActionCompleted).toHaveBeenCalledTimes(2);
        expect(targetActionCompleted).toHaveBeenCalledWith(
            {actionId: 'filterSaved', firstCompletion: true},
            controller,
        );
        expect(targetActionCompleted).toHaveBeenCalledWith(
            {actionId: 'filterSaved', firstCompletion: false},
            controller,
        );

        targetActionCompleted.mockClear();
        const restored = new Controller({
            ...options,
            getProgressState,
            hooks: {
                targetActionCompleted,
                beforeShowHint: (_data, instance) => !instance.hasCompletedAction('filterSaved'),
            },
        });
        await restored.loadProgress();
        expect(restored.status).toBe('idle');
        await restored.stepElementReached({stepSlug: 'createSprint', element: getAnchorElement()});

        expect(restored.hasCompletedAction('filterSaved')).toBe(true);
        expect(restored.hintStore.state.open).toBe(false);
        expect(targetActionCompleted).not.toHaveBeenCalled();
    });

    it('skips promos sharing a completed action on the next visit', async () => {
        let persisted: ProgressState = {presetPassedSteps: {}, finishedPresets: []};
        const options = getOptions();
        const openPage = async () => {
            const onboarding = new Controller({
                ...options,
                progressState: structuredClone(persisted),
                onSave: {
                    ...options.onSave,
                    progress: async (progress) => {
                        persisted = structuredClone(progress);
                    },
                },
            });
            await onboarding.loadProgress();
            const needsFilter = () => !onboarding.hasCompletedAction('filterSaved');
            const promos = [
                {slug: 'filterIntro', conditions: [needsFilter]},
                {slug: 'filterTour', conditions: [needsFilter]},
                {slug: 'help'},
            ];
            const manager = new PromoController({
                ...promoOptions,
                config: {...promoOptions.config, promoGroups: [{slug: 'tips', promos}]},
            });

            for (const promo of promos) {
                await manager.requestStart(promo.slug);
            }

            return {onboarding, activePromo: manager.state.base.activePromo};
        };

        const first = await openPage();
        expect(first.activePromo).toBe('filterIntro');
        await first.onboarding.completeAction('filterSaved');
        expect((await openPage()).activePromo).toBe('help');
        expect(options.getProgressState).not.toHaveBeenCalled();
    });

    it('can pass a step manually and report its action later', async () => {
        const options = getOptions();
        options.config.presets.createProject.steps[1].targetAction = 'sprintCreated';
        const stepPass = vi.fn();
        const targetActionCompleted = vi.fn();
        const controller = new Controller({...options, hooks: {stepPass, targetActionCompleted}});

        await controller.stepElementReached({
            stepSlug: 'createSprint',
            element: getAnchorElement(),
        });
        await controller.passStep('createSprint');
        expect(controller.hasCompletedAction('sprintCreated')).toBe(false);
        expect(targetActionCompleted).not.toHaveBeenCalled();

        await controller.completeAction('sprintCreated');
        expect(controller.hasCompletedAction('sprintCreated')).toBe(true);
        expect(stepPass).toHaveBeenCalledExactlyOnceWith(
            {preset: 'createProject', step: 'createSprint'},
            controller,
        );
        expect(targetActionCompleted).toHaveBeenCalledExactlyOnceWith(
            {actionId: 'sprintCreated', firstCompletion: true},
            controller,
        );
    });

    it('passes only the visible matching step, including on a repeated action', async () => {
        const stepPass = vi.fn();
        const targetActionCompleted = vi.fn();
        const controller = new Controller({
            ...getSharedActionOptions('preset2'),
            progressState: {completedActions: ['starDocument']},
            hooks: {stepPass, targetActionCompleted},
        });
        await controller.stepElementReached({stepSlug: 'step1', element: getAnchorElement()});

        await controller.completeAction('openDocument');
        expect(controller.hintStore.state.hint?.preset).toBe('preset2');
        expect(stepPass).not.toHaveBeenCalled();

        controller.events.subscribe('targetActionCompleted', () => controller.closeHintByUser());
        await controller.completeAction('starDocument');
        expect(controller.state.progress?.presetPassedSteps).toEqual({preset2: ['step1']});
        expect(stepPass).toHaveBeenCalledExactlyOnceWith(
            {preset: 'preset2', step: 'step1', source: 'targetAction', actionId: 'starDocument'},
            controller,
        );
        expect(targetActionCompleted).toHaveBeenCalledWith(
            {actionId: 'starDocument', firstCompletion: false},
            controller,
        );
        expect(controller.state.progress?.completedActions).toEqual([
            'starDocument',
            'openDocument',
        ]);
    });

    it('credits the hint visible when the action is reported, before persistence finishes', async () => {
        const saving = createControlledPromise();
        const saved = createControlledPromise();
        const stepPass = vi.fn();
        const targetActionCompleted = vi.fn();
        const options = getSharedActionOptions('preset1');
        const controller = new Controller({
            ...options,
            onSave: {
                ...options.onSave,
                progress: () => {
                    saving.resolve();
                    return saved.promise;
                },
            },
            hooks: {stepPass, targetActionCompleted},
        });
        await controller.stepElementReached({stepSlug: 'step1', element: getAnchorElement()});
        expect(controller.hintStore.state.hint?.preset).toBe('preset1');

        const stopWatching = controller.subscribe(() => {
            if (controller.hasCompletedAction('starDocument')) controller.closeHint('step1');
        });
        const completion = controller.completeAction('starDocument');
        stopWatching();
        expect(controller.hasCompletedAction('starDocument')).toBe(true);
        expect(stepPass).toHaveBeenCalledExactlyOnceWith(
            {preset: 'preset1', step: 'step1', source: 'targetAction', actionId: 'starDocument'},
            controller,
        );

        await saving.promise;
        expect(controller.getPersistedState().progress?.completedActions ?? []).not.toContain(
            'starDocument',
        );
        await controller.cancelPreset('preset1');
        await controller.runPreset('preset2');
        await controller.stepElementReached({stepSlug: 'step1', element: getAnchorElement()});
        expect(controller.hintStore.state.hint?.preset).toBe('preset2');
        expect(targetActionCompleted).not.toHaveBeenCalled();

        saved.resolve();
        await completion;
        expect(controller.getPersistedState().progress?.completedActions).toContain('starDocument');
        expect(controller.state.progress?.presetPassedSteps).toEqual({preset1: ['step1']});
        expect(controller.hintStore.state.hint?.preset).toBe('preset2');
        expect(stepPass).toHaveBeenCalledTimes(1);
        expect(targetActionCompleted).toHaveBeenCalledTimes(1);
    });

    it('keeps shared actions across individual preset resets and clears them on full reset', async () => {
        const targetActionCompleted = vi.fn();
        const restored = new Controller({
            ...getOptions(),
            progressState: {completedActions: ['documentCreated']},
            hooks: {targetActionCompleted},
        });
        const base = restored.getSnapshot().base;
        const progress = {presetPassedSteps: {createProject: ['openBoard']}, finishedPresets: []};
        restored.applyPersistedState({base, progress});
        expect(restored.hasCompletedAction('documentCreated')).toBe(true);
        restored.applyPersistedState({
            base,
            progress: {...progress, completedActions: ['filterSaved']},
        });
        restored.applyPersistedState({base, progress});
        await restored.resetPresetProgress('createProject');

        expect(restored.getPersistedState().progress?.presetPassedSteps).toEqual({});
        expect(new Set(restored.getPersistedState().progress?.completedActions)).toEqual(
            new Set(['documentCreated', 'filterSaved']),
        );

        const peer = new Controller({
            ...getOptions(),
            progressState: restored.getPersistedState().progress,
            hooks: {targetActionCompleted},
        });
        expect(peer.hasCompletedAction('filterSaved')).toBe(true);
        await restored.resetToDefaultState();
        await restored.loadProgress();
        expect(restored.hasCompletedAction('documentCreated')).toBe(false);
        expect(restored.hasCompletedAction('filterSaved')).toBe(false);

        peer.applyPersistedState(restored.getPersistedState());
        await peer.loadProgress();
        expect(peer.hasCompletedAction('documentCreated')).toBe(false);
        expect(peer.hasCompletedAction('filterSaved')).toBe(false);
        expect(targetActionCompleted).not.toHaveBeenCalled();
    });

    it('overwrites stored progress on a cold reset without fetching it', async () => {
        const options = getOptions();
        let persisted: ProgressState = {
            presetPassedSteps: {createProject: ['openBoard']},
            finishedPresets: ['createQueue'],
            completedActions: ['documentCreated'],
        };
        const getProgressState = vi.fn(async () => structuredClone(persisted));
        const init = {
            ...options,
            getProgressState,
            onSave: {
                ...options.onSave,
                progress: async (progress: ProgressState) => {
                    persisted = structuredClone(progress);
                },
            },
        };
        const controller = new Controller(init);

        await controller.resetToDefaultState();
        expect(getProgressState).not.toHaveBeenCalled();
        expect(persisted.presetPassedSteps).toEqual({});
        expect(persisted.finishedPresets).toEqual([]);
        expect(persisted.completedActions).toEqual([]);

        const nextVisit = new Controller(init);
        await nextVisit.loadProgress();
        expect(nextVisit.hasCompletedAction('documentCreated')).toBe(false);
    });

    it.each(['load', 'save'])(
        'discards actions from an in-flight %s when progress is reset',
        async (operation) => {
            const now = Date.now();
            vi.useRealTimers();
            vi.useFakeTimers({now});
            const release = createControlledPromise();
            const pause = vi.fn(async (stage: string) => {
                if (stage === operation) await release.promise;
            });
            const options = getOptions();
            const targetActionCompleted = vi.fn();
            let persisted: ProgressState = {
                presetPassedSteps: {},
                finishedPresets: [],
                completedActions: ['oldAction'],
            };
            const controller = new Controller({
                ...options,
                getProgressState: async () => {
                    const snapshot = structuredClone(persisted);
                    await pause('load');
                    return snapshot;
                },
                onSave: {
                    ...options.onSave,
                    progress: async (progress) => {
                        const snapshot = structuredClone(progress);
                        await pause('save');
                        persisted = snapshot;
                    },
                },
                hooks: {targetActionCompleted},
            });

            const previous = Promise.allSettled([controller.completeAction('filterSaved')]);
            await vi.runAllTimersAsync();
            expect(pause).toHaveBeenCalledWith(operation);
            const reset = controller.resetToDefaultState();
            await vi.runAllTimersAsync();
            release.resolve();
            await vi.runAllTimersAsync();
            await Promise.all([previous, reset]);

            expect(persisted.completedActions ?? []).toEqual([]);
            expect(controller.hasCompletedAction('oldAction')).toBe(false);
            expect(controller.hasCompletedAction('filterSaved')).toBe(false);
            expect(targetActionCompleted).not.toHaveBeenCalled();
            const fresh = controller.completeAction('filterSaved');
            await vi.runAllTimersAsync();
            await fresh;
            expect(targetActionCompleted).toHaveBeenLastCalledWith(
                {actionId: 'filterSaved', firstCompletion: true},
                controller,
            );
            expect(persisted.completedActions).toEqual(['filterSaved']);
        },
    );

    it.each(['succeeds', 'fails'])(
        'keeps overlapping snapshots consistent when the first write %s',
        async (outcome) => {
            const now = Date.now();
            vi.useRealTimers();
            vi.useFakeTimers({now});
            const options = getOptions({}, {completedActions: ['documentCreated']});
            const releaseFirst = createControlledPromise();
            const targetActionCompleted = vi.fn();
            let persisted: ProgressState | undefined;
            const saveProgress = vi
                .fn(async (progress: ProgressState) => {
                    persisted = structuredClone(progress);
                })
                .mockImplementationOnce(async (progress) => {
                    const snapshot = structuredClone(progress);
                    await releaseFirst.promise;
                    if (outcome === 'fails') throw new Error('first write failed');
                    persisted = snapshot;
                });
            const controller = new Controller({
                ...options,
                onSave: {...options.onSave, progress: saveProgress},
                hooks: {targetActionCompleted},
            });
            await controller.loadProgress();

            const first = controller.completeAction('starDocument');
            await vi.advanceTimersToNextTimerAsync();
            expect(saveProgress).toHaveBeenCalledTimes(1);
            const durable = controller.completeAction('documentCreated');
            const second = controller.completeAction('exportDocument');
            await vi.advanceTimersToNextTimerAsync();
            const repeated = controller.completeAction('starDocument');
            const settled = Promise.allSettled([first, second, repeated, durable]);
            releaseFirst.resolve();
            await vi.runAllTimersAsync();

            const [starred, exported, starredAgain, previouslySaved] = await settled;
            const starStatus = outcome === 'succeeds' ? 'fulfilled' : 'rejected';
            expect(starred.status).toBe(starStatus);
            expect(starredAgain.status).toBe(starStatus);
            expect(exported.status).toBe('fulfilled');
            expect(previouslySaved.status).toBe('fulfilled');
            expect(targetActionCompleted).toHaveBeenCalledWith(
                {actionId: 'documentCreated', firstCompletion: false},
                controller,
            );
            const starReports = targetActionCompleted.mock.calls
                .filter(([event]) => event.actionId === 'starDocument')
                .map(([event]) => event.firstCompletion);
            expect(starReports.sort()).toEqual(outcome === 'succeeds' ? [false, true] : []);
            expect(controller.hasCompletedAction('exportDocument')).toBe(true);
            expect(controller.hasCompletedAction('starDocument')).toBe(outcome === 'succeeds');
            expect(persisted).toEqual(controller.getPersistedState().progress);
        },
    );

    it('can retry loading and saving without reporting a failed completion', async () => {
        const options = getOptions();
        const getProgressState = options.getProgressState.mockRejectedValueOnce(
            new Error('load failed'),
        );
        const saveProgress = options.onSave.progress.mockRejectedValueOnce(
            new Error('save failed'),
        );
        const targetActionCompleted = vi.fn();
        const controller = new Controller({
            ...options,
            hooks: {targetActionCompleted},
        });

        await expect(controller.completeAction('exportDocument')).rejects.toThrow('load failed');
        expect(saveProgress).not.toHaveBeenCalled();
        await expect(controller.completeAction('exportDocument')).rejects.toThrow('save failed');
        expect(controller.hasCompletedAction('exportDocument')).toBe(false);
        expect(targetActionCompleted).not.toHaveBeenCalled();

        await controller.completeAction('exportDocument');
        expect(getProgressState).toHaveBeenCalledTimes(2);
        expect(saveProgress).toHaveBeenCalledTimes(2);
        expect(saveProgress).toHaveBeenLastCalledWith({
            finishedPresets: [],
            presetPassedSteps: {createProject: ['openBoard']},
            completedActions: ['exportDocument'],
        });
        expect(targetActionCompleted).toHaveBeenCalledExactlyOnceWith(
            {actionId: 'exportDocument', firstCompletion: true},
            controller,
        );
    });
});
