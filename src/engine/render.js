import * as T from 'three/webgpu'
import { pass, mrt, output, normalView, renderOutput, uniform, uv, vec3, vec4, float, mix, smoothstep, length, dot } from 'three/tsl'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { smaa } from 'three/addons/tsl/display/SMAANode.js'
import { fxaa } from 'three/addons/tsl/display/FXAANode.js'
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js'
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js'

// What each graphics preset turns on. Every entry here changes the rendered image.
export const quality = Object.freeze({
  Low: { shadows: 0, shadowMap: 1024, ao: 0, bloom: false, aa: 'fxaa', shadowRange: 0 },
  Medium: { shadows: 2, shadowMap: 1024, ao: 0.5, bloom: false, aa: 'fxaa', shadowRange: 140 },
  High: { shadows: 3, shadowMap: 2048, ao: 0.5, bloom: true, aa: 'fxaa', shadowRange: 150 },
  Ultra: { shadows: 3, shadowMap: 2048, ao: 0.5, bloom: true, aa: 'fxaa', shadowRange: 180, denoise: true }
})

/**
 * Frame pipeline: scene pass → ambient occlusion → bloom → filmic tone mapping →
 * grade and vignette → anti-aliasing. Sunlight uses cascaded shadow maps so
 * shadows stay sharp near the car and still reach distant trees.
 */
export function createRenderPipeline(renderer, scene, camera, sun) {
  const pipeline = new T.RenderPipeline(renderer)
  pipeline.outputColorTransform = false
  const exposure = uniform(1)
  let disposables = [], csm = null, current = null, lastFov = camera.fov

  function buildShadows(q) {
    if (csm) { csm.dispose(); csm = null; sun.shadow.shadowNode = null }
    renderer.shadowMap.enabled = q.shadows > 0
    sun.castShadow = q.shadows > 0
    if (!q.shadows) return
    sun.shadow.mapSize.set(q.shadowMap, q.shadowMap)
    sun.shadow.bias = -0.0002
    sun.shadow.normalBias = 0.04
    sun.shadow.map?.dispose(); sun.shadow.map = null
    csm = new CSMShadowNode(sun, { cascades: q.shadows, maxFar: q.shadowRange, mode: 'practical', lightMargin: 120 })
    csm.fade = true
    sun.shadow.shadowNode = csm
  }

  function build(q) {
    for (const d of disposables) d.dispose?.()
    disposables = []
    const scenePass = pass(scene, camera)
    disposables.push(scenePass)
    let color = scenePass.getTextureNode('output')
    if (q.ao) {
      scenePass.setMRT(mrt({ output, normal: normalView }))
      const occlusion = ao(scenePass.getTextureNode('depth'), scenePass.getTextureNode('normal'), camera)
      occlusion.resolutionScale = q.ao
      occlusion.radius.value = 0.6
      occlusion.thickness.value = 1.2
      // Denoising removes AO grain on the car paint but costs a full-screen pass; Ultra only.
      const clean = q.denoise ? denoise(occlusion.getTextureNode(), scenePass.getTextureNode('depth'), scenePass.getTextureNode('normal'), camera) : occlusion.getTextureNode()
      disposables.push(occlusion)
      if (q.denoise) disposables.push(clean)
      color = vec4(color.rgb.mul(mix(float(1), clean.r, q.denoise ? 0.7 : 0.55)), color.a)
    }
    if (q.bloom) {
      const glow = bloom(color, 0.12, 0.35, 0.92)
      disposables.push(glow)
      color = color.add(glow)
    }
    color = vec4(color.rgb.mul(exposure), color.a)
    // Tone map and convert to the display colour space, then grade in display space.
    let graded = renderOutput(color)
    const luma = dot(graded.rgb, vec3(0.2126, 0.7152, 0.0722))
    const saturated = mix(vec3(luma), graded.rgb, 1.12)
    const contrast = saturated.sub(0.5).mul(1.05).add(0.5)
    const vignette = mix(float(1), float(0.8), smoothstep(0.4, 1.05, length(uv().sub(0.5)).mul(1.35)))
    graded = vec4(contrast.mul(vignette), graded.a)
    const aa = q.aa === 'smaa' ? smaa(graded) : fxaa(graded)
    disposables.push(aa)
    pipeline.outputNode = aa
    pipeline.needsUpdate = true
  }

  return {
    configure(preset) {
      const q = quality[preset] || quality.Medium
      if (q === current) return
      current = q
      buildShadows(q)
      build(q)
    },
    get shadowRange() { return current?.shadowRange || 0 },
    set exposure(v) { exposure.value = v },
    render() {
      // Cascades follow the camera frustum, which widens with speed.
      if (csm && Math.abs(camera.fov - lastFov) > 0.5 && csm.mainFrustum) { csm.updateFrustums(); lastFov = camera.fov }
      pipeline.render()
    },
    dispose() {
      for (const d of disposables) d.dispose?.()
      csm?.dispose()
      pipeline.dispose()
    }
  }
}
