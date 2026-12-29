import assert from 'node:assert/strict'
import { readTextureRecord as read, writeTextureRecord as write } from '../src/texture-cache-store.js'

// Inject only the IDB events used here. Commit staged clones separately
// so resolving a put before transaction completion fails the quota test.
const rows=new Map()
let fault,created=false,closed=0,aborted=0,late
const db={
  close(){closed++},
  createObjectStore(name,{keyPath}){
    assert.equal(name,'presets')
    assert.equal(keyPath,'slot')
    created=true
    return {createIndex:(name,path)=>assert.deepEqual([name,path],['version',['slot','key']])}
  },
  transaction(name,mode){
    assert.equal(name,'presets')
    let pending
    const store={
      put(row){
        assert.equal(mode,'readwrite')
        pending=structuredClone(row)
        return {}
      },
      index(name){
        assert.equal(name,'version')
        assert.equal(mode,'readonly')
        return {get([slot,key]){
          const row=rows.get(slot)
          return {result:row?.key===key?structuredClone(row):undefined}
        }}
      }
    }
    const tx={objectStore:()=>store,abort(){aborted++}}
    queueMicrotask(()=>{
      if(fault==='stall')return
      if(fault==='quota'){
        tx.error=new DOMException('','QuotaExceededError')
        return tx.onabort()
      }
      if(fault==='request')return tx.onerror({target:{error:new DOMException('','DataError')}})
      if(pending)rows.set(pending.slot,pending)
      tx.oncomplete?.() // A synchronous DataCloneError leaves no request.
    })
    return tx
  }
}
const scope={indexedDB:{open(name,version){
  assert.equal(name,'pashmina-derived-textures')
  assert.equal(version,1)
  const req={result:db}
  queueMicrotask(()=>{
    if(fault==='blocked')return req.onblocked()
    if(fault==='late'){late=req;return}
    if(!created)req.onupgradeneeded()
    req.onsuccess()
  })
  return req
}}}
const options={scope,openTimeout:20,timeout:20}
const get=key=>read('desktop',key,options)
const put=(key,value)=>write('desktop',key,value,options)
const payload={pixels:new Uint8Array([1,5,9]),levels:[new Float32Array([.25,.5])]}
for(const scope of [{},{get indexedDB(){throw new DOMException('','SecurityError')}}]){
  assert.deepEqual(await read('desktop','a',{scope}),{status:'unavailable'})
  assert.deepEqual(await write('desktop','a',payload,{scope}),{status:'unavailable'})
}
assert.deepEqual(await get('a'),{status:'miss'})
assert.deepEqual(await put('a',payload),{status:'stored'})
assert.deepEqual(await write('mobile','a',payload,options),{status:'stored'})
const hit=await get('a')
assert.deepEqual(hit,{status:'hit',value:payload})
hit.value.pixels.fill(0)
assert.deepEqual(await get('a'),{status:'hit',value:payload})
assert.deepEqual(await get('b'),{status:'miss'})
assert.deepEqual(await put('b',{invalid(){}}),{status:'error'})
for(const [cause,status] of [['quota','quota'],['stall','timeout'],['blocked','unavailable']]){
  fault=cause
  assert.deepEqual(await put('b',payload),{status})
  fault=null
  assert.deepEqual(await get('a'),{status:'hit',value:payload})
}
assert.equal(aborted,1)
assert.deepEqual(await put('b',payload),{status:'stored'})
assert.deepEqual(await get('a'),{status:'miss'})
assert.deepEqual(await get('b'),{status:'hit',value:payload})
assert.deepEqual(await read('mobile','a',options),{status:'hit',value:payload})
assert.equal(rows.size,2)
for(const value of [undefined,null,'bad',[],payload.pixels]){
  rows.set('desktop',{slot:'desktop',key:'b',value})
  assert.deepEqual(await get('b'),{status:'miss'})
}
fault='request'
assert.deepEqual(await get('b'),{status:'error'})
fault='late'
assert.deepEqual(await get('b'),{status:'timeout'})
const before=closed
late.onsuccess()
assert.equal(closed,before+1)
console.log('Texture cache: typed arrays, slot replacement, rollback, corruption and fallback passed')
