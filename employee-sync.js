(function(window) {
  const REGISTRY_KEY = 'ubtz-employee-registry';
  const ATTENDANCE_KEY = 'irts_employees';
  const SYNC_VERSION_KEY = 'ubtz-employee-directory-sync';
  const ACTIVE_SECTION_KEY = 'ubtz:active-section-key';

  function readArray(key) {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const value = JSON.parse(raw);
    if (!Array.isArray(value)) {
      throw new Error(`Employee storage "${key}" is not an array.`);
    }
    return value;
  }

  function writeArray(key, value) {
    const serialized = JSON.stringify(value);
    if (localStorage.getItem(key) !== serialized) {
      localStorage.setItem(key, serialized);
    }
  }

  function hasValue(value) {
    return value !== undefined && value !== null && value !== '';
  }

  function firstValue() {
    for (const value of arguments) {
      if (hasValue(value)) return value;
    }
    return '';
  }

  function normalizeName(value) {
    return String(value || '')
      .trim()
      .toLocaleLowerCase('mn')
      .replace(/[\s._-]+/g, '');
  }

  function nameAliases(employee) {
    const aliases = new Set();
    const add = value => {
      const normalized = normalizeName(value);
      if (normalized) aliases.add(normalized);
    };
    add(employee.name);
    const last = String(employee.last || '').trim();
    const first = String(employee.first || '').trim();
    add(first);
    if (last && first) {
      add(`${last}${first}`);
      add(`${last.charAt(0)}${first}`);
      add(`${first.charAt(0)}${last}`);
    }
    const dottedName = String(employee.name || '').match(/^([^.]+)\.\s*(.+)$/);
    if (dottedName) add(dottedName[2]);
    return aliases;
  }

  function registration(employee) {
    return String(employee.rd || employee.register || employee.registration || '')
      .trim()
      .toLocaleUpperCase('mn')
      .replace(/\s+/g, '');
  }

  function employeeNameKey(employee) {
    const fullName = [employee.last, employee.first].filter(hasValue).join(' ');
    return normalizeName(fullName || employee.name || '');
  }

  function matchesBundledRecord(record, bundledRecord) {
    const recordName = employeeNameKey(record);
    const bundledName = employeeNameKey(bundledRecord);
    if (!recordName || recordName !== bundledName) return false;

    const recordRegistration = registration(record);
    const bundledRegistration = registration(bundledRecord);
    if (recordRegistration && bundledRegistration &&
        recordRegistration !== bundledRegistration) {
      return false;
    }

    const recordAge = Number(record.age);
    const bundledAge = Number(bundledRecord.age);
    const sameAge = Number.isFinite(recordAge) &&
      Number.isFinite(bundledAge) &&
      recordAge === bundledAge;
    const recordGender = normalizeName(record.gender);
    const bundledGender = normalizeName(bundledRecord.gender);
    const sameGender = recordGender && bundledGender &&
      recordGender === bundledGender;
    const recordPosition = normalizeName(firstValue(record.job, record.position));
    const bundledPosition = normalizeName(firstValue(bundledRecord.job, bundledRecord.position));
    const samePosition = recordPosition && bundledPosition &&
      recordPosition === bundledPosition;
    return sameAge && sameGender && samePosition;
  }

  function isSectionScoped() {
    return window.parent !== window &&
      Boolean(window.sessionStorage.getItem(ACTIVE_SECTION_KEY));
  }

  function removeBundledDefaults(key, records, bundledRecords, relatedRecords) {
    if (records === null || !Array.isArray(bundledRecords) || !bundledRecords.length) {
      return records;
    }
    const filtered = records.filter(record => {
      const linkedRecord = record.syncId && Array.isArray(relatedRecords)
        ? relatedRecords.find(candidate => candidate.syncId === record.syncId)
        : null;
      if (linkedRecord &&
          !bundledRecords.some(bundledRecord =>
            matchesBundledRecord(linkedRecord, bundledRecord)
          )) {
        return true;
      }
      return !bundledRecords.some(bundledRecord =>
        matchesBundledRecord(record, bundledRecord)
      );
    });
    if (filtered.length !== records.length) {
      writeArray(key, filtered);
    }
    return filtered;
  }

  function readEmployeeStores(bundledRecords, sectionScoped) {
    let registry = readArray(REGISTRY_KEY);
    let attendance = readArray(ATTENDANCE_KEY);
    if (sectionScoped) {
      const originalRegistry = registry;
      registry = removeBundledDefaults(REGISTRY_KEY, registry, bundledRecords);
      attendance = removeBundledDefaults(
        ATTENDANCE_KEY,
        attendance,
        bundledRecords,
        originalRegistry
      );
    }
    return { registry, attendance };
  }

  function findMatch(employee, candidates, used) {
    if (employee.syncId) {
      const match = candidates.find(candidate =>
        !used.has(candidate) && candidate.syncId === employee.syncId
      );
      if (match) return match;
    }

    const rd = registration(employee);
    if (rd) {
      const matches = candidates.filter(candidate =>
        !used.has(candidate) && registration(candidate) === rd
      );
      if (matches.length === 1) return matches[0];
    }

    const aliases = nameAliases(employee);
    if (!aliases.size) return null;
    const matches = candidates.filter(candidate => {
      if (used.has(candidate)) return false;
      for (const alias of nameAliases(candidate)) {
        if (aliases.has(alias)) return true;
      }
      return false;
    });
    return matches.length === 1 ? matches[0] : null;
  }

  function createSyncId() {
    const suffix = window.crypto && typeof window.crypto.randomUUID === 'function'
      ? window.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return `employee-${suffix}`;
  }

  function parseAttendanceName(name, previous) {
    const value = String(name || '').trim();
    const dotted = value.match(/^([^.]+)\.\s*(.+)$/);
    if (dotted) return { last: dotted[1].trim(), first: dotted[2].trim() };
    const parts = value.split(/\s+/).filter(Boolean);
    if (parts.length > 1) return { last: parts[0], first: parts.slice(1).join(' ') };
    return { last: previous && previous.last || '', first: value };
  }

  function namesMatch(left, right) {
    const leftAliases = nameAliases(left);
    for (const alias of nameAliases(right)) {
      if (leftAliases.has(alias)) return true;
    }
    return false;
  }

  function registryFromAttendance(attendance, existing, syncId) {
    const previous = existing || {};
    const parsedName = namesMatch(attendance, previous)
      ? { last: previous.last || '', first: previous.first || '' }
      : parseAttendanceName(attendance.name, previous);

    return {
      rd: '',
      last: '',
      first: '',
      age: '',
      phone: '',
      address: '',
      kids: 0,
      job: '',
      gender: 'Эр',
      edu: '',
      place: '',
      clothesSize: '--',
      uniformSize: 'M',
      awards: 'Үнэлгээний шагналгүй',
      penalties: 'Шийтгэлгүй',
      skills: 'Ур чадвар тодорхойгүй',
      ...previous,
      ...parsedName,
      syncId,
      age: firstValue(attendance.age, previous.age),
      railYears: firstValue(attendance.experience, previous.railYears, '1'),
      job: firstValue(attendance.position, previous.job),
      gender: firstValue(attendance.gender, previous.gender, 'Эр'),
      scoreKey: firstValue(previous.scoreKey, previous.rd, syncId)
    };
  }

  function registryWithFallbacks(registry, attendance, syncId) {
    const result = { ...registry, syncId };
    if (!hasValue(result.last) || !hasValue(result.first)) {
      const parsed = parseAttendanceName(attendance && attendance.name, result);
      result.last = firstValue(result.last, parsed.last);
      result.first = firstValue(result.first, parsed.first);
    }
    result.age = firstValue(result.age, attendance && attendance.age);
    result.railYears = firstValue(result.railYears, attendance && attendance.experience, '1');
    result.job = firstValue(result.job, attendance && attendance.position);
    result.gender = firstValue(result.gender, attendance && attendance.gender, 'Эр');
    result.scoreKey = firstValue(result.scoreKey, result.rd, syncId);
    return result;
  }

  function attendanceFromRegistry(registry, previous, id, syncId) {
    const last = String(registry.last || '').trim();
    const first = String(registry.first || '').trim();
    const name = last && first
      ? `${last.length === 1 ? `${last}.` : `${last} `}${first}`
      : firstValue(registry.name, previous && previous.name, first, last);
    return {
      ...(previous || {}),
      id,
      syncId,
      name,
      position: firstValue(registry.job, previous && previous.position),
      age: firstValue(registry.age, previous && previous.age),
      experience: firstValue(registry.railYears, previous && previous.experience, 0),
      gender: firstValue(registry.gender, previous && previous.gender, 'Эр')
    };
  }

  function nextIdFor(records) {
    return records.reduce((max, record) => {
      const id = Number(record && record.id);
      return Number.isInteger(id) && id > max ? id : max;
    }, 0) + 1;
  }

  function buildId(preferredId, usedIds, nextId) {
    const candidate = Number(preferredId);
    if (Number.isInteger(candidate) && candidate > 0 && !usedIds.has(candidate)) {
      usedIds.add(candidate);
      return candidate;
    }
    while (usedIds.has(nextId.value)) nextId.value++;
    const id = nextId.value++;
    usedIds.add(id);
    return id;
  }

  function writeStores(registry, attendance) {
    writeArray(REGISTRY_KEY, registry);
    writeArray(ATTENDANCE_KEY, attendance);
    if (localStorage.getItem(SYNC_VERSION_KEY) !== '1') {
      localStorage.setItem(SYNC_VERSION_KEY, '1');
    }
  }

  function syncFromRegistry(records) {
    if (!Array.isArray(records)) throw new Error('Registry employee data must be an array.');
    const oldAttendance = readArray(ATTENDANCE_KEY) || [];
    const usedAttendance = new Set();
    const usedIds = new Set();
    const nextId = { value: nextIdFor(oldAttendance) };
    const registry = [];
    const attendance = [];

    records.forEach(record => {
      const source = { ...record };
      const match = findMatch(source, oldAttendance, usedAttendance);
      if (match) usedAttendance.add(match);
      const syncId = source.syncId || match && match.syncId || createSyncId();
      const canonical = registryWithFallbacks(source, match, syncId);
      const id = buildId(match && match.id || source.id, usedIds, nextId);
      registry.push(canonical);
      attendance.push(attendanceFromRegistry(canonical, match, id, syncId));
    });

    writeStores(registry, attendance);
    return { registry, attendance };
  }

  function syncFromAttendance(records) {
    if (!Array.isArray(records)) throw new Error('Attendance employee data must be an array.');
    const oldRegistry = readArray(REGISTRY_KEY) || [];
    const usedRegistry = new Set();
    const usedIds = new Set();
    const nextId = { value: nextIdFor(records) };
    const registry = [];
    const attendance = [];

    records.forEach(record => {
      const source = { ...record };
      const match = findMatch(source, oldRegistry, usedRegistry);
      if (match) usedRegistry.add(match);
      const syncId = source.syncId || match && match.syncId || createSyncId();
      const canonical = registryFromAttendance(source, match, syncId);
      const id = buildId(source.id, usedIds, nextId);
      registry.push(canonical);
      attendance.push({
        ...source,
        id,
        syncId,
        position: firstValue(source.position, canonical.job),
        age: firstValue(source.age, canonical.age),
        experience: firstValue(source.experience, canonical.railYears, 0),
        gender: firstValue(source.gender, canonical.gender, 'Эр')
      });
    });

    writeStores(registry, attendance);
    return { registry, attendance };
  }

  function reconcileInitial(registryRecords, attendanceRecords) {
    const usedRegistry = new Set();
    const usedIds = new Set();
    const nextId = { value: nextIdFor(attendanceRecords) };
    const registry = [];
    const attendance = [];

    attendanceRecords.forEach(record => {
      const source = { ...record };
      const match = findMatch(source, registryRecords, usedRegistry);
      if (match) usedRegistry.add(match);
      const syncId = source.syncId || match && match.syncId || createSyncId();
      const canonical = registryFromAttendance(source, match, syncId);
      const id = buildId(source.id, usedIds, nextId);
      registry.push(canonical);
      attendance.push(attendanceFromRegistry(canonical, source, id, syncId));
    });

    registryRecords.forEach(record => {
      if (usedRegistry.has(record)) return;
      const source = { ...record };
      const syncId = source.syncId || createSyncId();
      const canonical = registryWithFallbacks(source, null, syncId);
      const id = buildId(source.id, usedIds, nextId);
      registry.push(canonical);
      attendance.push(attendanceFromRegistry(canonical, null, id, syncId));
    });

    writeStores(registry, attendance);
    return { registry, attendance };
  }

  function initializeFromRegistry(defaultRecords) {
    const sectionScoped = isSectionScoped();
    const stores = readEmployeeStores(defaultRecords, sectionScoped);
    const registry = stores.registry;
    const attendance = stores.attendance;
    const initialized = localStorage.getItem(SYNC_VERSION_KEY) === '1';

    if (initialized) {
      if (registry !== null) return syncFromRegistry(registry);
      if (attendance !== null) return syncFromAttendance(attendance);
      return syncFromRegistry(sectionScoped ? [] : defaultRecords);
    }
    if (registry !== null && attendance !== null) return reconcileInitial(registry, attendance);
    if (attendance !== null) return syncFromAttendance(attendance);
    if (registry !== null) return syncFromRegistry(registry);
    return syncFromRegistry(sectionScoped ? [] : defaultRecords);
  }

  function initializeAttendance(defaultRecords) {
    const sectionScoped = isSectionScoped();
    const stores = readEmployeeStores(defaultRecords, sectionScoped);
    const registry = stores.registry;
    const attendance = stores.attendance;
    const initialized = localStorage.getItem(SYNC_VERSION_KEY) === '1';

    if (initialized) {
      if (attendance !== null) return syncFromAttendance(attendance).attendance;
      if (registry !== null) return syncFromRegistry(registry).attendance;
      return syncFromAttendance(sectionScoped ? [] : defaultRecords).attendance;
    }
    if (registry !== null && attendance !== null) {
      return reconcileInitial(registry, attendance).attendance;
    }
    if (attendance !== null) return syncFromAttendance(attendance).attendance;
    if (registry !== null) return syncFromRegistry(registry).attendance;
    return syncFromAttendance(sectionScoped ? [] : defaultRecords).attendance;
  }

  window.EmployeeDirectorySync = {
    initializeFromRegistry,
    initializeAttendance,
    syncFromRegistry,
    syncFromAttendance
  };
})(window);
