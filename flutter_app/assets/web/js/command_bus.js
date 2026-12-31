/**
 * Sky Jet Explorer 3D - Deterministic, Fault-Isolated Command Bus (DIP / ISP)
 *
 * Borrowed from flight3d's CommandBus pattern: UI buttons, keyboard shortcuts,
 * touch controls, and test harnesses invoke named commands through one boundary
 * instead of coupling directly to window.* globals or AirplaneGame internals.
 */
(function (root) {
  'use strict';

  function notifyListeners(listeners, event) {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // Observer errors must not break command execution.
      }
    }
  }

  function createCommandBus({ onError = null } = {}) {
    const handlers = new Map();
    const listeners = new Set();

    function unregister(commandId) {
      return handlers.delete(commandId);
    }

    function register(commandId, handler, { owner = 'core', replace = false } = {}) {
      if (typeof commandId !== 'string' || commandId.trim().length === 0) {
        throw new Error('Command id must be a non-empty string');
      }
      if (typeof handler !== 'function') {
        throw new Error(`Command "${commandId}" handler must be a function`);
      }
      if (handlers.has(commandId) && !replace) {
        throw new Error(`Duplicate command "${commandId}"`);
      }
      handlers.set(commandId, { id: commandId, handler, owner });
      return () => unregister(commandId);
    }

    function unregisterByOwner(owner) {
      let removed = 0;
      for (const [id, entry] of handlers) {
        if (entry.owner === owner) {
          handlers.delete(id);
          removed += 1;
        }
      }
      return removed;
    }

    function execute(commandId, payload) {
      const entry = handlers.get(commandId);
      if (!entry) {
        return { ok: false, error: 'unknown-command', commandId };
      }
      try {
        const value = entry.handler(payload);
        notifyListeners(listeners, { commandId, payload, ok: true });
        return { ok: true, value };
      } catch (error) {
        if (typeof onError === 'function') onError(commandId, error);
        notifyListeners(listeners, { commandId, payload, ok: false, error });
        return { ok: false, error: error?.message ?? String(error), commandId };
      }
    }

    function subscribe(listener) {
      if (typeof listener !== 'function') {
        throw new Error('CommandBus listener must be a function');
      }
      listeners.add(listener);
      return () => listeners.delete(listener);
    }

    return Object.freeze({
      register,
      unregister,
      unregisterByOwner,
      execute,
      subscribe,
      list: () => [...handlers.keys()].sort(),
      has: (id) => handlers.has(id),
    });
  }

  root.createCommandBus = createCommandBus;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createCommandBus };
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
