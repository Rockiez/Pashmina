import { channels } from '../materials/cashmere/optics/config.js'

export function legend(mode){
  const node=document.createElement('aside')
  const {variant,debug,reason}=mode
  node.className='optical-key'
  if(debug){
    const [title,from,to]=channels[debug]
    const rgb=['transmission','reflection','phase'].includes(debug)
    const bw=['coverage','crossing'].includes(debug)
    node.innerHTML='<div>'+title+' · '+variant+'</div><div class="keyscale"><b>'+from+'</b><i></i><b>'+to+'</b></div>'
    if(rgb)node.querySelector('i').style.background='linear-gradient(to right, #000, #fff)'
    if(bw)node.querySelector('i').style.background='linear-gradient(to right, #000, #fff)'
    if(rgb)node.firstElementChild.textContent+=' · RGB'
    if(debug==='phase')node.firstElementChild.textContent='经、纬捻相的正弦 · 蓝通道为经纱编号'
  }
  if(reason)node.append(document.createTextNode(reason))
  if(reason||debug)document.body.append(node)
}
