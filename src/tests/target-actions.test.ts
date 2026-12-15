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

const useDebounceTimers = () => {
    const now = Date.now();
    vi.useRealTimers();
    vi.useFakeTimers({now});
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
        const options = getOptions(
            {},
            {
                finishedPresets: ['createQueue'],
                completedActions: ['documentCreated'],
            },
        );
        const targetActionCompleted = vi.fn();
        const controller = new Controller({
            ...options,
            globalSwitch: 'off',
            hooks: {targetActionCompleted},
        });

        await Promise.all([
            controller.loadProgress(),
            controller.completeAction('filterSaved'),
            controller.completeAction('filterSaved'),
        ]);

        expect(controller.status).toBe('disabled');
        expect(options.getProgressState).toHaveBeenCalledTimes(1);
        expect(options.onSave.progress).toHaveBeenCalledExactlyOnceWith({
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
            progressState: options.onSave.progress.mock.calls[0][0],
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
        const options = getOptions();
        const openPage = async (progressState: Partial<ProgressState> = {}) => {
            const onboarding = new Controller({...options, progressState});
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
        expect((await openPage(first.onboarding.getPersistedState().progress)).activePromo).toBe(
            'help',
        );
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

    it('credits the visible step immediately and completes reports when the shared save is dispatched', async () => {
        useDebounceTimers();
        const host = createControlledPromise();
        const error = new Error('save failed');
        const stepPass = vi.fn();
        const targetActionCompleted = vi.fn();
        const options = getSharedActionOptions('preset1');
        options.config.presets.preset1.steps = options.config.presets.preset1.steps.slice(0, 1);
        const saveProgress = vi.fn(async () => {
            await host.promise;
            throw error;
        });
        const controller = new Controller({
            ...options,
            onSave: {...options.onSave, progress: saveProgress},
            hooks: {stepPass, targetActionCompleted},
        });
        await controller.stepElementReached({stepSlug: 'step1', element: getAnchorElement()});

        const stopWatching = controller.subscribe(() => {
            if (controller.hasCompletedAction('starDocument')) controller.closeHint('step1');
        });
        const finished = vi.fn();
        const reports = Promise.all([
            controller.completeAction('starDocument'),
            controller.completeAction('starDocument'),
        ]).then(finished);
        stopWatching();
        expect(controller.state.progress?.completedActions).toEqual(['starDocument']);
        expect(stepPass).toHaveBeenCalledExactlyOnceWith(
            {preset: 'preset1', step: 'step1', source: 'targetAction', actionId: 'starDocument'},
            controller,
        );
        await vi.advanceTimersByTimeAsync(0);
        expect(saveProgress).not.toHaveBeenCalled();
        expect(targetActionCompleted).not.toHaveBeenCalled();

        await vi.runAllTimersAsync();
        expect(finished).toHaveBeenCalledTimes(1);
        expect(saveProgress).toHaveBeenCalledExactlyOnceWith({
            completedActions: ['starDocument'],
            finishedPresets: ['preset1'],
            presetPassedSteps: {preset1: ['step1']},
        });
        expect(
            targetActionCompleted.mock.calls.map(([event]) => event.firstCompletion).sort(),
        ).toEqual([false, true]);

        host.resolve();
        await reports;
        await vi.runAllTimersAsync();
        expect(controller.hasCompletedAction('starDocument')).toBe(true);
        await controller.completeAction('starDocument');
        expect(targetActionCompleted).toHaveBeenLastCalledWith(
            {actionId: 'starDocument', firstCompletion: false},
            controller,
        );
        expect(saveProgress).toHaveBeenCalledTimes(1);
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
        const options = getOptions({}, {completedActions: ['documentCreated']});
        const controller = new Controller(options);

        await controller.resetToDefaultState();
        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(options.onSave.progress).toHaveBeenCalledExactlyOnceWith({
            presetPassedSteps: {},
            finishedPresets: [],
            completedActions: [],
        });
        await controller.loadProgress();
        expect(controller.hasCompletedAction('documentCreated')).toBe(false);
    });

    it.each(['load', 'save'])(
        'keeps the local reset when an earlier host %s finishes',
        async (operation) => {
            useDebounceTimers();
            const release = createControlledPromise();
            const options = getOptions({}, {completedActions: ['documentCreated']});
            const targetActionCompleted = vi.fn();
            let persisted: ProgressState | undefined;
            let delayNextSave = operation === 'save';
            const saveProgress = vi.fn(async (progress: ProgressState) => {
                const snapshot = structuredClone(progress);
                if (delayNextSave) {
                    delayNextSave = false;
                    await release.promise;
                }
                persisted = snapshot;
            });
            const controller = new Controller({
                ...options,
                getProgressState: async () => {
                    const snapshot = options.getProgressState();
                    if (operation === 'load') await release.promise;
                    return snapshot;
                },
                onSave: {...options.onSave, progress: saveProgress},
                hooks: {targetActionCompleted},
            });

            const firstReportFinished = vi.fn();
            const previous = controller.completeAction('filterSaved').then(firstReportFinished);
            await vi.runAllTimersAsync();
            expect(saveProgress).toHaveBeenCalledTimes(operation === 'save' ? 1 : 0);
            expect(firstReportFinished).toHaveBeenCalledTimes(operation === 'save' ? 1 : 0);
            const reset = controller.resetToDefaultState();
            await vi.runAllTimersAsync();
            release.resolve();
            await vi.runAllTimersAsync();
            await Promise.all([previous, reset]);

            expect(persisted).toEqual({
                presetPassedSteps: {},
                finishedPresets: [],
                completedActions: [],
            });
            expect(controller.hasCompletedAction('documentCreated')).toBe(false);
            expect(controller.hasCompletedAction('filterSaved')).toBe(false);
            expect(targetActionCompleted).toHaveBeenCalledTimes(operation === 'save' ? 1 : 0);
            const fresh = controller.completeAction('filterSaved');
            await vi.runAllTimersAsync();
            await fresh;
            expect(targetActionCompleted).toHaveBeenLastCalledWith(
                {actionId: 'filterSaved', firstCompletion: true},
                controller,
            );
            expect(controller.state.progress?.completedActions).toEqual(['filterSaved']);
            expect(persisted).toEqual(controller.getPersistedState().progress);
        },
    );

    it('logs a failed initial load and retries on the next action without saving an incomplete snapshot', async () => {
        const options = getOptions();
        options.getProgressState.mockRejectedValueOnce(new Error('load failed'));
        const targetActionCompleted = vi.fn();
        const controller = new Controller({
            ...options,
            hooks: {targetActionCompleted},
        });
        options.logger.logger.error.mockClear();

        await controller.completeAction('exportDocument');
        expect(options.logger.logger.error).toHaveBeenCalled();
        expect(options.onSave.progress).not.toHaveBeenCalled();
        expect(controller.hasCompletedAction('exportDocument')).toBe(false);
        expect(targetActionCompleted).not.toHaveBeenCalled();

        await controller.completeAction('exportDocument');
        expect(options.getProgressState).toHaveBeenCalledTimes(2);
        expect(options.onSave.progress).toHaveBeenCalledExactlyOnceWith({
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
