import type {FoundTime} from './types'

/** "@ 14:00", "at 3pm": the notation every language shares. */
export function findAtTime(text: string): FoundTime | null {
	const match = / (?:at|@) ([0-9][0-9]?(?::[0-9][0-9])?(?: ?[ap]m)?)/i.exec(text)
	if (match === null) {
		return null
	}

	const time = match[1].toLowerCase()
	const [hour, minute] = time.split(':')
	let hours = parseInt(hour)
	if (time.endsWith('pm') && hours !== 12) {
		hours += 12
	} else if (time.endsWith('am') && hours === 12) {
		hours = 0
	}
	return {
		from: match.index + 1,
		to: match.index + match[0].length,
		hours,
		minutes: minute === undefined ? 0 : parseInt(minute),
	}
}
