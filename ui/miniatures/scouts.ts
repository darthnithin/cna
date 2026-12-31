/** The game records “Armored car” and a country, without a chassis number.
 * Keep the representative type separate from the actual weapon ledger. */
import { broadside, horizontal, plan, sides, type Paint, type Point, type Sculpt } from './parts.ts'
import { wheel } from './vehicles.ts'

function sight(m:Sculpt,p:Paint,x:number,y:number,z:number) {
  m.box(p.shadow,x,y,z,.083,.149,.364,.023)
  m.box(p.iron,x+.047,y,z,.021,.055,.299)
  m.box(p.light,x+.018,y+.081,z,.132,.032,.395)
}

function rolls(m:Sculpt,p:Paint) {
  // Tall bonnet, shuttered radiator and cylindrical armoured turret.
  m.box(p.shadow,-.12,.643,0,4.61,.316,1.39,.054)
  m.box(p.body,1.231,1.116,0,1.703,.705,1.144,.065,.075)
  m.box(p.body,2.077,1.17,0,.146,.888,1.041,.078,.062)
  for(const s of sides) {
    for(let i=0;i<7;i++) m.box(p.shadow,.916+.112*i,1.183,s*.576,.043,.344,.027)
    m.beam(p.light,[2.141,1.56,.507*s],[2.143,1.658,0],.087,.083)
    m.box(p.shadow,2.16,1.14,.241*s,.043,.699,.462)
    m.box(p.body,2.193,1.14,.241*s,.043,.654,.425)
    m.rod(p.iron,[1.958,1.216,s*.717],[2.168,1.216,s*.717],.144)
    m.rod(p.cream,[2.162,1.216,s*.717],[2.197,1.216,s*.717],.118)
    m.box(p.shadow,-1.854,1.025,s*.781,.86,.493,.249)
    m.box(p.body,-1.854,1.281,s*.781,.892,.064,.295)
  }
  m.loft(p.body,[
    horizontal(.729,plan(-.553,0,2.36,1.674,.203)),
    horizontal(1.498,plan(-.553,0,2.36,1.674,.203)),
    horizontal(1.876,plan(-.539,0,1.789,1.371,.145)),
  ],[p.body,p.light])
  for(const s of sides) {
    sight(m,p,.469,1.666,.314*s)
    m.box(p.shadow,-.634,1.348,s*.837,.782,.124,.05)
    m.box(p.iron,-.634,1.325,s*.869,.564,.046,.024)
  }
  m.drum(p.shadow,-.592,1.908,0,.686,.136,.662,16)
  m.drum(p.body,-.592,2.215,0,.687,.634,.68,16)
  m.drum(p.light,-.592,2.541,0,.707,.075,.705,16)
  m.drum(p.shadow,-.608,2.579,0,.364,.04,.32,10)
  m.rod(p.iron,[.05,2.224,0],[.915,2.224,0],.083)
  m.rod(p.shadow,[.872,2.224,0],[.971,2.224,0],.07)
  for(const s of sides) {
    m.box(p.iron,-.325,2.292,s*.625,.26,.069,.081)
    wheel(m,p,-.421,.927,.94*s,.449,.174)
  }
}

function armoredHull(m:Sculpt,p:Paint) {
  const italian=p.nation==='it'
  const mid=italian?1.47:1.179, top=italian?1.816:1.527
  const c=italian ? 0.428:.262
  const hull = (y:number,x:number,w:number,d:number,r:number)=>horizontal(y,plan(x,0,w,d,r))
  m.loft(p.body,[
    hull(.423,0,3.496,1.199,.137),
    hull(mid-.337,.017,4.56,1.704,c),
    hull(mid,-.168,italian?3.749:3.62,1.931,c+.074),
    hull(top,-.216,italian?3.401:2.317,1.421,c),
  ],[p.shadow,p.body,p.body])
  const front=italian?1.524:1.214
  for(const s of sides){
    sight(m,p,front,top-.115,s*.305)
    m.box(p.iron,-1.66,top-.149,s*.513,.449,.199,.133,.068)
    for(let j=0;j<5;j++) m.box(p.shadow,-1.75+j*.108,top+.009,s*.251,.047,.035,.34)
    m.box(p.shadow,-.471+s*.16,mid-.134,s*.928,.514,.215,.053)
    m.box(p.light,-.452+s*.16,mid-.067,s*.959,.231,.045,.037)
    m.rod(p.iron,[1.787,1.167,s*.921],[1.934,1.198,s*.921],.132)
    m.rod(p.cream,[1.924,1.198,s*.921],[1.958,1.207,s*.921],.104)
    if(italian || s<0) wheel(m,p,italian ? 0.194:0,.832,s*.993,.438,.185)
    else {
      m.box(p.cream,0,1.312,s*.945,.386,.109,.053)
      m.box(p.cream,0,1.312,s*.945,.109,.386,.053)
      m.box(p.iron,0,1.312,s*.981,.391,.058,.033)
      m.box(p.iron,0,1.312,s*.981,.058,.391,.033)
    }
  }
  const x=italian ? 0.1:.28
  m.drum(p.shadow,x,top+.042,0,.637,.092,.648,12)
  if (italian) {
    m.loft(p.body,[
      hull(top+.065,x,1.38,1.29,.24),hull(top+.691,x-.06,1.26,1.102,.228),
    ])
    m.drum(p.light,x-.169,top+.711,-.141,.312,.061,.3)
    for(const s of sides) {
      m.box(p.shadow,x+.071,top+.512,.593*s,.369,.116,.067)
      m.box(p.iron,x+.05,top+.512,.637*s,.223,.039,.02)
    }
  } else {
    // Open ten-sided turret with a split wire anti-grenade screen.
    const ring=(y:number,k:number)=>horizontal(y,[
      [.757*k+x,-.299*k],[.454*k+x,-.587*k],[-.203*k+x,-.703*k],[-.678*k+x,-.546*k],[-.818*k+x,-.25*k],
      [-.818*k+x,.25*k],[-.678*k+x,.546*k],[-.203*k+x,.703*k],[.454*k+x,.587*k],[.757*k+x,.299*k],
    ])
    m.loft(p.body,[ring(top+.084,1),ring(top+.228,1.085),ring(top+.593,.896)],[p.body,p.body])
    m.loft(p.soot,[ring(top+.591,.818),ring(top+.603,.814)])
    for (const s of sides) {
      m.rod(p.iron,[x-.64,top+.595,s*.367],[x-.592,top+.776,s*.019],.021)
      m.rod(p.iron,[x-.592,top+.776,s*.019],[x+.54,top+.766,s*.019],.021)
      for (let i=0;i<10;i++) {
        const dx=-.586+i*.115
        m.rod(p.iron,[x+dx,top+.596,s*(.547-.31*dx*dx)],[x+dx+.032,top+.771,s*.021],.013,5)
      }
    }
    m.rod(p.iron,[-.652,top,.59],[-.783,top+1.48,.621],.019,5,.007)
  }
  const y=top+.342
  m.box(p.shadow,x+.692,y,0,.258,.402,.537,.056,.033)
  m.rod(p.body,[x+.736,y,.042],[x+1.149,y+.017,.042],.103)
  m.rod(p.iron,[x+1.048,y+.016,.042],[x+1.913,y+.047,.042],.051,8,.039)
  m.rod(p.soot,[x+1.831,y+.044,.042],[x+1.974,y+.048,.042],.063,8,.044)
  m.rod(p.iron,[x+.788,y+.028,-.151],[x+1.267,y+.039,-.151],.035)
}

export function scout(m:Sculpt,p:Paint) {
  const r=p.cw ? 0.479:.456
  for(const x of p.cw?[-1.592,1.42]:[-1.467,1.448]) {
    m.rod(p.iron,[x,r,-.994],[x,r,.994],.098)
    m.box(p.iron,x,.701,0,1.164,.163,1.706)
    for (const s of sides) {
      const z=.908*s
      wheel(m,p,x,r,z,r,.266)
      const end=x+.543, start=x-.556
      m.beam(p.body,[start,1,z],[end,1,z],.416,.083)
      m.beam(p.shadow,[start-.272,.684,z],[start,1,z],.397,.076)
      m.beam(p.body,[end,1,z],[end+.211,.84,z],.38,.073)
    }
  }
  if(p.cw) rolls(m,p)
  else armoredHull(m,p)
}

/** Saharan camel patrol with a riding saddle, bridle and pack. */
export function camel(m:Sculpt,p:Paint) {
  const hide=0xb38152, mane=0x775235
  m.oval(hide,0,1.48,0,.949,.5,.36,12)
  m.oval(hide,-.082,1.833,0,.514,.514,.31)
  const section=(x:number,y:number,d:number,r:number):Point[]=>Array.from({length:10},(_,i)=>
    [x+Math.sin(i*Math.PI/5)*d,y,Math.cos(i*Math.PI/5)*r])
  m.loft(hide,[
    section(.716,1.376,.339,.23),section(1.041,1.65,.234,.192),
    section(1.19,2.211,.155,.113),section(1.192,2.505,.152,.109),
  ])
  m.oval(hide,1.331,2.508,0,.279,.169,.132)
  m.oval(mane,1.564,2.458,0,.154,.116,.125)
  for(const s of sides) {
    const d=.185*s
    m.oval(mane,1.163,2.634,.094*s,.056,.119,.039,6)
    m.oval(p.soot,1.385,2.558,s*.127,.032,.031,.016,6)
    m.rod(p.leather,[1.249,2.602,s*.105],[1.53,2.429,s*.141],.022)
    m.rod(p.leather,[1.53,2.429,s*.141],[.298,1.912,s*.352],.012,5)
    for(const a of sides){
      const thigh:Point=[a*.596,1.422,d],knee:Point=[a*.697-.174*s,.791,d]
      const ankle:Point=[a*.637-.254*s,.166,d]
      m.rod(hide,thigh,knee,.201,9,.094)
      m.oval(hide,knee[0],knee[1],d,.102,.12,.11,7)
      m.rod(hide,knee,ankle,.089,8,.047)
      m.oval(mane,ankle[0]+.06,.073,d,.133,.076,.069,7)
    }
    m.loft(p.accent,[broadside(s*.276,[[-.491,1.716],[-.461,2.051],[.328,2.078],[.408,1.72]]),
      broadside(s*.428,[[-.514,1.482],[-.474,1.983],[.391,2.018],[.449,1.495]])])
    m.box(p.canvas,-.24,1.662,s*.44,.444,.358,.188,.045,.037)
    m.box(p.webbing,-.24,1.765,s*.44,.496,.075,.233)
  }
  m.rod(p.leather,[1.53,2.418,-.14],[1.53,2.418,.14],.025)
  m.rod(hide,[-.806,1.654,0],[-1.05,.874,.118],.036)
  m.oval(mane,-1.039,.84,.118,.058,.119,.061)
  m.rod(p.canvas,[-.227,2.214,-.315],[-.227,2.214,.315],.168)
  m.rod(p.boards,[.262,1.95,-.32],[.262,1.95,.32],.059)
}
