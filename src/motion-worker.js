import { bakeWind } from './bake-wind.js'

let compute
self.onmessage=({data})=>{
  if(data.module){
    compute=bakeWind(data)
    return
  }
  const response=compute(data)
  self.postMessage(response,[response.buffer])
}
