// Shader additions that turn the untextured Z-Anatomy meshes into tissue.
// Positions are in metres and the noise is evaluated in rest-pose world space, so no UVs are needed and
// the texture stays glued to the tissue while the motion rig bends it. For fibrous tissue the noise is
// stretched along a per-mesh fibre axis (muscle striation, tendon fibres).
//
// One patch serves three materials that share uniforms: the colour material (MeshPhysicalMaterial),
// the G-buffer material used for GTAO and depth of field (MeshNormalMaterial) and the shadow depth
// material (MeshDepthMaterial). All three run the same vertex rig, so AO, shadows and the picture agree
// while a limb moves.
import * as THREE from 'three';

export const NOISE_GLSL = /* glsl */ `
vec3 org_mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 org_mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 org_perm(vec4 x){return org_mod289(((x*34.0)+10.0)*x);}
vec4 org_taylor(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float org_snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);
  const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));
  vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);
  vec3 l=1.0-g;
  vec3 i1=min(g.xyz,l.zxy);
  vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;
  vec3 x2=x0-i2+C.yyy;
  vec3 x3=x0-D.yyy;
  i=org_mod289(i);
  vec4 p=org_perm(org_perm(org_perm(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;
  vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z);
  vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy;
  vec4 y=y_*ns.x+ns.yyyy;
  vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);
  vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;
  vec4 s1=floor(b1)*2.0+1.0;
  vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;
  vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);
  vec3 p1=vec3(a0.zw,h.y);
  vec3 p2=vec3(a1.xy,h.z);
  vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=org_taylor(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.5-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);
  m=m*m;
  return 105.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
vec3 org_perturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDir){
  vec3 sx=dFdx(surf_pos.xyz);
  vec3 sy=dFdy(surf_pos.xyz);
  vec3 r1=cross(sy,surf_norm);
  vec3 r2=cross(surf_norm,sx);
  float det=dot(sx,r1)*faceDir;
  vec3 grad=sign(det)*(dHdxy.x*r1+dHdxy.y*r2);
  return normalize(abs(det)*surf_norm-grad);
}
`;

/** Soft tissue in motion: every vertex follows four nodes of the baked muscle simulation (soft.ts, motion.ts). */
export const RIG_GLSL = /* glsl */ `
attribute vec4 aNode;  // numbers of four nodes within the block of this structure
attribute vec4 aNodeW; // their weights
uniform float uRigOn;
uniform float uNodeBase; // first node of the block
uniform float uFront; // metres by which it is drawn nearer to the camera than it is
uniform highp sampler2D uNodeTex; // three texels per node: the rows of its motion, rest to posed
void rig_apply(inout vec3 p, inout vec3 n, vec3 fibre, out float strain){
  vec4 r0 = vec4(0.0), r1 = vec4(0.0), r2 = vec4(0.0);
  int width = textureSize(uNodeTex, 0).x;
  for (int k = 0; k < 4; k++) {
    float w = aNodeW[k];
    if (w <= 0.0) continue;
    int i = int(uNodeBase + aNode[k] + 0.5) * 3;
    ivec2 t = ivec2(i % width, i / width);
    r0 += w * texelFetch(uNodeTex, t, 0);
    r1 += w * texelFetch(uNodeTex, t + ivec2(1, 0), 0);
    r2 += w * texelFetch(uNodeTex, t + ivec2(2, 0), 0);
  }
  vec4 q = vec4(p, 1.0);
  p = vec3(dot(r0, q), dot(r1, q), dot(r2, q));
  vec3 c0 = cross(r1.xyz, r2.xyz), c1 = cross(r2.xyz, r0.xyz), c2 = cross(r0.xyz, r1.xyz);
  n = normalize(vec3(dot(c0, n), dot(c1, n), dot(c2, n)));
  strain = length(vec3(dot(r0.xyz, fibre), dot(r1.xyz, fibre), dot(r2.xyz, fibre))) - 1.0;
}
`;

export interface OrganicParams {
  scale: number; // noise frequency in 1/m
  colorVar: number; // +/- albedo variation
  bump: number; // bump strength
  stretch: number; // 1 = isotropic, <1 = fibres along uFiberDir
  fine?: number; // weight of a second, finer octave
}

type U<T> = { value: T };
export interface RigUniforms {
  uRigOn: U<number>;
  uNodeBase: U<number>;
  uFront: U<number>; // the skin hides a muscle that lies up to this far (in metres) in front of it
  uNodeTex: U<THREE.Texture | null>;
}

export interface OrganicUniforms extends RigUniforms {
  uOrgScale: U<number>;
  uOrgVar: U<number>;
  uOrgBump: U<number>;
  uOrgStretch: U<number>;
  uOrgFine: U<number>;
  uFiberDir: U<THREE.Vector3>;
  uMicro: U<number>; // 0 none, 1 bone porosity, 2 muscle striation, 3 tendon/ligament fibres, 4 iris (uFiberDir is its centre), 5 fine vessels of the sclera and retina
  uMicroAmt: U<number>;
  uMicroBump: U<number>;
  uCutColor: U<THREE.Color>;
  uOpen: U<number>; // 1: the back of a face is the inner side of a wall, not a cut
  uTint: U<THREE.Color>;
  uTintAmt: U<number>;
  uRim: U<THREE.Vector4>; // rim colour (linear) and strength
  uGlow: U<number>; // bloom amount of the rim, written to alpha
  uGlass: U<number>; // above 0 for a faded structure: how much of it is left where it is looked at face on. Its outline stays, like that of glass
  uWet: U<number>; // 1 for clear tissue: its highlights are not thinned out with it
  uAOOn: U<number>;
  uAOStr: U<number>; // baked AO on ambient light
  uAODir: U<number>; // baked AO on direct diffuse
  uSSS: U<THREE.Vector4>; // scatter colour and strength
  uSSSWrap: U<number>;
  uContract: U<number>;
  uStretch: U<number>;
  uEosin: U<THREE.Color>;
  uViolet: U<THREE.Color>;
  uFire: U<number>; // clock of the waves that run along a contracting muscle
  uRestModel: U<THREE.Matrix4>; // rest-pose world matrix of the mesh: noise and decals stay glued on
  uRestNormal: U<THREE.Matrix3>;
  uLmBits: U<number>; // which of the 32 landmark decals sit on this structure (bit mask)
  uLmPos: U<THREE.Vector4[]>; // rest position xyz, radius
  uLmCol: U<THREE.Vector4[]>; // linear colour, highlighted flag
  uLmNrm: U<THREE.Vector4[]>; // surface normal, 1 when valid
  uLmTime: U<number>;
}

/** Node motions of everything that moves, shared by all materials. */
const emptyNodes = new THREE.DataTexture(new Float32Array(12), 3, 1, THREE.RGBAFormat, THREE.FloatType);
emptyNodes.needsUpdate = true;
export const NODE_TEX: U<THREE.Texture | null> = { value: emptyNodes };

export function makeRigUniforms(): RigUniforms {
  return { uRigOn: { value: 0 }, uNodeBase: { value: 0 }, uFront: { value: 0 }, uNodeTex: NODE_TEX };
}

const VERT_RIG_FULL = /* glsl */ `#include <beginnormal_vertex>
  vec3 rigWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vec3 rigNW = vec3(0.0, 1.0, 0.0);
  float rigStrain = 0.0;
  if (uRigOn > 0.5) {
    rigNW = normalize((vec4(normalMatrix * objectNormal, 0.0) * viewMatrix).xyz);
    rig_apply(rigWorld, rigNW, RIG_FIBRE, rigStrain);
  }`;
const VERT_RIG_POS = /* glsl */ `#include <begin_vertex>
  vec3 rigWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vec3 rigNW = vec3(0.0, 1.0, 0.0);
  float rigStrain = 0.0;
  if (uRigOn > 0.5) rig_apply(rigWorld, rigNW, RIG_FIBRE, rigStrain);`;
const VERT_PROJECT = /* glsl */ `vec4 mvPosition = uRigOn > 0.5 ? viewMatrix * vec4(rigWorld, 1.0) : modelViewMatrix * vec4(transformed, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  if (uFront > 0.0) {
    vec4 nearer = projectionMatrix * vec4(mvPosition.xyz * (1.0 - uFront / max(length(mvPosition.xyz), 0.02)), 1.0);
    gl_Position.z = nearer.z / nearer.w * gl_Position.w;
  }`;
const VERT_WORLDPOS = /* glsl */ `#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
  vec4 worldPosition = uRigOn > 0.5 ? vec4(rigWorld, 1.0) : modelMatrix * vec4(transformed, 1.0);
#endif`;

type Shader = { vertexShader: string; fragmentShader: string; uniforms: Record<string, unknown> };

function patchRigVertex(shader: Shader, withNormal: boolean, fibre = 'vec3(0.0, 1.0, 0.0)') {
  let v = shader.vertexShader.replace('#include <common>', `#include <common>\n#define RIG_FIBRE ${fibre}\n${RIG_GLSL}`);
  if (withNormal && v.includes('#include <beginnormal_vertex>')) {
    v = v
      .replace('#include <beginnormal_vertex>', VERT_RIG_FULL)
      .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\n  if (uRigOn > 0.5) transformedNormal = normalize(mat3(viewMatrix) * rigNW);');
  } else {
    v = v.replace('#include <begin_vertex>', VERT_RIG_POS);
  }
  v = v.replace('#include <project_vertex>', VERT_PROJECT).replace('#include <worldpos_vertex>', VERT_WORLDPOS);
  shader.vertexShader = v;
}

/** Patch the colour material. Call from material.onBeforeCompile. */
export function patchOrganic(shader: Shader, u: OrganicUniforms) {
  Object.assign(shader.uniforms, u);
  patchRigVertex(shader, true, 'uFiberDir');
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nuniform vec3 uFiberDir;\nvarying float vStrain;\nvarying vec3 vOrgPos;\nvarying vec3 vOrgN;\nvarying float vAO;\nattribute float aoBake;\nuniform mat4 uRestModel;\nuniform mat3 uRestNormal;')
    .replace('#include <fog_vertex>', '#include <fog_vertex>\n  vOrgPos = (uRestModel * vec4(position, 1.0)).xyz;\n  vOrgN = normalize(uRestNormal * objectNormal);\n  vAO = aoBake;\n  vStrain = rigStrain;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
varying vec3 vOrgPos;
varying float vAO;
varying float vStrain;
uniform float uOrgScale; uniform float uOrgVar; uniform float uOrgBump; uniform float uOrgStretch; uniform float uOrgFine;
uniform vec3 uFiberDir; uniform float uMicro; uniform float uMicroAmt; uniform float uMicroBump;
uniform vec3 uCutColor; uniform float uOpen; uniform vec3 uTint; uniform float uTintAmt; uniform vec4 uRim; uniform float uGlow; uniform float uGlass; uniform float uWet;
uniform float uAOOn; uniform float uAOStr; uniform float uAODir; uniform vec4 uSSS; uniform float uSSSWrap;
uniform float uContract; uniform float uStretch; uniform vec3 uEosin; uniform vec3 uViolet; uniform float uFire;
varying vec3 vOrgN;
uniform int uLmBits; uniform vec4 uLmPos[32]; uniform vec4 uLmCol[32]; uniform vec4 uLmNrm[32]; uniform float uLmTime;
${NOISE_GLSL}
float org_field(vec3 p, out float micro){
  vec3 d = normalize(uFiberDir + vec3(1e-6));
  float along = dot(p, d);
  vec3 q = p + d * along * (uOrgStretch - 1.0);
  float n = org_snoise(q * uOrgScale) * 0.65;
  n += org_snoise(q * uOrgScale * 3.1 + 7.3) * 0.35 * uOrgFine;
  micro = 0.0;
  if (uMicro < 0.5) return n;
  float fp = length(fwidth(p));
  if (uMicro < 1.5) {
    float f = 2300.0;
    float lod = 1.0 - smoothstep(0.3, 0.7, fp * f);
    if (lod > 0.0) {
      float pits = smoothstep(0.42, 0.82, org_snoise(p * f));
      float grain = org_snoise(p * f * 2.7 + 3.1);
      micro = (grain * 0.3 - pits) * lod;
    }
  } else if (uMicro < 2.5) {
    vec3 qs = p + d * along * (0.035 - 1.0);
    float f = 1500.0;
    float lod = 1.0 - smoothstep(0.3, 0.7, fp * f);
    if (lod > 0.0) {
      float fasc = org_snoise(qs * f);
      float ridge = 1.0 - abs(org_snoise(qs * f * 0.42 + 11.0));
      micro = (fasc * 0.55 - pow(ridge, 7.0) * 0.9) * lod;
    }
  } else if (uMicro < 3.5) {
    vec3 qs = p + d * along * (0.025 - 1.0);
    float f = 2400.0;
    float lod = 1.0 - smoothstep(0.3, 0.7, fp * f);
    if (lod > 0.0) micro = (org_snoise(qs * f) * 0.6 + org_snoise(qs * f * 2.3 + 5.0) * 0.25) * lod;
  } else if (uMicro < 4.5) {
    // the iris: fibres that run to the pupil, crypts, the ridge a third of the way out, the dark ring at the edge
    vec2 e = p.xy - uFiberDir.xy;
    float r = length(e) * 1000.0;
    vec2 u = e / max(length(e), 1e-6);
    float lod = 1.0 - smoothstep(0.12, 0.5, fp * 1000.0);
    float fib = org_snoise(vec3(u * 11.0, r * 0.35)) * 0.45 + org_snoise(vec3(u * 27.0, r * 0.7 + 4.0)) * 0.4;
    float crypt = smoothstep(0.3, 0.75, org_snoise(vec3(u * 4.0, r * 0.8 + 9.0)));
    float ridge = exp(-pow((r - 3.1) * 1.9, 2.0));
    micro = (fib - crypt * 0.45) * lod + ridge * 0.5 - smoothstep(4.7, 5.6, r) * 1.15;
  } else {
    float f = 330.0;
    float lod = 1.0 - smoothstep(0.02, 0.09, fp * f);
    if (lod > 0.0) {
      vec3 bend = p + 0.0011 * vec3(org_snoise(p * 700.0), org_snoise(p * 700.0 + 5.0), 0.0);
      float v = pow(1.0 - abs(org_snoise(bend * f)), 22.0) + 0.6 * pow(1.0 - abs(org_snoise(bend * f * 2.2 + 3.0)), 20.0);
      micro = v * smoothstep(-0.1, 0.5, org_snoise(p * 210.0 + 1.7)) * lod;
    }
  }
  return n;
}`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
  float orgMicro;
  float orgH = org_field(vOrgPos, orgMicro);
  diffuseColor.rgb *= 1.0 + uOrgVar * orgH + uMicroAmt * orgMicro;
  if (uMicro > 4.5) diffuseColor.gb *= 1.0 - 0.38 * min(orgMicro, 1.0);
  // a structure carrying landmark decals keeps only a faint wash of the selection tint
  diffuseColor.rgb = mix(diffuseColor.rgb, uTint, uTintAmt * (uLmBits != 0 ? 0.3 : 1.0));
  // a working muscle warms up, most where its fibres shorten; one that gives way turns cool where it lengthens
  float work = uContract * (0.66 + 0.34 * smoothstep(0.03, -0.2, vStrain));
  float give = uStretch * (0.5 + 0.5 * smoothstep(0.0, 0.25, vStrain));
  if (work + give > 0.0) {
    float tex = max(0.25, 1.0 + uOrgVar * 1.25 * orgH + uMicroAmt * 1.6 * orgMicro);
    diffuseColor.rgb = mix(diffuseColor.rgb, uEosin * tex, work * 0.72);
    diffuseColor.rgb = mix(diffuseColor.rgb, uViolet * tex, give * 0.62);
  }
  // landmark area decals: soft fill plus a thin bright ring, only on the bone the landmark sits on
  vec3 lmEmit = vec3(0.0);
  float lmGlow = 0.0;
  if (uLmBits != 0) {
    vec3 lmN = normalize(vOrgN);
    float fwp = length(fwidth(vOrgPos));
    for (int i = 0; i < 32; i++) {
      if (((uLmBits >> i) & 1) == 0) continue;
      vec4 P = uLmPos[i];
      float d = distance(vOrgPos, P.xyz);
      if (d > P.w * 1.15) continue;
      vec4 C = uLmCol[i];
      float face = uLmNrm[i].w > 0.5 ? smoothstep(-0.25, 0.3, dot(lmN, uLmNrm[i].xyz)) : 1.0;
      float hi = step(0.5, C.w);
      float fill = (1.0 - smoothstep(P.w * 0.45, P.w * 0.95, d)) * face;
      float ringW = max(P.w * 0.075, fwp * 1.6);
      float ring = (1.0 - smoothstep(ringW * 0.45, ringW, abs(d - P.w * 0.96))) * face;
      float pulse = mix(1.0, 0.55 + 0.45 * sin(uLmTime * 5.0), hi);
      diffuseColor.rgb = mix(diffuseColor.rgb, C.rgb, fill * mix(0.34, 0.78, hi));
      lmEmit += C.rgb * (fill * mix(0.05, 0.22, hi) + ring * mix(0.6, 1.8, hi) * pulse);
      lmGlow = max(lmGlow, ring * mix(0.0, 0.8, hi) * pulse);
    }
  }`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
  if (uOrgBump > 0.0 || uMicroBump > 0.0) {
    float hgt = orgH * uOrgBump + orgMicro * uMicroBump;
    vec2 dH = vec2(dFdx(hgt), dFdy(hgt));
    normal = org_perturb(-vViewPosition, normal, dH, faceDirection);
  }`,
    )
    .replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
  float rimFres = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.4);
  float ragaGlow = 0.0;
  if (uRim.w > 0.0) {
    totalEmissiveRadiance += uRim.rgb * ((uLmBits != 0 ? 0.0 : 0.05) + rimFres * 1.25) * uRim.w;
    ragaGlow = uGlow * rimFres * 0.7;
  }
  if (uGlass > 0.0) diffuseColor.a = mix(diffuseColor.a * uGlass, min(0.9, diffuseColor.a * 4.0), rimFres);
  totalEmissiveRadiance += lmEmit;
  ragaGlow = max(ragaGlow, lmGlow);
  if (work > 0.0) {
    // faint waves that run along the fibres while the muscle fires
    float run = dot(vOrgPos, normalize(uFiberDir + vec3(1e-6))) * 75.0 - uFire * 5.0 + orgH * 1.6;
    totalEmissiveRadiance += uEosin * work * (0.06 + 0.55 * rimFres + 0.16 * pow(0.5 + 0.5 * sin(run), 6.0));
  }
  if (give > 0.0) totalEmissiveRadiance += uViolet * give * (0.02 + 0.35 * rimFres);`,
    )
    .replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
  if (uSSS.w > 0.0) {
    vec3 sssAcc = vec3(0.0);
    for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
      vec3 L = directionalLights[i].direction;
      float ndl = dot(normal, L);
      float wrap = max(0.0, (ndl + uSSSWrap) / (1.0 + uSSSWrap)) - max(ndl, 0.0);
      float back = pow(clamp(dot(geometryViewDir, -normalize(L + normal * 0.4)), 0.0, 1.0), 3.0);
      sssAcc += directionalLights[i].color * (wrap + back * 0.55);
    }
    reflectedLight.directDiffuse += sssAcc * material.diffuseColor * uSSS.rgb * (uSSS.w * RECIPROCAL_PI);
  }
#endif`,
    )
    .replace(
      '#include <aomap_fragment>',
      `#include <aomap_fragment>
  if (uAOOn > 0.5) {
    float aoI = mix(1.0, vAO, uAOStr);
    float aoD = mix(1.0, vAO, uAODir);
    reflectedLight.indirectDiffuse *= aoI;
    reflectedLight.indirectSpecular *= mix(1.0, aoI, 0.8);
    reflectedLight.directDiffuse *= aoD;
    reflectedLight.directSpecular *= mix(1.0, aoD, 0.6);
#ifdef USE_CLEARCOAT
    clearcoatSpecularIndirect *= aoI;
#endif
#ifdef USE_SHEEN
    sheenSpecularIndirect *= aoI;
#endif
  }`,
    )
    .replace(
      '#include <opaque_fragment>',
      `if (uWet > 0.5) {
    vec3 shine = max(outgoingLight - totalDiffuse - totalEmissiveRadiance, vec3(0.0));
    float a = clamp(diffuseColor.a + max(shine.r, max(shine.g, shine.b)), 0.001, 1.0);
    outgoingLight = ((outgoingLight - shine) * diffuseColor.a + shine) / a;
    diffuseColor.a = a;
  }
  #include <opaque_fragment>`,
    )
    .replace(
      '#include <dithering_fragment>',
      `#include <dithering_fragment>
#ifdef OPAQUE
  gl_FragColor.a = 1.0 + ragaGlow;
#endif
  if (!gl_FrontFacing) {
    if (uOpen > 0.5) gl_FragColor.rgb *= 0.72;
    else { gl_FragColor.rgb = uCutColor; gl_FragColor.a = max(min(gl_FragColor.a, 1.0), 0.92); }
  }`,
    );
}

/** G-buffer material (packed view-space normals plus depth) that bends with the rig. */
export function makeGBufferMaterial(rig: RigUniforms): THREE.MeshNormalMaterial {
  const m = new THREE.MeshNormalMaterial();
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, rig);
    patchRigVertex(shader as unknown as Shader, true);
  };
  m.customProgramCacheKey = () => 'raga-gbuf-v3';
  return m;
}

/** Shadow depth material that bends with the rig. */
export function makeRigDepthMaterial(rig: RigUniforms): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, rig);
    patchRigVertex(shader as unknown as Shader, false);
  };
  m.customProgramCacheKey = () => 'raga-depth-v3';
  return m;
}
