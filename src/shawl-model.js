import { loadWovenMotion } from './motion-source.js'
import { LENGTH, WIDTH, MM } from '../materials/cashmere/dimensions.js'
import { loomSize, shawlPattern } from './loom.js'
import { poseAtTime, LOOP_SECONDS } from './timing.js'

// An optional asset for the generic surface, with the film's exact central
// lattice and native poses. shawlDesign supplies the complete art direction.
export async function createShawlModel({compact = false, motion} = {}) {
  const {instance: {exports: api}} = await loadWovenMotion(motion)
  const [nx, ny] = loomSize(compact)
  const vertexCount = (nx+1)*(ny+1)
  const address = api.__new(vertexCount*3*4, 1)
  const {uv, indices} = shawlPattern(nx,ny)
  const positions = new Float32Array(vertexCount*3), grain = new Float32Array(vertexCount*2)
  for (let i=0; i<vertexCount; i++) {
    const u = uv[i*2], v = uv[i*2+1]
    grain[i*2] = u*LENGTH*MM
    grain[i*2+1] = v*WIDTH*MM
    positions[i*3] = (u-.5)*LENGTH*(MM/1000)
    positions[i*3+1] = (v-.5)*WIDTH*(MM/1000)
  }
  function same(a,b) { return a.length === b.length && a.every((x,i)=>x===b[i]) }
  const clips = ['spiral','gust','detail'].map((name,index) => ({
    name, duration: LOOP_SECONDS, loop: true, vertexCount,
    assertMesh(mesh) {
      if (!same(positions,mesh.positions) || !same(indices,mesh.indices))
        throw new RangeError('The clip requires its original loom layout')
    },
    sample(time, rest, out) {
      if (!Number.isFinite(time) || rest.length !== positions.length || out.length !== rest.length || rest.buffer === out.buffer)
        throw new RangeError('Invalid shawl sample')
      api.shape(address, nx, ny, poseAtTime(time), index === 1 ? 1 : 0, index === 2 ? 1 : 0)
      const pose = new Float32Array(api.memory.buffer,address,positions.length)
      for (let i=0; i<out.length; i++) out[i] = pose[i]*(MM/1000)
    }
  }))
  return {mesh: {positions, indices, grain, uv}, clips}
}
