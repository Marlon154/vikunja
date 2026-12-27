import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {reactive} from 'vue'

const createAuth = () => reactive({
	authUser: true,
	info: {id: 5} as {id: number} | null,
})
let auth = createAuth()
vi.mock('@/stores/auth', () => ({useAuthStore: () => auth}))

type Success = (position: {coords: {latitude: number, longitude: number, accuracy: number}}) => void
type Failure = (error: {code: number}) => void

const geolocation = {
	watchPosition: vi.fn<(success: Success, failure: Failure) => number>(),
	clearWatch: vi.fn<(id: number) => void>(),
	getCurrentPosition: vi.fn<(success: Success, failure: Failure) => void>(),
}

const coords = {
	latitude: 52.52,
	longitude: 13.405,
	accuracy: 20,
}

let visibility: DocumentVisibilityState = 'visible'
function setVisibility(value: DocumentVisibilityState) {
	visibility = value
	document.dispatchEvent(new Event('visibilitychange'))
}

const newestWatch = () => {
	const [success, failure] = geolocation.watchPosition.mock.lastCall!
	return {success, failure}
}

// The state is global on purpose, so every test needs its own copy of the module.
async function load() {
	vi.resetModules()
	return import('./usePosition')
}

async function loadEnabled() {
	const module = await load()
	const state = module.usePosition()
	state.setEnabled(true)
	return state
}

beforeEach(() => {
	auth = createAuth()
	visibility = 'visible'
	localStorage.clear()
	let id = 0
	geolocation.watchPosition.mockReset().mockImplementation(() => ++id)
	geolocation.clearWatch.mockReset()
	geolocation.getCurrentPosition.mockReset()
	vi.stubGlobal('isSecureContext', true)
	vi.spyOn(navigator, 'geolocation', 'get').mockReturnValue(geolocation as unknown as Geolocation)
	vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})

afterEach(() => {
	// Stops the copy of the module this test has loaded.
	auth.authUser = false
	vi.useRealTimers()
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

describe('usePosition', () => {
	it('does not ask for the position before the user turned it on', async () => {
		const {usePosition} = await load()
		const {isEnabled, isLocating} = usePosition()

		expect(isEnabled.value).toBe(false)
		expect(isLocating.value).toBe(false)
		expect(geolocation.watchPosition).not.toHaveBeenCalled()
	})

	it('shares one watch between all callers', async () => {
		const {usePosition} = await load()
		usePosition().setEnabled(true)
		const other = usePosition()
		expect(other.isLocating.value).toBe(true)
		newestWatch().success({coords})

		expect(other.position.value).toEqual(coords)
		expect(other.isLocating.value).toBe(false)
		expect(geolocation.watchPosition).toHaveBeenCalledOnce()
	})

	it('starts again after a reload, but not for another user', async () => {
		await loadEnabled()
		geolocation.watchPosition.mockClear()

		const reloaded = await load()
		expect(reloaded.usePosition().isEnabled.value).toBe(true)
		expect(geolocation.watchPosition).toHaveBeenCalledOnce()

		auth.info = {id: 6}
		expect(reloaded.usePosition().isEnabled.value).toBe(false)
		expect(geolocation.clearWatch).toHaveBeenCalled()
	})

	it('stores nothing but the user who turned it on', async () => {
		await loadEnabled()
		newestWatch().success({coords})

		expect({...localStorage}).toEqual({positionOptInUser: '5'})
	})

	it('stops and forgets the position when it is turned off', async () => {
		const state = await loadEnabled()
		const {success} = newestWatch()
		success({coords})
		state.setEnabled(false)

		expect(geolocation.clearWatch).toHaveBeenCalledExactlyOnceWith(1)
		expect(state.position.value).toBeNull()
		expect(localStorage.length).toBe(0)

		// A fix that was already on its way
		success({coords})
		expect(state.position.value).toBeNull()
	})

	it('stops on logout and stays off after the next login', async () => {
		const state = await loadEnabled()
		newestWatch().success({coords})

		// The order in the auth store: the session goes first, then the storage.
		auth.authUser = false
		expect(geolocation.clearWatch).toHaveBeenCalledExactlyOnceWith(1)
		expect(state.position.value).toBeNull()
		localStorage.clear()

		geolocation.watchPosition.mockClear()
		auth.authUser = true
		expect(state.isEnabled.value).toBe(false)
		expect(geolocation.watchPosition).not.toHaveBeenCalled()
	})

	it('follows another tab turning it off', async () => {
		const state = await loadEnabled()
		localStorage.clear()
		window.dispatchEvent(new StorageEvent('storage', {key: null}))

		expect(state.isEnabled.value).toBe(false)
		expect(geolocation.clearWatch).toHaveBeenCalledExactlyOnceWith(1)
	})

	it('pauses in the background and forgets a position which is too old when it resumes', async () => {
		vi.useFakeTimers()
		const state = await loadEnabled()
		newestWatch().success({coords})

		setVisibility('hidden')
		expect(geolocation.clearWatch).toHaveBeenCalledExactlyOnceWith(1)
		vi.advanceTimersByTime(60_000)
		setVisibility('visible')
		expect(geolocation.watchPosition).toHaveBeenCalledTimes(2)
		expect(state.position.value).toEqual(coords)

		setVisibility('hidden')
		vi.advanceTimersByTime(10 * 60_000)
		setVisibility('visible')
		expect(state.position.value).toBeNull()
	})

	it('keeps the last position through a timeout, but not once the permission is gone', async () => {
		const state = await loadEnabled()
		const {success, failure} = newestWatch()
		success({coords})

		failure({code: 3})
		expect(state.error.value).toBe('timeout')
		expect(state.position.value).toEqual(coords)

		success({coords})
		expect(state.error.value).toBeNull()

		failure({code: 1})
		expect(state.error.value).toBe('denied')
		expect(state.position.value).toBeNull()

		state.retry()
		expect(state.error.value).toBeNull()
		expect(geolocation.watchPosition).toHaveBeenCalledTimes(2)
	})

	it('names an insecure page instead of asking', async () => {
		vi.stubGlobal('isSecureContext', false)
		const state = await loadEnabled()

		expect(state.error.value).toBe('insecure')
		expect(geolocation.watchPosition).not.toHaveBeenCalled()
	})
})

describe('getCurrentPosition', () => {
	it('works without the opt-in', async () => {
		const {getCurrentPosition} = await load()
		geolocation.getCurrentPosition.mockImplementation(success => success({coords}))

		await expect(getCurrentPosition()).resolves.toEqual(coords)
		expect(geolocation.watchPosition).not.toHaveBeenCalled()
	})

	it.each([
		[1, 'denied'],
		[2, 'unavailable'],
		[3, 'timeout'],
	])('turns error code %i into "%s"', async (code, kind) => {
		const {getCurrentPosition} = await load()
		geolocation.getCurrentPosition.mockImplementation((_success, failure) => failure({code}))

		await expect(getCurrentPosition()).rejects.toMatchObject({
			name: 'PositionError',
			kind,
		})
	})

	it('names an insecure page and a browser without the feature', async () => {
		const {getCurrentPosition} = await load()
		vi.spyOn(navigator, 'geolocation', 'get').mockReturnValue(undefined as unknown as Geolocation)
		await expect(getCurrentPosition()).rejects.toMatchObject({kind: 'unavailable'})

		vi.stubGlobal('isSecureContext', false)
		await expect(getCurrentPosition()).rejects.toMatchObject({kind: 'insecure'})
	})
})
