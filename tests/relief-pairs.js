// One intervention per take. The shot, focus, dye, clock, core weave and
// display pipeline stay fixed. The picture comparison uses display RGB;
// trace mode continues to read radiance from the linear attachment.
const take=(title,lead,view,mm,dye,t,A,B,key,gain=8)=>({
  // Snap preset seconds to a frame that the transport can revisit.
  title,lead,view,mm,dye,t:Math.round(t*60)/60,A,B,gain,qa:key==='coat'?'coat=statistical':key+'=0',qb:'',key
})
export const reliefPairs=[
  take('受力起褶','看主折弯旁边短而浅的褶脊。两边共用同一台相机，右边让受压区域的网格隆起，纱线绷紧时会回落。',
    'blue',null,0,7.6,'基础飘动','加入受力细褶','wrinkles'),
  take('法线的平滑程度','两侧的布面形状完全相同。左侧全幅保留 34% 的原始法线，右侧在主体保留 58%，向卷边逐渐过渡到 34%。',
    'blue',null,0,28,'全幅均匀平滑','主体保留更多起伏','slopeRetention',16),
  take('褶间的折痕','更短的折痕随经向、纬向和两个斜向的局部收缩改变。这里单看它们对受光面的影响，轮廓固定。',
    'hero',null,0,7.6,'网格褶皱','加入短折痕','creases'),
  take('绒束的高低','看后层布面上斜光扫过的地方。右边让绒束的高低改变受光朝向，播放时观察纹理如何随折叠显隐。',
    'fly',99,0,0,'忽略高度差','绒束高度梯度','heightBump',32),
  take('纱线的弧面','光沿着每一股纱的弧面转过去。两边保留相同的经纬交织、厚度和视差。',
    'edge',34,0,5.76,'平面纱线法线','纱线弧面法线','yarnNormal',64),
  take('纱线的视差','斜看卷边，比较纱冠对后侧纱线的遮挡和投影。两边都保留弧面法线。',
    'fly',15,2,9.17,'平面取样','高度追踪与自遮蔽','pom',8),
  take('细绒的方向','观察顺毛与逆毛处的明暗。这里只切换细绒法线贴图，保留绒束起伏和纱线形状。',
    'fly',15,0,0,'关闭细绒法线','顺毛与逆毛','normalMap',64),
  take('毛尖下的绒层','纱线上方还有一层弯曲的细绒。右边根据毛流覆盖和蓬松高度的变化，重新计算微小坡度。',
    'fly',15,0,28,'忽略绒层微坡','绒层微法线','strandSlope',16),
  take('绒间的阴影','看稀疏与密实的绒束交界。两边沿用相同的纤维颜色，只改变小凹处接收到的光。',
    'fly',15,0,0,'无局部阴影','绒间遮蔽','lockShadow',32),
  take('轮廓上的毛羽','沿亮边看伸出轮廓的细毛。显式毛羽占据的面积会从连续绒层中扣除，避免重复增亮。',
    'fly',15,2,0,'连续绒层','绒层与独立毛羽','coat',8),
  take('褶皱的遮挡','看两道折叠相遇时后窗的光如何减弱。只开关布面接收的窗侧投影，保留环境遮蔽。',
    'blue',null,0,15.83,'忽略窗侧遮挡','接收叠层投影','shadows',8),
  take('逆光穿过纱线','原绒白进入窗光。左边关掉从后窗进入纱线再透出的分量，保留前方照明、孔隙直通和绒毛。',
    'hero',null,0,5.77,'关闭后窗散射透光','保留透光','rearTransmission',4),
  take('空气里的光','沿披肩外的光束看空气散射和移动的影子。布面的直接受光保持不变。',
    'hero',null,0,4.2,'无空气散射','空气散射','atmosphere',8),
  take('卷边上的短绒','从边缘往花纹方向看。顺着布面生长的短绒分成细小的束，稀疏处仍能看见下面的织纹。',
    'fly',99,0,0,'原有绒面','加入短绒','surfacePile',4),
  take('逆光中的短绒','看披肩中央透光的地方。光线掠过时，细绒的明暗跟着褶皱一起变。两侧使用相同的相机和曝光。',
    'hero',null,0,5.77,'原有绒面','加入短绒','surfacePile',4),
  {...take('逆光里的毛尖','播放后看右边的亮弧。镜头、披肩和长毛都停在同一刻，只有短绒被风托起，随后伏下。拖动分隔线可以看同一簇毛尖。',
    'fly',15,0,19.25,'短绒静止','短绒随风','tuftWind',8),freeze:19.25,tuftsOnly:true},
  {...take('卷边的绒簇','跟着卷边看。左侧保留上一版的绒面，右侧增加成簇的短毛，绒尖随气流转向。',
    'fly',99,0,19.25,'原有绒面','随风起伏','tuftWind',8),qa:'tuftWind=0&pileTips=0'},
  take('肩头留下的折痕','看花边右侧的暗谷。网格和光线相同，右侧只在受压时留下少量渐浅的折痕。',
    'blue',null,0,28,'密集浅褶','疏落折痕','softCreases',8),
  take('展开时的折痕','花枝下方原本成排的压纹淡去了。披肩被托起后，留下的几道浅痕也随张力舒展开来。',
    'hero',null,0,5.77,'密集浅褶','疏落折痕','softCreases',8),
  {...take('暮色入窗','先看正中的薄层，再看它下方叠在一起的布。播放后同一束窗光渐渐穿过单层，折回来的暗面仍有细节。',
    'hero',null,0,5.77,'原日光','暮窗侧逆光','lighting',1),qa:'lighting=daylight'},
  {...take('绒尖迎光','同一处卷边，只有短绒随风起伏。留意深色背景上弯曲的毛尖，以及亮边下方细细的织纹。',
    'fly',15,0,19.25,'原日光','暮窗侧逆光','lighting',1),qa:'lighting=daylight',freeze:19.25,tuftsOnly:true},
  {...take('浅痕的疏密','花边右侧受压时，几道浅折痕逐渐显出来。两边共用暮窗光，数字是整张织样的主痕数量。',
    'blue',null,0,28,'上一版 · 272 条','保留四成 · 552 条','folds',16),qa:'folds=sparse'},
  {...take('沿着褶脊','从低处望向折返的披肩，看光线沿着右上方的卷边滑过。褶底只接到少量暖色反光。',
    'red',null,0,0,'原日光','暮窗侧逆光','lighting',1),qa:'lighting=daylight'},
  {...take('藏青与暖光','跟着卷边观察，暖光只落在迎光的细绒上，藏青底色留在暗部。两边沿用相同的染色。',
    'fly',99,2,19.25,'原日光','暮窗侧逆光','lighting',1),qa:'lighting=daylight'},
  {...take('光随褶动','让披肩从卷起到展开。看卷边下方漏出的光，和右上方随之收窄的亮面。两边的布料和镜头完全相同。',
    'hero',null,0,4,'原暮窗','随褶遮光','surround',1),qa:'surround=previous'},
  {...take('挡住后窗','布面光照保持一致。左边的空气和反光板始终能见到后窗。右边有布料遮挡，褶皱打开时光才重新落到下方。',
    'hero',null,0,9,'环境无遮挡','两层遮挡','surround',4),qa:'surround=open'},
  {...take('再过一层','左边只算第一层布对环境的遮挡。右边再算一层。变化很轻，可打开屏幕差值看光从哪里透出。',
    'hero',null,0,5,'首层遮挡','两层遮挡','surround',32),qa:'surround=single'}
]
export function reliefSettings(pair,p){
  if(!pair||['coat','lighting','folds','surround'].includes(pair.key))return {}
  return {[pair.key]:p.get(pair.key)!=='0'}
}

// Read the two presented canvases in their render task, before either
// swap chain discards the current texture. Only used for the proof view.
export function displayDelta(){
  const copy=document.createElement('canvas')
  const read=copy.getContext('2d',{willReadFrequently:true})
  return (rooms,ctx,gain)=>{
    const {width:w,height:h}=rooms[0].renderer.domElement
    if(copy.width!==w||copy.height!==h){copy.width=w;copy.height=h}
    const [a,b]=rooms.map(s=>{
      read.drawImage(s.renderer.domElement,0,0)
      return read.getImageData(0,0,w,h)
    })
    const p=a.data,q=b.data
    let total=0,peak=0,count=0
    for(let i=0;i<p.length;i+=4){
      let local=0
      for(let j=i;j<i+3;j++){
        const v=Math.abs(p[j]-q[j])
        total+=v
        local=Math.max(local,v)
        p[j]=v*gain
      }
      p[i+3]=255
      peak=Math.max(peak,local)
      if(local>=3)count++
    }
    ctx.putImageData(a,0,0)
    return {mean:total/(3*w*h),peak,area:count/(w*h)}
  }
}
