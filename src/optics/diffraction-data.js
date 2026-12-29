import { DataUtils } from 'three/webgpu'
import table from './diffraction-tables.json' with { type: 'json' }

export const GAP_STEPS=64, EDGE_STEPS=128, DIFFRACTION_ROW=772, BEAM_CUT_MM=.02

// Little-endian RGBA16F. [0..63,772..835] stores the two distances to
// opposing walls; [64..191,772] an edge; [64..191,773] a uniform slit.
// A caller may also request decoded floats for independent validation.
export function writeDiffractionAtlas(data,width=2048){
  const raw=atob(table.rgba),count=GAP_STEPS**2+2*EDGE_STEPS
  if(table.version!==1||table.gap!==GAP_STEPS||table.edge!==EDGE_STEPS||
    raw.length!==count*8)throw new Error('Invalid aperture and ply-edge data')
  if(width<GAP_STEPS+EDGE_STEPS||data.length<(DIFFRACTION_ROW+GAP_STEPS)*width*4)
    throw new RangeError('Atlas cannot fit diffraction table')
  const encode=data instanceof Uint16Array?v=>v:DataUtils.fromHalfFloat
  for(let i=0;i<count;i++){
    const j=i-GAP_STEPS**2
    const x=j<0?i%GAP_STEPS:GAP_STEPS+j%EDGE_STEPS
    const y=DIFFRACTION_ROW+Math.floor(j<0?i/GAP_STEPS:j/EDGE_STEPS)
    for(let c=0;c<4;c++){
      const p=i*8+c*2
      data[4*(x+y*width)+c]=encode(raw.charCodeAt(p)|(raw.charCodeAt(p+1)<<8))
    }
  }
}
