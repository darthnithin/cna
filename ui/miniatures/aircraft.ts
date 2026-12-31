/** A small library of airframe profiles. Shared structures (a radial power
 * egg, an RAF roundel, the float stays) are sculpted in aircraft coordinates.
 * Positions are illustrative. The recorded designation is never derived here. */
import { broadside, section, sides, tau, type Paint, type Point, type Profile, type Sculpt } from './parts.ts'

type Layout = 'monoplane' | 'biplane' | 'stuka' | 'parasol' | 'twin' | 'trimotor' | 'heavy' | 'boat' | 'floats'
export function aircraftLayout(name:string):Layout {
  const id=name.replace(/-or[12]$/,'')
  if (/^(c-r-|gladiator|sea-gladiator|ro-37|tiger-moth|swordfish|albacore|valentia)/.test(id)) return 'biplane'
  if (/^(ar-196|cant-z-506)/.test(id)) return 'floats'
  if (/^(sunderland|cant-z-501)/.test(id)) return 'boat'
  if (/^ju-87/.test(id)) return 'stuka'
  if (/^(lysander|hs-126)/.test(id)) return 'parasol'
  if (/^(b-17|b-24|fw-200|halifax)/.test(id)) return 'heavy'
  if (/^(s-m-|cant-z-1007|ju-52)/.test(id)) return 'trimotor'
  if (/^(beaufighter|blenheim|anson|beaufort|wellington|bombay|b-25|b-26|a-28|a-30|boston|167-|63-|ba-88|b-r-20|ca-3|bf-110|ju-88|he-111)/.test(id)) return 'twin'
  return 'monoplane'
}
const skin = { pale:0xe4cf9b, sand:0xc79c5e, earth:0x846343, olive:0x636342, dark:0x4a503c,
  sky:0x85a9b2, sea:0x73858a, blue:0x173c65, red:0xab3d2a, ivory:0xf7ecd8, ink:0x252c2e, gold:0xf0b437 }
function frame([x,y,w,h]: number[]):Point[] {
  return Array.from({length:12},(_,i)=>[x,y+h*Math.sin(tau*i/12),w*Math.cos(tau*i/12)])
}

function propeller(m:Sculpt,p:Paint,x:number,y:number,z:number,r:number,count:number,cap:number) {
  const point=(d:number,t:number):Point=>[x,y+Math.sin(t)*r*d,z+Math.cos(t)*r*d]
  for(let i=0;i<count;i++){
    const t=tau*i/count+.243
    const blade=(d:number,w:number,twist:number):Point[]=>{
      const a=point(d,t)
      return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([v,s])=>[
        x+(v*twist*w+.021*s)*r,a[1]-v*w*r*Math.cos(t),a[2]+v*w*r*Math.sin(t),
      ])
    }
    m.loft(p.iron,[blade(.07,.047,.46),blade(.44,.087,.29),blade(.908,.056,.12),blade(1,.025,.07)],
      [p.iron,p.rubber,p.cw?skin.gold:p.iron])
  }
  m.rod(p.shadow,[x-r*.103,y,z],[x+r*.045,y,z],.157*r,12,.157*r)
  m.rod(cap,[x+.042*r,y,z],[x+.205*r,y,z],.169*r,12,.108*r)
  m.rod(cap,[x+.199*r,y,z],[x+.272*r,y,z],.11*r,12,.029*r)
}

/** An inline or radial nacelle with a separate dark intake and spinner. */
function engine(m:Sculpt,p:Paint,z:number,y:number,x:number,r:number,radial:boolean,n:number,body:number,cap:number) {
  const pt=(at:number):Point=>[x+r*at,y,z]
  m.rod(body,pt(-3.38),pt(-1.67),r*.57,12,r)
  m.rod(body,pt(-1.69),pt(-.062),r,12,r*(radial ? 0.97:.69))
  if (radial) {
    m.rod(p.shadow,pt(-.164),pt(.013),r,12,r*.949)
    m.rod(skin.ink,pt(.005),pt(.036),r*.846,12)
    for(let i=0;i<9;i++) {
      const a=i*tau/9
      m.rod(p.steel,[x+.045*r,y,z],[x+.059*r,y+Math.sin(a)*r*.71,z+Math.cos(a)*r*.71],r*.115,5)
    }
  }
  m.rod(p.iron,pt(-.054),pt(.373),r*.195,8)
  propeller(m,p,x+r*.267,y,z,r*2.225,n,cap)
}

/** Top-surface recognition marks conform to the local wing angle. */
function marking(m:Sculpt,p:Paint,c:Point,v:number,k:number) {
  const {blue,red,ivory,ink}=skin
  const [x,y,z]=c
  const at=(u:number,w:number,h:number):Point=>[x+u*k,y+h*k+w*v*k,z+w*k]
  if(p.cw) {
    m.rod(blue,at(0,0,0),at(0,0,.024),k,22)
    m.rod(red,at(0,0,.018),at(0,0,.04),k*.438,16)
  } else if(p.nation==='de') {
    for(const [a,r,h] of [[ivory,.527,.023],[ink,.285,.061]]) {
      m.beam(a,at(-1,0,h),at(1,0,h),r*k,k*.039)
      m.beam(a,at(0,-1,h),at(0,1,h),r*k,k*.039)
    }
  }
}

function tail(m:Sculpt,p:Paint,idx:string,root:number,y:number,split:boolean,r:number,base:number) {
  for(const s of sides) {
    const end=1.45*r
    m.loft(base,[[.019,-.55,.919],[1.141,-.468,.564],[1.415,-.288,.314],[1.485,-.159,.068]].map(([d,back,front])=>
      broadside(s*d*r,[[root+back*r,y],[root+.24*r,y+.084*r],[root+front*r,y],[root-.18*r,y-.058*r]])))
    m.beam(p.shadow,[root-.316*r,y+.048*r,s*.22*r],[root-.186*r,y+.041*r,s*end],.022*r,.026*r)
  }
  for (const z of split?[-1.251*r,1.251*r]:[0]) {
    const a=split ? 0.836:1
    const fin:Profile=[[-.59,-.095],[-.506,.794],[-.358,.991],[-.144,1.043],[.101,.895],[.702,.068]]
    m.loft(base,[-.047,.047].map(d=>broadside(z+d*r,fin.map(([u,v])=>[root+u*r,y+v*a*r]))))
    if (split) m.oval(base,root-.051*r,y-.081*r,z,.487*r,.39*r,.049*r)
    for(const s of sides) {
      const side=z+s*.051*r
      if (p.cw && !/^(ms406|d-520|c-714|63-11)/.test(idx)) {
        for(const [j,paint] of [skin.blue,skin.ivory,skin.red].entries())
          m.box(paint,root+(-.345+.095*j)*r,y+.5*a*r,side,.095*r,.485*a*r,.02*r)
      }
      if(p.nation==='it') {
        m.box(skin.ivory,root-.188*r,y+.521*a*r,side,.093*r,.794*a*r,.017*r)
        m.box(skin.ivory,root-.188*r,y+.516*a*r,side,.549*r,.101*r,.023*r)
      }
      if(p.cw && /^(ms406|d-520|c-714|63-11)/.test(idx))
        for(const [j,paint] of [skin.red,skin.ivory,skin.blue].entries())
          m.box(paint,root+(-.362+.089*j)*r,y+.45*r,side,.089*r,.627*r,.019*r)
    }
  }
}

function glazing(m:Sculpt,p:Paint,at:number,y:number,d:number,h:number,b:number,open:boolean) {
  if(open) {
    m.oval(p.soot,at,y-.034,0,.375*d,.114*h,.764*b,10)
    m.oval(p.leather,at-.023,y+.032,0,.135*d,.521*h,.381*b)
    m.loft(p.glass,[section(at+.225*d,[[-b*.767,y],[-b*.508,y+.612*h],[b*.508,y+.612*h],[b*.767,y]]),
      section(at+.356*d,[[-b*.608,y],[-b*.482,y+.158*h],[b*.482,y+.158*h],[b*.608,y]])])
    return
  }
  const hoop=([s,w,k]:number[])=>section(at+s*d,[[-b*w,y],[-b*w,y+.345*h*k],[-b*w*.668,y+.879*h*k],[0,y+h*k],
    [b*w*.668,y+.879*h*k],[b*w,y+.345*h*k],[b*w,y]])
  m.loft(p.glass,[[-.58,.472,.188],[-.328,.952,.874],[-.29,.941,.909],[-.062,.992,1],[-.033,.992,1],
    [.278,.97,.947],[.309,.964,.895],[.494,.789,.201]].map(hoop),
    [p.blue,p.light,p.glass,p.light,p.blue,p.light,p.glass])
  m.beam(p.light,[at-d*.33,y+.875*h,0],[at+d*.302,y+.937*h,0],.027,.031)
  m.beam(p.glint,[at+d*.316,y+.707*h,-b*.554],[at+d*.46,y+.346*h,-b*.503],.052,.019)
}

export function fighter(m:Sculpt,p:Paint,variant='') {
  const id=variant.replace(/-or[12]$/,'')
  const layout=aircraftLayout(id)
  const bi=layout==='biplane', stuka=layout==='stuka', parasol=layout==='parasol'
  const boat=layout==='boat', floats=layout==='floats'
  const heavy=layout==='heavy' || id==='sunderland'
  const tri=layout==='trimotor' || id.startsWith('cant-z-506')
  const twin=layout==='twin'||id==='valentia'
  const big=twin||heavy||tri||boat
  const bf110=id==='bf-110', beau=id.startsWith('beaufighter')
  const twinFighter=bf110||beau||id.startsWith('ba-88')
  const glazedNose=big && !tri && !twinFighter && !/^(bombay|sunderland|valentia|cant-z-501)/.test(id)
  const glider=boat && id!=='sunderland'
  const split=/^(bf-110|ba-88|b-r-20|a-28|halifax|b-24|b-25|bombay|s-m-84|63-11|cant-z-1007bis)/.test(id)
  const radial=/^(gladiator|sea-gladiator|swordfish|albacore|c-r-42|ar-196|lysander|c-200|g-50|ba-65|re-2000|f4f-|skua)/.test(id)
  const round=/^spitfire/.test(id), long=/^(p-40|ju-87|bf-109|c-202)/.test(id)
  const fixed=bi||parasol||stuka||/^(ca-309|ju-52|s-m-81)/.test(id)
  const open=/^(ro-37|tiger-moth|swordfish|c-r-|c-200|g-50)/.test(id)
  const potbellied=/^(p-40|typhoon)/.test(id)
  const naval=boat||floats||/^(fulmar|skua|swordfish|sea-gladiator|albacore|beaufort|f4f)/.test(id)
  const body=naval?skin.sea:p.cw?skin.sand:p.nation==='it'?0xb18d54:0xc59a5a
  const camo=naval?0x485557:p.cw?skin.earth:p.nation==='it'?skin.olive:0x887347
  const sky=naval?0xc5cec3:skin.sky
  const cap=p.cw?skin.red:p.nation==='it'?skin.ivory:0xce982d
  const [beam,h]=bf110?[.402,.467]:big?[boat ? 0.536:.48,boat ? 0.712:.56]:[bi ? 0.389:.402,bi ? 0.47:.487]
  const aft=bf110?-5.663:big? -4.96 : bi ? -3.32:-3.736
  const nose=beau?2.706:bf110?3.513:big?3.72:radial?2.128:long?2.928:2.612
  const f=big?1.234:1
  const tint=p.cw?camo:skin.ivory
  const tip=twinFighter ? 0.416:big && !tri ? .12 : radial ? 0.935: .557
  // A national recognition band encircles the rear fuselage.
  m.loft(body,[
    [aft,.189,.069,.073],[aft*.93,.191,.137,.178],[aft*.712,.173,beam*.554,h*.652],
    [aft*.634,.139,beam*.623,h*.701],[aft*.458,.077,beam*.844,h*.862],
    [aft*.167,.014,beam*.985,h],[.41,0,beam,h],[nose*.67,0,beam*.934,h*.932],
    [nose*.87,0,beam*.893,h*.825],[nose,0,beam*tip,h*tip],
  ].map(frame),[camo,body,tint,body,camo,body,body,glazedNose?p.blue:body,glazedNose?p.glass:body])
  if(twinFighter) m.oval(body,nose-.012,0,0,.137,h*tip,beam*tip,12)
  m.loft(sky,[
    [aft*.877,.087,.08,.154],[aft*.524,-h*.349,beam*.68,h*.48],[-.48,-h*.53,beam*.824,h*.548],
    [nose*.48,-h*.561,beam*.765,h*.509],[nose*.86,-h*.492,beam*.676,h*.394],
  ].map(frame))
  const span=heavy?7.28:big?6.317:bi?4.47:stuka?4.67:4.214
  const wingY=parasol ? 0.814:glider?1.53:boat ? 0.57:bi?-.27:twinFighter?-.208:big ? 0.076:-.218
  const engines=heavy?[1.746,3.664]:twin||tri?[1.76]:[]
  const wingRoot=bi?1.445:big?2.79:2.246
  const wingCenter=big ? 0.302:bi ? 0.119:.245
  function wing(s:number,upper:boolean) {
    const y0=upper?1.091:wingY
    const spanZ=bi&&!upper&&id.startsWith('c-r-42')?span*.745:span
    const height=(t:number)=>y0+(stuka ? (t<.324 ? -1.15*t:-.375+(t-.324)*.835) :
      bi || boat || parasol ? .053*t : .418*t)
    const station=(t:number,shrink:number,sweep:number) => {
      const za=t*spanZ, chord=wingRoot*shrink
      const x=wingCenter+(upper ? 0.261:0)+sweep
      const back=x-chord*.5, front=x+chord*.5, y=height(t), thickness=.089*chord
      return broadside(s*za,[[back,y],[back+.187*chord,y+.677*thickness],[x+.15*chord,y+thickness],
        [front-.041*chord,y+.564*thickness],[front,y],[front-.193*chord,y-.408*thickness],[back+.199*chord,y-.218*thickness]])
    }
    const points = bi || glider ? [[0,1,0],[.324,.995,-.021],[.562,.982,-.038],[.817,.982,-.05],[.938,.963,-.061],[.985,.847,-.092],[1,.681,-.103]] :
      round ? [[.036,1,0],[.324,.958,.004],[.562,.829,.024],[.817,.648,.071],[.938,.406,.103],[.986,.215,.122],[1,.098,.158]] :
        [[.036,1,0],[.324,.901,-.031],[.562,.742,-.062],[.817,.593,-.093],[.938,.503,-.113],[.985,.438,-.142],[1,.327,-.179]]
    const stations=points.map(([z,k,x])=>station(z,k,x))
    m.loft(body,stations,[body,camo,body,body,camo,camo])
    for(let j=2;j<5;j++) m.beam(p.shadow,stations[j][1],stations[j+1][1],.018,.018)
    const t=.777, k=(bi ? 0.378:big ? 0.471:round ? 0.43:.367)
    if(upper||!bi) {
      const z=t*spanZ,x=wingCenter+(upper ? 0.261:0)+(round ? 0.159:.026)
      const depth=bi ? 0.983:round ? 0.672:.62
      const plane=height(t)+.088*wingRoot*depth+.021
      marking(m,p,[x,plane,s*z],(height(t+.01)-height(t))/.02/spanZ*s,k)
    }
    const end=stations[6][3]
    m.oval(s===1?0x3d8459:0xaa3927,end[0],end[1],end[2],.087,.041,.045,6)
  }
  for (const s of sides) {
    wing(s,false)
    if (bi) {
      wing(s,true)
      const ss=id.startsWith('c-r-42') ? 0.757:1
      for(const d of [.657,.803]){
        const a:Point=[-.32,-.162,s*span*d*ss], b:Point=[.722,-.167,s*span*d*ss]
        const c:Point=[-.171,1.105,s*span*d], f:Point=[.926,1.11,s*span*d]
        m.rod(camo,a,c,.038,6)
        m.rod(camo,b,f,.041,6)
        m.rod(p.iron,a,f,.01,5)
        m.rod(p.iron,b,c,.01,5)
      }
    }
    if (bi||parasol||glider) {
      const y=bi?1.091:wingY
      for(const x of [-.169,.687]) {
        m.rod(camo,[x,.256,s*.216],[x+.141,y,s*.619],.043,6)
        m.rod(p.iron,[x,.037,s*.348],[x+.141,y,s*1.364],.025,6)
      }
    }
    if(fixed&&!floats) {
      const z=s*(big?1.62:parasol?1.13:stuka?1.394:.783)
      const axle:Point=[.667,-1.136,z]
      m.rod(p.shadow,[.408,-.246,z*.399],axle,.065)
      m.rod(p.iron,[-.152,-.286,z*.562],axle,.062)
      if (stuka||parasol) {
        m.beam(body,[.362,stuka?-.462:.022,z*.948],axle,.182,.294)
        m.oval(body,axle[0],axle[1]+.097,z,.396,.235,.166)
      }
      m.rod(p.rubber,[.667,-1.133,z-s*.098],[.667,-1.133,z+s*.104],.222,12)
      m.rod(p.shadow,[.667,-1.133,z+s*.107],[.667,-1.133,z+s*.132],.123,10)
    }
    if (floats||boat) {
      const z=s*(boat?span*.714:big?1.82:1.077), k=boat ? 0.526:big?1.261:1
      const y=boat?-.982:-1.334
      m.loft(sky,[[-2.347,.158,.034,.05],[-.43,.039,.184,.207],[1.499,.059,.181,.214],[2.273,.201,.037,.04]]
        .map(([x,d,w,h])=>frame([x*k,y+d*k,w*k,h*k]).map(([u,v,q])=>[u,v,q+z])))
      for(const a of [-.546,1.238]) m.rod(p.iron,[a,boat?wingY:big ? 0.036:-.366,boat?z:z*.761],[a*.923,y+.094,z],.047)
    }
    if (!big&&!radial) for(let i=0;i<6;i++){
      const x=nose*(.539+.055*i)
      m.rod(p.iron,[x,.112,s*.328],[x-.071,.096,s*.457],.052,6)
    }
    if (big) {
      for(const dz of engines) engine(m,p,s*dz,wingY+(twinFighter ? 0.209:-.126),bf110?2.908:beau?2.384:dz>3?1.631:2.08,heavy ? 0.431:bf110 ? 0.416:.526,
        !/^(bf-110|he-111|ju-88)/.test(id),3,body,cap)
      if(twinFighter){
        const z=s*1.76
        m.rod(body,[-.72,-.156,z],[1.764,0,z],.233,12,bf110 ? 0.388:.478)
        if(bf110) {
          m.box(body,1.786,-.368,z,.86,.24,.417,.077,.042)
          m.box(skin.ink,2.187,-.361,z,.11,.102,.354,.014)
          for(let i=0;i<6;i++)m.rod(p.iron,[2.324-i*.131,.018,z+.348*s],[2.246-i*.131,-.009,z+.459*s],.043,6)
          for(const [a,r,d] of [[skin.ivory,.216,.005],[skin.ink,.121,.029]]) {
            const depth=(beam*.938+d)*s
            m.box(a,-1.619,.038,depth,.581,r,.034)
            m.box(a,-1.619,.038,depth,r,.58,.034)
          }
          for(const y of [-.064,.085])m.rod(skin.ink,[nose-.067,y,s*.079],[nose+.119,y,s*.079],.032,6)
        }
      } else for(let j=0;j<5;j++) m.box(p.blue,-1.756+j*.382,.191,s*beam*.952,.176,.149,.034,.013)
    } else if(!bi) {
      for (const d of [1.614,1.855]) m.rod(p.iron,[.92,-.066,d*s],[1.329,-.066,d*s],.024,6)
    }
    if (!big && p.cw) {
      for (const [dx,r,c] of [[.011,.274,skin.gold],[.031,.234,skin.blue],[.055,.157,skin.ivory],[.081,.084,skin.red]])
        m.rod(c,[-1.518,.121,s*(.294+dx)],[-1.518,.121,s*(.316+dx)],r,18)
    }
  }
  if (glider) engine(m,p,0,1.799,1.765,.499,true,3,body,cap)
  else if (radial||tri) engine(m,p,0,0,nose+.057,radial ? 0.525:.456,true,bi&&p.cw?2:3,body,cap)
  else if (!big) {
    m.rod(p.iron,[nose-.173,0,0],[nose+.217,0,0],.122)
    propeller(m,p,nose+.134,0,0,1.269,bi?2:3,cap)
  }
  if (potbellied||stuka||id.startsWith('hurricane')) {
    const x=potbellied?nose*.71:stuka?1.921:-.183
    m.box(body,x,-.46,0,1.019,.421,.601,.129,.066)
    m.box(p.iron,x+.517,-.493,0,.044,.191,.446,.019)
  }
  const forward=bf110 ? 0.776:beau?1.384:big ? (tri?1.486:2.156) : bi?-.501:-.296
  glazing(m,p,forward,h*.774,stuka||parasol||bf110?2.65:big?1.764:1.636,(bf110 ? 0.371:.489)*f,beam*.855,open)
  if(tri&&id.startsWith('s-m-79')) m.oval(body,.662,.647,0,1.074,.294,.371)
  if(big&&!tri&&!glider&&!twinFighter){
    m.drum(p.shadow,heavy?-1.7:-1.6,h*.845,0,.256,.117)
    m.oval(p.glass,-1.66,h*.882,0,.243,.194,.236)
  }
  if(beau)m.oval(p.glass,-1.574,h*.869,0,.358,.219,.231)
  if(bf110)m.rod(skin.ink,[-.412,.604,0],[-1.16,.792,0],.025,6)
  if (id.startsWith('swordfish')||id.startsWith('ro-37')) glazing(m,p,-1.499,h*.685,.928,.392,beam*.747,true)
  if (!bi) m.rod(camo,[forward-.884,h*.871,0],[forward-.962,h+.493,0],.027,6,.014)
  tail(m,p,id,aft+.614*f,.215,split,f,body)
  // A brass stand keeps the propeller and floats clear of the plinth.
  m.drum(p.shadow,0,-2.116,0,.581,.108,.461,16)
  m.drum(p.brass,0,-2.028,0,.384,.115,.219,12)
  m.rod(p.brass,[0,-2.027,0],[0,-.331,0],.087,10,.059)
}
