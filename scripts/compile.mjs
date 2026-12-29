import { updraftSpeed } from '../src/wind-profile.js'
import { register } from './registration.mjs'
import { updraft } from './updraft.mjs'
import { steer } from './envelope.mjs'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'
import { attract } from './air-poses.mjs'
import { travel } from './travel.mjs'
import asc from 'assemblyscript/asc'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

// Compile the pressure solver for Node. Only the sampled control mesh and
// the much smaller playback, interaction and lighting kernels reach the site.
async function compile(file, poses) {
  let output
  const {error, stderr} = await asc.main([
    file, '--outFile', 'bundle.wasm', '--enable', 'simd', '--optimize','--runtime','stub','--exportRuntime'
  ], {
    readFile(name, baseDir) {
      const path=name.replaceAll('\\','/')
      if (path === 'assembly/dimensions.ts') {
        return 'export const LENGTH:f64='+LENGTH+', WIDTH:f64='+WIDTH
      }
      if (path === 'assembly/poses.ts') {
        const lift=travel(poses,+frames)
        const wind=Array.from({length:+frames},(_,i)=>updraftSpeed(15*i/frames))
        return 'export const stored=memory.data<i16>([' + poses.join(',') + '])\n'
             + 'export const lift=memory.data<f32>([' + lift.join(',') + '])\n'
             + 'export const breeze=memory.data<f32>([' + wind.join(',') + '])'
      }
      return readFile(resolve(baseDir, name),'utf8').catch(() => null)
    },
    writeFile(name, contents) { output = contents }
  })
  if (error) throw Error(stderr.toString())
  return output
}

let frames
async function choreography() {
  const solver = await compile('assembly/choreography.ts')
  const folder = 'node_modules/.cache/pashmina'
  await mkdir(folder, {recursive:true})
  // Only cache the expensive constrained fit. Rigid registration, the lift
  // track and all playback kernels are regenerated on every compile.
  const key = createHash('sha256').update(solver)
    .update(await readFile(new URL(import.meta.url)))
    .update(await readFile(new URL('./air-poses.mjs',import.meta.url)))
    .update(await readFile(new URL('./envelope.mjs',import.meta.url)))
    .update(await readFile(new URL('./updraft.mjs',import.meta.url)))
    .update(await readFile(new URL('../src/wind-profile.js',import.meta.url)))
    .update(await readFile(new URL('./travel.mjs',import.meta.url)))
    .update(await readFile(new URL('../materials/cashmere/dimensions.js',import.meta.url)))
    .update(await readFile(new URL('../docs/air-fountain.csv',import.meta.url))).digest('hex')
  const file = folder+'/'+key+'.bin'
  const {instance:{exports:cloth}} = await WebAssembly.instantiate(solver, {
    env:{abort(){throw Error('Drape solver aborted')}}
  })
  frames=+cloth.frames
  const count=(+cloth.cols+1)*(+cloth.rows+1)*+cloth.frames*3
  const cached=await readFile(file).catch(() => null)
  if (cached?.length===count*2) return new Int16Array(cached.buffer,cached.byteOffset,count)

  console.time('Fitting 15 s of drape')
  attract(cloth,.22)
  const data=new Float32Array(cloth.memory.buffer,cloth.initialise(),count)
  // Introduce the air currents gradually so folds form on the correct side.
  // Arguments: steps, stretch, shear, bending, inertia, momentum, extra
  // stiffness past the soft strain limit. Polish the final geometry last.
  cloth.optimise(65,40,27,1.9,14,.90,0)
  for (const power of [.45,.63,.79,.91,1]){
    attract(cloth,power)
    cloth.optimise(170,115,87,3.6,24,.944,0)
  }
  updraft(cloth,data)
  cloth.optimise(156,145,100,4,30,.944,0)
  for (const amount of [.64,.56,.53,.48,.45,.41]){
    steer(cloth,data,amount)
    cloth.optimise(114,205,143,5,32,.945,0)
  }
  cloth.optimise(165,560,401,7,42,.959,0)
  steer(cloth,data,.64)
  cloth.optimise(275,635,452,8,49,.962,0)
  cloth.optimise(593,3100,2180,20,180,.982,1.25)
  cloth.optimise(980,12200,9300,39,340,.989,3.3)
  cloth.optimise(1900,28300,23500,70,800,.994,8.7)
  if (!data.every(x=>Number.isFinite(x)&&Math.abs(x)<5.33)) throw Error('Unstable choreography')
  const stride=count/frames
  for(let k=0;k<count;k+=stride)for(let axis=0;axis<3;axis++){
    let mean=0
    for(let j=k+axis;j<k+stride;j+=3)mean+=data[j]
    mean*=3/stride
    for(let j=k+axis;j<k+stride;j+=3)data[j]-=mean
  }
  const poses=Int16Array.from(data,p=>Math.round(p*6144))
  await writeFile(file,new Uint8Array(poses.buffer))
  console.timeEnd('Fitting 15 s of drape')
  return poses
}

const cage=await choreography()
const wasm=await compile('assembly/wind.ts',register(cage,frames))
await mkdir('public',{recursive:true})
await writeFile('public/wind.wasm',wasm)
