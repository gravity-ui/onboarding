# @gravity-ui/onboarding &middot; [![npm package](https://img.shields.io/npm/v/@gravity-ui/onboarding)](https://www.npmjs.com/package/@gravity-ui/onboarding) [![CI](https://img.shields.io/github/actions/workflow/status/gravity-ui/onboarding/.github/workflows/ci.yml?label=CI&logo=github)](https://github.com/gravity-ui/onboarding/actions/workflows/ci.yml?query=branch:main)

Create hint based onboarding scenarios and manage promo activities in your service.
Use with React, any other frameworks or vanilla JS.

- **Small**. Onboarding ~4Kb, promo-manager ~8kb. Zero dependencies
- **Well tested**. ~80% test coverage
- **Small code footprint**. Create onboarding scenario config and connect each step to UI with couple lines of code.
- **No UI**. Use your own components
- Good TypeScript support

# Table of Contents

- [Package contents](#package-contents)
- [Onboarding guide](#onboarding-guide)
  - [How to use onboarding](#how-to-use-onboarding)
  - [Onboarding configuration](#onboarding-configuration)
  - [Plugins](#onboarding-plugins)
  - [Events](#events)
- [Promo manager](#promo-manager)
  - [How to use promo manager](#how-to-use-promo-manager)
  - [Condition and constraints](#condition-and-constraints)
  - [JSON config](#json-config)
  - [Onboarding integration](#onboarding-integration)

## Install

```shell
npm i @gravity-ui/onboarding
```

# Package contents

This package contains 2 tools:

- Onboarding - tool for creating hint based onboarding for service users. Create presets with steps, bind to elements and call methods. Onboarding will keep user progress and calculate next hint to show.

- Promo manager - tool for managing any promo activities you push into user: banners, informers, advertisements of new features, UX surveys, educational popup. Put all promos in config and specify the conditions. Promo manager will keep user progress and calculate next promo to show.

# Onboarding guide

You can try it out in [playground](https://stackblitz.com/edit/vitejs-vite-77hphtee?file=src%2Fonboarding%2Flib.ts)

## How to use onboarding

<details>
  <summary>Basic react example</summary>

```typescript jsx
// onboarding/lib.ts
import {createOnboarding, createPreset} from '@gravity-ui/onboarding';

export const {
  useOnboardingStep,
  useOnboardingPreset,
  useOnboardingHint,
  useOnboarding,
  controller,
} = createOnboarding({
  config: {
    presets: {
    // createPreset - wrapper for better type inference
      todoListFirstUsage: createPreset({
        name: '',
        steps: [
          createStep({
            slug: 'createTodoList',
            name: 'create-todo-list',
            description: 'Click button to create todo list',
          }),
          /* other scanario steps */
        ],
      }),
    },
  },
  // onboarding state from backend
  baseState: () => {/* ... */},
  getProgressState: () => {/* ... */},
  // save new onboarding state to backend
  onSave: {
    state: (state) => {/* ... */},
    progress: (progress) => {/* ... */},
  },
});
```

```typescript jsx
// Hint.tsx
import { useCallback } from 'react';
import { Popup } from '@gravity-ui/uikit';
import { useOnboardingHint } from './lib.ts';

export const OnboardingHint = () => {
  const { anchorRef, hint, open, onClose } = useOnboardingHint();

  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  return (
    <>
      <Popup
        anchorElement={anchorRef.current}
        open={open}
        onOpenChange={handleClose}
      >
        <h3>{hint?.step.name}</h3>
        {hint?.step.description}
      </Popup>
    </>
  );
};
```

```typescript jsx
// todo-list.tsx
import { useOnboardingStep } from './onboarding/lib';

export const SomeFeature = () => {
  const { pass, ref } = useOnboardingStep('createTodoList');

  return (
    <Button
      onClick={() => {
        pass();
        handleAddTodoList();
      }}
      ref={ref}
      // ...
    >
      "Add new list"
    </Button>
  );

};
```

If you dont have access to target element you can use `useOnboardingStepBySelector`

```typescript jsx
// todo-list.tsx
import {useOnboardingStepBySelector} from '../todo-list-onboarding.ts';

const ref = useRef()
useOnboardingStepBySelector({
  element: ref.current,
  selector: '.deep_nested_element',
  step: 'createFirstIssue'
});

return (
  <Button
    onClick={() => {
      pass();
      handleAddTodoList();
    }}
    ref={ref}
    // ...
  >
    "Add new list"
  </Button>
);
```


</details>

## Onboarding configuration


### Onboarding options
You can configure onboarding

```typescript jsx
const onboardingOptions = {
  config: {
    presets: {/**/},
  },
  globalSwitch: 'off', // optional.  turn off onboarding globally. For example in some entire env 
  ignoreUnknownPresets: true, // optional. will not thorow error for unknown presets
  baseState: {/**/}, // initial state for current user
  getProgressState: () => {/**/}, // function to load user progress
  customDefaultState: {/**/}, // optional. will apply this value for user with no base state
  onSave: {
    // functions to save user state
    state: (state) => {/**/},
    progress: (progress) => {/**/},
  },
  showHint: (state) => {}, // optional. function to show hint. Only for vanilla js usage
  logger: { // optional. you can specify custom logger
    level: 'error' as const,
    logger: {
      debug: () => {/**/},
      error: () => {/**/},
    },
  },
  debugMode: true, // optional. true will show a lot of debug messages. Recommended for dev environment
  plugins: [/**/], // optional. you can use existing plugins or write your own
  // optional. you can subscribe to onboarding events
  hooks: {
    showHint: ({preset, step}) => {/**/},
    stepPass: ({preset, step}) => {/**/},
    addPreset: ({preset}) => {/**/},
    beforeRunPreset: ({preset}) => {/**/},
    runPreset: ({preset}) => {/**/},
    finishPreset: ({preset}) => {/**/},
    beforeSuggestPreset: ({preset}) => {/**/},
    beforeShowHint: ({stepData}) => {/**/},
    stateChange: ({state}) => {/**/},
    hintDataChanged: ({state}) => {/**/},
    closeHint: ({hint, eventSource}) => {/**/},
    closeHintByUser: ({hint, eventSource}) => {/**/},
    init: () => {/**/},
    wizardStateChanged: ({wizardState}) => {/**/},
    applyDefaultState: ({wizardState}) => {/**/},
  },
};
```

## Common preset configuration
For default preset you can specify properties:

```typescript jsx
const onboardingOptions = {
  config: {
    presets: {
      // you can use goPrevStep and goNextStep in steps
      createProject: createPreset(({goPrevStep, goNextStep}) => ({
        // preset name should be unique
        name: 'Creating project', // text for user
        type: 'default', // optional. 'default'(default value) | 'interlal' | 'combined'
        visibility: 'visible', // optional. 'visible'(defaule value) | 'initialHidden' | 'alwaysHidden';
        description: '', // optional, text for user
        steps: [
          {
            slug: 'openBoard', // step slug must be unique across all presets
            name: '', // text to show in popup
            description: '', // text to show in popup
            placement: 'top', // optional. Hint placement for step
            passMode: 'onAction', // optional. 'onAction'(default value) | 'onShowHint' - trigger step pass on hint show
            hintParams: {
              // you can use theese actions in Hint component to display buttons
              actions: [
                {
                  children: 'Go back',
                  view: 'action' as const,
                  onClick: () => {
                    goNextStep()
                  },
                },
                {
                  children: 'Go next',
                  view: 'action' as const,
                  onClick: () => {
                    goNextStep()
                  },
                },
              ],
            }, // optional. any custom properties for hint
            closeOnElementUnmount: false, // optional. default valeue - false. Will close hint when element umnounts. 'True' not reccomended in general^ but may me helpful for some corners
            passRestriction: 'afterPrevious', // optional. afterPrevious will block pass step is previous not passed
            hooks: {
              // optional
              onStepPass: () => {/**/},
              onCloseHint: () => {/**/},
              onCloseHintByUser: () => {/**/},
            },
          },
        ],
        hooks: {
          // optional
          onBeforeStart: () => {/**/},
          onStart: () => {/**/},
          onEnd: () => {/**/},
        },
      })),
    },
  },
};
```

### Temporary presets

Set `persistence: 'temporary'` on a common or internal preset to keep its active run and passed steps in memory. Pass its own slug to `runPreset` to start it explicitly. The wizard, `suggestPresetOnce`, and combined presets skip temporary presets.

Read `controller.state.base.activePresets` and `controller.state.progress?.presetPassedSteps` for live progress in the current tab. Both preset modes use the same step and completion events. The snapshots passed to `onSave` and shared by `MultiTabSyncPlugin` omit temporary activation and steps.

Finishing a run saves the preset in `finishedPresets`. Each explicit `runPreset` call clears that temporary preset's in-memory steps and starts from the first step. The saved completion is preserved during a replay, and the `finishPreset` event is emitted after each run completes. By default, presets use `persistence: 'persistent'`.

On replay, both `onBeforeStart` and `beforeRunPreset` observe the cleared step progress. Starting a preset closes the currently visible hint before emitting `runPreset`.

For a page-scoped run, call `cancelPreset` when leaving the page:

```ts
await controller.runPreset('pageGuide');

await controller.cancelPreset('pageGuide');
```

Cancelling an unfinished run clears the temporary progress and preserves any previous completion. For presets managed by the promo manager, the slot is released on completion or cancellation. A final hint with `passMode: 'onShowHint'` is recorded as complete when shown and keeps its slot until it closes.

### Combined presets

For combined preset you need to add internal preset to config and specify `pickPreset` function.

```typescript jsx
import {createInternalPreset, createCombinedPreset, createOnboarding} from '@gravity-ui/onboarding';

createOnboarding({
    config: {
        presets: {
            //  you need to add internal presets. Here it is internal1 and internal2
            internal1:  createInternalPreset({
                name: 'Internal2',
                type: 'internal' as const,
                steps: [/* ... */]
            }),
            internal2:  createInternalPreset({
                name: 'Internal2',
                type: 'internal' as const,
                steps: [/* ... */],
            }),
            // combined preset has no steps
            combined: createCombinedPreset({
                name: 'combined',
                type: 'combined' as const,
                // pickPreset calls on preset start and resolve combined preset to specific internal preset
                pickPreset: () => {
                    if(someCondition) {
                        return 'internal1'
                    }
                    
                    return 'internal2'
                },
                internalPresets: ['internal1', 'internal2'],
            }),
        },
    },
});
```

 You can find more examples in [test data](https://github.com/gravity-ui/onboarding/blob/main/src/tests/utils.ts#L71)

### Async presets

For large onboardings the text and i18n bundled into presets may not be needed until the user actually reaches a step. You can move heavy preset bodies into a separate chunk using `config.asyncPresets`:

```typescript jsx
// heavy-presets.ts — lives in its own chunk, pulls i18n with it
import {createAsyncPresets, createPreset} from '@gravity-ui/onboarding';
import {i18n} from './i18n';

export default createAsyncPresets({
  createProject: createPreset({
    name: i18n('createProject.name'),
    steps: [/* ... */],
  }),
  viewReports: createPreset({
    name: i18n('viewReports.name'),
    steps: [/* ... */],
  }),
});
```

Wrap the async map in `createAsyncPresets` — this identity helper preserves the literal map type so `Presets` and `Steps` unions are inferred correctly at the `createOnboarding` call-site.

```typescript jsx
// lib.ts
import {createOnboarding, createPreset} from '@gravity-ui/onboarding';

createOnboarding({
  config: {
    presets: {
      // sync presets stay inlined
      quickTour: createPreset({ /* ... */ }),
    },
    // single loader — one import = one code-split chunk = one request
    asyncPresets: () => import('./heavy-presets').then((m) => m.default),
  },
  // ...rest unchanged
});
```

Semantics:

- The loader is invoked **at most once** per controller lifecycle, the first time any preset-body-touching method is called (`runPreset`, `addPreset`, `suggestPresetOnce`, `passStep`, `stepElementReached`, `finishPreset`, `resetPresetProgress`, wizard opening, reading `userPresets`). A disabled controller never triggers the loader.
- `suggestPresetOnce` skips the loader for a temporary preset in the synchronous configuration. For a preset defined by the loader, it checks eligibility after loading and before notifying suggestion listeners.
- While the loader is in-flight, concurrent calls share the same promise — no duplicate requests.
- If the loader rejects, the error is logged and bubbles up to the caller, and the rejection is cached — subsequent calls surface the same error without re-invoking the loader. To retry after a persistent failure (e.g. user clicks "try again"), recreate the controller.
- Slugs from the async map are still statically inferred — `useOnboardingStep('slugFromAsyncPreset')` remains type-safe.
- If an async key collides with a sync key, the sync preset wins and an error is logged.
- Consumers that destructure `controller.options.config.presets` at module level see only the sync subset until the loader resolves. Read through controller methods or the `userPresets` getter (which re-emits `stateChange` on resolve) instead.

### Lazy presets

When only individual presets are heavy (e.g. one promo scenario pulling in lots of i18n), declare them with `type: 'lazy'` and a per-preset `load()` instead of moving the whole map into `asyncPresets`:

```typescript jsx
// lib.ts
import {createLazyPreset, createOnboarding, createPreset} from '@gravity-ui/onboarding';

createOnboarding({
  config: {
    presets: {
      quickTour: createPreset({ /* ... */ }),
      heavyPromo: createLazyPreset({
        name: 'Heavy promo',
        visibility: 'alwaysHidden',
        steps: ['promoStep'],
        load: () => import('./heavy-promo').then((m) => m.default),
      }),
    },
  },
  // ...rest unchanged
});
```

Semantics:

- The stub declares the step slugs statically, so `useOnboardingStep('promoStep')` stays type-safe and step routing works before the body arrives. Hint params are inferred from the loaded body's steps.
- The body loads only when it is actually needed: on the first `passStep` of a not-yet-passed step, when `runPreset`/`finishPreset` need the preset hooks, or when a step is reached — the latter only after `beforeShowHint` subscribers (e.g. promo-manager) approve showing the hint. A rejected promo never downloads the chunk.
- There is no prefetch: opening the wizard (`setWizardState`) or reading `userPresets` never downloads lazy bodies — every lazy load, including `alwaysHidden` promo presets, goes through the gated reach path.
- If a step of a lazy preset is already passed, no download happens — users who finished onboarding long ago still perform the actions, and their progress is already saved.
- If the loaded body's step slugs diverge from the stub's declared steps, an error is logged — routing follows the stub before the load and the body after it.
- **Failure semantics differ from `asyncPresets**: a failed lazy loader is retried on the next triggering call** — the rejection is not cached, so a transient offline period or a stale chunk URL after a deploy recovers without recreating the controller. Each failure logs an error.

### Target actions

Several steps can share `targetAction: 'exportReport'`. Report that action after the export succeeds. In React, `useTargetAction` binds the ID. Outside React, call `controller.completeAction('exportReport')` directly.

```tsx
const {controller, useTargetAction} = createOnboarding(onboardingOptions);

function ExportButton() {
    const {completeAction} = useTargetAction('exportReport');

    async function handleExport() {
        await exportReport();
        await completeAction();
    }

    return <button onClick={handleExport}>Export report</button>;
}
```

The controller checks which hint is visible when you call `completeAction()`. With onboarding enabled, a matching pending step in an active preset can pass immediately. Its `stepPass` event includes `source: 'targetAction'` and `actionId`. A Next button that calls `passStep` completes only the step.

- If an export dialog unmounts the button and closes the hint before the export succeeds, the action is recorded. The step stays pending and its hint can appear again when the button returns.
- With `baseState.enabled` set to `false` or `globalSwitch: 'off'`, reporting an action records it without advancing a step.
- A step with `passMode: 'onShowHint'` passes when its hint opens. Reporting the action later leaves the hint open without a second `stepPass`.

The controller restores `ProgressState.completedActions` from `progressState` or `getProgressState`. Applying a progress snapshot replaces the action history. An empty or omitted `completedActions` field means no actions are recorded. `resetToDefaultState()` clears action, step and preset progress. Resetting a single preset preserves shared actions.

Await `controller.loadProgress()` to load saved progress before evaluating synchronous promo conditions. This works without starting onboarding.

```ts
await controller.loadProgress();

const exportPromo = {
    slug: 'exportGuide',
    conditions: [() => !controller.hasCompletedAction('exportReport')],
};
```

If the initial progress load fails, `completeAction()` logs the error and resolves without recording the action or emitting `targetActionCompleted`. A later successful load only restores saved IDs. Report the action again to record it. For five seconds after a load failure, the controller skips automatic retries when a hint anchor appears. Explicit calls to `loadProgress()` or `completeAction()` can retry immediately.

Once progress is loaded, a new ID is recorded in memory immediately. `completeAction()` resolves after the debounced save is dispatched to `onSave.progress`. Saves run independently and may finish out of order. The host can enforce write order if its storage requires it. A failed save leaves the ID in memory, and reporting it again skips the action write.

Subscribe to `targetActionCompleted` to receive `{actionId, firstCompletion}` when an action report completes. `firstCompletion` is true for the first local registration of an ID. Restoring saved IDs is silent.

If `resetToDefaultState()` runs while a report is waiting for the initial read or a pending save to be dispatched, the controller drops that report and skips its `targetActionCompleted` event. Reports started after the reset use the cleared progress.

## Events

You can use event system. Available events: `showHint`, `stepPass`, `targetActionCompleted`, `addPreset`, `beforeRunPreset`, `runPreset`, `finishPreset`, `cancelPreset`, `beforeSuggestPreset`, `stepElementReached`, `beforeShowHint`, `stateChange`, `hintDataChanged`, `closeHint`, `init`, `wizardStateChange`

```typescript jsx
controller.events.subscribe('beforeShowHint', callback);
```

Callbacks can be async. Returning `false` from `stepElementReached`, `beforeShowHint` or `beforeSuggestPreset` cancels the corresponding onboarding operation.

```typescript jsx
controller.events.subscribe('stepElementReached', async () => {
    /* ... */
    if(someCondition) {
        // forbid show hint
        return false
    }
});
```

## Onboarding plugins

You can use plugins

- **MultiTabSyncPlugin** - synchronizes the closing of the hint and the state (experimentally between tabs). The user will not have to hack one hint several times if he opened the page in several tabs.
  State synchronization also synchronizes the state of completed/not completed scenarios and the wizard, but **may lead to memory leaks**. Disabled by default, enable at your own risk
- **WizardPlugin** - useful if you have a wizard where the user can see his scenarios and can start them. Plugin
  - loads progress at startup if the wizard is open
  - shows hint when showing wizard if its element is visible
  - closes hint when closing wizard
  - closes hint when starting preset and erases progress for unfinished presets
  - expands wizard when preset is finished
- **PromoPresetPlugin** - adds logic around presets with `visibility: 'alwaysHidden'`. Such presets are considered promo presets and additional logic is attached to them.
  - hints of promo presets are not displayed while wizard is open
  - hints of regular presets are not displayed while wizard is hidden
  - (optional) toggles enabled state in user state if hint needs to be displayed
  - (optional) toggles enabled state in user state when issuing (suggestPresetOnce) preset

Example:
```typescript jsx
import {createOnboarding} from '@gravity-ui/onboarding';
import {
  MultiTabSyncPlugin,
  PromoPresetsPlugin,
  WizardPlugin,
} from '@gravity-ui/onboarding/dist/plugins';

const {controller} = createOnboarding({
  /* ... */
  plugins: [
    new MultiTabSyncPlugin({
      enableStateSync: false, // Experimantal. Default - false(recommended). Sync all onboarding state.
      enableCloseHintSync: true, // closes hont in all browser tabs,
      changeStateLSKey: 'onboarding.plugin-sync.changeState', // localStorage key for state sync
      closeHintLSKey: 'onboarding.plugin-sync.closeHint', // localStorage key for close hint in all tabs
    }),
    new PromoPresetsPlugin({
      turnOnWhenShowHint: true, // Default - true. Force to turn on onboarding, when promo hint should be shown
      turnOnWhenSuggestPromoPreset: true, // Default - true. Force to turn on onboarding, when promo preset suggested
    }),
    new WizardPlugin(),
  ],
});
```

---

You can write your own plugin

```typescript jsx
import {createOnboarding} from '@gravity-ui/onboarding';
import {WizardPlugin} from '@gravity-ui/onboarding/dist/plugins';

const myPlugin = {
  apply: (onboarding) => {
    /**
     * Do something with onboarding controller
     * For exampe subscribe on event
     *  onboarding.events.subscribe('init', () => {});
     */
  },
};

const {controller} = createOnboarding({
  /**/
  plugins: [new WizardPlugin(), myPlugin],
});
```

# Promo manager

## How to use promo-manager
### 1. Init promo manager and setup the progress update

```typescript jsx
// promo-manager.ts

import { createPromoManager } from '@gravity-ui/onboarding/dist/promo-manager';
import { ShowOnceForPeriod } from '@gravity-ui/onboarding/dist/promo-manager/helpers';

export const { controller, usePromoManager, useActivePromo } = createPromoManager({
    config: {
        promoGroups: [{
            slug: 'poll',
            conditions: [ShowOnceForPeriod({month: 1})],
            promos: [
                {
                    slug: 'issuePoll',
                    conditions: [ShowOncePerMonths(6)],
                    meta: {...}
                },
            ],
        }],
    },
    progressState: () => {/* ... */},
    getProgressState: () => {/* ... */},
    onSave: {
        progress: (state) => () => {/* ... */},
    },
});
```

### 2. Trigger promo in your component

```typescript jsx
// TriggerExample.tsx

import { usePromoManager } from './promo-manager';

const { status, requestStart, skipPromo } = usePromoManager('issuePoll');

useMount(() => {
    requestStart();
});

useUnmount(() => {
    skipPromo();
});

if(status === 'active') {
    // allowed to run. Do something
}
```

## Condition and constraints
You can use conditions for each promo. Or use constraints to set limitations between promos.

Promo could be started only if
- All promo conditions returns true
- All promo group condition returns true
- All constraints passed

```typescript jsx
import {
    ShowOnceForSession,
    ShowOnceForPeriod,
    MatchUrl,
    LimitFrequency
} from '@gravity-ui/onboarding/dist/promo-manager/helpers';

const groupOfPolls = {
    slug: 'groupOfPolls',
    promos: [
        {slug: 'somePoll', conditions: [ShowOnceForPeriod({month: 1})]},
        {slug: 'pollForPageWithparam', conditions: [
            MatchUrl('param=value'),
            ShowOnceForPeriod({month: 5})
        ]}
    ],
}

const groupOfHints = {
    slug: 'groupOfHints',
    conditions: [ShowOnceForSession()],
    promos: [
        {slug: 'someHint'},
        {slug: 'hintForSpecificPage', conditions: [
            MatchUrl('/folder/\\w{5}/page$'),
        ]},
    ],
}

const {controller} = createPromoManager({
    config: {
        constraints: [
            LimitFrequency({
                slugs: ['somePoll', 'groupOfHints'], // can use promos slugs and group slugs
                interval: {days: 1},
            })
        ],
        promoGroups: [groupOfHints, groupOfPolls]
    },
});

```
---
You can write your own conditions.
```typescript jsx

const user = {/**/} // get user from state
const usersWithLanguage = (language) => user.language = language;

const promo = {slug: 'somePoll', conditions: [usersWithLanguage('english')]};
```
---
## Promo manager events

Promo manager can run promo on events.

```typescript
const promo = {
    slug: 'promo1',
    conditions: [],
    trigger: {on: 'someCustomEvent', timeout: 1000}
}

const {controller} = createPromoManager({
    config: {
        promoGroups: [{
            slug: 'group',
            conditions: [],
            promos: [promo],
        }]
    },
});

controller.sendEvent('someCustomEvent')
```

You can also use `UrlEventPlugin` to run promos on specific url. Promo will run when user opens page.

```typescript
const {controller} = createPromoManager({
    config: {
        promoGroups: [
            {
                slug: '1',
                promos: [
                    {
                        slug: 'promo1',
                        conditions: [MatchUrl('/folder/\\w{5}/page$'),],
                        trigger: {on: 'pageOpened', timeout: 2000},
                    },
                ],
            },
        ],
    },
    plugins: [new UrlEventsPlugin({eventName: 'pageOpened'})],
})
```

## JSON config

You can define conditions, constraints as JSON serializable objects. So you can take config from json, parse it and use. It can be useful for editing config without rebuild project and release.


```typescript

const usersWithLanguage = (language) => user.language = language;

const {controller} = createPromoManager({
    config: { // config section now can be parsed from json
        constraints: [
            {
                helper: 'LimitFrequency',
                args: [{
                    slugs: ['somePoll', 'groupOfHints'], // can use promos slugs and group slugs
                    interval: {days: 1},
                }],
            },
        ],
        promoGroups: [{
            slug: 'groupOfPolls',
            promos: [
                {
                    slug: 'somePoll',
                    conditions: [{
                        helper: 'ShowOnceForPeriod',
                        args: [{month: 1}]
                    }]
                },
                {
                    slug: 'pollForPageWithparam',
                    conditions: [
                        {
                            helper: 'MatchUrl',
                            args: ['param=value']
                        },
                        {
                            helper: 'usersWithLanguage',
                            args: ['English']
                        },
                    ]
                }
            ],
        }]
    },
    conditionHelpers: {
        usersWithLanguage,
    },
});
```

## Onboarding integration

You can use onboarding with `PromoPresetsPlugin` to show advertising and educational hints. You can use promo manager to limit frequency and set constraint with other promo in service.

```typescript
import {
    createOnboarding
} from "./index";

const {controller: onboardingController} = createOnboarding({
    config: {
        presets: {
            coolNewFeature: {
                name: 'Cool feature',
                visibility: 'alwaysHidden',
                steps: [/**/]
            },
            coolNewFeature2: {
                name: 'Cool feature2',
                visibility: 'alwaysHidden',
                steps: [/**/],
            }
        }
    },
    plugins: [new PromoPresetsPlugin(),]
   /**/
})

const {controller} = createPromoManager({
    ...testOptions,
    config: {
        promoGroups: [
            {
                slug: 'hintPromos',
                conditions: [ShowOnceForSession()], // only 1 promo hint for session
                promos: [
                    {
                        slug: 'coolNewFeature', // slug = onboarding preset name
                        conditions: [/**/], //  you can add additional conditions
                    },
                ],
            },
        ],
    },
    onboarding: {
        getInstance: () => onboardingController,
        groupSlug: 'hintPromos',
    },
});
```

### Integration modes

#### `mode: 'hint'` (default)

The existing behaviour. The promo slot is requested on every `beforeShowHint`
and released when the hint is closed (`closeHint`). Omitting `mode` selects
this path, so there is **no migration needed** for existing consumers.

#### `mode: 'preset'`

The preset lifecycle owns the slot:

| Onboarding event | Promo action |
|---|---|
| `beforeSuggestPreset` | `requestStart` — vetoes the suggest if the slot is unavailable; a refused suggest releases its queued request (no ghost in the queue) |
| `suggestPresetCancelled` | releases a reserved slot if the suggested preset did not start |
| `runPreset` | `requestStart` — non-vetoing (manual run always proceeds) |
| `beforeShowHint` | active gate — re-acquires the slot via `requestStart` when it is not held; `true` when this preset holds it (see below) |
| `finishPreset` | finishes the promo immediately, or when a temporary preset's final auto-passed hint closes |
| `cancelPreset` | releases the preset's slot |
| `resetPresetProgress` | `resetPromoProgress` |
| `closeHint` | keeps the slot between steps and releases it when the final auto-passed temporary hint is dismissed |

In preset mode the `promoGroups` config is a **whitelist**: every promo preset
(`visibility: 'alwaysHidden'`) must be declared in the group's `promos` explicitly.
Unlike hint mode, presets are **not auto-injected** — an undeclared preset is
vetoed by `beforeSuggestPreset` and its hints never show. Hint mode (default)
keeps auto-injection: every non-internal `alwaysHidden` preset is registered as
a promo with empty conditions.

```typescript
const {controller} = createPromoManager({
    config: {
        promoGroups: [{
            slug: 'hintPromos',
            conditions: [ShowOnceForSession()],
            // Preset mode requires explicit declarations — alwaysHidden
            // presets are not auto-injected here.
            promos: [
                {slug: 'coolNewFeature', conditions: []},
                {slug: 'coolNewFeature2', conditions: []},
            ],
        }],
    },
    onboarding: {
        getInstance: () => onboardingController,
        groupSlug: 'hintPromos',
        mode: 'preset',  // ← new
    },
});
```

Releasing the slot mid-preset is done from a step hook:

```typescript
steps: [{
    slug: 'showCoolFeature',
    name: '', description: '',
    hooks: {
        onCloseHintByUser: ({eventSource}) => {
            if (eventSource === 'closedByUser') controller.cancelPromo('coolNewFeature');
        },
    },
}]
```

#### Reload continuation and suggest lifecycle

A persistent preset that already ran — e.g. restored from persisted base state after a
page reload — re-acquires the promo slot **on demand**: the first
`beforeShowHint` (fired when a step element is reached) calls `requestStart`
against the fresh promo manager, so the scenario continues without a new
suggest.

Refused suggests are **not retried** by the library:

- the once-guard is never burned by a veto — a later manual suggest still works;
- a suggest vetoed by `requestStart` releases its queued request immediately,
  so other promos are never blocked by a preset that did not run;
- a slot won before a product veto (a `beforeSuggestPreset` listener returning
  `false`) is released when the suggest is cancelled (`suggestPresetCancelled`).

If a vetoed suggest should still happen later, call `suggestPresetOnce` again
from your own trigger — promo conditions and the once-guard are evaluated live
on every call. Page-context gating belongs in a `beforeSuggestPreset` listener
or in promo conditions, not only in the trigger callback.

### Multiple onboarding groups

Pass an array of group slugs to run independent budget groups. Routing is
**config-derived**, not mapper-based: a preset is routed to the group that
declares it in its `promos` list; a preset declared in no integrated group
falls back to the first group:

```typescript
onboarding: {
    getInstance: () => onboardingController,
    groupSlug: ['helpGroup', 'infoGroup'],
}
```

To place a preset in a specific budget, declare it in that group's `promos`
list in the promo manager config — group membership is declared in the
config, never computed per-preset.

### Deferred initialization (`initType: 'event'`)

Use `initType: 'event'` when you need to gate all promo activation until some
app-level condition is met (data loaded, user authenticated, etc.). First
activation is **passive** — there is no `init()` method; the gate opens when
the configured event arrives through `sendEvent`:

```typescript
const {controller} = createPromoManager({
    config: {
        // timeout is a mandatory fallback; event names the opener
        init: {initType: 'event', timeout: 5000, event: 'app:ready'},
        promoGroups: [/**/],
    },
    // …
});

// Once the app is ready (e.g. bridged from a real signal):
controller.sendEvent('app:ready');
```

The `timeout` is mandatory and acts as a safety net: if the event never
arrives the manager activates automatically after the given milliseconds,
logging a debug warning. If the configured event name also matches a promo
`trigger.on`, one `sendEvent` call both opens the gate and fires those promos
— the two roles are independent.

### Reinitialization

```typescript
// Gate all future activation and re-evaluate the queue.
// Re-arms a fresh listener for the configured init event + timeout fallback.
// The active promo always survives (pause parity) — safe to call on navigation.
controller.reinitialize();

// To stop a promo, use the evented APIs before/instead:
controller.skipPromo('coolNewFeature'); // or cancelPromo / finishPromo

// Open the gate — send the configured event (or let the timeout win).
controller.sendEvent('app:ready');
```

`reinitialize()` never drops the active promo: a drop would be silent (no
`cancelPromo`/`finishPromo` event, no quota accounting), so it is not
expressible through it. To stop a promo call `cancelPromo` / `finishPromo`
(they emit their events) or `skipPromo` (quota-free, emits no event). Note
that stopping a promo does **not** close an onboarding hint licensed by it —
the integration maps onboarding→promo only (`closeHint` releases the slot),
not promo→onboarding. If a hint is on screen when you stop its promo, close
it yourself (e.g. `onboardingController.closeHint()`).
