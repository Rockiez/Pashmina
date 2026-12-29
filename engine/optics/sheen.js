import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from 'three/webgpu'
import { dot, texture, vec2 } from 'three/tsl'
import volume from './sheen-volume.json' with { type: 'json' }

// Zeltner, Burley & Chiang, Practical Multiple-Scattering Sheen Using
// Linearly Transformed Cosines (2022). See public/ltc-sheen-LICENSE.txt.
// Our table is the volume fit, rounded to 6 decimals, in NumPy row order:
// row = cosine of view, column = roughness, RGB = inverse A, B, albedo.
export function sheenTable() {
  const rgba = new Uint16Array(32*32*4)
  for(let y=0;y<32;y++)for(let x=0;x<32;x++){
    const i=4*(32*y+x)
    for(let k=0;k<3;k++)rgba[i+k]=DataUtils.toHalfFloat(volume[y][x*3+k])
    rgba[i+3]=DataUtils.toHalfFloat(1)
  }
  const lut=new DataTexture(rgba,32,32,RGBAFormat,HalfFloatType)
  lut.name='LTC sheen · SGGX volume'
  lut.magFilter=lut.minFilter=LinearFilter
  lut.needsUpdate=true
  return lut
}

// Evaluate a cosine-weighted lobe, including its Jacobian. The rest of
// the shader uses diffuse white = 1, hence no common factor of 1/pi here.
// The projected view fades smoothly to zero at normal incidence.
export function fleece(table,n,v,roughness) {
  const nv=dot(n,v).saturate()
  const uv=vec2(roughness,nv).mul(31/32).add(.5/32)
  const coeff=texture(table,uv)
  const a=coeff.x,b=coeff.y
  const projected=v.sub(n.mul(nv))
  const along=projected.div(dot(projected,projected).max(.00001).sqrt())
  function lobe(l){
    const z=dot(n,l).saturate()
    // ||M^-1 L||² expanded using Lx²+Ly²=1-Lz², for unit L.
    const bz=b.mul(z)
    const distance=z.mul(z).add(a.mul(a).mul(z.mul(z).oneMinus()))
      .add(bz.mul(dot(along,l).mul(a).mul(2).add(bz)))
    const d=a.div(distance.max(.02))
    return z.mul(d).mul(d)
  }
  return { albedo:coeff.z,lobe }
}
