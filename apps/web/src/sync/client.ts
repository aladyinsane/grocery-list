/** Thin wrappers over the two sync endpoints. Both are safe to retry. */

import {
  MALFORMED_MUTATION,
  type CreateHouseholdResponse,
  type ListResponse,
  type Mutation,
  type MutationsResponse,
} from '@grocery/shared';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Our API looked at the changes and at least one can never be accepted. */
export class RefusedError extends ApiError {}

export async function createHousehold(): Promise<CreateHouseholdResponse> {
  const response = await fetch('/api/households', { method: 'POST' });
  if (!response.ok) throw new ApiError('could not create the list', response.status);
  return (await response.json()) as CreateHouseholdResponse;
}

export async function fetchChanges(token: string, since: number): Promise<ListResponse> {
  const response = await fetch(`/api/list?since=${since}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new ApiError('could not load the list', response.status);
  // As in pushMutations, a 200 can come from something else. Saving a cursor that isn't a
  // number would make the next open throw the saved copy away, unsent changes included.
  const result = (await response.json()) as ListResponse | null;
  if (typeof result?.revision !== 'number' || !Array.isArray(result.items)) {
    throw new ApiError('the reply was not from our API', response.status);
  }
  return result;
}

export async function pushMutations(
  token: string,
  mutations: readonly Mutation[],
): Promise<MutationsResponse> {
  const response = await fetch('/api/mutations', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ mutations }),
  });
  if (!response.ok) {
    if (response.status === 400 && (await errorIn(response)) === MALFORMED_MUTATION) {
      throw new RefusedError('a change was refused', response.status);
    }
    throw new ApiError('could not save changes', response.status);
  }
  // A 200 with JSON can come from something in front of our API. The caller drops what it
  // sent on the strength of this reply, so it has to look like ours.
  const result = (await response.json()) as MutationsResponse | null;
  if (!Array.isArray(result?.items)) {
    throw new ApiError('the reply was not from our API', response.status);
  }
  return result;
}

/** The `error` our API puts in a refusal, or null when the body isn't one of ours. */
async function errorIn(response: Response): Promise<unknown> {
  try {
    return ((await response.json()) as { error?: unknown } | null)?.error ?? null;
  } catch {
    return null;
  }
}
