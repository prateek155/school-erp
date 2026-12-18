/**
 * Local service implementation used by the Node API server and by the unit tests.
 * The browser app talks to the same functions over HTTP through src/server/api.ts.
 */
import { core } from './api.core';
import { modules } from './api.modules';
import { staff } from './api.staff';

export const api = { ...core, ...modules, ...staff };
export type Api = typeof api;
/** Result type of an API call, e.g. Res<'listStudents'>. */
export type Res<K extends keyof Api> = Awaited<ReturnType<Api[K]>>;
export { ApiError } from './authz';
