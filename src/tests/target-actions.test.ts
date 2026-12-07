import {Controller} from '../controller';
import {createControlledPromise} from '../debounce';
import {Controller as PromoController} from '../promo-manager/core/controller';
import {testOptions as promoOptions} from '../promo-manager/tests/options';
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
        const saved = new Set(['documentCreated']);
        const read = createControlledPromise();
        const targetActions = {
            getCompleted: vi.fn(async () => {
                await read.promise;
                return [...saved];
            }),
            saveCompletion: vi.fn((actionId: string) => {
                saved.add(actionId);
            }),
        };
        const targetActionCompleted = vi.fn();
        const controller = new Controller({
            ...options,
            globalSwitch: 'off',
            targetActions,
            hooks: {targetActionCompleted},
        });

        const loading = controller.loadTargetActions();
        const first = controller.completeAction('filterSaved');
        const second = controller.completeAction('filterSaved');
        read.resolve();
        await Promise.all([loading, first, second]);

        expect(controller.status).toBe('disabled');
        expect(options.getProgressState).not.toHaveBeenCalled();
        expect(targetActions.getCompleted).toHaveBeenCalledTimes(1);
        expect(targetActions.saveCompletion).toHaveBeenCalledExactlyOnceWith('filterSaved');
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
            targetActions,
            hooks: {
                targetActionCompleted,
                beforeShowHint: (_data, instance) => !instance.hasCompletedAction('filterSaved'),
            },
        });
        await restored.loadTargetActions();
        await restored.stepElementReached({stepSlug: 'createSprint', element: getAnchorElement()});

        expect(restored.hasCompletedAction('filterSaved')).toBe(true);
        expect(restored.hintStore.state.open).toBe(false);
        expect(targetActionCompleted).not.toHaveBeenCalled();
    });

    it('skips promos sharing a completed action on the next visit', async () => {
        const completed: string[] = [];
        const openPage = async () => {
            const onboarding = new Controller({
                ...getOptions(),
                targetActions: {
                    completed,
                    saveCompletion: (actionId) => {
                        completed.push(actionId);
                    },
                },
            });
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
        const saveCompletion = vi.fn();
        const controller = new Controller({
            ...getSharedActionOptions('preset2'),
            targetActions: {completed: ['starDocument'], saveCompletion},
            hooks: {stepPass},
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
        expect(saveCompletion).toHaveBeenCalledExactlyOnceWith('openDocument');
    });

    it('credits the hint visible when the action is reported, before persistence finishes', async () => {
        const saving = createControlledPromise();
        const saved = createControlledPromise();
        const stepPass = vi.fn();
        const targetActionCompleted = vi.fn();
        const controller = new Controller({
            ...getSharedActionOptions('preset1'),
            targetActions: {
                saveCompletion: () => {
                    saving.resolve();
                    return saved.promise;
                },
            },
            hooks: {stepPass, targetActionCompleted},
        });
        await controller.stepElementReached({stepSlug: 'step1', element: getAnchorElement()});
        expect(controller.hintStore.state.hint?.preset).toBe('preset1');

        const completion = controller.completeAction('starDocument');
        expect(controller.hasCompletedAction('starDocument')).toBe(true);
        expect(stepPass).toHaveBeenCalledExactlyOnceWith(
            {preset: 'preset1', step: 'step1', source: 'targetAction', actionId: 'starDocument'},
            controller,
        );

        await saving.promise;
        await controller.cancelPreset('preset1');
        await controller.runPreset('preset2');
        await controller.stepElementReached({stepSlug: 'step1', element: getAnchorElement()});
        expect(controller.hintStore.state.hint?.preset).toBe('preset2');
        expect(targetActionCompleted).not.toHaveBeenCalled();

        saved.resolve();
        await completion;
        expect(controller.state.progress?.presetPassedSteps).toEqual({preset1: ['step1']});
        expect(controller.hintStore.state.hint?.preset).toBe('preset2');
        expect(stepPass).toHaveBeenCalledTimes(1);
        expect(targetActionCompleted).toHaveBeenCalledTimes(1);
    });

    it('can retry loading and saving without reporting a failed completion', async () => {
        const getCompleted = vi.fn(async () => []).mockRejectedValueOnce(new Error('load failed'));
        const saveCompletion = vi.fn().mockRejectedValueOnce(new Error('save failed'));
        const targetActionCompleted = vi.fn();
        const controller = new Controller({
            ...getOptions(),
            targetActions: {getCompleted, saveCompletion},
            hooks: {targetActionCompleted},
        });

        await expect(controller.completeAction('exportDocument')).rejects.toThrow('load failed');
        expect(saveCompletion).not.toHaveBeenCalled();
        await expect(controller.completeAction('exportDocument')).rejects.toThrow('save failed');
        expect(controller.hasCompletedAction('exportDocument')).toBe(false);
        expect(targetActionCompleted).not.toHaveBeenCalled();

        await controller.completeAction('exportDocument');
        expect(getCompleted).toHaveBeenCalledTimes(2);
        expect(saveCompletion).toHaveBeenCalledTimes(2);
        expect(targetActionCompleted).toHaveBeenCalledExactlyOnceWith(
            {actionId: 'exportDocument', firstCompletion: true},
            controller,
        );
    });
});
