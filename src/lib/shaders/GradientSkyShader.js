/**
 * Cheap vertical-gradient sky dome.
 *
 * Two authored colours (zenith -> horizon) plus a small sun disc and halo. No noise, no
 * scattering maths, no texture: one draw call, 24x12 sphere, deterministic output that
 * matches the fog colour at the horizon so the terrain edge dissolves into the sky.
 */

const THREE = require('three');

export let GradientSkyShader = {
  uniforms: {
    topColor: { value: new THREE.Color(0x8fbce0) },
    horizonColor: { value: new THREE.Color(0xdce8f0) },
    sunColor: { value: new THREE.Color(0xfff4e0) },
    sunPosition: { value: new THREE.Vector3() },
    cameraPos: { value: new THREE.Vector3() }
  },

  vertexShader: `
    varying vec3 vWorldPosition;

    void main() {
      vec4 worldPosition = modelMatrix * vec4( position, 1.0 );
      vWorldPosition = worldPosition.xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }
  `,

  fragmentShader: `
    uniform vec3 topColor;
    uniform vec3 horizonColor;
    uniform vec3 sunColor;
    uniform vec3 sunPosition;
    uniform vec3 cameraPos;

    varying vec3 vWorldPosition;

    void main() {
      vec3 dir = normalize( vWorldPosition - cameraPos );
      float height = clamp( dir.y, 0.0, 1.0 );
      // 0.62 keeps a wide pale band at the horizon instead of a hard 50/50 split
      vec3 color = mix( horizonColor, topColor, pow( height, 0.62 ) );

      vec3 sunDir = normalize( sunPosition );
      float cosSun = max( dot( dir, sunDir ), 0.0 );
      color += sunColor * pow( cosSun, 220.0 ) * 0.9;
      color += sunColor * pow( cosSun, 6.0 ) * 0.10;

      gl_FragColor = vec4( color, 1.0 );
    }
  `
};
