import { currentFormatIsUtilityModelProject } from '@utility/formats/utility-model-project/index.ts'
import type { TransformerModule } from '@blockbench-types/generated/modeling/transform/transform_modules.js'
import { registerPatch } from 'blockbench-patch-manager'

type Clamp = (value: number, min: number, max: number) => number

type DisplayPanel = Vue & {
	change(axis: number, channel: string): void
	focusout(axis: number, channel: string): void
}

type NumericInput = Vue & { _props: Record<string, unknown> }

interface PatchedMethods {
	change: DisplayPanel['change']
	focusout: DisplayPanel['focusout']
	calculateOffset: TransformerModule['calculateOffset']
}

type Bound = 'min' | 'max'
type BoundDescriptors = Partial<Record<Bound, PropertyDescriptor>>

/** Where the untouched natives are stashed, so a botched hot-reload can't nest wrappers. */
const ORIGINALS = Symbol('utility_engine:unlimited-display-transforms-originals')

/** Bounds lifted on each channel's number input. Scale keeps its floor of 0, see `liftedLimit`. */
const LIFTED_BOUNDS: Record<string, Partial<Record<Bound, number>>> = {
	translation: { min: -Infinity, max: Infinity },
	scale: { max: Infinity },
}

/** Blockbench runtime globals that `@blockbench-types` doesn't declare. */
const GLOBALS = globalThis as unknown as {
	limitNumber: Clamp
	TransformerModule: typeof TransformerModule
}

/**
 * Stand-in for `limitNumber` that drops display mode's limits, except scale's floor of 0:
 * Blockbench stores negative scale as a mirror flag, so negatives wouldn't round-trip.
 * Display mode only clamps scale (min 0) and translation (min -80) through it.
 */
function liftedLimit(value: number, min: number) {
	if (min !== 0) return value
	return value > 0 ? value : 0
}

/**
 * Wraps `fn` so that, in a Utility Model Project, Blockbench's global `limitNumber` is
 * `liftedLimit` for the duration of the call. Display mode looks it up at call time, so
 * this lifts its hardcoded limits without copying any of its logic.
 */
function withoutLimits<A extends unknown[], R>(fn: (...args: A) => R) {
	return function (this: unknown, ...args: A): R {
		if (!currentFormatIsUtilityModelProject()) return fn.apply(this, args)
		const original = GLOBALS.limitNumber
		GLOBALS.limitNumber = liftedLimit
		try {
			return fn.apply(this, args)
		} finally {
			GLOBALS.limitNumber = original
		}
	}
}

/** The channel a panel number input edits, read from its sibling range slider. */
function inputChannel(input: Vue) {
	return input.$el.parentElement
		?.querySelector('input[type="range"]')
		?.getAttribute('trigger_type')
		?.split('.')[0]
}

/**
 * `numeric-input` validates values against the component's reactive _props values.
 * Interpose format-aware accessors for its bounds, while preserving the native getters
 * and setters so native values can be restored exactly during patch teardown.
 */
function liftBounds(
	input: NumericInput & { [ORIGINALS]?: BoundDescriptors },
	bounds: Partial<Record<Bound, number>>
) {
	const keys = Object.keys(bounds) as Bound[]
	const original: BoundDescriptors = input[ORIGINALS] ?? {}
	for (const key of keys) {
		original[key] ??= Object.getOwnPropertyDescriptor(input._props, key)
	}
	input[ORIGINALS] = original

	for (const key of keys) {
		const native = original[key]!
		Object.defineProperty(input._props, key, {
			configurable: true,
			enumerable: true,
			get: () =>
				currentFormatIsUtilityModelProject() ? bounds[key] : native.get!.call(input._props),
			set: (value: unknown) => native.set!.call(input._props, value),
		})
	}

	return () => {
		for (const key of keys) Object.defineProperty(input._props, key, original[key]!)
		delete input[ORIGINALS]
	}
}

/**
 * Blockbench clamps display scale to 0–4 and translation to +-80, matching Java Edition's
 * limits. Utility models have no such limits, so lift them in the display panel's inputs
 * and the display gizmo, keeping scale >= 0. The range sliders are left alone as a coarse
 * control.
 */
registerPatch({
	id: 'utility_engine:unlimited-display-transforms',
	apply: () => {
		const { vue: panel } = DisplayMode as unknown as {
			vue: DisplayPanel & { [ORIGINALS]?: PatchedMethods }
		}
		const gizmo = GLOBALS.TransformerModule.modules.display

		const original: PatchedMethods = panel[ORIGINALS] ?? {
			change: panel.change,
			focusout: panel.focusout,
			calculateOffset: gizmo.calculateOffset,
		}
		panel[ORIGINALS] = original

		panel.change = withoutLimits(original.change)
		panel.focusout = withoutLimits(original.focusout)
		gizmo.calculateOffset = withoutLimits(original.calculateOffset)
		const restoreInputs = panel.$children
			.filter((child): child is NumericInput => child.$options.name === 'numeric-input')
			.flatMap(input => {
				const bounds = LIFTED_BOUNDS[inputChannel(input) ?? '']
				return bounds ? [liftBounds(input, bounds)] : []
			})

		return { panel, gizmo, original, restoreInputs }
	},

	revert: ({ panel, gizmo, original, restoreInputs }) => {
		panel.change = original.change
		panel.focusout = original.focusout
		gizmo.calculateOffset = original.calculateOffset
		delete panel[ORIGINALS]
		restoreInputs.forEach(restore => restore())
	},
})
