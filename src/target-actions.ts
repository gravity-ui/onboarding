import type {TargetActionsOptions} from './types';

export class TargetActionStore {
    private readonly options: TargetActionsOptions;
    private readonly completed: Set<string>;
    private readonly pendingCompletions = new Map<string, Promise<boolean>>();
    private loadPromise?: Promise<void>;

    constructor(options: TargetActionsOptions = {}) {
        this.options = options;
        this.completed = new Set(options.completed);
    }

    load(): Promise<void> {
        this.loadPromise ??= Promise.resolve()
            .then(() => this.options.getCompleted?.())
            .then((actionIds) => {
                for (const actionId of actionIds ?? []) {
                    this.completed.add(actionId);
                }
            })
            .catch((error: unknown) => {
                this.loadPromise = undefined;
                throw error;
            });

        return this.loadPromise;
    }

    has(actionId: string): boolean {
        return this.completed.has(actionId) || this.pendingCompletions.has(actionId);
    }

    async complete(actionId: string): Promise<boolean> {
        if (this.completed.has(actionId)) {
            return false;
        }

        const pending = this.pendingCompletions.get(actionId);
        if (pending) {
            await pending;
            return false;
        }

        const completion = this.persist(actionId);
        this.pendingCompletions.set(actionId, completion);
        try {
            return await completion;
        } finally {
            this.pendingCompletions.delete(actionId);
        }
    }

    private async persist(actionId: string): Promise<boolean> {
        await this.load();
        if (this.completed.has(actionId)) {
            return false;
        }

        await this.options.saveCompletion?.(actionId);
        this.completed.add(actionId);
        return true;
    }
}
