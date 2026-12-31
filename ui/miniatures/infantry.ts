import { horizontal, plan, sides, tau, type Paint, type Point, type Sculpt } from './parts.ts'

export function infantry(m: Sculpt, p: Paint, variant = '') {
  if (p.nation === 'de') p = { ...p, body: 0x8a865e, canvas: 0x9d916a, shadow: 0x696847 }
  if (p.nation === 'it') p = { ...p, body: 0xb49d75, canvas: 0x9e8a66, shadow: 0x807153 }
  const turban = variant === 'sikh'
  if (turban) p = { ...p, skin:0x9f6745, tan:0x774633 }
  // A forward stride. Boots, puttees and trouser knees meet on the same
  // centerlines so the limbs remain legible in a steep view.
  for (const s of sides) {
    const leading = s === -1
    const z = s * 11
    const heel = leading ? 22 : -25
    const knee: Point = [leading ? 26 : -7, leading ? 49 : 48, z]
    const ankle: Point = [heel, 12, z]
    const cuff: Point = [leading ? 24 : -17.5, 28, z]
    m.box(p.rubber, heel + 4.5, 2.5, z, 25, 5, 13.7, 3)
    m.box(p.leather, heel + 4.5, 7.5, z, 24.7, 10, 13.2, 3, 2.3)
    m.rod(p.leather, [heel, 5, z], [heel, 15, z], 7.6, 8, 6.4)
    m.rod(p.webbing, ankle, cuff, 6.6, 9, 8.1)
    m.rod(p.shadow, cuff, knee, 7.7, 9, 9.2)
    m.oval(p.canvas, knee[0], knee[1], z, 9.7, 10, 9, 8)
    m.rod(p.canvas, knee, [-4, 87, 8.3 * s], 9.4, 9, 11.6)
    for (let i = 0; i < 3; i++) {
      const x = heel + (cuff[0] - heel) * (.24 + i * .19)
      m.rod(p.shadow, [x, 16 + i * 3, z], [x + (leading ? .18 : .54), 17.1 + i * 3, z], 7.47 + i * .32, 8)
    }
  }

  // Bloused tunic, web belt, ammunition pouches, haversack and blanket roll.
  m.loft(p.body, [
    horizontal(76, plan(-5, 0, 31, 43, 7)), horizontal(96, plan(-3, 0, 27, 36, 8)),
    horizontal(122, plan(.9, 0, 36, 43, 11)), horizontal(137, plan(4, 0, 31, 46, 10)),
    horizontal(145, plan(6, 0, 24, 31, 9)),
  ], [p.shadow, p.body, p.body, p.light])
  m.box(p.leather, -3, 95, 0, 31.5, 8, 40, 8)
  m.box(p.brass, 13.1, 94.8, 0, 2.47, 5.5, 7)
  m.box(p.shadow, -21, 118, 0, 17.4, 36, 36, 4, 2)
  m.box(p.canvas, -30, 118, 0, 8.5, 27, 30, 2, 2)
  m.rod(p.shadow, [-22, 138, -23], [-22, 138, 23], 7, 10)
  for (const s of sides) {
    m.rod(p.webbing, [-22, 138, 11 * s], [-22, 138, 15 * s], 7.5, 10)
    m.beam(p.webbing, [-34.7, 106, s * 10], [-34.7, 130, s * 10], 3.4, 1.8)
    m.beam(p.webbing, [-13, 139, s * 15], [11, 142, s * 15], 5.6, 3.5)
    m.beam(p.webbing, [11, 142, s * 15], [18.5, 122, s * 11], 5, 3.5)
    m.beam(p.webbing, [18.5, 122, s * 11], [10, 98, s * 8], 5, 3.5)
    m.box(p.leather, 11, 100, s * 12, 11, 14, 12, 2.7, 1.6)
    m.box(p.hide, 16.6, 103, s * 12, 2.6, 6.4, 10.3, 1)
    m.rod(p.brass, [17.8, 102.6, s * 12], [18.6, 102.6, s * 12], 1, 6)
  }
  m.oval(p.iron, -10.2, 87.1, 21.8, 8.4, 9.9, 4.8)
  m.rod(p.brass, [-10.2, 94, 21.8], [-10.2, 98.4, 21.8], 2.9)

  // Both hands meet the stock, one behind the trigger and one on the fore-end.
  const rifle = (x: number, offset = 0): Point => [x, 132 + .183 * x + offset, 23 - .292 * x]
  function arm(shoulder: Point, elbow: Point, wrist: Point, hand: Point) {
    m.oval(p.body, ...shoulder, 10, 10, 10)
    m.rod(p.body, shoulder, elbow, 10, 9, 7.5)
    m.oval(p.shadow, ...elbow, 8.2, 8.3, 8.1, 8)
    if (p.cw) {
      const cuff: Point = [.79*elbow[0]+.21*wrist[0],.79*elbow[1]+.21*wrist[1],.79*elbow[2]+.21*wrist[2]]
      m.rod(p.webbing, elbow, cuff, 8.8, 9, 8.6)
      m.rod(p.skin,cuff,wrist,6.89,9,4.94)
    } else m.rod(p.body, elbow, wrist, 8, 9, 5.9)
    m.rod(p.cw?p.skin:p.webbing, wrist, hand, 6.4, 9, 5.3)
    m.oval(p.skin, ...hand, 6.1, 6.2, 5.7, 8)
  }
  arm([1, 134, 22], [6, 105, 34], [24, 127, 19], rifle(28, -4))
  arm([4, 133, -22], [30, 119, -29], [47, 134, 0], rifle(53, -4))
  m.beam(p.leather, rifle(-1, -2), rifle(23), 6.3, 10.5)
  m.beam(p.iron, rifle(-1.6, -2), rifle(.75, -2), 6.6, 11)
  const wood=p.cw?94:p.nation==='it'?79:84
  m.beam(p.hide, rifle(19), rifle(wood), 5.7, 6.3)
  m.beam(p.iron, rifle(27, 3.1), rifle(68, 3.1), 4.3, 3.3)
  m.beam(p.iron, rifle(37, -2), rifle(39, p.cw?-11:-6), 4.5, 7)
  m.beam(p.iron, rifle(72), rifle(74), 6.25, 7.4)
  m.beam(p.iron, rifle(wood-2), rifle(wood), 6.33, 7.7)
  // A slightly slack sling between the front band and the butt.
  m.beam(p.leather,rifle(4,-7),rifle(43,-16),2.32,.92)
  m.beam(p.leather,rifle(43,-16),rifle(73,-3),2.32,.92)
  m.rod(p.iron, rifle(64, 2.5), rifle(104, 2.5), 1.94)
  m.rod(p.rubber, rifle(99, 2.5), rifle(105, 2.5), 2.66)
  m.beam(p.iron, rifle(96, 2.5), rifle(96, 7.1), 1.6, 2.4)
  m.rod(p.steel, rifle(31, 4.5), [32, 142, 20], 1.23)
  m.oval(p.iron, 32, 142, 20, 2.12, 2.12, 2.12, 6)

  // Face under the brow of a deeply shaded steel helmet.
  m.drum(p.tan, 7, 146, 0, 8.3, 15)
  m.oval(p.canvas, 7, 145, 0, 13.1, 5.3, 14)
  m.oval(p.skin, 11.8, 161.6, 0, 13.3, 15.4, 12.1, 12)
  m.oval(p.tan, 17.6, 153.3, 0, 6.1, 6.2, 8.7, 8)
  m.oval(p.skin, 22, 154, 0, 3.75, 5.4, 6.77, 8)
  m.rod(p.skin, [23, 163.4, 0], [28.1, 157.9, 0], 2.36, 6, 2.67)
  for (const s of sides) {
    m.oval(p.tan, 9, 158.8, s * 11.42, 3.6, 5.1, 2.04, 6)
    if(!turban) {
      m.beam(p.leather, [11, 165, 12.1 * s], [19, 150.7, 8.1 * s], 1.77, 2.64)
      m.beam(p.leather, [19, 150.7, 8.1 * s], [21.2, 149, 0], 1.61, 2.39)
    }
    m.box(p.leather, 23.48, 161.4, 5.19 * s, 1.56, 1.82, 4.2, .52)
  }
  const rim = (y: number, x: number, w: number, d: number): Point[] =>
    Array.from({ length: 14 }, (_, i) => [x + w * Math.cos(tau * i / 14), y, d * Math.sin(tau * i / 14)])
  if(turban) {
    m.oval(0x3e3024,18.2,150,0,9.7,9.4,9.1,10)
    m.oval(p.canvas,10.5,172,0,16.3,12.6,16.2,14)
    for(let i=0;i<4;i++) {
      const band = rim(162+i*4.2,10.3,16.1-i*.25,15.7-i*.41)
      for(const v of band)v[1]+=v[2]*(i%2 ? 0.19:-.19)+.13*v[0]
      const wrap=band.map(([x,y,z]):Point=>[x,y+4.7,z])
      m.loft(i%2?p.body:p.webbing,[band,wrap])
    }
    return
  }
  const skirt = rim(p.cw ? 165 : 163, 10.5, p.cw ? 20.7 : 17, p.cw ? 19.6 : 15.2)
  if (p.nation === 'de') for (const pt of skirt) if (pt[0] < 16) pt[1] -= 6.2
  m.loft(p.body, [
    skirt, rim(166.3, 10.7, p.cw ? 20.6 : 16.4, p.cw ? 19.5 : 14.8),
    rim(168.7, 10.9, 14.8, 14.3), rim(171.4, 10.8, 14.6, 14.1),
    rim(176.4, 10.8, 12.8, 12), rim(180.4, 10.8, 8.6, 7.8), rim(181.9, 10.8, 3.9, 3.6),
  ], [p.shadow, p.body, p.canvas, p.body, p.body, p.light])
  if (variant==='bersaglieri') {
    // Feather plume carried on the right of the M33.
    m.rod(p.brass,[9,168,13],[9,168,16],2.58,8)
    for(let i=0;i<13;i++){
      const k=i/12, shade=[0x1f2923,0x2d4037,0x203734,0x345041][i%4]
      const a:Point=[9,168,15], b:Point=[-3-6*k,173+9*k,16+6*Math.sin(i*1.4)]
      const c:Point=[-11-10*k,169+9*k,b[2]+2], d:Point=[c[0]-.6,157+15*k,c[2]+2.7]
      m.rod(shade,a,b,.85,5,1.79)
      m.rod(shade,b,c,1.79,5,2.1)
      m.rod(shade,c,d,2.1,5,.15)
    }
  }
}
