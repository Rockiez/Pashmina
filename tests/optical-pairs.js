// Only the stated component changes. Both rooms receive the same shot,
// projection, time, dye and physical touch. #11 uses a held ray coupon.
const shot=(title,lead,view,mm,dye,t,A,B,qa='',qb='',extra={})=>({
  title,lead,view,mm,dye,t,A,B,qa,qb,...extra
})
export const pairs=[
  shot('藏青卷边','沿同一束绒毛观察。进入逆光时，边缘先亮，后面的褶皱仍压住一层暗色。',
    'fly',15,2,0,'原版','分层织物','optics=legacy'),
  shot('纱线的方向','高光跟着经纬的转向移动。两侧都关闭角度扰动，以便观察反射的宽窄。',
    'fly',15,2,9,'原方向模型','纱股散射','asg=0&wave=0','wave=0'),
  shot('微小的明暗','比较同一纱段转向时的细小变化。切至差值可放大查看，织纹位置应保持稳定。',
    'local',31,0,9.4,'仅织纹起伏','加入角度变化','wave=0'),
  shot('浮绒','沿亮边看真实毛尖。每根毛占用的面积从连续绒光中扣除，以免边缘重复增亮。',
    'fly',15,2,0,'连续绒光','绒光与毛羽','coat=statistical'),
  shot('穿过织孔','斜光通过细孔时略微散开。摄影棚宽窗的差异很小，可切到窄光源织样检验峰形。',
    'fly',15,2,9,'孔隙直通','分配衍射','diffraction=0','diffraction=1',{gap:true}),
  shot('捻合','单股间隙漏过的光可能再次被邻股截住。这里直接使用纱股拟合，单看股间传递。',
    'fly',15,1,9,'单股','多股','transport=direct&wave=0&multi=0','transport=direct&wave=0&multi=1'),
  shot('经纬交错','观察交叉点如何改变反射和透光。同一次相遇只计一次层间回返。',
    'local',31,0,0,'单组纱线','经纬两层','interreflection=0','interreflection=1'),
  shot('正面与背面','本白披肩掠过窗前。比较背面暗褶与薄处的暖色，同时保留原方向模型。',
    'hero',null,0,5.88,'原经验混合','有序分层','optics=legacy','optics=substrate'),
  shot('薄厚','沿交界处看疏密与透光。划过画面会留下短暂的凹痕，指压改变厚度并保留单位面积质量。',
    'local',58,0,9.4,'均匀光学厚度','局部厚度','thickness=0','thickness=1'),
  shot('毛尖受风','布面和镜头保持静止。播放时看逆光里的细弧轻摆，根部仍留在同一处。',
    'fly',15,2,3.3,'静止毛羽','相对气流','wind=0','wind=1',{freeze:0}),
  shot('一束纱的光','相同入射角和截面上，上为独立追踪，下为 GPU 直接拟合。左圆反射，右圆透射。亮度按同一曲线压缩。',
    'disk',null,0,0,'离线几何追踪','实时拟合','','',{angular:true}),
  shot('同一份数据','同样的 1 + 4 个波瓣。比较手动插值与图集过滤，切到差值看半精度采样偏差。',
    'fly',99,2,12.7,'存储缓冲','半精度图集','table=storage','table=texture',{table:true})
]
export const viewNames={fly:'卷边',local:'折返',edge:'侧缘',hero:'顺风',red:'仰望',blue:'近景',wide:'全幅'}
export const dyeNames=['原绒白','茜草红','藏青蓝']
export const decimal=n=>String(n).padStart(2,'0')
export function pairQuery(item,which,extension=''){
  const params=new URLSearchParams('optics=hybrid')
  for(const source of [which?item.qb:item.qa,extension])
    for(const [k,v] of new URLSearchParams(source))params.set(k,v)
  return params
}
