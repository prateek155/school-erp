/**
 * Row-level change tracking for the in-memory database working copy.
 *
 * Service functions mutate the in-memory `Database` directly. Instead of rewriting every
 * table on save, we wrap that object graph in transparent proxies that record only the rows
 * (or sessions) that actually changed. `takeChanges()` captures a compact, detached change
 * set that the PostgreSQL layer applies with row-level INSERT/UPDATE/DELETE statements.
 *
 * Reads still return the underlying data, and every nested object/array mutation bubbles up
 * to the owning row or session key. Values returned to API callers are cloned through
 * `cloneValue()` so proxies never escape the service layer.
 */
import type { Database, ID, Support } from '../domain/types';

export type CollectionKey =
  | 'schools' | 'users' | 'years' | 'classes' | 'subjects' | 'teaching' | 'teachers'
  | 'students' | 'guardians' | 'admissions' | 'attendance' | 'timetable' | 'exams'
  | 'marks' | 'invoices' | 'announcements' | 'threads' | 'homework' | 'events' | 'audit'
  | 'staffAttendance' | 'staffRequests' | 'faceTemplates' | 'kioskDevices' | 'faceJobs'
  | 'fcmTokens' | 'platformBroadcasts';

export const COLLECTION_KEYS: CollectionKey[] = [
  'schools', 'users', 'years', 'classes', 'subjects', 'teaching', 'teachers',
  'students', 'guardians', 'admissions', 'attendance', 'timetable', 'exams',
  'marks', 'invoices', 'announcements', 'threads', 'homework', 'events', 'audit',
  'staffAttendance', 'staffRequests', 'faceTemplates', 'kioskDevices', 'faceJobs',
  'fcmTokens', 'platformBroadcasts',
];

export interface RowUpsert {
  id: ID;
  schoolId: ID | null;
  position: number;
  data: unknown;
}

export interface CollectionChangeSet {
  upserts: RowUpsert[];
  deletes: ID[];
}

export interface SessionUpsert {
  token: string;
  userId: ID;
  createdAt: string;
  lastSeenAt: string;
}

export interface DatabaseChanges {
  collections: Partial<Record<CollectionKey, CollectionChangeSet>>;
  sessions: { upserts: SessionUpsert[]; deletes: string[] };
  meta: {
    seq: number | null;
    version: number | null;
    support: Support | null;
  };
  /** Persistence queue key: `school:<id>` for a single school's changes, otherwise `global`. */
  scopeKey: string;
}

export function hasDatabaseChanges(changes: DatabaseChanges): boolean {
  if (changes.meta.seq !== null || changes.meta.version !== null || changes.meta.support !== null) return true;
  if (changes.sessions.upserts.length || changes.sessions.deletes.length) return true;
  for (const key of COLLECTION_KEYS) {
    const c = changes.collections[key];
    if (c && (c.upserts.length || c.deletes.length)) return true;
  }
  return false;
}

type RawObject = Record<string, unknown>;

// Module-level map lets clone/unwrap helpers recognise proxies from any tracker instance.
const proxyToRaw = new WeakMap<object, object>();

function rawOf<T>(value: T): T {
  if (value && typeof value === 'object') {
    const found = proxyToRaw.get(value as object);
    if (found) return found as T;
  }
  return value;
}

export function unwrapValue<T>(value: T): T {
  return rawOf(value);
}

/** Deep-clones plain data while unwrapping tracked proxies (structuredClone-compatible for JSON data). */
export function cloneValue<T>(value: T): T {
  const seen = new WeakMap<object, unknown>();
  const copy = (input: unknown): unknown => {
    if (input === null || typeof input !== 'object') return input;
    const raw = rawOf(input) as object;
    if (seen.has(raw)) return seen.get(raw);
    if (Array.isArray(raw)) {
      const out: unknown[] = [];
      seen.set(raw, out);
      for (let i = 0; i < raw.length; i++) out[i] = copy(raw[i]);
      return out;
    }
    const out: Record<string, unknown> = {};
    seen.set(raw, out);
    for (const key of Object.keys(raw)) out[key] = copy((raw as RawObject)[key]);
    return out;
  };
  return copy(value) as T;
}

function isObject(value: unknown): value is object {
  return value !== null && typeof value === 'object';
}

function rowSchoolId(key: CollectionKey, data: unknown): ID | null {
  if (!isObject(data)) return null;
  if (key === 'schools') {
    const id = (data as RawObject).id;
    return typeof id === 'string' ? id : null;
  }
  const schoolId = (data as RawObject).schoolId;
  return typeof schoolId === 'string' ? schoolId : null;
}

interface CollectionState {
  key: CollectionKey;
  dirtyRows: Map<ID, RawObject>;
  pushedOrder: ID[];
  deletes: Set<ID>;
  structureDirty: boolean;
  baselinePositions: Map<ID, number>;
  baselineSchoolIds: Map<ID, ID | null>;
  maxPosition: number;
}

interface SessionState {
  upserts: Map<string, RawObject>;
  deletes: Set<string>;
}

interface RowContext {
  kind: 'row';
  key: CollectionKey;
  id: ID;
  rawRow: RawObject;
}

type MutationContext = RowContext | { kind: 'support' };

export interface ChangeTracker {
  readonly proxy: Database;
  readonly raw: Database;
  /** Monotonic counter of in-memory mutations; key for request-scoped lookup caches. */
  readonly revision: number;
  takeChanges(): DatabaseChanges;
  pendingCount(): number;
}

export function createChangeTracker(rawDb: Database): ChangeTracker {
  const collections = new Map<CollectionKey, CollectionState>();
  for (const key of COLLECTION_KEYS) {
    const list = (rawDb as unknown as Record<string, unknown>)[key];
    const rows = Array.isArray(list) ? list : [];
    const baselinePositions = new Map<ID, number>();
    const baselineSchoolIds = new Map<ID, ID | null>();
    rows.forEach((entry, index) => {
      const raw = rawOf(entry);
      if (!isObject(raw)) return;
      const id = (raw as RawObject).id;
      if (typeof id !== 'string') return;
      baselinePositions.set(id, index);
      baselineSchoolIds.set(id, rowSchoolId(key, raw));
    });
    collections.set(key, {
      key,
      dirtyRows: new Map(),
      pushedOrder: [],
      deletes: new Set(),
      structureDirty: false,
      baselinePositions,
      baselineSchoolIds,
      maxPosition: rows.length - 1,
    });
  }

  const sessionsState: SessionState = { upserts: new Map(), deletes: new Set() };
  const metaDirty = { seq: false, version: false, support: false };
  let revision = 0;
  const bump = () => { revision += 1; };

  // Proxy caches: keyed by raw target, then by owning context object.
  const objectProxies = new WeakMap<object, Map<object, object>>();
  const rowProxies = new WeakMap<object, { key: CollectionKey; id: ID; ctx: RowContext; proxy: object }>();
  const collectionProxies = new Map<CollectionKey, object>();
  const sessionProxies = new WeakMap<object, Map<string, { token: string; proxy: object }>>();

  const rememberProxy = (raw: object, owner: object, proxy: object) => {
    let byOwner = objectProxies.get(raw);
    if (!byOwner) {
      byOwner = new Map();
      objectProxies.set(raw, byOwner);
    }
    byOwner.set(owner, proxy);
    proxyToRaw.set(proxy, raw);
  };
  const findProxy = (raw: object, owner: object): object | undefined =>
    objectProxies.get(raw)?.get(owner);

  const collectionState = (key: CollectionKey): CollectionState => {
    const state = collections.get(key);
    if (!state) throw new Error(`Unknown collection: ${key}`);
    return state;
  };

  const markRowDirty = (ctx: RowContext) => {
    bump();
    const state = collectionState(ctx.key);
    state.dirtyRows.set(ctx.id, ctx.rawRow);
    state.deletes.delete(ctx.id);
  };

  const markSessionDirty = (token: string, rawSession: RawObject) => {
    bump();
    sessionsState.upserts.set(token, rawSession);
    sessionsState.deletes.delete(token);
  };

  const wrapForContext = (value: unknown, ctx: MutationContext): unknown => {
    if (!isObject(value)) return value;
    if (proxyToRaw.has(value)) return value;
    if (typeof value === 'function') return value;
    if (ctx.kind === 'support') {
      const existing = findProxy(value, supportOwner);
      if (existing) return existing;
      const supportTarget = value as RawObject;
      const proxy = new Proxy(supportTarget, {
        get(obj, prop, receiver) {
          const inner = Reflect.get(obj, prop, receiver);
          if (isObject(inner) && typeof inner !== 'function') return wrapForContext(inner, ctx);
          return inner;
        },
        set(obj, prop, next) {
          const result = Reflect.set(obj, prop, rawOf(next));
          metaDirty.support = true;
          bump();
          return result;
        },
        deleteProperty(obj, prop) {
          const result = Reflect.deleteProperty(obj, prop);
          metaDirty.support = true;
          bump();
          return result;
        },
      });
      rememberProxy(value, supportOwner, proxy);
      return proxy;
    }
    // Row context owns every nested object/array in that row.
    const existing = findProxy(value, ctx);
    if (existing) return existing;
    const target = value as RawObject;
    const proxy = new Proxy(target, {
      get(obj, prop, receiver) {
        const inner = Reflect.get(obj, prop, receiver);
        if (isObject(inner) && typeof inner !== 'function') return wrapForContext(inner, ctx);
        return inner;
      },
      set(obj, prop, next) {
        const result = Reflect.set(obj, prop, rawOf(next));
        markRowDirty(ctx);
        return result;
      },
      deleteProperty(obj, prop) {
        const result = Reflect.deleteProperty(obj, prop);
        markRowDirty(ctx);
        return result;
      },
    });
    rememberProxy(value, ctx, proxy);
    return proxy;
  };

  const supportOwner = { kind: 'support' } as const;

  const rowProxyFor = (rawRow: RawObject, key: CollectionKey, id: ID): object => {
    const cached = rowProxies.get(rawRow);
    if (cached && cached.key === key && cached.id === id) return cached.proxy;
    const ctx: RowContext = { kind: 'row', key, id, rawRow };
    const proxy = new Proxy(rawRow, {
      get(obj, prop, receiver) {
        const inner = Reflect.get(obj, prop, receiver);
        if (isObject(inner) && typeof inner !== 'function') return wrapForContext(inner, ctx);
        return inner;
      },
      set(obj, prop, next) {
        const result = Reflect.set(obj, prop, rawOf(next));
        markRowDirty(ctx);
        return result;
      },
      deleteProperty(obj, prop) {
        const result = Reflect.deleteProperty(obj, prop);
        markRowDirty(ctx);
        return result;
      },
    });
    proxyToRaw.set(proxy, rawRow);
    rowProxies.set(rawRow, { key, id, ctx, proxy });
    return proxy;
  };

  const sessionProxyFor = (rawSession: RawObject, token: string): object => {
    const byToken = sessionProxies.get(rawSession);
    const cached = byToken?.get(token);
    if (cached) return cached.proxy;
    const proxy = new Proxy(rawSession, {
      get(obj, prop, receiver) {
        return Reflect.get(obj, prop, receiver);
      },
      set(obj, prop, next) {
        const result = Reflect.set(obj, prop, rawOf(next));
        markSessionDirty(token, rawSession);
        return result;
      },
      deleteProperty(obj, prop) {
        const result = Reflect.deleteProperty(obj, prop);
        markSessionDirty(token, rawSession);
        return result;
      },
    });
    proxyToRaw.set(proxy, rawSession);
    let map = byToken;
    if (!map) {
      map = new Map();
      sessionProxies.set(rawSession, map);
    }
    map.set(token, { token, proxy });
    return proxy;
  };

  const wrapSessionValue = (rawSession: unknown, token: string): unknown => {
    if (!isObject(rawSession) || typeof rawSession === 'function') return rawSession;
    const raw = rawOf(rawSession);
    if (!isObject(raw)) return raw;
    return sessionProxyFor(raw as RawObject, token);
  };

  const createSessionsMapProxy = (target: Record<string, RawObject>): object => {
    const proxy = new Proxy(target, {
      get(obj, prop, receiver) {
        const value = Reflect.get(obj, prop, receiver);
        if (typeof prop === 'string' && isObject(value)) return wrapSessionValue(value, prop);
        return value;
      },
      set(obj, prop, value) {
        const next = rawOf(value);
        const result = Reflect.set(obj, prop, next);
        bump();
        if (typeof prop === 'string') {
          sessionsState.upserts.set(prop, next as RawObject);
          sessionsState.deletes.delete(prop);
        }
        return result;
      },
      deleteProperty(obj, prop) {
        const existed = Object.prototype.hasOwnProperty.call(obj, prop);
        const result = Reflect.deleteProperty(obj, prop);
        bump();
        if (typeof prop === 'string' && existed) {
          sessionsState.upserts.delete(prop);
          sessionsState.deletes.add(prop);
        }
        return result;
      },
    });
    proxyToRaw.set(proxy, target);
    return proxy;
  };
  let sessionsMapProxy = createSessionsMapProxy(rawDb.sessions as unknown as Record<string, RawObject>);

  const createCollectionProxy = (state: CollectionState): object => {
    const key = state.key;
    const rawList = (rawDb as unknown as Record<string, RawObject[]>)[key];
    const proxy = new Proxy(rawList, {
      get(arr, prop, receiver) {
        if (prop === 'push') {
          return (...items: unknown[]): number => {
            bump();
            for (const item of items) {
              const rawItem = rawOf(item);
              arr.push(rawItem as RawObject);
              if (isObject(rawItem)) {
                const id = (rawItem as RawObject).id;
                if (typeof id === 'string') {
                  state.dirtyRows.set(id, rawItem as RawObject);
                  if (!state.baselinePositions.has(id) && !state.pushedOrder.includes(id)) {
                    state.pushedOrder.push(id);
                  }
                  state.deletes.delete(id);
                }
              }
            }
            return arr.length;
          };
        }
        if (prop === 'pop') {
          return (): unknown => {
            bump();
            const raw = rawOf(Array.prototype.pop.call(arr));
            if (isObject(raw)) {
              const id = (raw as RawObject).id;
              if (typeof id === 'string') {
                const pendingIdx = state.pushedOrder.lastIndexOf(id);
                if (pendingIdx >= 0) state.pushedOrder.splice(pendingIdx, 1);
                state.dirtyRows.delete(id);
                if (state.baselinePositions.has(id)) {
                  state.deletes.add(id);
                } else {
                  state.deletes.delete(id);
                }
              }
            }
            return raw;
          };
        }
        const value = Reflect.get(arr, prop, receiver);
        if (typeof value === 'function') return value;
        if (isObject(value)) {
          const rawRow = rawOf(value);
          if (isObject(rawRow)) {
            const id = (rawRow as RawObject).id;
            if (typeof id === 'string') return rowProxyFor(rawRow as RawObject, key, id);
          }
        }
        return value;
      },
      set(arr, prop, value) {
        const result = Reflect.set(arr, prop, rawOf(value));
        bump();
        state.structureDirty = true;
        return result;
      },
      deleteProperty(arr, prop) {
        const result = Reflect.deleteProperty(arr, prop);
        bump();
        state.structureDirty = true;
        return result;
      },
    });
    proxyToRaw.set(proxy, rawList as unknown as object);
    return proxy;
  };

  const rootTarget = rawDb as unknown as RawObject;
  const rootProxy = new Proxy(rootTarget, {
    get(obj, prop, receiver) {
      if (typeof prop !== 'string') return Reflect.get(obj, prop, receiver);
      if (prop === 'sessions') return sessionsMapProxy;
      if (prop === 'support') {
        const value = Reflect.get(obj, prop, receiver);
        return wrapForContext(value, { kind: 'support' });
      }
      if (prop === 'version' || prop === 'seq') return Reflect.get(obj, prop, receiver);
      if ((COLLECTION_KEYS as string[]).includes(prop)) {
        const key = prop as CollectionKey;
        let proxy = collectionProxies.get(key);
        if (!proxy) {
          proxy = createCollectionProxy(collectionState(key));
          collectionProxies.set(key, proxy);
        }
        return proxy;
      }
      return Reflect.get(obj, prop, receiver);
    },
    set(obj, prop, value) {
      bump();
      if (typeof prop !== 'string') return Reflect.set(obj, prop, value);
      if (prop === 'version') {
        obj.version = rawOf(value);
        metaDirty.version = true;
        return true;
      }
      if (prop === 'seq') {
        obj.seq = rawOf(value);
        metaDirty.seq = true;
        return true;
      }
      if (prop === 'support') {
        obj.support = rawOf(value);
        metaDirty.support = true;
        return true;
      }
      if (prop === 'sessions') {
        const oldMap = rawOf(obj.sessions) as Record<string, RawObject>;
        const newMap = rawOf(value) as Record<string, RawObject>;
        for (const key of Object.keys(oldMap)) {
          if (!Object.prototype.hasOwnProperty.call(newMap, key)) {
            sessionsState.upserts.delete(key);
            sessionsState.deletes.add(key);
          }
        }
        for (const key of Object.keys(newMap)) {
          sessionsState.upserts.set(key, newMap[key]);
          sessionsState.deletes.delete(key);
        }
        obj.sessions = newMap;
        sessionsMapProxy = createSessionsMapProxy(newMap);
        return true;
      }
      if ((COLLECTION_KEYS as string[]).includes(prop)) {
        const state = collectionState(prop as CollectionKey);
        const newList = rawOf(value);
        if (!Array.isArray(newList)) return Reflect.set(obj, prop, newList as never);
        const normalised = newList.map((item) => rawOf(item));
        const existingList = obj[prop];
        if (Array.isArray(existingList)) {
          existingList.length = 0;
          for (const item of normalised) existingList.push(item);
        } else {
          obj[prop] = normalised;
        }
        state.structureDirty = true;
        state.pushedOrder = [];
        return true;
      }
      return Reflect.set(obj, prop, value);
    },
  });
  proxyToRaw.set(rootProxy, rawDb as object);

  const reconcilePositions = (order: ID[], baseline: Map<ID, number>): Map<ID, number> => {
    let increasing = true;
    let prev = -Infinity;
    for (const id of order) {
      const p = baseline.get(id);
      if (p === undefined) continue;
      if (p <= prev) { increasing = false; break; }
      prev = p;
    }
    const next = new Map<ID, number>();
    if (!increasing) {
      order.forEach((id, index) => next.set(id, index));
      return next;
    }
    let shift = 0;
    let lastP = -1;
    let pendingCount = 0;
    const pendingIds: ID[] = [];
    for (const id of order) {
      const base = baseline.get(id);
      if (base === undefined) {
        pendingIds.push(id);
        pendingCount += 1;
        continue;
      }
      if (pendingCount > 0) {
        const effective = base + shift;
        const gap = effective - lastP - 1;
        if (gap < pendingCount) shift += pendingCount - gap;
        let pos = lastP;
        for (const newId of pendingIds) {
          pos += 1;
          next.set(newId, pos);
        }
        pendingIds.length = 0;
        pendingCount = 0;
        lastP = pos;
      }
      const effective = base + shift;
      next.set(id, effective);
      lastP = effective;
    }
    if (pendingCount > 0) {
      let pos = lastP;
      for (const newId of pendingIds) {
        pos += 1;
        next.set(newId, pos);
      }
    }
    return next;
  };

  const takeChanges = (): DatabaseChanges => {
    const changes: DatabaseChanges = {
      collections: {},
      sessions: { upserts: [], deletes: [] },
      meta: { seq: null, version: null, support: null },
      scopeKey: 'global',
    };
    const knownSchools = new Set<string>();
    let global = false;
    const recordSchool = (schoolId: ID | null | undefined) => {
      if (typeof schoolId === 'string' && schoolId) knownSchools.add(schoolId);
      else global = true;
    };

    for (const state of collections.values()) {
      const key = state.key;
      const rawRows = (rawDb as unknown as Record<string, RawObject[]>)[key] ?? [];
      const upsertIds = new Set<ID>();
      const deleteIds = new Set<ID>();
      const rowsById = new Map<ID, RawObject>();
      const positionsForUpsert = new Map<ID, number>();
      const deletedSchoolIds = new Map<ID, ID | null>();

      if (state.structureDirty) {
        const order: ID[] = [];
        for (const entry of rawRows) {
          const rawRow = rawOf(entry);
          if (!isObject(rawRow)) continue;
          const id = (rawRow as RawObject).id;
          if (typeof id !== 'string') continue;
          rowsById.set(id, rawRow as RawObject);
          order.push(id);
        }
        for (const [id, schoolId] of state.baselineSchoolIds) {
          if (!rowsById.has(id)) {
            deleteIds.add(id);
            deletedSchoolIds.set(id, schoolId);
          }
        }
        for (const id of state.deletes) {
          if (!rowsById.has(id) && !deleteIds.has(id)) {
            deletedSchoolIds.set(id, state.baselineSchoolIds.get(id) ?? null);
            deleteIds.add(id);
          }
        }
        const reconciled = reconcilePositions(order, state.baselinePositions);
        const nextPositions = new Map<ID, number>();
        for (const id of order) {
          const nextPos = reconciled.get(id) ?? 0;
          nextPositions.set(id, nextPos);
          const prevPos = state.baselinePositions.get(id);
          if (prevPos === undefined || prevPos !== nextPos || state.dirtyRows.has(id)) {
            upsertIds.add(id);
            positionsForUpsert.set(id, nextPos);
          }
          const prevSchool = state.baselineSchoolIds.get(id);
          const nextSchool = rowSchoolId(key, rowsById.get(id));
          // Moving a row between schools touches both tenants, so persist it globally.
          if (prevSchool !== undefined && prevSchool !== nextSchool) recordSchool(prevSchool);
          state.baselineSchoolIds.set(id, nextSchool);
        }
        state.baselinePositions = nextPositions;
        state.maxPosition = Math.max(-1, ...nextPositions.values());
        state.dirtyRows.clear();
        state.pushedOrder = [];
        state.deletes.clear();
        state.structureDirty = false;
        for (const id of deleteIds) {
          state.baselinePositions.delete(id);
          state.baselineSchoolIds.delete(id);
        }
      } else {
        for (const id of state.deletes) {
          if (state.dirtyRows.has(id)) continue;
          deleteIds.add(id);
          deletedSchoolIds.set(id, state.baselineSchoolIds.get(id) ?? null);
          state.baselinePositions.delete(id);
          state.baselineSchoolIds.delete(id);
        }
        for (const id of state.pushedOrder) {
          if (!state.dirtyRows.has(id) || deleteIds.has(id)) continue;
          if (!state.baselinePositions.has(id)) {
            state.maxPosition += 1;
            state.baselinePositions.set(id, state.maxPosition);
          }
          upsertIds.add(id);
          positionsForUpsert.set(id, state.baselinePositions.get(id)!);
        }
        for (const [id, rawRow] of state.dirtyRows) {
          if (deleteIds.has(id)) continue;
          if (!state.baselinePositions.has(id)) {
            state.maxPosition += 1;
            state.baselinePositions.set(id, state.maxPosition);
          }
          upsertIds.add(id);
          positionsForUpsert.set(id, state.baselinePositions.get(id)!);
          rowsById.set(id, rawRow);
          const prevSchool = state.baselineSchoolIds.get(id);
          const nextSchool = rowSchoolId(key, rawRow);
          if (prevSchool !== undefined && prevSchool !== nextSchool) recordSchool(prevSchool);
          state.baselineSchoolIds.set(id, nextSchool);
        }
        for (const id of deleteIds) {
          upsertIds.delete(id);
          positionsForUpsert.delete(id);
        }
        state.dirtyRows.clear();
        state.pushedOrder = [];
        state.deletes.clear();
        state.structureDirty = false;
        for (const id of deleteIds) {
          state.baselinePositions.delete(id);
          state.baselineSchoolIds.delete(id);
        }
      }

      const upserts: RowUpsert[] = [];
      for (const id of upsertIds) {
        const rawRow = rowsById.get(id) ?? rawOf(state.dirtyRows.get(id));
        if (!isObject(rawRow)) continue;
        const row = rawRow as RawObject;
        const data = cloneValue(row);
        const dataObj = data as RawObject;
        const schoolId = rowSchoolId(key, data);
        recordSchool(schoolId);
        upserts.push({
          id,
          schoolId: dataObj.schoolId === undefined ? null : (dataObj.schoolId as ID | null),
          position: positionsForUpsert.get(id) ?? state.baselinePositions.get(id) ?? 0,
          data,
        });
      }
      for (const id of deleteIds) {
        recordSchool(deletedSchoolIds.get(id) ?? null);
      }
      if (upserts.length || deleteIds.size) {
        changes.collections[key] = { upserts, deletes: [...deleteIds] };
      }
    }

    for (const [token, rawSession] of sessionsState.upserts) {
      const session = rawOf(rawSession);
      if (!isObject(session)) continue;
      const s = session as RawObject;
      changes.sessions.upserts.push({
        token,
        userId: String(s.userId ?? ''),
        createdAt: String(s.createdAt ?? ''),
        lastSeenAt: String(s.lastSeenAt ?? ''),
      });
    }
    for (const token of sessionsState.deletes) changes.sessions.deletes.push(token);
    sessionsState.upserts.clear();
    sessionsState.deletes.clear();

    // A session upsert carries the tenant of its owning user; session deletes may refer to
    // any tenant, so they stay global. This keeps mixed-school heartbeat/read changes out of
    // another school's persistence batch.
    if (changes.sessions.deletes.length) global = true;
    for (const s of changes.sessions.upserts) {
      const session = rawDb.sessions[s.token];
      const userId = session?.userId ?? s.userId;
      const user = rawDb.users.find((u) => u.id === userId);
      recordSchool(user?.schoolId);
    }

    if (metaDirty.seq) changes.meta.seq = rawDb.seq;
    if (metaDirty.version) changes.meta.version = rawDb.version;
    if (metaDirty.support) changes.meta.support = cloneValue(rawDb.support);
    metaDirty.seq = false;
    metaDirty.version = false;
    metaDirty.support = false;

    if (changes.meta.version !== null || changes.meta.support !== null) global = true;
    if (knownSchools.size > 1) global = true;
    changes.scopeKey = !global && knownSchools.size === 1
      ? `school:${[...knownSchools][0]}`
      : 'global';
    return changes;
  };

  const pendingCount = (): number => {
    let total = 0;
    for (const state of collections.values()) {
      total += state.dirtyRows.size + state.deletes.size + (state.structureDirty ? 1 : 0);
    }
    total += sessionsState.upserts.size + sessionsState.deletes.size;
    return total;
  };

  return {
    proxy: rootProxy as unknown as Database,
    raw: rawDb,
    get revision() { return revision; },
    takeChanges,
    pendingCount,
  };
}
