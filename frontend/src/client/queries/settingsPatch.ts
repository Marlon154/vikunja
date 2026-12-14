import type {JsonPatchOp} from '@/client/generated'
import type {PlannerSettings} from '@/helpers/plannerSettings'
import type {FrontendSettings, UserSettings} from '@/helpers/userSettings'

// Shared by the account queries and the offline outbox, which must not import each other.

export type FrontendSettingsEdits = Partial<Omit<FrontendSettings, 'planner'>> & {
	// Key by key: the server merges the patch into what it has.
	planner?: Partial<PlannerSettings>
}

export type UserSettingsEdits = Partial<Omit<UserSettings, 'frontend_settings'>> & {
	frontend_settings?: FrontendSettingsEdits
}

/** Two changes as one: per key, the later one wins. The planner's settings merge key by key too. */
export function mergeFrontendSettingsEdits(
	earlier: FrontendSettingsEdits | undefined,
	later: FrontendSettingsEdits | undefined,
): FrontendSettingsEdits {
	const merged: FrontendSettingsEdits = {...earlier, ...later}
	if (earlier?.planner || later?.planner) merged.planner = {...earlier?.planner, ...later?.planner}
	return merged
}

/** Two changes as one: per key, the later one wins. */
export function mergeSettingsEdits(earlier: UserSettingsEdits, later: UserSettingsEdits): UserSettingsEdits {
	const merged: UserSettingsEdits = {...earlier, ...later}
	if (earlier.frontend_settings || later.frontend_settings) {
		merged.frontend_settings = mergeFrontendSettingsEdits(earlier.frontend_settings, later.frontend_settings)
	}
	return merged
}

function definedEntries<T extends object>(value: T): Partial<T> {
	return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as Partial<T>
}

export function settingsMergePatch({frontend_settings: frontend, ...rest}: UserSettingsEdits): UserSettingsEdits {
	const patch: UserSettingsEdits = definedEntries(rest)
	const {planner, ...frontendRest} = frontend ?? {}
	const frontendPatch: FrontendSettingsEdits = definedEntries(frontendRest)
	const plannerPatch = definedEntries(planner ?? {})
	if (Object.keys(plannerPatch).length > 0) frontendPatch.planner = plannerPatch
	if (Object.keys(frontendPatch).length > 0) patch.frontend_settings = frontendPatch
	return patch
}

type SettingsMergePatchRequest = {
	body: JsonPatchOp[]
	headers: {'Content-Type': 'application/merge-patch+json'}
	throwOnError: false
}

export async function sendSettingsMergePatch(
	edits: UserSettingsEdits,
	send: (request: SettingsMergePatchRequest) => Promise<{error?: unknown, response?: Response}>,
): Promise<UserSettingsEdits> {
	const patch = settingsMergePatch(edits)
	const {error, response} = await send({
		// Typed as JSON Patch only, which cannot add a key below a null frontend_settings.
		body: patch as unknown as JsonPatchOp[],
		headers: {'Content-Type': 'application/merge-patch+json'},
		throwOnError: false,
	})
	// A patch that changes nothing gets an empty 304.
	if (error !== undefined && response?.status !== 304) throw error
	return patch
}
