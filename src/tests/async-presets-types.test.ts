import {
    createAsyncPresets,
    createLazyPreset,
    createOnboarding,
    createPreset,
    createStep,
} from '../index';

const options = {
    config: {
        presets: {
            syncPreset: createPreset({
                name: 'Sync',
                steps: [createStep({slug: 'syncStep', name: '', description: ''})],
            }),
            lazyPreset: createLazyPreset({
                name: 'Lazy',
                steps: ['lazyStep'],
                load: async () =>
                    createPreset({
                        name: 'Lazy loaded',
                        steps: [
                            createStep({
                                slug: 'lazyStep',
                                name: '',
                                description: '',
                                hintParams: {placement: 'bottom'},
                            }),
                        ],
                    }),
            }),
        },
        asyncPresets: async () =>
            createAsyncPresets({
                asyncPreset: createPreset({
                    name: 'Async',
                    steps: [createStep({slug: 'asyncStep', name: '', description: ''})],
                }),
            }),
    },
    baseState: undefined,
    getProgressState: () => Promise.resolve({}),
    onSave: {
        state: () => Promise.resolve(),
        progress: () => Promise.resolve(),
    },
};

const {useOnboardingStep} = createOnboarding(options);

// Never called — body exists only for compile-time checks.
function _typeChecks() {
    useOnboardingStep('syncStep');
    useOnboardingStep('asyncStep');
    useOnboardingStep('lazyStep');

    // @ts-expect-error — unknown slug must fail to compile
    useOnboardingStep('unknownStep');
}

describe('async presets — type inference', () => {
    it('step slugs from asyncPresets are accepted by useOnboardingStep', () => {
        expect(typeof _typeChecks).toBe('function');
    });
});
