// node tests/clearance.mjs --wasm public/wind.wasm --mesh both --frames 180
// Add --shell to include both offset skins and the curved binding.
import { BufferAttribute, Mesh, PlaneGeometry } from 'three/webgpu'
import { loftMap } from '../materials/cashmere/loft.js'
import { clothShell } from '../src/shell.js'
// For a closer look: --mesh mobile --start 3 --end 5 --frames 120
import { pressurePath } from './air-path.mjs'
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'

const meshes = { mobile: [144, 72], desktop: [216, 104] }

// Each leaf covers exactly one PlaneGeometry cell. Split in material space
// once, then refit world-space bounds and visit only overlapping subtrees.
function hierarchy(stride, x, y, w, h) {
  const node = { size: w*h, a: 3*x + stride*y, b: 0, c: 0, d: 0, left: null, right: null,
    x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0 }
  if (w > h) {
    const m = w >> 1
    node.left = hierarchy(stride, x, y, m, h)
    node.right = hierarchy(stride, x+m, y, w-m, h)
  } else if (h > 1) {
    const m = h >> 1
    node.left = hierarchy(stride, x, y, w, m)
    node.right = hierarchy(stride, x, y+m, w, h-m)
  }
  return node
}

// Store the four addresses once so the detector can also scan strips
// whose vertices wrap around the corners of a closed mesh.
function quads(w,h,offset=0,rim=null){
  const stride=(w+1)*3,tree=hierarchy(stride,0,0,w,h)
  function prepare(node){
    if(node.left){prepare(node.left);prepare(node.right);return}
    if(rim){
      const k=6*(Math.floor(node.a/stride)*w+node.a%stride/3)
      node.a=3*rim[k];node.b=3*rim[k+1]
      node.c=3*rim[k+2];node.d=3*rim[k+5]
    }else{
      node.a+=offset
      node.b=node.a+3;node.c=node.a+stride;node.d=node.c+3
    }
  }
  prepare(tree)
  return tree
}
function join(left,right){
  return {...left,left,right,size:left.size+right.size}
}

// Traverse the actual triangles of the additional selvedge rows and
// their transition fans. Reuse the grid detector for the interior, and
// never infer a straight chord where the renderer uses a curved edge.
function refinedFace(shell,nx,ny,offset){
  const stride=(nx+1)*3
  const indices=shell.surface.index.array
  let root=quads(nx,ny-4,2*stride+offset)
  const count=indices.length-6*nx*(ny-4)
  for(const start of [0,indices.length-count/2]){
    const tree=hierarchy((count/6+1)*3,0,0,count/6,1)
    function fill(node){
      if(node.left){fill(node.left);fill(node.right);return}
      const k=start+node.a
      node.a=3*indices[k]+offset
      node.b=3*indices[k+1]+offset
      node.c=3*indices[k+2]+offset
      node.d=node.c // This leaf has a single triangle
    }
    fill(tree)
    root=join(root,tree)
  }
  return root
}

function detector(nx, ny, p, shell) {
  const stride=(nx+1)*3, face=quads(nx,ny)
  const root=shell?.fine?join(join(refinedFace(shell,nx,ny,0),refinedFace(shell,nx,ny,3*shell.count)),
    quads(shell.fine.rim.length,shell.steps,0,shell.mesh.geometry.index.array.subarray(shell.surface.index.count*2))):
    shell?join(join(face,quads(nx,ny,3*shell.count)),
    quads(2*(nx+ny),4,0,shell.mesh.geometry.index.array.subarray(nx*ny*12))):face
  const first = new Float64Array(6), second = new Float64Array(6)
  let crossings

  // Intersect triangle DEF with the plane of ABC. Only a cut through the
  // interior counts. Store both ends of its segment in a reusable buffer.
  function slice(a, b, c, d, e, f, out) {
    const x = p[a], y = p[a+1], z = p[a+2]
    const ux = p[b]-x, uy = p[b+1]-y, uz = p[b+2]-z
    const vx = p[c]-x, vy = p[c+1]-y, vz = p[c+2]-z
    const X = uy*vz-uz*vy, Y = uz*vx-ux*vz, Z = ux*vy-uy*vx
    const D = X*(p[d]-x) + Y*(p[d+1]-y) + Z*(p[d+2]-z)
    const E = X*(p[e]-x) + Y*(p[e+1]-y) + Z*(p[e+2]-z)
    const F = X*(p[f]-x) + Y*(p[f+1]-y) + Z*(p[f+2]-z)
    const eps = 1e-10 * (Math.abs(X) + Math.abs(Y) + Math.abs(Z))
    if (Math.min(D,E,F) >= -eps || Math.max(D,E,F) <= eps) return false
    // Choose the vertex on its own side of the plane. A zero distance
    // gives one endpoint exactly at a vertex.
    if (E*F >= 0) segment(out, d,e,f, D,E,F)
    else if (D*F >= 0) segment(out, e,d,f, E,D,F)
    else segment(out, f,d,e, F,D,E)
    return true
  }

  function segment(out, i, j, k, di, dj, dk) {
    const u = di / (di-dj), v = di / (di-dk)
    for (let q = 0; q < 3; q++) {
      out[q] = p[i+q] + u*(p[j+q]-p[i+q])
      out[q+3] = p[i+q] + v*(p[k+q]-p[i+q])
    }
  }

  function centroid(a, b, c) {
    if(shell){
      const uv=shell.mesh.geometry.attributes.uv
      const at=attr=>((uv[attr](a/3)+uv[attr](b/3)+uv[attr](c/3))/3).toFixed(4)
      return '('+at('getX')+','+at('getY')+')'
    }
    const u = (a%stride + b%stride + c%stride) / (9*nx)
    const v = (Math.floor(a/stride) + Math.floor(b/stride) + Math.floor(c/stride)) / (3*ny)
    return `(${u.toFixed(4)},${v.toFixed(4)})`
  }

  function triangles(a, b, c, d, e, f) {
    // Skip only incident triangles, including across a cell diagonal.
    if (a===d || a===e || a===f || b===d || b===e || b===f || c===d || c===e || c===f) return
    if (!slice(a,b,c,d,e,f,first) || !slice(d,e,f,a,b,c,second)) return
    // Both segments lie on the same line. Compare on its longest axis.
    let axis = 0
    for (let i = 1; i < 3; i++) {
      if (Math.abs(first[i]-first[i+3]) > Math.abs(first[axis]-first[axis+3])) axis = i
    }
    const l = first[axis], r = first[axis+3], s = second[axis], t = second[axis+3]
    if (Math.min(Math.max(l,r), Math.max(s,t)) - Math.max(Math.min(l,r), Math.min(s,t)) <= 1e-10) return
    crossings.push([a,b,c,d,e,f])
  }

  function compare(q, r) {
    if (q.x1 < r.x0 || r.x1 < q.x0 || q.y1 < r.y0 || r.y1 < q.y0 || q.z1 < r.z0 || r.z1 < q.z0) return
    if (q.size > 1 && q.size >= r.size) {
      compare(q.left, r)
      compare(q.right, r)
    } else if (r.size > 1) {
      compare(q, r.left)
      compare(q, r.right)
    } else {
      const {a,b,c,d}=q
      const {a:e,b:f,c:g,d:h}=r
      triangles(a,b,c, e,f,g)
      if(h!==g)triangles(a,b,c, h,g,f)
      if(d!==c)triangles(d,c,b, e,f,g)
      if(h!==g&&d!==c)triangles(d,c,b, h,g,f)
    }
  }

  function refit(node) {
    const l = node.left, r = node.right
    if (l) {
      refit(l)
      refit(r)
      node.x0 = Math.min(l.x0,r.x0)
      node.x1 = Math.max(l.x1,r.x1)
      node.y0 = Math.min(l.y0,r.y0)
      node.y1 = Math.max(l.y1,r.y1)
      node.z0 = Math.min(l.z0,r.z0)
      node.z1 = Math.max(l.z1,r.z1)
      compare(l, r) // each cell pair has one lowest common ancestor
    } else {
      const {a,b,c,d}=node
      node.x0 = Math.min(p[a],p[b],p[c],p[d])
      node.x1 = Math.max(p[a],p[b],p[c],p[d])
      node.y0 = Math.min(p[a+1],p[b+1],p[c+1],p[d+1])
      node.y1 = Math.max(p[a+1],p[b+1],p[c+1],p[d+1])
      node.z0 = Math.min(p[a+2],p[b+2],p[c+2],p[d+2])
      node.z1 = Math.max(p[a+2],p[b+2],p[c+2],p[d+2])
    }
  }

  return () => {
    crossings = []
    refit(root)
    // Include both ends and the middle of the traversal. Adjacent hits
    // frequently describe the same fold in consecutive triangles.
    const pairs = crossings.length
    const examples = pairs <= 3 ? crossings : [crossings[0], crossings[pairs >> 1], crossings.at(-1)]
    const samples = examples.map(([a,b,c,d,e,f]) => centroid(a,b,c) + ' / ' + centroid(d,e,f))
    return { pairs, samples }
  }
}

function scan(wasm, name, frames, start, end, brush, outer, refined) {
  const clock = performance.now()
  const [nx, ny] = meshes[name], count = (nx+1)*(ny+1)*3
  const ptr = wasm.__new(count*4, 1)
  const normal=outer?wasm.__new(count*4,1):0
  const p = new Float32Array(wasm.memory.buffer, ptr, count)
  let shell
  if(outer){
    const g=new PlaneGeometry(1,1,nx,ny)
    g.setAttribute('position',new BufferAttribute(p,3))
    g.setAttribute('normal',new BufferAttribute(new Float32Array(wasm.memory.buffer,normal,count),3))
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++)g.attributes.uv.setY(j*(nx+1)+i,j/ny)
    const idx=g.index.array
    for(let k=0;k<idx.length;k+=3)[idx[k+1],idx[k+2]]=[idx[k+2],idx[k+1]]
    shell=clothShell(new Mesh(g),nx,ny,loftMap(null,name==='mobile'),refined)
  }
  const check = detector(nx, ny, shell?.position??p,shell)
  const touch=brush?pressurePath(nx,ny,p):null
  const intervals = []
  let crossed = 0, current
  for (let i = 0; i < frames; i++) {
    const time = start + (end-start)*i/frames
    p.fill(NaN)
    wasm.shape(ptr, nx, ny, time, 0, 0)
    touch?.(time,(end-start)/frames)
    for (let k = 0; k < count; k++) {
      if (!Number.isFinite(p[k])) throw Error(`${name} invalid coordinate ${k} at t=${time}`)
    }
    if(shell){ wasm.normals(ptr,normal,nx,ny); shell.extrude() }
    const hit = check()
    if (!hit.pairs) {
      current = null
      continue
    }
    crossed++
    if (!current) {
      current = { start: time, peak: 0 }
      intervals.push(current)
    }
    current.last = time
    if (hit.pairs > current.peak) {
      current.peak = hit.pairs
      current.time = time
      current.samples = hit.samples
    }
  }
  const seconds = ((performance.now()-clock)/1000).toFixed(2)
  console.log(`${refined?'refined shell ':outer?'shell ':''}${name} ${nx}×${ny} [${start}, ${end}) s — ${crossed}/${frames} poses crossing (${seconds} s)`)
  for (const s of intervals) {
    console.log(`  ${s.start.toFixed(4)}–${s.last.toFixed(4)} s, peak ${s.peak} triangle pairs at ${s.time.toFixed(4)} s, centroid UV ${s.samples.join(' | ')}`)
  }
  if (crossed) process.exitCode = 1
}

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    wasm: { type: 'string' }, mesh: { type: 'string', default: 'both' },
    frames: { type: 'string', default: '180' }, start: { type: 'string', default: '0' },
    end: { type: 'string', default: '15' }, brush: { type: 'boolean' }, shell: { type: 'boolean' }, fine:{ type:'boolean' }
  } })
  if (positionals.length > 1 || (positionals.length && values.wasm)) throw Error('Supply just one WASM path')
  const binary = values.wasm ?? positionals[0] ?? new URL('../public/wind.wasm', import.meta.url)
  const frames = Number(values.frames), start = Number(values.start), end = Number(values.end)
  if (!Number.isSafeInteger(frames) || frames < 1) throw Error('--frames must be a positive integer')
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) throw Error('Expected finite --start < --end')
  if (values.mesh !== 'both' && !Object.hasOwn(meshes, values.mesh)) throw Error('--mesh must be mobile, desktop or both')
  const { instance: { exports: wasm } } = await WebAssembly.instantiate(
    await readFile(binary), { env: { abort() { throw Error('Wind simulation aborted') } } })
  const names = values.mesh === 'both' ? Object.keys(meshes) : [values.mesh]
  for (const name of names) scan(wasm, name, frames, start, end, values.brush, values.shell||values.fine,values.fine)
} catch (error) {
  console.error(error.message)
  process.exitCode = 2
}
