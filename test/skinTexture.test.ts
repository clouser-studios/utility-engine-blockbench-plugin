import { describe, expect, it } from '@jest/globals'
import { blockbench, gui, newProject } from '@snavesutit/jestbench'
import { FORMAT_ID } from './support'

const CREATE_SKIN_ACTION = 'utility_engine:action/create-skin-texture'

describe('skin textures', () => {
	it('offers the "create skin texture" action only until one exists', async () => {
		await newProject(FORMAT_ID)

		expect(await gui.action(CREATE_SKIN_ACTION).isEnabled()).toBe(true)

		await gui.action(CREATE_SKIN_ACTION).trigger()

		const skinCount = await blockbench.evaluate(
			() => Texture.all.filter(t => (t as { isSkinTexture?: boolean }).isSkinTexture).length
		)
		expect(skinCount).toBe(1)

		// A project can only have one skin texture.
		expect(await gui.action(CREATE_SKIN_ACTION).isEnabled()).toBe(false)
	})

	it('marks its save copy so it round-trips as a skin texture', async () => {
		await newProject(FORMAT_ID)
		const save = await blockbench.evaluate(() => {
			BarItems['utility_engine:action/create-skin-texture'].trigger()
			const skin = Texture.all.find(t => (t as { isSkinTexture?: boolean }).isSkinTexture)!
			return skin.getSaveCopy() as { isSkinTexture?: boolean; name: string }
		})

		expect(save.isSkinTexture).toBe(true)
		expect(save.name).toBe('utility:current_skin')
	})

	it('keeps `instanceof Texture` true for textures Blockbench creates from its base class', async () => {
		await newProject(FORMAT_ID)
		const result = await blockbench.evaluate(() => {
			BarItems['utility_engine:action/create-skin-texture'].trigger()
			const skin = Texture.all.find(t => (t as { isSkinTexture?: boolean }).isSkinTexture)!
			// eslint-disable-next-line @typescript-eslint/naming-convention
			const OriginalTexture = Object.getPrototypeOf(Texture) as typeof Texture
			const base = new OriginalTexture({ name: 'base.png' })
			return {
				baseIsTexture: base instanceof Texture,
				baseIsSkin: base instanceof (skin.constructor as typeof Texture),
				skinIsTexture: skin instanceof Texture,
			}
		})

		expect(result).toEqual({ baseIsTexture: true, baseIsSkin: false, skinIsTexture: true })
	})

	it('maps a single frame of an animated base-class texture onto a cube face', async () => {
		await newProject(FORMAT_ID)
		const frameUV = await blockbench.evaluate(async () => {
			const canvas = document.createElement('canvas')
			canvas.width = 16
			canvas.height = 64
			// eslint-disable-next-line @typescript-eslint/naming-convention
			const OriginalTexture = Object.getPrototypeOf(Texture) as typeof Texture
			const texture = new OriginalTexture({ name: 'animated.png' })
				.fromDataURL(canvas.toDataURL())
				.add(false)
			await new Promise<void>(resolve => {
				const poll = () => (texture.height === 64 ? resolve() : setTimeout(poll, 20))
				poll()
			})
			const cube = new Cube({ from: [0, 0, 0], to: [16, 16, 16] }).init()
			for (const face of Object.values(cube.faces)) {
				face.texture = texture.uuid
				face.uv = [0, 0, 16, 16]
			}
			Canvas.updateAll()
			const uv = cube.mesh.geometry.attributes.uv.array
			return [uv[1], uv[5]]
		})

		// 4 frames: the first face spans the top quarter of the strip (v 1 -> 0.75), not the whole thing.
		expect(frameUV).toEqual([1, 0.75])
	})
})
