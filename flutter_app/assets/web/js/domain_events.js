/**
 * Sky Jet Explorer 3D - Synchronous Domain Event Bus (DIP / Decoupling)
 *
 * Breaks circular dependencies between simulation physics and UI/Audio/Speech/Scoring.
 * Physics emits pure domain events; subscribers react independently without physics knowing DOM/UI.
 */
(function (root) {
  'use strict';

  class DomainEventBus {
    constructor() {
      this._listeners = new Map();
    }

    on(eventName, handler) {
      if (typeof handler !== 'function') return () => {};
      let set = this._listeners.get(eventName);
      if (!set) {
        set = new Set();
        this._listeners.set(eventName, set);
      }
      set.add(handler);
      return () => this.off(eventName, handler);
    }

    once(eventName, handler) {
      if (typeof handler !== 'function') return () => {};
      const wrapper = (payload) => {
        this.off(eventName, wrapper);
        handler(payload);
      };
      return this.on(eventName, wrapper);
    }

    off(eventName, handler) {
      const set = this._listeners.get(eventName);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) this._listeners.delete(eventName);
    }

    emit(eventName, payload) {
      const set = this._listeners.get(eventName);
      if (!set || set.size === 0) return 0;
      let invoked = 0;
      for (const handler of [...set]) {
        handler(payload);
        invoked++;
      }
      return invoked;
    }

    hasListeners(eventName) {
      const set = this._listeners.get(eventName);
      return Boolean(set && set.size > 0);
    }

    clear(eventName) {
      if (eventName) this._listeners.delete(eventName);
      else this._listeners.clear();
    }
  }

  root.DomainEventBus = DomainEventBus;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { DomainEventBus };
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
