// Preserve every binary16 bit, including exact zeros and subnormals.
// New browsers can decode straight into bytes, without a UTF-16 string.
const littleEndian=new Uint8Array(new Uint16Array([1]).buffer)[0]===1
export function halfTable(text){
  if(littleEndian&&Uint8Array.fromBase64){
    const bytes=Uint8Array.fromBase64(text)
    if(bytes.length%2)throw Error('Truncated half-float table')
    return new Uint16Array(bytes.buffer,bytes.byteOffset,bytes.length/2)
  }
  const raw=atob(text)
  if(raw.length%2)throw Error('Truncated half-float table')
  const data=new Uint16Array(raw.length/2)
  for(let i=0;i<data.length;i++)data[i]=raw.charCodeAt(2*i)|(raw.charCodeAt(2*i+1)<<8)
  return data
}
