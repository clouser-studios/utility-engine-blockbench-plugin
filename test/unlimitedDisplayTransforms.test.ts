import { describe, expect, it } from '@jest/globals'
import { blockbench, newProject } from '@snavesutit/jestbench'
import { compileProject, FORMAT_ID, loadProjectJson, settleUtilityFormat } from './support'

/**
 * Blockbench clamps display scale to 0–4 and translation to ±80. Utility projects lift
 * those limits (keeping scale ≥ 0) in the panel's number inputs, its focusout/uniform-scale
 * handlers, and the display gizmo; other formats keep them.
 */

interface Results {
	scale: number
	negativeScale: number
	translation: number
	uniformScale: number[]
	rotation: number
	gizmoTranslation: number
}

/** Drives each clamping path on the third-person-right slot and reports the results. */
async function driveDisplayInputs(): Promise<Results> {
	return blockbench.evaluate(() => {
		type NumericInput = Vue & { change(value: string, emitChange?: boolean): void }
		type Panel = Vue & {
			change(axis: number, channel: string): void
			focusout(axis: number, channel: string): void
		}
		const g = globalThis as unknown as {
			DisplayMode: { vue: Panel; slot: DisplaySlot; loadThirdRight(): void }
			TransformerModule: {
				modules: Record<string, { calculateOffset(context: unknown): number }>
			}
			Pressing: { overrides: { shift: boolean } }
		}

		Modes.options.display.select()
		g.DisplayMode.loadThirdRight()
		const panel = g.DisplayMode.vue
		const slot = g.DisplayMode.slot

		const input = (trigger: string) =>
			panel.$children.find(
				child =>
					child.$options.name === 'numeric-input' &&
					child.$el.parentElement
						?.querySelector('input[type="range"]')
						?.getAttribute('trigger_type') === trigger
			) as NumericInput
		const type = (channel: string, value: string) => {
			input(`${channel}.0`).change(value, true)
			panel.focusout(0, channel)
			return (slot as unknown as Record<string, number[]>)[channel][0]
		}

		const negativeScale = type('scale', '-3')
		const scale = type('scale', '10')
		const translation = type('translation', '-200')
		const rotation = type('rotation', '500')

		g.Pressing.overrides.shift = true
		try {
			panel.change(0, 'scale')
		} finally {
			g.Pressing.overrides.shift = false
		}
		const uniformScale = [...slot.scale]

		BarItems.move_tool.select()
		slot.translation[0] = 0
		const gizmoTranslation = g.TransformerModule.modules.display.calculateOffset({
			point: new THREE.Vector3(1000, 0, 0),
			axis: 'x',
			axis_number: 0,
			angle: 0,
			direction: 1,
		})

		return { scale, negativeScale, translation, uniformScale, rotation, gizmoTranslation }
	})
}

describe('unlimited display transforms', () => {
	it('lifts scale and translation limits in a Utility Model Project', async () => {
		await newProject(FORMAT_ID)
		await settleUtilityFormat()

		const result = await driveDisplayInputs()

		// Negative scale is stored as mirroring by Blockbench, so the floor stays.
		expect(result.negativeScale).toBe(0)
		expect(result.scale).toBe(10)
		expect(result.translation).toBe(-200)
		expect(result.uniformScale).toEqual([10, 10, 10])
		expect(result.gizmoTranslation).toBe(1000)
		// Rotation stays native: clamped to 180, then wrapped by `trimDeg`.
		expect(result.rotation).toBe(-180)
	})

	it('keeps Blockbench limits in other formats', async () => {
		await newProject('java_block')

		const result = await driveDisplayInputs()

		expect(result.negativeScale).toBe(0)
		expect(result.scale).toBe(4)
		expect(result.translation).toBe(-80)
		expect(result.uniformScale).toEqual([4, 4, 4])
		expect(result.gizmoTranslation).toBe(80)
		expect(result.rotation).toBe(-180)
	})

	it('preserves out-of-range values through undo/redo, save/load and .utility.json import', async () => {
		const scale: ArrayVector3 = [10, 0.5, 6]
		const translation: ArrayVector3 = [-200, 0, 500]
		const read = () =>
			blockbench.evaluate(() => {
				const slot = Project!.display_settings.thirdperson_righthand
				return {
					scale: [...slot.scale],
					translation: [...slot.translation],
					mirror: [...slot.mirror],
				}
			})
		const expected = { scale, translation, mirror: [false, false, false] }

		await newProject(FORMAT_ID)
		await settleUtilityFormat()
		const history = await blockbench.evaluate(
			(scale, translation) => {
				Modes.options.display.select()
				;(DisplayMode as unknown as { loadThirdRight(): void }).loadThirdRight()
				const slot = Project!.display_settings.thirdperson_righthand
				Undo.initEdit({ display_slots: ['thirdperson_righthand'] })
				slot.extend({ scale, translation })
				Undo.finishEdit('Set display transform')
				Undo.undo()
				const undone = [...slot.scale]
				Undo.redo()
				return undone
			},
			scale,
			translation
		)
		expect(history).toEqual([1, 1, 1])
		expect(await read()).toEqual(expected)

		await loadProjectJson(await compileProject())
		expect(await read()).toEqual(expected)

		await newProject(FORMAT_ID)
		await settleUtilityFormat()
		await blockbench.evaluate(
			(scale, translation) => {
				;(DisplayMode as unknown as { loadJSON(data: unknown): void }).loadJSON({
					thirdperson_righthand: { scale, translation },
				})
			},
			scale,
			translation
		)
		expect(await read()).toEqual(expected)
	})
})
