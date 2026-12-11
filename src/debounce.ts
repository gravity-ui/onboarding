export const createControlledPromise = () => {
    let resolveFn = () => {};
    const promise = new Promise<void>((resolve) => {
        resolveFn = resolve;
    });

    return {resolve: resolveFn, promise};
};

export const createDebounceHandler = (targetFn: () => void, timeout: number) => {
    let timeoutId: NodeJS.Timeout | undefined;
    let controlledPromise = createControlledPromise();

    return function trigger() {
        if (timeoutId === undefined) {
            controlledPromise = createControlledPromise();
        } else {
            clearTimeout(timeoutId);
        }

        timeoutId = setTimeout(() => {
            timeoutId = undefined;
            const pending = controlledPromise;
            targetFn();
            pending.resolve();
        }, timeout);

        return controlledPromise.promise;
    };
};

export const createDebouncedAsyncHandler = (targetFn: () => Promise<void>, timeout: number) => {
    let batch: Promise<void> | undefined;
    let previous = Promise.resolve();
    const schedule = createDebounceHandler(() => {
        batch = undefined;
    }, timeout);

    return () => {
        const ready = schedule();
        if (!batch) {
            batch = Promise.all([previous, ready]).then(targetFn);
            previous = batch.catch(() => {});
        }
        return batch;
    };
};
