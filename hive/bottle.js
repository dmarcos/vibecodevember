// A plain 12 oz honey squeeze bottle held upside down: oval clear PET body nearly full of honey, a kraft paper
// label, and a flip-top cap whose lid hangs open beside a narrow conical spout. Local frame in mm: the spout tip
// is the origin, the bottle extends along +y and the label faces +z.
import * as THREE from 'three';

const OVAL = .64;                     // depth / width of the body's oval section

function lathe(prof, seg = 64) { return new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), seg); }
function chaikin(p, n = 3) {
  for (let k = 0; k < n; k++) {
    const q = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      q.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]);
    }
    q.push(p[p.length - 1]); p = q;
  }
  return p;
}

function labelTexture() {
  const W = 1024, H = 400, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  // kraft paper: warm brown with fibres and a little mottling
  g.fillStyle = '#b8936a'; g.fillRect(0, 0, W, H);
  let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * W, y = rnd() * H, l = 3 + rnd() * 14, a = rnd() * Math.PI;
    g.strokeStyle = rnd() < .5 ? 'rgba(90,60,30,.10)' : 'rgba(235,210,170,.12)'; g.lineWidth = .6 + rnd();
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  for (let i = 0; i < 60; i++) {
    const x = rnd() * W, y = rnd() * H, r = 20 + rnd() * 60, gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${rnd() < .5 ? '120,85,50' : '220,190,150'},.07)`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  // print: dark brown ink, centred on the front (u = .5)
  const ink = '#3a2413', cx = W / 2;
  g.fillStyle = ink; g.strokeStyle = ink; g.textAlign = 'center';
  g.lineWidth = 3; g.strokeRect(cx - 230, 26, 460, H - 52);
  g.lineWidth = 1.2; g.strokeRect(cx - 220, 36, 440, H - 72);
  const hex = (x, y, r) => { g.beginPath(); for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; g[k ? 'lineTo' : 'moveTo'](x + r * Math.cos(a), y + r * Math.sin(a)); } g.closePath(); g.stroke(); };
  g.lineWidth = 3; const hr = 15, hx = hr * Math.sqrt(3);
  hex(cx, 100, hr); hex(cx - hx, 100, hr); hex(cx + hx, 100, hr); hex(cx - hx / 2, 100 - 1.5 * hr, hr); hex(cx + hx / 2, 100 - 1.5 * hr, hr);
  g.font = '600 24px Georgia, serif'; g.fillText('R A W   ·   U N F I L T E R E D', cx, 166);
  g.font = 'italic 700 92px Georgia, serif'; g.fillText('Honey', cx, 252);
  g.font = '500 22px Georgia, serif'; g.fillText('WILDFLOWER', cx, 294);
  g.font = '400 18px Georgia, serif'; g.fillText('NET WT 12 OZ (340 g)', cx, 346);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export function makeBottle(envMap, envRot) {
  const group = new THREE.Group();
  const er = new THREE.Euler(0, envRot, 0);

  // ---- body: neck at the cap, rounded shoulder, straight oval walls, a rounded base (at the top: it's inverted)
  const outer = chaikin([[13.2, 21], [13.2, 30], [16, 34], [26, 44], [31, 56], [31.5, 66], [31.5, 150], [30.5, 160], [25, 166], [10, 168], [0, 168.5]]);
  const bodyG = lathe(outer); bodyG.scale(1, 1, OVAL); bodyG.computeVertexNormals();
  // PET is ~0.4 mm thick: it barely tints, it reflects. Drawn additively so only its gloss shows over the honey.
  const pet = new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: .04, metalness: 0, specularIntensity: 1, ior: 1.57,
    envMap, envMapRotation: er, envMapIntensity: 1.3, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const body = new THREE.Mesh(bodyG, pet); body.renderOrder = 3;

  // ---- honey, filling the body to a small air pocket at the base, inset by the wall
  const fill = chaikin([[0, 23], [12.4, 23], [12.4, 30], [15.2, 34.5], [25.2, 44.5], [30.2, 56.5], [30.7, 66], [30.7, 146], [24, 148], [0, 148.6]]);
  const honeyG = lathe(fill); honeyG.scale(1, 1, OVAL); honeyG.computeVertexNormals();
  const honeyMat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(1, .86, .62), roughness: .025, ior: 1.49, specularIntensity: 1,
    envMap, envMapRotation: er, envMapIntensity: .9 });
  // no transmission pass (it would re-render the canvas shader): light that enters the honey comes back tinted by
  // Beer–Lambert over the chord through the bottle — golden at the thin edges, deep amber through the middle
  honeyMat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;', `
      float cv = abs(dot(normalize(vNormal), normalize(vViewPosition)));
      vec3 T = exp(-vec3(.016, .045, .13) * (1.5 + 44. * cv));
      vec3 outgoingLight = totalDiffuse * (T * .55 + .012) + totalSpecular + totalEmissiveRadiance;`);
  };
  const honey = new THREE.Mesh(honeyG, honeyMat); honey.renderOrder = 1;

  // ---- label: a kraft paper wrap around the front of the straight section
  const labG = new THREE.CylinderGeometry(31.75, 31.75, 62, 96, 1, true, -2.2, 4.4); labG.scale(1, 1, OVAL); labG.translate(0, 104, 0);
  labG.computeVertexNormals();
  const lab = new THREE.Mesh(labG, new THREE.MeshPhysicalMaterial({ map: labelTexture(), roughness: .82, sheen: .3, sheenRoughness: .7,
    sheenColor: new THREE.Color(.8, .7, .55), envMap, envMapRotation: er, envMapIntensity: .8 }));

  // ---- cap: satin cream polypropylene, a domed flip-top with a narrow spout; the lid hangs open on its hinge
  const capMat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(.9, .87, .8), roughness: .38, clearcoat: .15, clearcoatRoughness: .5,
    envMap, envMapRotation: er });
  // the spout tip: a 3 mm bore inside a thin lip (outer Ø 4.2 mm)
  const capProf = chaikin([[1.5, 2.2], [1.5, .25], [1.65, 0], [1.95, 0], [2.1, .3], [2.5, 4], [3.2, 8], [4.2, 9.5], [9, 11], [13.4, 12.5], [14.6, 14], [14.8, 24], [14.2, 26.5], [13.4, 27]], 2);
  const cap = new THREE.Mesh(lathe(capProf, 56), capMat); capMat.side = THREE.DoubleSide;
  const ribs = new THREE.InstancedMesh(new THREE.BoxGeometry(.9, 9, .6), capMat, 40);
  { const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    for (let i = 0; i < 40; i++) { const a = i / 40 * Math.PI * 2; q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), a);
      ribs.setMatrixAt(i, m.compose(new THREE.Vector3(Math.sin(a) * 14.9, 20, Math.cos(a) * 14.9), q, new THREE.Vector3(1, 1, 1))); } }
  const lidG = new THREE.CylinderGeometry(11.5, 11.8, 3.2, 48); lidG.translate(-14.6, 0, 0);
  const plugG = new THREE.CylinderGeometry(1.7, 1.9, 3.5, 20); plugG.translate(-14.6, -3.2, 0);
  const pivot = new THREE.Group(); pivot.position.set(14.6, 13.5, 0); pivot.rotation.z = -1.95;
  pivot.add(new THREE.Mesh(lidG, capMat), new THREE.Mesh(plugG, capMat));
  const hingeG = new THREE.BoxGeometry(2.5, 4, 7); hingeG.translate(14.8, 13.2, 0);
  const hinge = new THREE.Mesh(hingeG, capMat);
  // honey standing in the bore
  const bead = new THREE.Mesh(new THREE.CircleGeometry(1.5, 24).rotateX(Math.PI / 2), new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(.35, .13, .02), roughness: .05, envMap, envMapRotation: er }));
  bead.position.y = 1.6;

  group.add(honey, lab, cap, ribs, pivot, hinge, bead, body);
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), M = new THREE.Matrix4();
  return {
    group, honey, occluders: [lab, cap, ribs, hinge, ...pivot.children],
    // spout tip at P, bottle axis along axisUp, label turned toward the camera as far as the axis allows
    pose(P, axisUp, toCam) {
      Y.copy(axisUp).normalize(); Z.copy(toCam).addScaledVector(Y, -toCam.dot(Y)).normalize(); X.crossVectors(Y, Z);
      group.position.copy(P); group.quaternion.setFromRotationMatrix(M.makeBasis(X, Y, Z));
    },
    squeeze(k) { const s = 1 - .05 * k; for (const m of [body, honey, lab]) m.scale.set(1 + .02 * k, 1, s); },
  };
}
