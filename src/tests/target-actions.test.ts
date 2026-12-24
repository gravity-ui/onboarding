import {Controller} from '../controller';
import {createControlledPromise} from '../debounce';
import {createOnboarding, passStep} from '../index';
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

    it('records a late action after its hint closes and can show the unpassed step again', async () => {
        const options = getSharedActionOptions('preset1');
        const stepPass = vi.fn();
        const controller = new Controller({...options, hooks: {stepPass}});
        const element = getAnchorElement();
        await controller.stepElementReached({stepSlug: 'step1', element});

        element.remove();
        controller.stepElementDisappeared('step1');
        expect(controller.hintStore.state.open).toBe(false);
        await controller.completeAction('starDocument');
        expect(controller.hasCompletedAction('starDocument')).toBe(true);
        expect(controller.state.progress?.presetPassedSteps).toEqual({});
        expect(stepPass).not.toHaveBeenCalled();

        await controller.stepElementReached({stepSlug: 'step1', element: getAnchorElement()});
        expect(options.showHint).toHaveBeenCalledTimes(2);
        expect(controller.hintStore.state.hint?.step.slug).toBe('step1');
    });

    it.each(['disabled', 'onShowHint'])(
        'preserves existing step progress when reporting an action with an open hint (%s)',
        async (mode) => {
            const options = getSharedActionOptions('preset1');
            if (mode === 'onShowHint')
                options.config.presets.preset1.steps[0].passMode = 'onShowHint';
            const stepPass = vi.fn();
            const targetActionCompleted = vi.fn();
            const controller = new Controller({
                ...options,
                hooks: {stepPass, targetActionCompleted},
            });
            await controller.stepElementReached({stepSlug: 'step1', element: getAnchorElement()});
            if (mode === 'disabled') await controller.setOnboardingEnabled(false);
            expect(controller.hintStore.state.open).toBe(true);

            const passed = mode === 'onShowHint' ? ['step1'] : [];
            expect(controller.state.progress?.presetPassedSteps.preset1 ?? []).toEqual(passed);
            expect(stepPass).toHaveBeenCalledTimes(passed.length);
            stepPass.mockClear();
            await controller.completeAction('starDocument');
            expect(controller.hasCompletedAction('starDocument')).toBe(true);
            expect(controller.state.progress?.presetPassedSteps.preset1 ?? []).toEqual(passed);
            expect(stepPass).not.toHaveBeenCalled();
            expect(targetActionCompleted).toHaveBeenCalledExactlyOnceWith(
                {actionId: 'starDocument', firstCompletion: true},
                controller,
            );
            expect(controller.hintStore.state.hint?.step.slug).toBe('step1');
        },
    );

    it.each(['passStep', 'completeAction'])(
        'keeps the first attribution when %s is called first',
        async (first) => {
            useDebounceTimers();
            const stepPass = vi.fn();
            const targetActionCompleted = vi.fn();
            const {controller} = createOnboarding({
                ...getSharedActionOptions('preset1'),
                hooks: {stepPass, targetActionCompleted},
            });
            await controller.stepElementReached({stepSlug: 'step1', element: getAnchorElement()});
            expect(controller.hintStore.state.open).toBe(true);

            if (first === 'passStep') passStep('step1');
            const completion = controller.completeAction('starDocument');
            if (first === 'completeAction') passStep('step1');
            await vi.runAllTimersAsync();
            await completion;

            const step = {preset: 'preset1', step: 'step1'};
            expect(stepPass.mock.calls.map(([event]) => event)).toStrictEqual([
                first === 'passStep'
                    ? step
                    : {...step, source: 'targetAction', actionId: 'starDocument'},
            ]);
            expect(controller.hasCompletedAction('starDocument')).toBe(true);
            expect(targetActionCompleted).toHaveBeenCalledExactlyOnceWith(
                {actionId: 'starDocument', firstCompletion: true},
                controller,
            );
        },
    );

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
        await controller.resetPresetProgress('preset2');
        expect(controller.state.progress).toStrictEqual({
            completedActions: ['starDocument', 'openDocument'],
            finishedPresets: [],
            presetPassedSteps: {},
        });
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

    it.each([{}, {completedActions: []}, {completedActions: ['filterSaved']}])(
        'restores steps, presets and actions from the same snapshot with peer fields %j',
        async (fields) => {
            const release = createControlledPromise();
            const stored = {
                presetPassedSteps: {createProject: ['openBoard']},
                finishedPresets: ['createQueue'],
                completedActions: ['documentCreated'],
            };
            const peer = {
                presetPassedSteps: {createProject: ['openBoard', 'createSprint', 'createIssue']},
                finishedPresets: ['createProject'],
                ...fields,
            };
            const targetActionCompleted = vi.fn();
            const controller = new Controller({
                ...getOptions(),
                getProgressState: () => release.promise.then(() => stored),
                hooks: {targetActionCompleted},
            });
            const base = controller.getSnapshot().base;
            const loading = controller.loadProgress();
            controller.applyPersistedState({base, progress: peer});
            expect(controller.state.progress).toStrictEqual(peer);

            release.resolve();
            await loading;
            expect(controller.state.progress).toStrictEqual(stored);

            controller.applyPersistedState({base});
            expect(controller.state.progress).toStrictEqual(stored);
            controller.applyPersistedState({base, progress: peer});
            expect(controller.state.progress).toStrictEqual(peer);
            expect(targetActionCompleted).not.toHaveBeenCalled();
        },
    );

    it.each(['cold', 'loaded'])(
        'clears shared actions on a full reset with %s progress',
        async (state) => {
            const options = getOptions({}, {completedActions: ['documentCreated']});
            const controller = new Controller(options);
            if (state === 'loaded') {
                await controller.loadProgress();
                expect(controller.hasCompletedAction('documentCreated')).toBe(true);
            }

            await controller.resetToDefaultState();
            expect(options.getProgressState).toHaveBeenCalledTimes(state === 'loaded' ? 1 : 0);
            expect(options.onSave.progress).toHaveBeenCalledTimes(1);
            expect(options.onSave.progress.mock.calls[0][0]).toStrictEqual({
                presetPassedSteps: {},
                finishedPresets: [],
            });
            await controller.loadProgress();
            expect(controller.hasCompletedAction('documentCreated')).toBe(false);
        },
    );

    it('ignores a target action waiting for progress when a full reset intervenes', async () => {
        const release = createControlledPromise();
        const options = getOptions({}, {completedActions: ['documentCreated']});
        const targetActionCompleted = vi.fn();
        const controller = new Controller({
            ...options,
            getProgressState: () => release.promise.then(options.getProgressState),
            hooks: {targetActionCompleted},
        });

        const previous = controller.completeAction('filterSaved');
        await controller.resetToDefaultState();
        release.resolve();
        await previous;

        const empty = {presetPassedSteps: {}, finishedPresets: []};
        expect(controller.state.progress).toEqual(empty);
        expect(options.onSave.progress).toHaveBeenCalledExactlyOnceWith(empty);
        expect(targetActionCompleted).not.toHaveBeenCalled();

        await controller.completeAction('filterSaved');
        expect(targetActionCompleted).toHaveBeenCalledExactlyOnceWith(
            {actionId: 'filterSaved', firstCompletion: true},
            controller,
        );
    });

    it('lets a new action pass the same visible hint after a reset interrupts passStep', async () => {
        useDebounceTimers();
        const options = getSharedActionOptions('preset1');
        const stepPass = vi.fn();
        const controller = new Controller({
            ...options,
            customDefaultState: options.baseState,
            hooks: {stepPass},
        });
        await controller.stepElementReached({stepSlug: 'step1', element: getAnchorElement()});
        expect(controller.hintStore.state.open).toBe(true);

        const previous = controller.passStep('step1');
        const reset = controller.resetToDefaultState();
        const current = controller.completeAction('starDocument');
        await vi.runAllTimersAsync();
        await Promise.all([previous, reset, current]);

        expect(stepPass).toHaveBeenCalledExactlyOnceWith(
            {preset: 'preset1', step: 'step1', source: 'targetAction', actionId: 'starDocument'},
            controller,
        );
        expect(controller.state.progress?.presetPassedSteps).toEqual({preset1: ['step1']});
    });

    it('ignores an old action event and keeps a new report during a full reset', async () => {
        useDebounceTimers();
        const targetActionCompleted = vi.fn();
        const controller = new Controller({...getOptions(), hooks: {targetActionCompleted}});
        await controller.loadProgress();

        const previous = controller.completeAction('filterSaved');
        const reset = controller.resetToDefaultState();
        const current = controller.completeAction('filterSaved');
        await vi.runAllTimersAsync();
        await Promise.all([previous, reset, current]);

        expect(controller.state.progress?.completedActions).toEqual(['filterSaved']);
        expect(targetActionCompleted).toHaveBeenCalledExactlyOnceWith(
            {actionId: 'filterSaved', firstCompletion: true},
            controller,
        );
    });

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
