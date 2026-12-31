import * as THREE from 'three'
import { bound } from './archive.ts'
import type { Camera } from './camera.ts'

/**
 * A macro lens for the last few hexes of the zoom. Only allocate a second
 * framebuffer for a close-up. Sample real view depth so that a gun barrel
 * overhanging the base stays sharp while the town behind it falls away.
 */
export class Portrait {
  readonly #target = new THREE.WebGLRenderTarget(1, 1, {
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
    colorSpace: THREE.SRGBColorSpace,
    samples: 2,
  })
  readonly #projection = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  readonly #values = {
    source: { value: this.#target.texture },
    depth: { value: this.#target.depthTexture },
    pixel: { value: new THREE.Vector2() },
    planes: { value: new THREE.Vector2() },
    focus: { value: 0 },
    aperture: { value: 0 },
    radius: { value: 0 },
  }
  readonly #pass = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: this.#values,
      depthTest: false,
      depthWrite: false,
      vertexShader: `
      varying vec2 v;
      void main(){
        v=uv;
        gl_Position=vec4(position.xy,0.,1.);
      }
    `,
      fragmentShader: `
      varying vec2 v;
      uniform sampler2D source;
      uniform sampler2D depth;
      uniform vec2 pixel;
      uniform vec2 planes;
      uniform float aperture;
      uniform float focus;
      uniform float radius;

      float zAt(vec2 uv) {
        float d=texture2D(depth,uv).r;
        return planes.x * planes.y / mix(planes.y,planes.x,d);
      }
      float coc(float z) {
        return smoothstep(.47,1.76,abs(z-focus)) * aperture;
      }

      void main(){
        float z = zAt(v);
        float blur = coc(z);
        vec2 gradient = clamp(vec2(dFdx(z),dFdy(z)),vec2(-.025),vec2(.025));
        vec3 col = texture2D(source,v).rgb;
        float ao=0.;
        float sum=1.;
        float spread = radius*blur;

        // Vogel disc, with weights rejecting the edges of anything in focus.
        vec2 t=vec2(1.,0.);
        const mat2 twist=mat2(-.7373689,.6754903,-.6754903,-.7373689);
        const int count=18;
        for(int i=0;i<count;i++){
          t=twist*t;
          vec2 s=t*sqrt((float(i)+.5)/float(count));
          vec2 uv=v+s*max(spread,radius*.69)*pixel;
          float d=zAt(uv);
          if (spread>.2) {
            float weight=smoothstep(.06,.61,coc(d)/max(.001,blur));
            col+=texture2D(source,v+s*spread*pixel).rgb*weight;
            sum+=weight;
          }
          float dz=z+dot(gradient,s)*radius*.69-d;
          ao+=smoothstep(.003,.028,dz)*(1.-smoothstep(.033,.125,dz));
        }
        col*=1. - .54 * aperture*(1.-blur)*ao/float(count);
        gl_FragColor=vec4(col/sum,1.);
        #include <colorspace_fragment>
      }
    `,
    })
  )
  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: Camera) {
    const w = renderer.domElement.width,
      h = renderer.domElement.height
    const scale = Math.min(1, Math.sqrt(2560000 / (w * h)))
    const target = this.#target
    target.setSize(Math.max(1, Math.floor(w * scale)), Math.max(1, Math.floor(h * scale)))
    const u = this.#values,
      eye = camera.eye
    u.planes.value.set(eye.near, eye.far)
    u.pixel.value.set(1 / target.width, 1 / target.height)
    u.focus.value = camera.pose.span / (2 * Math.tan((eye.fov * Math.PI) / 360))
    u.radius.value = Math.min(15.5, target.height * 0.0107)
    u.aperture.value = bound((camera.pixels - 92) / 133, 0, 1)
    renderer.setRenderTarget(target)
    renderer.render(scene, eye)
    renderer.setRenderTarget(null)
    renderer.render(this.#pass, this.#projection)
  }
  dispose() {
    this.#target.dispose()
    this.#pass.material.dispose()
    this.#pass.geometry.dispose()
  }
}
