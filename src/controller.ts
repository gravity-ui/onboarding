import type {
    BaseState,
    CommonPreset,
    EventTypes,
    EventsMap,
    HintCloseSource,
    InitOptions,
    Preset,
    PresetField,
    PresetStatus,
    ProgressState,
    ReachElementParams,
    ResolvedOptions,
    UserPreset,
} from './types';
import {HintStore} from './hints/hintStore';
import {Logger, createLogger} from './logger';
import {createDebounceHandler} from './debounce';
import {EventEmitter} from './event-emitter';

type Listener = () => void;

type OnboardingState = {base: BaseState; progress?: ProgressState};

const presetLists = ['availablePresets', 'activePresets', 'suggestedPresets'] as const;
const progressRetryDelayMs = 5_000;

function hasTemporaryPersistence<HintParams, Steps extends string>(
    preset?: Preset<HintParams, Steps>,
) {
    return preset?.type !== 'combined' && preset?.persistence === 'temporary';
}

let instanceCounter = 0;

const defaultLoggerOptions = {
    context: 'Onboarding',
};

const getDefaultProgressState = () => ({
    presetPassedSteps: {},
    finishedPresets: [],
});

export class Controller<HintParams, Presets extends string, Steps extends string> {
    static findNextUnpassedStep(presetSteps: string[], passedSteps: string[]): string | undefined {
        if (!presetSteps) {
            return undefined;
        }

        if (passedSteps.length === 0) {
            return presetSteps[0];
        }

        if (passedSteps.includes(presetSteps[presetSteps.length - 1])) {
            // all steps passed
            return undefined;
        }

        for (let i = presetSteps.length - 1; i >= 1; i--) {
            const currentStep = presetSteps[i];
            const currentStepPassed = passedSteps.includes(currentStep);

            const previousStep = presetSteps[i - 1];
            const previousStepPassed = passedSteps.includes(previousStep);

            if (!currentStepPassed && previousStepPassed) {
                return currentStep;
            }
        }

        return undefined;
    }

    options: ResolvedOptions<HintParams, Presets, Steps>;
    state: OnboardingState;
    status: 'idle' | 'active' | 'disabled';
    progressLoadingPromise: Promise<Partial<ProgressState>> | undefined;
    closedHints: Set<Steps>;
    reachedElements: Map<Steps, Element>;
    hintStore: HintStore<HintParams, Presets, Steps>;
    logger: Logger;
    passStepListeners: Set<Listener>;
    events: EventEmitter<EventTypes, EventsMap, any>;

    saveBaseState: () => void;
    saveProgressState: () => void;

    private presetsLoadingPromise: Promise<void> | undefined;
    private presetLoadingPromises = new Map<string, Promise<void>>();
    private progressReady = false;
    private nextProgressRetryAt = 0;
    private pendingProgressSave?: Promise<void>;
    private manualPassHint?: HintStore<HintParams, Presets, Steps>['state']['hint'];
    private resetVersion = 0;

    constructor(
        options: InitOptions<HintParams, Presets, Steps>,
        hintStore?: HintStore<HintParams, Presets, Steps>,
    ) {
        if (options.globalSwitch === 'off') {
            this.status = 'disabled';
        } else {
            this.status = 'idle';
        }

        this.options = this.resolveOptions(options);

        this.events = new EventEmitter(this);
        if (this.options.hooks) {
            for (const [hookName, hookFunction] of Object.entries(this.options.hooks)) {
                if (hookFunction) {
                    this.events.subscribe(hookName as EventTypes, hookFunction);
                }
            }
        }

        this.state = this.getPersistedState({
            base: this.fulfillUserBaseState(options.baseState ?? {}),
        });

        this.closedHints = new Set();
        this.reachedElements = new Map();

        this.hintStore = hintStore || new HintStore(this.events);
        this.passStepListeners = new Set();
        this.logger = createLogger({
            ...defaultLoggerOptions,
            ...this.options.logger,
        });

        if (this.options.debugMode) {
            this.enterDebugMode();
        }

        this.logger.debug('Initialized');

        if (instanceCounter > 0) {
            this.logger.error(
                'Should be only one Controller instance for page. Multiple instances can cause inconsistent state and race conditions',
            );
        }
        instanceCounter++;

        if (this.options.plugins) {
            for (const plugin of this.options.plugins) {
                plugin.apply({onboarding: this});
                this.logger.debug('Init onboarding plugin', plugin.name);
            }
        }

        this.saveBaseState = createDebounceHandler(() => {
            this.options.onSave.state(this.state.base);
        }, 100);

        this.saveProgressState = createDebounceHandler(async () => {
            try {
                this.progressLoadedGuard();
                await this.options.onSave.progress(this.getPersistedProgress(this.state.progress));
            } catch (error) {
                this.logger.error('Failed to save onboarding progress', error);
            }
        }, 100);

        this.events.emit('init', {});
    }

    enterDebugMode = () => {
        // @ts-ignore
        window.gravityOnboarding = this;
        this.logger.debug('Controller available as window.gravityOnboarding', this);
    };

    resolveOptions = (
        options: InitOptions<HintParams, Presets, Steps>,
    ): ResolvedOptions<HintParams, Presets, Steps> => {
        const resolvedPresets = {} as Record<Presets, Preset<HintParams, Steps>>;

        for (const [presetKey, preset] of Object.entries<PresetField<HintParams, Steps>>(
            options.config.presets,
        )) {
            resolvedPresets[presetKey as Presets] = this.resolveOnePreset(presetKey, preset);
        }

        const hasTemporaryPresets =
            options.config.asyncPresets ||
            Object.values<Preset<HintParams, Steps>>(resolvedPresets).some(hasTemporaryPersistence);

        return {
            ...options,
            config: {
                ...options.config,
                presets: resolvedPresets,
            },
            onSave: hasTemporaryPresets
                ? {
                      state: (state) => options.onSave.state(this.getPersistedBase(state)),
                      progress: (progress) =>
                          options.onSave.progress(this.getPersistedProgress(progress)),
                  }
                : options.onSave,
        };
    };

    loadProgress = () => this.ensureProgressLoaded(false);

    hasCompletedAction = (actionId: string) =>
        (this.state.progress ?? this.options.progressState)?.completedActions?.includes(actionId) ??
        false;

    completeAction = async (actionId: string) => {
        const {hint} = this.hintStore.state;
        const resetVersion = this.resetVersion;
        const matchesVisibleStep =
            hint?.step.targetAction === actionId &&
            this.manualPassHint !== hint &&
            this.hintStore.state.open &&
            this.state.base.enabled &&
            this.state.base.activePresets.includes(hint.preset);

        try {
            const recording = this.recordAction(actionId, resetVersion);
            if (matchesVisibleStep && resetVersion === this.resetVersion) {
                await Promise.all([
                    recording,
                    this.passPresetStep(hint.preset, hint.step.slug, hint),
                ]);
            } else {
                await recording;
            }
        } catch (error) {
            this.logger.error('Failed to complete target action', error);
        }
    };

    passStep = (stepSlug: Steps) => {
        const hint = this.hintStore?.state.hint;
        if (
            !hint ||
            hint.step.slug !== stepSlug ||
            hint.step.targetAction === undefined ||
            !this.state.base.availablePresets.includes(hint.preset)
        ) {
            return this.passAvailableStep(stepSlug);
        }

        this.manualPassHint = hint;
        return this.passAvailableStep(stepSlug).finally(() => {
            if (this.manualPassHint === hint) this.manualPassHint = undefined;
        });
    };

    setWizardState = async (state: BaseState['wizardState']) => {
        if (this.status === 'disabled') {
            return;
        }

        if (state === 'visible' || state === 'collapsed') {
            // eslint-disable-next-line no-void
            void this.ensurePresetsLoaded();
        }

        this.state.base.wizardState = state;
        await this.events.emit('wizardStateChanged', {wizardState: state});
        await this.updateBaseState();
    };

    setOnboardingEnabled = async (enabled: boolean) => {
        if (this.status === 'disabled') {
            return;
        }

        this.state.base.enabled = enabled;
        await this.updateBaseState();
    };

    stepElementReached = async ({
        stepSlug,
        element,
    }: Omit<ReachElementParams<Presets, Steps>, 'preset'>) => {
        if (this.status === 'disabled') {
            return;
        }

        const resetVersion = this.resetVersion;
        await this.ensurePresetsLoaded();

        this.logger.debug('Step element reached', stepSlug, element);
        this.reachedElements.set(stepSlug, element);

        const preset = this.findActivePresetWithStep(stepSlug);

        if (!preset) {
            this.logger.debug('Not found active preset for step', stepSlug);
            return;
        }

        const stepData = {
            preset,
            stepSlug,
            element,
        };
        const shouldProcessAppearance = await this.events.emit('stepElementReached', {stepData});

        if (shouldProcessAppearance && resetVersion === this.resetVersion) {
            await this.processElementAppearance(stepData);
        } else {
            this.logger.debug('Reject process appearance', stepSlug);
        }
    };

    processElementAppearance = async (stepData: ReachElementParams<Presets, Steps>) => {
        const resetVersion = this.resetVersion;
        const {preset, element, stepSlug} = stepData;

        if (!(await this.ensureHintProgress())) {
            this.logger.debug('Hint progress unavailable', preset, stepSlug);
            return;
        }

        if (this.hintStore.state.open) {
            if (this.hintStore.state.hint?.step.slug === stepSlug) {
                this.hintStore.updateHintAnchor({element, step: stepSlug});
            }
            return;
        }

        if (this.closedHints.has(stepSlug)) {
            this.logger.debug('Hint for step was shown and closed', preset, stepSlug);
            return;
        }

        const nextStep = this.findNextStepForPreset(preset);
        if (stepSlug !== nextStep) {
            this.logger.debug(`Step ${stepSlug} not is next step(${nextStep}). Preset ${preset}`);
            return;
        }

        if (!stepData.element.isConnected) {
            this.logger.debug('Element disappeared', stepData.element, stepSlug);
            return;
        }

        const isLazyStub = this.isLazyStub(preset);

        if (!isLazyStub) {
            const stepPrecheck = this.getStepBySlugAndPreset(stepSlug, preset);
            if (!stepPrecheck) {
                this.logger.debug('Unknown step', preset, stepSlug);
                return;
            }
        }

        const allowRun = await this.events.emit('beforeShowHint', {stepData});
        if (!allowRun) {
            this.logger.debug('Show hint has been canceled by beforeShowHint event', stepData);
            return;
        }

        if (isLazyStub && !(await this.ensurePresetLoaded(preset))) {
            return;
        }

        const step = this.getStepBySlugAndPreset(stepSlug, preset);

        if (!step) {
            this.logger.debug('Unknown step', preset, stepSlug);
            return;
        }

        // The anchor may be replaced while asynchronous checks are pending.
        const currentElement = this.reachedElements.get(stepSlug);
        if (!currentElement?.isConnected) {
            this.logger.debug('Element disappeared while preparing hint', currentElement, stepSlug);
            return;
        }

        if (this.hintStore.state.open || resetVersion !== this.resetVersion) return;

        if (this.isTemporaryPreset(preset) && !this.state.base.activePresets.includes(preset)) {
            return;
        }

        this.logger.debug(`Display hint for step ${stepSlug}`);
        this.events.emit('showHint', {preset, step: stepSlug});

        this.options.showHint?.({preset, element: currentElement, step});
        this.hintStore.showHint({preset, element: currentElement, step});

        if (step.passMode === 'onShowHint' && resetVersion === this.resetVersion) {
            await this.passStep(stepSlug);
        }
    };

    stepElementDisappeared = (stepSlug: Steps) => {
        this.logger.debug(`Step element ${stepSlug} disappeared`);

        const step = this.getStepBySlug(stepSlug);

        if (step?.closeOnElementUnmount !== false) {
            this.closeHint(stepSlug, 'elementHidden');
        }
    };

    closeHintByUser = (stepSlug?: Steps, eventSource: HintCloseSource = 'closedByUser') => {
        const currentHintStep = this.hintStore.state.hint?.step.slug;
        this.logger.debug('Close hint(internal)', currentHintStep);
        if (stepSlug && stepSlug !== currentHintStep) {
            this.logger.debug('Hint for step', stepSlug, 'is not current hint');
            return;
        }

        if (currentHintStep) {
            this.closedHints.add(currentHintStep);
            const preset = this.findActivePresetWithStep(currentHintStep);
            const step = this.getStepBySlugAndPreset(currentHintStep, preset);
            step?.hooks?.onCloseHintByUser?.({eventSource});
            step?.hooks?.onCloseHint?.({eventSource});
        }

        if (this.hintStore.state.hint) {
            this.events.emit('closeHintByUser', {
                hint: this.hintStore.state.hint,
                eventSource,
            });
        }

        this.hintStore.closeHint(eventSource);
        this.checkReachedHints();
    };

    getSnapshot = () => {
        return this.state;
    };

    isTemporaryPreset(preset: string) {
        return hasTemporaryPersistence(this.options.config.presets[preset as Presets]);
    }

    getPersistedState(state: OnboardingState = this.state): OnboardingState {
        const base = this.getPersistedBase(state.base);
        return state.progress
            ? {base, progress: this.getPersistedProgress(state.progress)}
            : {base};
    }

    applyPersistedState(state: OnboardingState) {
        const hydrated = this.getPersistedState(state);
        for (const field of presetLists) {
            hydrated.base[field].push(
                ...this.state.base[field].filter((preset) => this.isTemporaryPreset(preset)),
            );
        }

        if (this.state.progress) {
            if (hydrated.progress) {
                for (const [preset, steps] of Object.entries(
                    this.state.progress.presetPassedSteps,
                )) {
                    if (this.isTemporaryPreset(preset))
                        hydrated.progress.presetPassedSteps[preset] = steps;
                }
            } else {
                hydrated.progress = this.state.progress;
            }
        }

        this.state = hydrated;
        this.emitStateChange();
    }

    subscribe = (listener: Listener) => {
        this.events.subscribe('stateChange', listener);

        return () => {
            this.events.unsubscribe('stateChange', listener);
        };
    };

    get userPresets() {
        if (this.status !== 'disabled') {
            // eslint-disable-next-line no-void
            void this.ensurePresetsLoaded();
        }
        const allUserPresetSlugs = [
            ...new Set([
                ...Object.keys(this.options.config.presets),
                ...this.state.base.availablePresets,
                ...this.state.base.activePresets,
                ...(this.state.progress?.finishedPresets ?? []),
            ]),
        ];

        const userExistedPresetSlugs = allUserPresetSlugs.filter(this.isVisiblePreset) as Presets[];

        return userExistedPresetSlugs
            .map((presetSlug) => {
                let status: PresetStatus = 'unPassed';
                let slug: Presets | undefined;

                try {
                    slug = this.resolvePresetSlug(presetSlug);
                } catch {
                    status = 'unPassed';
                }

                if (!slug) {
                    status = 'unPassed';
                } else if (this.state.base.activePresets.includes(slug)) {
                    status = 'inProgress';
                } else if (this.state.progress?.finishedPresets.includes(slug)) {
                    status = 'finished';
                }

                return {
                    slug: presetSlug,
                    name: (
                        this.options.config.presets[presetSlug] as CommonPreset<HintParams, Steps>
                    ).name,
                    description: (
                        this.options.config.presets[presetSlug] as CommonPreset<HintParams, Steps>
                    ).description,
                    status,
                };
            })
            .filter((userPreset) => Boolean(userPreset)) as UserPreset<Presets>[];
    }

    addPreset = async (presetArg: string | string[]) => {
        if (this.status === 'disabled') {
            return;
        }

        await this.ensurePresetsLoaded();

        const presets = this.filterExistedPresets(
            Array.isArray(presetArg) ? presetArg : [presetArg],
        ).filter((preset) => !this.isTemporaryPreset(preset));
        this.logger.debug('Add new presets', presets);

        for (const preset of presets) {
            this.events.emit('addPreset', {preset});

            if (this.state.base.availablePresets.includes(preset)) {
                return;
            }
            this.state.base.availablePresets.push(preset);
        }

        if (presets.length > 0) {
            await this.updateBaseState();
        }
    };

    suggestPresetOnce = async (preset: string) => {
        this.logger.debug('Suggest preset', preset);

        if (this.state.base.suggestedPresets.includes(preset)) {
            this.logger.debug('Preset has already been suggested', preset);
            return false;
        }

        const knownPreset = this.options.config.presets[preset as Presets];
        if (hasTemporaryPersistence(knownPreset)) return false;

        if (this.status !== 'disabled') {
            await this.ensurePresetsLoaded();

            if (!knownPreset && this.isTemporaryPreset(preset)) return false;
        }

        const allowRun = await this.events.emit('beforeSuggestPreset', {preset});

        if (allowRun && (await this.runPreset(preset))) {
            return true;
        }

        this.logger.debug('Preset suggestion cancelled', preset);
        await this.events.emit('suggestPresetCancelled', {preset});
        return false;
    };

    runPreset = async (presetToRunSlug: string) => {
        if (this.status === 'disabled') {
            return false;
        }

        const resetVersion = this.resetVersion;
        await this.ensurePresetsLoaded();
        // A rejected loader means there is no body — runPreset returns false
        // instead of propagating the exception to the caller.
        if (this.isLazyStub(presetToRunSlug) && !(await this.ensurePresetLoaded(presetToRunSlug))) {
            return false;
        }

        if (!this.presetExistsGuard(presetToRunSlug)) {
            return false;
        }

        const presetToRun = this.options.config.presets[presetToRunSlug];
        const presetSlug = await this.pickAndLoadPresetSlug(presetToRunSlug);
        if (!presetSlug) {
            return false;
        }

        if (this.isTemporaryPreset(presetSlug)) {
            if (presetToRun.type === 'combined') return false;

            await this.ensureRunning();
            this.progressLoadedGuard();
            await this.cancelResolvedPreset(presetSlug);
            if (resetVersion !== this.resetVersion) return false;
            delete this.state.progress.presetPassedSteps[presetSlug];
        }

        this.logger.debug('Running preset', presetSlug);

        const presetHooks = this.getPresetHooks(presetToRunSlug, presetSlug);
        for (const hooks of presetHooks) {
            await hooks.onBeforeStart?.();
        }

        await this.events.emit('beforeRunPreset', {preset: presetSlug});
        if (resetVersion !== this.resetVersion) return false;

        const {availablePresets, activePresets, suggestedPresets} = this.state.base;
        if (!availablePresets.includes(presetSlug)) availablePresets.push(presetSlug);
        if (activePresets.includes(presetSlug)) return false;

        activePresets.push(presetSlug);
        if (!suggestedPresets.includes(presetSlug)) suggestedPresets.push(presetSlug);

        await this.closeHint();
        if (resetVersion !== this.resetVersion) return false;

        const actualPreset = this.options.config.presets[presetSlug] as CommonPreset<
            HintParams,
            Steps
        >;
        actualPreset.steps?.forEach(({slug}) => {
            this.closedHints.delete(slug);
        });

        this.events.emit('runPreset', {preset: presetSlug});
        for (const hooks of presetHooks) {
            hooks.onStart?.();
        }

        this.checkReachedHints();

        await this.updateBaseState();

        this.logger.debug('Preset ran', presetSlug);

        return true;
    };

    cancelPreset = async (preset: string) => {
        if (this.status === 'disabled') return false;

        await this.ensurePresetsLoaded();
        const resolvedPreset = this.resolvePresetSlug(preset);
        return resolvedPreset ? this.cancelResolvedPreset(resolvedPreset) : false;
    };

    finishPreset = async (presetToFinish: Presets, shouldSave = true) => {
        if (this.status === 'disabled') {
            return false;
        }

        const resetVersion = this.resetVersion;
        await this.ensurePresetsLoaded();

        // take normal or find internal
        const presetSlug = this.resolvePresetSlug(presetToFinish);
        if (!presetSlug) {
            return false;
        }

        await this.ensureRunning();
        this.progressLoadedGuard();

        const temporary = this.isTemporaryPreset(presetSlug);
        const active = this.state.base.activePresets.includes(presetSlug);
        const alreadyFinished = this.state.progress.finishedPresets.includes(presetSlug);
        if (alreadyFinished && !(temporary && active)) {
            this.logger.debug('Preset already finished', presetToFinish);
            return true;
        }

        if (temporary && !active) {
            return false;
        }

        if (this.isLazyStub(presetSlug)) {
            await this.ensurePresetLoaded(presetSlug);
        }

        if (resetVersion !== this.resetVersion) return false;
        this.logger.debug('Preset finished', presetToFinish);

        this.events.emit('finishPreset', {preset: presetSlug});

        for (const hooks of this.getPresetHooks(presetToFinish, presetSlug)) {
            hooks.onEnd?.();
        }

        if (resetVersion !== this.resetVersion) return false;
        this.state.base.activePresets = this.state.base.activePresets.filter(
            (activePresetSlug) => activePresetSlug !== presetSlug,
        );
        if (!alreadyFinished) {
            this.state.progress.finishedPresets.push(presetSlug);
        }

        if (shouldSave) {
            await this.updateBaseState();
            await this.updateProgress();
        }

        return true;
    };

    resetPresetProgress = async (
        presetArg: string | string[],
        {removeFromSuggested} = {removeFromSuggested: false},
    ) => {
        if (this.status === 'disabled') {
            return;
        }

        await this.ensurePresetsLoaded();

        this.logger.debug('Reset progress for', presetArg);
        await this.ensureRunning();
        this.progressLoadedGuard();

        const presets = this.filterExistedPresets(
            Array.isArray(presetArg) ? presetArg : [presetArg],
        )
            .map((preset) => this.resolvePresetSlug(preset))
            .filter((preset) => Boolean(preset)) as Presets[];

        this.state.progress.finishedPresets = this.state.progress.finishedPresets.filter(
            (preset) => !presets.includes(preset as Presets),
        );

        for (const preset of presets) {
            delete this.state.progress.presetPassedSteps[preset];
            if (this.isTemporaryPreset(preset)) await this.cancelResolvedPreset(preset);
        }

        this.state.base.activePresets = this.state.base.activePresets.filter(
            (preset) => !presets.includes(preset as Presets),
        );

        if (removeFromSuggested) {
            this.state.base.suggestedPresets = this.state.base.suggestedPresets.filter(
                (preset) => !presets.includes(preset as Presets),
            );
        }

        this.events.emit('resetPresetProgress', {presets});

        await this.updateBaseState();
        await this.updateProgress();
        this.logger.debug('Progress reset finished', presetArg);
    };

    async ensureRunning() {
        if (this.status !== 'idle') {
            return;
        }

        try {
            await this.ensureProgressLoaded(true);
        } catch {
            this.logger.error('progress data loading error');
        }
    }

    initProgressState(state: Partial<ProgressState>, activate = true) {
        if (activate) this.status = 'active';
        this.progressReady = true;

        this.applyPersistedState({
            base: this.state.base,
            progress: {...getDefaultProgressState(), ...state},
        });

        this.logger.debug('Onboarding progress data initialized');
    }

    async resetToDefaultState() {
        const cancellations = (this.state.base.activePresets as Presets[])
            .filter((preset) => this.isTemporaryPreset(preset))
            .map((preset) => this.cancelResolvedPreset(preset));

        const visiblePreset = this.hintStore.state.hint?.preset;
        if (visiblePreset && this.isTemporaryPreset(visiblePreset)) {
            this.closeHint(undefined, 'interrupted');
        }

        this.progressReady = true;
        this.state = {
            base: this.getPersistedBase(this.fulfillUserBaseState({})),
            progress: getDefaultProgressState(),
        };
        this.resetVersion++;
        this.manualPassHint = undefined;

        await Promise.all([...cancellations, this.updateBaseState(), this.updateProgress()]);
    }

    closeHint = (stepSlug?: Steps, eventSource: HintCloseSource = 'externalEvent') => {
        const currentHintStep = this.hintStore.state.hint?.step.slug;
        this.logger.debug('Close hint(internal)', currentHintStep);
        if (stepSlug && stepSlug !== currentHintStep) {
            this.logger.debug('Hint for step', stepSlug, 'is not current hint');
            return;
        }

        if (currentHintStep) {
            const step = this.getStepBySlug(currentHintStep);
            step?.hooks?.onCloseHint?.({eventSource});
        }

        this.hintStore.closeHint(eventSource);
    };

    emitStateChange = () => {
        this.state = JSON.parse(JSON.stringify(this.state));

        this.events.emit('stateChange', {state: this.state});
    };

    checkReachedHints() {
        this.reachedElements.forEach((element, stepSlug) => {
            if (!element.isConnected) {
                this.reachedElements.delete(stepSlug);
            }
        });

        this.logger.debug(`Check reached hints. Found ${this.reachedElements.size}`);

        for (const [stepSlug, element] of this.reachedElements) {
            this.stepElementReached({stepSlug, element});
        }
    }

    loadPreset(slug: string): Promise<void> {
        if (this.status === 'disabled') {
            return Promise.resolve();
        }

        const preset = this.options.config.presets[slug as Presets];

        if (!preset || preset.type !== 'lazy') {
            // Not a lazy preset (sync preset, already-loaded preset or unknown slug).
            return Promise.resolve();
        }

        const cached = this.presetLoadingPromises.get(slug);
        if (cached) {
            return cached;
        }

        const loading = preset
            .load()
            .catch((err) => {
                this.logger.error('Failed to load lazy preset', slug, err);
                // Evict the rejected promise so the next call can retry the loader.
                this.presetLoadingPromises.delete(slug);
                throw err;
            })
            .then((loadedPreset) => {
                // Replace the lazy stub with the fully resolved preset.
                const resolved = this.resolveOnePreset(slug, loadedPreset);

                if (resolved.type !== 'combined' && resolved.type !== 'lazy') {
                    const bodySteps = resolved.steps.map((bodyStep) => bodyStep.slug);

                    if (preset.steps.join() !== bodySteps.join()) {
                        this.logger.error(
                            'Loaded preset steps do not match lazy stub steps',
                            slug,
                            preset.steps,
                            bodySteps,
                        );
                    }
                }

                const presets = this.options.config.presets as Record<
                    string,
                    Preset<HintParams, Steps>
                >;
                presets[slug] = resolved;
                this.emitStateChange();
            });

        // Attach a no-op handler so fire-and-forget callers don't leak an unhandled rejection.
        loading.catch(() => {});
        this.presetLoadingPromises.set(slug, loading);

        return loading;
    }

    private async ensureHintProgress() {
        if (!this.state.base.enabled) return false;

        if (
            this.progressReady ||
            this.progressLoadingPromise ||
            this.getOnboardingDate().getTime() >= this.nextProgressRetryAt
        ) {
            await this.ensureRunning();
        }

        return Boolean(this.state.progress);
    }

    private async ensureProgressLoaded(activate: boolean) {
        if (!this.progressReady) {
            let stored = this.options.progressState;
            if (!stored) {
                try {
                    this.progressLoadingPromise ??= this.options.getProgressState();
                    stored = await this.progressLoadingPromise;
                } catch (error) {
                    this.progressLoadingPromise = undefined;
                    this.nextProgressRetryAt =
                        this.getOnboardingDate().getTime() + progressRetryDelayMs;
                    throw error;
                }
            }
            if (!this.progressReady) {
                this.initProgressState(stored, activate);
                return;
            }
        }
        if (activate) this.status = 'active';
    }

    private getPresetHooks(requested: Presets, resolved: Presets) {
        const slugs = requested === resolved ? [resolved] : [requested, resolved];
        return slugs
            .map((slug) =>
                this.options.config.presets[slug] &&
                this.options.config.presets[slug].type !== 'lazy'
                    ? this.options.config.presets[slug].hooks
                    : undefined,
            )
            .filter((hooks) => hooks !== undefined);
    }
    private isLazyStub(slug: string): boolean {
        return this.options.config.presets[slug as Presets]?.type === 'lazy';
    }

    private async pickAndLoadPresetSlug(presetToRunSlug: Presets): Promise<Presets | false> {
        const presetToRun = this.options.config.presets[presetToRunSlug];

        if (presetToRun.type === 'lazy') {
            this.logger.error('Lazy preset is not loaded', presetToRunSlug);
            return false;
        }

        const presetSlug = (
            presetToRun.type === 'combined' ? await presetToRun.pickPreset() : presetToRunSlug
        ) as Presets;

        if (this.isLazyStub(presetSlug) && !(await this.ensurePresetLoaded(presetSlug))) {
            return false;
        }

        return presetSlug;
    }

    private async ensurePresetLoaded(slug: string): Promise<boolean> {
        const preset = this.options.config.presets[slug as Presets];

        if (!preset || preset.type !== 'lazy') {
            return true;
        }

        try {
            await this.loadPreset(slug);
            return true;
        } catch {
            return false;
        }
    }

    private resolveOnePreset = (
        presetKey: string,
        preset: PresetField<HintParams, Steps>,
    ): Preset<HintParams, Steps> => {
        return typeof preset === 'function'
            ? preset({
                  goNextStep: this.goNextStep.bind(this, presetKey as Presets),
                  goPrevStep: this.goPrevStep.bind(this, presetKey as Presets),
              })
            : preset;
    };

    private mergeLoadedPresets = (loaded: Record<string, PresetField<HintParams, Steps>>) => {
        const presets = this.options.config.presets as Record<string, Preset<HintParams, Steps>>;
        const newTemporaryPresets = new Set<string>();
        for (const [presetKey, preset] of Object.entries(loaded)) {
            if (presets[presetKey]) {
                this.logger.error(
                    'Async preset key collides with sync preset, keeping sync entry',
                    presetKey,
                );
                continue;
            }
            const resolved = this.resolveOnePreset(presetKey, preset);
            presets[presetKey] = resolved;
            if (hasTemporaryPersistence(resolved)) {
                newTemporaryPresets.add(presetKey);
                delete this.state.progress?.presetPassedSteps[presetKey];
            }
        }
        if (newTemporaryPresets.size > 0) {
            for (const field of presetLists) {
                this.state.base[field] = this.state.base[field].filter(
                    (slug) => !newTemporaryPresets.has(slug),
                );
            }
        }
    };

    private ensurePresetsLoaded = (): Promise<void> => {
        if (!this.options.config.asyncPresets) {
            return Promise.resolve();
        }
        if (this.presetsLoadingPromise) {
            return this.presetsLoadingPromise;
        }

        const loading = this.options.config
            .asyncPresets()
            // catch before then — only loader errors are logged; merge errors propagate as-is
            .catch((err) => {
                this.logger.error('Failed to load async presets', err);
                throw err;
            })
            .then((loadedPresets) => {
                this.mergeLoadedPresets(loadedPresets);
                this.emitStateChange();
            });
        // attach a no-op handler so fire-and-forget callers don't leak an unhandled rejection
        loading.catch(() => {});
        this.presetsLoadingPromise = loading;

        return loading;
    };

    private fulfillUserBaseState = (userState: Partial<BaseState>): BaseState => {
        const nowDate = this.getOnboardingDate();
        const defaultState = {
            availablePresets: [],
            activePresets: [],
            suggestedPresets: [],
            wizardState: 'hidden' as const,
            enabled: false,
            lastUserActivity: nowDate.toUTCString(),
        };

        const isUserStateComplete =
            Object.keys(userState).length === Object.keys(defaultState).length;

        if (isUserStateComplete) {
            return userState as BaseState;
        }

        this.events.emit('applyDefaultState', {});

        return {
            ...defaultState,
            ...this.options.customDefaultState,
            ...userState,
        } as BaseState;
    };

    private getOnboardingDate() {
        return this.options.dateNow?.() ?? new Date();
    }

    private resolvePresetSlug = (presetSlug: string) => {
        if (!this.presetExistsGuard(presetSlug)) {
            return undefined;
        }
        const preset = this.options.config.presets[presetSlug];

        return preset.type === 'combined' ? this.findInternalPreset(presetSlug) : presetSlug;
    };

    private findInternalPreset = (presetSlug: Presets) => {
        const preset = this.options.config.presets[presetSlug];

        if (preset.type !== 'combined') {
            return undefined;
        }

        const activeInternalPreset = this.state.base.activePresets.find((slug) =>
            preset.internalPresets.includes(slug),
        ) as Presets | undefined;

        const finishedInternalPreset = this.state.progress?.finishedPresets.find((finishedPreset) =>
            preset.internalPresets.includes(finishedPreset),
        ) as Presets | undefined;

        return activeInternalPreset || finishedInternalPreset;
    };

    private filterExistedPresets = (presets: string[]) => {
        // @ts-ignore
        return presets.filter((slug) => Boolean(this.options.config.presets[slug])) as Presets[];
    };

    private getPersistedBase(state: BaseState) {
        const base = {...state};
        for (const field of presetLists) {
            base[field] = state[field].filter((preset) => !this.isTemporaryPreset(preset));
        }
        return base;
    }

    private getPersistedProgress(progress: ProgressState) {
        const snapshot: ProgressState = JSON.parse(JSON.stringify(progress));
        for (const preset of Object.keys(snapshot.presetPassedSteps)) {
            if (this.isTemporaryPreset(preset)) delete snapshot.presetPassedSteps[preset];
        }
        return snapshot;
    }

    private async cancelResolvedPreset(preset: Presets) {
        const {activePresets} = this.state.base;
        const active = activePresets.includes(preset);
        const visible = this.hintStore.state.hint?.preset === preset;
        if (!active && !visible) return false;

        const temporary = this.isTemporaryPreset(preset);
        if (active) {
            this.state.base.activePresets = activePresets.filter((slug) => slug !== preset);
            if (temporary && this.state.progress)
                delete this.state.progress.presetPassedSteps[preset];
        }

        if (visible) this.closeHint(undefined, 'interrupted');

        if (active) {
            const cancellation = this.events.emit('cancelPreset', {preset});
            if (temporary) this.emitStateChange();
            else await this.updateBaseState();
            await cancellation;
        }

        this.checkReachedHints();
        return true;
    }

    private isVisiblePreset = (presetSlug: string) => {
        if (!this.checkPresetExists(presetSlug)) {
            return false;
        }

        const preset = this.options.config.presets[presetSlug as Presets];

        if (preset.type === 'internal' || this.isTemporaryPreset(presetSlug)) {
            return false;
        }

        // Lazy presets are never shown in the wizard —
        // only their loaded bodies are, after replacement.
        if (preset.type === 'lazy') {
            return false;
        }

        const userHasPreset =
            this.state.base.availablePresets.includes(presetSlug) ||
            this.state.progress?.finishedPresets.includes(presetSlug);

        const presetVisibility = 'visibility' in preset ? preset.visibility : undefined;
        const isPresetMarkAsVisible = presetVisibility !== 'initialHidden';

        return presetVisibility !== 'alwaysHidden' && (isPresetMarkAsVisible || userHasPreset);
    };

    private findNextStepForPreset(presetSlug: Presets) {
        this.progressLoadedGuard();

        const preset = this.options.config.presets[presetSlug as Presets];

        if (!preset || preset.type === 'combined') {
            return false;
        }

        const presetSteps =
            preset.type === 'lazy' ? preset.steps : preset.steps.map((step) => step.slug);
        const passedSteps = this.getPassedSteps(presetSlug);

        if (!presetSteps || !passedSteps) {
            this.logger.debug('Unknown preset', preset);
            return undefined;
        }

        return Controller.findNextUnpassedStep(presetSteps, passedSteps) as Steps;
    }

    private findActivePresetWithStep(stepSlug: Steps) {
        const presets = this.findPresetsWithStep(stepSlug).filter((presetName) =>
            this.state.base.activePresets.includes(presetName),
        );

        if (presets.length > 1) {
            this.logger.error('More than 1 active preset for step', stepSlug);
        }

        return presets[0];
    }

    private findAvailablePresetWithStep(stepSlug: Steps) {
        const presets = this.findPresetsWithStep(stepSlug).filter(
            (presetName) =>
                this.state.base.availablePresets.includes(presetName) &&
                (!this.isTemporaryPreset(presetName) ||
                    this.state.base.activePresets.includes(presetName)),
        );

        let targetPreset = presets[0];
        if (presets.length > 1) {
            this.logger.error('More than 1 available preset for step', stepSlug, presets);
            const activePreset = presets.find((presetName) =>
                this.state.base.activePresets.includes(presetName),
            );

            if (activePreset) {
                targetPreset = activePreset;
            }
        }

        return targetPreset;
    }

    private findPresetsWithStep(stepSlug: Steps) {
        return Object.keys(this.options.config.presets).filter((presetName) => {
            const preset = this.options.config.presets[presetName as Presets];

            if (!preset || preset.type === 'combined') {
                return false;
            }

            if (preset.type === 'lazy') {
                // Lazy presets match by pre-declared step slugs only —
                // full step bodies are unavailable until the preset is loaded.
                return preset.steps?.includes(stepSlug) ?? false;
            }

            return preset?.steps.some((step) => step.slug === stepSlug) ?? false;
        }) as Array<Presets>;
    }

    private getPassedSteps(preset: Presets) {
        return this.state.progress?.presetPassedSteps[preset] ?? [];
    }

    private async recordAction(actionId: string, resetVersion: number) {
        if (!this.progressReady) await this.loadProgress();
        if (resetVersion !== this.resetVersion) return;
        this.progressLoadedGuard();

        const firstCompletion = !this.hasCompletedAction(actionId);
        if (firstCompletion) {
            const actions = this.state.progress.completedActions ?? [];
            this.state.progress.completedActions = [...actions, actionId];
            await this.updateProgress();
        } else {
            await this.pendingProgressSave;
        }

        if (resetVersion !== this.resetVersion) return;
        this.events
            .emit('targetActionCompleted', {actionId, firstCompletion})
            .catch((error) => this.logger.error('Target action listener failed', error));
    }

    private async passAvailableStep(stepSlug: Steps) {
        if (this.status === 'disabled') {
            return;
        }

        const resetVersion = this.resetVersion;
        await this.ensurePresetsLoaded();

        this.logger.debug('Step passed', stepSlug);

        const preset = this.findAvailablePresetWithStep(stepSlug);

        if (!preset) {
            return;
        }

        await this.ensureRunning();
        this.progressLoadedGuard();

        if (this.isLazyStub(preset)) {
            const passedSteps = this.state.progress.presetPassedSteps[preset] ?? [];
            if (passedSteps.includes(stepSlug)) {
                this.logger.debug('Step already passed', preset, stepSlug);
                return;
            }

            if (!(await this.ensurePresetLoaded(preset))) {
                this.logger.debug('Skip step pass — lazy preset failed to load', preset, stepSlug);
                return;
            }
        }

        if (resetVersion === this.resetVersion) await this.passPresetStep(preset, stepSlug);
    }

    private async passPresetStep(
        preset: Presets,
        stepSlug: Steps,
        targetHint?: HintStore<HintParams, Presets, Steps>['state']['hint'],
    ) {
        const temporary = this.isTemporaryPreset(preset);
        if (temporary && !this.state.base.activePresets.includes(preset)) {
            return;
        }

        const step = this.getStepBySlugAndPreset(stepSlug, preset);
        if (step?.passRestriction === 'afterPrevious') {
            const nextStepSlug = this.findNextStepForPreset(preset);
            if (nextStepSlug !== stepSlug) {
                this.logger.debug(
                    'Pass restriction passAvailable=afterPrevious for step',
                    stepSlug,
                );
                return;
            }
        }

        const actionId = targetHint?.step.targetAction;
        await this.savePassedStepData(preset, stepSlug, () => {
            step?.hooks?.onStepPass?.();
            this.events.emit(
                'stepPass',
                actionId === undefined
                    ? {preset, step: stepSlug}
                    : {preset, step: stepSlug, source: 'targetAction', actionId},
            );

            if (
                step?.passMode !== 'onShowHint' &&
                (!temporary || this.hintStore.state.hint?.preset === preset) &&
                (!targetHint || this.hintStore.state.hint === targetHint)
            ) {
                this.logger.debug('Close hint on step', stepSlug);
                this.closeHintByUser(undefined, 'stepPassed');
                this.checkReachedHints();
            }
        });
    }

    private async savePassedStepData(preset: Presets, step: Steps, callback?: () => void) {
        this.progressLoadedGuard();
        const resetVersion = this.resetVersion;

        const passedSteps = this.getPassedSteps(preset);

        if (passedSteps.includes(step)) {
            this.logger.debug('Step already passed', preset, step);
            return;
        }

        this.state.progress.presetPassedSteps[preset] = [...passedSteps, step];

        // eslint-disable-next-line callback-return
        callback?.();
        if (resetVersion !== this.resetVersion) return;

        if (this.isLastStepPassed(preset)) {
            if (!(await this.finishPreset(preset, false))) return;
            await Promise.all([this.updateBaseState(), this.updateProgress()]);
        } else {
            await this.updateProgress();
        }
    }

    private isLastStepPassed(presetSlug: Presets) {
        const preset = this.options.config.presets[presetSlug];

        if (!preset || preset.type === 'combined') {
            return false;
        }

        const lastStepSlug =
            preset.type === 'lazy'
                ? preset.steps[preset.steps.length - 1]
                : preset.steps[preset.steps.length - 1].slug;
        return this.getPassedSteps(presetSlug).includes(lastStepSlug);
    }

    private updateProgress() {
        this.progressLoadedGuard();
        this.logger.debug('Update progress data', this.state.progress);

        this.pendingProgressSave = Promise.resolve(this.saveProgressState());
        this.emitStateChange();
        return this.pendingProgressSave;
    }

    private async updateBaseState() {
        this.logger.debug('Update onboarding state', this.state.base);

        this.emitStateChange();

        await this.saveBaseState();
    }

    private presetExistsGuard(preset: string): preset is Presets {
        if (!this.checkPresetExists(preset)) {
            this.logger.error('No preset in config', preset);

            if (!this.options.ignoreUnknownPresets) {
                throw new Error('No preset in config');
            }

            return false;
        }

        return true;
    }

    private checkPresetExists(preset: string) {
        return preset in this.options.config.presets;
    }

    private progressLoadedGuard(): asserts this is this & {
        state: {base: BaseState; progress: ProgressState};
    } {
        if (!this.state.progress) {
            this.logger.error('Onboarding progress not loaded');
            throw new Error('Onboarding progress not loaded');
        }
    }

    private getStepBySlug(stepSlug: Steps) {
        for (const presetName of Object.keys(this.options.config.presets)) {
            const step = this.getStepBySlugAndPreset(stepSlug, presetName as Presets);

            if (step) {
                return step;
            }
        }

        return undefined;
    }

    private getStepBySlugAndPreset(stepSlug: Steps, presetSlug: Presets) {
        const targetPreset = this.options.config.presets[presetSlug];

        if (!targetPreset || targetPreset.type === 'combined' || targetPreset.type === 'lazy') {
            return undefined;
        }

        return targetPreset.steps.find((presetStep) => presetStep.slug === stepSlug);
    }

    private async goNextStep(presetSlug: Presets) {
        const nextStep = this.findNextStepForPreset(presetSlug);

        if (!nextStep) {
            return;
        }

        await this.passStep(nextStep);
    }

    private async goPrevStep(presetSlug: Presets) {
        this.progressLoadedGuard();

        const preset = this.options.config.presets[presetSlug as Presets];

        if (!preset || preset.type === 'combined' || preset.type === 'lazy') {
            return;
        }

        if (
            this.isTemporaryPreset(presetSlug) &&
            !this.state.base.activePresets.includes(presetSlug)
        ) {
            return;
        }

        const presetSteps = preset.steps.map((step) => step.slug);
        const passedSteps = this.getPassedSteps(presetSlug);

        const lastPassedStep = passedSteps[passedSteps.length - 1];
        const lastPassedStepIndex = presetSteps.indexOf(lastPassedStep as Steps);

        if (lastPassedStepIndex === -1) {
            return;
        }
        this.state.progress.presetPassedSteps[presetSlug] = presetSteps.slice(
            0,
            lastPassedStepIndex,
        );
        this.closeHint();

        this.closedHints.delete(lastPassedStep as Steps);
        this.checkReachedHints();

        await this.updateProgress();
    }
}
