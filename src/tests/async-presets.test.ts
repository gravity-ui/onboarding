import {Controller} from '../controller';
import {getAnchorElement, getOptions, getOptionsWithCombined} from './utils';
import type {InitOptions} from '../types';

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

const asyncPresetsMap = () => ({
    asyncA: {
        name: 'Async A',
        steps: [{slug: 'asyncAStep1', name: '', description: ''}],
    },
    asyncB: {
        name: 'Async B',
        steps: [{slug: 'asyncBStep1', name: '', description: ''}],
    },
});

const getAsyncOptions = () => {
    const base = getOptions();
    const loader = vi.fn(() => Promise.resolve(asyncPresetsMap()));
    const options = {
        ...base,
        config: {
            ...base.config,
            asyncPresets: loader,
        },
    } as unknown as InitOptions<any, any, any>;
    return {options, loader};
};

describe('async presets — loader invocation', () => {
    it('does NOT invoke loader when no preset-touching method is called', async () => {
        const {options, loader} = getAsyncOptions();
        // eslint-disable-next-line no-new
        new Controller(options);

        expect(loader).not.toHaveBeenCalled(); // synchronous check

        await flushPromises();

        expect(loader).not.toHaveBeenCalled(); // microtask check
    });

    it('invokes loader exactly once when runPreset is called multiple times', async () => {
        const {options, loader} = getAsyncOptions();
        const controller = new Controller(options);

        await controller.runPreset('asyncA');
        await controller.runPreset('asyncB');

        expect(loader).toHaveBeenCalledTimes(1);
    });

    it('shares in-flight promise across concurrent calls', async () => {
        const {options, loader} = getAsyncOptions();
        const controller = new Controller(options);

        await Promise.all([
            controller.runPreset('asyncA'),
            controller.runPreset('asyncB'),
            controller.addPreset('asyncA'),
        ]);

        expect(loader).toHaveBeenCalledTimes(1);
    });

    it.each([false, true])('rejects a temporary suggestion, lazy=%s', async (lazy) => {
        const options = getOptionsWithCombined({activePresets: [], suggestedPresets: []});
        const temporaryPreset = {
            name: 'Temporary preset',
            persistence: 'temporary' as const,
            steps: [{slug: 'temporaryStep', name: '', description: ''}],
        };
        const presets: InitOptions<object, string, string>['config']['presets'] = {
            ...options.config.presets,
        };
        if (!lazy) presets.temporaryPreset = temporaryPreset;

        const loader = vi.fn(async (): Promise<Record<string, typeof temporaryPreset>> =>
            lazy ? {temporaryPreset} : {},
        );
        const controller = new Controller({
            ...options,
            dateNow: () => new Date(Date.UTC(2025, 0, 1)),
            config: {
                presets,
                asyncPresets: loader,
            },
        });
        const beforeSuggest = vi.fn();
        controller.events.subscribe('beforeSuggestPreset', beforeSuggest);

        expect(await controller.suggestPresetOnce('temporaryPreset')).toBe(false);
        expect(loader).toHaveBeenCalledTimes(lazy ? 1 : 0);
        expect(beforeSuggest).not.toHaveBeenCalled();

        expect(await controller.suggestPresetOnce('otherPreset')).toBe(true);
        expect(await controller.suggestPresetOnce('combinedPreset')).toBe(true);
        expect(controller.getSnapshot().base.activePresets).toEqual(['otherPreset', 'internal1']);
        expect(loader).toHaveBeenCalledTimes(1);
    });

    it('does NOT invoke loader when controller is disabled via globalSwitch', async () => {
        const {options, loader} = getAsyncOptions();
        const controller = new Controller({
            ...options,
            globalSwitch: 'off',
        } as any);

        await controller.runPreset('asyncA');
        await controller.addPreset('asyncB');
        await controller.suggestPresetOnce('asyncA');
        // eslint-disable-next-line @typescript-eslint/no-unused-expressions
        controller.userPresets;

        expect(loader).not.toHaveBeenCalled();
    });
});

describe('async presets — step interactions', () => {
    it('passStep for a step from async preset awaits loader', async () => {
        const {options, loader} = getAsyncOptions();
        const controller = new Controller({
            ...options,
            baseState: {
                ...options.baseState,
                availablePresets: ['asyncA'],
                activePresets: ['asyncA'],
            },
        } as any);

        await controller.passStep('asyncAStep1' as any);

        expect(loader).toHaveBeenCalledTimes(1);
    });

    it('stepElementReached for a step from async preset awaits loader', async () => {
        const {options, loader} = getAsyncOptions();
        const controller = new Controller(options);
        const mockElement = document.createElement('div');

        await controller.stepElementReached({
            stepSlug: 'asyncAStep1' as any,
            element: mockElement,
        });

        expect(loader).toHaveBeenCalledTimes(1);
    });
});

describe('async presets — lifecycle methods', () => {
    it('finishPreset on async slug awaits loader', async () => {
        const {options, loader} = getAsyncOptions();
        const controller = new Controller(options);

        await controller.finishPreset('asyncA' as any);

        expect(loader).toHaveBeenCalledTimes(1);
    });

    it('resetPresetProgress on async slug awaits loader', async () => {
        const {options, loader} = getAsyncOptions();
        const controller = new Controller(options);

        await controller.resetPresetProgress('asyncA');

        expect(loader).toHaveBeenCalledTimes(1);
    });
});

describe('async presets — reactive userPresets', () => {
    it('userPresets getter triggers loader (fire-and-forget) and emits stateChange on resolve', async () => {
        const {options, loader} = getAsyncOptions();
        const controller = new Controller(options);
        const listener = vi.fn();
        controller.events.subscribe('stateChange', listener);

        const firstRead = controller.userPresets;
        expect(loader).toHaveBeenCalledTimes(1);
        expect(firstRead.some((p) => p.slug === 'asyncA')).toBe(false);

        await flushPromises();

        expect(listener).toHaveBeenCalled();

        const secondRead = controller.userPresets;
        expect(secondRead.some((p) => p.slug === 'asyncA')).toBe(true);
    });
});

describe('async presets — wizard prefetch', () => {
    it('setWizardState(visible) triggers loader fire-and-forget', async () => {
        const {options, loader} = getAsyncOptions();
        const controller = new Controller({
            ...options,
            baseState: {...options.baseState, wizardState: 'hidden'},
        } as any);

        await controller.setWizardState('visible');

        expect(loader).toHaveBeenCalledTimes(1);
    });
});

describe('async presets — error handling', () => {
    it('rejected loader is surfaced and cached — subsequent calls do not retry', async () => {
        const base = getOptions();
        const loader = vi.fn().mockRejectedValue(new Error('network'));
        const controller = new Controller({
            ...base,
            config: {...base.config, asyncPresets: loader},
        } as any);

        await expect(controller.runPreset('asyncA')).rejects.toThrow('network');
        await expect(controller.runPreset('asyncA')).rejects.toThrow('network');
        await expect(controller.addPreset('asyncA')).rejects.toThrow('network');

        expect(loader).toHaveBeenCalledTimes(1);
    });

    it('does not issue repeated requests across all preset-touching entrypoints when loader keeps failing', async () => {
        const base = getOptions();
        const loader = vi.fn().mockRejectedValue(new Error('offline'));
        const controller = new Controller({
            ...base,
            baseState: {
                ...base.baseState,
                availablePresets: ['createProject', 'asyncA'],
                activePresets: ['asyncA'],
            },
            config: {...base.config, asyncPresets: loader},
        } as any);

        for (let i = 0; i < 20; i++) {
            await controller.runPreset('asyncA').catch(() => {});
            await controller.addPreset('asyncA').catch(() => {});
            await controller.passStep('asyncAStep1' as any).catch(() => {});
            await controller.finishPreset('asyncA' as any).catch(() => {});
            await controller.resetPresetProgress('asyncA').catch(() => {});
            await controller.setWizardState('visible').catch(() => {});
            // eslint-disable-next-line @typescript-eslint/no-unused-expressions
            controller.userPresets;
        }

        expect(loader).toHaveBeenCalledTimes(1);
    });

    it('logs error via controller logger on loader failure', async () => {
        const base = getOptions();
        const loader = vi.fn().mockRejectedValue(new Error('boom'));
        const errorLog = vi.fn();
        const controller = new Controller({
            ...base,
            config: {...base.config, asyncPresets: loader},
            logger: {
                level: 'error' as const,
                logger: {debug: () => {}, error: errorLog},
            },
        } as any);

        await expect(controller.runPreset('asyncA')).rejects.toThrow('boom');
        expect(errorLog).toHaveBeenCalledWith(
            expect.stringContaining('Failed to load async presets'),
            expect.any(Error),
        );
    });
});

describe('async presets — key collisions', () => {
    it('keeps sync preset and logs error when async loader returns colliding key', async () => {
        const base = getOptions();
        const errorLog = vi.fn();
        const syncCreateProject = (base.config.presets as any).createProject;
        const loader = vi.fn().mockResolvedValue({
            createProject: {
                name: 'From async — should be ignored',
                steps: [{slug: 'differentStep', name: '', description: ''}],
            },
            asyncA: {
                name: 'Async A',
                steps: [{slug: 'asyncAStep1', name: '', description: ''}],
            },
        });
        const controller = new Controller({
            ...base,
            config: {...base.config, asyncPresets: loader},
            logger: {
                level: 'error' as const,
                logger: {debug: () => {}, error: errorLog},
            },
        } as any);

        await controller.runPreset('asyncA');

        expect(errorLog).toHaveBeenCalledWith(
            expect.stringContaining('collides with sync preset'),
            'createProject',
        );
        expect(controller.options.config.presets.createProject).toBe(syncCreateProject);
    });
});

describe('async presets — combined presets', () => {
    it('combined preset in sync, internal in async — runPreset loads and resolves', async () => {
        const base = getOptions();
        const syncPresets = {
            combo: {
                name: 'Combo',
                type: 'combined' as const,
                internalPresets: ['innerAsync'],
                pickPreset: () => 'innerAsync',
            },
        };
        const loader = vi.fn().mockResolvedValue({
            innerAsync: {
                name: 'Inner',
                type: 'internal' as const,
                steps: [{slug: 'innerStep', name: '', description: ''}],
            },
        });
        const controller = new Controller({
            ...base,
            config: {presets: syncPresets, asyncPresets: loader},
        } as any);

        const ok = await controller.runPreset('combo');

        expect(loader).toHaveBeenCalledTimes(1);
        expect(ok).toBe(true);
        expect(controller.state.base.activePresets).toContain('innerAsync');
    });

    it('combined preset in async, internals in sync — runPreset loads and resolves', async () => {
        const base = getOptions();
        const syncPresets = {
            innerSync: {
                name: 'Inner',
                type: 'internal' as const,
                steps: [{slug: 'innerStep', name: '', description: ''}],
            },
        };
        const loader = vi.fn().mockResolvedValue({
            comboAsync: {
                name: 'Combo',
                type: 'combined' as const,
                internalPresets: ['innerSync'],
                pickPreset: () => 'innerSync',
            },
        });
        const controller = new Controller({
            ...base,
            config: {presets: syncPresets, asyncPresets: loader},
        } as any);

        const ok = await controller.runPreset('comboAsync');

        expect(loader).toHaveBeenCalledTimes(1);
        expect(ok).toBe(true);
        expect(controller.state.base.activePresets).toContain('innerSync');
    });
});

describe('async presets — reach before load', () => {
    it('keeps a running temporary guide when loading another temporary preset with saved state', async () => {
        const base = getOptions(
            {availablePresets: ['asyncA'], activePresets: ['asyncA'], suggestedPresets: ['asyncA']},
            {presetPassedSteps: {asyncA: ['asyncAStep1']}, finishedPresets: ['asyncA']},
        );
        const controller = new Controller<object, string, string>({
            ...base,
            dateNow: () => new Date(Date.UTC(2025, 0, 1)),
            config: {
                presets: {
                    createProject: {...base.config.presets.createProject, persistence: 'temporary'},
                },
            },
        });
        await controller.runPreset('createProject');
        await controller.passStep('openBoard');
        const element = getAnchorElement();
        await controller.stepElementReached({stepSlug: 'createSprint', element});

        controller.options.config.asyncPresets = async () => ({
            asyncA: {...asyncPresetsMap().asyncA, persistence: 'temporary'},
        });
        await controller.stepElementReached({stepSlug: 'asyncAStep1', element});

        expect(controller.state.base).toMatchObject({
            availablePresets: ['createProject'],
            activePresets: ['createProject'],
            suggestedPresets: ['createProject'],
        });
        expect(controller.state.progress).toEqual({
            presetPassedSteps: {createProject: ['openBoard']},
            finishedPresets: ['asyncA'],
        });
        expect(controller.hintStore.state.hint?.step.slug).toBe('createSprint');
        element.remove();
    });

    it('stepElementReached during pending load resolves and shows hint', async () => {
        const base = getOptions();
        let resolveLoader!: (v: Record<string, any>) => void;
        const loader = vi.fn(
            () =>
                new Promise<Record<string, any>>((res) => {
                    resolveLoader = res;
                }),
        );
        const controller = new Controller({
            ...base,
            baseState: {
                ...base.baseState,
                availablePresets: ['createProject', 'asyncA'],
                activePresets: ['asyncA'],
            },
            config: {...base.config, asyncPresets: loader},
        } as any);

        const mockElement = document.createElement('div');
        document.body.appendChild(mockElement);

        const reachPromise = controller.stepElementReached({
            stepSlug: 'asyncAStep1' as any,
            element: mockElement,
        });

        resolveLoader(asyncPresetsMap());
        await reachPromise;

        expect(loader).toHaveBeenCalledTimes(1);
        expect(controller.hintStore.state.hint?.step.slug).toBe('asyncAStep1');

        document.body.removeChild(mockElement);
    });

    it('element unmounts before load resolves — no hint shown', async () => {
        const base = getOptions();
        let resolveLoader!: (v: Record<string, any>) => void;
        const loader = vi.fn(
            () =>
                new Promise<Record<string, any>>((res) => {
                    resolveLoader = res;
                }),
        );
        const controller = new Controller({
            ...base,
            baseState: {
                ...base.baseState,
                availablePresets: ['createProject', 'asyncA'],
                activePresets: ['asyncA'],
            },
            config: {...base.config, asyncPresets: loader},
        } as any);

        const mockElement = document.createElement('div');
        document.body.appendChild(mockElement);

        const reachPromise = controller.stepElementReached({
            stepSlug: 'asyncAStep1' as any,
            element: mockElement,
        });

        document.body.removeChild(mockElement);
        controller.stepElementDisappeared('asyncAStep1' as any);

        resolveLoader(asyncPresetsMap());
        await reachPromise;

        expect(controller.hintStore.state.hint).toBeUndefined();
    });
});

describe('async presets — suggestPresetOnce', () => {
    it('awaits loader before emitting beforeSuggestPreset so subscribers see merged presets', async () => {
        const {options, loader} = getAsyncOptions();
        const controller = new Controller(options);
        const seenPresets: Array<Record<string, unknown>> = [];
        controller.events.subscribe('beforeSuggestPreset', () => {
            seenPresets.push({...controller.options.config.presets});
            return true;
        });

        await controller.suggestPresetOnce('asyncA');

        expect(loader).toHaveBeenCalledTimes(1);
        expect(seenPresets).toHaveLength(1);
        expect(seenPresets[0]).toHaveProperty('asyncA');
    });
});

describe('async presets — unhandled rejection safety', () => {
    it('fire-and-forget loader failure does not leak unhandledRejection (userPresets getter)', async () => {
        const base = getOptions();
        const loader = vi.fn().mockRejectedValue(new Error('offline'));
        const controller = new Controller({
            ...base,
            config: {...base.config, asyncPresets: loader},
        } as any);

        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);
        try {
            // eslint-disable-next-line @typescript-eslint/no-unused-expressions
            controller.userPresets;
            await flushPromises();
            await flushPromises();
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.removeListener('unhandledRejection', unhandled);
        }
    });

    it('fire-and-forget loader failure does not leak unhandledRejection (setWizardState)', async () => {
        const base = getOptions();
        const loader = vi.fn().mockRejectedValue(new Error('offline'));
        const controller = new Controller({
            ...base,
            baseState: {...base.baseState, wizardState: 'hidden'},
            config: {...base.config, asyncPresets: loader},
        } as any);

        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);
        try {
            await controller.setWizardState('visible');
            await flushPromises();
            await flushPromises();
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.removeListener('unhandledRejection', unhandled);
        }
    });
});

// ─── Lazy preset (per-preset `load`) bug fixes ────────────────────────────────

const getLazyOptions = (
    loaderFn: () => Promise<any> = () =>
        Promise.resolve({
            name: 'Lazy A',
            steps: [{slug: 'lazyAStep1', name: '', description: ''}],
        }),
) => {
    const base = getOptions();
    const loader = vi.fn(loaderFn);
    const options = {
        ...base,
        baseState: {
            ...base.baseState,
            availablePresets: ['createProject', 'lazyA'],
            activePresets: ['lazyA'],
        },
        config: {
            ...base.config,
            presets: {
                ...base.config.presets,
                lazyA: {
                    type: 'lazy' as const,
                    name: 'Lazy A',
                    steps: ['lazyAStep1'],
                    load: loader,
                },
            },
        },
    } as unknown as InitOptions<any, any, any>;
    return {options, loader};
};

describe('lazy presets — passStep finishes preset (Bug 6.2)', () => {
    it('passing the last step of a lazy preset finishes the preset and fires onEnd', async () => {
        const {options} = getLazyOptions();
        const onEnd = vi.fn();
        const optionsWithHook = {
            ...options,
            config: {
                ...options.config,
                presets: {
                    ...(options.config as any).presets,
                    lazyA: {
                        ...(options.config as any).presets.lazyA,
                        // `load` returns a body with an `onEnd` hook so we can assert it fires
                        load: vi.fn(() =>
                            Promise.resolve({
                                name: 'Lazy A',
                                steps: [{slug: 'lazyAStep1', name: '', description: ''}],
                                hooks: {onEnd},
                            }),
                        ),
                    },
                },
            },
        };
        const controller = new Controller(optionsWithHook as any);

        await controller.passStep('lazyAStep1' as any);

        expect(controller.state.progress?.finishedPresets).toContain('lazyA');
        expect(onEnd).toHaveBeenCalledTimes(1);
    });

    it('onStepPass hook fires when a lazy preset step is passed', async () => {
        const onStepPass = vi.fn();
        const {options} = getLazyOptions(() =>
            Promise.resolve({
                name: 'Lazy A',
                steps: [{slug: 'lazyAStep1', name: '', description: '', hooks: {onStepPass}}],
            }),
        );
        const controller = new Controller(options as any);

        await controller.passStep('lazyAStep1' as any);

        expect(onStepPass).toHaveBeenCalledTimes(1);
    });
});

describe('lazy presets — runPreset returns false on loader failure (Bug 6.3)', () => {
    it('returns false instead of throwing when lazy loader rejects', async () => {
        const base = getOptions();
        const controller = new Controller({
            ...base,
            config: {
                ...base.config,
                presets: {
                    ...base.config.presets,
                    lazyFail: {
                        type: 'lazy' as const,
                        name: 'Lazy fail',
                        steps: ['lazyFailStep'],
                        load: vi.fn(() => Promise.reject(new Error('network error'))),
                    },
                },
            },
        } as any);

        const result = await controller.runPreset('lazyFail');

        expect(result).toBe(false);
    });
});

describe('lazy presets — rejected promise cache eviction (Bug 6.4)', () => {
    it('a failed load is evicted so the next loadPreset call retries the loader', async () => {
        let callCount = 0;
        const {options} = getLazyOptions(() => {
            callCount++;
            if (callCount === 1) {
                return Promise.reject(new Error('transient'));
            }
            return Promise.resolve({
                name: 'Lazy A',
                steps: [{slug: 'lazyAStep1', name: '', description: ''}],
            });
        });

        // lazyA must NOT be pre-activated, otherwise runPreset bails out at
        // the "already active" check and never reaches the loader retry.
        const controller = new Controller({
            ...options,
            baseState: {
                ...(options as any).baseState,
                availablePresets: ['createProject'],
                activePresets: [],
            },
        } as any);

        // First attempt — loader fails, promise must be evicted
        const firstResult = await controller.runPreset('lazyA');

        expect(firstResult).toBe(false);

        // Second attempt — loader must be called again (cache evicted)
        const result = await controller.runPreset('lazyA');

        expect(callCount).toBe(2);
        expect(result).toBe(true);
        expect(controller.state.base.activePresets).toContain('lazyA');
    });
});

describe('lazy presets — stepElementReached triggers load (W1 fix)', () => {
    it('reaching the step of an active lazy preset loads the body and shows hint', async () => {
        const {options} = getLazyOptions();
        const controller = new Controller(options as any);

        const el = document.createElement('div');
        document.body.appendChild(el);

        // The whole chain — beforeShowHint approval, body load and the hint
        // show — completes within the awaited reach call.
        await controller.stepElementReached({stepSlug: 'lazyAStep1' as any, element: el});

        expect(controller.hintStore.state.open).toBe(true);
        expect(controller.hintStore.state.hint?.step.slug).toBe('lazyAStep1');

        document.body.removeChild(el);
    });

    it('loader failure during stepElementReached does not throw and shows no hint', async () => {
        const {options} = getLazyOptions(() => Promise.reject(new Error('offline')));
        const controller = new Controller(options as any);

        const el = document.createElement('div');
        document.body.appendChild(el);

        // Must not throw
        await expect(
            controller.stepElementReached({stepSlug: 'lazyAStep1' as any, element: el}),
        ).resolves.toBeUndefined();

        await flushPromises();

        expect(controller.hintStore.state.open).toBe(false);

        document.body.removeChild(el);
    });
});

describe('lazy presets — no prefetch on wizard open', () => {
    it('setWizardState(visible) does NOT load active lazy preset bodies', async () => {
        const {options, loader} = getLazyOptions();
        const controller = new Controller({
            ...options,
            baseState: {...(options as any).baseState, wizardState: 'hidden'},
        } as any);

        expect(loader).not.toHaveBeenCalled();

        await controller.setWizardState('visible');
        await flushPromises();

        // Lazy bodies load on reach, behind the beforeShowHint gate —
        // opening the wizard must not download them.
        expect(loader).not.toHaveBeenCalled();
    });

    it('userPresets getter does NOT load active lazy preset bodies', async () => {
        const {options, loader} = getLazyOptions();
        const controller = new Controller(options as any);

        expect(loader).not.toHaveBeenCalled();

        // eslint-disable-next-line @typescript-eslint/no-unused-expressions
        controller.userPresets;
        await flushPromises();

        expect(loader).not.toHaveBeenCalled();
    });
});

describe('lazy presets — passStep skips loading for passed steps', () => {
    it('does not invoke the loader for a step that is already passed', async () => {
        const {options, loader} = getLazyOptions();
        const controller = new Controller({
            ...options,
            progressState: {
                presetPassedSteps: {lazyA: ['lazyAStep1']},
                finishedPresets: ['lazyA'],
            },
        } as any);

        await controller.passStep('lazyAStep1' as any);

        expect(loader).not.toHaveBeenCalled();
    });
});

describe('lazy presets — passStep with a failing loader', () => {
    it('does not record the step, fire hooks or events when the loader rejects', async () => {
        const {options, loader} = getLazyOptions(() => Promise.reject(new Error('offline')));
        const stepPassListener = vi.fn();
        const controller = new Controller(options as any);
        controller.events.subscribe('stepPass', stepPassListener);

        await controller.passStep('lazyAStep1' as any);

        expect(loader).toHaveBeenCalledTimes(1);
        expect(controller.state.progress?.presetPassedSteps.lazyA).toBeUndefined();
        expect(stepPassListener).not.toHaveBeenCalled();
        expect(controller.state.progress?.finishedPresets).not.toContain('lazyA');
    });

    it('retries the loader on the next passStep call — the rejection is not cached', async () => {
        let calls = 0;
        const {options} = getLazyOptions(() => {
            calls++;
            if (calls === 1) {
                return Promise.reject(new Error('transient'));
            }
            return Promise.resolve({
                name: 'Lazy A',
                steps: [{slug: 'lazyAStep1', name: '', description: ''}],
            });
        });
        const controller = new Controller(options as any);

        await controller.passStep('lazyAStep1' as any);
        await controller.passStep('lazyAStep1' as any);

        expect(calls).toBe(2);
        expect(controller.state.progress?.presetPassedSteps.lazyA).toEqual(['lazyAStep1']);
    });
});

describe('lazy presets — body loads only after beforeShowHint approval', () => {
    it('rejected beforeShowHint does not download the body', async () => {
        const {options, loader} = getLazyOptions();
        const controller = new Controller(options as any);
        controller.events.subscribe('beforeShowHint', () => false);

        const el = document.createElement('div');
        document.body.appendChild(el);

        await controller.stepElementReached({stepSlug: 'lazyAStep1' as any, element: el});

        expect(loader).not.toHaveBeenCalled();
        expect(controller.hintStore.state.open).toBe(false);

        document.body.removeChild(el);
    });

    it('approved beforeShowHint downloads the body and shows the hint in the same reach', async () => {
        const {options, loader} = getLazyOptions();
        const controller = new Controller(options as any);
        controller.events.subscribe('beforeShowHint', () => true);

        const el = document.createElement('div');
        document.body.appendChild(el);

        await controller.stepElementReached({stepSlug: 'lazyAStep1' as any, element: el});

        expect(loader).toHaveBeenCalledTimes(1);
        expect(controller.hintStore.state.open).toBe(true);

        document.body.removeChild(el);
    });
});

describe('lazy presets — alwaysHidden stubs load only through the reach gate', () => {
    const getAlwaysHiddenLazyOptions = () => {
        const {options, loader} = getLazyOptions();
        const presets = {
            ...(options.config as any).presets,
            lazyA: {...(options.config as any).presets.lazyA, visibility: 'alwaysHidden'},
        };
        return {
            options: {...options, config: {...options.config, presets}},
            loader,
        };
    };

    it('loads the body when its step is reached and beforeShowHint approves', async () => {
        const {options, loader} = getAlwaysHiddenLazyOptions();
        const controller = new Controller(options as any);

        expect(loader).not.toHaveBeenCalled();

        const el = document.createElement('div');
        document.body.appendChild(el);
        controller.events.subscribe('beforeShowHint', () => true);

        await controller.stepElementReached({stepSlug: 'lazyAStep1' as any, element: el});

        expect(loader).toHaveBeenCalledTimes(1);
        expect(controller.hintStore.state.open).toBe(true);

        document.body.removeChild(el);
    });

    it('does not load the body when beforeShowHint rejects', async () => {
        const {options, loader} = getAlwaysHiddenLazyOptions();
        const controller = new Controller(options as any);

        const el = document.createElement('div');
        document.body.appendChild(el);
        controller.events.subscribe('beforeShowHint', () => false);

        await controller.stepElementReached({stepSlug: 'lazyAStep1' as any, element: el});

        expect(loader).not.toHaveBeenCalled();
        expect(controller.hintStore.state.open).toBe(false);

        document.body.removeChild(el);
    });
});

describe('lazy presets — finishPreset loads the body', () => {
    it('loads the body so onEnd fires from the loaded preset', async () => {
        const onEnd = vi.fn();
        const {options, loader} = getLazyOptions(() =>
            Promise.resolve({
                name: 'Lazy A',
                steps: [{slug: 'lazyAStep1', name: '', description: ''}],
                hooks: {onEnd},
            }),
        );
        const controller = new Controller(options as any);

        await controller.finishPreset('lazyA');

        expect(loader).toHaveBeenCalledTimes(1);
        expect(onEnd).toHaveBeenCalledTimes(1);
        expect(controller.state.progress?.finishedPresets).toContain('lazyA');
    });

    it('still records progress when the loader fails', async () => {
        const {options} = getLazyOptions(() => Promise.reject(new Error('offline')));
        const controller = new Controller(options as any);

        const ok = await controller.finishPreset('lazyA');

        expect(ok).toBe(true);
        expect(controller.state.progress?.finishedPresets).toContain('lazyA');
    });
});

describe('lazy presets — combined presets with a lazy internal', () => {
    it('runPreset loads the internal returned by pickPreset and fires its hooks', async () => {
        const onBeforeStart = vi.fn();
        const onStart = vi.fn();
        const base = getOptions();
        const controller = new Controller({
            ...base,
            config: {
                ...base.config,
                presets: {
                    ...(base.config as any).presets,
                    lazyInner: {
                        type: 'lazy' as const,
                        name: 'Lazy inner',
                        steps: ['innerStep'],
                        load: () =>
                            Promise.resolve({
                                type: 'internal' as const,
                                steps: [{slug: 'innerStep', name: '', description: ''}],
                                hooks: {onBeforeStart, onStart},
                            }),
                    },
                    combo: {
                        name: 'Combo',
                        type: 'combined' as const,
                        internalPresets: ['lazyInner'],
                        pickPreset: () => 'lazyInner',
                    },
                },
            },
        } as any);

        const ok = await controller.runPreset('combo');

        expect(ok).toBe(true);
        expect(onBeforeStart).toHaveBeenCalledTimes(1);
        expect(onStart).toHaveBeenCalledTimes(1);
        expect(controller.state.base.activePresets).toContain('lazyInner');
    });
});

describe('lazy presets — stub/body step mismatch', () => {
    it('logs an error when the body steps diverge from the stub steps', async () => {
        const errorLog = vi.fn();
        const {options} = getLazyOptions(() =>
            Promise.resolve({
                name: 'Lazy A',
                steps: [{slug: 'differentStep', name: '', description: ''}],
            }),
        );
        const controller = new Controller({
            ...options,
            logger: {
                level: 'error' as const,
                logger: {debug: () => {}, error: errorLog},
            },
        } as any);

        await controller.passStep('lazyAStep1' as any);

        expect(errorLog).toHaveBeenCalledWith(
            expect.stringContaining('do not match lazy stub steps'),
            'lazyA',
            ['lazyAStep1'],
            ['differentStep'],
        );
    });
});
