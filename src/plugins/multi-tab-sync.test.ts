import {getAnchorElement, getOptions} from '../tests/utils';
import {Controller} from '../controller';
import {createControlledPromise} from '../debounce';
import {MultiTabSyncPlugin} from './multi-tab-sync';

beforeEach(() => {
    window.localStorage.clear();
});

describe('init', function () {
    it('constructor with custom options -> set custom options', () => {
        const customOptions = {
            changeStateLSKey: 'custom.changeState',
            closeHintLSKey: 'custom.closeHint',
            enableCloseHintSync: false,
            __unstable_enableStateSync: true,
        };

        const plugin = new MultiTabSyncPlugin(customOptions);

        expect(plugin.options.changeStateLSKey).toBe('custom.changeState');
        expect(plugin.options.closeHintLSKey).toBe('custom.closeHint');
        expect(plugin.options.enableCloseHintSync).toBe(false);
        expect(plugin.options.__unstable_enableStateSync).toBe(true);
    });

    it('constructor with no options -> set default options', () => {
        const plugin = new MultiTabSyncPlugin();

        expect(plugin.options.changeStateLSKey).toBe('onboarding.plugin-sync.changeState');
        expect(plugin.options.closeHintLSKey).toBe('onboarding.plugin-sync.closeHint');
        expect(plugin.options.enableCloseHintSync).toBe(true);
        expect(plugin.options.__unstable_enableStateSync).toBe(false);
        expect(plugin.isQuotaExceeded).toBe(false);
    });
});

describe('close hint sync', function () {
    describe('send event', function () {
        it('hint closed by user -> change ls', async function () {
            const options = getOptions();
            options.plugins = [new MultiTabSyncPlugin()];

            const controller = new Controller(options);
            await controller.stepElementReached({
                stepSlug: 'createSprint',
                element: getAnchorElement(),
            });

            controller.closeHintByUser();

            expect(localStorage.getItem('onboarding.plugin-sync.closeHint')).toBe('createSprint');
        });

        it('custom LS key -> change ls on hint close', async function () {
            const options = getOptions();
            options.plugins = [
                new MultiTabSyncPlugin({
                    closeHintLSKey: 'someKey',
                }),
            ];

            const controller = new Controller(options);
            await controller.stepElementReached({
                stepSlug: 'createSprint',
                element: getAnchorElement(),
            });

            controller.closeHintByUser();

            expect(localStorage.getItem('someKey')).toBe('createSprint');
        });

        it('disabled hint sync -> NOT change ls on hint close', async function () {
            const options = getOptions();
            options.plugins = [
                new MultiTabSyncPlugin({
                    enableCloseHintSync: false,
                }),
            ];

            const controller = new Controller(options);
            await controller.stepElementReached({
                stepSlug: 'createSprint',
                element: getAnchorElement(),
            });

            controller.closeHintByUser();

            expect(localStorage.getItem('onboarding.plugin-sync.closeHint')).not.toBe(
                'createSprint',
            );
        });
    });

    describe('receive event', function () {
        it('get close hint LS event -> close hint', async function () {
            const options = getOptions();
            options.plugins = [new MultiTabSyncPlugin()];

            const controller = new Controller(options);
            await controller.stepElementReached({
                stepSlug: 'createSprint',
                element: getAnchorElement(),
            });

            window.dispatchEvent(
                new StorageEvent('storage', {
                    key: 'onboarding.plugin-sync.closeHint',
                    newValue: 'createSprint',
                }),
            );

            const snapshot = controller.hintStore.getSnapshot();
            expect(snapshot.open).toBe(false);
        });

        it('get close hint event with custom key -> close hint', async function () {
            const options = getOptions();
            options.plugins = [
                new MultiTabSyncPlugin({
                    closeHintLSKey: 'somekey2',
                }),
            ];

            const controller = new Controller(options);
            await controller.stepElementReached({
                stepSlug: 'createSprint',
                element: getAnchorElement(),
            });

            window.dispatchEvent(
                new StorageEvent('storage', {
                    key: 'somekey2',
                    newValue: 'createSprint',
                }),
            );

            const snapshot = controller.hintStore.getSnapshot();
            expect(snapshot.open).toBe(false);
        });

        it('disabled hint sync -> NOT close hint', async function () {
            const options = getOptions();
            options.plugins = [
                new MultiTabSyncPlugin({
                    enableCloseHintSync: false,
                }),
            ];

            const controller = new Controller(options);
            await controller.stepElementReached({
                stepSlug: 'createSprint',
                element: getAnchorElement(),
            });

            window.dispatchEvent(
                new StorageEvent('storage', {
                    key: 'onboarding.plugin-sync.closeHint',
                    newValue: 'createSprint',
                }),
            );

            const snapshot = controller.hintStore.getSnapshot();
            expect(snapshot.open).toBe(true);
        });

        it('handleLSEvent with undefined onboardingInstance -> return undefined', () => {
            const plugin = new MultiTabSyncPlugin();
            const event = new StorageEvent('storage', {
                key: 'test',
                newValue: 'test',
            });

            expect(plugin.handleLSEvent(event)).toBeUndefined();
        });
    });
});

describe('state sync', function () {
    it.each([
        {change: 'wizard update', shouldComplete: true},
        {change: 'full reset', shouldComplete: false},
    ])('receives a $change after dispatching an action save', async ({change, shouldComplete}) => {
        const options = getOptions({}, {completedActions: []});
        options.dateNow = () => new Date(0);
        const senderPlugin = new MultiTabSyncPlugin({__unstable_enableStateSync: true});
        const receiverPlugin = new MultiTabSyncPlugin({__unstable_enableStateSync: true});
        const sender = new Controller({...options, plugins: [senderPlugin]});
        const saving = createControlledPromise();
        const release = createControlledPromise();
        const targetActionCompleted = vi.fn();
        const receiver = new Controller({
            ...options,
            plugins: [receiverPlugin],
            hooks: {targetActionCompleted},
            onSave: {
                ...options.onSave,
                progress: () => {
                    saving.resolve();
                    return release.promise;
                },
            },
        });

        await Promise.all([sender.loadProgress(), receiver.loadProgress()]);
        const completion = receiver.completeAction('exportReport');
        await saving.promise;
        await completion;
        expect(targetActionCompleted).toHaveBeenCalledTimes(1);

        const storage = vi.spyOn(Storage.prototype, 'setItem');
        try {
            if (change === 'full reset') {
                await sender.resetToDefaultState();
            } else {
                await sender.setWizardState('collapsed');
            }
            const messages = storage.mock.calls.filter(
                ([key]) => key === senderPlugin.options.changeStateLSKey,
            );
            expect(messages.length).toBeGreaterThan(0);
            for (const [key, newValue] of messages) {
                receiverPlugin.handleLSEvent(new StorageEvent('storage', {key, newValue}));
            }
        } finally {
            storage.mockRestore();
            release.resolve();
        }

        expect(receiver.hasCompletedAction('exportReport')).toBe(shouldComplete);
        expect(receiver.getPersistedState().progress?.completedActions).toEqual(
            shouldComplete ? ['exportReport'] : [],
        );
        expect(targetActionCompleted).toHaveBeenCalledTimes(1);
    });

    describe('send event', function () {
        it('state changed -> change ls', async function () {
            const options = getOptions();
            options.plugins = [new MultiTabSyncPlugin({__unstable_enableStateSync: true})];

            const controller = new Controller(options);
            await controller.runPreset('createQueue');

            const newStateFromLS =
                localStorage.getItem('onboarding.plugin-sync.changeState') ?? '{}';
            expect(JSON.parse(newStateFromLS).base.activePresets).toContain('createQueue');
        });

        it('custom LS key -> change ls on state change', async function () {
            const options = getOptions();
            options.plugins = [
                new MultiTabSyncPlugin({
                    changeStateLSKey: 'somekey3',
                    __unstable_enableStateSync: true,
                }),
            ];

            const controller = new Controller(options);
            await controller.runPreset('createQueue');

            const newStateFromLS = localStorage.getItem('somekey3') ?? '{}';
            expect(JSON.parse(newStateFromLS).base.activePresets).toContain('createQueue');
        });

        it('disabled state sync -> NOT change ls on state change', async function () {
            const options = getOptions();
            options.plugins = [
                new MultiTabSyncPlugin({
                    __unstable_enableStateSync: false,
                }),
            ];

            const controller = new Controller(options);
            await controller.runPreset('createQueue');

            const newStateFromLS = localStorage.getItem('onboarding.plugin-sync.changeState');
            expect(newStateFromLS).toBeNull();
        });
    });

    describe('receive event', function () {
        it('get state LS event -> apply new state', async function () {
            const options = getOptions();
            options.plugins = [new MultiTabSyncPlugin({__unstable_enableStateSync: true})];

            const controller = new Controller(options);

            const newState = JSON.parse(JSON.stringify(controller.state));
            newState.base.activePresets.push('createQueue');

            window.dispatchEvent(
                new StorageEvent('storage', {
                    key: 'onboarding.plugin-sync.changeState',
                    newValue: JSON.stringify(newState),
                }),
            );

            expect(controller.state.base.activePresets).toContain('createQueue');
        });

        it('get state event with custom key -> apply new state', async function () {
            const options = getOptions();
            options.plugins = [
                new MultiTabSyncPlugin({
                    changeStateLSKey: 'somekey4',
                    __unstable_enableStateSync: true,
                }),
            ];

            const controller = new Controller(options);

            const newState = JSON.parse(JSON.stringify(controller.state));
            newState.base.activePresets.push('createQueue');

            window.dispatchEvent(
                new StorageEvent('storage', {
                    key: 'somekey4',
                    newValue: JSON.stringify(newState),
                }),
            );

            expect(controller.state.base.activePresets).toContain('createQueue');
        });

        it('disabled state sync -> NOT apply new state', async function () {
            const options = getOptions();
            options.plugins = [
                new MultiTabSyncPlugin({
                    __unstable_enableStateSync: false,
                }),
            ];

            const controller = new Controller(options);

            const newState = JSON.parse(JSON.stringify(controller.state));
            newState.base.activePresets.push('createQueue');

            window.dispatchEvent(
                new StorageEvent('storage', {
                    key: 'onboarding.plugin-sync.changeState',
                    newValue: JSON.stringify(newState),
                }),
            );

            expect(controller.state.base.activePresets).not.toContain('createQueue');
        });

        it('get event with non-matching key -> NOT change state', () => {
            const options = getOptions();
            const plugin = new MultiTabSyncPlugin({__unstable_enableStateSync: true});
            const controller = new Controller(options);

            plugin.onboardingInstance = controller;
            const originalState = controller.state;

            const event = new StorageEvent('storage', {
                key: 'different.key',
                newValue: '{"test": "data"}',
            });

            plugin.handleLSEvent(event);

            // State should not change for non-matching keys
            expect(controller.state).toBe(originalState);
        });

        it('localStorage event with null newValue -> NOT change state', () => {
            const options = getOptions();
            const plugin = new MultiTabSyncPlugin({__unstable_enableStateSync: true});
            const controller = new Controller(options);

            plugin.onboardingInstance = controller;
            const originalState = controller.state;

            const event = new StorageEvent('storage', {
                key: 'onboarding.plugin-sync.changeState',
                newValue: null,
            });

            plugin.handleLSEvent(event);

            // State should not change when newValue is null
            expect(controller.state).toBe(originalState);
        });
    });
});

describe('temporary presets', () => {
    const getTemporaryData = () => {
        const options = getOptions(
            {
                availablePresets: [],
                activePresets: [],
                suggestedPresets: [],
                wizardState: 'hidden',
            },
            {presetPassedSteps: {}},
        );
        const plugin = new MultiTabSyncPlugin({__unstable_enableStateSync: true});
        const controller = new Controller({
            ...options,
            config: {
                presets: {
                    ...options.config.presets,
                    createProject: {
                        ...options.config.presets.createProject,
                        persistence: 'temporary',
                    },
                },
            },
            dateNow: () => new Date(Date.UTC(2025, 0, 1)),
            plugins: [plugin],
        });

        return {controller, plugin};
    };

    it('syncs persisted completion and keeps the active preset and passed steps local', async () => {
        const {controller, plugin} = getTemporaryData();
        const stateKey = plugin.options.changeStateLSKey;
        const finishPreset = vi.fn();
        controller.events.subscribe('finishPreset', finishPreset);

        await controller.runPreset('createProject');
        await controller.passStep('openBoard');

        const otherTabState = JSON.parse(localStorage.getItem(stateKey) ?? '{}');
        expect(otherTabState.base.activePresets).toEqual([]);
        expect(otherTabState.progress.presetPassedSteps).toEqual({});

        otherTabState.base.activePresets.push('createQueue');
        otherTabState.progress.finishedPresets.push('createProject');
        otherTabState.progress.presetPassedSteps.createProject = ['openBoard', 'createSprint'];
        plugin.handleLSEvent(
            new StorageEvent('storage', {key: stateKey, newValue: JSON.stringify(otherTabState)}),
        );

        expect(controller.state.base.activePresets).toEqual(
            expect.arrayContaining(['createProject', 'createQueue']),
        );
        await controller.stepElementReached({
            stepSlug: 'createSprint',
            element: getAnchorElement(),
        });
        expect(controller.hintStore.state.hint?.step.slug).toBe('createSprint');
        expect(controller.state.progress?.finishedPresets).toEqual(['createProject']);

        await controller.passStep('createSprint');
        await controller.passStep('createIssue');
        expect(finishPreset).toHaveBeenCalledTimes(1);
        expect(controller.state.base.activePresets).not.toContain('createProject');

        const completion = localStorage.getItem(stateKey);
        const receiver = getTemporaryData();
        receiver.plugin.handleLSEvent(
            new StorageEvent('storage', {key: stateKey, newValue: completion}),
        );

        expect(receiver.controller.state.progress?.finishedPresets).toEqual(['createProject']);
        expect(receiver.controller.state.progress?.presetPassedSteps).toEqual({});

        await controller.runPreset('createProject');
        await controller.passStep('openBoard');
        await controller.cancelPreset('createProject');

        const replayedState = JSON.parse(localStorage.getItem(stateKey) ?? '{}');
        expect(replayedState.progress.finishedPresets).toEqual(['createProject']);
        expect(replayedState.progress.presetPassedSteps).toEqual({});
    });

    it('does not send or receive cross-tab hint closure for a temporary preset', async () => {
        const {controller, plugin} = getTemporaryData();
        const closeKey = plugin.options.closeHintLSKey;

        await controller.runPreset('createProject');
        await controller.stepElementReached({
            stepSlug: 'openBoard',
            element: getAnchorElement(),
        });
        plugin.handleLSEvent(new StorageEvent('storage', {key: closeKey, newValue: 'openBoard'}));

        expect(controller.hintStore.state.open).toBe(true);
        controller.closeHintByUser();
        expect(localStorage.getItem(closeKey)).toBeNull();
    });
});

describe('local storage errors', function () {
    afterAll(() => {
        vi.clearAllMocks();
    });

    it('quota exceeded error -> dont write again', async function () {
        vi.spyOn(Storage.prototype, 'setItem');
        Storage.prototype.setItem = vi.fn(() => {
            throw new DOMException('', 'QuotaExceededError');
        });

        const options = getOptions();
        options.plugins = [new MultiTabSyncPlugin({__unstable_enableStateSync: true})];

        const controller = new Controller(options);
        await controller.setWizardState('collapsed');
        await controller.setWizardState('visible');

        expect(Storage.prototype.setItem).toHaveBeenCalledTimes(1);
    });

    it('non-quota localStorage error -> NOT set quota exceeded flag', async () => {
        vi.spyOn(Storage.prototype, 'setItem');
        Storage.prototype.setItem = vi.fn(() => {
            throw new Error('Different localStorage error');
        });

        const options = getOptions();
        options.plugins = [new MultiTabSyncPlugin({__unstable_enableStateSync: true})];

        const controller = new Controller(options);
        await controller.setWizardState('collapsed');
        await controller.setWizardState('visible');

        expect(Storage.prototype.setItem).toHaveBeenCalledTimes(2);
    });
});
