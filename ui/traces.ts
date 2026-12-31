import * as THREE from 'three'
import { bound, category } from './archive.ts'
import type { BoardOrder } from './board.ts'
import { ease, mix } from './camera.ts'
import { center } from './geo.ts'
import { elevation } from './terrain/layout.ts'

const colors = { axis:0xff8050, cw:0x57b6ff }
const color = new THREE.Color()

/** Lines on the table are depth tested, passing behind the vehicles they
 * describe. Only an air mission or a firing arc floats above the board. */
export class Traces {
  readonly group = new THREE.Group()
  readonly #path = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
    vertexColors:true, depthWrite:false, transparent:true, opacity:.965, side:THREE.DoubleSide,
  }))
  readonly #destination = new THREE.Mesh(new THREE.RingGeometry(.707,.732,64).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial({color:0xffe39c,depthWrite:false,transparent:true}))
  readonly #pulse = new THREE.Mesh(new THREE.RingGeometry(.71,.738,64).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial({color:0xffecc4,depthWrite:false,transparent:true}))
  #order?: BoardOrder
  #scale=0
  constructor(){
    this.#path.renderOrder=3
    this.#destination.renderOrder=4
    this.#pulse.renderOrder=5
    this.group.add(this.#path,this.#destination,this.#pulse)
  }
  draw(order:BoardOrder,pixels:number,progress:number,visible:boolean) {
    this.group.visible=visible && pixels>=13 && !!(order.route.length||order.history.length)
    if(!this.group.visible)return
    const target=order.route.at(-1)
    this.#destination.visible=!!target
    this.#pulse.visible=!!target && progress<1
    if (target) {
      const p=center(target)
      this.#destination.position.set(p.x,elevation(target)+.042,p.z)
      this.#destination.material.color.set(order.event && category(order.event)==='combat'?0xff8864:0xffe39c)
      this.#pulse.position.copy(this.#destination.position)
      this.#pulse.scale.setScalar(1.04+progress*.49)
      this.#pulse.material.opacity=(1-progress)*.91
    }
    const scale=bound(Math.round(560/pixels)*.01,.033,.132)
    if(this.#order===order && this.#scale===scale)return
    this.#order=order
    this.#scale=scale
    const xyz:number[]=[],rgb:number[]=[],indices:number[]=[]
    const segment=(a:string,b:string,current:boolean)=>{
      const p=center(a),q=center(b),dx=q.x-p.x,dz=q.z-p.z
      const length=Math.hypot(dx,dz)
      if(length<.001)return
      const lo=elevation(a),hi=elevation(b)
      const point=(t:number,w:number,tint:number,layer:number)=>{
        const y=mix(lo,hi,ease(bound((t-.308)/.384,0,1)))+.046+.004*layer
        color.set(tint)
        xyz.push(p.x+dx*t-dz*w/length,y,p.z+dz*t+dx*w/length)
        rgb.push(color.r,color.g,color.b)
        return xyz.length/3-1
      }
      const stroke=(t:number,u:number,r:number,tint:number,layer:number)=>{
        const i=point(t,r,tint,layer)
        point(t,-r,tint,layer)
        point(u,r,tint,layer)
        point(u,-r,tint,layer)
        indices.push(i,i+1,i+2,i+2,i+1,i+3)
      }
      const delta=Math.abs(lo-hi)
      const steps=12
      // A short vertical bridge over a true height discontinuity.
      for (let layer=0;layer<2;layer++) {
        const ink=layer?(current?colors[order.event!.actor]:0xffeec9):0x483526
        for(let i=0;i<steps;i++){
          if(!current && i%2)continue
          const t=i/steps,u=(i+1)/steps
          const radius=scale*(current?.426:.304)*(layer?1:1.795)
          stroke(t,u,radius,ink,layer)
          if(delta>.13 && i===5 && current) {
            // Set an upright ribbon where the slope meets a cliff face.
            const k=point(.5,radius,ink,layer)
            point(.5,-radius,ink,layer)
            point(.5,radius,ink,layer)
            point(.5,-radius,ink,layer)
            for(let j=0;j<4;j++) xyz[(k+j)*3+1]=(j<2?lo:hi)+.046+layer*.004
            indices.push(k,k+1,k+2,k+2,k+1,k+3)
          }
        }
        if(current){
          const k=point(.552+scale*(layer?.32:.6),0,ink,layer)
          const r=scale*(layer?1.411:1.922)
          point(.49-scale*.422,r,ink,layer)
          point(.49-scale*.422,-r,ink,layer)
          indices.push(k,k+1,k+2)
        }
      }
    }
    const seen=new Set<string>()
    for (const path of order.history) for(let i=1;i<path.length;i++) {
      const a=path[i-1],b=path[i],pair=a<b?a+b:b+a
      if (seen.has(pair))continue
      seen.add(pair)
      segment(a,b,false)
    }
    if(order.event && !['air','combat'].includes(category(order.event))){
      for(let i=1;i<order.route.length;i++)segment(order.route[i-1],order.route[i],true)
    }
    this.#path.visible=indices.length>0
    this.#path.geometry.dispose()
    const g=new THREE.BufferGeometry()
    g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3))
    g.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3))
    g.setIndex(indices)
    this.#path.geometry=g
  }
}
