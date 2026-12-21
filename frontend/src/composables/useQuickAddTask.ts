import {computed} from 'vue'
import {useRouter} from 'vue-router'
import {useQueryClient} from '@tanstack/vue-query'
import type {Task, Label} from '@/client/generated'
import {
	useCreateTaskMutation,
	useBulkCreateTasksMutation,
	useAddTaskAssigneeMutation,
	useAddTaskLabelMutation,
	useCreateTaskRelationMutation,
} from '@/client/queries/taskMutations'
import {ensureLabels, refreshLabels, getLabelByExactTitle, useCreateLabelMutation} from '@/client/queries/labels'
import {ensureProjects, findProjectByQuickAddName} from '@/client/queries/projects'
import {namedTasksQuery} from '@/client/queries/tasks'
import {searchProjectUsers} from '@/client/queries/userSearch'
import {useAuthStore} from '@/stores/auth'
import {useConfigStore} from '@/stores/config'
import {parseTaskText, type ParsedRelation} from '@/modules/quickAddMagic'
import {buildQuickAddTask, matchQuickAddAssignee} from '@/helpers/task'
import {findNamedTask} from '@/helpers/namedTask'
import {getRandomColorHex} from '@/helpers/color/randomColor'
import {runWrites} from '@/helpers/runWrites'
import {error} from '@/message'
import {i18n} from '@/i18n'
import {getQuickAddPrefixes, taskRemindersFromSettings} from '@/helpers/userSettings'
import {isBrowserOffline} from '@/client/offline/network'
import {
	assertClientRequestContext,
	captureClientRequestContext,
	type ClientRequestContext,
} from '@/client/requestContext'

interface ResolvedLabels {
	labels: Label[]
	skipped: string[]
}

/** The other task of a relation: one that exists, or one of the tasks created along with this one. */
type RelationTarget = {kind: ParsedRelation['kind']} & ({taskId: number} | {sibling: number})

export function reportSkippedLabels(skipped: string[]) {
	if (!skipped.length) return
	error({message: i18n.global.t('task.label.createFailed', {labels: skipped.join(', ')})})
}

// Searching users or tasks and creating labels need the server; only the task itself can wait for it.
function assertNoExtrasOffline(...extras: (readonly unknown[])[]) {
	if (isBrowserOffline() && extras.some(extra => extra.length > 0)) {
		throw new Error(i18n.global.t('offline.extrasUnavailable'))
	}
}

export function useQuickAddTask() {
	const create = useCreateTaskMutation()
	const bulk = useBulkCreateTasksMutation()
	const addAssignee = useAddTaskAssigneeMutation()
	const addLabel = useAddTaskLabelMutation()
	const createLabel = useCreateLabelMutation()
	const createRelation = useCreateTaskRelationMutation()
	const queryClient = useQueryClient()
	const auth = useAuthStore()
	const config = useConfigStore()
	const router = useRouter()

	async function findProjectId({project, projectId}: {project?: string | null, projectId: number}) {
		if (project) {
			const {projects} = await ensureProjects()
			const found = findProjectByQuickAddName(projects, project)
			if (found?.id) return found.id
		}
		const routeProjectId = Number(router.currentRoute.value.params.projectId)
		const id = routeProjectId > 0 ? routeProjectId : projectId
		if (id <= 0) throw new Error('NO_PROJECT')
		return id
	}

	async function ensureLabelsExist(titles: string[], context = captureClientRequestContext()): Promise<ResolvedLabels> {
		const wanted = [...new Set(titles)]
		if (!wanted.length) return {labels: [], skipped: []}
		assertNoExtrasOffline(wanted)
		assertClientRequestContext(context)
		let labels: Label[] = []
		try {
			labels = await ensureLabels()
			if (wanted.some(title => !getLabelByExactTitle(labels, title))) labels = await refreshLabels()
		} catch {
			assertClientRequestContext(context)
		}
		const found = await Promise.all(wanted.map(async title => {
			assertClientRequestContext(context)
			const existing = getLabelByExactTitle(labels, title)
			if (existing) return {title, label: existing}
			// A label must never fail the task it belongs to; the caller summarises what was skipped.
			try {
				return {title, label: await createLabel.mutateAsync({title, hex_color: getRandomColorHex()})}
			} catch {
				assertClientRequestContext(context)
				return {title, label: undefined}
			}
		}))
		return {
			labels: found.map(({label}) => label).filter((label): label is Label => label !== undefined),
			skipped: found.filter(({label}) => label === undefined).map(({title}) => title),
		}
	}

	/** `siblings` are the titles of the tasks created together, `own` the place of this one. */
	async function findRelationTargets(
		relations: ParsedRelation[],
		projectId: number,
		siblings: string[],
		own: number,
	) {
		const targets: RelationTarget[] = []
		const unknown: string[] = []
		await Promise.all(relations.map(async ({kind, name, raw}) => {
			const sibling = siblings.findIndex((title, index) =>
				index !== own && title.toLowerCase() === name.trim().toLowerCase())
			if (sibling !== -1) {
				targets.push({kind, sibling})
				return
			}
			// A task must not fail over another one; what isn't found stays in the title.
			const found = await queryClient.fetchQuery(namedTasksQuery(name)).catch(() => null)
			const task = findNamedTask(found?.items ?? [], name, projectId)
			if (task) {
				targets.push({kind, taskId: task.id})
			} else {
				unknown.push(raw)
			}
		}))
		return {targets, unknown}
	}

	async function build(
		input: Partial<Task>,
		context: ClientRequestContext,
		siblings: string[] = [],
		own = 0,
	) {
		const prefixes = getQuickAddPrefixes(auth.settings.frontend_settings)
		const parsed = parseTaskText(input.title ?? '', prefixes)
		// A title that is only magic stays a literal title: nothing parsed out of it may move or decorate the task.
		const magicOnly = !parsed.text
		if (!magicOnly) assertNoExtrasOffline(parsed.labels, parsed.assignees, parsed.relations)
		const project_id = await findProjectId({
			project: magicOnly ? null : parsed.project,
			projectId: input.project_id ?? 0,
		})
		assertClientRequestContext(context)
		const matches = magicOnly ? [] : await Promise.all(parsed.assignees.map(async match => {
			const user = matchQuickAddAssignee(await searchProjectUsers(project_id, match), match)
			return user ? {...user, match} : undefined
		}))
		assertClientRequestContext(context)
		const {targets, unknown} = await findRelationTargets(
			magicOnly ? [] : parsed.relations,
			project_id,
			siblings,
			own,
		)
		assertClientRequestContext(context)
		const defaults = taskRemindersFromSettings(auth.settings.frontend_settings.quick_add_default_reminders)
		return {
			task: buildQuickAddTask(
				{...parsed, text: [parsed.text, ...unknown].join(' ')},
				{...input, project_id},
				prefixes,
				matches.filter(user => user !== undefined),
				defaults,
				auth.settings.work_days,
			),
			parsedLabels: magicOnly ? [] : parsed.labels,
			relations: targets,
		}
	}

	async function addLabelsToTask(
		{task, parsedLabels}: {task: Task, parsedLabels: string[]},
		context = captureClientRequestContext(),
	) {
		const {labels, skipped} = await ensureLabelsExist(parsedLabels, context)
		await runWrites(labels, label => {
			assertClientRequestContext(context)
			return addLabel.mutateAsync({taskId: task.id!, label: {...label, id: label.id!}})
		}, config.concurrent_writes)
		return {task: {...task, labels: [...(task.labels ?? []), ...labels]}, skipped}
	}

	async function finishTask(task: Task, built: Awaited<ReturnType<typeof build>>, context: ClientRequestContext) {
		assertClientRequestContext(context)
		await runWrites(built.task.assignees ?? [], user => {
			assertClientRequestContext(context)
			return addAssignee.mutateAsync({taskId: task.id!, user: {...user, id: user.id!}})
		}, config.concurrent_writes)
		return addLabelsToTask(
			{task: {...task, assignees: built.task.assignees}, parsedLabels: built.parsedLabels},
			context,
		)
	}

	async function addRelations(
		task: Task,
		relations: RelationTarget[],
		created: (Task | null)[],
		context: ClientRequestContext,
	) {
		await runWrites(relations, async relation => {
			const other = 'taskId' in relation ? relation.taskId : created[relation.sibling]?.id
			if (!other) return
			assertClientRequestContext(context)
			try {
				await createRelation.mutateAsync({
					taskId: task.id!,
					other_task_id: other,
					relation_kind: relation.kind,
				})
			} catch {
				// The mutation told the user. The task exists by now, failing would have it added again.
				assertClientRequestContext(context)
			}
		}, config.concurrent_writes)
	}

	async function createNewTask(input: Partial<Task>) {
		const context = captureClientRequestContext()
		const built = await build(input, context)
		assertClientRequestContext(context)
		const created = await create.mutateAsync({...built.task, project_id: built.task.project_id!})
		const {task, skipped} = await finishTask(created, built, context)
		await addRelations(created, built.relations, [], context)
		reportSkippedLabels(skipped)
		return task
	}

	async function createNewTasksBulk(entries: {title: string, project_id: number}[]) {
		const context = captureClientRequestContext()
		const prefixes = getQuickAddPrefixes(auth.settings.frontend_settings)
		const titles = entries.map(({title}) => parseTaskText(title, prefixes).text)
		const built = await Promise.all(entries.map((entry, index) => build(entry, context, titles, index)))
		assertClientRequestContext(context)
		const result = await bulk.mutateAsync(built.map(item => item.task))
		await runWrites(built.map((item, index) => ({item, index})), async ({item, index}) => {
			const task = result.tasks[index]
			if (!task) return
			// `error` stays reserved for failed creates: the caller restores the typed title on it.
			try {
				result.tasks[index] = (await finishTask(task, item, context)).task
			} catch {
				assertClientRequestContext(context)
			}
		}, config.concurrent_writes)
		// Once all exist: a line can name a task from another one.
		for (const [index, {relations}] of built.entries()) {
			const task = result.tasks[index]
			if (task) await addRelations(task, relations, result.tasks, context)
		}
		return result
	}

	return {
		isLoading: computed(() => [create, bulk, addAssignee, addLabel, createRelation].some(mutation => mutation.isPending.value)),
		createNewTask,
		createNewTasksBulk,
		findProjectId,
		ensureLabelsExist,
	}
}
