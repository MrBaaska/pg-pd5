(function() {
  const urlSectionKey = new URLSearchParams(window.location.search).get('section_key');
  if (urlSectionKey) {
    window.sessionStorage.setItem('ubtz:active-section-key', urlSectionKey);
  }
  const sectionKey = window.sessionStorage.getItem('ubtz:active-section-key');
  if (!sectionKey || window.parent === window) {
    return;
  }

  const sharedStorageKeys = new Set([
    'railway_orders'
  ]);
  const sharedMemoryStorage = new Map();
  const prefix = 'ubtz:section:' + sectionKey + ':';
  const storage = window.localStorage;
  const storagePrototype = Object.getPrototypeOf(storage);
  const originalGetItem = storagePrototype.getItem;
  const originalSetItem = storagePrototype.setItem;
  const originalRemoveItem = storagePrototype.removeItem;
  const originalClear = storagePrototype.clear;
  const originalKey = storagePrototype.key;

  function isQuotaError(error) {
    return Boolean(error && (
      error.name === 'QuotaExceededError' ||
      error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      error.code === 22 ||
      error.code === 1014
    ));
  }

  function notifyParent(action, key, value, shared) {
    window.parent.postMessage({
      type: 'ubtz:section-storage',
      sectionKey: sectionKey,
      action: action,
      key: key,
      value: value,
      shared: shared
    }, window.location.origin);
  }

  function notifyStorageListeners(key, value) {
    window.dispatchEvent(new StorageEvent('storage', {
      key: key,
      newValue: value,
      oldValue: null,
      storageArea: storage,
      url: window.location.href
    }));
  }

  window.addEventListener('message', function(event) {
    const message = event.data;
    if (event.origin !== window.location.origin ||
        event.source !== window.parent ||
        !message ||
        message.type !== 'ubtz:section-storage-restore' ||
        !sharedStorageKeys.has(message.key) ||
        !['set', 'remove'].includes(message.action)) {
      return;
    }

    if (message.action === 'remove') {
      sharedMemoryStorage.delete(message.key);
      originalRemoveItem.call(storage, message.key);
      notifyStorageListeners(message.key, null);
      return;
    }

    const value = String(message.value);
    try {
      originalSetItem.call(storage, message.key, value);
      sharedMemoryStorage.delete(message.key);
    } catch (error) {
      if (!isQuotaError(error)) {
        throw error;
      }
      sharedMemoryStorage.set(message.key, value);
    }
    notifyStorageListeners(message.key, value);
  });

  Object.defineProperties(storagePrototype, {
    getItem: {
      configurable: true,
      value: function(key) {
        if (this !== storage) {
          return originalGetItem.call(this, key);
        }
        const storageKey = String(key);
        if (sharedStorageKeys.has(storageKey)) {
          if (sharedMemoryStorage.has(storageKey)) {
            return sharedMemoryStorage.get(storageKey);
          }
          return originalGetItem.call(this, storageKey);
        }
        return originalGetItem.call(this, prefix + storageKey);
      }
    },
    setItem: {
      configurable: true,
      value: function(key, value) {
        if (this !== storage) {
          return originalSetItem.call(this, key, value);
        }
        const storageKey = String(key);
        const storageValue = String(value);
        if (sharedStorageKeys.has(storageKey)) {
          try {
            originalSetItem.call(this, storageKey, storageValue);
            sharedMemoryStorage.delete(storageKey);
          } catch (error) {
            if (!isQuotaError(error)) {
              throw error;
            }
            sharedMemoryStorage.set(storageKey, storageValue);
          }
          notifyParent('set', storageKey, storageValue, true);
          return;
        }
        originalSetItem.call(this, prefix + storageKey, storageValue);
        if (this === storage) {
          notifyParent('set', storageKey, storageValue);
        }
      }
    },
    removeItem: {
      configurable: true,
      value: function(key) {
        if (this !== storage) {
          return originalRemoveItem.call(this, key);
        }
        const storageKey = String(key);
        if (sharedStorageKeys.has(storageKey)) {
          sharedMemoryStorage.delete(storageKey);
          originalRemoveItem.call(this, storageKey);
          notifyParent('remove', storageKey, undefined, true);
          return;
        }
        originalRemoveItem.call(this, prefix + storageKey);
        if (this === storage) {
          notifyParent('remove', storageKey);
        }
      }
    },
    clear: {
      configurable: true,
      value: function() {
        if (this !== storage) {
          return originalClear.call(this);
        }
        const keys = [];
        for (let index = 0; index < this.length; index++) {
          const key = originalKey.call(this, index);
          if (key && key.startsWith(prefix)) {
            keys.push(key.slice(prefix.length));
          }
        }
        keys.forEach(key => originalRemoveItem.call(this, prefix + key));
        if (this === storage) {
          keys.forEach(key => notifyParent('remove', key));
        }
        sharedStorageKeys.forEach(function(sharedKey) {
          if (sharedMemoryStorage.has(sharedKey) || originalGetItem.call(this, sharedKey) !== null) {
            sharedMemoryStorage.delete(sharedKey);
            originalRemoveItem.call(this, sharedKey);
            notifyParent('remove', sharedKey, undefined, true);
          }
        }.bind(this));
      }
    },
    key: {
      configurable: true,
      value: function(index) {
        if (this !== storage) {
          return originalKey.call(this, index);
        }
        const keys = [];
        for (let storageIndex = 0; storageIndex < this.length; storageIndex++) {
          const key = originalKey.call(this, storageIndex);
          if (key && key.startsWith(prefix)) {
            keys.push(key.slice(prefix.length));
          }
        }
        return keys[index] ?? null;
      }
    }
  });
})();
