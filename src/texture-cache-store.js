// One row per preset. Replacing it also replaces its version index entry
// in the same transaction. A stale key never loads the old texture buffers.
const database='pashmina-derived-textures',presets='presets'

export async function readTextureRecord(slot,key,options={}){
  return access(slot,key,false,null,options)
}

export async function writeTextureRecord(slot,key,value,options={}){
  return access(slot,key,true,value,options)
}

function access(slot,key,write,value,{scope=globalThis,openTimeout=180,timeout=write?5000:800}){
  return new Promise(resolve=>{
    let db,tx,done=false
    let timer=setTimeout(expire,openTimeout)
    function finish(status,result){
      if(done)return
      done=true
      clearTimeout(timer)
      db?.close()
      resolve(status==='hit'?{status,value:result}:{status})
    }
    function expire(){
      finish('timeout')
      try{tx?.abort()}catch{} // May have already committed.
    }
    function fail(error){
      const name=error?.name
      if(write&&name==='QuotaExceededError')finish('quota')
      else if(name==='SecurityError'||name==='InvalidStateError'||name==='NotAllowedError')finish('unavailable')
      else finish('error')
    }

    // Accessing the getter itself can throw in a restricted origin.
    let open
    try{
      const idb=scope.indexedDB
      if(!idb)return finish('unavailable')
      open=idb.open(database,1)
    }catch(error){return fail(error)}
    open.onblocked=()=>finish('unavailable')
    open.onerror=()=>fail(open.error)
    open.onupgradeneeded=()=>{
      if(done)return open.transaction.abort()
      try{
        const store=open.result.createObjectStore(presets,{keyPath:'slot'})
        store.createIndex('version',['slot','key'])
      }catch(error){
        open.transaction.abort()
        fail(error)
      }
    }
    open.onsuccess=()=>{
      db=open.result
      if(done)return db.close()
      clearTimeout(timer)
      timer=setTimeout(expire,timeout)
      try{
        tx=db.transaction(presets,write?'readwrite':'readonly')
        tx.onerror=event=>fail(event.target.error)
        tx.onabort=()=>fail(tx.error)
        const store=tx.objectStore(presets)
        const request=write?store.put({slot,key,value}):store.index('version').get([slot,key])
        // A successful put can still be rolled back at commit (e.g. quota).
        tx.oncomplete=()=>{
          if(done)return
          if(write)return finish('stored')
          try{
            const row=request.result
            if(row?.slot!==slot||row.key!==key||!row.value||Object.getPrototypeOf(row.value)!==Object.prototype)
              return finish('miss')
            finish('hit',row.value)
          }catch(error){fail(error)}
        }
      }catch(error){fail(error)}
    }
  })
}
