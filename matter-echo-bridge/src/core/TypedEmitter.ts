/**
 * A small synchronous event emitter with typed events.
 *
 * Listeners run in registration order. A listener that throws does not stop the others; its error is handed to the
 * `onListenerError` callback so that one faulty exposer cannot break state propagation to the rest.
 */
export class TypedEmitter<Events extends { [K in keyof Events]: unknown[] }> {
    readonly #listeners = new Map<keyof Events, Set<(...args: never[]) => unknown>>();
    readonly #onListenerError: (event: string, error: unknown) => void;

    constructor(onListenerError?: (event: string, error: unknown) => void) {
        this.#onListenerError = onListenerError ?? (() => undefined);
    }

    /** Registers a listener and returns a function that removes it. */
    on<K extends keyof Events>(event: K, listener: (...args: Events[K]) => unknown): () => void {
        let set = this.#listeners.get(event);
        if (set === undefined) {
            set = new Set();
            this.#listeners.set(event, set);
        }
        set.add(listener as (...args: never[]) => unknown);
        return () => this.off(event, listener);
    }

    off<K extends keyof Events>(event: K, listener: (...args: Events[K]) => unknown): void {
        this.#listeners.get(event)?.delete(listener as (...args: never[]) => unknown);
    }

    emit<K extends keyof Events>(event: K, ...args: Events[K]): void {
        const set = this.#listeners.get(event);
        if (set === undefined) {
            return;
        }
        for (const listener of [...set]) {
            try {
                const result = (listener as (...a: Events[K]) => unknown)(...args);
                if (result instanceof Promise) {
                    result.catch(error => this.#onListenerError(String(event), error));
                }
            } catch (error) {
                this.#onListenerError(String(event), error);
            }
        }
    }

    removeAllListeners(): void {
        this.#listeners.clear();
    }
}
