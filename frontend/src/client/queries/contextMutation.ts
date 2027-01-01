import {hashKey, mutationOptions, type QueryClient, type QueryKey} from '@tanstack/vue-query'
import {
	assertClientRequestContext,
	captureClientRequestContext,
	isClientRequestContextCurrent,
	isRequestContextAbort,
	type ClientRequestContext,
} from '@/client/requestContext'
import {error, success} from '@/message'

type Rollback = {
	request: ClientRequestContext
	queries: [QueryKey, unknown][]
}

// The last confirmed state per rollbackKey, for as long as the caches show changes the server hasn't answered.
const unconfirmed = new WeakMap<QueryClient, Map<string, Rollback>>()

function unconfirmedOf(client: QueryClient): Map<string, Rollback> {
	const existing = unconfirmed.get(client)
	if (existing) return existing
	const created = new Map<string, Rollback>()
	unconfirmed.set(client, created)
	return created
}

// What the caches hold now is only the state to go back to where no unanswered change was made before.
function joinRollback(client: QueryClient, key: string, rollback: Rollback): Rollback {
	const pending = unconfirmedOf(client).get(key)
	if (!pending || !isClientRequestContextCurrent(pending.request)) {
		unconfirmedOf(client).set(key, rollback)
		return rollback
	}
	const known = new Set(pending.queries.map(([queryKey]) => hashKey(queryKey)))
	pending.queries.push(...rollback.queries.filter(([queryKey]) => !known.has(hashKey(queryKey))))
	return pending
}

// Nothing once another mutation rolled it back or the server's answer took its place.
function takeRollback(client: QueryClient, key: string | undefined, rollback: Rollback | undefined) {
	if (key === undefined) return rollback
	if (unconfirmedOf(client).get(key) !== rollback) return undefined
	unconfirmedOf(client).delete(key)
	return rollback
}

export function contextMutationOptions<TData, TInput, TOptimistic = undefined>(options: {
	mutationFn: (input: TInput, context: {request: ClientRequestContext, client: QueryClient}) => Promise<TData>
	optimistic?: {
		queryKeys: (input: TInput, client: QueryClient) => readonly QueryKey[]
		update: (input: TInput, client: QueryClient) => TOptimistic
	}
	/**
	 * Shared by mutations of the same thing that can overlap and whose answer holds all of it.
	 * When several of them fail, the caches go back to what the server last confirmed, not to
	 * what an earlier one that failed too had put there.
	 */
	rollbackKey?: (input: TInput) => string | undefined
	onSuccess?: (data: TData, input: TInput, client: QueryClient, optimistic: TOptimistic) => void
	onSettled?: (input: TInput, client: QueryClient, optimistic: TOptimistic) => Promise<unknown>
	successMessage?: (data: TData, input: TInput) => string | undefined
	toastError?: (input: TInput) => boolean
}) {
	return mutationOptions({
		onMutate: async (input: TInput, {client}) => {
			const request = captureClientRequestContext()
			if (!options.optimistic) {
				return {
					request,
					rollbackKey: options.rollbackKey?.(input),
					rollback: undefined,
					optimistic: undefined as TOptimistic,
				}
			}
			const queryKeys = options.optimistic.queryKeys(input, client)
			await Promise.all(queryKeys.map(queryKey => client.cancelQueries({queryKey})))
			assertClientRequestContext(request)
			const rollbackKey = options.rollbackKey?.(input)
			const current: Rollback = {
				request,
				queries: queryKeys.flatMap(queryKey => client.getQueriesData({queryKey})),
			}
			const optimistic = options.optimistic.update(input, client)
			return {
				request,
				rollbackKey,
				rollback: rollbackKey === undefined ? current : joinRollback(client, rollbackKey, current),
				optimistic,
			}
		},
		mutationFn: async (input: TInput, {client}) => {
			const request = captureClientRequestContext()
			const data = await options.mutationFn(input, {
				request,
				client,
			})
			assertClientRequestContext(request)
			return data
		},
		onSuccess: (data, input, context, {client}) => {
			assertClientRequestContext(context.request)
			options.onSuccess?.(data, input, client, context.optimistic)
			if (context.rollbackKey !== undefined) unconfirmedOf(client).delete(context.rollbackKey)
			const message = options.successMessage?.(data, input)
			if (message) success({message})
		},
		onError: (cause, input, context, {client}) => {
			if (!context) return
			const rollback = takeRollback(client, context.rollbackKey, context.rollback)
			if (!isClientRequestContextCurrent(context.request)) return
			for (const [queryKey, previous] of rollback?.queries ?? []) {
				if (previous !== undefined) client.setQueryData(queryKey, previous)
			}
			if (!isRequestContextAbort(cause) && (options.toastError?.(input) ?? true)) error(cause)
		},
		onSettled: async (_data, cause, input, context, {client}) => {
			if (context && isClientRequestContextCurrent(context.request) && !isRequestContextAbort(cause)) {
				await options.onSettled?.(input, client, context.optimistic)
				assertClientRequestContext(context.request)
			}
		},
	})
}
